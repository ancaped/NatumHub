//! Handlers HTTP de Vendas Online (E-commerce Tiny ERP — somente leitura no Tiny).

use std::collections::HashMap;
use std::sync::Arc;

use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use chrono::{Duration, Local, NaiveDate};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;

use crate::core::acao::{corpo_acao, Confirmar, ErroApi, RespostaAcao};
use crate::handlers::AppState;
use crate::modules::geral::audit;
use crate::modules::geral::auth::models::AuthContext;

use super::impacto::{calcular_impacto_previa, diagnosticar_e_marcar_nf_dgi, inicio_mes_corrente};
use super::models::CanalContagem;
use super::sku_map::{
    listar_skus_sem_mapa, listar_todos_skus_mapa, recalcular_duplicados_e_itens,
    salvar_mapeamento_manual, MapearSkuInput,
};
use super::sync::{iniciar_sync_tiny_background, processar_webhook_tiny, SyncOptions};
use super::tiny_client::tiny_token_source;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumoParams {
    pub dias: Option<i32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VendasProdutosParams {
    pub dias: Option<i32>,
    pub canal: Option<String>,
    pub search: Option<String>,
    pub somente_meses_fechados: Option<bool>,
    pub limit: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PedidosParams {
    pub canal: Option<String>,
    pub situacao: Option<String>,
    pub situacao_grupo: Option<String>,
    pub data_inicio: Option<String>,
    pub data_fim: Option<String>,
    pub search: Option<String>,
    pub page: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuscaSimplesParams {
    pub search: Option<String>,
    pub filtro: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactoParams {
    pub dias: Option<i32>,
    pub top: Option<usize>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRequestBody {
    pub dias: Option<i32>,
    #[serde(default)]
    pub modo_previa: bool,
    #[serde(default)]
    pub forcar_detalhe: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct WebhookSecretQuery {
    pub secret: Option<String>,
}

/// GET /api/vendas/online/resumo
pub async fn get_resumo(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ResumoParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let dias = q.dias.unwrap_or(90).clamp(1, 365);
    let hoje = Local::now().date_naive();
    let corte_mes_atual = inicio_mes_corrente(hoje);

    let ultima_sync = sqlx::query(
        "SELECT id, tipo, modo_previa, status, iniciado_em, finalizado_em,
                pedidos_lidos, pedidos_gravados, nfs_vinculadas, erros_count, ultimo_erro
         FROM ecommerce_sync_runs
         ORDER BY id DESC
         LIMIT 1",
    )
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .map(|r| {
        json!({
            "id": r.get::<i64, _>(0),
            "tipo": r.get::<String, _>(1),
            "modoPrevia": r.get::<bool, _>(2),
            "status": r.get::<String, _>(3),
            "iniciadoEm": r.get::<chrono::DateTime<chrono::Utc>, _>(4).to_rfc3339(),
            "finalizadoEm": r.get::<Option<chrono::DateTime<chrono::Utc>>, _>(5).map(|d| d.to_rfc3339()),
            "pedidosLidos": r.get::<i32, _>(6),
            "pedidosGravados": r.get::<i32, _>(7),
            "nfsVinculadas": r.get::<i32, _>(8),
            "errosCount": r.get::<i32, _>(9),
            "ultimoErro": r.get::<Option<String>, _>(10),
        })
    });

    let canal_rows = sqlx::query(
        "SELECT canal,
                COUNT(*)::bigint AS total,
                COUNT(*) FILTER (WHERE situacao_grupo = 'aberto')::bigint AS abertos,
                COUNT(*) FILTER (WHERE situacao_grupo = 'faturado')::bigint AS faturados,
                COUNT(*) FILTER (WHERE situacao_grupo = 'cancelado')::bigint AS cancelados,
                COALESCE(SUM(valor_total) FILTER (WHERE situacao_grupo <> 'cancelado'), 0)::float8 AS valor
         FROM ecommerce_pedidos
         WHERE data_pedido >= (CURRENT_DATE - ($1::int * INTERVAL '1 day'))
         GROUP BY canal
         ORDER BY total DESC, canal ASC",
    )
    .bind(dias)
    .fetch_all(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao ler resumo por canal: {e}")))?;

    let por_canal: Vec<CanalContagem> = canal_rows
        .into_iter()
        .map(|r| CanalContagem {
            canal: r.get(0),
            total_pedidos: r.get(1),
            pedidos_abertos: r.get(2),
            pedidos_faturados: r.get(3),
            pedidos_cancelados: r.get(4),
            valor_total: r.get(5),
        })
        .collect();

    let mes_rows = sqlx::query(
        "SELECT TO_CHAR(DATE_TRUNC('month', p.data_pedido), 'YYYY-MM') AS mes,
                COUNT(DISTINCT p.tiny_pedido_id)::bigint AS pedidos,
                COALESCE(SUM(p.valor_total), 0)::float8 AS valor,
                (p.data_pedido < $2) AS mes_fechado
         FROM ecommerce_pedidos p
         WHERE p.situacao_grupo = 'faturado'
           AND p.dedup_dgi_nf = FALSE
           AND p.data_pedido >= (CURRENT_DATE - ($1::int * INTERVAL '1 day'))
         GROUP BY 1, 4
         ORDER BY 1 ASC",
    )
    .bind(dias)
    .bind(corte_mes_atual)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let por_mes: Vec<Value> = mes_rows
        .into_iter()
        .map(|r| {
            json!({
                "mes": r.get::<String, _>(0),
                "pedidos": r.get::<i64, _>(1),
                "valorTotal": r.get::<f64, _>(2),
                "mesFechado": r.get::<bool, _>(3),
            })
        })
        .collect();

    let sku_stats = sqlx::query(
        "SELECT COUNT(DISTINCT sku_tiny)::bigint,
                COUNT(DISTINCT sku_tiny) FILTER (WHERE status_mapeamento <> 'sem_mapa')::bigint,
                COUNT(DISTINCT sku_tiny) FILTER (WHERE status_mapeamento = 'sem_mapa')::bigint
         FROM ecommerce_pedido_itens",
    )
    .fetch_one(pool)
    .await
    .ok();

    let (total_skus, skus_mapeados, skus_sem_mapa) = sku_stats
        .map(|r| (r.get::<i64, _>(0), r.get::<i64, _>(1), r.get::<i64, _>(2)))
        .unwrap_or((0, 0, 0));

    let duplicados_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM ecommerce_sku_map WHERE ativo = TRUE AND duplicado_tiny = TRUE",
    )
    .fetch_one(pool)
    .await
    .unwrap_or(0);

    let pct_mapeados = if total_skus > 0 {
        ((skus_mapeados as f64 / total_skus as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    let diag_stats = sqlx::query(
        "SELECT COUNT(*) FILTER (WHERE nf_numero IS NOT NULL AND TRIM(nf_numero) <> '')::bigint,
                COUNT(*) FILTER (WHERE dedup_dgi_nf = TRUE)::bigint
         FROM ecommerce_pedidos",
    )
    .fetch_one(pool)
    .await
    .ok();
    let (nf_total, nf_dup) = diag_stats
        .map(|r| (r.get::<i64, _>(0), r.get::<i64, _>(1)))
        .unwrap_or((0, 0));
    let diag_nf = super::models::DiagnosticoNfDgi {
        total_pedidos_com_nf: nf_total,
        total_nfs_em_vendas_dgi: nf_dup,
        total_nfs_em_sales_orders_dgi: 0,
        amostra_nfs_duplicadas: Vec::new(),
        recomendacao: if nf_total == 0 {
            "Nenhuma NF vinculada aos pedidos Tiny ainda.".to_string()
        } else if nf_dup == 0 {
            "NF série 2 Realce separada do DGI — vendas somadas sem duplicidade.".to_string()
        } else {
            format!("{nf_dup} NF(s) deduplicadas por colisão com DGI.")
        },
    };

    let total_pedidos: i64 = por_canal.iter().map(|c| c.total_pedidos).sum();
    let total_abertos: i64 = por_canal.iter().map(|c| c.pedidos_abertos).sum();
    let total_faturados: i64 = por_canal.iter().map(|c| c.pedidos_faturados).sum();
    let total_cancelados: i64 = por_canal.iter().map(|c| c.pedidos_cancelados).sum();
    let valor_total: f64 = por_canal.iter().map(|c| c.valor_total).sum();
    let token_src = tiny_token_source(&state.db).await;

    Ok((
        StatusCode::OK,
        Json(json!({
            "tokenConfigurado": token_src.is_some(),
            "tokenOrigem": token_src,
            "ativadoNaProducao": true,
            "dias": dias,
            "corteMesAtual": corte_mes_atual.format("%Y-%m-%d").to_string(),
            "ultimaSync": ultima_sync,
            "totais": {
                "pedidos": total_pedidos,
                "abertos": total_abertos,
                "faturados": total_faturados,
                "cancelados": total_cancelados,
                "valorTotal": (valor_total * 100.0).round() / 100.0,
            },
            "porCanal": por_canal,
            "porMes": por_mes,
            "skusResumo": {
                "totalDistintos": total_skus,
                "mapeados": skus_mapeados,
                "semMapa": skus_sem_mapa,
                "pctMapeados": pct_mapeados,
                "duplicadosCount": duplicados_count,
            },
            "diagnosticoNfDgi": diag_nf,
        })),
    )
        .into_response())
}

/// GET /api/vendas/online/vendas-produtos
/// Ranking de vendas no e-commerce por produto, por canal e por mês fechado + comparação com fábrica.
pub async fn get_vendas_produtos(
    State(state): State<Arc<AppState>>,
    Query(q): Query<VendasProdutosParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let dias = q.dias.unwrap_or(90).clamp(1, 365);
    let somente_fechados = q.somente_meses_fechados.unwrap_or(true);
    let limite = q.limit.unwrap_or(100).clamp(1, 500);
    let hoje = Local::now().date_naive();
    let corte_mes_atual = inicio_mes_corrente(hoje);
    let inicio_janela = hoje - Duration::days(dias as i64);
    let meses_fechados = super::impacto::contar_meses_fechados(inicio_janela, hoje);

    let canal_filter = q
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

    let rows = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd,
                CASE WHEN it.eh_kit THEN
                    it.valor_total * k.quantidade / NULLIF(SUM(k.quantidade) OVER (PARTITION BY it.id), 0)
                ELSE it.valor_total END AS valor,
                p.canal,
                TO_CHAR(DATE_TRUNC('month', p.data_pedido), 'YYYY-MM') AS mes,
                (p.data_pedido < $2) AS mes_fechado
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'faturado'
              AND p.dedup_dgi_nf = FALSE
              AND p.data_pedido >= $1
              AND ($3::boolean = FALSE OR p.data_pedido < $2)
              AND ($4::text IS NULL OR p.canal = $4)
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        ),
        por_produto AS (
            SELECT ie.codigo_nexus,
                   SUM(ie.qtd)::float8 AS unidades_ecom,
                   SUM(ie.valor)::float8 AS valor_ecom,
                   SUM(CASE WHEN ie.mes_fechado THEN ie.qtd ELSE 0 END)::float8 AS unidades_fechados
            FROM itens_explodidos ie
            GROUP BY ie.codigo_nexus
        ),
        fabrica_janela AS (
            SELECT v.prod_code AS codigo,
                   COALESCE(SUM(v.qty), 0)::float8 AS unidades_fabrica
            FROM vendas v
            WHERE v.date_str::date >= $1
              AND ($3::boolean = FALSE OR v.date_str::date < $2)
            GROUP BY v.prod_code
        )
        SELECT pp.codigo_nexus,
               COALESCE(pr.descricao, pp.codigo_nexus) AS descricao,
               COALESCE(pr.linha_prefix, '') AS linha_prefix,
               pp.unidades_ecom,
               pp.valor_ecom,
               pp.unidades_fechados,
               COALESCE(pr.media_levantamento, 0)::float8 AS media_fabrica,
               COALESCE(fj.unidades_fabrica, 0)::float8 AS unidades_fabrica_janela
        FROM por_produto pp
        LEFT JOIN produtos pr ON pr.codigo = pp.codigo_nexus
        LEFT JOIN fabrica_janela fj ON fj.codigo = pp.codigo_nexus
        WHERE ($5::text IS NULL OR LOWER(pp.codigo_nexus) LIKE $5 OR LOWER(COALESCE(pr.descricao, '')) LIKE $5)
        ORDER BY pp.unidades_ecom DESC, pp.codigo_nexus ASC
        LIMIT $6",
    )
    .bind(inicio_janela)
    .bind(corte_mes_atual)
    .bind(somente_fechados)
    .bind(canal_filter)
    .bind(&search_like)
    .bind(limite)
    .fetch_all(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao consultar vendas por produto: {e}")))?;

    // Breakdown por canal e por mês para os códigos retornados
    let canal_break_rows = sqlx::query(
        "SELECT CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                p.canal,
                COALESCE(SUM(CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END), 0)::float8 AS qtd
         FROM ecommerce_pedido_itens it
         JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
         LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
         WHERE p.situacao_grupo = 'faturado'
           AND p.dedup_dgi_nf = FALSE
           AND p.data_pedido >= $1
           AND ($2::boolean = FALSE OR p.data_pedido < $3)
           AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
         GROUP BY 1, 2",
    )
    .bind(inicio_janela)
    .bind(somente_fechados)
    .bind(corte_mes_atual)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut canais_por_produto: HashMap<String, HashMap<String, f64>> = HashMap::new();
    for cr in canal_break_rows {
        let Some(cod) = cr.get::<Option<String>, _>(0) else { continue };
        let canal: String = cr.get(1);
        let qtd: f64 = cr.get(2);
        canais_por_produto.entry(cod).or_default().insert(canal, (qtd * 100.0).round() / 100.0);
    }

    let itens: Vec<Value> = rows
        .into_iter()
        .enumerate()
        .map(|(idx, r)| {
            let codigo: String = r.get(0);
            let unidades_ecom: f64 = r.get(3);
            let valor_ecom: f64 = r.get(4);
            let unidades_fechados: f64 = r.get(5);
            let media_fabrica: f64 = r.get(6);
            let unidades_fabrica_janela: f64 = r.get(7);
            let media_ecom = (unidades_fechados / meses_fechados as f64 * 100.0).round() / 100.0;
            let total_un = unidades_ecom + unidades_fabrica_janela;
            let participacao_ecom_pct = if total_un > 0.0 {
                ((unidades_ecom / total_un) * 1000.0).round() / 10.0
            } else {
                0.0
            };

            json!({
                "ranking": idx + 1,
                "codigoNexus": codigo,
                "descricao": r.get::<String, _>(1),
                "linhaPrefix": r.get::<String, _>(2),
                "unidadesEcommerce": (unidades_ecom * 100.0).round() / 100.0,
                "valorEcommerce": (valor_ecom * 100.0).round() / 100.0,
                "unidadesFabrica": (unidades_fabrica_janela * 100.0).round() / 100.0,
                "participacaoEcommercePct": participacao_ecom_pct,
                "mediaMensalFabrica": (media_fabrica * 100.0).round() / 100.0,
                "mediaMensalEcommerceFechados": media_ecom,
                "mediaMensalCombinadaPrevia": ((media_fabrica + media_ecom) * 100.0).round() / 100.0,
                "porCanal": canais_por_produto.get(&codigo).cloned().unwrap_or_default(),
            })
        })
        .collect();

    Ok((
        StatusCode::OK,
        Json(json!({
            "dias": dias,
            "somenteMesesFechados": somente_fechados,
            "mesesFechadosConsiderados": meses_fechados,
            "corteMesAtual": corte_mes_atual.format("%Y-%m-%d").to_string(),
            "itens": itens,
        })),
    )
        .into_response())
}

/// GET /api/vendas/online/pedidos
pub async fn get_pedidos(
    State(state): State<Arc<AppState>>,
    Query(q): Query<PedidosParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let page = q.page.unwrap_or(1).max(1);
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let offset = (page - 1) * limit;

    let canal = q.canal.as_deref().map(str::trim).filter(|s| !s.is_empty() && *s != "todos");
    let situacao_grupo = q
        .situacao_grupo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "todos");
    let situacao = q.situacao.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let data_inicio = q
        .data_inicio
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok());
    let data_fim = q
        .data_fim
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok());
    let search_like = q
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let total: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)
         FROM ecommerce_pedidos p
         WHERE ($1::text IS NULL OR p.canal = $1)
           AND ($2::text IS NULL OR p.situacao_grupo = $2)
           AND ($3::text IS NULL OR LOWER(p.situacao) = LOWER($3))
           AND ($4::date IS NULL OR p.data_pedido >= $4)
           AND ($5::date IS NULL OR p.data_pedido <= $5)
           AND ($6::text IS NULL OR (
                LOWER(COALESCE(p.numero, '')) LIKE $6
                OR LOWER(COALESCE(p.numero_ecommerce, '')) LIKE $6
                OR LOWER(COALESCE(p.cliente_nome, '')) LIKE $6
                OR LOWER(COALESCE(p.nf_numero, '')) LIKE $6
                OR EXISTS (
                    SELECT 1 FROM ecommerce_pedido_itens it
                    WHERE it.tiny_pedido_id = p.tiny_pedido_id
                      AND (LOWER(it.sku_tiny) LIKE $6 OR LOWER(COALESCE(it.codigo_nexus, '')) LIKE $6)
                )
           ))",
    )
    .bind(canal)
    .bind(situacao_grupo)
    .bind(situacao)
    .bind(data_inicio)
    .bind(data_fim)
    .bind(&search_like)
    .fetch_one(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao contar pedidos Tiny: {e}")))?;

    let rows = sqlx::query(
        "SELECT p.tiny_pedido_id, p.numero, p.numero_ecommerce, p.canal, p.data_pedido,
                p.situacao, p.situacao_grupo, p.cliente_nome, p.valor_total::float8,
                p.tiny_nf_id, p.nf_numero, p.nf_serie, p.nf_chave_acesso,
                p.nf_data_emissao, p.nf_situacao, p.dedup_dgi_nf, p.sincronizado_em,
                COALESCE(p.exp_transportadora, p.forma_envio, p.transportadora_tiny),
                COALESCE(p.exp_rastreio, p.codigo_rastreio),
                p.exp_status
         FROM ecommerce_pedidos p
         WHERE ($1::text IS NULL OR p.canal = $1)
           AND ($2::text IS NULL OR p.situacao_grupo = $2)
           AND ($3::text IS NULL OR LOWER(p.situacao) = LOWER($3))
           AND ($4::date IS NULL OR p.data_pedido >= $4)
           AND ($5::date IS NULL OR p.data_pedido <= $5)
           AND ($6::text IS NULL OR (
                LOWER(COALESCE(p.numero, '')) LIKE $6
                OR LOWER(COALESCE(p.numero_ecommerce, '')) LIKE $6
                OR LOWER(COALESCE(p.cliente_nome, '')) LIKE $6
                OR LOWER(COALESCE(p.nf_numero, '')) LIKE $6
                OR EXISTS (
                    SELECT 1 FROM ecommerce_pedido_itens it
                    WHERE it.tiny_pedido_id = p.tiny_pedido_id
                      AND (LOWER(it.sku_tiny) LIKE $6 OR LOWER(COALESCE(it.codigo_nexus, '')) LIKE $6)
                )
           ))
         ORDER BY p.data_pedido DESC NULLS LAST, p.tiny_pedido_id DESC
         LIMIT $7 OFFSET $8",
    )
    .bind(canal)
    .bind(situacao_grupo)
    .bind(situacao)
    .bind(data_inicio)
    .bind(data_fim)
    .bind(&search_like)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao listar pedidos Tiny: {e}")))?;

    let ids: Vec<i64> = rows.iter().map(|r| r.get(0)).collect();
    let itens_rows = if ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query(
            "SELECT tiny_pedido_id, seq_item, id_produto_tiny, sku_tiny, gtin, descricao_tiny,
                    quantidade::float8, valor_unitario::float8, valor_total::float8,
                    codigo_nexus, eh_kit, status_mapeamento
             FROM ecommerce_pedido_itens
             WHERE tiny_pedido_id = ANY($1)
             ORDER BY tiny_pedido_id, seq_item",
        )
        .bind(&ids)
        .fetch_all(pool)
        .await
        .unwrap_or_default()
    };

    let mut itens_map: HashMap<i64, Vec<Value>> = HashMap::new();
    for ir in itens_rows {
        let tid: i64 = ir.get(0);
        itens_map.entry(tid).or_default().push(json!({
            "seqItem": ir.get::<i32, _>(1),
            "idProdutoTiny": ir.get::<Option<i64>, _>(2),
            "skuTiny": ir.get::<String, _>(3),
            "gtin": ir.get::<Option<String>, _>(4),
            "descricaoTiny": ir.get::<Option<String>, _>(5),
            "quantidade": ir.get::<f64, _>(6),
            "valorUnitario": ir.get::<f64, _>(7),
            "valorTotal": ir.get::<f64, _>(8),
            "codigoNexus": ir.get::<Option<String>, _>(9),
            "ehKit": ir.get::<bool, _>(10),
            "statusMapeamento": ir.get::<String, _>(11),
        }));
    }

    let pedidos: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let tid: i64 = r.get(0);
            json!({
                "tinyPedidoId": tid,
                "numero": r.get::<Option<String>, _>(1),
                "numeroEcommerce": r.get::<Option<String>, _>(2),
                "canal": r.get::<String, _>(3),
                "dataPedido": r.get::<Option<NaiveDate>, _>(4).map(|d| d.format("%Y-%m-%d").to_string()),
                "situacao": r.get::<String, _>(5),
                "situacaoGrupo": r.get::<String, _>(6),
                "clienteNome": r.get::<Option<String>, _>(7),
                "valorTotal": r.get::<f64, _>(8),
                "tinyNfId": r.get::<Option<i64>, _>(9),
                "nfNumero": r.get::<Option<String>, _>(10),
                "nfSerie": r.get::<Option<String>, _>(11),
                "nfChaveAcesso": r.get::<Option<String>, _>(12),
                "nfDataEmissao": r.get::<Option<NaiveDate>, _>(13).map(|d| d.format("%Y-%m-%d").to_string()),
                "nfSituacao": r.get::<Option<String>, _>(14),
                "dedupDgiNf": r.get::<bool, _>(15),
                "sincronizadoEm": r.get::<chrono::DateTime<chrono::Utc>, _>(16).to_rfc3339(),
                "formaEnvio": r.get::<Option<String>, _>(17),
                "codigoRastreio": r.get::<Option<String>, _>(18),
                "expStatus": r.get::<String, _>(19),
                "itens": itens_map.remove(&tid).unwrap_or_default(),
            })
        })
        .collect();

    Ok((
        StatusCode::OK,
        Json(json!({
            "total": total,
            "page": page,
            "limit": limit,
            "pedidos": pedidos,
        })),
    )
        .into_response())
}

/// GET /api/vendas/online/pedidos-abertos-produto
pub async fn get_pedidos_abertos_produto(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BuscaSimplesParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let search_like = q
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let rows = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd,
                p.tiny_pedido_id,
                p.canal,
                it.eh_kit
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'aberto'
              AND COALESCE(p.exp_status, 'Pendente') NOT IN ('Despachado', 'Cancelado')
              AND COALESCE(LOWER(p.situacao), '') NOT IN ('cancelado', 'enviado', 'entregue', 'faturado')
              AND p.dedup_dgi_nf = FALSE
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        )
        SELECT ie.codigo_nexus,
               COALESCE(pr.descricao, ie.codigo_nexus) AS descricao,
               COALESCE(pr.linha_prefix, '') AS linha_prefix,
               SUM(ie.qtd)::float8 AS quantidade_aberta,
               COUNT(DISTINCT ie.tiny_pedido_id)::bigint AS qtd_pedidos,
               ARRAY_AGG(DISTINCT ie.canal) AS canais,
               BOOL_OR(ie.eh_kit) AS inclui_kit,
               COALESCE(ea.estoque, 0)::float8 AS estoque_atual
        FROM itens_explodidos ie
        LEFT JOIN produtos pr ON pr.codigo = ie.codigo_nexus
        LEFT JOIN estoque_atual ea ON ea.codigo = ie.codigo_nexus
        WHERE ($1::text IS NULL OR LOWER(ie.codigo_nexus) LIKE $1 OR LOWER(COALESCE(pr.descricao, '')) LIKE $1)
        GROUP BY ie.codigo_nexus, pr.descricao, pr.linha_prefix, ea.estoque
        ORDER BY quantidade_aberta DESC, ie.codigo_nexus ASC",
    )
    .bind(&search_like)
    .fetch_all(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao agregar pedidos abertos por produto: {e}")))?;

    let itens: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let canais: Vec<String> = r.try_get(5).unwrap_or_default();
            json!({
                "codigoNexus": r.get::<String, _>(0),
                "descricao": r.get::<String, _>(1),
                "linhaPrefix": r.get::<String, _>(2),
                "quantidadeAberta": (r.get::<f64, _>(3) * 100.0).round() / 100.0,
                "qtdPedidos": r.get::<i64, _>(4),
                "canais": canais,
                "incluiKit": r.get::<bool, _>(6),
                "estoqueAtual": r.get::<f64, _>(7),
            })
        })
        .collect();

    Ok((StatusCode::OK, Json(json!({ "itens": itens }))).into_response())
}

