//! Parametros globais de capacidade pos-reator, folga operacional, projecao de linha do tempo
//! e sinalizacao de espaco da Expedicao (P5).
//!
//! Respeita a Decisao 37: NAO existe limite diario de kg por reator — apenas o limite de bateladas
//! no turno da fabrica e capacidades das etapas pos-reator (Rotulagem Manual, Envase e Montagem de Kits).

use axum::{
    extract::{Extension, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::{PgPool, Row};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::core::acao::{corpo_acao, executar_em_2_passos, Confirmar, ErroApi};
use crate::core::catalogo::{param, Acao};
use crate::core::feriados::{proximo_dia_util, proximo_dia_util_apos};
use crate::core::regras_produto::peso_kg_de_conteudo;
use crate::handlers::imports::clean_product_code;
use crate::handlers::AppState;
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::geral::auth::modules_registry::{MODULE_PLANEJAMENTO_PRODUCAO, MODULE_PRODUCAO};
use crate::modules::producao::auditoria;

pub const PARAM_KEYS: [&str; 8] = [
    "folga_diaria_pct",
    "cap_rotulagem_manual_un_dia",
    "cap_envase_l1_un_dia",
    "cap_envase_l2_un_dia",
    "cap_envase_l3_un_dia",
    "cap_montagem_kits_un_dia",
    "max_bateladas_turno_dia",
    "dias_ate_envase_padrao",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParametrosPcp {
    pub folga_diaria_pct: f64,
    pub cap_rotulagem_manual_un_dia: f64,
    pub cap_envase_l1_un_dia: f64,
    pub cap_envase_l2_un_dia: f64,
    pub cap_envase_l3_un_dia: f64,
    pub cap_montagem_kits_un_dia: f64,
    pub max_bateladas_turno_dia: f64,
    pub dias_ate_envase_padrao: i32,
    pub atualizado_por: Option<String>,
    pub atualizado_em: Option<String>,
}

impl Default for ParametrosPcp {
    fn default() -> Self {
        Self {
            folga_diaria_pct: 15.0,
            cap_rotulagem_manual_un_dia: 4000.0,
            cap_envase_l1_un_dia: 8000.0,
            cap_envase_l2_un_dia: 5000.0,
            cap_envase_l3_un_dia: 4000.0,
            cap_montagem_kits_un_dia: 1500.0,
            max_bateladas_turno_dia: 0.0,
            dias_ate_envase_padrao: 1,
            atualizado_por: None,
            atualizado_em: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjecaoPosReator {
    pub dia_reator: NaiveDate,
    pub dias_cq: i32,
    pub dia_pos_cq: NaiveDate,
    pub unidades_est: i64,
    pub peso_desconhecido: bool,
    pub rotulagem_manual: bool,
    pub consome_rotulagem_manual_un: i64,
    pub dias_rotulagem_manual: i32,
    pub linha_envase: String,
    pub consome_envase_un: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RestricaoEspacoExpedicao {
    pub codigo_produto: String,
    pub tem_endereco: bool,
    pub status_espaco: String, // "ok" | "atencao_sem_endereco" | "estouro_capacidade_vao"
    pub capacidade_unidades: Option<f64>,
    pub ocupacao_atual_mais_aberto_un: f64,
    pub ocupacao_pct: Option<f64>,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route(
        "/api/producao/pcp/parametros",
        get(get_parametros_rota).post(post_parametros_rota),
    )
}

pub fn acoes() -> Vec<Acao> {
    vec![
        Acao::leitura(
            "obter_parametros_pcp",
            "producao",
            "Retorna os parametros globais de capacidade pos-reator (rotulagem manual, envase L1/L2/L3, kits, teto de bateladas do turno, dias padrao de CQ e % de folga diaria).",
            "/api/producao/pcp/parametros",
            vec![],
        ),
        Acao::gravacao(
            "salvar_parametros_pcp",
            "producao",
            "Atualiza os parametros globais de capacidade pos-reator e folga diaria. Sem confirmar=true retorna apenas a previa (antes/depois); com confirmar=true grava e registra auditoria.",
            "POST",
            "/api/producao/pcp/parametros",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "true para gravar; ausente retorna apenas a previa."),
                param("folga_diaria_pct", "corpo", "numero", false, "Percentual de reserva diaria (0 a 50; padrao 15)."),
                param("cap_rotulagem_manual_un_dia", "corpo", "numero", false, "Unidades/dia em rotulagem manual."),
                param("cap_envase_l1_un_dia", "corpo", "numero", false, "Unidades/dia na Linha 1 de envase."),
                param("cap_envase_l2_un_dia", "corpo", "numero", false, "Unidades/dia na Linha 2 de envase."),
                param("cap_envase_l3_un_dia", "corpo", "numero", false, "Unidades/dia na Linha 3 de envase."),
                param("cap_montagem_kits_un_dia", "corpo", "numero", false, "Kits/dia na Central de Kits."),
                param("max_bateladas_turno_dia", "corpo", "numero", false, "Maximo de bateladas/dia na fabrica (0 = sem teto)."),
                param("dias_ate_envase_padrao", "corpo", "inteiro", false, "Dias padrao de CQ entre reator e rotulagem/envase."),
                param("motivo", "corpo", "texto", false, "Motivo da alteracao."),
            ],
        ),
    ]
}

pub fn normalizar_linha_envase(raw: Option<&str>) -> &'static str {
    let s = raw.unwrap_or("").trim().to_ascii_uppercase();
    if s.contains('3') || s == "L3" {
        "L3"
    } else if s.contains('2') || s == "L2" {
        "L2"
    } else {
        "L1"
    }
}

pub fn capacidade_envase_da_linha(linha: &str, p: &ParametrosPcp) -> f64 {
    match normalizar_linha_envase(Some(linha)) {
        "L2" => p.cap_envase_l2_un_dia.max(0.0),
        "L3" => p.cap_envase_l3_un_dia.max(0.0),
        _ => p.cap_envase_l1_un_dia.max(0.0),
    }
}

/// Projeta linha do tempo pos-reator para uma batelada em `dia_reator`, aplicando `dias_ate_envase`
/// (com fallback global), calendario util (`core::feriados`), e consumo de rotulagem manual e envase.
pub fn projetar_etapas_pos_reator(
    dia_reator: NaiveDate,
    dias_cq_produto: Option<i32>,
    kg: f64,
    peso_unitario_kg: Option<f64>,
    rotulagem_manual: Option<bool>,
    linha_envase: Option<&str>,
    params: &ParametrosPcp,
) -> ProjecaoPosReator {
    let dias_cq = dias_cq_produto.unwrap_or(params.dias_ate_envase_padrao).max(0);
    let dia_pos_cq = if dias_cq == 0 {
        proximo_dia_util(dia_reator)
    } else {
        proximo_dia_util_apos(dia_reator + Duration::days((dias_cq - 1) as i64))
    };

    let unidades_est = match peso_unitario_kg {
        Some(w) if w > 0.0001 && kg > 0.0 => (kg / w).round().max(0.0) as i64,
        _ => 0,
    };
    let peso_desconhecido = unidades_est == 0;
    let rot_manual = rotulagem_manual.unwrap_or(false);
    let consome_rot = if rot_manual { unidades_est } else { 0 };
    let cap_rot_util = (params.cap_rotulagem_manual_un_dia * (1.0 - params.folga_diaria_pct.clamp(0.0, 90.0) / 100.0)).max(1.0);
    let dias_rot = if rot_manual && unidades_est > 0 {
        ((unidades_est as f64) / cap_rot_util).ceil().max(1.0) as i32
    } else {
        0
    };

    ProjecaoPosReator {
        dia_reator,
        dias_cq,
        dia_pos_cq,
        unidades_est,
        peso_desconhecido,
        rotulagem_manual: rot_manual,
        consome_rotulagem_manual_un: consome_rot,
        dias_rotulagem_manual: dias_rot,
        linha_envase: normalizar_linha_envase(linha_envase).to_string(),
        consome_envase_un: unidades_est,
    }
}

pub async fn carregar_parametros_pcp(pool: &PgPool) -> Result<ParametrosPcp, ErroApi> {
    let exists: bool = sqlx::query_scalar("SELECT to_regclass('public.producao_pcp_parametros') IS NOT NULL")
        .fetch_one(pool)
        .await
        .unwrap_or(false);
    if !exists {
        return Ok(ParametrosPcp::default());
    }

    let rows = sqlx::query(
        "SELECT chave, valor_num, updated_by, to_char(updated_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD\"T\"HH24:MI:SS') AS upd
         FROM producao_pcp_parametros",
    )
    .fetch_all(pool)
    .await?;

    let mut p = ParametrosPcp::default();
    for r in rows {
        let k: String = r.get("chave");
        let v: f64 = r.get("valor_num");
        let by: Option<String> = r.get("updated_by");
        let upd: Option<String> = r.get("upd");
        match k.as_str() {
            "folga_diaria_pct" => p.folga_diaria_pct = v,
            "cap_rotulagem_manual_un_dia" => p.cap_rotulagem_manual_un_dia = v,
            "cap_envase_l1_un_dia" => p.cap_envase_l1_un_dia = v,
            "cap_envase_l2_un_dia" => p.cap_envase_l2_un_dia = v,
            "cap_envase_l3_un_dia" => p.cap_envase_l3_un_dia = v,
            "cap_montagem_kits_un_dia" => p.cap_montagem_kits_un_dia = v,
            "max_bateladas_turno_dia" => p.max_bateladas_turno_dia = v,
            "dias_ate_envase_padrao" => p.dias_ate_envase_padrao = v.round() as i32,
            _ => {}
        }
        if by.as_deref().map(|s| s != "sistema").unwrap_or(false) {
            p.atualizado_por = by;
            p.atualizado_em = upd;
        }
    }
    Ok(p)
}

fn pode_editar(ctx: &AuthContext) -> Result<(), ErroApi> {
    if ctx.role.is_supervisor()
        || ctx.can_edit_module(MODULE_PLANEJAMENTO_PRODUCAO)
        || ctx.can_edit_module(MODULE_PRODUCAO)
    {
        Ok(())
    } else {
        Err(ErroApi::sem_permissao("Sem permissao para alterar parametros do PCP."))
    }
}

fn campo_f64(obj: &Map<String, Value>, snakes: &[&str]) -> Result<Option<f64>, ErroApi> {
    for &k in snakes {
        if let Some(v) = obj.get(k) {
            let num = v
                .as_f64()
                .ok_or_else(|| ErroApi::invalido(format!("Campo `{k}` deve ser numerico.")))?;
            if !num.is_finite() {
                return Err(ErroApi::invalido(format!("Campo `{k}` invalido.")));
            }
            return Ok(Some(num));
        }
    }
    Ok(None)
}

fn ler_patch(corpo: &Value, atual: &ParametrosPcp) -> Result<(ParametrosPcp, Option<String>, Value), ErroApi> {
    let obj = corpo
        .as_object()
        .ok_or_else(|| ErroApi::invalido("Corpo JSON invalido."))?;

    let mut novo = atual.clone();
    let mut alteracoes = Map::new();

    if let Some(v) = campo_f64(obj, &["folga_diaria_pct", "folgaDiariaPct"])? {
        if !(0.0..=50.0).contains(&v) {
            return Err(ErroApi::regra("folga_diaria_pct deve estar entre 0 e 50%."));
        }
        novo.folga_diaria_pct = v;
        alteracoes.insert("folga_diaria_pct".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["cap_rotulagem_manual_un_dia", "capRotulagemManualUnDia"])? {
        if !(0.0..=1_000_000.0).contains(&v) {
            return Err(ErroApi::regra("cap_rotulagem_manual_un_dia deve ser >= 0."));
        }
        novo.cap_rotulagem_manual_un_dia = v;
        alteracoes.insert("cap_rotulagem_manual_un_dia".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["cap_envase_l1_un_dia", "capEnvaseL1UnDia"])? {
        if !(0.0..=1_000_000.0).contains(&v) {
            return Err(ErroApi::regra("cap_envase_l1_un_dia deve ser >= 0."));
        }
        novo.cap_envase_l1_un_dia = v;
        alteracoes.insert("cap_envase_l1_un_dia".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["cap_envase_l2_un_dia", "capEnvaseL2UnDia"])? {
        if !(0.0..=1_000_000.0).contains(&v) {
            return Err(ErroApi::regra("cap_envase_l2_un_dia deve ser >= 0."));
        }
        novo.cap_envase_l2_un_dia = v;
        alteracoes.insert("cap_envase_l2_un_dia".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["cap_envase_l3_un_dia", "capEnvaseL3UnDia"])? {
        if !(0.0..=1_000_000.0).contains(&v) {
            return Err(ErroApi::regra("cap_envase_l3_un_dia deve ser >= 0."));
        }
        novo.cap_envase_l3_un_dia = v;
        alteracoes.insert("cap_envase_l3_un_dia".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["cap_montagem_kits_un_dia", "capMontagemKitsUnDia"])? {
        if !(0.0..=1_000_000.0).contains(&v) {
            return Err(ErroApi::regra("cap_montagem_kits_un_dia deve ser >= 0."));
        }
        novo.cap_montagem_kits_un_dia = v;
        alteracoes.insert("cap_montagem_kits_un_dia".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["max_bateladas_turno_dia", "maxBateladasTurnoDia"])? {
        if !(0.0..=200.0).contains(&v) {
            return Err(ErroApi::regra("max_bateladas_turno_dia deve estar entre 0 e 200."));
        }
        novo.max_bateladas_turno_dia = v;
        alteracoes.insert("max_bateladas_turno_dia".into(), json!(v));
    }
    if let Some(v) = campo_f64(obj, &["dias_ate_envase_padrao", "diasAteEnvasePadrao"])? {
        let di = v.round() as i32;
        if !(0..=30).contains(&di) {
            return Err(ErroApi::regra("dias_ate_envase_padrao deve estar entre 0 e 30."));
        }
        novo.dias_ate_envase_padrao = di;
        alteracoes.insert("dias_ate_envase_padrao".into(), json!(di));
    }

    if alteracoes.is_empty() {
        return Err(ErroApi::invalido("Informe ao menos um parametro do PCP para atualizar."));
    }

    let motivo = obj
        .get("motivo")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    Ok((novo, motivo, Value::Object(alteracoes)))
}

async fn get_parametros_rota(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match carregar_parametros_pcp(state.db.pool()).await {
        Ok(p) => (StatusCode::OK, Json(json!(p))).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn post_parametros_rota(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(q): Query<Confirmar>,
    Json(body): Json<Value>,
) -> Result<axum::response::Response, ErroApi> {
    pode_editar(&ctx)?;
    let pool = state.db.pool();
    let antes = carregar_parametros_pcp(pool).await?;
    let (mut depois, motivo, alteracoes) = ler_patch(&body, &antes)?;

    let confirmar = q.confirmar
        || body
            .get("confirmar")
            .and_then(Value::as_bool)
            .unwrap_or(false);

    let autor = ctx.display_name.clone();
    let depois_ret = depois.clone();
    let antes_ret = antes.clone();
    let alt_ret = alteracoes.clone();
    let mot_ret = motivo.clone();

    let res = executar_em_2_passos(pool, "salvar_parametros_pcp", confirmar, move |tx| {
        Box::pin(async move {
            for (chave, val) in [
                ("folga_diaria_pct", depois.folga_diaria_pct),
                ("cap_rotulagem_manual_un_dia", depois.cap_rotulagem_manual_un_dia),
                ("cap_envase_l1_un_dia", depois.cap_envase_l1_un_dia),
                ("cap_envase_l2_un_dia", depois.cap_envase_l2_un_dia),
                ("cap_envase_l3_un_dia", depois.cap_envase_l3_un_dia),
                ("cap_montagem_kits_un_dia", depois.cap_montagem_kits_un_dia),
                ("max_bateladas_turno_dia", depois.max_bateladas_turno_dia),
                ("dias_ate_envase_padrao", depois.dias_ate_envase_padrao as f64),
            ] {
                sqlx::query(
                    "INSERT INTO producao_pcp_parametros (chave, valor_num, updated_by, updated_at)
                     VALUES ($1, $2, $3, NOW())
                     ON CONFLICT (chave) DO UPDATE SET
                        valor_num = EXCLUDED.valor_num,
                        updated_by = EXCLUDED.updated_by,
                        updated_at = NOW()",
                )
                .bind(chave)
                .bind(val)
                .bind(&autor)
                .execute(&mut **tx)
                .await?;
            }
            depois.atualizado_por = Some(autor);
            Ok(json!({
                "parametros": depois,
                "antes": antes_ret,
                "depois": depois,
                "alteracoes": alt_ret,
                "motivo": mot_ret,
            }))
        })
    })
    .await?;

    if confirmar {
        auditoria::registrar(
            pool,
            &ctx.display_name,
            "parametros_pcp",
            "producao_pcp_parametros",
            json!({
                "antes": antes,
                "depois": depois_ret,
                "alteracoes": alteracoes,
                "motivo": motivo,
            }),
        )
        .await;
    }

    Ok((StatusCode::OK, Json(corpo_acao(&res))).into_response())
}

/// Sinal leve de espaco fisico na Expedicao para produtos ativos.
/// Classifica cada SKU em `"ok"`, `"atencao_sem_endereco"` (80/20 nao-bloqueante) ou `"estouro_capacidade_vao"`.
pub async fn carregar_restricoes_espaco_expedicao(
    pool: &PgPool,
) -> Result<HashMap<String, RestricaoEspacoExpedicao>, String> {
    let tem_exp: bool = sqlx::query_scalar(
        "SELECT to_regclass('public.expedicao_alocacoes') IS NOT NULL
            AND to_regclass('public.expedicao_posicoes') IS NOT NULL
            AND to_regclass('public.expedicao_produto_caixa') IS NOT NULL
            AND to_regclass('public.expedicao_caixas') IS NOT NULL",
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !tem_exp {
        return Ok(HashMap::new());
    }

    // Estoque atual e unidades por produto (com fallback da caixa 9.04.% na formula)
    let prod_rows = sqlx::query(
        r#"
        SELECT
            p.codigo,
            COALESCE(ea.estoque, 0)::float8 AS estoque_atual,
            p.qtde_cx,
            p.conteudo_valor,
            p.conteudo_unidade,
            p.tipo,
            epc.qtde_cx_manual,
            c.comprimento_cm,
            (
                SELECT ROUND(1.0 / f.quantity)::integer
                FROM formulations f
                WHERE TRIM(f.product_code) = TRIM(p.codigo)
                  AND TRIM(f.ingredient_code) LIKE '9.04.%'
                  AND f.quantity > 0
                LIMIT 1
            ) AS caixa_formula_un
        FROM produtos p
        LEFT JOIN estoque_atual ea ON ea.codigo = p.codigo
        LEFT JOIN expedicao_produto_caixa epc ON epc.produto_codigo = p.codigo
        LEFT JOIN expedicao_caixas c ON c.id = epc.caixa_id
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao ler estoque para espaco na expedicao: {e}"))?;

    // Producao em aberto ja planejada (em unidades aproximadas)
    let abertas_rows = sqlx::query(
        "SELECT codigo_produto, SUM(quantidade_planejada)::float8 AS total_kg
         FROM producao_planejamento_semanal
         WHERE ordem_status IN ('planejado', 'aprovado')
           AND (lote_erp IS NULL OR TRIM(lote_erp) = '')
         GROUP BY codigo_produto",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut aberto_kg: HashMap<String, f64> = HashMap::new();
    for r in abertas_rows {
        let c = clean_product_code(&r.get::<String, _>(0));
        let k: f64 = r.get::<Option<f64>, _>(1).unwrap_or(0.0);
        *aberto_kg.entry(c).or_insert(0.0) += k.max(0.0);
    }

    // Capacidade aproximada das posicoes alocadas na expedicao por produto (em unidades)
    let aloc_rows = sqlx::query(
        r#"
        SELECT
            a.produto_codigo,
            a.fileiras_largura,
            a.camadas_altura,
            pos.comprimento_cm AS vao_comp_cm
        FROM expedicao_alocacoes a
        JOIN expedicao_posicoes pos ON pos.id = a.posicao_id
        WHERE pos.ativo = TRUE
        "#,
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    struct InfoAloc {
        fileiras: i32,
        camadas: i32,
        vao_comp: f64,
    }
    let mut alocs: HashMap<String, Vec<InfoAloc>> = HashMap::new();
    for r in aloc_rows {
        let c = clean_product_code(&r.get::<String, _>(0));
        alocs.entry(c).or_default().push(InfoAloc {
            fileiras: r.get::<i32, _>(1).max(1),
            camadas: r.get::<i32, _>(2).max(1),
            vao_comp: r.get::<f64, _>(3).max(40.0),
        });
    }

    let mut out = HashMap::new();
    let mut vistos = HashSet::new();
    for r in prod_rows {
        let codigo_raw: String = r.get("codigo");
        let codigo = clean_product_code(&codigo_raw);
        if !vistos.insert(codigo.clone()) {
            continue;
        }
        let est: f64 = r.get::<f64, _>("estoque_atual").max(0.0);
        let qtde_cx: Option<i32> = r.get("qtde_cx");
        let qtde_cx_manual: Option<i32> = r.get("qtde_cx_manual");
        let caixa_formula_un: Option<i32> = r.get("caixa_formula_un");
        let cv: Option<f64> = r.get("conteudo_valor");
        let cu: Option<String> = r.get("conteudo_unidade");
        let tipo: String = r.get::<Option<String>, _>("tipo").unwrap_or_default();
        let caixa_comp: Option<f64> = r.get("comprimento_cm");

        let un_por_cx = qtde_cx_manual
            .or(qtde_cx)
            .or(caixa_formula_un)
            .filter(|&v| v > 0)
            .unwrap_or(1) as f64;
        let peso_un = if tipo == "base" {
            Some(1.0)
        } else {
            peso_kg_de_conteudo(cv, cu.as_deref())
        };
        let ab_un = match peso_un {
            Some(w) if w > 0.0001 => aberto_kg.get(&codigo).copied().unwrap_or(0.0) / w,
            _ => 0.0,
        };
        let total_un = est + ab_un;

        let lista = alocs.get(&codigo);
        let tem_endereco = lista.map(|v| !v.is_empty()).unwrap_or(false);
        let cap_un = lista.and_then(|v| {
            let mut total_cxs = 0.0_f64;
            let comp_cx = caixa_comp.filter(|&c| c > 1.0).unwrap_or(30.0);
            for a in v {
                let fundos = (a.vao_comp / comp_cx).floor().max(1.0);
                total_cxs += (a.fileiras as f64) * (a.camadas as f64) * fundos;
            }
            if total_cxs > 0.0 {
                Some((total_cxs * un_por_cx).round())
            } else {
                None
            }
        });

        let (status_espaco, ocupacao_pct) = if !tem_endereco {
            ("atencao_sem_endereco".to_string(), None)
        } else if let Some(cap) = cap_un.filter(|&c| c > 0.0) {
            let pct = (total_un / cap) * 100.0;
            let st = if total_un > cap {
                "estouro_capacidade_vao"
            } else {
                "ok"
            };
            (st.to_string(), Some((pct * 10.0).round() / 10.0))
        } else {
            ("ok".to_string(), None)
        };

        out.insert(
            codigo.clone(),
            RestricaoEspacoExpedicao {
                codigo_produto: codigo,
                tem_endereco,
                status_espaco,
                capacidade_unidades: cap_un,
                ocupacao_atual_mais_aberto_un: total_un.round(),
                ocupacao_pct,
            },
        );
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn projecao_pos_reator_respeita_feriado_e_rotulagem_manual() {
        let p = ParametrosPcp {
            folga_diaria_pct: 15.0,
            cap_rotulagem_manual_un_dia: 4000.0,
            ..Default::default()
        };
        // Sexta-feira 2026-11-20 eh Consciencia Negra -> pos-reator pula fim de semana para segunda 2026-11-23
        let pr = projetar_etapas_pos_reator(
            d("2026-11-19"),
            Some(1),
            1000.0,
            Some(0.5),
            Some(true),
            Some("Linha 2"),
            &p,
        );
        assert_eq!(pr.unidades_est, 2000);
        assert_eq!(pr.dia_pos_cq, d("2026-11-23"));
        assert_eq!(pr.consome_rotulagem_manual_un, 2000);
        assert_eq!(pr.dias_rotulagem_manual, 1);
        assert_eq!(pr.linha_envase, "L2");
        assert_eq!(pr.consome_envase_un, 2000);
    }

    #[test]
    fn projecao_sem_peso_nao_quebra_regra_8020() {
        let pr = projetar_etapas_pos_reator(
            d("2026-11-10"),
            None,
            250.0,
            None,
            None,
            None,
            &ParametrosPcp::default(),
        );
        assert_eq!(pr.unidades_est, 0);
        assert!(pr.peso_desconhecido);
        assert!(!pr.rotulagem_manual);
        assert_eq!(pr.linha_envase, "L1");
        assert_eq!(pr.dia_pos_cq, d("2026-11-11"));
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn pcp_parametros_persistencia_e_expedicao_postgres() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .or_else(|_| std::env::var("DATABASE_URL"))
            .expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.expect("conectar PostgreSQL");

        let p = carregar_parametros_pcp(&pool).await.expect("carregar parametros");
        assert_eq!(p.folga_diaria_pct, 15.0);
        assert_eq!(p.cap_rotulagem_manual_un_dia, 4000.0);

        sqlx::query(
            "UPDATE producao_pcp_parametros SET valor_num = 18.0, updated_by = 'Teste' WHERE chave = 'folga_diaria_pct'",
        )
        .execute(&pool)
        .await
        .expect("update folga");

        let p2 = carregar_parametros_pcp(&pool).await.expect("recarregar");
        assert_eq!(p2.folga_diaria_pct, 18.0);

        sqlx::query(
            "UPDATE producao_pcp_parametros SET valor_num = 15.0, updated_by = 'sistema' WHERE chave = 'folga_diaria_pct'",
        )
        .execute(&pool)
        .await
        .ok();

        let _ = carregar_restricoes_espaco_expedicao(&pool)
            .await
            .expect("ler restricoes expedicao");
    }
}
