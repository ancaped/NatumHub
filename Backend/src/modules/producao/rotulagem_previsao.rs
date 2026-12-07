//! Previsão de produção por período (30, 60, N dias) para classificação de rotulagem manual/automática.

use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Extension, Json, Router,
};
use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::core::acao::{corpo_acao, executar_em_2_passos, Confirmar, ErroApi, RespostaAcao};
use crate::core::catalogo::{param, Acao};
use crate::core::db::Db;
use crate::core::regras_produto::{e_base, peso_unitario_kg};
use crate::handlers::AppState;
use crate::models::{ProductCalculationResult, QueryParams};
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::producao::cobertura::store::{self, canon};
use crate::modules::producao::{auditoria, calculo, fila, fila_auto, permissao};

pub const DIAS_PADRAO: i64 = 30;
pub const DIAS_MAX: i64 = 365;
pub const MAX_ITENS_LOTE: usize = 500;

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/producao/previsao-rotulagem", get(get_previsao_rotulagem))
        .route(
            "/api/producao/produtos/rotulagem-manual",
            post(post_rotulagem_manual),
        )
}

/// Ações de previsão de produção e classificação de rotulagem descritas para agentes.
pub fn acoes() -> Vec<Acao> {
    const M: &str = "producao";
    vec![
        Acao::leitura(
            "listar_previsao_rotulagem",
            M,
            "Lista a previsão de produção dos próximos N dias (ex.: 30 ou 60) em unidades de produto acabado, projetando os produtos que entram em Abrir Ordem ou Produzir Urgente no período, com a marcação de rotulagem (`manual`, `maquina` ou `a_definir`).",
            "/api/producao/previsao-rotulagem",
            vec![param("dias", "query", "inteiro", false, "Horizonte em dias (1 a 365; padrão 30).")],
        ),
        Acao::gravacao(
            "definir_rotulagem_manual_produto",
            M,
            "Define se a rotulagem de um ou mais produtos é manual (`true`), máquina (`false`) ou a definir (`null`). Sem `?confirmar=true` devolve só a prévia; registra na auditoria.",
            "POST",
            "/api/producao/produtos/rotulagem-manual",
            true,
            vec![
                param("codigo", "corpo", "texto", false, "Código do produto (para atualização unitária)."),
                param("rotulagemManual", "corpo", "booleano", false, "true = manual, false = máquina, null = a definir."),
                param("itens", "corpo", "lista", false, "Lote [{ codigo, rotulagemManual }] (até 500 itens)."),
                param("confirmar", "query", "booleano", false, "true para gravar; ausente devolve só a prévia."),
            ],
        ),
    ]
}

#[derive(Debug, Deserialize)]
pub struct PrevisaoQuery {
    pub dias: Option<i64>,
}

#[derive(Debug, Clone, Default)]
pub struct OrdemPlanejadaResumo {
    pub kg_total: f64,
    pub menor_dia: Option<NaiveDate>,
}