/// GET /api/vendas/online/skus
pub async fn get_skus(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BuscaSimplesParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let sem_mapa = listar_skus_sem_mapa(pool)
        .await
        .map_err(ErroApi::interno)?;
    let duplicados = recalcular_duplicados_e_itens(pool)
        .await
        .map_err(ErroApi::interno)?;
    let mut mapeamentos = listar_todos_skus_mapa(pool)
        .await
        .map_err(ErroApi::interno)?;

    if let Some(ref f) = q.filtro {
        match f.trim() {
            "sem_mapa" => mapeamentos.retain(|m| !m.eh_kit && m.codigo_nexus.is_none()),
            "duplicados" => mapeamentos.retain(|m| m.duplicado_tiny),
            "kits" => mapeamentos.retain(|m| m.eh_kit),
            _ => {}
        }
    }
    if let Some(s) = q.search.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let low = s.to_lowercase();
        mapeamentos.retain(|m| {
            m.sku_tiny.to_lowercase().contains(&low)
                || m.codigo_nexus
                    .as_deref()
                    .map(|c| c.to_lowercase().contains(&low))
                    .unwrap_or(false)
                || m.descricao_tiny
                    .as_deref()
                    .map(|d| d.to_lowercase().contains(&low))
                    .unwrap_or(false)
        });
    }

    Ok((
        StatusCode::OK,
        Json(json!({
            "semMapa": sem_mapa,
            "duplicados": duplicados,
            "mapeamentos": mapeamentos,
        })),
    )
        .into_response())
}

