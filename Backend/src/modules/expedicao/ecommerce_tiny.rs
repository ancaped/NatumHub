//! Integração Expedição E-commerce ↔ Vendas Online (Tiny ERP).
//!
//! Exibe os pedidos importados do Tiny (`ecommerce_pedidos`) com kits explodidos e endereços de
//! picking do galpão junto dos eventuais pedidos avulsos (`ecommerce_orders`), permitindo registrar
//! conferência/separação/despacho local em 2 passos (`confirmar=true`) e com auditoria —
//! **somente controle operacional no Nexus**: nunca grava no Tiny e nunca altera `estoque_atual`.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Row};

use crate::core::acao::{corpo_acao, Confirmar, ErroApi};
use crate::handlers::AppState;
use crate::modules::estoque::escrita::{gravar_auditado, Resp};
use crate::modules::geral::auth::models::AuthContext;

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FilaEcommerceQuery {
    pub status: Option<String>, // a_separar | em_separacao | despachado | cancelado | todos
    pub canal: Option<String>,
    pub search: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DespacharTinyBody {
    pub status: Option<String>, // Pendente | Em Separação | Despachado
    pub quem_separou: Option<String>,
    pub transportadora: Option<String>,
    pub codigo_rastreio: Option<String>,
    pub volumes: Option<i32>,
    pub observacoes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilaEcommerceItemDto {
    pub sku_tiny: Option<String>,
    pub codigo_nexus: Option<String>,
    pub descricao: String,
    pub quantidade: f64,
    pub eh_kit: bool,
    pub kit_componentes: Vec<FilaKitCompDto>,
    pub endereco_galpao: Option<String>,
    pub status_mapeamento: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilaKitCompDto {
    pub codigo_nexus: String,
    pub descricao: String,
    pub quantidade: f64,
    pub endereco_galpao: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilaEcommercePedidoDto {
    pub origem: String, // "tiny" | "manual"
    pub id: String,
    pub tiny_pedido_id: Option<i64>,
    pub numero_pedido: Option<String>,
    pub numero_loja: Option<String>,
    pub data_pedido: String,
    pub canal: String,
    pub cliente_nome: String,
    pub situacao_tiny: Option<String>,
    pub situacao_grupo: String,
    pub nf_numero: Option<String>,
    pub nf_serie: Option<String>,
    pub valor_total: f64,
    pub status_expedicao: String, // Pendente | Em Separação | Despachado | Cancelado
    pub quem_separou: Option<String>,
    pub transportadora: Option<String>,
    pub codigo_rastreio: Option<String>,
    pub volumes: Option<i32>,
    pub observacoes: Option<String>,
    pub despachado_em: Option<String>,
    pub despachado_por: Option<String>,
    pub itens: Vec<FilaEcommerceItemDto>,
}

fn normalizar_status_manual(raw: &str) -> &'static str {
    match raw.trim() {
        "Enviado" => "Despachado",
        "Cancelado" => "Cancelado",
        "Em Separação" => "Em Separação",
        _ => "Pendente",
    }
}

pub async fn listar_fila_ecommerce(
    pool: &PgPool,
    q: &FilaEcommerceQuery,
) -> Result<(Vec<FilaEcommercePedidoDto>, serde_json::Value), String> {
    let status_filtro = q.status.as_deref().map(str::trim).unwrap_or("a_separar");
    let canal_filtro = q
        .canal
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "todos");
    let search_like = q
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));
    let limite = q.limit.unwrap_or(150).clamp(1, 300);

    // Contagens totais da fila (Tiny + manuais ativos) para abas sem cards de KPI
    let counts_tiny = sqlx::query(
        "SELECT
            COUNT(*) FILTER (WHERE exp_status = 'Pendente')::bigint,
            COUNT(*) FILTER (WHERE exp_status = 'Em Separação')::bigint,
            COUNT(*) FILTER (WHERE exp_status = 'Despachado')::bigint,
            COUNT(*) FILTER (WHERE exp_status <> 'Cancelado')::bigint
         FROM ecommerce_pedidos
         WHERE data_pedido >= (CURRENT_DATE - INTERVAL '180 days')",
    )
    .fetch_one(pool)
    .await
    .ok();
    let counts_man = sqlx::query(
        "SELECT
            COUNT(*) FILTER (WHERE status = 'Pendente')::bigint,
            COUNT(*) FILTER (WHERE status = 'Enviado')::bigint,
            COUNT(*) FILTER (WHERE status <> 'Cancelado')::bigint
         FROM ecommerce_orders",
    )
    .fetch_one(pool)
    .await
    .ok();

    let (t_pend, t_sep, t_desp, t_tot) = counts_tiny
        .map(|r| (r.get::<i64, _>(0), r.get::<i64, _>(1), r.get::<i64, _>(2), r.get::<i64, _>(3)))
        .unwrap_or((0, 0, 0, 0));
    let (m_pend, m_desp, m_tot) = counts_man
        .map(|r| (r.get::<i64, _>(0), r.get::<i64, _>(1), r.get::<i64, _>(2)))
        .unwrap_or((0, 0, 0));

    let canais: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT canal FROM ecommerce_pedidos
         WHERE data_pedido >= (CURRENT_DATE - INTERVAL '180 days')
         ORDER BY canal ASC",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let exp_status_match = match status_filtro {
        "a_separar" => Some("Pendente"),
        "em_separacao" => Some("Em Separação"),
        "despachado" => Some("Despachado"),
        "cancelado" => Some("Cancelado"),
        _ => None,
    };

    let tiny_rows = sqlx::query(
        "SELECT p.tiny_pedido_id, p.numero, p.numero_ecommerce, p.data_pedido, p.canal,
                COALESCE(NULLIF(TRIM(p.cliente_nome), ''), 'Consumidor final'),
                p.situacao, p.situacao_grupo, p.nf_numero, p.nf_serie, p.valor_total::float8,
                p.exp_status, p.exp_quem_separou,
                COALESCE(NULLIF(TRIM(p.exp_transportadora), ''), NULLIF(TRIM(p.forma_envio), ''), p.transportadora_tiny),
                COALESCE(NULLIF(TRIM(p.exp_rastreio), ''), p.codigo_rastreio),
                p.exp_volumes, p.exp_observacoes, p.exp_despachado_em::text, p.exp_despachado_por
         FROM ecommerce_pedidos p
         WHERE ($1::text IS NULL OR p.exp_status = $1)
           AND ($2::boolean = TRUE OR p.exp_status <> 'Cancelado')
           AND ($3::text IS NULL OR p.canal = $3)
           AND ($4::text IS NULL OR (
                LOWER(COALESCE(p.numero, '')) LIKE $4
                OR LOWER(COALESCE(p.numero_ecommerce, '')) LIKE $4
                OR LOWER(COALESCE(p.cliente_nome, '')) LIKE $4
                OR LOWER(COALESCE(p.nf_numero, '')) LIKE $4
                OR LOWER(COALESCE(p.exp_rastreio, COALESCE(p.codigo_rastreio, ''))) LIKE $4
                OR EXISTS (
                    SELECT 1 FROM ecommerce_pedido_itens it
                    WHERE it.tiny_pedido_id = p.tiny_pedido_id
                      AND (LOWER(it.sku_tiny) LIKE $4 OR LOWER(COALESCE(it.codigo_nexus, '')) LIKE $4)
                )
           ))
         ORDER BY
           CASE p.exp_status
             WHEN 'Em Separação' THEN 0
             WHEN 'Pendente' THEN 1
             WHEN 'Despachado' THEN 2
             ELSE 3 END,
           p.data_pedido DESC NULLS LAST,
           p.tiny_pedido_id DESC
         LIMIT $5",
    )
    .bind(exp_status_match)
    .bind(status_filtro == "cancelado" || status_filtro == "todos")
    .bind(canal_filtro)
    .bind(&search_like)
    .bind(limite)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao consultar fila Tiny: {e}"))?;

    // Carrega itens + componentes de kits + endereços de picking do galpão em lote
    let tiny_ids: Vec<i64> = tiny_rows.iter().map(|r| r.get(0)).collect();
    let item_rows = if tiny_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query(
            "SELECT it.tiny_pedido_id, it.sku_tiny, it.codigo_nexus,
                    COALESCE(pr.descricao, it.descricao_tiny, it.sku_tiny),
                    it.quantidade::float8, it.eh_kit, it.status_mapeamento
             FROM ecommerce_pedido_itens it
             LEFT JOIN produtos pr ON pr.codigo = it.codigo_nexus
             WHERE it.tiny_pedido_id = ANY($1)
             ORDER BY it.tiny_pedido_id, it.seq_item",
        )
        .bind(&tiny_ids)
        .fetch_all(pool)
        .await
        .unwrap_or_default()
    };

    let mut kit_skus: HashSet<String> = HashSet::new();
    let mut prod_codes: HashSet<String> = HashSet::new();
    for ir in &item_rows {
        let eh_kit: bool = ir.get(5);
        if eh_kit {
            kit_skus.insert(ir.get(1));
        } else if let Some(cod) = ir.get::<Option<String>, _>(2) {
            prod_codes.insert(cod);
        }
    }

    let kit_vec: Vec<String> = kit_skus.into_iter().collect();
    let mut kit_map: HashMap<String, Vec<(String, String, f64)>> = HashMap::new();
    if !kit_vec.is_empty() {
        let krows = sqlx::query(
            "SELECT k.sku_tiny, k.codigo_nexus, COALESCE(pr.descricao, k.codigo_nexus), k.quantidade::float8
             FROM ecommerce_sku_map_kits k
             LEFT JOIN produtos pr ON pr.codigo = k.codigo_nexus
             WHERE k.sku_tiny = ANY($1)
             ORDER BY k.id",
        )
        .bind(&kit_vec)
        .fetch_all(pool)
        .await
        .unwrap_or_default();
        for kr in krows {
            let cod: String = kr.get(1);
            prod_codes.insert(cod.clone());
            kit_map
                .entry(kr.get(0))
                .or_default()
                .push((cod, kr.get(2), kr.get(3)));
        }
    }

    let codes_vec: Vec<String> = prod_codes.into_iter().collect();
    let mut enderecos: HashMap<String, String> = HashMap::new();
    if !codes_vec.is_empty() {
        let erows = sqlx::query(
            "SELECT DISTINCT ON (a.produto_codigo)
                    a.produto_codigo,
                    pos.codigo || ' · ' || e.nome AS endereco
             FROM expedicao_alocacoes a
             JOIN expedicao_posicoes pos ON pos.id = a.posicao_id AND pos.ativo = TRUE
             JOIN expedicao_estruturas e ON e.id = pos.estrutura_id AND e.ativo = TRUE
             WHERE a.produto_codigo = ANY($1)
             ORDER BY a.produto_codigo,
                      CASE WHEN pos.papel = 'picking' THEN 0 ELSE 1 END,
                      pos.andar ASC,
                      pos.codigo ASC",
        )
        .bind(&codes_vec)
        .fetch_all(pool)
        .await
        .unwrap_or_default();
        for er in erows {
            enderecos.insert(er.get(0), er.get(1));
        }
    }

    let mut itens_por_ped: HashMap<i64, Vec<FilaEcommerceItemDto>> = HashMap::new();
    for ir in item_rows {
        let tid: i64 = ir.get(0);
        let sku_tiny: String = ir.get(1);
        let codigo_nexus: Option<String> = ir.get(2);
        let qtd: f64 = ir.get(4);
        let eh_kit: bool = ir.get(5);
        let comps = if eh_kit {
            kit_map
                .get(&sku_tiny)
                .map(|list| {
                    list.iter()
                        .map(|(c, d, kq)| FilaKitCompDto {
                            codigo_nexus: c.clone(),
                            descricao: d.clone(),
                            quantidade: (qtd * kq * 100.0).round() / 100.0,
                            endereco_galpao: enderecos.get(c).cloned(),
                        })
                        .collect()
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        let endereco_galpao = codigo_nexus
            .as_ref()
            .and_then(|c| enderecos.get(c).cloned());
        itens_por_ped.entry(tid).or_default().push(FilaEcommerceItemDto {
            sku_tiny: Some(sku_tiny),
            codigo_nexus,
            descricao: ir.get(3),
            quantidade: qtd,
            eh_kit,
            kit_componentes: comps,
            endereco_galpao,
            status_mapeamento: ir.get(6),
        });
    }

    let mut out = Vec::with_capacity(tiny_rows.len());
    for r in tiny_rows {
        let tid: i64 = r.get(0);
        let dp = r
            .get::<Option<NaiveDate>, _>(3)
            .map(|d| d.format("%Y-%m-%d").to_string())
            .unwrap_or_default();
        out.push(FilaEcommercePedidoDto {
            origem: "tiny".to_string(),
            id: tid.to_string(),
            tiny_pedido_id: Some(tid),
            numero_pedido: r.get(1),
            numero_loja: r.get(2),
            data_pedido: dp,
            canal: r.get(4),
            cliente_nome: r.get(5),
            situacao_tiny: r.get(6),
            situacao_grupo: r.get(7),
            nf_numero: r.get(8),
            nf_serie: r.get(9),
            valor_total: r.get(10),
            status_expedicao: r.get(11),
            quem_separou: r.get(12),
            transportadora: r.get(13),
            codigo_rastreio: r.get(14),
            volumes: r.get(15),
            observacoes: r.get(16),
            despachado_em: r.get(17),
            despachado_por: r.get(18),
            itens: itens_por_ped.remove(&tid).unwrap_or_default(),
        });
    }

    // Inclui pedidos manuais/legados (`ecommerce_orders`) na mesma fila unificada quando aplicável
    if status_filtro != "em_separacao" {
        let manual_status = match status_filtro {
            "a_separar" => Some("Pendente"),
            "despachado" => Some("Enviado"),
            "cancelado" => Some("Cancelado"),
            _ => None,
        };
        let man_rows = sqlx::query(
            "SELECT id::text, data_emissao::date::text, numero_nf, nome_cliente, observacoes,
                    plataforma, plataforma_envio, status, quem_separou, data_envio::text, itens_json
             FROM ecommerce_orders
             WHERE ($1::text IS NULL OR status = $1)
               AND ($2::boolean = TRUE OR status <> 'Cancelado')
               AND ($3::text IS NULL OR plataforma = $3)
               AND ($4::text IS NULL OR (
                    LOWER(numero_nf) LIKE $4
                    OR LOWER(nome_cliente) LIKE $4
                    OR LOWER(COALESCE(observacoes, '')) LIKE $4
               ))
             ORDER BY data_emissao DESC
             LIMIT 50",
        )
        .bind(manual_status)
        .bind(status_filtro == "cancelado" || status_filtro == "todos")
        .bind(canal_filtro)
        .bind(&search_like)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

        for mr in man_rows {
            let itens_json: Option<serde_json::Value> = mr.get(10);
            let itens: Vec<FilaEcommerceItemDto> = itens_json
                .and_then(|v| serde_json::from_value::<Vec<super::models::EcommerceOrderItem>>(v).ok())
                .unwrap_or_default()
                .into_iter()
                .map(|it| FilaEcommerceItemDto {
                    sku_tiny: None,
                    codigo_nexus: Some(it.codigo.clone()),
                    descricao: it.codigo,
                    quantidade: it.quantidade,
                    eh_kit: false,
                    kit_componentes: Vec::new(),
                    endereco_galpao: None,
                    status_mapeamento: "manual".to_string(),
                })
                .collect();
            let st_raw: String = mr.get(7);
            out.push(FilaEcommercePedidoDto {
                origem: "manual".to_string(),
                id: mr.get(0),
                tiny_pedido_id: None,
                numero_pedido: None,
                numero_loja: None,
                data_pedido: mr.get(1),
                canal: mr.get(5),
                cliente_nome: mr.get(3),
                situacao_tiny: None,
                situacao_grupo: st_raw.to_lowercase(),
                nf_numero: Some(mr.get(2)),
                nf_serie: None,
                valor_total: 0.0,
                status_expedicao: normalizar_status_manual(&st_raw).to_string(),
                quem_separou: mr.get(8),
                transportadora: Some(mr.get(6)),
                codigo_rastreio: None,
                volumes: None,
                observacoes: mr.get(4),
                despachado_em: mr.get(9),
                despachado_por: mr.get(8),
                itens,
            });
        }
    }

    let resumo = json!({
        "aSeparar": t_pend + m_pend,
        "emSeparacao": t_sep,
        "despachados": t_desp + m_desp,
        "todos": t_tot + m_tot,
        "canais": canais,
    });

    Ok((out, resumo))
}

pub async fn get_fila_ecommerce(
    State(state): State<Arc<AppState>>,
    Query(q): Query<FilaEcommerceQuery>,
) -> Result<Response, ErroApi> {
    let (pedidos, resumo) = listar_fila_ecommerce(state.db.pool(), &q)
        .await
        .map_err(ErroApi::interno)?;
    Ok((
        StatusCode::OK,
        Json(json!({ "pedidos": pedidos, "resumo": resumo })),
    )
        .into_response())
}

pub async fn despachar_tiny_service(
    pool: &PgPool,
    tiny_pedido_id: i64,
    body: DespacharTinyBody,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let novo_status = match body.status.as_deref().map(str::trim) {
        Some("Pendente") => "Pendente",
        Some("Em Separação") => "Em Separação",
        Some("Despachado") | None | Some("") => "Despachado",
        Some(outro) => {
            return Err(ErroApi::invalido(format!(
                "Status '{outro}' inválido. Use Pendente, Em Separação ou Despachado."
            )))
        }
    }
    .to_string();

    let quem = body.quem_separou.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string);
    let transp = body.transportadora.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string);
    let rastreio = body.codigo_rastreio.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string);
    let obs = body.observacoes.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(ToString::to_string);
    let volumes = body.volumes.filter(|v| *v > 0);
    let autor_owned = autor.to_string();

    gravar_auditado(
        pool,
        "despachar_ecommerce_tiny",
        autor,
        &format!("ecommerce_pedidos:{tiny_pedido_id}"),
        json!({
            "tinyPedidoId": tiny_pedido_id,
            "status": novo_status,
            "quemSeparou": quem,
            "transportadora": transp,
            "codigoRastreio": rastreio,
            "volumes": volumes,
        }),
        confirmar,
        move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT numero, canal, COALESCE(cliente_nome, 'Consumidor final'),
                            COALESCE(nf_numero, ''), exp_status, situacao_grupo
                     FROM ecommerce_pedidos
                     WHERE tiny_pedido_id = $1 FOR UPDATE",
                )
                .bind(tiny_pedido_id)
                .fetch_optional(&mut *conn)
                .await?;

                let Some(r) = row else {
                    return Err(ErroApi::nao_encontrado("Pedido Tiny não encontrado."));
                };
                let numero: Option<String> = r.get(0);
                let canal: String = r.get(1);
                let cliente: String = r.get(2);
                let nf_numero: String = r.get(3);
                let status_antes: String = r.get(4);
                let grupo: String = r.get(5);

                if grupo == "cancelado" {
                    return Err(ErroApi::conflito(
                        "Pedido cancelado no Tiny não pode ser despachado.",
                    ));
                }

                sqlx::query(
                    "UPDATE ecommerce_pedidos
                     SET exp_status = $2,
                         exp_quem_separou = COALESCE($3, exp_quem_separou),
                         exp_transportadora = COALESCE($4, exp_transportadora),
                         exp_rastreio = COALESCE($5, exp_rastreio),
                         exp_volumes = COALESCE($6, exp_volumes),
                         exp_observacoes = COALESCE($7, exp_observacoes),
                         exp_conferido_em = COALESCE(exp_conferido_em, NOW()),
                         exp_despachado_em = CASE
                             WHEN $2 = 'Despachado' THEN COALESCE(exp_despachado_em, NOW())
                             ELSE NULL
                         END,
                         exp_despachado_por = CASE
                             WHEN $2 = 'Despachado' THEN $8
                             ELSE NULL
                         END,
                         atualizado_em = NOW()
                     WHERE tiny_pedido_id = $1",
                )
                .bind(tiny_pedido_id)
                .bind(&novo_status)
                .bind(&quem)
                .bind(&transp)
                .bind(&rastreio)
                .bind(volumes)
                .bind(&obs)
                .bind(&autor_owned)
                .execute(&mut *conn)
                .await?;

                Ok(json!({
                    "tinyPedidoId": tiny_pedido_id,
                    "numero": numero,
                    "canal": canal,
                    "cliente": cliente,
                    "nfNumero": nf_numero,
                    "statusAntes": status_antes,
                    "statusDepois": novo_status,
                    "quemSeparou": quem,
                    "transportadora": transp,
                    "codigoRastreio": rastreio,
                    "aviso": "Controle operacional da expedição atualizado no Nexus (sem alterar Tiny e sem movimentar estoque_atual).",
                }))
            })
        },
    )
    .await
}

pub async fn post_despachar_tiny(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(tiny_pedido_id): Path<i64>,
    Query(c): Query<Confirmar>,
    Json(body): Json<DespacharTinyBody>,
) -> Result<Response, ErroApi> {
    let autor = if ctx.display_name.trim().is_empty() {
        "Operador"
    } else {
        ctx.display_name.trim()
    };
    let r = despachar_tiny_service(state.db.pool(), tiny_pedido_id, body, autor, c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}
