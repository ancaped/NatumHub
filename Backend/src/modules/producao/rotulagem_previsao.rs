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
            "Lista a previsão de produção dos próximos N dias (ex.: 30 ou 60) em unidades de produto acabado, com a marcação de rotulagem (`manual`, `automatica` ou `a_definir`) para enviar à equipe de rotulagem.",
            "/api/producao/previsao-rotulagem",
            vec![param("dias", "query", "inteiro", false, "Horizonte em dias (1 a 365; padrão 30).")],
        ),
        Acao::gravacao(
            "definir_rotulagem_manual_produto",
            M,
            "Define se a rotulagem de um ou mais produtos é manual (`true`), automática (`false`) ou a definir (`null`). Sem `?confirmar=true` devolve só a prévia; registra na auditoria.",
            "POST",
            "/api/producao/produtos/rotulagem-manual",
            true,
            vec![
                param("codigo", "corpo", "texto", false, "Código do produto (para atualização unitária)."),
                param("rotulagemManual", "corpo", "booleano", false, "true = manual, false = automática, null = a definir."),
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
    pub estoque: i64,
    pub em_producao: i64,
    pub pedidos_aberto: i64,
    pub estoque_futuro: i64,
    pub media_vendas: f64,
    pub duracao_dias: Option<f64>,
    pub producao_recomendada: i64,
    pub quantidade_prevista_un: i64,
    pub origem: String,
    pub data_prevista: Option<NaiveDate>,
    pub rotulagem_manual: Option<bool>,
    pub rotulagem_status: String,
    pub conteudo_valor: Option<f64>,
    pub conteudo_unidade: Option<String>,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContagensPrevisaoRotulagem {
    pub total: usize,
    pub manual: usize,
    pub automatica: usize,
    pub a_definir: usize,
    pub total_unidades: i64,
    pub unidades_manual: i64,
    pub unidades_automatica: i64,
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
        Some(false) => "automatica",
        None => "a_definir",
    }
}

/// Calcula a lista de previsão de produção em unidades para os próximos `dias`.
/// Exclui bases/granel (não usam rótulo).
pub fn calcular_previsao_rotulagem(
    produtos: &[ProductCalculationResult],
    planejados: &HashMap<String, OrdemPlanejadaResumo>,
    fila: &HashMap<String, FilaResumo>,
    hoje: NaiveDate,
    dias: i64,
) -> PrevisaoRotulagemResposta {
    let de = hoje;
    let ate = hoje + Duration::days(dias);
    let mut items: Vec<ItemPrevisaoRotulagem> = Vec::new();

    for p in produtos {
        let cat = p.categoria_produto.as_deref().unwrap_or("");
        let st_prod = p.status_produto.as_deref().unwrap_or("");
        if e_base(p.tipo.as_deref(), cat, st_prod) {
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

        let dur_valida = p.duracao_dias.is_finite() && p.media_vendas > 0.0 && p.duracao_dias < 900.0;
        let cobre_no_periodo = dur_valida && p.duracao_dias <= dias as f64;
        let est_futuro_negativo = p.estoque_futuro_com_producao < 0;

        let origem = if plan.is_some() {
            "planejado"
        } else if fl.is_some() {
            "fila"
        } else if p.producao_recomendada > 0 {
            "demanda_atual"
        } else if cobre_no_periodo || est_futuro_negativo {
            "cobertura_periodo"
        } else {
            continue;
        };

        let demanda_periodo = ((p.media_vendas.max(0.0) / 30.0) * dias as f64).ceil();
        let deficit_periodo = (demanda_periodo - p.estoque_futuro_com_producao as f64)
            .max(0.0)
            .ceil() as i64;

        let quantidade_prevista_un = p
            .producao_recomendada
            .max(0)
            .max(deficit_periodo)
            .max(qtd_planejada_un)
            .max(qtd_fila_un);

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
            estoque: p.estoque,
            em_producao: p.producao,
            pedidos_aberto: p.pedidos_aberto,
            estoque_futuro: p.estoque_futuro_com_producao,
            media_vendas: p.media_vendas,
            duracao_dias: dur_valida.then(|| (p.duracao_dias * 10.0).round() / 10.0),
            producao_recomendada: p.producao_recomendada,
            quantidade_prevista_un,
            origem: origem.to_string(),
            data_prevista,
            rotulagem_manual: p.rotulagem_manual,
            rotulagem_status,
            conteudo_valor: p.conteudo_valor,
            conteudo_unidade: p.conteudo_unidade.clone(),
        });
    }

    items.sort_by(|a, b| {
        let da = a.duracao_dias.unwrap_or(f64::INFINITY);
        let db = b.duracao_dias.unwrap_or(f64::INFINITY);
        da.is_finite()
            .cmp(&db.is_finite())
            .reverse()
            .then_with(|| da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| b.quantidade_prevista_un.cmp(&a.quantidade_prevista_un))
            .then_with(|| a.descricao.cmp(&b.descricao))
    });

    let mut contagens = ContagensPrevisaoRotulagem::default();
    contagens.total = items.len();
    for it in &items {
        contagens.total_unidades += it.quantidade_prevista_un;
        match it.rotulagem_manual {
            Some(true) => {
                contagens.manual += 1;
                contagens.unidades_manual += it.quantidade_prevista_un;
            }
            Some(false) => {
                contagens.automatica += 1;
                contagens.unidades_automatica += it.quantidade_prevista_un;
            }
            None => {
                contagens.a_definir += 1;
                contagens.unidades_a_definir += it.quantidade_prevista_un;
            }
        }
    }

    PrevisaoRotulagemResposta {
        ok: true,
        dias,
        de,
        ate,
        contagens,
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
        include_kits: Some(true),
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

    let planejados = ordens_planejadas_periodo(pool, hoje, ate).await?;
    let fila_map = fila_manual_resumo(pool).await?;

    Ok(calcular_previsao_rotulagem(&produtos, &planejados, &fila_map, hoje, dias))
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
    fn calculo_respeita_30_vs_60_dias_exclui_bases_e_calcula_deficit() {
        let hoje = NaiveDate::from_ymd_opt(2026, 12, 7).unwrap();
        let mut p_acab_45 = prod_teste("1.01.001", 450, 300.0, 45.0);
        p_acab_45.rotulagem_manual = Some(true);
        let mut p_base = prod_teste("1.00.001", 10, 300.0, 5.0);
        p_base.tipo = Some("base".into());
        let p_plan = prod_teste("1.01.002", 500, 100.0, 150.0);
        let mut p_fila = prod_teste("1.01.003", 500, 100.0, 150.0);
        p_fila.rotulagem_manual = Some(false);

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

        let lista = vec![p_acab_45.clone(), p_base, p_plan, p_fila];
        let r30 = calcular_previsao_rotulagem(&lista, &plan, &fila, hoje, 30);
        assert_eq!(r30.items.len(), 2, "em 30d entram só planejado e fila; cobertura 45d e base ficam fora");
        assert_eq!(r30.items[0].codigo, "1.01.002");
        assert_eq!(r30.items[0].origem, "planejado");
        assert_eq!(r30.items[0].quantidade_prevista_un, 200); // 100kg / 0.5kg
        assert_eq!(r30.items[1].codigo, "1.01.003");
        assert_eq!(r30.items[1].origem, "fila");
        assert_eq!(r30.items[1].quantidade_prevista_un, 80);

        let r60 = calcular_previsao_rotulagem(&lista, &plan, &fila, hoje, 60);
        assert_eq!(r60.items.len(), 3, "em 60d passa a incluir o item com 45d de cobertura");
        let item_45 = r60.items.iter().find(|i| i.codigo == "1.01.001").unwrap();
        assert_eq!(item_45.origem, "cobertura_periodo");
        assert_eq!(item_45.quantidade_prevista_un, 150); // 60d * 10/d - 450 = 150
        assert_eq!(item_45.rotulagem_status, "manual");
        assert_eq!(r60.contagens.manual, 1);
        assert_eq!(r60.contagens.automatica, 1);
        assert_eq!(r60.contagens.a_definir, 1);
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