/// GET /api/vendas/online/produtos-nexus?search=...
pub async fn get_produtos_nexus_busca(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BuscaSimplesParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let search = q
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let rows = sqlx::query(
        "SELECT codigo, descricao, codigo_barras
         FROM produtos
         WHERE ($1::text IS NULL OR LOWER(codigo) LIKE $1 OR LOWER(descricao) LIKE $1 OR REPLACE(codigo, '.', '') LIKE REPLACE($1, '.', ''))
         ORDER BY codigo ASC
         LIMIT 40",
    )
    .bind(&search)
    .fetch_all(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao buscar produtos Nexus: {e}")))?;

    let itens: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "codigo": r.get::<String, _>(0),
                "descricao": r.get::<String, _>(1),
                "codigoBarras": r.get::<Option<String>, _>(2),
            })
        })
        .collect();

    Ok((StatusCode::OK, Json(json!({ "produtos": itens }))).into_response())
}

/// GET /api/vendas/online/impacto-previa
pub async fn get_impacto_previa(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ImpactoParams>,
) -> Result<Response, ErroApi> {
    let pool = state.db.pool();
    let dias = q.dias.unwrap_or(90).clamp(1, 365);
    let top = q.top.unwrap_or(10).clamp(1, 200);
    let diag = diagnosticar_e_marcar_nf_dgi(pool)
        .await
        .map_err(ErroApi::interno)?;
    let itens = calcular_impacto_previa(pool, &state.db, dias, top)
        .await
        .map_err(ErroApi::interno)?;

    let meses = itens
        .first()
        .map(|i| i.meses_fechados_considerados)
        .unwrap_or(3);

    Ok((
        StatusCode::OK,
        Json(json!({
            "dias": dias,
            "top": top,
            "mesesFechadosConsiderados": meses,
            "ativadoNaProducao": true,
            "diagnosticoNfDgi": diag,
            "itens": itens,
        })),
    )
        .into_response())
}

