//! Conferência de Lotes e Embalagens (substitui o antigo Quadro de Ordens junto com Ordens Parciais).
//!
//! Serviço reutilizável por tela e agentes de IA:
//! - Lookup de lote no ERP (`erp_lotes_laudos`, `stock_movements`) e no planejamento (`producao_planejamento_semanal`),
//!   mantendo todos os produtos de lotes multi-produto juntos e trazendo `data_lote` para ordenação por atraso.
//! - Escritas em 2 passos (`?confirmar=true` grava; sem ele devolve apenas a prévia) com auditoria em `producao_auditoria`.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::Response,
    Extension, Json,
};
use chrono::{Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool, Row};

use crate::core::acao::{
    corpo_acao, executar_em_2_passos, exigir_motivo, Confirmar, ErroApi, Motivo, RespostaAcao,
};
use crate::handlers::AppState;
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::producao::auditoria;

use super::handlers::{autor, exigir_edicao, ok};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConferenciaEtiquetaQuadro {
    pub etapa: String,
    pub status: String,
    pub texto: String,
    #[serde(default)]
    pub data: Option<String>,
    #[serde(default)]
    pub local: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConferenciaItem {
    pub id: i64,
    pub lote_number: String,
    pub product_code: String,
    pub product_description: String,
    pub quantity_un: f64,
    pub quantity_kg: f64,
    #[serde(default)]
    pub peso_desconhecido: bool,
    pub data_lote: Option<String>,
    pub erp_status: String,
    pub status_conferencia: String,
    pub motivo: Option<String>,
    pub quantidade_parcial: Option<f64>,
    #[serde(default)]
    pub etiquetas_quadro: Vec<ConferenciaEtiquetaQuadro>,
    pub adicionado_por: Option<String>,
    pub adicionado_em: Option<String>,
    pub atualizado_por: Option<String>,
    pub atualizado_em: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConferenciaLoteGrupo {
    pub lote_number: String,
    pub data_lote: Option<String>,
    pub dias_atraso: Option<i64>,
    pub erp_status: String,
    pub status_geral: String,
    pub multi_produto: bool,
    pub itens: Vec<ConferenciaItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConferenciaResumo {
    pub total_lotes: usize,
    pub total_itens: usize,
    pub pendentes: usize,
    pub ok: usize,
    pub parados: usize,
    pub parciais: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConferenciaListaResponse {
    pub lotes: Vec<ConferenciaLoteGrupo>,
    pub resumo: ConferenciaResumo,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoteLookupProduto {
    pub product_code: String,
    pub product_description: String,
    pub quantity_un: f64,
    pub quantity_kg: f64,
    #[serde(default)]
    pub peso_desconhecido: bool,
    pub data_lote: Option<String>,
    pub erp_status: String,
    pub ja_no_quadro: bool,
    #[serde(default)]
    pub etiquetas_quadro: Vec<ConferenciaEtiquetaQuadro>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoteLookupConferencia {
    pub lote_number: String,
    pub data_lote: Option<String>,
    pub dias_atraso: Option<i64>,
    pub erp_status: String,
    pub ja_no_quadro: bool,
    pub produtos: Vec<LoteLookupProduto>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListarConferenciaQuery {
    pub search: Option<String>,
    pub status: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BuscarLotesQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdicionarLoteConferenciaPayload {
    #[serde(alias = "lote_number")]
    pub lote_number: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtualizarItemConferenciaPayload {
    #[serde(alias = "status_conferencia")]
    pub status_conferencia: String,
    #[serde(default)]
    pub motivo: Option<String>,
    #[serde(default, alias = "quantidade_parcial")]
    pub quantidade_parcial: Option<f64>,
}

// ---------------------------------------------------------------------------
// Funções puras
// ---------------------------------------------------------------------------

/// Normaliza o número de lote digitado ("#15938", "Lote: 15938", "OP 015938") para `(limpo, sem_zeros)`.
pub fn normalizar_numero_lote(raw: &str) -> (String, Option<String>) {
    let mut s = raw.trim().to_string();
    loop {
        let before = s.clone();
        s = s.trim().to_string();
        if let Some(rest) = s.strip_prefix('#') {
            s = rest.trim().to_string();
        }
        let lower = s.to_lowercase();
        let prefix_len = if lower.starts_with("lote") {
            Some(4)
        } else if lower.starts_with("ordem") {
            Some(5)
        } else if lower.starts_with("nº") || lower.starts_with("n°") {
            // "º" e "°" têm 2 bytes em UTF-8, logo 'n' (1) + 2 = 3 bytes
            Some("nº".len().min(s.len()))
        } else if lower.starts_with("op")
            && s.chars().nth(2).is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '#' | '-' | '.'))
        {
            Some(2)
        } else if lower.starts_with('n')
            && s.chars().nth(1).is_some_and(|c| c.is_whitespace() || matches!(c, ':' | '#' | '-' | '.'))
        {
            Some(1)
        } else {
            None
        };
        if let Some(n) = prefix_len {
            s = s[n..].trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '#' | '-' | '.')).to_string();
        }
        if s == before {
            break;
        }
    }
    let sem_zeros = if !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()) {
        let stripped = s.trim_start_matches('0');
        Some(if stripped.is_empty() { "0".to_string() } else { stripped.to_string() })
    } else {
        None
    };
    (s, sem_zeros)
}

/// Faz parse de datas comuns (`YYYY-MM-DD`, ISO timestamp ou `DD/MM/YYYY`).
pub fn parsear_data_lote(raw: &str) -> Option<NaiveDate> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let head = &s[..10];
    NaiveDate::parse_from_str(head, "%Y-%m-%d")
        .ok()
        .or_else(|| NaiveDate::parse_from_str(head, "%d/%m/%Y").ok())
}

pub fn calcular_dias_atraso(data_lote: Option<NaiveDate>, hoje: NaiveDate) -> Option<i64> {
    data_lote.map(|d| (hoje - d).num_days().max(0))
}

pub fn validar_status_conferencia(raw: &str) -> Result<&'static str, ErroApi> {
    let norm = raw.trim().to_lowercase();
    match norm.as_str() {
        "pendente" => Ok("pendente"),
        "ok" => Ok("ok"),
        "parado" => Ok("parado"),
        "parcial" => Ok("parcial"),
        _ => Err(ErroApi::invalido(
            "Status de conferência inválido. Use: pendente, ok, parado ou parcial.",
        )),
    }
}

/// Status do ERP que encerram o lote para conferência (EA = Estoque Atualizado, CA = Cancelado,
/// FP = Finalizado, FI = Finalizado, RP = Reprovado). Note que `AP` (laudo aprovado) não encerra.
pub fn eh_status_erp_encerrado(status: &str) -> bool {
    matches!(
        status.trim().to_uppercase().as_str(),
        "EA" | "CA" | "FP" | "FI" | "RP" | "LAUDO RP"
    )
}

pub fn eh_custom_status_finalizado(status: &str) -> bool {
    matches!(
        status.trim().to_lowercase().as_str(),
        "finalizada" | "ordem finalizada"
    )
}

fn eh_ordem_parcial(custom_status: Option<&str>, qtd_parcial: Option<f64>) -> bool {
    custom_status.is_some_and(|s| s.trim().eq_ignore_ascii_case("ordem parcial"))
        || qtd_parcial.is_some_and(|q| q > 0.0)
}

fn status_geral_grupo(itens: &[ConferenciaItem]) -> &'static str {
    if itens.iter().any(|i| i.status_conferencia == "parado") {
        "parado"
    } else if itens.iter().any(|i| i.status_conferencia == "parcial") {
        "parcial"
    } else if itens.iter().any(|i| i.status_conferencia == "pendente") {
        "pendente"
    } else {
        "ok"
    }
}

/// Agrupa os itens por número de lote, mantendo os produtos do mesmo lote juntos,
/// usando a data mais antiga do lote e ordenando pelos mais atrasados primeiro.
pub fn agrupar_itens_por_lote(itens: Vec<ConferenciaItem>, hoje: NaiveDate) -> Vec<ConferenciaLoteGrupo> {
    let mut por_lote: BTreeMap<String, Vec<ConferenciaItem>> = BTreeMap::new();
    for item in itens {
        por_lote.entry(item.lote_number.clone()).or_default().push(item);
    }

    let mut grupos_com_data: Vec<(Option<NaiveDate>, ConferenciaLoteGrupo)> = por_lote
        .into_iter()
        .map(|(lote_number, mut list)| {
            list.sort_by(|a, b| a.product_code.cmp(&b.product_code).then_with(|| a.id.cmp(&b.id)));
            let min_date = list
                .iter()
                .filter_map(|i| i.data_lote.as_deref().and_then(parsear_data_lote))
                .min();
            let erp_status = list
                .iter()
                .map(|i| i.erp_status.trim())
                .find(|s| !s.is_empty())
                .unwrap_or("")
                .to_string();
            let status_geral = status_geral_grupo(&list).to_string();
            let multi_produto = list.len() > 1;
            let grupo = ConferenciaLoteGrupo {
                lote_number,
                data_lote: min_date.map(|d| d.format("%Y-%m-%d").to_string()),
                dias_atraso: calcular_dias_atraso(min_date, hoje),
                erp_status,
                status_geral,
                multi_produto,
                itens: list,
            };
            (min_date, grupo)
        })
        .collect();

    grupos_com_data.sort_by(|(da, ga), (db, gb)| {
        let cmp_data = match (da, db) {
            (Some(a), Some(b)) => a.cmp(b),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        };
        cmp_data.then_with(|| ga.lote_number.cmp(&gb.lote_number))
    });

    grupos_com_data.into_iter().map(|(_, g)| g).collect()
}

fn calcular_resumo(grupos: &[ConferenciaLoteGrupo]) -> ConferenciaResumo {
    let mut r = ConferenciaResumo {
        total_lotes: grupos.len(),
        ..Default::default()
    };
    for g in grupos {
        for item in &g.itens {
            r.total_itens += 1;
            match item.status_conferencia.as_str() {
                "ok" => r.ok += 1,
                "parado" => r.parados += 1,
                "parcial" => r.parciais += 1,
                _ => r.pendentes += 1,
            }
        }
    }
    r
}

fn extrair_detalhes_movimento(details: &str) -> (String, f64) {
    let mut erp_status = String::new();
    let mut unidades = 0.0_f64;
    for part in details.split('|') {
        let part = part.trim();
        if let Some(rest) = part.strip_prefix("Status:") {
            erp_status = rest.trim().to_string();
        } else if let Some(rest) = part.strip_prefix("Unidades:") {
            let limpo = rest.trim().replace('.', "").replace(',', ".");
            if let Ok(v) = limpo.parse::<f64>() {
                if v.is_finite() && v > 0.0 {
                    unidades = v;
                }
            }
        }
    }
    (erp_status, unidades)
}

pub fn chave_lote_canonica(raw: &str) -> String {
    let (limpo, sem_zeros) = normalizar_numero_lote(raw);
    sem_zeros.unwrap_or(limpo)
}

fn formatar_data_curta(raw: &str) -> Option<String> {
    parsear_data_lote(raw).map(|d| d.format("%d/%m").to_string())
}

fn extrair_unidades_obs_plan(obs: &str) -> f64 {
    // Procura padrão `~200 un` ou `~1.500un` nas observações do planejamento semanal
    let bytes = obs.as_bytes();
    for (idx, &b) in bytes.iter().enumerate() {
        if b == b'~' {
            let rest = obs[idx + 1..].trim_start();
            let num_len = rest
                .bytes()
                .take_while(|c| c.is_ascii_digit() || matches!(c, b'.' | b','))
                .count();
            if num_len > 0 {
                let after = rest[num_len..].trim_start().to_lowercase();
                if after.starts_with("un") {
                    let limpo = rest[..num_len].replace('.', "").replace(',', ".");
                    if let Ok(v) = limpo.parse::<f64>() {
                        if v.is_finite() && v > 0.0 {
                            return v;
                        }
                    }
                }
            }
        }
    }
    0.0
}

/// Calcula unidades seguindo a regra canônica `core::regras_produto::unidades_do_lote`:
/// `"Unidades:"` explícito do ERP só vale quando `> 1`; caso contrário usa `kg / peso_unitário`.
/// Quando não há unidades > 1 nem peso cadastrado no produto, marca `peso_desconhecido = true`.
fn resolver_unidades_conferencia(
    unidades_explicitas: f64,
    kg: f64,
    peso_unit: Option<f64>,
) -> (f64, bool) {
    let exp = if unidades_explicitas.is_finite() && unidades_explicitas > 0.0 {
        Some(unidades_explicitas)
    } else {
        None
    };
    crate::core::regras_produto::unidades_do_lote(exp, kg, peso_unit)
}

// ---------------------------------------------------------------------------
// Lookup no ERP / sistema e Integração com Quadros
// ---------------------------------------------------------------------------

async fn tabela_existe(conn: &mut PgConnection, tabela: &str) -> Result<bool, ErroApi> {
    let nome = format!("public.{tabela}");
    let existe: bool = sqlx::query_scalar("SELECT to_regclass($1) IS NOT NULL")
        .bind(nome)
        .fetch_one(&mut *conn)
        .await?;
    Ok(existe)
}

async fn carregar_mapa_peso_produtos(
    conn: &mut PgConnection,
    codigos: &[String],
) -> Result<HashMap<String, Option<f64>>, ErroApi> {
    if codigos.is_empty() || !tabela_existe(conn, "produtos").await? {
        return Ok(HashMap::new());
    }
    let unicos: Vec<String> = codigos
        .iter()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if unicos.is_empty() {
        return Ok(HashMap::new());
    }

    let mut pais: HashMap<String, String> = HashMap::new();
    if tabela_existe(conn, "categories").await? {
        let cat_rows: Vec<(String, Option<String>)> =
            sqlx::query_as("SELECT id, parent_id FROM categories")
                .fetch_all(&mut *conn)
                .await?;
        for (id, pai) in cat_rows {
            if let Some(p) = pai {
                pais.insert(id, p);
            }
        }
    }

    let tem_over = tabela_existe(conn, "overrides_produtos").await?;
    let sql = if tem_over {
        r#"
        SELECT
            TRIM(p.codigo) AS codigo,
            p.tipo,
            p.conteudo_valor::float8 AS conteudo_valor,
            p.conteudo_unidade,
            COALESCE(o.categoria_produto, '') AS cat_prod,
            COALESCE(o.status_produto, '') AS st_prod
        FROM produtos p
        LEFT JOIN overrides_produtos o ON TRIM(o.codigo) = TRIM(p.codigo)
        WHERE TRIM(p.codigo) = ANY($1)
        "#
    } else {
        r#"
        SELECT
            TRIM(p.codigo) AS codigo,
            p.tipo,
            p.conteudo_valor::float8 AS conteudo_valor,
            p.conteudo_unidade,
            ''::text AS cat_prod,
            ''::text AS st_prod
        FROM produtos p
        WHERE TRIM(p.codigo) = ANY($1)
        "#
    };

    let rows = sqlx::query(sql).bind(&unicos).fetch_all(&mut *conn).await?;
    let mut out = HashMap::new();
    for r in rows {
        let codigo: String = r.get("codigo");
        let tipo: Option<String> = r.get("tipo");
        let cv: Option<f64> = r.get("conteudo_valor");
        let cu: Option<String> = r.get("conteudo_unidade");
        let cat: String = r.get("cat_prod");
        let st: String = r.get("st_prod");
        let eh_base = crate::core::regras_produto::e_base(
            tipo.as_deref(),
            &crate::core::regras_produto::categoria_raiz(&cat, &pais),
            &st,
        );
        let peso = crate::core::regras_produto::peso_unitario_kg(eh_base, cv, cu.as_deref());
        out.insert(codigo.to_uppercase(), peso);
    }
    Ok(out)
}

async fn carregar_etiquetas_quadro(
    conn: &mut PgConnection,
    itens: &[(String, String)],
) -> Result<HashMap<(String, String), Vec<ConferenciaEtiquetaQuadro>>, ErroApi> {
    if itens.is_empty() {
        return Ok(HashMap::new());
    }
    let pares_norm: Vec<(String, String)> = itens
        .iter()
        .map(|(l, p)| (chave_lote_canonica(l), p.trim().to_uppercase()))
        .filter(|(l, _)| !l.is_empty())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if pares_norm.is_empty() {
        return Ok(HashMap::new());
    }

    let lote_keys: Vec<String> = pares_norm
        .iter()
        .map(|(l, _)| l.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    let mut prods_por_lote: HashMap<String, Vec<String>> = HashMap::new();
    for (lk, pk) in &pares_norm {
        prods_por_lote.entry(lk.clone()).or_default().push(pk.clone());
    }

    let mut map: HashMap<(String, String), Vec<ConferenciaEtiquetaQuadro>> = HashMap::new();
    let mut tem_envase_agendado: HashSet<(String, String)> = HashSet::new();
    let mut tem_rotulagem_agendada: HashSet<(String, String)> = HashSet::new();

    let push_tag = |m: &mut HashMap<(String, String), Vec<ConferenciaEtiquetaQuadro>>,
                    lk: &str,
                    pk: &str,
                    tag: ConferenciaEtiquetaQuadro| {
        let list = m.entry((lk.to_string(), pk.to_string())).or_default();
        if !list.iter().any(|t| t.etapa == tag.etapa && t.texto == tag.texto) {
            list.push(tag);
        }
    };

    // 1. Programação de Envase
    if tabela_existe(conn, "programacao_envase").await? {
        let rows = sqlx::query(
            r#"
            SELECT
                lote_number,
                COALESCE(product_code, '') AS product_code,
                to_char(data_programada, 'YYYY-MM-DD') AS data_prog,
                COALESCE(linha, '') AS linha,
                COALESCE(status_envase, 'PROGRAMADO') AS status_envase
            FROM programacao_envase
            WHERE COALESCE(UPPER(TRIM(status_envase)), '') != 'CANCELADO'
              AND (
                  TRIM(lote_number) = ANY($1)
                  OR COALESCE(NULLIF(LTRIM(TRIM(lote_number), '0'), ''), '0') = ANY($1)
              )
            ORDER BY data_programada ASC, id ASC
            "#,
        )
        .bind(&lote_keys)
        .fetch_all(&mut *conn)
        .await?;

        for r in rows {
            let ln: String = r.get("lote_number");
            let lk = chave_lote_canonica(&ln);
            let pc_raw: String = r.get("product_code");
            let pc_up = pc_raw.trim().to_uppercase();
            let data_prog: Option<String> = r.get("data_prog");
            let linha: String = r.get("linha");
            let st_raw: String = r.get("status_envase");
            let st_up = st_raw.trim().to_uppercase();

            let data_curta = data_prog
                .as_deref()
                .and_then(formatar_data_curta)
                .unwrap_or_else(|| "s/ data".to_string());
            let linha_limpa = linha.trim();
            let sufixo_local = if linha_limpa.is_empty() {
                String::new()
            } else {
                format!(" ({linha_limpa})")
            };

            let (status, texto) = match st_up.as_str() {
                "CONCLUIDO" => ("concluido", format!("Envasado {data_curta}{sufixo_local}")),
                "EM_ENVASE" => ("em_andamento", format!("Em envase {data_curta}{sufixo_local}")),
                "EM_ESPERA" => ("parado", format!("Envase parado {data_curta}{sufixo_local}")),
                _ => ("planejado", format!("Planejado envasar {data_curta}{sufixo_local}")),
            };

            let alvos: Vec<String> = if pc_up.is_empty() {
                prods_por_lote.get(&lk).cloned().unwrap_or_default()
            } else {
                vec![pc_up]
            };
            for alvo in alvos {
                if prods_por_lote
                    .get(&lk)
                    .is_some_and(|list| list.iter().any(|p| p == &alvo))
                {
                    tem_envase_agendado.insert((lk.clone(), alvo.clone()));
                    push_tag(
                        &mut map,
                        &lk,
                        &alvo,
                        ConferenciaEtiquetaQuadro {
                            etapa: "envase".into(),
                            status: status.into(),
                            texto: texto.clone(),
                            data: data_prog.clone(),
                            local: if linha_limpa.is_empty() {
                                None
                            } else {
                                Some(linha_limpa.to_string())
                            },
                        },
                    );
                }
            }
        }
    }

    // 2. Programação de Rotulagem
    if tabela_existe(conn, "programacao_rotulagem").await? {
        let rows = sqlx::query(
            r#"
            SELECT
                lote_number,
                COALESCE(product_code, '') AS product_code,
                to_char(data_programada, 'YYYY-MM-DD') AS data_prog,
                COALESCE(tipo, '') AS tipo,
                COALESCE(status_rotulagem, 'PROGRAMADO') AS status_rotulagem
            FROM programacao_rotulagem
            WHERE COALESCE(UPPER(TRIM(status_rotulagem)), '') != 'CANCELADO'
              AND (
                  TRIM(lote_number) = ANY($1)
                  OR COALESCE(NULLIF(LTRIM(TRIM(lote_number), '0'), ''), '0') = ANY($1)
              )
            ORDER BY data_programada ASC, id ASC
            "#,
        )
        .bind(&lote_keys)
        .fetch_all(&mut *conn)
        .await?;

        for r in rows {
            let ln: String = r.get("lote_number");
            let lk = chave_lote_canonica(&ln);
            let pc_raw: String = r.get("product_code");
            let pc_up = pc_raw.trim().to_uppercase();
            let data_prog: Option<String> = r.get("data_prog");
            let tipo: String = r.get("tipo");
            let st_raw: String = r.get("status_rotulagem");
            let st_up = st_raw.trim().to_uppercase();

            let data_curta = data_prog
                .as_deref()
                .and_then(formatar_data_curta)
                .unwrap_or_else(|| "s/ data".to_string());
            let tipo_up = tipo.trim().to_uppercase();
            let tipo_lbl: &str = match tipo_up.as_str() {
                "MAQUINA" => "Máquina",
                "MANUAL" => "Manual",
                other if !other.is_empty() => other,
                _ => "",
            };
            let sufixo_local = if tipo_lbl.is_empty() {
                String::new()
            } else {
                format!(" ({tipo_lbl})")
            };

            let (status, texto) = match st_up.as_str() {
                "CONCLUIDO" => ("concluido", format!("Rotulado {data_curta}{sufixo_local}")),
                "EM_ROTULAGEM" => ("em_andamento", format!("Em rotulagem {data_curta}{sufixo_local}")),
                "EM_ESPERA" => ("parado", format!("Rotulagem parada {data_curta}{sufixo_local}")),
                _ => ("planejado", format!("Planejado rotular {data_curta}{sufixo_local}")),
            };

            let alvos: Vec<String> = if pc_up.is_empty() {
                prods_por_lote.get(&lk).cloned().unwrap_or_default()
            } else {
                vec![pc_up]
            };
            for alvo in alvos {
                if prods_por_lote
                    .get(&lk)
                    .is_some_and(|list| list.iter().any(|p| p == &alvo))
                {
                    tem_rotulagem_agendada.insert((lk.clone(), alvo.clone()));
                    push_tag(
                        &mut map,
                        &lk,
                        &alvo,
                        ConferenciaEtiquetaQuadro {
                            etapa: "rotulagem".into(),
                            status: status.into(),
                            texto: texto.clone(),
                            data: data_prog.clone(),
                            local: if tipo_lbl.is_empty() {
                                None
                            } else {
                                Some(tipo_lbl.to_string())
                            },
                        },
                    );
                }
            }
        }
    }

    // 3. Planejamento Semanal (casando LOTE + PRODUTO para evitar vínculo errado de lote_erp)
    if tabela_existe(conn, "producao_planejamento_semanal").await? {
        let rows = sqlx::query(
            r#"
            SELECT
                COALESCE(NULLIF(TRIM(lote_erp), ''), id) AS lote,
                UPPER(TRIM(COALESCE(codigo_produto, ''))) AS product_code,
                to_char(data_planejada, 'YYYY-MM-DD') AS data_plan,
                COALESCE(reator_id, '') AS reator_id,
                COALESCE(LOWER(TRIM(ordem_status)), '') AS ordem_status
            FROM producao_planejamento_semanal
            WHERE COALESCE(LOWER(TRIM(ordem_status)), '') NOT IN ('cancelado', 'concluido', 'finalizado')
              AND (
                  TRIM(COALESCE(lote_erp, '')) = ANY($1)
                  OR id = ANY($1)
                  OR COALESCE(NULLIF(LTRIM(TRIM(COALESCE(lote_erp, '')), '0'), ''), '0') = ANY($1)
              )
            ORDER BY data_planejada ASC
            "#,
        )
        .bind(&lote_keys)
        .fetch_all(&mut *conn)
        .await?;

        for r in rows {
            let ln: String = r.get("lote");
            let lk = chave_lote_canonica(&ln);
            let pc_up: String = r.get("product_code");
            let data_plan: Option<String> = r.get("data_plan");
            let reator_id: String = r.get("reator_id");
            if !prods_por_lote
                .get(&lk)
                .is_some_and(|list| list.iter().any(|p| p == &pc_up))
            {
                continue;
            }
            let data_curta = data_plan
                .as_deref()
                .and_then(formatar_data_curta)
                .unwrap_or_else(|| "s/ data".to_string());
            let reator_limpo = reator_id.trim();
            let sufixo = if reator_limpo.is_empty() {
                String::new()
            } else {
                format!(" ({reator_limpo})")
            };
            push_tag(
                &mut map,
                &lk,
                &pc_up,
                ConferenciaEtiquetaQuadro {
                    etapa: "planejamento".into(),
                    status: "planejado".into(),
                    texto: format!("Planejado produzir {data_curta}{sufixo}"),
                    data: data_plan,
                    local: if reator_limpo.is_empty() {
                        None
                    } else {
                        Some(reator_limpo.to_string())
                    },
                },
            );
        }
    }

    // 4. Laudo AP + Status/Etapas/Espera do lote no Nexus (`lote_custom_status`)
    let mut laudos_ap: HashSet<(String, String)> = HashSet::new();
    if tabela_existe(conn, "erp_lotes_laudos").await? {
        let rows = sqlx::query(
            r#"
            SELECT TRIM(lote) AS lote, UPPER(TRIM(COALESCE(product_code, ''))) AS product_code
            FROM erp_lotes_laudos
            WHERE UPPER(TRIM(COALESCE(resultado, ''))) = 'AP'
              AND (
                  TRIM(lote) = ANY($1)
                  OR COALESCE(NULLIF(LTRIM(TRIM(lote), '0'), ''), '0') = ANY($1)
              )
            "#,
        )
        .bind(&lote_keys)
        .fetch_all(&mut *conn)
        .await?;
        for r in rows {
            let ln: String = r.get("lote");
            let pc: String = r.get("product_code");
            laudos_ap.insert((chave_lote_canonica(&ln), pc));
        }
    }

    let mut custom_por_lote: HashMap<String, (String, Option<String>, Option<String>, Option<String>, Option<String>, Option<Value>)> = HashMap::new();
    if tabela_existe(conn, "lote_custom_status").await? {
        let rows = sqlx::query(
            r#"
            SELECT
                lote_number,
                COALESCE(custom_status, '') AS custom_status,
                motivo_espera,
                to_char(data_pesagem AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data_pesagem,
                to_char(data_producao AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data_producao,
                to_char(data_liberado_envase AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data_liberado_envase,
                etapas_status
            FROM lote_custom_status
            WHERE TRIM(lote_number) = ANY($1)
               OR COALESCE(NULLIF(LTRIM(TRIM(lote_number), '0'), ''), '0') = ANY($1)
            "#,
        )
        .bind(&lote_keys)
        .fetch_all(&mut *conn)
        .await?;

        for r in rows {
            let ln: String = r.get("lote_number");
            let cs: String = r.get("custom_status");
            let motivo_esp: Option<String> = r.get("motivo_espera");
            let dp: Option<String> = r.get("data_pesagem");
            let dprod: Option<String> = r.get("data_producao");
            let dlib: Option<String> = r.get("data_liberado_envase");
            let etapas: Option<Value> = r.get("etapas_status");
            custom_por_lote.insert(chave_lote_canonica(&ln), (cs, motivo_esp, dp, dprod, dlib, etapas));
        }
    }

    for (lk, pk) in pares_norm {
        let custom = custom_por_lote.get(&lk);
        let mut liberado_envase = laudos_ap.contains(&(lk.clone(), pk.clone()));

        if let Some((cs, motivo_esp, dp, dprod, dlib, etapas)) = custom {
            if dlib.is_some() || cs.trim().eq_ignore_ascii_case("Liberado para Envase") {
                liberado_envase = true;
            }
            if cs.trim().eq_ignore_ascii_case("Em Espera")
                || motivo_esp.as_deref().is_some_and(|m| !m.trim().is_empty())
            {
                let texto = match motivo_esp.as_deref().map(str::trim).filter(|m| !m.is_empty()) {
                    Some(m) => format!("Em espera: {m}"),
                    None => "Em espera no quadro".to_string(),
                };
                push_tag(
                    &mut map,
                    &lk,
                    &pk,
                    ConferenciaEtiquetaQuadro {
                        etapa: "espera".into(),
                        status: "parado".into(),
                        texto,
                        data: None,
                        local: None,
                    },
                );
            }

            if let Some(et_obj) = etapas.as_ref().and_then(|v| v.as_object()) {
                for (etapa_k, etapa_nome, data_opt) in [
                    ("pesagem", "Pesagem", dp.as_deref()),
                    ("producao", "Produção", dprod.as_deref()),
                    ("envase", "Envase", None),
                    ("rotulagem", "Rotulagem", None),
                ] {
                    if let Some(st_val) = et_obj.get(etapa_k).and_then(|v| v.as_object()) {
                        let st_str = st_val
                            .get("status")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim()
                            .to_lowercase();
                        let mot_et = st_val
                            .get("motivoEspera")
                            .and_then(|v| v.as_str())
                            .map(str::trim)
                            .filter(|s| !s.is_empty());
                        let dt_et = st_val
                            .get("dataAgendada")
                            .and_then(|v| v.as_str())
                            .or(data_opt);
                        let dt_curta = dt_et.and_then(formatar_data_curta);

                        if st_str == "espera" {
                            let txt = match mot_et {
                                Some(m) => format!("{etapa_nome} parada: {m}"),
                                None => format!("{etapa_nome} em espera"),
                            };
                            push_tag(
                                &mut map,
                                &lk,
                                &pk,
                                ConferenciaEtiquetaQuadro {
                                    etapa: etapa_k.into(),
                                    status: "parado".into(),
                                    texto: txt,
                                    data: dt_et.map(str::to_string),
                                    local: None,
                                },
                            );
                        } else if st_str == "ativo" && matches!(etapa_k, "pesagem" | "producao") {
                            let txt = match dt_curta {
                                Some(d) => format!("{etapa_nome} {d}"),
                                None => format!("Em {etapa_nome}").to_lowercase(),
                            };
                            push_tag(
                                &mut map,
                                &lk,
                                &pk,
                                ConferenciaEtiquetaQuadro {
                                    etapa: etapa_k.into(),
                                    status: "em_andamento".into(),
                                    texto: txt,
                                    data: dt_et.map(str::to_string),
                                    local: None,
                                },
                            );
                        }
                    }
                }
            }
        }

        if liberado_envase
            && !tem_envase_agendado.contains(&(lk.clone(), pk.clone()))
            && !tem_rotulagem_agendada.contains(&(lk.clone(), pk.clone()))
        {
            push_tag(
                &mut map,
                &lk,
                &pk,
                ConferenciaEtiquetaQuadro {
                    etapa: "laudo".into(),
                    status: "liberado".into(),
                    texto: "Liberado p/ envase".into(),
                    data: custom.and_then(|c| c.4.clone()),
                    local: None,
                },
            );
        }
    }

    Ok(map)
}

#[derive(Debug, Clone)]
struct ProdutoBruto {
    product_code: String,
    product_description: String,
    unidades_explicitas: f64,
    quantity_kg: f64,
    data_lote: Option<NaiveDate>,
    erp_status: String,
}

fn mesclar_unidades_brutas(atual: f64, nova: f64) -> f64 {
    if nova > 1.0 && atual <= 1.0 {
        nova
    } else if atual <= 0.0 && nova > 0.0 {
        nova
    } else {
        atual
    }
}

async fn consultar_lote_para_conferencia_conn(
    conn: &mut PgConnection,
    raw_lote: &str,
) -> Result<LoteLookupConferencia, ErroApi> {
    let (limpo, sem_zeros) = normalizar_numero_lote(raw_lote);
    if limpo.is_empty() {
        return Err(ErroApi::invalido("Informe o número do lote."));
    }

    let tem_laudos = tabela_existe(conn, "erp_lotes_laudos").await?;
    let tem_movs = tabela_existe(conn, "stock_movements").await?;
    let tem_plan = tabela_existe(conn, "producao_planejamento_semanal").await?;
    let tem_custom = tabela_existe(conn, "lote_custom_status").await?;
    let tem_prod = tabela_existe(conn, "produtos").await?;

    let mut por_produto: HashMap<String, ProdutoBruto> = HashMap::new();
    let mut ordem_produtos: Vec<String> = Vec::new();
    let mut lote_canonico_geral: Option<String> = None;
    let mut erp_status_encerrado_encontrado: Option<String> = None;
    let mut erp_status_aberto_encontrado = false;
    let mut encontrou_no_erp = false;

    let mut registrar_linha = |lote_achado: String,
                               code: String,
                               desc: String,
                               un_raw: f64,
                               kg: f64,
                               data: Option<NaiveDate>,
                               status: String| {
        if lote_canonico_geral.is_none() && !lote_achado.trim().is_empty() {
            lote_canonico_geral = Some(lote_achado.trim().to_string());
        }
        let code_norm = code.trim().to_string();
        if let Some(ex) = por_produto.get_mut(&code_norm) {
            if ex.product_description.is_empty() && !desc.trim().is_empty() {
                ex.product_description = desc.trim().to_string();
            }
            ex.unidades_explicitas = mesclar_unidades_brutas(ex.unidades_explicitas, un_raw);
            if ex.quantity_kg <= 0.0 && kg > 0.0 {
                ex.quantity_kg = kg;
            }
            if ex.data_lote.is_none() && data.is_some() {
                ex.data_lote = data;
            }
            if ex.erp_status.is_empty() && !status.trim().is_empty() {
                ex.erp_status = status.trim().to_string();
            }
        } else {
            ordem_produtos.push(code_norm.clone());
            por_produto.insert(
                code_norm.clone(),
                ProdutoBruto {
                    product_code: code_norm,
                    product_description: desc.trim().to_string(),
                    unidades_explicitas: un_raw.max(0.0),
                    quantity_kg: kg,
                    data_lote: data,
                    erp_status: status.trim().to_string(),
                },
            );
        }
    };

    let prod_join_ell = if tem_prod {
        "LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(ell.product_code)"
    } else {
        ""
    };
    let prod_desc_ell = if tem_prod {
        "COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(ell.product_code), '')"
    } else {
        "TRIM(COALESCE(ell.product_code, ''))"
    };

    // 1. erp_lotes_laudos (fonte primária do lote e data_lote do ERP)
    if tem_laudos {
        let sql = format!(
            r#"
            SELECT
                TRIM(ell.lote) AS lote,
                TRIM(COALESCE(ell.product_code, '')) AS product_code,
                {prod_desc_ell} AS product_description,
                COALESCE(ell.unidades, 0)::float8 AS unidades,
                COALESCE(ell.quantidade_kg, 0)::float8 AS quantity_kg,
                COALESCE(ell.data_lote, '') AS data_lote,
                COALESCE(ell.resultado, '') AS resultado
            FROM erp_lotes_laudos ell
            {prod_join_ell}
            WHERE TRIM(ell.lote) = $1
               OR (
                   $2::text IS NOT NULL
                   AND TRIM(ell.lote) ~ '^[0-9]+$'
                   AND COALESCE(NULLIF(LTRIM(TRIM(ell.lote), '0'), ''), '0') = $2
               )
            ORDER BY ell.product_code ASC
            "#
        );
        let rows = sqlx::query(&sql)
            .bind(&limpo)
            .bind(&sem_zeros)
            .fetch_all(&mut *conn)
            .await?;

        for r in rows {
            let lote: String = r.get("lote");
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let un_raw: f64 = r.get("unidades");
            let kg: f64 = r.get("quantity_kg");
            let data_raw: String = r.get("data_lote");
            let resultado: String = r.get("resultado");
            let data = parsear_data_lote(&data_raw);
            let res_up = resultado.trim().to_uppercase();
            if res_up == "RP" {
                erp_status_encerrado_encontrado = Some("RP".to_string());
            }
            let status = if !res_up.is_empty() {
                format!("Laudo {res_up}")
            } else {
                String::new()
            };
            encontrou_no_erp = true;
            registrar_linha(lote, code, desc, un_raw, kg, data, status);
        }
    }

    // 2. stock_movements (entradas de produto acabado)
    if tem_movs {
        let prod_join_sm = if tem_prod {
            "LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(sm.item_code)"
        } else {
            ""
        };
        let prod_desc_sm = if tem_prod {
            "COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(sm.item_code), '')"
        } else {
            "TRIM(COALESCE(sm.item_code, ''))"
        };
        let sql = format!(
            r#"
            SELECT
                TRIM(sm.document_number) AS lote,
                TRIM(COALESCE(sm.item_code, '')) AS product_code,
                {prod_desc_sm} AS product_description,
                COALESCE(sm.quantity, 0)::float8 AS quantity_kg,
                COALESCE(sm.date, '') AS mov_date,
                COALESCE(sm.details, '') AS details
            FROM stock_movements sm
            {prod_join_sm}
            WHERE sm.item_type = 'produto'
              AND sm.movement_type = 'entrada'
              AND (
                  TRIM(sm.document_number) = $1
                  OR (
                      $2::text IS NOT NULL
                      AND TRIM(sm.document_number) ~ '^[0-9]+$'
                      AND COALESCE(NULLIF(LTRIM(TRIM(sm.document_number), '0'), ''), '0') = $2
                  )
              )
            ORDER BY sm.item_code ASC
            "#
        );
        let rows = sqlx::query(&sql)
            .bind(&limpo)
            .bind(&sem_zeros)
            .fetch_all(&mut *conn)
            .await?;

        for r in rows {
            let lote: String = r.get("lote");
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let kg: f64 = r.get("quantity_kg");
            let mov_date: String = r.get("mov_date");
            let details: String = r.get("details");
            let (erp_status, un_det) = extrair_detalhes_movimento(&details);
            if !erp_status.is_empty() {
                if eh_status_erp_encerrado(&erp_status) {
                    if erp_status_encerrado_encontrado.is_none() {
                        erp_status_encerrado_encontrado = Some(erp_status.to_uppercase());
                    }
                } else {
                    erp_status_aberto_encontrado = true;
                }
            }
            let data = parsear_data_lote(&mov_date);
            encontrou_no_erp = true;
            registrar_linha(lote, code, desc, un_det, kg, data, erp_status);
        }
    }

    // 3. producao_planejamento_semanal: fallback SOMENTE quando o lote ainda não existe no ERP
    // (evita juntar produto de um planejamento vinculado com número de lote errado a um lote real do ERP, como 15843)
    if tem_plan && !encontrou_no_erp {
        let prod_join_pp = if tem_prod {
            "LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(pp.codigo_produto)"
        } else {
            ""
        };
        let prod_desc_pp = if tem_prod {
            "COALESCE(NULLIF(TRIM(p.descricao), ''), NULLIF(TRIM(pp.descricao), ''), TRIM(pp.codigo_produto), '')"
        } else {
            "COALESCE(NULLIF(TRIM(pp.descricao), ''), TRIM(pp.codigo_produto), '')"
        };
        let sql = format!(
            r#"
            SELECT
                COALESCE(NULLIF(TRIM(pp.lote_erp), ''), pp.id) AS lote,
                TRIM(COALESCE(pp.codigo_produto, '')) AS product_code,
                {prod_desc_pp} AS product_description,
                COALESCE(pp.quantidade_planejada, 0)::float8 AS quantity_kg,
                COALESCE(to_char(pp.data_planejada, 'YYYY-MM-DD'), to_char(pp.created_at, 'YYYY-MM-DD')) AS data_plan,
                COALESCE(pp.observacoes, '') AS observacoes
            FROM producao_planejamento_semanal pp
            {prod_join_pp}
            WHERE COALESCE(LOWER(TRIM(pp.ordem_status)), '') NOT IN ('cancelado', 'concluido', 'finalizado')
              AND (
                  TRIM(COALESCE(pp.lote_erp, '')) = $1
                  OR pp.id = $1
                  OR (
                      $2::text IS NOT NULL
                      AND TRIM(COALESCE(pp.lote_erp, '')) ~ '^[0-9]+$'
                      AND COALESCE(NULLIF(LTRIM(TRIM(pp.lote_erp), '0'), ''), '0') = $2
                  )
              )
            ORDER BY pp.codigo_produto ASC
            "#
        );
        let rows = sqlx::query(&sql)
            .bind(&limpo)
            .bind(&sem_zeros)
            .fetch_all(&mut *conn)
            .await?;

        for r in rows {
            let lote: String = r.get("lote");
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let kg: f64 = r.get("quantity_kg");
            let data_raw: Option<String> = r.get("data_plan");
            let obs: String = r.get("observacoes");
            let un_obs = extrair_unidades_obs_plan(&obs);
            let data = data_raw.as_deref().and_then(parsear_data_lote);
            erp_status_aberto_encontrado = true;
            registrar_linha(lote, code, desc, un_obs, kg, data, "Planejado".to_string());
        }
    }

    if por_produto.is_empty() {
        return Err(ErroApi::nao_encontrado(format!(
            "Lote \"{}\" não encontrado no ERP nem no planejamento.",
            limpo
        )));
    }

    let lote_canonico = lote_canonico_geral.unwrap_or(limpo);
    let (_, canon_sem_zeros) = normalizar_numero_lote(&lote_canonico);

    // Regra única de lote encerrado: não permite coletar lotes já finalizados
    let mut eh_parcial_nexus = false;
    if tem_custom {
        let custom_rows = sqlx::query(
            r#"
            SELECT custom_status, quantidade_envasada_parcial::float8 AS qtd_parcial
            FROM lote_custom_status
            WHERE lote_number = $1
               OR (
                   $2::text IS NOT NULL
                   AND lote_number ~ '^[0-9]+$'
                   AND COALESCE(NULLIF(LTRIM(lote_number, '0'), ''), '0') = $2
               )
            LIMIT 1
            "#,
        )
        .bind(&lote_canonico)
        .bind(&canon_sem_zeros)
        .fetch_optional(&mut *conn)
        .await?;

        if let Some(cr) = custom_rows {
            let cs: String = cr.get("custom_status");
            let qp: Option<f64> = cr.get("qtd_parcial");
            if eh_custom_status_finalizado(&cs) {
                return Err(ErroApi::regra(format!(
                    "O lote {} já está finalizado ({}) e não entra na conferência.",
                    lote_canonico, cs
                )));
            }
            eh_parcial_nexus = eh_ordem_parcial(Some(&cs), qp);
        }
    }

    if !eh_parcial_nexus && !erp_status_aberto_encontrado {
        if let Some(st_enc) = erp_status_encerrado_encontrado {
            return Err(ErroApi::regra(format!(
                "O lote {} já está finalizado no ERP ({}) e não entra na conferência.",
                lote_canonico, st_enc
            )));
        }
    }

    let ja_ativos: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT product_code
        FROM acompanhamento_conferencia_lotes
        WHERE removido_em IS NULL
          AND (
              lote_number = $1
              OR (
                  $2::text IS NOT NULL
                  AND lote_number ~ '^[0-9]+$'
                  AND COALESCE(NULLIF(LTRIM(lote_number, '0'), ''), '0') = $2
              )
          )
        "#,
    )
    .bind(&lote_canonico)
    .bind(&canon_sem_zeros)
    .fetch_all(&mut *conn)
    .await?;

    let ativos_set: HashSet<String> = ja_ativos.into_iter().map(|c| c.trim().to_string()).collect();

    let codigos_lookup: Vec<String> = ordem_produtos.clone();
    let pesos_map = carregar_mapa_peso_produtos(conn, &codigos_lookup).await?;
    let pares_tags: Vec<(String, String)> = ordem_produtos
        .iter()
        .map(|c| (lote_canonico.clone(), c.clone()))
        .collect();
    let mut tags_map = carregar_etiquetas_quadro(conn, &pares_tags).await?;
    let lote_key = chave_lote_canonica(&lote_canonico);

    let mut produtos: Vec<LoteLookupProduto> = Vec::with_capacity(ordem_produtos.len());
    let mut min_date: Option<NaiveDate> = None;
    let mut erp_status_lote = String::new();

    for code in ordem_produtos {
        if let Some(p) = por_produto.remove(&code) {
            if let Some(d) = p.data_lote {
                min_date = Some(match min_date {
                    Some(prev) => prev.min(d),
                    None => d,
                });
            }
            if erp_status_lote.is_empty() && !p.erp_status.is_empty() {
                erp_status_lote = p.erp_status.clone();
            }
            let peso_unit = pesos_map.get(&p.product_code.to_uppercase()).copied().flatten();
            let (quantity_un, peso_desconhecido) =
                resolver_unidades_conferencia(p.unidades_explicitas, p.quantity_kg, peso_unit);
            let ja_no_quadro = ativos_set.contains(&p.product_code);
            let etiquetas_quadro = tags_map
                .remove(&(lote_key.clone(), p.product_code.to_uppercase()))
                .unwrap_or_default();
            produtos.push(LoteLookupProduto {
                product_code: p.product_code,
                product_description: p.product_description,
                quantity_un,
                quantity_kg: p.quantity_kg,
                peso_desconhecido,
                data_lote: p.data_lote.map(|d| d.format("%Y-%m-%d").to_string()),
                erp_status: p.erp_status,
                ja_no_quadro,
                etiquetas_quadro,
            });
        }
    }

    let hoje = Local::now().date_naive();
    let ja_no_quadro = !produtos.is_empty() && produtos.iter().all(|p| p.ja_no_quadro);

    Ok(LoteLookupConferencia {
        lote_number: lote_canonico,
        data_lote: min_date.map(|d| d.format("%Y-%m-%d").to_string()),
        dias_atraso: calcular_dias_atraso(min_date, hoje),
        erp_status: erp_status_lote,
        ja_no_quadro,
        produtos,
    })
}

pub async fn consultar_lote_para_conferencia(
    pool: &PgPool,
    raw_lote: &str,
) -> Result<LoteLookupConferencia, ErroApi> {
    let mut conn = pool.acquire().await?;
    consultar_lote_para_conferencia_conn(&mut conn, raw_lote).await
}

/// Busca lotes **em aberto** por número do lote, código ou nome do produto, agrupados por lote
/// (mantendo todos os produtos de lotes multi-produto juntos) e ordenados pelos mais atrasados.
pub async fn buscar_lotes_abertos_conferencia(
    pool: &PgPool,
    raw_query: Option<&str>,
    limit: i64,
) -> Result<Vec<LoteLookupConferencia>, ErroApi> {
    let mut conn = pool.acquire().await?;
    let limit = limit.clamp(1, 60) as usize;
    let q_trimmed = raw_query.map(str::trim).filter(|s| !s.is_empty());
    let (q_lote_limpo, q_lote_sem_zeros) = q_trimmed
        .map(normalizar_numero_lote)
        .unwrap_or_else(|| (String::new(), None));
    let q_lower = q_trimmed.map(str::to_lowercase);

    let tem_laudos = tabela_existe(&mut conn, "erp_lotes_laudos").await?;
    let tem_movs = tabela_existe(&mut conn, "stock_movements").await?;
    let tem_plan = tabela_existe(&mut conn, "producao_planejamento_semanal").await?;
    let tem_custom = tabela_existe(&mut conn, "lote_custom_status").await?;
    let tem_prod = tabela_existe(&mut conn, "produtos").await?;

    struct LoteAcum {
        display_lote: String,
        ordem_produtos: Vec<String>,
        por_produto: HashMap<String, ProdutoBruto>,
    }

    // Chave de agrupamento canônica (lote sem zeros à esquerda) evita dividir/misturar variantes como 015843 vs 15843.
    let mut lotes_map: BTreeMap<String, LoteAcum> = BTreeMap::new();
    let mut encerrados_explicitos: HashSet<String> = HashSet::new();
    let mut lotes_em_stock_movements: HashSet<String> = HashSet::new();
    let mut lotes_no_erp: HashSet<String> = HashSet::new();

    if tem_movs {
        let all_mov_lotes: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT TRIM(document_number) FROM stock_movements WHERE item_type = 'produto' AND movement_type = 'entrada' AND TRIM(COALESCE(document_number, '')) != ''",
        )
        .fetch_all(&mut *conn)
        .await?;
        for l in all_mov_lotes {
            let k = chave_lote_canonica(&l);
            lotes_em_stock_movements.insert(k.clone());
            lotes_no_erp.insert(k);
        }
    }

    if tem_laudos {
        let all_laudo_lotes: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT TRIM(lote) FROM erp_lotes_laudos WHERE TRIM(COALESCE(lote, '')) != ''",
        )
        .fetch_all(&mut *conn)
        .await?;
        for l in all_laudo_lotes {
            lotes_no_erp.insert(chave_lote_canonica(&l));
        }
    }

    if tem_custom {
        let fin_rows = sqlx::query("SELECT lote_number, custom_status FROM lote_custom_status")
            .fetch_all(&mut *conn)
            .await?;
        for r in fin_rows {
            let ln: String = r.get("lote_number");
            let cs: String = r.get("custom_status");
            if eh_custom_status_finalizado(&cs) {
                encerrados_explicitos.insert(chave_lote_canonica(&ln));
            }
        }
    }

    let mut adicionar_ao_lote = |lote_raw: String,
                                 code: String,
                                 desc: String,
                                 un_raw: f64,
                                 kg: f64,
                                 data: Option<NaiveDate>,
                                 status: String| {
        let lote_disp = lote_raw.trim().to_string();
        let lote_key = chave_lote_canonica(&lote_disp);
        if lote_key.is_empty() || encerrados_explicitos.contains(&lote_key) {
            return;
        }
        let code_norm = code.trim().to_string();
        let entry = lotes_map.entry(lote_key).or_insert_with(|| LoteAcum {
            display_lote: lote_disp,
            ordem_produtos: Vec::new(),
            por_produto: HashMap::new(),
        });
        if let Some(ex) = entry.por_produto.get_mut(&code_norm) {
            if ex.product_description.is_empty() && !desc.trim().is_empty() {
                ex.product_description = desc.trim().to_string();
            }
            ex.unidades_explicitas = mesclar_unidades_brutas(ex.unidades_explicitas, un_raw);
            if ex.quantity_kg <= 0.0 && kg > 0.0 {
                ex.quantity_kg = kg;
            }
            if ex.data_lote.is_none() && data.is_some() {
                ex.data_lote = data;
            }
            if ex.erp_status.is_empty() && !status.trim().is_empty() {
                ex.erp_status = status.trim().to_string();
            }
        } else {
            entry.ordem_produtos.push(code_norm.clone());
            entry.por_produto.insert(
                code_norm.clone(),
                ProdutoBruto {
                    product_code: code_norm,
                    product_description: desc.trim().to_string(),
                    unidades_explicitas: un_raw.max(0.0),
                    quantity_kg: kg,
                    data_lote: data,
                    erp_status: status.trim().to_string(),
                },
            );
        }
    };

    // 1. stock_movements em aberto (ou marcados como Ordem Parcial no Nexus)
    if tem_movs {
        let custom_join = if tem_custom {
            "LEFT JOIN lote_custom_status lcs ON lcs.lote_number = TRIM(sm.document_number)"
        } else {
            ""
        };
        let custom_filter = if tem_custom {
            r#"
              AND COALESCE(LOWER(TRIM(lcs.custom_status)), '') NOT IN ('finalizada', 'ordem finalizada')
              AND (
                  COALESCE(UPPER(TRIM(substring(sm.details from 'Status:\s*([A-Za-z0-9]+)'))), '') NOT IN ('EA', 'CA', 'FP', 'FI', 'RP')
                  OR LOWER(TRIM(COALESCE(lcs.custom_status, ''))) = 'ordem parcial'
                  OR COALESCE(lcs.quantidade_envasada_parcial, 0) > 0
              )
            "#
        } else {
            " AND COALESCE(UPPER(TRIM(substring(sm.details from 'Status:\\s*([A-Za-z0-9]+)'))), '') NOT IN ('EA', 'CA', 'FP', 'FI', 'RP') "
        };
        let laudo_cols = if tem_laudos {
            "ell.unidades::float8 AS laudo_un, ell.data_lote AS laudo_data,"
        } else {
            "NULL::float8 AS laudo_un, NULL::text AS laudo_data,"
        };
        let laudo_join = if tem_laudos {
            "LEFT JOIN erp_lotes_laudos ell ON TRIM(ell.lote) = TRIM(sm.document_number) AND TRIM(ell.product_code) = TRIM(sm.item_code)"
        } else {
            ""
        };
        let prod_join = if tem_prod {
            "LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(sm.item_code)"
        } else {
            ""
        };
        let prod_desc = if tem_prod {
            "COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(sm.item_code), '')"
        } else {
            "TRIM(COALESCE(sm.item_code, ''))"
        };

        let sql = format!(
            r#"
            SELECT
                TRIM(sm.document_number) AS lote,
                TRIM(COALESCE(sm.item_code, '')) AS product_code,
                {prod_desc} AS product_description,
                COALESCE(sm.quantity, 0)::float8 AS quantity_kg,
                COALESCE(sm.date, '') AS mov_date,
                COALESCE(sm.details, '') AS details,
                {laudo_cols}
                ''::text AS _pad
            FROM stock_movements sm
            {prod_join}
            {laudo_join}
            {custom_join}
            WHERE sm.item_type = 'produto'
              AND sm.movement_type = 'entrada'
              AND TRIM(COALESCE(sm.document_number, '')) != ''
              {custom_filter}
            ORDER BY sm.date ASC NULLS LAST, sm.document_number ASC
            "#
        );

        let rows = sqlx::query(&sql).fetch_all(&mut *conn).await?;
        for r in rows {
            let lote: String = r.get("lote");
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let kg: f64 = r.get("quantity_kg");
            let mov_date: String = r.get("mov_date");
            let details: String = r.get("details");
            let laudo_un: Option<f64> = r.get("laudo_un");
            let laudo_data: Option<String> = r.get("laudo_data");
            let (erp_status, un_det) = extrair_detalhes_movimento(&details);
            let un_exp = mesclar_unidades_brutas(un_det, laudo_un.unwrap_or(0.0));
            let data = laudo_data
                .as_deref()
                .and_then(parsear_data_lote)
                .or_else(|| parsear_data_lote(&mov_date));
            adicionar_ao_lote(lote, code, desc, un_exp, kg, data, erp_status);
        }
    }

    // 2. erp_lotes_laudos sem entrada correspondente em stock_movements
    if tem_laudos {
        let prod_join = if tem_prod {
            "LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(ell.product_code)"
        } else {
            ""
        };
        let prod_desc = if tem_prod {
            "COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(ell.product_code), '')"
        } else {
            "TRIM(COALESCE(ell.product_code, ''))"
        };
        let sql = format!(
            r#"
            SELECT
                TRIM(ell.lote) AS lote,
                TRIM(COALESCE(ell.product_code, '')) AS product_code,
                {prod_desc} AS product_description,
                COALESCE(ell.unidades, 0)::float8 AS unidades,
                COALESCE(ell.quantidade_kg, 0)::float8 AS quantity_kg,
                COALESCE(ell.data_lote, '') AS data_lote,
                COALESCE(ell.resultado, '') AS resultado
            FROM erp_lotes_laudos ell
            {prod_join}
            WHERE TRIM(COALESCE(ell.lote, '')) != ''
              AND COALESCE(UPPER(TRIM(ell.resultado)), '') != 'RP'
            ORDER BY ell.data_lote ASC NULLS LAST, ell.lote ASC
            "#
        );
        let rows = sqlx::query(&sql).fetch_all(&mut *conn).await?;
        for r in rows {
            let lote: String = r.get("lote");
            if lotes_em_stock_movements.contains(&chave_lote_canonica(&lote)) {
                continue;
            }
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let un_raw: f64 = r.get("unidades");
            let kg: f64 = r.get("quantity_kg");
            let data_raw: String = r.get("data_lote");
            let resultado: String = r.get("resultado");
            let data = parsear_data_lote(&data_raw);
            let status = if !resultado.trim().is_empty() {
                format!("Laudo {}", resultado.trim().to_uppercase())
            } else {
                String::new()
            };
            adicionar_ao_lote(lote, code, desc, un_raw, kg, data, status);
        }
    }

    // 3. producao_planejamento_semanal em aberto SOMENTE para lotes ainda não existentes no ERP
    if tem_plan {
        let prod_join = if tem_prod {
            "LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(pp.codigo_produto)"
        } else {
            ""
        };
        let prod_desc = if tem_prod {
            "COALESCE(NULLIF(TRIM(p.descricao), ''), NULLIF(TRIM(pp.descricao), ''), TRIM(pp.codigo_produto), '')"
        } else {
            "COALESCE(NULLIF(TRIM(pp.descricao), ''), TRIM(pp.codigo_produto), '')"
        };
        let sql = format!(
            r#"
            SELECT
                COALESCE(NULLIF(TRIM(pp.lote_erp), ''), pp.id) AS lote,
                TRIM(COALESCE(pp.codigo_produto, '')) AS product_code,
                {prod_desc} AS product_description,
                COALESCE(pp.quantidade_planejada, 0)::float8 AS quantity_kg,
                COALESCE(to_char(pp.data_planejada, 'YYYY-MM-DD'), to_char(pp.created_at, 'YYYY-MM-DD')) AS data_plan,
                COALESCE(pp.observacoes, '') AS observacoes
            FROM producao_planejamento_semanal pp
            {prod_join}
            WHERE COALESCE(LOWER(TRIM(pp.ordem_status)), '') NOT IN ('cancelado', 'concluido', 'finalizado')
            "#
        );
        let rows = sqlx::query(&sql).fetch_all(&mut *conn).await?;
        for r in rows {
            let lote: String = r.get("lote");
            if lotes_no_erp.contains(&chave_lote_canonica(&lote)) {
                continue;
            }
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let kg: f64 = r.get("quantity_kg");
            let data_raw: Option<String> = r.get("data_plan");
            let obs: String = r.get("observacoes");
            let un_obs = extrair_unidades_obs_plan(&obs);
            let data = data_raw.as_deref().and_then(parsear_data_lote);
            adicionar_ao_lote(lote, code, desc, un_obs, kg, data, "Planejado".to_string());
        }
    }

    // Lotes/itens já coletados na conferência
    let ativos_rows = sqlx::query(
        "SELECT lote_number, product_code FROM acompanhamento_conferencia_lotes WHERE removido_em IS NULL",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut ativos_set: HashSet<(String, String)> = HashSet::new();
    for r in ativos_rows {
        let ln: String = r.get("lote_number");
        let pc: String = r.get("product_code");
        ativos_set.insert((chave_lote_canonica(&ln), pc.trim().to_uppercase()));
    }

    let hoje = Local::now().date_naive();
    let mut candidatos: Vec<(bool, Option<NaiveDate>, LoteAcum)> = Vec::new();

    for (_, acum) in lotes_map {
        let lote_number = &acum.display_lote;
        let (_, lote_sem_zeros) = normalizar_numero_lote(lote_number);

        let bate_busca = match q_lower {
            None => true,
            Some(ref ql) => {
                let lote_l = lote_number.to_lowercase();
                let q_lote_l = q_lote_limpo.to_lowercase();
                lote_l.contains(ql)
                    || (!q_lote_l.is_empty() && lote_l.contains(&q_lote_l))
                    || (q_lote_sem_zeros.is_some() && q_lote_sem_zeros == lote_sem_zeros)
                    || acum.por_produto.values().any(|p| {
                        p.product_code.to_lowercase().contains(ql)
                            || p.product_description.to_lowercase().contains(ql)
                    })
            }
        };
        if !bate_busca {
            continue;
        }

        let exact_match = !q_lote_limpo.is_empty()
            && (lote_number.eq_ignore_ascii_case(&q_lote_limpo)
                || (q_lote_sem_zeros.is_some() && q_lote_sem_zeros == lote_sem_zeros));

        let min_date = acum.por_produto.values().filter_map(|p| p.data_lote).min();
        candidatos.push((exact_match, min_date, acum));
    }

    candidatos.sort_by(|(ex_a, da, aa), (ex_b, db, ab)| {
        ex_b.cmp(ex_a)
            .then_with(|| match (da, db) {
                (Some(a), Some(b)) => a.cmp(b),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => Ordering::Equal,
            })
            .then_with(|| aa.display_lote.cmp(&ab.display_lote))
    });

    candidatos.truncate(limit);

    let codigos_top: Vec<String> = candidatos
        .iter()
        .flat_map(|(_, _, a)| a.ordem_produtos.iter().cloned())
        .collect();
    let pares_top: Vec<(String, String)> = candidatos
        .iter()
        .flat_map(|(_, _, a)| {
            a.ordem_produtos
                .iter()
                .map(|c| (a.display_lote.clone(), c.clone()))
                .collect::<Vec<_>>()
        })
        .collect();

    let pesos_map = carregar_mapa_peso_produtos(&mut conn, &codigos_top).await?;
    let mut tags_map = carregar_etiquetas_quadro(&mut conn, &pares_top).await?;

    let mut out: Vec<LoteLookupConferencia> = Vec::with_capacity(candidatos.len());
    for (_, min_date, mut acum) in candidatos {
        let lote_number = acum.display_lote;
        let lote_key = chave_lote_canonica(&lote_number);
        let mut produtos: Vec<LoteLookupProduto> = Vec::with_capacity(acum.ordem_produtos.len());
        let mut erp_status_lote = String::new();

        for code in acum.ordem_produtos {
            if let Some(p) = acum.por_produto.remove(&code) {
                if erp_status_lote.is_empty() && !p.erp_status.is_empty() {
                    erp_status_lote = p.erp_status.clone();
                }
                let prod_up = p.product_code.to_uppercase();
                let peso_unit = pesos_map.get(&prod_up).copied().flatten();
                let (quantity_un, peso_desconhecido) =
                    resolver_unidades_conferencia(p.unidades_explicitas, p.quantity_kg, peso_unit);
                let ja_no_quadro = ativos_set.contains(&(lote_key.clone(), prod_up.clone()));
                let etiquetas_quadro = tags_map
                    .remove(&(lote_key.clone(), prod_up))
                    .unwrap_or_default();
                produtos.push(LoteLookupProduto {
                    product_code: p.product_code,
                    product_description: p.product_description,
                    quantity_un,
                    quantity_kg: p.quantity_kg,
                    peso_desconhecido,
                    data_lote: p.data_lote.map(|d| d.format("%Y-%m-%d").to_string()),
                    erp_status: p.erp_status,
                    ja_no_quadro,
                    etiquetas_quadro,
                });
            }
        }

        let ja_no_quadro = !produtos.is_empty() && produtos.iter().all(|p| p.ja_no_quadro);
        out.push(LoteLookupConferencia {
            lote_number,
            data_lote: min_date.map(|d| d.format("%Y-%m-%d").to_string()),
            dias_atraso: calcular_dias_atraso(min_date, hoje),
            erp_status: erp_status_lote,
            ja_no_quadro,
            produtos,
        });
    }

    Ok(out)
}

// ---------------------------------------------------------------------------
// Leitura e Escritas (2 passos + auditoria)
// ---------------------------------------------------------------------------

fn row_para_item(r: &sqlx::postgres::PgRow) -> ConferenciaItem {
    ConferenciaItem {
        id: r.get("id"),
        lote_number: r.get("lote_number"),
        product_code: r.get("product_code"),
        product_description: r.get("product_description"),
        quantity_un: r.get("quantity_un"),
        quantity_kg: r.get("quantity_kg"),
        peso_desconhecido: false,
        data_lote: r.get("data_lote"),
        erp_status: r.get("erp_status"),
        status_conferencia: r.get("status_conferencia"),
        motivo: r.get("motivo"),
        quantidade_parcial: r.get("quantidade_parcial"),
        etiquetas_quadro: Vec::new(),
        adicionado_por: r.get("adicionado_por"),
        adicionado_em: r.get("adicionado_em"),
        atualizado_por: r.get("atualizado_por"),
        atualizado_em: r.get("atualizado_em"),
    }
}

pub async fn listar_conferencia(
    pool: &PgPool,
    search: Option<&str>,
    status: Option<&str>,
) -> Result<ConferenciaListaResponse, ErroApi> {
    let status_filtro = match status.map(str::trim).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("todos")) {
        Some(s) => Some(validar_status_conferencia(s)?),
        None => None,
    };

    let rows = sqlx::query(
        r#"
        SELECT
            id,
            lote_number,
            product_code,
            product_description,
            quantity_un::float8 AS quantity_un,
            quantity_kg::float8 AS quantity_kg,
            to_char(data_lote, 'YYYY-MM-DD') AS data_lote,
            erp_status,
            status_conferencia,
            motivo,
            quantidade_parcial::float8 AS quantidade_parcial,
            adicionado_por,
            to_char(adicionado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS adicionado_em,
            atualizado_por,
            to_char(atualizado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS atualizado_em
        FROM acompanhamento_conferencia_lotes
        WHERE removido_em IS NULL
        ORDER BY data_lote ASC NULLS LAST, lote_number ASC, product_code ASC, id ASC
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut todos_itens: Vec<ConferenciaItem> = rows.iter().map(row_para_item).collect();
    if !todos_itens.is_empty() {
        let mut conn = pool.acquire().await?;
        let codigos: Vec<String> = todos_itens.iter().map(|i| i.product_code.clone()).collect();
        let pesos_map = carregar_mapa_peso_produtos(&mut conn, &codigos).await?;
        let pares: Vec<(String, String)> = todos_itens
            .iter()
            .map(|i| (i.lote_number.clone(), i.product_code.clone()))
            .collect();
        let mut tags_map = carregar_etiquetas_quadro(&mut conn, &pares).await?;

        // Reidrata unidades de registros já gravados (ex.: 1un vindo do ERP antes da regra `> 1`)
        let lote_keys: Vec<String> = todos_itens
            .iter()
            .map(|i| chave_lote_canonica(&i.lote_number))
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        let mut live_erp_un: HashMap<(String, String), (f64, f64)> = HashMap::new();
        if tabela_existe(&mut conn, "erp_lotes_laudos").await? {
            let lrows = sqlx::query(
                r#"
                SELECT TRIM(lote) AS lote, UPPER(TRIM(COALESCE(product_code, ''))) AS pc,
                       COALESCE(unidades, 0)::float8 AS un, COALESCE(quantidade_kg, 0)::float8 AS kg
                FROM erp_lotes_laudos
                WHERE TRIM(lote) = ANY($1)
                   OR COALESCE(NULLIF(LTRIM(TRIM(lote), '0'), ''), '0') = ANY($1)
                "#,
            )
            .bind(&lote_keys)
            .fetch_all(&mut *conn)
            .await?;
            for r in lrows {
                let ln: String = r.get("lote");
                let pc: String = r.get("pc");
                let un: f64 = r.get("un");
                let kg: f64 = r.get("kg");
                let k = (chave_lote_canonica(&ln), pc);
                live_erp_un
                    .entry(k)
                    .and_modify(|(u, k_kg)| {
                        *u = mesclar_unidades_brutas(*u, un);
                        if *k_kg <= 0.0 && kg > 0.0 {
                            *k_kg = kg;
                        }
                    })
                    .or_insert((un, kg));
            }
        }
        if tabela_existe(&mut conn, "stock_movements").await? {
            let mrows = sqlx::query(
                r#"
                SELECT TRIM(document_number) AS lote, UPPER(TRIM(COALESCE(item_code, ''))) AS pc,
                       COALESCE(quantity, 0)::float8 AS kg, COALESCE(details, '') AS details
                FROM stock_movements
                WHERE item_type = 'produto' AND movement_type = 'entrada'
                  AND (
                      TRIM(document_number) = ANY($1)
                      OR COALESCE(NULLIF(LTRIM(TRIM(document_number), '0'), ''), '0') = ANY($1)
                  )
                "#,
            )
            .bind(&lote_keys)
            .fetch_all(&mut *conn)
            .await?;
            for r in mrows {
                let ln: String = r.get("lote");
                let pc: String = r.get("pc");
                let kg: f64 = r.get("kg");
                let det: String = r.get("details");
                let (_, un) = extrair_detalhes_movimento(&det);
                let k = (chave_lote_canonica(&ln), pc);
                live_erp_un
                    .entry(k)
                    .and_modify(|(u, k_kg)| {
                        *u = mesclar_unidades_brutas(*u, un);
                        if *k_kg <= 0.0 && kg > 0.0 {
                            *k_kg = kg;
                        }
                    })
                    .or_insert((un, kg));
            }
        }

        for item in todos_itens.iter_mut() {
            let lk = chave_lote_canonica(&item.lote_number);
            let pk = item.product_code.trim().to_uppercase();
            let (live_un, live_kg) = live_erp_un.get(&(lk.clone(), pk.clone())).copied().unwrap_or((0.0, 0.0));
            let kg = if item.quantity_kg > 0.0 { item.quantity_kg } else { live_kg };
            let un_bruta = mesclar_unidades_brutas(item.quantity_un, live_un);
            let peso_unit = pesos_map.get(&pk).copied().flatten();
            let (un_calc, peso_desc) = resolver_unidades_conferencia(un_bruta, kg, peso_unit);
            item.quantity_un = un_calc;
            item.quantity_kg = kg;
            item.peso_desconhecido = peso_desc;
            item.etiquetas_quadro = tags_map.remove(&(lk, pk)).unwrap_or_default();
        }
    }

    let hoje = Local::now().date_naive();
    let todos_grupos = agrupar_itens_por_lote(todos_itens, hoje);
    let resumo = calcular_resumo(&todos_grupos);

    let busca = search.map(str::trim).filter(|s| !s.is_empty()).map(str::to_lowercase);
    let lotes_filtrados: Vec<ConferenciaLoteGrupo> = todos_grupos
        .into_iter()
        .filter(|g| {
            let bate_busca = match busca {
                None => true,
                Some(ref q) => {
                    let (q_lote, _) = normalizar_numero_lote(q);
                    g.lote_number.to_lowercase().contains(q)
                        || (!q_lote.is_empty() && g.lote_number.to_lowercase().contains(&q_lote.to_lowercase()))
                        || g.itens.iter().any(|i| {
                            i.product_code.to_lowercase().contains(q)
                                || i.product_description.to_lowercase().contains(q)
                                || i.motivo.as_deref().unwrap_or("").to_lowercase().contains(q)
                        })
                }
            };
            let bate_status = match status_filtro {
                None => true,
                Some(st) => g.itens.iter().any(|i| i.status_conferencia == st),
            };
            bate_busca && bate_status
        })
        .collect();

    Ok(ConferenciaListaResponse {
        lotes: lotes_filtrados,
        resumo,
    })
}

pub async fn adicionar_lote_conferencia(
    pool: &PgPool,
    raw_lote: &str,
    operador: &str,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let raw_owned = raw_lote.to_string();
    let op_owned = operador.to_string();

    let resp = executar_em_2_passos(pool, "adicionar_lote_conferencia", confirmar, move |tx| {
        Box::pin(async move {
            let lookup = consultar_lote_para_conferencia_conn(tx.as_mut(), &raw_owned).await?;
            let novos: Vec<&LoteLookupProduto> = lookup.produtos.iter().filter(|p| !p.ja_no_quadro).collect();
            if novos.is_empty() {
                return Err(ErroApi::conflito(format!(
                    "O lote {} já está no quadro de conferência.",
                    lookup.lote_number
                )));
            }

            let mut inseridos: Vec<ConferenciaItem> = Vec::with_capacity(novos.len());
            for p in novos {
                let data_parsed = p
                    .data_lote
                    .as_deref()
                    .or(lookup.data_lote.as_deref())
                    .and_then(parsear_data_lote);
                let row = sqlx::query(
                    r#"
                    INSERT INTO acompanhamento_conferencia_lotes (
                        lote_number, product_code, product_description,
                        quantity_un, quantity_kg, data_lote, erp_status,
                        status_conferencia, adicionado_por, atualizado_por
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, $7, 'pendente', $8, $8)
                    RETURNING
                        id, lote_number, product_code, product_description,
                        quantity_un::float8 AS quantity_un, quantity_kg::float8 AS quantity_kg,
                        to_char(data_lote, 'YYYY-MM-DD') AS data_lote,
                        erp_status, status_conferencia, motivo,
                        quantidade_parcial::float8 AS quantidade_parcial,
                        adicionado_por,
                        to_char(adicionado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS adicionado_em,
                        atualizado_por,
                        to_char(atualizado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS atualizado_em
                    "#,
                )
                .bind(&lookup.lote_number)
                .bind(&p.product_code)
                .bind(&p.product_description)
                .bind(p.quantity_un)
                .bind(p.quantity_kg)
                .bind(data_parsed)
                .bind(if p.erp_status.is_empty() { &lookup.erp_status } else { &p.erp_status })
                .bind(&op_owned)
                .fetch_one(&mut **tx)
                .await?;
                inseridos.push(row_para_item(&row));
            }

            Ok(json!({
                "loteNumber": lookup.lote_number,
                "dataLote": lookup.data_lote,
                "diasAtraso": lookup.dias_atraso,
                "produtosAdicionados": inseridos.len(),
                "itens": inseridos,
            }))
        })
    })
    .await?;

    if confirmar {
        let alvo = resp.resultado["loteNumber"].as_str().unwrap_or(raw_lote);
        auditoria::registrar(
            pool,
            operador,
            "adicionar_lote_conferencia",
            alvo,
            json!({
                "dataLote": resp.resultado["dataLote"],
                "produtosAdicionados": resp.resultado["produtosAdicionados"],
            }),
        )
        .await;
    }

    Ok(resp)
}

pub async fn atualizar_item_conferencia(
    pool: &PgPool,
    item_id: i64,
    payload: &AtualizarItemConferenciaPayload,
    operador: &str,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let status_norm = validar_status_conferencia(&payload.status_conferencia)?;
    if let Some(qtd) = payload.quantidade_parcial {
        if !qtd.is_finite() || qtd < 0.0 {
            return Err(ErroApi::invalido("Quantidade parcial deve ser maior ou igual a zero."));
        }
    }

    let motivo_limpo = payload
        .motivo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let qtd_parcial_final = if status_norm == "parcial" {
        payload.quantidade_parcial
    } else {
        None
    };
    let op_owned = operador.to_string();

    let resp = executar_em_2_passos(pool, "atualizar_conferencia_lote", confirmar, move |tx| {
        Box::pin(async move {
            let anterior = sqlx::query(
                r#"
                SELECT lote_number, product_code, status_conferencia, motivo, quantidade_parcial::float8 AS quantidade_parcial
                FROM acompanhamento_conferencia_lotes
                WHERE id = $1 AND removido_em IS NULL
                FOR UPDATE
                "#,
            )
            .bind(item_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado(format!("Item de conferência {item_id} não encontrado.")))?;

            let lote_num: String = anterior.get("lote_number");
            let prod_code: String = anterior.get("product_code");
            let status_antes: String = anterior.get("status_conferencia");
            let motivo_antes: Option<String> = anterior.get("motivo");
            let qtd_antes: Option<f64> = anterior.get("quantidade_parcial");

            let motivo_final = if status_norm == "ok" && motivo_limpo.is_none() {
                None
            } else {
                motivo_limpo
            };

            let atualizado = sqlx::query(
                r#"
                UPDATE acompanhamento_conferencia_lotes
                SET status_conferencia = $2,
                    motivo = $3,
                    quantidade_parcial = $4,
                    atualizado_por = $5,
                    atualizado_em = NOW()
                WHERE id = $1
                RETURNING
                    id, lote_number, product_code, product_description,
                    quantity_un::float8 AS quantity_un, quantity_kg::float8 AS quantity_kg,
                    to_char(data_lote, 'YYYY-MM-DD') AS data_lote,
                    erp_status, status_conferencia, motivo,
                    quantidade_parcial::float8 AS quantidade_parcial,
                    adicionado_por,
                    to_char(adicionado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS adicionado_em,
                    atualizado_por,
                    to_char(atualizado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS atualizado_em
                "#,
            )
            .bind(item_id)
            .bind(status_norm)
            .bind(&motivo_final)
            .bind(qtd_parcial_final)
            .bind(&op_owned)
            .fetch_one(&mut **tx)
            .await?;

            let item = row_para_item(&atualizado);
            Ok(json!({
                "loteNumber": lote_num,
                "productCode": prod_code,
                "item": item,
                "antes": {
                    "statusConferencia": status_antes,
                    "motivo": motivo_antes,
                    "quantidadeParcial": qtd_antes,
                },
                "depois": {
                    "statusConferencia": status_norm,
                    "motivo": motivo_final,
                    "quantidadeParcial": qtd_parcial_final,
                },
            }))
        })
    })
    .await?;

    if confirmar {
        let lote = resp.resultado["loteNumber"].as_str().unwrap_or("");
        let prod = resp.resultado["productCode"].as_str().unwrap_or("");
        let alvo = if prod.is_empty() {
            lote.to_string()
        } else {
            format!("{lote}:{prod}")
        };
        auditoria::registrar(
            pool,
            operador,
            "atualizar_conferencia_lote",
            &alvo,
            json!({
                "antes": resp.resultado["antes"],
                "depois": resp.resultado["depois"],
            }),
        )
        .await;
    }

    Ok(resp)
}

pub async fn remover_lote_conferencia(
    pool: &PgPool,
    raw_lote: &str,
    motivo: Option<&str>,
    operador: &str,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let motivo_validado = exigir_motivo(confirmar, motivo, "o lote da conferência")?;
    let (limpo, sem_zeros) = normalizar_numero_lote(raw_lote);
    if limpo.is_empty() {
        return Err(ErroApi::invalido("Informe o número do lote."));
    }
    let op_owned = operador.to_string();
    let limpo_cl = limpo.clone();

    let resp = executar_em_2_passos(pool, "remover_lote_conferencia", confirmar, move |tx| {
        Box::pin(async move {
            let ativos = sqlx::query(
                r#"
                SELECT id, lote_number, product_code, product_description, status_conferencia
                FROM acompanhamento_conferencia_lotes
                WHERE removido_em IS NULL
                  AND (
                      lote_number = $1
                      OR (
                          $2::text IS NOT NULL
                          AND lote_number ~ '^[0-9]+$'
                          AND COALESCE(NULLIF(LTRIM(lote_number, '0'), ''), '0') = $2
                      )
                  )
                FOR UPDATE
                "#,
            )
            .bind(&limpo_cl)
            .bind(&sem_zeros)
            .fetch_all(&mut **tx)
            .await?;

            if ativos.is_empty() {
                return Err(ErroApi::nao_encontrado(format!(
                    "Lote \"{}\" não está ativo no quadro de conferência.",
                    limpo_cl
                )));
            }

            let ids: Vec<i64> = ativos.iter().map(|r| r.get("id")).collect();
            let lote_canonico: String = ativos[0].get("lote_number");
            let produtos: Vec<Value> = ativos
                .iter()
                .map(|r| {
                    json!({
                        "productCode": r.get::<String, _>("product_code"),
                        "productDescription": r.get::<String, _>("product_description"),
                        "statusConferencia": r.get::<String, _>("status_conferencia"),
                    })
                })
                .collect();

            sqlx::query(
                r#"
                UPDATE acompanhamento_conferencia_lotes
                SET removido_em = NOW(),
                    removido_por = $2,
                    motivo_remocao = NULLIF($3, '')
                WHERE id = ANY($1)
                "#,
            )
            .bind(&ids)
            .bind(&op_owned)
            .bind(&motivo_validado)
            .execute(&mut **tx)
            .await?;

            Ok(json!({
                "loteNumber": lote_canonico,
                "removidos": ids.len(),
                "motivo": motivo_validado,
                "produtos": produtos,
            }))
        })
    })
    .await?;

    if confirmar {
        let alvo = resp.resultado["loteNumber"].as_str().unwrap_or(&limpo);
        auditoria::registrar(
            pool,
            operador,
            "remover_lote_conferencia",
            alvo,
            json!({
                "removidos": resp.resultado["removidos"],
                "motivo": resp.resultado["motivo"],
                "produtos": resp.resultado["produtos"],
            }),
        )
        .await;
    }

    Ok(resp)
}

pub async fn remover_item_conferencia(
    pool: &PgPool,
    item_id: i64,
    motivo: Option<&str>,
    operador: &str,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let motivo_validado = exigir_motivo(confirmar, motivo, "o item da conferência")?;
    let op_owned = operador.to_string();

    let resp = executar_em_2_passos(pool, "remover_item_conferencia", confirmar, move |tx| {
        Box::pin(async move {
            let item = sqlx::query(
                r#"
                SELECT id, lote_number, product_code, product_description, status_conferencia
                FROM acompanhamento_conferencia_lotes
                WHERE id = $1 AND removido_em IS NULL
                FOR UPDATE
                "#,
            )
            .bind(item_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado(format!("Item de conferência {item_id} não encontrado.")))?;

            let lote_number: String = item.get("lote_number");
            let product_code: String = item.get("product_code");
            let product_description: String = item.get("product_description");
            let status_conf: String = item.get("status_conferencia");

            sqlx::query(
                r#"
                UPDATE acompanhamento_conferencia_lotes
                SET removido_em = NOW(),
                    removido_por = $2,
                    motivo_remocao = NULLIF($3, '')
                WHERE id = $1
                "#,
            )
            .bind(item_id)
            .bind(&op_owned)
            .bind(&motivo_validado)
            .execute(&mut **tx)
            .await?;

            Ok(json!({
                "id": item_id,
                "loteNumber": lote_number,
                "productCode": product_code,
                "productDescription": product_description,
                "statusConferencia": status_conf,
                "motivo": motivo_validado,
            }))
        })
    })
    .await?;

    if confirmar {
        let lote = resp.resultado["loteNumber"].as_str().unwrap_or("");
        let prod = resp.resultado["productCode"].as_str().unwrap_or("");
        let alvo = if prod.is_empty() {
            lote.to_string()
        } else {
            format!("{lote}:{prod}")
        };
        auditoria::registrar(
            pool,
            operador,
            "remover_item_conferencia",
            &alvo,
            json!({
                "id": resp.resultado["id"],
                "motivo": resp.resultado["motivo"],
            }),
        )
        .await;
    }

    Ok(resp)
}

// ---------------------------------------------------------------------------
// Handlers HTTP
// ---------------------------------------------------------------------------

pub async fn get_conferencia_lotes(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListarConferenciaQuery>,
) -> Result<Response, ErroApi> {
    let resp = listar_conferencia(state.db.pool(), q.search.as_deref(), q.status.as_deref()).await?;
    Ok(ok(serde_json::to_value(resp).unwrap_or_else(|_| json!({}))))
}

pub async fn get_lookup_lote_conferencia(
    State(state): State<Arc<AppState>>,
    Path(number): Path<String>,
) -> Result<Response, ErroApi> {
    let lookup = consultar_lote_para_conferencia(state.db.pool(), &number).await?;
    Ok(ok(serde_json::to_value(lookup).unwrap_or_else(|_| json!({}))))
}

pub async fn get_buscar_lotes_conferencia(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BuscarLotesQuery>,
) -> Result<Response, ErroApi> {
    let lista = buscar_lotes_abertos_conferencia(
        state.db.pool(),
        q.q.as_deref(),
        q.limit.unwrap_or(40),
    )
    .await?;
    Ok(ok(serde_json::to_value(lista).unwrap_or_else(|_| json!([]))))
}

pub async fn post_adicionar_lote_conferencia(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(payload): Json<AdicionarLoteConferenciaPayload>,
) -> Result<Response, ErroApi> {
    exigir_edicao(&ctx)?;
    let r = adicionar_lote_conferencia(state.db.pool(), &payload.lote_number, &autor(&ctx), c.confirmar).await?;
    let mut resp = ok(corpo_acao(&r));
    if c.confirmar {
        *resp.status_mut() = StatusCode::CREATED;
    }
    Ok(resp)
}

pub async fn post_atualizar_item_conferencia(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(c): Query<Confirmar>,
    Json(payload): Json<AtualizarItemConferenciaPayload>,
) -> Result<Response, ErroApi> {
    exigir_edicao(&ctx)?;
    let r = atualizar_item_conferencia(state.db.pool(), id, &payload, &autor(&ctx), c.confirmar).await?;
    Ok(ok(corpo_acao(&r)))
}

pub async fn delete_lote_conferencia_rota(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(lote_number): Path<String>,
    Query(c): Query<Confirmar>,
    Query(m): Query<Motivo>,
) -> Result<Response, ErroApi> {
    exigir_edicao(&ctx)?;
    let r = remover_lote_conferencia(
        state.db.pool(),
        &lote_number,
        m.motivo.as_deref(),
        &autor(&ctx),
        c.confirmar,
    )
    .await?;
    Ok(ok(corpo_acao(&r)))
}

pub async fn delete_item_conferencia_rota(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(c): Query<Confirmar>,
    Query(m): Query<Motivo>,
) -> Result<Response, ErroApi> {
    exigir_edicao(&ctx)?;
    let r = remover_item_conferencia(
        state.db.pool(),
        id,
        m.motivo.as_deref(),
        &autor(&ctx),
        c.confirmar,
    )
    .await?;
    Ok(ok(corpo_acao(&r)))
}

// ---------------------------------------------------------------------------
// Testes unitários e de banco
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normaliza_lote_com_prefixos_e_zeros() {
        assert_eq!(normalizar_numero_lote("  #015938 "), ("015938".into(), Some("15938".into())));
        assert_eq!(normalizar_numero_lote("Lote: 15938"), ("15938".into(), Some("15938".into())));
        assert_eq!(normalizar_numero_lote("OP 0077"), ("0077".into(), Some("77".into())));
        assert_eq!(normalizar_numero_lote("PLAN_42"), ("PLAN_42".into(), None));
    }

    #[test]
    fn parseia_datas_e_calcula_atraso() {
        let hoje = NaiveDate::from_ymd_opt(2026, 12, 9).unwrap();
        let d_iso = parsear_data_lote("2026-12-01T10:30:00Z");
        let d_br = parsear_data_lote("05/12/2026");
        let d_futuro = parsear_data_lote("2026-12-15");
        assert_eq!(d_iso, NaiveDate::from_ymd_opt(2026, 12, 1));
        assert_eq!(d_br, NaiveDate::from_ymd_opt(2026, 12, 5));
        assert_eq!(calcular_dias_atraso(d_iso, hoje), Some(8));
        assert_eq!(calcular_dias_atraso(d_br, hoje), Some(4));
        assert_eq!(calcular_dias_atraso(d_futuro, hoje), Some(0));
        assert_eq!(calcular_dias_atraso(None, hoje), None);
    }

    #[test]
    fn valida_status_permitidos() {
        assert_eq!(validar_status_conferencia(" OK ").unwrap(), "ok");
        assert_eq!(validar_status_conferencia("Parado").unwrap(), "parado");
        assert_eq!(validar_status_conferencia("parcial").unwrap(), "parcial");
        assert_eq!(validar_status_conferencia("PENDENTE").unwrap(), "pendente");
        assert!(validar_status_conferencia("finalizado").is_err());
    }

    #[test]
    fn regra_status_erp_e_custom_finalizado() {
        assert!(eh_status_erp_encerrado("EA"));
        assert!(eh_status_erp_encerrado(" ea "));
        assert!(eh_status_erp_encerrado("CA"));
        assert!(eh_status_erp_encerrado("FP"));
        assert!(eh_status_erp_encerrado("FI"));
        assert!(eh_status_erp_encerrado("RP"));
        assert!(!eh_status_erp_encerrado("PG"));
        assert!(!eh_status_erp_encerrado("EN"));
        assert!(!eh_status_erp_encerrado("PR"));
        assert!(!eh_status_erp_encerrado("Laudo AP"));

        assert!(eh_custom_status_finalizado("Ordem Finalizada"));
        assert!(eh_custom_status_finalizado("finalizada"));
        assert!(!eh_custom_status_finalizado("Ordem Parcial"));
        assert!(!eh_custom_status_finalizado("Envase"));
    }

    #[test]
    fn resolve_unidades_ignora_um_unitario_do_erp_e_marca_peso_desconhecido() {
        // ERP mandou Unidades: 1 em lote de 100 kg com produto 500 g -> 200 un
        assert_eq!(resolver_unidades_conferencia(1.0, 100.0, Some(0.5)), (200.0, false));
        // ERP com 1 L e 1 kg -> 1 un real
        assert_eq!(resolver_unidades_conferencia(1.0, 1.0, Some(1.0)), (1.0, false));
        // ERP explícito > 1 prevalece
        assert_eq!(resolver_unidades_conferencia(240.0, 100.0, Some(0.5)), (240.0, false));
        // ERP mandou 1 e não há peso cadastrado -> peso_desconhecido = true (não mostra 1un errado)
        assert_eq!(resolver_unidades_conferencia(1.0, 100.0, None), (0.0, true));
        // Observação de planejamento semanal (~350 un)
        assert_eq!(extrair_unidades_obs_plan("Batelada 50% (~350 un)"), 350.0);
        assert_eq!(extrair_unidades_obs_plan("Sem unidade"), 0.0);
    }

    #[test]
    fn agrupa_multiproduct_e_ordena_mais_atrasados_primeiro() {
        let hoje = NaiveDate::from_ymd_opt(2026, 12, 9).unwrap();
        let item = |id: i64, lote: &str, prod: &str, data: Option<&str>, st: &str| ConferenciaItem {
            id,
            lote_number: lote.into(),
            product_code: prod.into(),
            product_description: format!("Prod {prod}"),
            quantity_un: 100.0,
            quantity_kg: 50.0,
            peso_desconhecido: false,
            data_lote: data.map(str::to_string),
            erp_status: "PG".into(),
            status_conferencia: st.into(),
            motivo: None,
            quantidade_parcial: None,
            etiquetas_quadro: Vec::new(),
            adicionado_por: None,
            adicionado_em: None,
            atualizado_por: None,
            atualizado_em: None,
        };

        let grupos = agrupar_itens_por_lote(
            vec![
                item(1, "200", "2.01", Some("2026-12-08"), "pendente"),
                item(2, "100", "1.02", Some("2026-11-30"), "parado"),
                item(3, "100", "1.01", Some("2026-11-30"), "ok"),
                item(4, "300", "3.01", None, "pendente"),
            ],
            hoje,
        );

        assert_eq!(grupos.len(), 3);
        // Mais atrasado (2026-11-30) vem primeiro, depois 2026-12-08, depois sem data
        assert_eq!(grupos[0].lote_number, "100");
        assert!(grupos[0].multi_produto);
        assert_eq!(grupos[0].dias_atraso, Some(9));
        assert_eq!(grupos[0].status_geral, "parado");
        assert_eq!(grupos[0].itens[0].product_code, "1.01");
        assert_eq!(grupos[0].itens[1].product_code, "1.02");

        assert_eq!(grupos[1].lote_number, "200");
        assert!(!grupos[1].multi_produto);
        assert_eq!(grupos[1].dias_atraso, Some(1));

        assert_eq!(grupos[2].lote_number, "300");
        assert_eq!(grupos[2].dias_atraso, None);
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn fluxo_2_passos_multiproduct_e_auditoria_no_banco() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        sqlx::raw_sql(include_str!("../../../../supabase/157_conferencia_lotes_embalagens.sql"))
            .execute(&pool)
            .await
            .unwrap();
        for ddl in [
            "CREATE TABLE IF NOT EXISTS produtos (codigo TEXT PRIMARY KEY, descricao TEXT, tipo TEXT, conteudo_valor NUMERIC, conteudo_unidade TEXT)",
            "CREATE TABLE IF NOT EXISTS erp_lotes_laudos (lote TEXT NOT NULL, product_code TEXT NOT NULL, data_lote TEXT, quantidade_kg FLOAT8, unidades FLOAT8, resultado TEXT, PRIMARY KEY (lote, product_code))",
            "CREATE TABLE IF NOT EXISTS producao_auditoria (id BIGSERIAL PRIMARY KEY, usuario TEXT NOT NULL, acao TEXT NOT NULL, alvo TEXT NOT NULL, detalhe JSONB NOT NULL DEFAULT '{}'::jsonb, quando TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        ] {
            sqlx::query(ddl).execute(&pool).await.unwrap();
        }

        let lotes_tst = ["TSTCONF1", "TSTCONF2", "TSTCONF_EA", "TSTCONF_FIN", "TSTCONF_1UN"];
        sqlx::query("DELETE FROM acompanhamento_conferencia_lotes WHERE lote_number = ANY($1)")
            .bind(&lotes_tst[..])
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM erp_lotes_laudos WHERE lote = ANY($1)")
            .bind(&lotes_tst[..])
            .execute(&pool)
            .await
            .unwrap();
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "stock_movements").await.unwrap() {
            sqlx::query("DELETE FROM stock_movements WHERE document_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "lote_custom_status").await.unwrap() {
            sqlx::query("DELETE FROM lote_custom_status WHERE lote_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "producao_planejamento_semanal").await.unwrap() {
            sqlx::query("DELETE FROM producao_planejamento_semanal WHERE id = 'TST_PLAN_MISMATCH'")
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "programacao_envase").await.unwrap() {
            sqlx::query("DELETE FROM programacao_envase WHERE lote_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "programacao_rotulagem").await.unwrap() {
            sqlx::query("DELETE FROM programacao_rotulagem WHERE lote_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("DELETE FROM producao_auditoria WHERE alvo LIKE 'TSTCONF%'")
            .execute(&pool)
            .await
            .unwrap();

        if tabela_existe(&mut *pool.acquire().await.unwrap(), "config_linhas").await.unwrap() {
            sqlx::query(
                "INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('ZZTST', 'Linha Teste') ON CONFLICT (linha_prefix) DO NOTHING",
            )
            .execute(&pool)
            .await
            .unwrap();
        }
        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix, tipo, conteudo_valor, conteudo_unidade)
             VALUES ('ZCONF500G', 'MASCARA TESTE 500 GR', 'ZZTST', 'acabado', 500, 'g')
             ON CONFLICT (codigo) DO UPDATE SET conteudo_valor = 500, conteudo_unidade = 'g', tipo = 'acabado'",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO erp_lotes_laudos (lote, product_code, data_lote, quantidade_kg, unidades, resultado)
             VALUES ('TSTCONF1', 'ZCONF1', '2026-11-25', 100, 300, 'AP'),
                    ('TSTCONF1', 'ZCONF2', '2026-11-25', 80, 240, 'AP'),
                    ('TSTCONF2', 'ZCONF1', '2026-12-07', 50, 150, 'AG'),
                    ('TSTCONF_EA', 'ZCONF1', '2026-11-20', 40, 120, 'AP'),
                    ('TSTCONF_FIN', 'ZCONF1', '2026-11-21', 40, 120, 'AP'),
                    ('TSTCONF_1UN', 'ZCONF500G', '2026-12-05', 100, 1, 'AP')",
        )
        .execute(&pool)
        .await
        .unwrap();

        if tabela_existe(&mut *pool.acquire().await.unwrap(), "stock_movements").await.unwrap() {
            sqlx::query(
                "INSERT INTO stock_movements (id, document_number, item_code, item_type, movement_type, quantity, date, details)
                 VALUES ('TST_MOV_EA', 'TSTCONF_EA', 'ZCONF1', 'produto', 'entrada', 40, '2026-11-20', 'Status: EA | Finalizado')",
            )
            .execute(&pool)
            .await
            .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "lote_custom_status").await.unwrap() {
            sqlx::query(
                "INSERT INTO lote_custom_status (lote_number, custom_status)
                 VALUES ('TSTCONF_FIN', 'Ordem Finalizada')",
            )
            .execute(&pool)
            .await
            .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "producao_planejamento_semanal").await.unwrap() {
            // Planejamento com mesmo lote_erp de outro produto NÃO deve misturar no lote real do ERP
            sqlx::query(
                "INSERT INTO producao_planejamento_semanal (id, week_key, data_planejada, reator_id, codigo_produto, descricao, quantidade_planejada, ordem_status, lote_erp)
                 VALUES ('TST_PLAN_MISMATCH', '2026-W50', '2026-12-09', 'R_100', 'ZOUTRO_NAO_MISTURAR', 'Produto Errado', 50, 'aprovado', 'TSTCONF_1UN')",
            )
            .execute(&pool)
            .await
            .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "programacao_envase").await.unwrap() {
            sqlx::query(
                "INSERT INTO programacao_envase (data_programada, linha, ordem, lote_number, product_code, product_description, quantity, quantity_kg, categoria_envase, status_envase)
                 VALUES ('2026-12-12', 'Linha 1', 1, 'TSTCONF1', 'ZCONF1', 'Prod 1', 300, 100, 'Geral', 'PROGRAMADO')",
            )
            .execute(&pool)
            .await
            .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "programacao_rotulagem").await.unwrap() {
            sqlx::query(
                "INSERT INTO programacao_rotulagem (data_programada, tipo, ordem, lote_number, product_code, product_description, quantity, quantity_kg, status_rotulagem)
                 VALUES ('2026-12-13', 'MAQUINA', 1, 'TSTCONF1', 'ZCONF1', 'Prod 1', 300, 100, 'PROGRAMADO')",
            )
            .execute(&pool)
            .await
            .unwrap();
        }

        // Verifica 1un -> 200un, não mistura com planejamento de outro produto e traz etiquetas de integração
        let lookup_1un = consultar_lote_para_conferencia(&pool, "TSTCONF_1UN").await.unwrap();
        assert_eq!(lookup_1un.produtos.len(), 1, "não deve misturar planejamento de outro produto no lote do ERP");
        assert_eq!(lookup_1un.produtos[0].product_code, "ZCONF500G");
        assert_eq!(lookup_1un.produtos[0].quantity_un, 200.0);
        assert!(!lookup_1un.produtos[0].peso_desconhecido);

        let lookup_tags = consultar_lote_para_conferencia(&pool, "TSTCONF1").await.unwrap();
        let tags_z1 = &lookup_tags.produtos[0].etiquetas_quadro;
        assert!(tags_z1.iter().any(|t| t.texto.contains("Planejado envasar 12/12")));
        assert!(tags_z1.iter().any(|t| t.texto.contains("Planejado rotular 13/12")));

        // 0. Busca por código/nome traz lote em aberto multi-produto e oculta lotes finalizados (EA / Ordem Finalizada)
        let achados = buscar_lotes_abertos_conferencia(&pool, Some("ZCONF2"), 20).await.unwrap();
        assert!(achados.iter().any(|l| l.lote_number == "TSTCONF1" && l.produtos.len() == 2));
        let todos_abertos = buscar_lotes_abertos_conferencia(&pool, Some("TSTCONF"), 20).await.unwrap();
        assert!(todos_abertos.iter().any(|l| l.lote_number == "TSTCONF1"));
        assert!(todos_abertos.iter().any(|l| l.lote_number == "TSTCONF2"));
        assert!(!todos_abertos.iter().any(|l| l.lote_number == "TSTCONF_EA"), "EA não pode aparecer na busca");
        assert!(!todos_abertos.iter().any(|l| l.lote_number == "TSTCONF_FIN"), "Ordem Finalizada não pode aparecer na busca");

        let err_ea = adicionar_lote_conferencia(&pool, "TSTCONF_EA", "tester", false).await.unwrap_err();
        assert_eq!(err_ea.status, axum::http::StatusCode::UNPROCESSABLE_ENTITY);
        let err_fin = adicionar_lote_conferencia(&pool, "TSTCONF_FIN", "tester", false).await.unwrap_err();
        assert_eq!(err_fin.status, axum::http::StatusCode::UNPROCESSABLE_ENTITY);

        // 1. Prévia não grava
        let prev = adicionar_lote_conferencia(&pool, "TSTCONF1", "tester", false).await.unwrap();
        assert!(prev.previa);
        assert_eq!(prev.resultado["produtosAdicionados"], 2);
        let cnt_antes: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM acompanhamento_conferencia_lotes WHERE lote_number = 'TSTCONF1' AND removido_em IS NULL",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(cnt_antes, 0, "prévia não pode gravar no banco");

        // 2. Confirmar grava os 2 produtos do mesmo lote + auditoria
        let conf = adicionar_lote_conferencia(&pool, "TSTCONF1", "tester", true).await.unwrap();
        assert!(!conf.previa);
        adicionar_lote_conferencia(&pool, "TSTCONF2", "tester", true).await.unwrap();

        let lista = listar_conferencia(&pool, None, None).await.unwrap();
        let idx1 = lista.lotes.iter().position(|g| g.lote_number == "TSTCONF1").unwrap();
        let idx2 = lista.lotes.iter().position(|g| g.lote_number == "TSTCONF2").unwrap();
        assert!(idx1 < idx2, "lote mais antigo (2026-11-25) deve vir antes do de 2026-12-07");
        assert_eq!(lista.lotes[idx1].itens.len(), 2);

        let item1_id = lista.lotes[idx1].itens[0].id;
        let item2_id = lista.lotes[idx1].itens[1].id;

        // 3. Atualizar produto 1 como ok e produto 2 como parado com motivo
        atualizar_item_conferencia(
            &pool,
            item1_id,
            &AtualizarItemConferenciaPayload {
                status_conferencia: "ok".into(),
                motivo: None,
                quantidade_parcial: None,
            },
            "tester",
            true,
        )
        .await
        .unwrap();
        atualizar_item_conferencia(
            &pool,
            item2_id,
            &AtualizarItemConferenciaPayload {
                status_conferencia: "parado".into(),
                motivo: Some("Falta válvula pump".into()),
                quantidade_parcial: None,
            },
            "tester",
            true,
        )
        .await
        .unwrap();

        let lista_apos = listar_conferencia(&pool, None, None).await.unwrap();
        let g1 = lista_apos.lotes.iter().find(|g| g.lote_number == "TSTCONF1").unwrap();
        assert_eq!(g1.itens[0].status_conferencia, "ok");
        assert_eq!(g1.itens[1].status_conferencia, "parado");
        assert_eq!(g1.itens[1].motivo.as_deref(), Some("Falta válvula pump"));

        // 4. Remover item individual + remover lote em 2 passos
        remover_item_conferencia(&pool, item2_id, Some("Produto errado no lote"), "tester", true).await.unwrap();
        let lista_apos_item = listar_conferencia(&pool, None, None).await.unwrap();
        let g1_apos = lista_apos_item.lotes.iter().find(|g| g.lote_number == "TSTCONF1").unwrap();
        assert_eq!(g1_apos.itens.len(), 1);
        assert!(g1_apos.itens[0].etiquetas_quadro.iter().any(|t| t.texto.contains("Planejado envasar 12/12")));

        let rem_prev = remover_lote_conferencia(&pool, "TSTCONF1", None, "tester", false).await.unwrap();
        assert!(rem_prev.previa);
        remover_lote_conferencia(&pool, "TSTCONF1", Some("Teste concluído"), "tester", true).await.unwrap();
        let readd = adicionar_lote_conferencia(&pool, "TSTCONF1", "tester", true).await.unwrap();
        assert_eq!(readd.resultado["produtosAdicionados"], 2);

        let audits: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_auditoria WHERE alvo LIKE 'TSTCONF%'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert!(audits >= 6);

        // Limpeza
        sqlx::query("DELETE FROM acompanhamento_conferencia_lotes WHERE lote_number = ANY($1)")
            .bind(&lotes_tst[..])
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM erp_lotes_laudos WHERE lote = ANY($1)")
            .bind(&lotes_tst[..])
            .execute(&pool)
            .await
            .unwrap();
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "stock_movements").await.unwrap() {
            sqlx::query("DELETE FROM stock_movements WHERE document_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "lote_custom_status").await.unwrap() {
            sqlx::query("DELETE FROM lote_custom_status WHERE lote_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "producao_planejamento_semanal").await.unwrap() {
            sqlx::query("DELETE FROM producao_planejamento_semanal WHERE id = 'TST_PLAN_MISMATCH'")
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "programacao_envase").await.unwrap() {
            sqlx::query("DELETE FROM programacao_envase WHERE lote_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        if tabela_existe(&mut *pool.acquire().await.unwrap(), "programacao_rotulagem").await.unwrap() {
            sqlx::query("DELETE FROM programacao_rotulagem WHERE lote_number = ANY($1)")
                .bind(&lotes_tst[..])
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("DELETE FROM produtos WHERE codigo = 'ZCONF500G'").execute(&pool).await.ok();
        sqlx::query("DELETE FROM config_linhas WHERE linha_prefix = 'ZZTST'").execute(&pool).await.ok();
        sqlx::query("DELETE FROM producao_auditoria WHERE alvo LIKE 'TSTCONF%'")
            .execute(&pool)
            .await
            .unwrap();
    }
}
