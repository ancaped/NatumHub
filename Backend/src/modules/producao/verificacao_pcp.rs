//! Verificação 80/20 de cadastros críticos do PCP (P3).
//!
//! Avalia apenas itens ativos no horizonte de 30 dias (`prevista::previsao`, fila, plano e pedidos
//! em aberto) para não travar a operação com catálogo morto, apontando pendências de rotulagem,
//! conteúdo/peso, processo térmico de reator, caixa de expedição (`9.04`) e SKUs Tiny `sem_mapa`.

use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::core::acao::ErroApi;
use crate::core::catalogo::{param, Acao};
use crate::core::db::Db;
use crate::core::regras_produto::{
    carregar_pais_categorias, categoria_raiz, e_base, peso_kg_de_conteudo, produto_ativo,
    status_ignorados_padrao, LINHA_EFETIVA_SQL,
};
use crate::handlers::imports::clean_product_code;
use crate::handlers::AppState;
use crate::modules::producao::prevista::{self, Camada};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route(
        "/api/producao/pcp/verificacao-cadastros",
        get(get_verificacao_cadastros),
    )
}

pub fn acoes() -> Vec<Acao> {
    vec![Acao::leitura(
        "verificar_cadastros_pcp",
        "producao",
        "Verifica cadastros 80/20 críticos do PCP apenas nos itens ativos dos próximos N dias (rotulagem manual, conteúdo/peso, processo térmico do reator, caixa de expedição 9.04 e SKUs Tiny sem_mapa), sem bloquear a operação.",
        "/api/producao/pcp/verificacao-cadastros",
        vec![param(
            "dias",
            "query",
            "inteiro",
            false,
            "Janela de dias considerados ativos (padrão 30, mínimo 7, máximo 90).",
        )],
    )]
}