/// GET /api/vendas/online/diagnostico-nf-dgi
pub async fn get_diagnostico_nf_dgi(State(state): State<Arc<AppState>>) -> Result<Response, ErroApi> {
    let diag = diagnosticar_e_marcar_nf_dgi(state.db.pool())
        .await
        .map_err(ErroApi::interno)?;
    Ok((StatusCode::OK, Json(diag)).into_response())
}

/// GET /api/vendas/online/diagnostico-estoque (P2a)
pub async fn get_diagnostico_estoque(State(state): State<Arc<AppState>>) -> Result<Response, ErroApi> {
    let pool = state.db.pool();

    let resumo_row = sqlx::query(
        "SELECT
            COUNT(DISTINCT it.sku_tiny) FILTER (WHERE it.status_mapeamento = 'sem_mapa')::bigint AS skus_sem_mapa,
            COALESCE(SUM(it.quantidade) FILTER (
                WHERE it.status_mapeamento = 'sem_mapa'
                  AND p.situacao_grupo <> 'cancelado'
                  AND p.data_pedido >= (CURRENT_DATE - INTERVAL '30 days')
            ), 0)::float8 AS volume_sem_mapa_30d
         FROM ecommerce_pedido_itens it
         JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id",
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao diagnosticar SKUs sem_mapa: {e}")))?;

    let (skus_sem_mapa_count, volume_sem_mapa_30d) = resumo_row
        .map(|r| (r.get::<i64, _>(0), r.get::<f64, _>(1)))
        .unwrap_or((0, 0.0));

    let despachados_ignorados: i64 = sqlx::query_scalar(
        "SELECT COUNT(*)::bigint
         FROM ecommerce_pedidos
         WHERE situacao_grupo = 'aberto'
           AND COALESCE(exp_status, 'Pendente') IN ('Despachado', 'Cancelado')",
    )
    .fetch_one(pool)
    .await
    .unwrap_or(0);

    let amostra_rows = sqlx::query(
        "SELECT it.sku_tiny,
                MAX(it.descricao_tiny) AS descricao,
                COALESCE(SUM(it.quantidade) FILTER (
                    WHERE p.data_pedido >= (CURRENT_DATE - INTERVAL '30 days')
                      AND p.situacao_grupo <> 'cancelado'
                ), 0)::float8 AS vol_30d,
                COUNT(DISTINCT it.tiny_pedido_id)::bigint AS pedidos
         FROM ecommerce_pedido_itens it
         JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
         WHERE it.status_mapeamento = 'sem_mapa'
         GROUP BY it.sku_tiny
         ORDER BY vol_30d DESC, pedidos DESC
         LIMIT 10",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let amostra: Vec<Value> = amostra_rows
        .into_iter()
        .map(|r| {
            json!({
                "skuTiny": r.get::<String, _>(0),
                "descricao": r.get::<Option<String>, _>(1),
                "volume30d": r.get::<f64, _>(2),
                "pedidos": r.get::<i64, _>(3),
            })
        })
        .collect();

    Ok((
        StatusCode::OK,
        Json(json!({
            "skusSemMapaCount": skus_sem_mapa_count,
            "volumeSemMapa30d": volume_sem_mapa_30d,
            "pedidosAbertosTinyIgnoradosDespachados": despachados_ignorados,
            "amostraSemMapa": amostra,
        })),
    )
        .into_response())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalvarTokenBody {
    pub token: String,
}

/// POST /api/vendas/online/token?confirmar=true|false (somente supervisor)
pub async fn post_salvar_token_tiny(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(body): Json<SalvarTokenBody>,
) -> Result<Response, ErroApi> {
    if !ctx.role.is_supervisor() {
        return Err(ErroApi::sem_permissao(
            "Apenas o supervisor pode configurar o token do Tiny E-commerce.",
        ));
    }
    let limpo = body.token.trim();
    if limpo.len() < 12 {
        return Err(ErroApi::invalido("Token inválido ou muito curto."));
    }

    if !c.confirmar {
        let resp = RespostaAcao {
            previa: true,
            acao: "salvar_token_ecommerce_tiny",
            resultado: json!({
                "tamanhoToken": limpo.len(),
                "aviso": "O token será salvo de forma protegida no servidor (nunca exibido no front). Se não houver pedidos importados ainda, a carga inicial de 90 dias iniciará em segundo plano."
            }),
            confirmar: Some("repita com confirmar=true para gravar"),
        };
        return Ok((StatusCode::OK, Json(corpo_acao(&resp))).into_response());
    }

    let obfuscated = crate::modules::financeiro::models::obfuscate_token(limpo);
    state
        .db
        .save_setting("tiny_ecommerce_api_token", &obfuscated)
        .await
        .map_err(ErroApi::interno)?;

    audit::record_domain(
        state.db.pool(),
        Some(&ctx),
        "vendas_online",
        "salvar_token_ecommerce_tiny",
        "settings",
        "tiny_ecommerce_api_token",
        "Token Tiny E-commerce (Realce) atualizado pelo supervisor",
        None,
        Some(json!({ "configurado": true })),
    )
    .await;

    let qtd: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ecommerce_pedidos")
        .fetch_one(state.db.pool())
        .await
        .unwrap_or(0);
    let sync_run_id = if qtd == 0 {
        iniciar_sync_tiny_background(
            state.db.pool().clone(),
            SyncOptions {
                tipo: "previa_90d",
                dias: 90,
                modo_previa: false,
                forcar_detalhe: false,
                tiny_pedido_id_unico: None,
            },
        )
        .await
        .ok()
    } else {
        None
    };

    let resp = RespostaAcao {
        previa: false,
        acao: "salvar_token_ecommerce_tiny",
        resultado: json!({
            "tokenConfigurado": true,
            "syncIniciada": sync_run_id.is_some(),
            "runId": sync_run_id,
        }),
        confirmar: None,
    };
    Ok((StatusCode::OK, Json(corpo_acao(&resp))).into_response())
}

/// POST /api/vendas/online/sync?confirmar=true|false
pub async fn post_sync_tiny(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    body: Option<Json<SyncRequestBody>>,
) -> Result<Response, ErroApi> {
    let req = body.map(|b| b.0).unwrap_or_default();
    let dias = match req.dias {
        Some(d) => d.clamp(1, 365),
        None => {
            let qtd: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ecommerce_pedidos")
                .fetch_one(state.db.pool())
                .await
                .unwrap_or(0);
            if qtd > 0 { 2 } else { 90 }
        }
    };
    let token_src = tiny_token_source(&state.db).await;
    let token_ok = token_src.is_some();

    if !c.confirmar {
        let ultima = sqlx::query_scalar::<_, Option<chrono::DateTime<chrono::Utc>>>(
            "SELECT finalizado_em FROM ecommerce_sync_runs ORDER BY id DESC LIMIT 1",
        )
        .fetch_optional(state.db.pool())
        .await
        .ok()
        .flatten()
        .flatten()
        .map(|d| d.to_rfc3339());

        let resp = RespostaAcao {
            previa: true,
            acao: "sincronizar_tiny_ecommerce",
            resultado: json!({
                "tokenConfigurado": token_ok,
                "tokenOrigem": token_src,
                "dias": dias,
                "modoPrevia": req.modo_previa,
                "forcarDetalhe": req.forcar_detalhe,
                "ultimaSync": ultima,
                "aviso": if token_ok {
                    "Leitura somente da API Tiny v2 em segundo plano para as tabelas de e-commerce; nada é gravado no Tiny. Pedidos abertos e médias fechadas entram no cálculo de Produção."
                } else {
                    "Token da API Tiny não configurado. Use o botão Token (supervisor) ou defina TINY_API_TOKEN no servidor."
                }
            }),
            confirmar: Some("repita com confirmar=true para gravar"),
        };
        return Ok((StatusCode::OK, Json(corpo_acao(&resp))).into_response());
    }

    if !token_ok {
        return Err(ErroApi::regra(
            "Token da API Tiny não configurado. Configure no botão Token ou via TINY_API_TOKEN no servidor.",
        ));
    }

    let tipo = if req.modo_previa { "previa_90d" } else { "manual" };
    let run_id = iniciar_sync_tiny_background(
        state.db.pool().clone(),
        SyncOptions {
            tipo,
            dias,
            modo_previa: req.modo_previa,
            forcar_detalhe: req.forcar_detalhe,
            tiny_pedido_id_unico: None,
        },
    )
    .await
    .map_err(ErroApi::regra)?;

    audit::record_domain(
        state.db.pool(),
        Some(&ctx),
        "vendas_online",
        "sincronizar_tiny_ecommerce",
        "ecommerce_sync_run",
        &run_id.to_string(),
        &format!("Sync Tiny ({tipo}) iniciada em segundo plano (janela {dias}d)"),
        None,
        Some(json!({
            "dias": dias,
            "modoPrevia": req.modo_previa,
            "runId": run_id,
        })),
    )
    .await;

    let resp = RespostaAcao {
        previa: false,
        acao: "sincronizar_tiny_ecommerce",
        resultado: json!({
            "syncIniciada": true,
            "runId": run_id,
            "status": "em_andamento",
            "tipo": tipo,
            "dias": dias,
        }),
        confirmar: None,
    };
    Ok((StatusCode::OK, Json(corpo_acao(&resp))).into_response())
}

/// POST /api/vendas/online/skus/mapear?confirmar=true|false
pub async fn post_mapear_sku(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(input): Json<MapearSkuInput>,
) -> Result<Response, ErroApi> {
    let sku = input.sku_tiny.trim();
    if sku.is_empty() {
        return Err(ErroApi::invalido("skuTiny é obrigatório."));
    }
    if input.eh_kit && input.componentes.is_empty() {
        return Err(ErroApi::invalido(
            "Para mapear um kit, informe ao menos um componente Nexus.",
        ));
    }
    if !input.eh_kit
        && input
            .codigo_nexus
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .is_none()
    {
        return Err(ErroApi::invalido(
            "Informe o codigoNexus para vínculo de produto simples.",
        ));
    }

    let pool = state.db.pool();

    // Verifica existência dos códigos Nexus informados
    let codigos_check: Vec<String> = if input.eh_kit {
        input
            .componentes
            .iter()
            .map(|x| x.codigo_nexus.trim().to_string())
            .collect()
    } else {
        vec![input.codigo_nexus.clone().unwrap_or_default().trim().to_string()]
    };
    for cod in &codigos_check {
        let existe: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM produtos WHERE codigo = $1)")
                .bind(cod)
                .fetch_one(pool)
                .await
                .unwrap_or(false);
        if !existe {
            return Err(ErroApi::nao_encontrado(format!(
                "Produto Nexus '{cod}' não encontrado em `produtos`."
            )));
        }
    }

    let itens_afetados: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM ecommerce_pedido_itens WHERE sku_tiny = $1",
    )
    .bind(sku)
    .fetch_one(pool)
    .await
    .unwrap_or(0);

    if !c.confirmar {
        let resp = RespostaAcao {
            previa: true,
            acao: "mapear_sku_ecommerce",
            resultado: json!({
                "skuTiny": sku,
                "idProdutoTiny": input.id_produto_tiny,
                "ehKit": input.eh_kit,
                "codigoNexus": input.codigo_nexus,
                "componentesCount": input.componentes.len(),
                "itensPedidoAfetados": itens_afetados,
            }),
            confirmar: Some("repita com confirmar=true para gravar"),
        };
        return Ok((StatusCode::OK, Json(corpo_acao(&resp))).into_response());
    }

    salvar_mapeamento_manual(pool, &input)
        .await
        .map_err(ErroApi::regra)?;

    audit::record_domain(
        pool,
        Some(&ctx),
        "vendas_online",
        "mapear_sku_ecommerce",
        "ecommerce_sku_map",
        sku,
        &format!(
            "De/para manual SKU '{}' ({}, {} itens afetados)",
            sku,
            if input.eh_kit { "kit" } else { "simples" },
            itens_afetados
        ),
        None,
        Some(json!({
            "skuTiny": sku,
            "ehKit": input.eh_kit,
            "codigoNexus": input.codigo_nexus,
            "componentes": input.componentes.len(),
        })),
    )
    .await;

    let resp = RespostaAcao {
        previa: false,
        acao: "mapear_sku_ecommerce",
        resultado: json!({
            "skuTiny": sku,
            "ehKit": input.eh_kit,
            "codigoNexus": input.codigo_nexus,
            "itensPedidoAfetados": itens_afetados,
        }),
        confirmar: None,
    };
    Ok((StatusCode::OK, Json(corpo_acao(&resp))).into_response())
}

/// POST /api/vendas/online/webhook/tiny
/// Receptor opcional para o webhook `atualizacao_situacao_pedido` do Tiny.
/// Exige `TINY_WEBHOOK_SECRET` configurado e correspondente em `?secret=` ou `X-Tiny-Webhook-Secret`.
pub async fn post_webhook_tiny(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(q): Query<WebhookSecretQuery>,
    Json(payload): Json<Value>,
) -> Result<Response, ErroApi> {
    let expected = std::env::var("TINY_WEBHOOK_SECRET")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let Some(secret_ok) = expected else {
        return Err(ErroApi::novo(
            StatusCode::SERVICE_UNAVAILABLE,
            "webhook_nao_configurado",
            "TINY_WEBHOOK_SECRET não configurado no servidor.",
        ));
    };

    let provided = headers
        .get("x-tiny-webhook-secret")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .map(str::to_string)
        .or(q.secret.map(|s| s.trim().to_string()));

    if provided.as_deref() != Some(secret_ok.as_str()) {
        return Err(ErroApi::sem_permissao("Segredo de webhook inválido."));
    }

    let res = processar_webhook_tiny(&state.db, &payload)
        .await
        .map_err(ErroApi::regra)?;

    Ok((StatusCode::OK, Json(res)).into_response())
}
