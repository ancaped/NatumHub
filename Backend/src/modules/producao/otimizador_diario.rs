//! Otimizador Deterministico Diario Rolante D+1 com folga, capacidade pos-reator,
//! chegada de compras (`cobertura::Chegada`), espaco na Expedicao e oportunidade Mesma Formula (P6).
//!
//! 100% independente de IA: chamado diretamente pelo botao "Planejar D+1" no front
//! e pela acao `otimizar_dia_planejamento` do catalogo (`core::catalogo`).
//! Respeita a Decisao 37: capacidade do reator limita apenas o tamanho maximo de cada batelada.

use axum::{
    extract::{Extension, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::post,
    Json, Router,
};
use chrono::{Duration, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::Row;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::core::acao::{corpo_acao, executar_em_2_passos, Confirmar, ErroApi, RespostaAcao};
use crate::core::catalogo::{param, Acao};
use crate::core::db::Db;
use crate::core::feriados;
use crate::core::regras_produto::{e_base, peso_kg_de_conteudo};
use crate::handlers::AppState;
use crate::models::{ProductCalculationResult, QueryParams};
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::producao::bases;
use crate::modules::producao::cobertura::calc::{
    primeira_data_cobertura_com_chegadas, PedidoChegadaRef, StatusCobertura,
};
use crate::modules::producao::cobertura::store::{self, canon};
use crate::modules::producao::cobertura::{Proposta, Simulador};
use crate::modules::producao::fila_auto::{
    coberto_total, escolher_automaticos, faltas_do_resultado, item_automatico, item_manual,
    itens_manuais, planejados_da_semana, produtos_necessarios, Falta, ItemCalculado,
};
use crate::modules::producao::kits::{carregar_kits_prontos_para_montar, KitProntoParaMontar};
use crate::modules::producao::pcp_parametros::{
    capacidade_envase_da_linha, carregar_parametros_pcp, carregar_restricoes_espaco_expedicao,
    normalizar_linha_envase, projetar_etapas_pos_reator, RestricaoEspacoExpedicao,
};
use crate::modules::producao::planejamento::{
    gravar_planejamento_em, validar_capacidade, PedidoConsumoFila, PlanejamentoItemDto,
};
use crate::modules::producao::regras_reator::carregar_regras;
use crate::modules::producao::sequencia::{
    dias_permitidos, dimensionar, e_bombona, estado_do_quadro, ordem_da_batelada,
    ordenar_reatores_por_caber, perfil_do_item, processo_de, reatores_do_perfil, reatores_do_plano,
    Batelada,
};
use crate::modules::producao::{auditoria, calculo, decisoes, permissao, reatores};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/api/producao/planejamento/otimizar-dia", post(otimizar_dia_rota))
}

pub fn acoes() -> Vec<Acao> {
    vec![Acao::gravacao(
        "otimizar_dia_planejamento",
        permissao::MODULO_PLANEJAMENTO,
        "Simula e otimiza o plano de producao de um unico dia (padrao D+1 util) respeitando bateladas por turno com folga (padrao 15%), gargalos de rotulagem manual e envase apos o CQ, chegada de compras, restricao de espaco da Expedicao, exclusividade (AOX), kits prontos para montar sem reator e oportunidades de mesma formula. Sem confirmar=true devolve apenas a previa; com confirmar=true grava as ordens como planejado e consome a fila manual.",
        "POST",
        "/api/producao/planejamento/otimizar-dia",
        true,
        vec![
            param("confirmar", "query", "booleano", false, "true para gravar; ausente retorna apenas a previa."),
            param("data_alvo", "corpo", "data", false, "Dia alvo (AAAA-MM-DD; padrao: proximo dia util D+1)."),
            param("folga_pct", "corpo", "numero", false, "Folga diaria em % (0 a 50; padrao dos parametros P5)."),
            param("incluir_oportunidades_mesma_formula", "corpo", "booleano", false, "Sugere irmaos de mesma formulacao para aproveitar sobra de reator (padrao true)."),
            param("modo_cenario", "corpo", "texto", false, "equilibrado (padrao), zerar_faltas ou minimo_setup."),
            param("motivo", "corpo", "texto", false, "Justificativa gravada na auditoria."),
        ],
    )]
}

#[derive(Debug, Deserialize)]
pub struct OtimizarDiaBody {
    #[serde(default, alias = "dataAlvo")]
    pub data_alvo: Option<String>,
    #[serde(default, alias = "folgaPct")]
    pub folga_pct: Option<f64>,
    #[serde(default, alias = "incluirOportunidadesMesmaFormula")]
    pub incluir_oportunidades_mesma_formula: Option<bool>,
    #[serde(default, alias = "modoCenario")]
    pub modo_cenario: Option<String>,
    #[serde(default, alias = "ignorarOcultacaoAutomatica")]
    pub ignorar_ocultacao_automatica: Option<bool>,
    #[serde(default, alias = "codigosIncluidos")]
    pub codigos_incluidos: Option<Vec<String>>,
    pub motivo: Option<String>,
    #[serde(default)]
    pub confirmar: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ScoreEntrada {
    pub eh_manual: bool,
    pub prioridade_manual: Option<i32>,
    pub estoque_futuro: i64,
    pub faltas_ativas: i64,
    pub status: String,
    pub tendencia_status: String,
    pub duracao_meses: f64,
    pub duracao_dias: f64,
    pub status_espaco: String,
}

/// Score deterministico unificado (P6):
/// - 1000+ Manual Firme
/// - 800..999 Falta comercial imediata
/// - 600..799 Ruptura + Tendencia (+120 acelerando, +60 reprimido_por_falta)
/// - 300..599 Objetivo / ponto de pedido
/// - -400 penalidade para abundante/saudavel ou estouro de vao sem pedido aberto
pub fn calcular_score_prioridade(e: &ScoreEntrada) -> f64 {
    let mut score = if e.eh_manual {
        let prio = e.prioridade_manual.unwrap_or(50).clamp(1, 200) as f64;
        1200.0 - prio
    } else if e.estoque_futuro < 0 || e.faltas_ativas > 0 {
        let def = (-e.estoque_futuro).max(e.faltas_ativas).max(1) as f64;
        800.0 + (def / 25.0).min(199.0)
    } else if e.status == "critico" {
        let urg = (2.0 - e.duracao_meses.clamp(0.0, 2.0)) * 9.0;
        let bonus_tend = match e.tendencia_status.as_str() {
            "acelerando" => 120.0,
            "reprimido_por_falta" => 60.0,
            _ => 0.0,
        };
        (600.0 + urg + bonus_tend).min(799.0)
    } else if e.status == "ordem" {
        let urg = ((180.0 - e.duracao_dias.clamp(0.0, 180.0)) / 180.0) * 240.0;
        let bonus_tend = if e.tendencia_status == "acelerando" {
            50.0
        } else {
            0.0
        };
        (300.0 + urg + bonus_tend).min(599.0)
    } else {
        let base = 50.0;
        base - 400.0
    };

    if e.status_espaco == "estouro_capacidade_vao" && e.estoque_futuro >= 0 && e.faltas_ativas <= 0 {
        score -= 400.0;
    }

    (score * 10.0).round() / 10.0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BateladaProposta {
    pub id: String,
    pub codigo: String,
    pub descricao: String,
    pub origem: &'static str,
    pub score: f64,
    pub tendencia_status: String,
    pub motivo_humano: &'static str,
    pub aviso_pos_reator: Option<String>,
    pub dias_pos_reator: i32,
    pub reator_id: String,
    pub reator_nome: String,
    pub dia: NaiveDate,
    pub kg: f64,
    pub unidades_est: i64,
    pub recipiente: String,
    pub processo_termico: &'static str,
    pub parte: usize,
    pub partes: usize,
    pub linha_envase: String,
    pub rotulagem_manual: bool,
    pub dia_pos_cq: NaiveDate,
    pub usou_folga: bool,
    pub observacoes: String,
}

pub fn motivo_humano_item(
    eh_manual: bool,
    estoque_futuro: i64,
    faltas_ativas: i64,
    status: &str,
    tendencia_status: &str,
) -> &'static str {
    if eh_manual {
        "Fila manual"
    } else if estoque_futuro < 0 || faltas_ativas > 0 {
        "Pedido em falta"
    } else if status == "critico" && tendencia_status == "acelerando" {
        "Estoque crítico · vendas em alta"
    } else if status == "critico" {
        "Estoque crítico"
    } else if tendencia_status == "acelerando" {
        "Reposição · vendas em alta"
    } else {
        "Reposição de estoque"
    }
}

/// Distribui uma carga (unidades) pelos dias uteis a partir de `inicio`, respeitando o
/// orcamento diario, e retorna quantos dias uteis serao necessarios.
pub fn distribuir_carga_pos_reator(
    usado_por_dia: &mut HashMap<NaiveDate, i64>,
    inicio: NaiveDate,
    total_un: i64,
    orcamento_dia: f64,
) -> i32 {
    if total_un <= 0 {
        return 0;
    }
    let cap_dia = if orcamento_dia >= 1.0 {
        orcamento_dia.floor() as i64
    } else {
        total_un
    };
    let mut restante = total_un;
    let mut dia = inicio;
    let mut passos = 0;
    let mut primeiro_alocado: Option<i32> = None;
    let mut ultimo_alocado = 0;
    while restante > 0 && passos < 30 {
        let usado = usado_por_dia.get(&dia).copied().unwrap_or(0);
        let livre = (cap_dia - usado).max(0);
        let alocar = if passos == 0 && usado == 0 && livre == 0 {
            restante
        } else {
            restante.min(livre)
        };
        if alocar > 0 {
            *usado_por_dia.entry(dia).or_insert(0) += alocar;
            restante -= alocar;
            if primeiro_alocado.is_none() {
                primeiro_alocado = Some(passos);
            }
            ultimo_alocado = passos;
        }
        passos += 1;
        if restante > 0 {
            dia = feriados::proximo_dia_util_apos(dia);
        }
    }
    if restante > 0 {
        *usado_por_dia.entry(dia).or_insert(0) += restante;
        if primeiro_alocado.is_none() {
            primeiro_alocado = Some(passos);
        }
        ultimo_alocado = passos;
    }
    match primeiro_alocado {
        Some(ini) => (ultimo_alocado - ini + 1).max(1),
        None => 1,
    }
}

/// Decisao deterministica P8a para admissao pos-reator:
/// - Nunca descarta batelada unica porque seu volume (>100% de 1 dia) exige varios dias pos-CQ.
/// - Itens manuais, com falta (`estoque_futuro < 0` / `faltas_ativas > 0`), criticos ou em modo
///   `zerar_faltas` nunca sao bloqueados por carga pos-reator.
/// - Reposicao ordinaria (`status == "ordem"`) so aguarda o proximo dia se o dia pos-CQ ja
///   estiver >= 85% ocupado antes desta batelada.
pub fn dia_pos_cq_saturado_para_ordem(usado_atual: i64, orcamento_dia: f64) -> bool {
    orcamento_dia > 0.0 && usado_atual >= (orcamento_dia * 0.85).round() as i64
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CronogramaPosReatorItem {
    pub codigo: String,
    pub descricao: String,
    pub reator_id: String,
    pub dia_reator: NaiveDate,
    pub dias_cq: i32,
    pub dia_pos_cq: NaiveDate,
    pub rotulagem_manual: bool,
    pub unidades_rotulagem: i64,
    pub dias_rotulagem_manual: i32,
    pub linha_envase: String,
    pub unidades_envase: i64,
    pub status_espaco_expedicao: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OportunidadeMesmaFormula {
    pub produto_ancora: String,
    pub reator_id: String,
    pub reator_capacidade_kg: f64,
    pub sobra_kg: f64,
    pub irmao_codigo: String,
    pub irmao_descricao: String,
    pub kg_sugerido: f64,
    pub unidades_est: i64,
    pub duracao_meses: f64,
    pub setups_economizados: usize,
    pub observacao: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PuladoDia {
    pub codigo: String,
    pub descricao: String,
    pub origem: &'static str,
    pub score: f64,
    pub motivo: &'static str,
    pub detalhe: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disponivel_a_partir_de: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pedidos_compra: Vec<PedidoChegadaRef>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub falta: Vec<Falta>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvaseLinhaResumo {
    pub usado_un: i64,
    pub orcamento_un: i64,
    pub teto_un: i64,
    pub restante_pct: f64,
}

struct CandidatoAvaliacao<'a> {
    item: ItemCalculado,
    score: f64,
    calc: Option<&'a ProductCalculationResult>,
    peso_un_kg: Option<f64>,
    rot_manual: bool,
    dias_cq: Option<i32>,
    linha_envase: String,
    status_prod: String,
    tendencia_status: String,
    motivo_humano: &'static str,
    espaco_status: String,
    estouro_abundante: bool,
}

fn cenario_valido(raw: Option<&str>) -> Result<&'static str, ErroApi> {
    match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        None | Some("") | Some("equilibrado") => Ok("equilibrado"),
        Some("zerar_faltas") => Ok("zerar_faltas"),
        Some("minimo_setup") => Ok("minimo_setup"),
        Some(other) => Err(ErroApi::invalido(format!(
            "modo_cenario invalido: `{other}`. Use equilibrado, zerar_faltas ou minimo_setup."
        ))),
    }
}

fn peso_item(c: Option<&ProductCalculationResult>, item: &ItemCalculado) -> Option<f64> {
    if let Some(p) = c {
        let base = e_base(
            p.tipo.as_deref(),
            p.categoria_produto.as_deref().unwrap_or(""),
            p.status_produto.as_deref().unwrap_or(""),
        );
        if base {
            return Some(1.0);
        }
        if let Some(w) = peso_kg_de_conteudo(p.conteudo_valor, p.conteudo_unidade.as_deref()) {
            return Some(w);
        }
    }
    item.processo.unit_weight_kg.filter(|w| *w > 0.0001)
}

pub async fn otimizar_dia(
    db: &Db,
    corpo: &OtimizarDiaBody,
    confirmar: bool,
    usuario: &str,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let pool = db.pool();
    let hoje = store::hoje_brasil();
    let data_alvo = match corpo.data_alvo.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => store::parse_data(raw)
            .ok_or_else(|| ErroApi::invalido(format!("data_alvo invalida: `{raw}`. Use AAAA-MM-DD.")))?,
        None => feriados::proximo_dia_util_apos(hoje),
    };
    if !feriados::dia_de_semana(data_alvo) {
        return Err(ErroApi::regra(format!(
            "{data_alvo} cai em fim de semana; escolha um dia util para otimizar."
        )));
    }
    if let Some(nome) = feriados::feriado(data_alvo) {
        return Err(ErroApi::regra(format!("{data_alvo} e feriado ({nome}).")));
    }

    let cenario_modo = cenario_valido(corpo.modo_cenario.as_deref())?;
    let incluir_mesma_formula = corpo.incluir_oportunidades_mesma_formula.unwrap_or(true);

    let params_db = carregar_parametros_pcp(pool).await?;
    let folga_pct = corpo
        .folga_pct
        .unwrap_or(params_db.folga_diaria_pct)
        .clamp(0.0, 50.0);
    let mut params_sim = params_db.clone();
    params_sim.folga_diaria_pct = folga_pct;

    let fator_util = (1.0 - folga_pct / 100.0).clamp(0.1, 1.0);
    let bateladas_teto = if params_db.max_bateladas_turno_dia > 0.0 {
        params_db.max_bateladas_turno_dia.round() as usize
    } else {
        0
    };
    let bateladas_orcamento = if bateladas_teto > 0 {
        ((bateladas_teto as f64) * fator_util).floor().max(1.0) as usize
    } else {
        usize::MAX
    };

    let semana = store::semana_de(data_alvo);
    let reatores_cfg = reatores_do_plano(reatores::carregar_reatores(pool).await?);
    let reator_nome_por_id: HashMap<String, String> = reatores_cfg
        .iter()
        .map(|r| (r.id.clone(), r.nome.clone()))
        .collect();

    let regras = carregar_regras(pool).await?;
    let espaco_map: HashMap<String, RestricaoEspacoExpedicao> =
        carregar_restricoes_espaco_expedicao(pool)
            .await
            .unwrap_or_default();
    let kits_prontos: Vec<KitProntoParaMontar> = carregar_kits_prontos_para_montar(pool)
        .await
        .unwrap_or_default();

    // Carregar TODOS produtos calculados (necessarios + nao-criticos p/ score e mesma formula)
    let all_params = QueryParams {
        include_all_regimes: Some(true),
        include_kits: Some(true),
        include_bases: Some(true),
        limit: Some(99_999),
        page: Some(1),
        ..Default::default()
    };
    let calc_json = calculo::listar_produtos(db, &all_params)
        .await
        .map_err(ErroApi::interno)?;
    let all_calc: Vec<ProductCalculationResult> = serde_json::from_value(
        calc_json.get("items").cloned().unwrap_or_else(|| json!([])),
    )
    .map_err(|e| ErroApi::interno(format!("Erro ao ler calculo de produtos: {e}")))?;
    let calc_map: HashMap<String, ProductCalculationResult> = all_calc
        .into_iter()
        .map(|p| (canon(&p.codigo), p))
        .collect();

    // Carrega carga ja planejada na semana / horizonte de D+10 para contar bateladas do dia e pos-reator
    let planejados_semana = planejados_da_semana(pool, &semana).await?;
    let manuais = itens_manuais(pool).await?;
    let necessarios = produtos_necessarios(db).await?;
    let descartados: HashSet<String> = decisoes::listar(pool, decisoes::TIPO_FILA_DESCARTADA)
        .await
        .map_err(ErroApi::interno)?
        .into_iter()
        .map(|d| canon(&d.chave))
        .collect();

    let codigos_manuais: HashSet<String> = manuais.iter().map(|m| canon(&m.codigo_produto)).collect();
    let resumo_nec: Vec<(String, f64)> = necessarios
        .iter()
        .map(|p| (p.codigo.clone(), p.producao_recomendada as f64))
        .collect();
    let (escolhidos_idx, _) =
        escolher_automaticos(&resumo_nec, &codigos_manuais, &planejados_semana, &descartados);
    let automatica_oculta = crate::modules::producao::fila::fila_automatica_oculta(pool).await?;
    let incluir_automaticos = !automatica_oculta
        || corpo.ignorar_ocultacao_automatica.unwrap_or(true)
        || manuais.is_empty();

    let mut itens_fila: Vec<ItemCalculado> = manuais
        .iter()
        .map(|m| {
            let c = canon(&m.codigo_produto);
            item_manual(m, calc_map.get(&c), regras.get(&c))
        })
        .collect();
    if incluir_automaticos {
        itens_fila.extend(
            escolhidos_idx
                .iter()
                .map(|i| item_automatico(&necessarios[*i], regras.get(&canon(&necessarios[*i].codigo)))),
        );
    }
    if let Some(incluidos) = corpo.codigos_incluidos.as_ref() {
        let filtro: HashSet<String> = incluidos.iter().map(|c| canon(c)).collect();
        itens_fila.retain(|i| filtro.contains(&canon(&i.codigo)));
    }

    // Adiciona itens ja existentes em [data_alvo - 5 .. data_alvo + 5] para contabilizar carga pos-reator
    let existentes_rows = sqlx::query(
        "SELECT id, data_planejada, reator_id, codigo_produto, quantidade_planejada::float8, linha_envase, COALESCE(batch_id, id) AS grupo
         FROM producao_planejamento_semanal
         WHERE COALESCE(ordem_status, 'planejado') <> 'cancelado'
           AND data_planejada BETWEEN $1 AND $2
         ORDER BY data_planejada ASC, id ASC",
    )
    .bind(data_alvo - Duration::days(5))
    .bind(data_alvo + Duration::days(5))
    .fetch_all(pool)
    .await?;

    let cap_rot_liq = (params_db.cap_rotulagem_manual_un_dia * fator_util).floor();

    let mut grupos_no_dia_alvo: HashSet<String> = HashSet::new();
    let mut bases_no_dia_alvo: HashSet<String> = HashSet::new();
    for r in &existentes_rows {
        let dia: NaiveDate = r.get("data_planejada");
        if dia == data_alvo {
            let cod = canon(&r.get::<String, _>("codigo_produto"));
            if let Some(bc) = calc_map.get(&cod).and_then(|c| c.base_codigo.as_deref()) {
                bases_no_dia_alvo.insert(canon(bc));
            }
        }
    }
    let _ = &bases_no_dia_alvo;
    let mut rot_usada_dia: HashMap<NaiveDate, i64> = HashMap::new();
    let mut envase_usado_por_linha: HashMap<String, HashMap<NaiveDate, i64>> = HashMap::new();
    for r in &existentes_rows {
        let dia: NaiveDate = r.get("data_planejada");
        let rid: String = r.get("reator_id");
        let cod: String = canon(&r.get::<String, _>("codigo_produto"));
        let kg: f64 = r.get::<Option<f64>, _>("quantidade_planejada").unwrap_or(0.0);
        let linha_opt: Option<String> = r.get("linha_envase");
        let grupo: String = r.get("grupo");
        if dia == data_alvo {
            grupos_no_dia_alvo.insert(format!("{rid}::{grupo}"));
        }
        let c = calc_map.get(&cod);
        let peso_un = c.and_then(|p| {
            let base = e_base(
                p.tipo.as_deref(),
                p.categoria_produto.as_deref().unwrap_or(""),
                p.status_produto.as_deref().unwrap_or(""),
            );
            if base {
                Some(1.0)
            } else {
                peso_kg_de_conteudo(p.conteudo_valor, p.conteudo_unidade.as_deref())
            }
        });
        let rot_man = c.and_then(|p| p.rotulagem_manual);
        let dias_cq = c.and_then(|p| p.dias_ate_envase);
        let proj = projetar_etapas_pos_reator(
            dia,
            dias_cq,
            kg,
            peso_un,
            rot_man,
            linha_opt.as_deref().or_else(|| Some("L1")),
            &params_sim,
        );
        if proj.consome_rotulagem_manual_un > 0 {
            distribuir_carga_pos_reator(
                &mut rot_usada_dia,
                proj.dia_pos_cq,
                proj.consome_rotulagem_manual_un,
                cap_rot_liq,
            );
        }
        if proj.consome_envase_un > 0 {
            let cap_l = (capacidade_envase_da_linha(&proj.linha_envase, &params_db) * fator_util).floor();
            let mapa_linha = envase_usado_por_linha.entry(proj.linha_envase).or_default();
            distribuir_carga_pos_reator(mapa_linha, proj.dia_pos_cq, proj.consome_envase_un, cap_l);
        }
    }

    let extra_cods: Vec<String> = itens_fila.iter().map(|i| canon(&i.codigo)).collect();
    // Tambem inclui codigos da semana para cobertura
    let ctx = store::montar_contexto(pool, &semana, &extra_cods)
        .await
        .map_err(ErroApi::interno)?;
    let mut estado_quadro = estado_do_quadro(&ctx, &regras);
    let mut sim = Simulador::novo(&ctx);

    let mut avisos_8020: Vec<String> = Vec::new();
    let mut avisos_vistos: HashSet<String> = HashSet::new();
    let mut push_aviso = |msg: String| {
        if avisos_vistos.insert(msg.clone()) && avisos_8020.len() < 40 {
            avisos_8020.push(msg);
        }
    };

    let mut pulados: Vec<PuladoDia> = Vec::new();
    let mut candidatos: Vec<CandidatoAvaliacao<'_>> = Vec::new();

    for item in itens_fila {
        let codigo = canon(&item.codigo);
        let calc = calc_map.get(&codigo);

        let espaco = espaco_map.get(&codigo);
        let espaco_status = espaco
            .map(|e| e.status_espaco.clone())
            .unwrap_or_else(|| "ok".to_string());
        let estoque_futuro = calc.map(|c| c.estoque_futuro).unwrap_or(0);
        let faltas_ativas = calc.and_then(|c| c.faltas_ativas).unwrap_or(0);
        let status_prod = calc.map(|c| c.status.clone()).unwrap_or_else(|| "critico".into());
        let tend_status = calc
            .map(|c| c.tendencia_status.clone())
            .unwrap_or_else(|| "estavel".into());
        let dur_meses = calc.map(|c| c.duracao_meses).unwrap_or(0.0);
        let dur_dias = calc.map(|c| c.duracao_dias).unwrap_or(0.0);

        let mut score = calcular_score_prioridade(&ScoreEntrada {
            eh_manual: !item.automatico,
            prioridade_manual: item.prioridade,
            estoque_futuro,
            faltas_ativas,
            status: status_prod.clone(),
            tendencia_status: tend_status.clone(),
            duracao_meses: dur_meses,
            duracao_dias: dur_dias,
            status_espaco: espaco_status.clone(),
        });

        if cenario_modo == "zerar_faltas" && (estoque_futuro < 0 || faltas_ativas > 0) {
            score += 250.0;
        }
        if cenario_modo == "minimo_setup" {
            if let Some(bc) = calc.and_then(|c| c.base_codigo.as_deref()) {
                if !bc.trim().is_empty() {
                    score += 45.0;
                }
            }
        }

        if planejados_semana.contains(&codigo) {
            pulados.push(PuladoDia {
                codigo,
                descricao: item.descricao,
                origem: if item.automatico { "automatica" } else { "manual" },
                score,
                motivo: "ja_planejado",
                detalhe: "Produto ja possui ordem na semana.".into(),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }

        let peso_un = peso_item(calc, &item);
        if peso_un.is_none() {
            push_aviso(format!("{codigo} sem peso unitario cadastrado (usando projecao zero de un para pos-reator)."));
        }
        let rot_raw = calc.and_then(|p| p.rotulagem_manual);
        if rot_raw.is_none() {
            push_aviso(format!("{codigo} com rotulagem_manual nao informada (assumindo automatica pela regra 80/20)."));
        }
        if espaco_status == "atencao_sem_endereco" {
            push_aviso(format!("{codigo} ainda sem endereco na Expedicao (aviso 80/20 nao-bloqueante)."));
        }

        let estouro_abundante = espaco_status == "estouro_capacidade_vao"
            && status_prod == "abundante"
            && estoque_futuro >= 0
            && faltas_ativas <= 0;

        let motivo_hum = motivo_humano_item(
            !item.automatico,
            estoque_futuro,
            faltas_ativas,
            &status_prod,
            &tend_status,
        );
        candidatos.push(CandidatoAvaliacao {
            linha_envase: normalizar_linha_envase(item.linha_envase.as_deref()).to_string(),
            item,
            score,
            calc,
            peso_un_kg: peso_un,
            rot_manual: rot_raw.unwrap_or(false),
            dias_cq: calc.and_then(|p| p.dias_ate_envase),
            status_prod,
            tendencia_status: tend_status,
            motivo_humano: motivo_hum,
            espaco_status,
            estouro_abundante,
        });
    }

    candidatos.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.item.codigo.cmp(&b.item.codigo))
    });

    let mut aceitos_ordens: Vec<PlanejamentoItemDto> = Vec::new();
    let mut consumos_fila: Vec<PedidoConsumoFila> = Vec::new();
    let mut bateladas_propostas: Vec<BateladaProposta> = Vec::new();
    let mut cronograma_pos: Vec<CronogramaPosReatorItem> = Vec::new();
    let mut oportunidades: Vec<OportunidadeMesmaFormula> = Vec::new();
    let mut aceitos_codigos: HashSet<String> = HashSet::new();
    let mut bateladas_usadas = grupos_no_dia_alvo.len();
    let mut conn = pool.acquire().await?;

    let cap_rot_teto = params_db.cap_rotulagem_manual_un_dia.floor();

    for cand in &candidatos {
        let codigo = canon(&cand.item.codigo);
        let origem = if cand.item.automatico { "automatica" } else { "manual" };

        if cand.estouro_abundante {
            pulados.push(PuladoDia {
                codigo,
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                motivo: "espaco_expedicao_estourado",
                detalhe: "Estoque em abundancia com ocupacao acima de 100% no vao da Expedicao.".into(),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }

        let urg_falta = cand.calc.map(|c| c.estoque_futuro < 0 || c.faltas_ativas.unwrap_or(0) > 0).unwrap_or(false);
        if bateladas_usadas >= bateladas_orcamento {
            let pode_usar_folga = cenario_modo == "zerar_faltas" && urg_falta && bateladas_teto > 0 && bateladas_usadas < bateladas_teto;
            if !pode_usar_folga {
                pulados.push(PuladoDia {
                    codigo,
                    descricao: cand.item.descricao.clone(),
                    origem,
                    score: cand.score,
                    motivo: "limite_bateladas_turno",
                    detalhe: format!("Limite diario de {bateladas_orcamento} bateladas com {folga_pct:.0}% de folga atingido."),
                    disponivel_a_partir_de: None,
                    pedidos_compra: Vec::new(),
                    falta: Vec::new(),
                });
                continue;
            }
        }

        // Selecao de reator para a massa total (sem limite kg/dia por reator - Decisao 37)
        let perfil = perfil_do_item(&cand.item);
        if !(perfil.kg > 0.0) {
            continue;
        }
        let permitidos = dias_permitidos(&[data_alvo], perfil.exclusivo, &estado_quadro.dias_ocupados, &estado_quadro.dias_exclusivos);
        if permitidos.is_empty() {
            pulados.push(PuladoDia {
                codigo,
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                motivo: "sem_dia_exclusivo",
                detalhe: "Regra de exclusividade no dia (ex.: AOX) impede compartilhar o dia alvo.".into(),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }
        let (cenario_reat, compat) = reatores_do_perfil(&reatores_cfg, perfil.kg, perfil.is_quente, perfil.is_shampoo, perfil.can_bombona);
        if compat.is_empty() {
            pulados.push(PuladoDia {
                codigo,
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                motivo: "sem_reator_compativel",
                detalhe: "Nenhum reator ativo compativel para este produto.".into(),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }
        let mut ordenados = compat.clone();
        ordenados.sort_by_key(|r| r.ordem);
        let maior_cap = ordenados.iter().map(|r| r.capacidade_kg).fold(f64::MIN, f64::max);
        let partes = crate::modules::producao::sequencia::dividir_em_bateladas(perfil.kg, maior_cap);

        if bateladas_orcamento != usize::MAX && bateladas_usadas + partes.len() > bateladas_orcamento {
            let teto_permitido = if cenario_modo == "zerar_faltas" && urg_falta && bateladas_teto > 0 {
                bateladas_teto
            } else {
                bateladas_orcamento
            };
            if bateladas_usadas + partes.len() > teto_permitido {
                pulados.push(PuladoDia {
                    codigo,
                    descricao: cand.item.descricao.clone(),
                    origem,
                    score: cand.score,
                    motivo: "limite_bateladas_turno",
                    detalhe: format!("Necessitaria {} bateladas; restam {} vagas no turno.", partes.len(), teto_permitido.saturating_sub(bateladas_usadas)),
                    disponivel_a_partir_de: None,
                    pedidos_compra: Vec::new(),
                    falta: Vec::new(),
                });
                continue;
            }
        }

        let mut bats: Vec<Batelada> = Vec::with_capacity(partes.len());
        let mut fora_cap = false;
        for (i, parte_kg) in partes.iter().enumerate() {
            let r = ordenar_reatores_por_caber(&ordenados, *parte_kg).remove(0);
            let (kg, recipiente) = dimensionar(cenario_reat, &r, *parte_kg);
            if validar_capacidade(&r.nome, r.capacidade_kg, e_bombona(&r), kg).is_some() {
                fora_cap = true;
                break;
            }
            bats.push(Batelada {
                codigo: codigo.clone(),
                reator_id: r.id.clone(),
                dia: data_alvo,
                kg,
                recipiente,
                processo_termico: processo_de(cenario_reat, &r, perfil.is_quente),
                cenario: cenario_reat,
                parte: i + 1,
                partes: partes.len(),
            });
        }
        if fora_cap {
            pulados.push(PuladoDia {
                codigo,
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                motivo: "sem_reator_compativel",
                detalhe: "Massa excede capacidade do reator compatível.".into(),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }

        // Projecao pos-reator (rotulagem manual + envase no dia apos CQ com transbordo em dias uteis)
        let kg_total: f64 = bats.iter().map(|b| b.kg).sum();
        let proj = projetar_etapas_pos_reator(
            data_alvo,
            cand.dias_cq,
            kg_total,
            cand.peso_un_kg,
            Some(cand.rot_manual),
            Some(&cand.linha_envase),
            &params_sim,
        );
        let eh_prioritario = !cand.item.automatico || urg_falta || cenario_modo == "zerar_faltas";
        let eh_ordem_ordinaria = !eh_prioritario && cand.status_prod == "ordem";
        let rot_atual = rot_usada_dia.get(&proj.dia_pos_cq).copied().unwrap_or(0);
        if proj.consome_rotulagem_manual_un > 0
            && eh_ordem_ordinaria
            && dia_pos_cq_saturado_para_ordem(rot_atual, cap_rot_liq)
        {
            pulados.push(PuladoDia {
                codigo,
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                motivo: "gargalo_rotulagem_manual",
                detalhe: format!(
                    "Rotulagem manual em {} já está quase cheia ({rot_atual}/{cap_rot_liq:.0} un); este item aguarda o próximo dia.",
                    proj.dia_pos_cq.format("%d/%m")
                ),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }
        let env_cap_liq = (capacidade_envase_da_linha(&proj.linha_envase, &params_db) * fator_util).floor();
        let env_atual = envase_usado_por_linha
            .get(&proj.linha_envase)
            .and_then(|m| m.get(&proj.dia_pos_cq))
            .copied()
            .unwrap_or(0);
        if proj.consome_envase_un > 0
            && eh_ordem_ordinaria
            && dia_pos_cq_saturado_para_ordem(env_atual, env_cap_liq)
        {
            pulados.push(PuladoDia {
                codigo,
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                motivo: "gargalo_envase",
                detalhe: format!(
                    "Envase {} em {} já está quase cheio ({env_atual}/{env_cap_liq:.0} un); este item aguarda o próximo dia.",
                    proj.linha_envase,
                    proj.dia_pos_cq.format("%d/%m")
                ),
                disponivel_a_partir_de: None,
                pedidos_compra: Vec::new(),
                falta: Vec::new(),
            });
            continue;
        }
        let usou_folga = (proj.consome_rotulagem_manual_un > 0
            && cap_rot_liq > 0.0
            && (rot_atual + proj.consome_rotulagem_manual_un) as f64 > cap_rot_liq)
            || (proj.consome_envase_un > 0
                && env_cap_liq > 0.0
                && (env_atual + proj.consome_envase_un) as f64 > env_cap_liq);

        // Checagem 100% insumos / embalagens acumulada via cobertura::Simulador
        let propostas: Vec<Proposta> = bats
            .iter()
            .enumerate()
            .map(|(idx, b)| Proposta {
                id: format!("opt:{}:{idx}", codigo),
                codigo: codigo.clone(),
                kg: b.kg,
                data: data_alvo,
            })
            .collect();
        let av = sim.avaliar(&propostas);
        let coberto = av.novas.len() == propostas.len()
            && av.novas.iter().all(coberto_total)
            && av.aceitas.iter().all(coberto_total);
        if !coberto {
            if av.novas.iter().any(|r| r.status == StatusCobertura::SemFormula) {
                pulados.push(PuladoDia {
                    codigo,
                    descricao: cand.item.descricao.clone(),
                    origem,
                    score: cand.score,
                    motivo: "sem_formula",
                    detalhe: "Sem formula cadastrada para validar insumos.".into(),
                    disponivel_a_partir_de: None,
                    pedidos_compra: Vec::new(),
                    falta: Vec::new(),
                });
            } else {
                let sem_cob: Vec<&_> = av.novas.iter().chain(av.aceitas.iter()).filter(|r| !coberto_total(r)).collect();
                let falta = faltas_do_resultado(&sem_cob);
                let fonte = ctx.decisoes_base.get(&codigo).copied().unwrap_or_default();
                let necs = ctx.formulas.necessidades_com(&codigo, kg_total, fonte).unwrap_or_default();
                if let Some((disp_dt, refs)) = primeira_data_cobertura_com_chegadas(
                    &ctx.entrada,
                    &codigo,
                    kg_total,
                    &necs,
                    data_alvo,
                    data_alvo + Duration::days(30),
                ) {
                    if disp_dt > data_alvo && !refs.is_empty() {
                        let oc = refs[0].pedido;
                        pulados.push(PuladoDia {
                            codigo,
                            descricao: cand.item.descricao.clone(),
                            origem,
                            score: cand.score,
                            motivo: "aguardando_chegada_compra",
                            detalhe: format!("Aguardando OC #{oc}; disponivel apos CQ em {disp_dt}."),
                            disponivel_a_partir_de: Some(disp_dt.to_string()),
                            pedidos_compra: refs,
                            falta,
                        });
                        continue;
                    }
                }
                let nomes = falta.iter().take(3).map(|f| f.descricao.clone()).collect::<Vec<_>>().join(", ");
                pulados.push(PuladoDia {
                    codigo,
                    descricao: cand.item.descricao.clone(),
                    origem,
                    score: cand.score,
                    motivo: "falta_insumo",
                    detalhe: format!("Faltam insumos/embalagens: {nomes}."),
                    disponivel_a_partir_de: None,
                    pedidos_compra: Vec::new(),
                    falta,
                });
            }
            continue;
        }

        // Aceito! Atualiza simulador, capacidades pos-reator e gera ordens
        sim.aceitar(&propostas);
        aceitos_codigos.insert(codigo.clone());
        bateladas_usadas += bats.len();
        estado_quadro.dias_ocupados.insert(data_alvo);
        if perfil.exclusivo {
            estado_quadro.dias_exclusivos.insert(data_alvo);
        }
        let dias_rot = if proj.consome_rotulagem_manual_un > 0 {
            distribuir_carga_pos_reator(
                &mut rot_usada_dia,
                proj.dia_pos_cq,
                proj.consome_rotulagem_manual_un,
                cap_rot_liq,
            )
        } else {
            0
        };
        let dias_env = if proj.consome_envase_un > 0 {
            let mapa_linha = envase_usado_por_linha
                .entry(proj.linha_envase.clone())
                .or_default();
            distribuir_carga_pos_reator(
                mapa_linha,
                proj.dia_pos_cq,
                proj.consome_envase_un,
                env_cap_liq,
            )
        } else {
            0
        };
        let dias_pos_reator = dias_rot.max(dias_env).max(1);
        let aviso_pos_reator = match (dias_rot > 1, dias_env > 1) {
            (true, true) => Some(format!(
                "Rotulagem manual estimada em ~{dias_rot} dias e envase {} em ~{dias_env} dias após o CQ.",
                proj.linha_envase
            )),
            (true, false) => Some(format!(
                "Rotulagem manual estimada em ~{dias_rot} dias após o CQ."
            )),
            (false, true) => Some(format!(
                "Envase ({}) estimado em ~{dias_env} dias após o CQ.",
                proj.linha_envase
            )),
            (false, false) => None,
        };

        if let Some(fid) = &cand.item.fila_id {
            consumos_fila.push(PedidoConsumoFila {
                fila_id: fid.clone(),
                kg: kg_total,
            });
        }

        for b in &bats {
            let mut ordem = ordem_da_batelada(&semana, &cand.item, b);
            ordem.id = format!("OPT_{data_alvo}_{}_{}_{}", b.reator_id, codigo, b.parte);
            ordem.observacoes = cand
                .item
                .observacoes
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let reator_nome = reator_nome_por_id
                .get(&b.reator_id)
                .cloned()
                .unwrap_or_else(|| b.reator_id.clone());
            let b_un = cand
                .peso_un_kg
                .filter(|w| *w > 0.0001)
                .map(|w| (b.kg / w).round() as i64)
                .unwrap_or(0);
            bateladas_propostas.push(BateladaProposta {
                id: ordem.id.clone(),
                codigo: codigo.clone(),
                descricao: cand.item.descricao.clone(),
                origem,
                score: cand.score,
                tendencia_status: cand.tendencia_status.clone(),
                motivo_humano: cand.motivo_humano,
                aviso_pos_reator: aviso_pos_reator.clone(),
                dias_pos_reator,
                reator_id: b.reator_id.clone(),
                reator_nome,
                dia: b.dia,
                kg: b.kg,
                unidades_est: b_un,
                recipiente: b.recipiente.clone(),
                processo_termico: b.processo_termico,
                parte: b.parte,
                partes: b.partes,
                linha_envase: proj.linha_envase.clone(),
                rotulagem_manual: proj.rotulagem_manual,
                dia_pos_cq: proj.dia_pos_cq,
                usou_folga,
                observacoes: ordem.observacoes.clone().unwrap_or_default(),
            });
            aceitos_ordens.push(ordem);
        }

        cronograma_pos.push(CronogramaPosReatorItem {
            codigo: codigo.clone(),
            descricao: cand.item.descricao.clone(),
            reator_id: bats[0].reator_id.clone(),
            dia_reator: data_alvo,
            dias_cq: proj.dias_cq,
            dia_pos_cq: proj.dia_pos_cq,
            rotulagem_manual: proj.rotulagem_manual,
            unidades_rotulagem: proj.consome_rotulagem_manual_un,
            dias_rotulagem_manual: dias_rot.max(proj.dias_rotulagem_manual),
            linha_envase: proj.linha_envase.clone(),
            unidades_envase: proj.consome_envase_un,
            status_espaco_expedicao: cand.espaco_status.clone(),
        });

        // Oportunidade de Mesma Formula quando sobra espaco no reator escolhido
        if incluir_mesma_formula && bats.len() == 1 {
            let b0 = &bats[0];
            if let Some(reat_obj) = reatores_cfg.iter().find(|r| r.id == b0.reator_id) {
                let sobra = ((reat_obj.capacidade_kg - b0.kg) * 10.0).floor() / 10.0;
                if sobra >= 20.0 {
                    if let Ok(irm_rows) = bases::buscar_linhas_mesma_formulacao_em(&mut conn, &codigo).await {
                        for ir in irm_rows {
                            let icod = canon(&ir.get::<String, _>(0));
                            if icod == codigo || aceitos_codigos.contains(&icod) || planejados_semana.contains(&icod) {
                                continue;
                            }
                            let Some(icalc) = calc_map.get(&icod) else { continue };
                            if icalc.visivel == Some(0) || icalc.duracao_meses > icalc.estoque_ideal_meses * 0.85 {
                                continue;
                            }
                            let w_irm = peso_kg_de_conteudo(icalc.conteudo_valor, icalc.conteudo_unidade.as_deref()).unwrap_or(0.5);
                            let kg_sug = (sobra).min(((icalc.producao_recomendada.max(40) as f64) * w_irm).max(20.0));
                            let prop_irm = Proposta {
                                id: format!("irm:{codigo}:{icod}"),
                                codigo: icod.clone(),
                                kg: kg_sug,
                                data: data_alvo,
                            };
                            let av_irm = sim.avaliar(&[prop_irm]);
                            if av_irm.novas.first().map(coberto_total).unwrap_or(false) {
                                oportunidades.push(OportunidadeMesmaFormula {
                                    produto_ancora: codigo.clone(),
                                    reator_id: reat_obj.id.clone(),
                                    reator_capacidade_kg: reat_obj.capacidade_kg,
                                    sobra_kg: sobra,
                                    irmao_codigo: icod,
                                    irmao_descricao: icalc.descricao.clone(),
                                    kg_sugerido: (kg_sug * 10.0).round() / 10.0,
                                    unidades_est: (kg_sug / w_irm).round() as i64,
                                    duracao_meses: (icalc.duracao_meses * 10.0).round() / 10.0,
                                    setups_economizados: 1,
                                    observacao: format!("Aproveita {:.1} kg livres no {} sem nova pesagem de massa base.", sobra, reat_obj.nome),
                                });
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    drop(sim);

    let motivo = corpo
        .motivo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("Otimizador D+1 ({cenario_modo}, folga {folga_pct:.0}%)"));

    let mut ordens_tx = aceitos_ordens;
    let consumos_tx = consumos_fila.clone();
    let user_tx = usuario.to_string();
    let res_tx = executar_em_2_passos(pool, "otimizar_dia_planejamento", confirmar, |tx| {
        Box::pin(async move {
            gravar_planejamento_em(&mut **tx, &mut ordens_tx, &consumos_tx, &user_tx).await
        })
    })
    .await?;

    let dia_pos_padrao = if params_db.dias_ate_envase_padrao == 0 {
        data_alvo
    } else {
        feriados::proximo_dia_util_apos(data_alvo + Duration::days((params_db.dias_ate_envase_padrao - 1) as i64))
    };
    let rot_usada = rot_usada_dia.get(&dia_pos_padrao).copied().unwrap_or(0);
    let rot_restante_pct = if cap_rot_liq > 0.0 {
        (((cap_rot_liq - rot_usada as f64) / cap_rot_liq) * 100.0).max(0.0)
    } else {
        100.0
    };
    let mut envase_resumo: HashMap<String, EnvaseLinhaResumo> = HashMap::new();
    for l in ["L1", "L2", "L3"] {
        let cap_t = capacidade_envase_da_linha(l, &params_db).floor();
        let cap_l = (cap_t * fator_util).floor();
        let usado = envase_usado_por_linha
            .get(l)
            .and_then(|m| m.get(&dia_pos_padrao))
            .copied()
            .unwrap_or(0);
        let rest_pct = if cap_l > 0.0 {
            (((cap_l - usado as f64) / cap_l) * 100.0).max(0.0)
        } else {
            100.0
        };
        envase_resumo.insert(
            l.to_string(),
            EnvaseLinhaResumo {
                usado_un: usado,
                orcamento_un: cap_l as i64,
                teto_un: cap_t as i64,
                restante_pct: (rest_pct * 10.0).round() / 10.0,
            },
        );
    }

    let folga_restante = json!({
        "folgaPct": folga_pct,
        "bateladasUsadas": bateladas_usadas,
        "bateladasOrcamento": if bateladas_orcamento == usize::MAX { Value::Null } else { json!(bateladas_orcamento) },
        "bateladasTeto": if bateladas_teto == 0 { Value::Null } else { json!(bateladas_teto) },
        "bateladasRestantes": if bateladas_orcamento == usize::MAX { Value::Null } else { json!(bateladas_orcamento.saturating_sub(bateladas_usadas)) },
        "diaPosCqReferencia": dia_pos_padrao,
        "rotulagemManualUsadaUn": rot_usada,
        "rotulagemManualOrcamentoUn": cap_rot_liq as i64,
        "rotulagemManualTetoUn": cap_rot_teto as i64,
        "rotulagemManualRestantePct": (rot_restante_pct * 10.0).round() / 10.0,
        "envasePorLinha": envase_resumo,
    });

    if confirmar {
        let ids: Vec<&str> = bateladas_propostas.iter().map(|b| b.id.as_str()).collect();
        auditoria::registrar(
            pool,
            usuario,
            "otimizar_dia_planejamento",
            &data_alvo.to_string(),
            json!({
                "motivo": motivo,
                "modoCenario": cenario_modo,
                "folgaPct": folga_pct,
                "ordens": ids,
                "bateladas": bateladas_propostas.len(),
                "pulados": pulados.len(),
            }),
        )
        .await;
    }

    let grav = res_tx.resultado;
    let payload = json!({
        "dataAlvo": data_alvo,
        "semana": semana,
        "modoCenario": cenario_modo,
        "folgaPct": folga_pct,
        "motivo": motivo,
        "filaAutomaticaEstavaOculta": automatica_oculta,
        "bateladasPropostas": bateladas_propostas,
        "cronogramaPosReator": cronograma_pos,
        "folgaRestante": folga_restante,
        "kitsProntosParaMontar": kits_prontos,
        "oportunidadesMesmaFormula": oportunidades,
        "pulados": pulados,
        "avisos8020": avisos_8020,
        "filaConsumida": grav.consumos,
        "antes": grav.antes,
        "depois": grav.depois,
    });

    Ok(RespostaAcao {
        previa: res_tx.previa,
        acao: res_tx.acao,
        resultado: payload,
        confirmar: res_tx.confirmar,
    })
}

async fn otimizar_dia_rota(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(q): Query<Confirmar>,
    Json(body): Json<OtimizarDiaBody>,
) -> impl IntoResponse {
    if let Err(r) = permissao::exigir_edicao(&ctx) {
        return r;
    }
    let confirmar = body.confirmar || q.confirmar;
    match otimizar_dia(&state.db, &body, confirmar, &ctx.display_name).await {
        Ok(r) => {
            if confirmar && ctx.role.is_agente() {
                let qtd = r.resultado["bateladasPropostas"]
                    .as_array()
                    .map(|v| v.len())
                    .unwrap_or(0);
                let dt_iso = r.resultado["dataAlvo"].as_str().unwrap_or("");
                let dt_br = NaiveDate::parse_from_str(dt_iso, "%Y-%m-%d")
                    .map(|d| d.format("%d/%m").to_string())
                    .unwrap_or_else(|_| dt_iso.to_string());
                let folga = r.resultado["folgaPct"].as_f64().unwrap_or(15.0);
                let meta_str = json!({
                    "dataAlvo": dt_iso,
                    "bateladas": qtd,
                    "folgaPct": folga,
                    "agente": ctx.display_name,
                })
                .to_string();
                let _ = crate::modules::geral::notifications::store::create_notification(
                    state.db.pool(),
                    permissao::MODULO_PLANEJAMENTO,
                    "info",
                    &format!("Plano D+1 ({dt_br}) sugerido pelo Agente"),
                    &format!(
                        "Plano de amanha ({dt_br}) sugerido com {qtd} bateladas e {folga:.0}% de folga — pronto para conferencia."
                    ),
                    Some(meta_str.as_str()),
                )
                .await;
            }
            (StatusCode::OK, Json(corpo_acao(&r))).into_response()
        }
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_score() -> ScoreEntrada {
        ScoreEntrada {
            eh_manual: false,
            prioridade_manual: None,
            estoque_futuro: 100,
            faltas_ativas: 0,
            status: "ordem".into(),
            tendencia_status: "estavel".into(),
            duracao_meses: 1.5,
            duracao_dias: 45.0,
            status_espaco: "ok".into(),
        }
    }

    #[test]
    fn score_prioridade_respeita_faixas_e_tendencia_acelerando() {
        let manual = ScoreEntrada { eh_manual: true, prioridade_manual: Some(1), ..base_score() };
        let falta = ScoreEntrada { estoque_futuro: -40, faltas_ativas: 2, status: "critico".into(), ..base_score() };
        let mascara_red = ScoreEntrada { status: "critico".into(), tendencia_status: "acelerando".into(), duracao_meses: 0.5, ..base_score() };
        let critico_comum = ScoreEntrada { status: "critico".into(), tendencia_status: "estavel".into(), duracao_meses: 0.5, ..base_score() };
        let ordem = ScoreEntrada { status: "ordem".into(), ..base_score() };
        let abundante_cheio = ScoreEntrada { status: "abundante".into(), status_espaco: "estouro_capacidade_vao".into(), ..base_score() };

        assert!(calcular_score_prioridade(&manual) >= 1000.0);
        assert!(calcular_score_prioridade(&falta) >= 800.0);
        assert!(calcular_score_prioridade(&falta) < calcular_score_prioridade(&manual));
        assert!(calcular_score_prioridade(&mascara_red) >= 720.0);
        assert!(calcular_score_prioridade(&mascara_red) > calcular_score_prioridade(&critico_comum));
        assert!(calcular_score_prioridade(&critico_comum) > calcular_score_prioridade(&ordem));
        assert!(calcular_score_prioridade(&abundante_cheio) < 0.0);
    }

    #[test]
    fn distribuir_carga_pos_reator_divide_batelada_1000kg_e_rotulagem_3600un_sem_bloquear() {
        let dia_cq = NaiveDate::from_ymd_opt(2026, 12, 11).unwrap();
        let mut rot_usada: HashMap<NaiveDate, i64> = HashMap::new();
        // Simula carga residual de batelada anterior (09/12 -> 10/12 -> transbordo parcial)
        // Orcamento a 15% de folga = floor(4000 * 0.85) = 3400 un/dia
        let cap_rot_liq = 3400.0;
        let dias_rot = distribuir_carga_pos_reator(&mut rot_usada, dia_cq, 3600, cap_rot_liq);
        assert_eq!(dias_rot, 2);
        assert_eq!(rot_usada.get(&dia_cq).copied(), Some(3400));
        let prox_dia = feriados::proximo_dia_util_apos(dia_cq);
        assert_eq!(rot_usada.get(&prox_dia).copied(), Some(200));

        // Regra dos 85%: com 0 usado, nao bloqueia; com >= 85% usado (2890+), bloqueia apenas ordem ordinaria
        assert!(!dia_pos_cq_saturado_para_ordem(0, cap_rot_liq));
        assert!(!dia_pos_cq_saturado_para_ordem(2800, cap_rot_liq));
        assert!(dia_pos_cq_saturado_para_ordem(2890, cap_rot_liq));

        // Caso Mascara 250g 1.000 kg (4.000 un) na L2 (cap 5000 * 0.85 = 4250): com 1.200 un pre-existentes
        // no dia pos-CQ (< 85%), deve aceitar e distribuir o excedente (950 un) para o dia seguinte
        let mut l2_usada: HashMap<NaiveDate, i64> = HashMap::new();
        l2_usada.insert(dia_cq, 1200);
        let cap_l2_liq = 4250.0;
        assert!(!dia_pos_cq_saturado_para_ordem(1200, cap_l2_liq));
        let dias_l2 = distribuir_carga_pos_reator(&mut l2_usada, dia_cq, 4000, cap_l2_liq);
        assert_eq!(dias_l2, 2);
        assert_eq!(l2_usada.get(&dia_cq).copied(), Some(4250));
        assert_eq!(l2_usada.get(&prox_dia).copied(), Some(950));
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn otimizador_diario_caso_10_12_automatica_oculta_e_obs_limpa() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .or_else(|_| std::env::var("DATABASE_URL"))
            .expect("NEXUS_TEST_DATABASE_URL");
        let pool_conn = sqlx::PgPool::connect(&url).await.expect("conectar PostgreSQL");
        let db = Db::new(pool_conn);
        let pool = db.pool();

        sqlx::query("INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('1.09', 'Linha P8a') ON CONFLICT (linha_prefix) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix, tipo, conteudo_valor, conteudo_unidade, peso_bruto_kg, origem)
             VALUES
               ('1.09.P8M', 'Mascara Teste P8a 250g', '1.09', 'acabado', 250, 'g', 0.25, 'nexus'),
               ('1.09.P8O', 'Oleo Teste P8a 60ml', '1.09', 'acabado', 60, 'ml', 0.06, 'nexus'),
               ('1.09.P8P', 'Oleo Previo P8a 60ml', '1.09', 'acabado', 60, 'ml', 0.06, 'nexus')
             ON CONFLICT (codigo) DO UPDATE SET conteudo_valor = EXCLUDED.conteudo_valor, conteudo_unidade = EXCLUDED.conteudo_unidade, peso_bruto_kg = EXCLUDED.peso_bruto_kg",
        )
        .execute(pool).await.unwrap();
        sqlx::query(
            "INSERT INTO overrides_produtos (codigo, rotulagem_manual)
             VALUES ('1.09.P8O', TRUE), ('1.09.P8P', TRUE)
             ON CONFLICT (codigo) DO UPDATE SET rotulagem_manual = TRUE",
        )
        .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO items (code, description, unit) VALUES ('MP-P8-BASE', 'Base Teste P8a', 'kg') ON CONFLICT (code) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query("DELETE FROM formulations WHERE product_code IN ('1.09.P8M', '1.09.P8O', '1.09.P8P')")
            .execute(pool).await.ok();
        sqlx::query(
            "INSERT INTO formulations (product_code, ingredient_code, description, quantity, percentage)
             VALUES
               ('1.09.P8M', 'MP-P8-BASE', 'Base Teste P8a', 1.0, 100.0),
               ('1.09.P8O', 'MP-P8-BASE', 'Base Teste P8a', 1.0, 100.0),
               ('1.09.P8P', 'MP-P8-BASE', 'Base Teste P8a', 1.0, 100.0)",
        )
        .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO stock_imports (id, filename) VALUES ('IMP_P8A_TEST', 'seed.xlsx') ON CONFLICT (id) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query(
            "INSERT INTO stock_snapshots (id, import_id, item_code, stock_qty, reserved_qty)
             VALUES ('SNAP_P8A_1', 'IMP_P8A_TEST', 'MP-P8-BASE', 5000.0, 0.0)
             ON CONFLICT (id) DO UPDATE SET stock_qty = 5000.0",
        )
        .execute(pool).await.unwrap();
        sqlx::query("DELETE FROM producao_planejamento_semanal WHERE codigo_produto IN ('1.09.P8M', '1.09.P8O', '1.09.P8P')")
            .execute(pool).await.ok();
        sqlx::query("DELETE FROM producao_fila_demandas WHERE codigo_produto IN ('1.09.P8M', '1.09.P8O', '1.09.P8P')")
            .execute(pool).await.ok();
        // Ordem pre-existente em 09/12/2026 consumindo rotulagem em 10/12 e sobrando para 11/12
        sqlx::query(
            "INSERT INTO producao_planejamento_semanal
                (id, week_key, data_planejada, reator_id, codigo_produto, quantidade_planejada, recipiente_detalhe, ordem_status, linha_envase)
             VALUES
                ('P8A_PRE_0912', '2026-W50', '2026-12-09', 'R_1000_MISTO', '1.09.P8P', 240.0, 'Reator', 'planejado', 'L1')",
        )
        .execute(pool).await.unwrap();
        sqlx::query(
            "INSERT INTO producao_fila_demandas (id, codigo_produto, descricao, quantidade, unidade, quantidade_kg, origem_demanda, prioridade, linha_envase)
             VALUES
               ('FILA_P8A_M', '1.09.P8M', 'Mascara Teste P8a 250g', 4000, 'un', 1000, 'manual', 1, 'L2'),
               ('FILA_P8A_O', '1.09.P8O', 'Oleo Teste P8a 60ml', 3600, 'un', 216, 'manual', 2, 'L1')",
        )
        .execute(pool).await.unwrap();

        let body = OtimizarDiaBody {
            data_alvo: Some("2026-12-10".into()),
            folga_pct: Some(15.0),
            incluir_oportunidades_mesma_formula: Some(false),
            modo_cenario: Some("equilibrado".into()),
            ignorar_ocultacao_automatica: Some(true),
            codigos_incluidos: None,
            motivo: Some("Caso 10/12 P8a".into()),
            confirmar: true,
        };
        let conf = otimizar_dia(&db, &body, true, "Tester").await.expect("caso 10/12");
        let propos = conf.resultado["bateladasPropostas"].as_array().expect("bateladas");
        assert!(
            propos.iter().any(|b| b["codigo"] == "1.09.P8M"),
            "Mascara 1.000 kg (4.000 un) deveria entrar em 10/12: {propos:?}"
        );
        assert!(
            propos.iter().any(|b| b["codigo"] == "1.09.P8O"),
            "Oleo 3.600 un rotulagem manual deveria entrar em 10/12 com transbordo: {propos:?}"
        );
        let obs_gravadas: Vec<Option<String>> = sqlx::query_scalar(
            "SELECT observacoes FROM producao_planejamento_semanal WHERE data_planejada = '2026-12-10' AND codigo_produto IN ('1.09.P8M', '1.09.P8O')",
        )
        .fetch_all(pool)
        .await
        .unwrap();
        for o in obs_gravadas {
            let txt = o.unwrap_or_default();
            assert!(!txt.contains("Score"), "observacoes nao pode conter Score: {txt}");
        }

        sqlx::query("DELETE FROM producao_auditoria WHERE acao = 'otimizar_dia_planejamento' AND detalhe->>'motivo' = 'Caso 10/12 P8a'").execute(pool).await.ok();
        sqlx::query("DELETE FROM producao_planejamento_semanal WHERE codigo_produto IN ('1.09.P8M', '1.09.P8O', '1.09.P8P')").execute(pool).await.ok();
        sqlx::query("DELETE FROM producao_fila_demandas WHERE id IN ('FILA_P8A_M', 'FILA_P8A_O')").execute(pool).await.ok();
        sqlx::query("DELETE FROM formulations WHERE product_code IN ('1.09.P8M', '1.09.P8O', '1.09.P8P')").execute(pool).await.ok();
        sqlx::query("DELETE FROM stock_snapshots WHERE id = 'SNAP_P8A_1'").execute(pool).await.ok();
        sqlx::query("DELETE FROM stock_imports WHERE id = 'IMP_P8A_TEST'").execute(pool).await.ok();
        sqlx::query("DELETE FROM produtos WHERE codigo IN ('1.09.P8M', '1.09.P8O', '1.09.P8P')").execute(pool).await.ok();
        sqlx::query("DELETE FROM items WHERE code = 'MP-P8-BASE'").execute(pool).await.ok();
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn otimizador_diario_previa_nao_grava_e_confirmar_grava_postgres() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .or_else(|_| std::env::var("DATABASE_URL"))
            .expect("NEXUS_TEST_DATABASE_URL");
        let pool_conn = sqlx::PgPool::connect(&url).await.expect("conectar PostgreSQL");
        let db = Db::new(pool_conn);
        let pool = db.pool();

        sqlx::query("INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('1.01', 'Linha P6') ON CONFLICT (linha_prefix) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO produtos (codigo, descricao, linha_prefix, tipo, conteudo_valor, conteudo_unidade, peso_bruto_kg, origem) VALUES ('1.01.P6T', 'Shampoo Teste P6 500ml', '1.01', 'acabado', 500, 'ml', 0.5, 'nexus') ON CONFLICT (codigo) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO items (code, description, unit) VALUES ('MP-P6-1', 'Base Teste P6', 'kg') ON CONFLICT (code) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query("DELETE FROM formulations WHERE product_code = '1.01.P6T'").execute(pool).await.ok();
        sqlx::query("INSERT INTO formulations (product_code, ingredient_code, description, quantity, percentage) VALUES ('1.01.P6T', 'MP-P6-1', 'Base Teste P6', 1.0, 100.0)")
            .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO stock_imports (id, filename) VALUES ('IMP_P6_TEST', 'seed.xlsx') ON CONFLICT (id) DO NOTHING")
            .execute(pool).await.unwrap();
        sqlx::query("INSERT INTO stock_snapshots (id, import_id, item_code, stock_qty, reserved_qty) VALUES ('SNAP_P6_1', 'IMP_P6_TEST', 'MP-P6-1', 1000.0, 0.0) ON CONFLICT (id) DO UPDATE SET stock_qty = 1000.0")
            .execute(pool).await.unwrap();
        sqlx::query("DELETE FROM producao_planejamento_semanal WHERE codigo_produto = '1.01.P6T'").execute(pool).await.ok();
        sqlx::query("DELETE FROM producao_fila_demandas WHERE codigo_produto = '1.01.P6T'").execute(pool).await.ok();
        sqlx::query("INSERT INTO producao_fila_demandas (id, codigo_produto, descricao, quantidade, unidade, quantidade_kg, origem_demanda, prioridade) VALUES ('FILA_P6_TEST', '1.01.P6T', 'Shampoo Teste P6 500ml', 400, 'un', 200, 'manual', 1)")
            .execute(pool).await.unwrap();

        let body = OtimizarDiaBody {
            data_alvo: None,
            folga_pct: Some(15.0),
            incluir_oportunidades_mesma_formula: Some(true),
            modo_cenario: Some("equilibrado".into()),
            ignorar_ocultacao_automatica: None,
            codigos_incluidos: None,
            motivo: Some("Teste integracao P6".into()),
            confirmar: false,
        };
        let prev = otimizar_dia(&db, &body, false, "Tester").await.expect("previa");
        assert!(prev.previa);
        assert_eq!(prev.resultado["bateladasPropostas"].as_array().map(|v| v.len()).unwrap_or(0), 1);
        let cnt_antes: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_planejamento_semanal WHERE codigo_produto = '1.01.P6T'")
            .fetch_one(pool).await.unwrap();
        assert_eq!(cnt_antes, 0);

        let conf = otimizar_dia(&db, &body, true, "Tester").await.expect("confirmar");
        assert!(!conf.previa);
        let cnt_depois: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_planejamento_semanal WHERE codigo_produto = '1.01.P6T' AND ordem_status = 'planejado'")
            .fetch_one(pool).await.unwrap();
        assert_eq!(cnt_depois, 1);

        sqlx::query("DELETE FROM producao_auditoria WHERE acao = 'otimizar_dia_planejamento' AND detalhe->>'motivo' = 'Teste integracao P6'").execute(pool).await.ok();
        sqlx::query("DELETE FROM producao_planejamento_semanal WHERE codigo_produto = '1.01.P6T'").execute(pool).await.ok();
        sqlx::query("DELETE FROM producao_fila_demandas WHERE id = 'FILA_P6_TEST'").execute(pool).await.ok();
        sqlx::query("DELETE FROM formulations WHERE product_code = '1.01.P6T'").execute(pool).await.ok();
        sqlx::query("DELETE FROM stock_snapshots WHERE id = 'SNAP_P6_1'").execute(pool).await.ok();
        sqlx::query("DELETE FROM stock_imports WHERE id = 'IMP_P6_TEST'").execute(pool).await.ok();
        sqlx::query("DELETE FROM produtos WHERE codigo = '1.01.P6T'").execute(pool).await.ok();
        sqlx::query("DELETE FROM items WHERE code = 'MP-P6-1'").execute(pool).await.ok();
    }
}