#[derive(Debug, Clone, Default)]
pub struct FilaResumo {
    pub unidades_total: f64,
    pub kg_total: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemPrevisaoRotulagem {
    pub codigo: String,
    pub descricao: String,
    pub linha_prefix: String,
    pub nome_linha: String,
    pub base: Option<String>,
    pub familia_produto: Option<String>,
    pub estoque: i64,
    pub em_producao: i64,
    pub pedidos_aberto: i64,
    pub estoque_futuro: i64,
    pub estoque_futuro_projetado: i64,
    pub media_vendas: f64,
    pub demanda_ajustada: f64,
    pub duracao_meses_atual: f64,
    pub duracao_meses_projetada: f64,
    pub duracao_dias: Option<f64>,
    pub estoque_ideal_meses: f64,
    pub estoque_ideal_qtd: i64,
    pub producao_recomendada: i64,
    pub estoque_objetivo_un: i64,
    pub quantidade_prevista_un: i64,
    pub precisa_no_periodo: bool,
    pub regime: String,
    pub origem: String,
    pub status: String,
    pub status_label: String,
    pub status_projetado: String,
    pub status_label_projetado: String,
    pub na_fila: bool,
    pub planejado_semana: bool,
    pub has_formulation: bool,
    pub missing_ingredients: Vec<String>,
    pub data_prevista: Option<NaiveDate>,
    pub rotulagem_manual: Option<bool>,
    pub rotulagem_status: String,
    pub conteudo_valor: Option<f64>,
    pub conteudo_unidade: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContagensSegmentosPrevisao {
    pub needed: usize,
    pub normal: usize,
    pub kit_mixed: usize,
    pub kit_only: usize,
    pub programadas: usize,
    pub fixas: usize,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContagensPrevisaoRotulagem {
    pub total: usize,
    pub manual: usize,
    pub maquina: usize,
    pub a_definir: usize,
    pub total_unidades: i64,
    pub unidades_manual: i64,
    pub unidades_maquina: i64,
    pub unidades_a_definir: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrevisaoRotulagemResposta {
    pub ok: bool,
    pub dias: i64,
    pub de: NaiveDate,
    pub ate: NaiveDate,
    pub contagens: ContagensPrevisaoRotulagem,
    pub segment_counts: ContagensSegmentosPrevisao,
    pub items: Vec<ItemPrevisaoRotulagem>,
}

pub fn validar_dias(dias: Option<i64>) -> Result<i64, ErroApi> {
    let d = dias.unwrap_or(DIAS_PADRAO);
    if !(1..=DIAS_MAX).contains(&d) {
        return Err(ErroApi::invalido(format!(
            "Período inválido ({d} dias). Informe entre 1 e {DIAS_MAX} dias."
        )));
    }
    Ok(d)
}

fn kg_para_unidades(kg: f64, p: &ProductCalculationResult) -> i64 {
    if !(kg.is_finite() && kg > 0.0) {
        return 0;
    }
    let peso_un = peso_unitario_kg(false, p.conteudo_valor, p.conteudo_unidade.as_deref())
        .filter(|w| w.is_finite() && *w > 0.0);
    match peso_un {
        Some(w) => (kg / w).ceil() as i64,
        None => 0,
    }
}

pub fn rotulagem_status_str(rotulagem_manual: Option<bool>) -> &'static str {
    match rotulagem_manual {
        Some(true) => "manual",
        Some(false) => "maquina",
        None => "a_definir",
    }
}

pub fn resolver_categoria_raiz(cat_id: &str, parent_map: &HashMap<String, String>) -> String {
    if cat_id.trim().is_empty() {
        return String::new();
    }
    let mut current = cat_id.trim().to_string();
    let mut visited = HashSet::new();
    visited.insert(current.clone());
    while let Some(parent) = parent_map.get(&current) {
        if visited.contains(parent) {
            break;
        }
        current = parent.clone();
        visited.insert(current.clone());
    }
    current
}

/// Produtos excluídos de Previsão / Rotulagem: bases, kits, coloração e material de apoio.
pub fn eh_excluido_rotulagem(p: &ProductCalculationResult, root_cat: &str) -> bool {
    let st_prod = p.status_produto.as_deref().unwrap_or("");
    if e_base(p.tipo.as_deref(), root_cat, st_prod) {
        return true;
    }
    if p.is_kit == Some(true)
        || root_cat == "kit"
        || root_cat == "cat_kit"
        || root_cat == "cat_kits"
    {
        return true;
    }
    let cod = p.codigo.trim();
    if root_cat == "cat_coloracao" || cod.starts_with("1.34.") {
        return true;
    }
    if root_cat == "cat_apoio" || cod.starts_with("1.30.") {
        return true;
    }
    false
}

/// Calcula a lista de previsão de produção em unidades para os próximos `dias` (objetivo personalizado).
/// Exclui bases/granel, kits, coloração e material de apoio; retorna todos os regimes elegíveis.
pub fn calcular_previsao_rotulagem(
    produtos: &[ProductCalculationResult],
    planejados: &HashMap<String, OrdemPlanejadaResumo>,
    fila: &HashMap<String, FilaResumo>,
    hoje: NaiveDate,
    dias: i64,
) -> PrevisaoRotulagemResposta {
    calcular_previsao_rotulagem_com_categorias(
        produtos,
        planejados,
        fila,
        &HashMap::new(),
        hoje,
        dias,
    )
}

pub fn calcular_previsao_rotulagem_com_categorias(
    produtos: &[ProductCalculationResult],
    planejados: &HashMap<String, OrdemPlanejadaResumo>,
    fila: &HashMap<String, FilaResumo>,
    category_parent_map: &HashMap<String, String>,
    hoje: NaiveDate,
    dias: i64,
) -> PrevisaoRotulagemResposta {
    let de = hoje;
    let ate = hoje + Duration::days(dias);
    let mut items: Vec<ItemPrevisaoRotulagem> = Vec::new();

    for p in produtos {
        let cat = p.categoria_produto.as_deref().unwrap_or("");
        let root_cat = resolver_categoria_raiz(cat, category_parent_map);
        if eh_excluido_rotulagem(p, &root_cat) {
            continue;
        }

        let chave = canon(&p.codigo);
        let plan = planejados.get(&chave);
        let fl = fila.get(&chave);

        let qtd_planejada_un = plan.map(|o| kg_para_unidades(o.kg_total, p)).unwrap_or(0);
        let qtd_fila_un = fl
            .map(|f| {
                let direto = if f.unidades_total.is_finite() && f.unidades_total > 0.0 {
                    f.unidades_total.ceil() as i64
                } else {
                    0
                };
                direto.max(kg_para_unidades(f.kg_total, p))
            })
            .unwrap_or(0);

        let is_prog = p.is_producao_programada == Some(1);
        let is_fixa = p.is_lancamento
            || p.is_lancamento_manual == Some(1)
            || p.lancamento_gatilho.unwrap_or(0) > 0
            || p.lancamento_estoque_maximo.unwrap_or(0) > 0;
        let is_kit_comp = p.is_kit_component.unwrap_or(false);
        let only_kit = p.produzir_apenas_kit == Some(1);

        let regime = if is_prog {
            "programadas"
        } else if is_fixa {
            "fixas"
        } else if is_kit_comp && only_kit {
            "kit_only"
        } else if is_kit_comp {
            "kit_mixed"
        } else {
            "normal"
        };

        let meses_horizonte = dias as f64 / 30.0;
        let tem_demanda = p.demanda_ajustada.is_finite() && p.demanda_ajustada > 0.0001;
        let consumo_periodo = if tem_demanda {
            p.demanda_ajustada * meses_horizonte
        } else {
            0.0
        };
        let efp_projetado = p.estoque_futuro_com_producao - consumo_periodo.round() as i64;
        let duracao_meses_atual = if tem_demanda { p.duracao_meses } else { 0.0 };
        let duracao_meses_projetada_raw = if tem_demanda {
            efp_projetado as f64 / p.demanda_ajustada
        } else {
            p.duracao_meses
        };
        let dur_valida = p.duracao_dias.is_finite() && tem_demanda && p.duracao_dias < 900.0;
        let duracao_dias_projetada =
            dur_valida.then(|| (duracao_meses_projetada_raw * 30.0 * 10.0).round() / 10.0);

        let estoque_ideal_qtd_num = p.estoque_ideal_qtd.max(0.0);
        let estoque_ideal_qtd_i64 = estoque_ideal_qtd_num.round() as i64;

        let (status_projetado, status_label_projetado, qtd_projetada) = if is_prog {
            let disparo_val = p.producao_programada_disparo.unwrap_or(0);
            let objetivo_val = p.producao_programada_objetivo.unwrap_or(0);
            if efp_projetado <= disparo_val {
                let qtd = if objetivo_val > 0 {
                    objetivo_val
                } else {
                    (estoque_ideal_qtd_num - efp_projetado as f64)
                        .max(0.0)
                        .round() as i64
                };
                ("critico", "Disparar Produção", qtd)
            } else {
                ("saudavel", "Estoque OK (Programado)", 0)
            }
        } else {
            let has_manual_ideal = p.estoque_ideal_manual.is_some()
                || (p.media_vendas <= 0.001 && estoque_ideal_qtd_num > 0.0);
            if has_manual_ideal {
                if (efp_projetado as f64) < estoque_ideal_qtd_num {
                    let ideal_m = if p.estoque_ideal_meses > 0.0 {
                        p.estoque_ideal_meses
                    } else {
                        1.0
                    };
                    let thr = estoque_ideal_qtd_num * (p.abrir_prod_meses / ideal_m).min(0.75);
                    let (st, lbl) = if (efp_projetado as f64) <= thr {
                        ("critico", "Produzir Urgente")
                    } else {
                        ("ordem", "Abrir Ordem")
                    };
                    let qtd = p
                        .estoque_ideal_manual
                        .unwrap_or_else(|| {
                            (estoque_ideal_qtd_num - efp_projetado as f64)
                                .max(0.0)
                                .round() as i64
                        })
                        .max(0);
                    (st, lbl, qtd)
                } else {
                    ("saudavel", "Estoque OK", 0)
                }
            } else if duracao_meses_projetada_raw <= p.abrir_prod_meses {
                let qtd = (estoque_ideal_qtd_num - efp_projetado as f64)
                    .max(0.0)
                    .round() as i64;
                ("critico", "Produzir Urgente", qtd)
            } else if duracao_meses_projetada_raw <= p.abrir_ordem_meses {
                let qtd = (estoque_ideal_qtd_num - efp_projetado as f64)
                    .max(0.0)
                    .round() as i64;
                ("ordem", "Abrir Ordem", qtd)
            } else if duracao_meses_projetada_raw <= p.estoque_ideal_meses {
                ("saudavel", "Estoque OK", 0)
            } else {
                ("abundante", "Abundante", 0)
            }
        };

        let quantidade_prevista_un = qtd_projetada
            .max(qtd_planejada_un)
            .max(qtd_fila_un)
            .max(if is_prog || is_fixa {
                p.producao_recomendada.max(0)
            } else {
                0
            });

        let na_fila = fl.is_some() || p.na_fila.unwrap_or(false);
        let planejado_semana = plan.is_some() || p.planejado_semana.unwrap_or(false);
        let precisa_no_periodo = status_projetado == "critico"
            || status_projetado == "ordem"
            || quantidade_prevista_un > 0
            || na_fila
            || planejado_semana;

        let origem = if plan.is_some() {
            "planejado"
        } else if fl.is_some() {
            "fila"
        } else if status_projetado == "critico" || status_projetado == "ordem" {
            "cobertura_periodo"
        } else if (is_prog || is_fixa) && p.producao_recomendada > 0 {
            "demanda_atual"
        } else {
            "estoque_ok"
        };

        let data_prevista = plan.and_then(|o| o.menor_dia).or_else(|| {
            if dur_valida {
                let d = p.duracao_dias.max(0.0).round() as i64;
                Some(hoje + Duration::days(d))
            } else {
                None
            }
        });

        let rotulagem_status = rotulagem_status_str(p.rotulagem_manual).to_string();

        items.push(ItemPrevisaoRotulagem {
            codigo: p.codigo.clone(),
            descricao: p.descricao.clone(),
            linha_prefix: p.linha_prefix.clone(),
            nome_linha: p.nome_linha.clone(),
            base: p.base.clone(),
            familia_produto: p.familia_produto.clone(),
            estoque: p.estoque,
            em_producao: p.producao,
            pedidos_aberto: p.pedidos_aberto,
            estoque_futuro: p.estoque_futuro_com_producao,
            estoque_futuro_projetado: efp_projetado,
            media_vendas: p.media_vendas,
            demanda_ajustada: p.demanda_ajustada,
            duracao_meses_atual: (duracao_meses_atual * 100.0).round() / 100.0,
            duracao_meses_projetada: if tem_demanda {
                (duracao_meses_projetada_raw * 100.0).round() / 100.0
            } else {
                0.0
            },
            duracao_dias: duracao_dias_projetada,
            estoque_ideal_meses: p.estoque_ideal_meses,
            estoque_ideal_qtd: estoque_ideal_qtd_i64,
            producao_recomendada: p.producao_recomendada,
            estoque_objetivo_un: estoque_ideal_qtd_i64,
            quantidade_prevista_un,
            precisa_no_periodo,
            regime: regime.to_string(),
            origem: origem.to_string(),
            status: p.status.clone(),
            status_label: p.status_label.clone(),
            status_projetado: status_projetado.to_string(),
            status_label_projetado: status_label_projetado.to_string(),
            na_fila,
            planejado_semana,
            has_formulation: p.has_formulation,
            missing_ingredients: p.missing_ingredients.clone(),
            data_prevista,
            rotulagem_manual: p.rotulagem_manual,
            rotulagem_status,
            conteudo_valor: p.conteudo_valor,
            conteudo_unidade: p.conteudo_unidade.clone(),
        });
    }

    items.sort_by(|a, b| {
        b.precisa_no_periodo
            .cmp(&a.precisa_no_periodo)
            .then_with(|| {
                let da = if a.duracao_dias.is_some() {
                    a.duracao_meses_projetada
                } else {
                    f64::INFINITY
                };
                let db = if b.duracao_dias.is_some() {
                    b.duracao_meses_projetada
                } else {
                    f64::INFINITY
                };
                da.is_finite()
                    .cmp(&db.is_finite())
                    .reverse()
                    .then_with(|| da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal))
            })
            .then_with(|| b.quantidade_prevista_un.cmp(&a.quantidade_prevista_un))
            .then_with(|| a.descricao.cmp(&b.descricao))
    });

    let mut contagens = ContagensPrevisaoRotulagem::default();
    let mut segment_counts = ContagensSegmentosPrevisao::default();
    for it in &items {
        if it.precisa_no_periodo {
            segment_counts.needed += 1;
            contagens.total += 1;
            contagens.total_unidades += it.quantidade_prevista_un;
            match it.rotulagem_manual {
                Some(true) => {
                    contagens.manual += 1;
                    contagens.unidades_manual += it.quantidade_prevista_un;
                }
                Some(false) => {
                    contagens.maquina += 1;
                    contagens.unidades_maquina += it.quantidade_prevista_un;
                }
                None => {
                    contagens.a_definir += 1;
                    contagens.unidades_a_definir += it.quantidade_prevista_un;
                }
            }
        }
        match it.regime.as_str() {
            "normal" => segment_counts.normal += 1,
            "kit_mixed" => segment_counts.kit_mixed += 1,
            "kit_only" => segment_counts.kit_only += 1,
            "programadas" => segment_counts.programadas += 1,
            "fixas" => segment_counts.fixas += 1,
            _ => {}
        }
    }

    PrevisaoRotulagemResposta {
        ok: true,
        dias,
        de,
        ate,
        contagens,
        segment_counts,
        items,
    }
}

async fn ordens_planejadas_periodo(
    pool: &PgPool,
    de: NaiveDate,
    ate: NaiveDate,
) -> Result<HashMap<String, OrdemPlanejadaResumo>, ErroApi> {
    let rows = sqlx::query(
        r#"
        SELECT codigo_produto,
               COALESCE(quantidade_planejada, 0)::float8 AS kg,
               data_planejada
        FROM producao_planejamento_semanal
        WHERE (ordem_status IS NULL OR ordem_status <> 'cancelado')
          AND NULLIF(TRIM(COALESCE(lote_erp, '')), '') IS NULL
          AND data_planejada >= $1 AND data_planejada <= $2
        "#,
    )
    .bind(de)
    .bind(ate)
    .fetch_all(pool)
    .await?;

    let mut map: HashMap<String, OrdemPlanejadaResumo> = HashMap::new();
    for r in rows {
        let codigo = canon(&r.get::<Option<String>, _>("codigo_produto").unwrap_or_default());
        if codigo.is_empty() {
            continue;
        }
        let kg: f64 = r.get("kg");
        let dia: Option<NaiveDate> = r.get("data_planejada");
        let entry = map.entry(codigo).or_default();
        if kg.is_finite() && kg > 0.0 {
            entry.kg_total += kg;
        }
        if let Some(d) = dia {
            entry.menor_dia = Some(match entry.menor_dia {
                Some(atual) if atual <= d => atual,
                _ => d,
            });
        }
    }
    Ok(map)
}

async fn fila_manual_resumo(pool: &PgPool) -> Result<HashMap<String, FilaResumo>, ErroApi> {
    let manuais = fila_auto::itens_manuais(pool).await?;
    let mut map: HashMap<String, FilaResumo> = HashMap::new();
    for m in manuais {
        let chave = canon(&m.codigo_produto);
        if chave.is_empty() {
            continue;
        }
        let entry = map.entry(chave).or_default();
        if m.unidade.trim().eq_ignore_ascii_case("kg") {
            if m.quantidade.is_finite() && m.quantidade > 0.0 {
                entry.kg_total += m.quantidade;
            }
        } else if m.quantidade.is_finite() && m.quantidade > 0.0 {
            entry.unidades_total += m.quantidade;
        }
        if let Some(kg) = fila::kg_de_quantidade(
            m.quantidade_kg,
            m.quantidade,
            &m.unidade,
            m.conteudo_valor,
            m.conteudo_unidade.as_deref(),
        ) {
            entry.kg_total = entry.kg_total.max(kg);
        }
    }
    Ok(map)
}

pub async fn listar_previsao_rotulagem(
    db: &Db,
    dias: Option<i64>,
) -> Result<PrevisaoRotulagemResposta, ErroApi> {
    let dias = validar_dias(dias)?;
    let hoje = store::hoje_brasil();
    let ate = hoje + Duration::days(dias);
    let pool = db.pool();

    let params = QueryParams {
        include_all_regimes: Some(true),
        include_kits: None,
        include_bases: Some(false),
        show_hidden: Some(false),
        page: Some(1),
        limit: Some(99_999),
        ..Default::default()
    };

    let corpo = calculo::listar_produtos(db, &params)
        .await
        .map_err(ErroApi::interno)?;
    let produtos: Vec<ProductCalculationResult> = serde_json::from_value(
        corpo.get("items").cloned().unwrap_or_else(|| json!([])),
    )
    .map_err(|e| ErroApi::interno(format!("Erro ao ler produtos para previsão: {e}")))?;

    let mut category_parent_map: HashMap<String, String> = HashMap::new();
    if let Ok(rows) = sqlx::query("SELECT id, parent_id FROM categories")
        .fetch_all(pool)
        .await
    {
        for row in rows {
            if let Some(p_id) = row.get::<Option<String>, _>(1) {
                category_parent_map.insert(row.get(0), p_id);
            }
        }
    }

    let planejados = ordens_planejadas_periodo(pool, hoje, ate).await?;
    let fila_map = fila_manual_resumo(pool).await?;

    Ok(calcular_previsao_rotulagem_com_categorias(
        &produtos,
        &planejados,
        &fila_map,
        &category_parent_map,
        hoje,
        dias,
    ))
}

async fn get_previsao_rotulagem(
    State(state): State<Arc<AppState>>,
    Query(q): Query<PrevisaoQuery>,
) -> impl IntoResponse {
    match listar_previsao_rotulagem(&state.db, q.dias).await {
        Ok(resp) => (StatusCode::OK, Json(resp)).into_response(),
        Err(e) => e.into_response(),
    }
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RotulagemManualItemInput {
    pub codigo: String,
    #[serde(default, alias = "rotulagem_manual")]
    pub rotulagem_manual: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum RotulagemManualPayload {
    Lote { itens: Vec<RotulagemManualItemInput> },
    Lista(Vec<RotulagemManualItemInput>),
    Um(RotulagemManualItemInput),
}

fn normalizar_itens(payload: RotulagemManualPayload) -> Result<Vec<RotulagemManualItemInput>, ErroApi> {
    let brutos = match payload {
        RotulagemManualPayload::Lote { itens } => itens,
        RotulagemManualPayload::Lista(itens) => itens,
        RotulagemManualPayload::Um(item) => vec![item],
    };
    if brutos.is_empty() {
        return Err(ErroApi::invalido("Informe ao menos um produto."));
    }
    if brutos.len() > MAX_ITENS_LOTE {
        return Err(ErroApi::invalido(format!(
            "Limite de {MAX_ITENS_LOTE} produtos por chamada excedido."
        )));
    }
    let mut vistos: HashMap<String, usize> = HashMap::new();
    let mut saida: Vec<RotulagemManualItemInput> = Vec::with_capacity(brutos.len());
    for it in brutos {
        let codigo = it.codigo.trim().to_string();
        if codigo.is_empty() {
            return Err(ErroApi::invalido("Código do produto é obrigatório."));
        }
        if let Some(&idx) = vistos.get(&codigo) {
            saida[idx].rotulagem_manual = it.rotulagem_manual;
        } else {
            vistos.insert(codigo.clone(), saida.len());
            saida.push(RotulagemManualItemInput {
                codigo,
                rotulagem_manual: it.rotulagem_manual,
            });
        }
    }
    Ok(saida)
}

/// Serviço: grava `rotulagem_manual` em `overrides_produtos` para 1 ou N produtos. 2 passos; audita ao confirmar.
pub async fn definir_rotulagem_manual(
    pool: &PgPool,
    ctx: &AuthContext,
    payload: RotulagemManualPayload,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    if permissao::exigir_edicao_em(ctx, &["planejamento_producao", "producao"]).is_err() {
        return Err(ErroApi::sem_permissao(
            "Sem permissão para alterar a classificação de rotulagem.",
        ));
    }
    let itens = normalizar_itens(payload)?;

    let resposta = executar_em_2_passos(pool, "definir_rotulagem_manual_produto", confirmar, move |tx| {
        Box::pin(async move {
            let conn: &mut sqlx::PgConnection = &mut **tx;
            let codigos: Vec<String> = itens.iter().map(|i| i.codigo.clone()).collect();

            let prod_rows = sqlx::query(
                "SELECT codigo, COALESCE(descricao, '') AS descricao FROM produtos WHERE codigo = ANY($1)",
            )
            .bind(&codigos)
            .fetch_all(&mut *conn)
            .await?;
            let desc_map: HashMap<String, String> = prod_rows
                .into_iter()
                .map(|r| (r.get::<String, _>(0), r.get::<String, _>(1)))
                .collect();

            for c in &codigos {
                if !desc_map.contains_key(c) {
                    return Err(ErroApi::nao_encontrado(format!("Produto {c} não existe.")));
                }
            }

            let ovr_rows = sqlx::query(
                "SELECT codigo, rotulagem_manual FROM overrides_produtos WHERE codigo = ANY($1)",
            )
            .bind(&codigos)
            .fetch_all(&mut *conn)
            .await?;
            let antes_map: HashMap<String, Option<bool>> = ovr_rows
                .into_iter()
                .map(|r| (r.get::<String, _>(0), r.get::<Option<bool>, _>(1)))
                .collect();

            let mut mudancas: Vec<Value> = Vec::new();
            let mut unchanged: HashSet<String> = HashSet::new();

            for it in &itens {
                let antes = antes_map.get(&it.codigo).copied().flatten();
                if antes == it.rotulagem_manual {
                    unchanged.insert(it.codigo.clone());
                    continue;
                }
                sqlx::query(
                    "INSERT INTO overrides_produtos (codigo, rotulagem_manual)
                     VALUES ($1, $2)
                     ON CONFLICT (codigo) DO UPDATE SET rotulagem_manual = EXCLUDED.rotulagem_manual",
                )
                .bind(&it.codigo)
                .bind(it.rotulagem_manual)
                .execute(&mut *conn)
                .await?;
                Db::apagar_override_se_vazio(&mut *conn, &it.codigo)
                    .await
                    .map_err(ErroApi::interno)?;

                mudancas.push(json!({
                    "codigo": it.codigo,
                    "descricao": desc_map.get(&it.codigo).cloned().unwrap_or_default(),
                    "de": antes,
                    "para": it.rotulagem_manual,
                }));
            }

            Ok(json!({
                "muda": !mudancas.is_empty(),
                "totalSolicitado": itens.len(),
                "totalMudancas": mudancas.len(),
                "mudancas": mudancas,
            }))
        })
    })
    .await?;

    if confirmar && resposta.resultado["muda"] == json!(true) {
        let total = resposta.resultado["totalMudancas"].as_u64().unwrap_or(0);
        let chave = if total == 1 {
            resposta.resultado["mudancas"][0]["codigo"]
                .as_str()
                .unwrap_or("lote")
                .to_string()
        } else {
            format!("{total} itens")
        };
        auditoria::registrar(
            pool,
            &ctx.display_name,
            "definir_rotulagem_manual_produto",
            &chave,
            resposta.resultado["mudancas"].clone(),
        )
        .await;
    }

    Ok(resposta)
}

async fn post_rotulagem_manual(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(payload): Json<RotulagemManualPayload>,
) -> Response {
    match definir_rotulagem_manual(state.db.pool(), &ctx, payload, c.confirmar).await {
        Ok(r) => Json(corpo_acao(&r)).into_response(),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prod_teste(codigo: &str, estoque_futuro: i64, media_vendas: f64, duracao_dias: f64) -> ProductCalculationResult {
        let mut obj = serde_json::Map::new();
        for (k, v) in [
            ("codigo", json!(codigo)),
            ("descricao", json!(format!("Produto {codigo}"))),
            ("linha_prefix", json!("1")),
            ("nome_linha", json!("Natum")),
            ("tipo", json!("acabado")),
            ("conteudo_valor", json!(500.0)),
            ("conteudo_unidade", json!("ml")),
            ("estoque", json!(estoque_futuro)),
            ("producao", json!(0)),
            ("pedidos_aberto", json!(0)),
            ("estoque_futuro", json!(estoque_futuro)),
            ("estoque_futuro_com_producao", json!(estoque_futuro)),
            ("visivel", json!(1)),
            ("status_produto", json!("ativo")),
            ("media_vendas", json!(media_vendas)),
            ("desvio_padrao", json!(0.0)),
            ("demanda_ajustada", json!(media_vendas)),
            ("is_lancamento", json!(false)),
            ("estoque_ideal_meses", json!(2.0)),
            ("abrir_ordem_meses", json!(1.0)),
            ("abrir_prod_meses", json!(0.5)),
            ("estoque_ideal_qtd", json!(media_vendas * 2.0)),
            ("abrir_ordem_qtd", json!(media_vendas)),
            ("abrir_prod_qtd", json!(media_vendas * 0.5)),
            ("duracao_meses", json!(duracao_dias / 30.0)),
            ("duracao_dias", json!(duracao_dias)),
            ("status", json!(if duracao_dias <= 15.0 { "critico" } else { "saudavel" })),
            ("status_label", json!("Teste")),
            ("producao_recomendada", json!(if duracao_dias <= 15.0 { 200 } else { 0 })),
            ("has_formulation", json!(true)),
            ("missing_ingredients", json!([])),
        ] {
            obj.insert(k.to_string(), v);
        }
        serde_json::from_value(Value::Object(obj)).unwrap()
    }

    #[test]
    fn valida_periodo_aceita_1_a_365_e_rejeita_fora() {
        assert_eq!(validar_dias(None).unwrap(), 30);
        assert_eq!(validar_dias(Some(60)).unwrap(), 60);
        assert!(validar_dias(Some(0)).is_err());
        assert!(validar_dias(Some(366)).is_err());
    }

    #[test]
    fn calculo_projeta_fases_de_estoque_exclui_coloracao_apoio_kits_bases_e_usa_maquina() {
        let hoje = NaiveDate::from_ymd_opt(2026, 12, 7).unwrap();
        // Linha com estoque_ideal_meses=6.0, abrir_ordem_meses=4.6, abrir_prod_meses=4.2
        let mut p_fase_30 = prod_teste("1.01.001", 500, 100.0, 150.0);
        p_fase_30.estoque_ideal_meses = 6.0;
        p_fase_30.abrir_ordem_meses = 4.6;
        p_fase_30.abrir_prod_meses = 4.2;
        p_fase_30.estoque_ideal_qtd = 600.0;
        p_fase_30.duracao_meses = 5.0; // hoje está Saudável (5.0m > 4.6m); em 30d vai para 4.0m (<= 4.2m -> Crítico!)
        p_fase_30.producao_recomendada = 0;
        p_fase_30.rotulagem_manual = Some(true);

        // Produto abundante (8.0m hoje, 7.0m em 30d > 6.0m): não entra em needed nem em 30d nem em 60d
        let mut p_abund = prod_teste("1.01.006", 800, 100.0, 240.0);
        p_abund.estoque_ideal_meses = 6.0;
        p_abund.abrir_ordem_meses = 4.6;
        p_abund.abrir_prod_meses = 4.2;
        p_abund.estoque_ideal_qtd = 600.0;
        p_abund.duracao_meses = 8.0;

        let mut p_base = prod_teste("1.00.001", 10, 300.0, 5.0);
        p_base.tipo = Some("base".into());

        let mut p_color_cat = prod_teste("1.99.001", 10, 300.0, 5.0);
        p_color_cat.categoria_produto = Some("cat_coloracao".into());
        p_color_cat.is_producao_programada = Some(1);

        let mut p_color_pref = prod_teste("1.34.010", 10, 300.0, 5.0);
        p_color_pref.is_lancamento_manual = Some(1);

        let mut p_apoio_cat = prod_teste("1.99.002", 10, 300.0, 5.0);
        p_apoio_cat.categoria_produto = Some("cat_apoio".into());

        let p_apoio_pref = prod_teste("1.30.005", 10, 300.0, 5.0);

        let mut p_kit = prod_teste("9.01.001", 10, 300.0, 5.0);
        p_kit.is_kit = Some(true);

        let mut p_plan = prod_teste("1.01.002", 900, 100.0, 270.0);
        p_plan.duracao_meses = 9.0;
        p_plan.estoque_ideal_meses = 2.0;
        p_plan.is_kit_component = Some(true);
        p_plan.produzir_apenas_kit = Some(0);

        let mut p_fila = prod_teste("1.01.003", 900, 100.0, 270.0);
        p_fila.duracao_meses = 9.0;
        p_fila.estoque_ideal_meses = 2.0;
        p_fila.rotulagem_manual = Some(false);
        p_fila.is_kit_component = Some(true);
        p_fila.produzir_apenas_kit = Some(1);

        let mut p_prog = prod_teste("1.01.004", 20, 60.0, 10.0);
        p_prog.duracao_meses = 0.33;
        p_prog.is_producao_programada = Some(1);
        p_prog.producao_recomendada = 120;

        let mut p_fixa = prod_teste("1.01.005", 300, 30.0, 300.0);
        p_fixa.duracao_meses = 10.0;
        p_fixa.estoque_ideal_meses = 2.0;
        p_fixa.is_lancamento = true;
        p_fixa.producao_recomendada = 0;

        let mut plan = HashMap::new();
        plan.insert(
            canon("1.01.002"),
            OrdemPlanejadaResumo {
                kg_total: 100.0,
                menor_dia: Some(hoje + Duration::days(3)),
            },
        );
        let mut fila = HashMap::new();
        fila.insert(
            canon("1.01.003"),
            FilaResumo {
                unidades_total: 80.0,
                kg_total: 40.0,
            },
        );

        let mut parent_map = HashMap::new();
        parent_map.insert("sub_color".into(), "cat_coloracao".into());
        p_color_cat.categoria_produto = Some("sub_color".into());

        let lista = vec![
            p_fase_30,
            p_abund,
            p_base,
            p_color_cat,
            p_color_pref,
            p_apoio_cat,
            p_apoio_pref,
            p_kit,
            p_plan,
            p_fila,
            p_prog,
            p_fixa,
        ];

        let r30 = calcular_previsao_rotulagem_com_categorias(&lista, &plan, &fila, &parent_map, hoje, 30);
        assert_eq!(r30.items.len(), 6, "só os 6 acabados elegíveis devem aparecer; coloração, apoio, kit e base fora");
        assert!(!r30.items.iter().any(|i| i.codigo.starts_with("1.34.") || i.codigo.starts_with("1.30.") || i.codigo == "1.99.001" || i.codigo == "1.99.002" || i.codigo == "9.01.001" || i.codigo == "1.00.001"));

        let item_fase = r30.items.iter().find(|i| i.codigo == "1.01.001").unwrap();
        assert!(item_fase.precisa_no_periodo, "em 30d cai de 5.0m para 4.0m (<= 4.2m critico)");
        assert_eq!(item_fase.estoque_futuro_projetado, 400);
        assert_eq!(item_fase.duracao_meses_atual, 5.0);
        assert_eq!(item_fase.duracao_meses_projetada, 4.0);
        assert_eq!(item_fase.status_projetado, "critico");
        assert_eq!(item_fase.status_label_projetado, "Produzir Urgente");
        assert_eq!(item_fase.estoque_objetivo_un, 600);
        assert_eq!(item_fase.quantidade_prevista_un, 200); // 600 - 400 = 200

        let item_abund = r30.items.iter().find(|i| i.codigo == "1.01.006").unwrap();
        assert!(!item_abund.precisa_no_periodo);
        assert_eq!(item_abund.status_projetado, "abundante");
        assert_eq!(item_abund.quantidade_prevista_un, 0);

        let item_fila = r30.items.iter().find(|i| i.codigo == "1.01.003").unwrap();
        assert_eq!(item_fila.rotulagem_status, "maquina");
        assert_eq!(item_fila.regime, "kit_only");

        assert_eq!(r30.segment_counts.needed, 4); // p_prog, p_fase_30, p_plan, p_fila
        assert_eq!(r30.segment_counts.normal, 2);
        assert_eq!(r30.contagens.manual, 1);
        assert_eq!(r30.contagens.maquina, 1);
        assert_eq!(r30.contagens.a_definir, 2);

        // Em 120d (4.0m de consumo), p_abund (8.0m -> 4.0m) também entra em critico!
        let r120 = calcular_previsao_rotulagem_com_categorias(&lista, &plan, &fila, &parent_map, hoje, 120);
        let item_abund_120 = r120.items.iter().find(|i| i.codigo == "1.01.006").unwrap();
        assert!(item_abund_120.precisa_no_periodo);
        assert_eq!(item_abund_120.status_projetado, "critico");
        assert_eq!(item_abund_120.quantidade_prevista_un, 200); // 600 ideal - 400 efp_proj
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn rotulagem_manual_so_grava_com_confirmar_audita_e_limpa_nulo() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        let cod = "ROT.TST.001";
        sqlx::query("DELETE FROM overrides_produtos WHERE codigo = $1").bind(cod).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM produtos WHERE codigo = $1").bind(cod).execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO produtos (codigo, descricao, linha_prefix) VALUES ($1, 'SHAMPOO ROT TESTE', '1')")
            .bind(cod)
            .execute(&pool)
            .await
            .unwrap();

        let ctx = AuthContext {
            operator_id: "op-test".into(),
            display_name: "Edson Teste".into(),
            role: crate::modules::geral::auth::models::NivelAcesso::Supervisor,
            modules: vec!["producao".into()],
            permissions: [("producao".into(), "edit".into())].into(),
            origem: crate::modules::geral::auth::models::Origem::Tela,
        };

        let previa = definir_rotulagem_manual(
            &pool,
            &ctx,
            RotulagemManualPayload::Um(RotulagemManualItemInput {
                codigo: cod.into(),
                rotulagem_manual: Some(true),
            }),
            false,
        )
        .await
        .unwrap();
        assert!(previa.previa);
        let antes: Option<Option<bool>> = sqlx::query_scalar("SELECT rotulagem_manual FROM overrides_produtos WHERE codigo = $1")
            .bind(cod)
            .fetch_optional(&pool)
            .await
            .unwrap();
        assert!(antes.is_none(), "prévia não deve gravar override");

        let grava = definir_rotulagem_manual(
            &pool,
            &ctx,
            RotulagemManualPayload::Um(RotulagemManualItemInput {
                codigo: cod.into(),
                rotulagem_manual: Some(true),
            }),
            true,
        )
        .await
        .unwrap();
        assert!(!grava.previa);
        let salvo: Option<bool> = sqlx::query_scalar("SELECT rotulagem_manual FROM overrides_produtos WHERE codigo = $1")
            .bind(cod)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(salvo, Some(true));

        let limpa = definir_rotulagem_manual(
            &pool,
            &ctx,
            RotulagemManualPayload::Um(RotulagemManualItemInput {
                codigo: cod.into(),
                rotulagem_manual: None,
            }),
            true,
        )
        .await
        .unwrap();
        assert!(!limpa.previa);
        let qtd_ovr: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM overrides_produtos WHERE codigo = $1")
            .bind(cod)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(qtd_ovr, 0, "override com todos campos nulos deve ser limpo");

        sqlx::query("DELETE FROM produtos WHERE codigo = $1").bind(cod).execute(&pool).await.unwrap();
    }
}