#[derive(Debug, Deserialize)]
pub struct VerificacaoQuery {
    pub dias: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResumoPendenciasPorTipo {
    pub sem_classificacao_rotulagem: usize,
    pub sem_conteudo_peso: usize,
    pub sem_regras_reator: usize,
    pub sem_caixa_expedicao: usize,
    pub skus_tiny_sem_mapa: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemVerificacaoPcp {
    pub codigo: String,
    pub descricao: String,
    pub linha: String,
    pub camada: String,
    pub kg_previsto: f64,
    pub pendencias: Vec<String>,
    pub urgencia_score: i64,
    pub modulo_dono: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VerificacaoPcpResponse {
    pub dias: i32,
    pub total_ativos_avaliados: usize,
    pub total_itens_com_pendencia: usize,
    pub total_pendencias: usize,
    pub percentual_coberto_80_20: f64,
    pub resumo_por_tipo: ResumoPendenciasPorTipo,
    pub itens_prioritarios: Vec<ItemVerificacaoPcp>,
}

#[derive(Debug, Clone)]
pub struct CandidatoPcp {
    pub codigo: String,
    pub descricao: String,
    pub linha: String,
    pub camada: String,
    pub kg_previsto: f64,
    pub tem_ordem_ou_pedido: bool,
    pub e_base: bool,
    pub tem_rotulagem_definida: bool,
    pub tem_peso_valido: bool,
    pub tem_regra_reator: bool,
    pub tem_caixa_expedicao: bool,
}

#[derive(Debug, Clone)]
pub struct TinySemMapaPcp {
    pub sku_tiny: String,
    pub descricao: String,
    pub volume_30d: f64,
}

/// Avalia pendências cadastrais nos itens ativos (80/20) e ordena por urgência.
pub fn avaliar_cadastros_pcp(
    dias: i32,
    candidatos: &[CandidatoPcp],
    skus_tiny_sem_mapa: &[TinySemMapaPcp],
) -> VerificacaoPcpResponse {
    let mut resumo = ResumoPendenciasPorTipo::default();
    resumo.skus_tiny_sem_mapa = skus_tiny_sem_mapa.len();

    let avaliados: Vec<&CandidatoPcp> = candidatos.iter().filter(|c| !c.e_base).collect();
    let total_ativos = avaliados.len();
    let mut completos = 0usize;
    let mut itens_prioritarios = Vec::new();

    for c in avaliados {
        let mut pendencias = Vec::new();
        let mut peso_extra = 0i64;
        if !c.tem_rotulagem_definida {
            pendencias.push("sem_classificacao_rotulagem".to_string());
            resumo.sem_classificacao_rotulagem += 1;
            peso_extra += 50;
        }
        if !c.tem_peso_valido {
            pendencias.push("sem_conteudo_peso".to_string());
            resumo.sem_conteudo_peso += 1;
            peso_extra += 80;
        }
        if !c.tem_regra_reator {
            pendencias.push("sem_regras_reator".to_string());
            resumo.sem_regras_reator += 1;
            peso_extra += 60;
        }
        if !c.tem_caixa_expedicao {
            pendencias.push("sem_caixa_expedicao".to_string());
            resumo.sem_caixa_expedicao += 1;
            peso_extra += 40;
        }

        if pendencias.is_empty() {
            completos += 1;
            continue;
        }

        let modulo_dono = if pendencias.len() == 1 && pendencias[0] == "sem_caixa_expedicao" {
            "expedicao_alocacao".to_string()
        } else {
            "producao".to_string()
        };

        let bonus_ordem = if c.tem_ordem_ou_pedido { 200 } else { 0 };
        let kg_pts = c.kg_previsto.max(0.0).min(500.0).round() as i64;
        let urgencia_score = (pendencias.len() as i64 * 100) + bonus_ordem + peso_extra + kg_pts;

        itens_prioritarios.push(ItemVerificacaoPcp {
            codigo: c.codigo.clone(),
            descricao: c.descricao.clone(),
            linha: c.linha.clone(),
            camada: c.camada.clone(),
            kg_previsto: (c.kg_previsto * 10.0).round() / 10.0,
            pendencias,
            urgencia_score,
            modulo_dono,
        });
    }

    for sku in skus_tiny_sem_mapa {
        let vol_pts = sku.volume_30d.max(0.0).min(500.0).round() as i64;
        itens_prioritarios.push(ItemVerificacaoPcp {
            codigo: sku.sku_tiny.clone(),
            descricao: if sku.descricao.trim().is_empty() {
                "SKU Tiny sem vínculo".to_string()
            } else {
                sku.descricao.clone()
            },
            linha: "E-commerce Tiny".to_string(),
            camada: "tiny_sem_mapa".to_string(),
            kg_previsto: (sku.volume_30d * 10.0).round() / 10.0,
            pendencias: vec!["skus_tiny_sem_mapa".to_string()],
            urgencia_score: 250 + vol_pts,
            modulo_dono: "vendas_online".to_string(),
        });
    }

    itens_prioritarios.sort_by(|a, b| {
        b.urgencia_score
            .cmp(&a.urgencia_score)
            .then_with(|| a.codigo.cmp(&b.codigo))
    });

    let total_pendencias = resumo.sem_classificacao_rotulagem
        + resumo.sem_conteudo_peso
        + resumo.sem_regras_reator
        + resumo.sem_caixa_expedicao
        + resumo.skus_tiny_sem_mapa;

    let percentual_coberto_80_20 = if total_ativos == 0 {
        100.0
    } else {
        ((completos as f64 / total_ativos as f64) * 1000.0).round() / 10.0
    };

    VerificacaoPcpResponse {
        dias,
        total_ativos_avaliados: total_ativos,
        total_itens_com_pendencia: itens_prioritarios.len(),
        total_pendencias,
        percentual_coberto_80_20,
        resumo_por_tipo: resumo,
        itens_prioritarios,
    }
}

pub async fn executar_verificacao_pcp(db: &Db, dias: i32) -> Result<VerificacaoPcpResponse, ErroApi> {
    let pool: &PgPool = db.pool();
    let dias = dias.clamp(7, 90);
    let hoje = crate::modules::producao::cobertura::store::hoje_brasil();
    let limite_data = hoje + chrono::Duration::days(dias as i64);

    // 1. Itens ativos na previsão de Produção nos próximos `dias` dias
    let prev = prevista::listar(db).await?;
    #[derive(Default)]
    struct AtivoMeta {
        camada: String,
        kg: f64,
        ordem_ou_pedido: bool,
    }
    let mut ativos_map: HashMap<String, AtivoMeta> = HashMap::new();

    for it in &prev.itens {
        if let Some(d) = it.dia {
            if d > limite_data {
                continue;
            }
        }
        let cod = clean_product_code(&it.codigo);
        let entry = ativos_map.entry(cod).or_default();
        entry.kg += it.kg.unwrap_or(0.0).max(0.0);
        let camada_str = match it.camada {
            Camada::Ordem => {
                entry.ordem_ou_pedido = true;
                "ordem"
            }
            Camada::FilaManual => {
                entry.ordem_ou_pedido = true;
                "fila_manual"
            }
            Camada::FilaAutomatica => "fila_automatica",
        };
        if entry.camada.is_empty() || camada_str == "ordem" {
            entry.camada = camada_str.to_string();
        }
    }

    // Também considera pedidos de venda em aberto dentro da janela ativa.
    let open_st = crate::core::sales_open::OPEN_STATUS_SQL;
    let sales_sql = format!(
        "SELECT DISTINCT TRIM(soi.c_cod_prod)
         FROM sales_order_items soi
         JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
         WHERE {open_st} AND (soi.n_qtde > soi.n_qtde_fat)"
    );
    if let Ok(rows) = sqlx::query(&sales_sql).fetch_all(pool).await {
        for r in rows {
            let cod = clean_product_code(&r.get::<String, _>(0));
            let entry = ativos_map.entry(cod).or_default();
            entry.ordem_ou_pedido = true;
            if entry.camada.is_empty() {
                entry.camada = "pedido_aberto".to_string();
            }
        }
    }

    let mut candidatos = Vec::new();
    if !ativos_map.is_empty() {
        let ignorados = status_ignorados_padrao();
        let pais = carregar_pais_categorias(pool).await.unwrap_or_default();

        // Produtos com caixa 9.04 ligada (Expedição, Fórmula ou Kit)
        let mut com_caixa_904: HashSet<String> = HashSet::new();
        for sql in [
            "SELECT DISTINCT TRIM(produto_codigo) FROM expedicao_produto_caixa WHERE caixa_id IS NOT NULL",
            "SELECT DISTINCT TRIM(product_code) FROM formulations WHERE TRIM(ingredient_code) LIKE '9.04.%'",
            "SELECT DISTINCT TRIM(kit_codigo) FROM kit_composicao WHERE TRIM(componente_codigo) LIKE '9.04.%'",
        ] {
            if let Ok(rows) = sqlx::query_scalar::<_, String>(sql).fetch_all(pool).await {
                for c in rows {
                    com_caixa_904.insert(clean_product_code(&c));
                }
            }
        }

        let prod_sql = format!(
            "SELECT p.codigo, COALESCE(p.descricao, '') AS descricao,
                    COALESCE(cl.nome_linha, {linha}) AS linha,
                    p.tipo,
                    p.conteudo_valor::float8 AS conteudo_valor,
                    p.conteudo_unidade,
                    COALESCE(NULLIF(TRIM(o.status_produto), ''), 'ativo') AS status_prod,
                    o.visivel,
                    COALESCE(o.categoria_produto, '') AS categoria,
                    o.rotulagem_manual,
                    NULLIF(TRIM(COALESCE(o.processo_termico, '')), '') AS processo_termico
             FROM produtos p
             LEFT JOIN overrides_produtos o ON o.codigo = p.codigo
             LEFT JOIN config_linhas cl ON {linha} = cl.linha_prefix",
            linha = LINHA_EFETIVA_SQL
        );
        if let Ok(rows) = sqlx::query(&prod_sql).fetch_all(pool).await {
            for r in rows {
                let codigo: String = r.get(0);
                let clean = clean_product_code(&codigo);
                let Some(meta) = ativos_map.get(&clean) else {
                    continue;
                };
                let status_prod: String = r.get(6);
                let visivel: Option<i32> = r.get(7);
                if !produto_ativo(&status_prod, visivel, &ignorados) {
                    continue;
                }
                let tipo: Option<String> = r.get(3);
                let cat_raw: String = r.get(8);
                let cat_raiz = categoria_raiz(&cat_raw, &pais);
                let is_base = e_base(tipo.as_deref(), &cat_raiz, &status_prod);
                let cv: Option<f64> = r.get(4);
                let cu: Option<String> = r.get(5);
                let rotulagem_manual: Option<bool> = r.get(9);
                let processo_termico: Option<String> = r.get(10);

                candidatos.push(CandidatoPcp {
                    codigo: clean.clone(),
                    descricao: r.get(1),
                    linha: r.get(2),
                    camada: meta.camada.clone(),
                    kg_previsto: meta.kg,
                    tem_ordem_ou_pedido: meta.ordem_ou_pedido,
                    e_base: is_base,
                    tem_rotulagem_definida: rotulagem_manual.is_some(),
                    tem_peso_valido: peso_kg_de_conteudo(cv, cu.as_deref()).is_some(),
                    tem_regra_reator: processo_termico.is_some(),
                    tem_caixa_expedicao: com_caixa_904.contains(&clean),
                });
            }
        }
    }

    // 2. SKUs Tiny sem_mapa ativos nos últimos `dias` dias
    let mut tiny_sem_mapa = Vec::new();
    if let Ok(rows) = sqlx::query(
        "SELECT it.sku_tiny,
                COALESCE(MAX(it.descricao_tiny), '') AS descricao,
                COALESCE(SUM(it.quantidade), 0)::float8 AS vol
         FROM ecommerce_pedido_itens it
         JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
         WHERE it.status_mapeamento = 'sem_mapa'
           AND p.situacao_grupo <> 'cancelado'
           AND p.data_pedido >= (CURRENT_DATE - make_interval(days => $1))
         GROUP BY it.sku_tiny
         ORDER BY vol DESC
         LIMIT 50",
    )
    .bind(dias)
    .fetch_all(pool)
    .await
    {
        for r in rows {
            tiny_sem_mapa.push(TinySemMapaPcp {
                sku_tiny: r.get(0),
                descricao: r.get(1),
                volume_30d: r.get(2),
            });
        }
    }

    Ok(avaliar_cadastros_pcp(dias, &candidatos, &tiny_sem_mapa))
}

pub async fn get_verificacao_cadastros(
    State(state): State<Arc<AppState>>,
    Query(q): Query<VerificacaoQuery>,
) -> Result<impl IntoResponse, ErroApi> {
    let dias = q.dias.unwrap_or(30);
    let resp = executar_verificacao_pcp(&state.db, dias).await?;
    Ok((StatusCode::OK, Json(resp)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cand(codigo: &str, kg: f64, rot: bool, peso: bool, reator: bool, caixa: bool) -> CandidatoPcp {
        CandidatoPcp {
            codigo: codigo.into(),
            descricao: format!("Produto {codigo}"),
            linha: "Linha Teste".into(),
            camada: "ordem".into(),
            kg_previsto: kg,
            tem_ordem_ou_pedido: true,
            e_base: false,
            tem_rotulagem_definida: rot,
            tem_peso_valido: peso,
            tem_regra_reator: reator,
            tem_caixa_expedicao: caixa,
        }
    }

    #[test]
    fn verificacao_pcp_prioriza_por_urgencia_e_roteia_modulos() {
        let mut base = cand("BASE.1", 300.0, false, false, false, false);
        base.e_base = true; // bases não entram na cobrança de peso/caixa/rotulagem de acabado
        let cands = vec![
            base,
            cand("1.01.001", 100.0, true, true, true, true),    // 100% ok
            cand("1.01.002", 200.0, true, true, true, false),   // só falta caixa -> expedicao_alocacao
            cand("1.01.003", 150.0, false, false, false, true), // falta rot/peso/reator -> producao
        ];
        let tiny = vec![TinySemMapaPcp {
            sku_tiny: "TINY-X".into(),
            descricao: "Kit Tiny Novo".into(),
            volume_30d: 40.0,
        }];

        let r = avaliar_cadastros_pcp(30, &cands, &tiny);
        assert_eq!(r.total_ativos_avaliados, 3);
        assert!((r.percentual_coberto_80_20 - 33.3).abs() < 0.05);
        assert_eq!(r.resumo_por_tipo.sem_classificacao_rotulagem, 1);
        assert_eq!(r.resumo_por_tipo.sem_conteudo_peso, 1);
        assert_eq!(r.resumo_por_tipo.sem_regras_reator, 1);
        assert_eq!(r.resumo_por_tipo.sem_caixa_expedicao, 1);
        assert_eq!(r.resumo_por_tipo.skus_tiny_sem_mapa, 1);

        // Maior urgência primeiro: 1.01.003 (3 pendências) > 1.01.002 (200kg + caixa) > TINY-X
        assert_eq!(r.itens_prioritarios[0].codigo, "1.01.003");
        assert_eq!(r.itens_prioritarios[0].modulo_dono, "producao");

        let caixa_item = r.itens_prioritarios.iter().find(|i| i.codigo == "1.01.002").unwrap();
        assert_eq!(caixa_item.modulo_dono, "expedicao_alocacao");

        let tiny_item = r.itens_prioritarios.iter().find(|i| i.codigo == "TINY-X").unwrap();
        assert_eq!(tiny_item.modulo_dono, "vendas_online");
    }
}
