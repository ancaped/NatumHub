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
pub struct ConferenciaItem {
    pub id: i64,
    pub lote_number: String,
    pub product_code: String,
    pub product_description: String,
    pub quantity_un: f64,
    pub quantity_kg: f64,
    pub data_lote: Option<String>,
    pub erp_status: String,
    pub status_conferencia: String,
    pub motivo: Option<String>,
    pub quantidade_parcial: Option<f64>,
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
    pub data_lote: Option<String>,
    pub erp_status: String,
    pub ja_no_quadro: bool,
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

fn estimar_unidades(
    unidades_explicitas: f64,
    kg: f64,
    tipo: Option<&str>,
    conteudo_valor: Option<f64>,
    conteudo_unidade: Option<&str>,
) -> f64 {
    if unidades_explicitas > 0.0 && unidades_explicitas.is_finite() {
        return unidades_explicitas;
    }
    let eh_base = tipo.is_some_and(|t| t.trim().eq_ignore_ascii_case("base"));
    if eh_base || kg <= 0.0 {
        return 0.0;
    }
    if let Some(peso_un) = crate::core::regras_produto::peso_kg_de_conteudo(conteudo_valor, conteudo_unidade) {
        if peso_un > 0.0 {
            return (kg / peso_un).round();
        }
    }
    0.0
}

// ---------------------------------------------------------------------------
// Lookup no ERP / sistema
// ---------------------------------------------------------------------------

async fn tabela_existe(conn: &mut PgConnection, tabela: &str) -> Result<bool, ErroApi> {
    let nome = format!("public.{tabela}");
    let existe: bool = sqlx::query_scalar("SELECT to_regclass($1) IS NOT NULL")
        .bind(nome)
        .fetch_one(&mut *conn)
        .await?;
    Ok(existe)
}

#[derive(Debug, Clone)]
struct ProdutoBruto {
    product_code: String,
    product_description: String,
    quantity_un: f64,
    quantity_kg: f64,
    data_lote: Option<NaiveDate>,
    erp_status: String,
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

    let mut por_produto: HashMap<String, ProdutoBruto> = HashMap::new();
    let mut ordem_produtos: Vec<String> = Vec::new();
    let mut lote_canonico_geral: Option<String> = None;
    let mut erp_status_encerrado_encontrado: Option<String> = None;
    let mut erp_status_aberto_encontrado = false;

    let mut registrar_linha = |lote_achado: String,
                               code: String,
                               desc: String,
                               un: f64,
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
            if ex.quantity_un <= 0.0 && un > 0.0 {
                ex.quantity_un = un;
            }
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
                    quantity_un: un,
                    quantity_kg: kg,
                    data_lote: data,
                    erp_status: status.trim().to_string(),
                },
            );
        }
    };

    // 1. erp_lotes_laudos (fonte primária do lote e data_lote do ERP)
    if tem_laudos {
        let rows = sqlx::query(
            r#"
            SELECT
                TRIM(ell.lote) AS lote,
                TRIM(COALESCE(ell.product_code, '')) AS product_code,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(ell.product_code), '') AS product_description,
                COALESCE(ell.unidades, 0)::float8 AS unidades,
                COALESCE(ell.quantidade_kg, 0)::float8 AS quantity_kg,
                COALESCE(ell.data_lote, '') AS data_lote,
                COALESCE(ell.resultado, '') AS resultado,
                p.tipo,
                p.conteudo_valor::float8 AS conteudo_valor,
                p.conteudo_unidade
            FROM erp_lotes_laudos ell
            LEFT JOIN produtos p ON p.codigo = ell.product_code
            WHERE TRIM(ell.lote) = $1
               OR (
                   $2::text IS NOT NULL
                   AND TRIM(ell.lote) ~ '^[0-9]+$'
                   AND COALESCE(NULLIF(LTRIM(TRIM(ell.lote), '0'), ''), '0') = $2
               )
            ORDER BY ell.product_code ASC
            "#,
        )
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
            let tipo: Option<String> = r.get("tipo");
            let cv: Option<f64> = r.get("conteudo_valor");
            let cu: Option<String> = r.get("conteudo_unidade");
            let un = estimar_unidades(un_raw, kg, tipo.as_deref(), cv, cu.as_deref());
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
            registrar_linha(lote, code, desc, un, kg, data, status);
        }
    }

    // 2. stock_movements (entradas de produto acabado)
    if tem_movs {
        let rows = sqlx::query(
            r#"
            SELECT
                TRIM(sm.document_number) AS lote,
                TRIM(COALESCE(sm.item_code, '')) AS product_code,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(sm.item_code), '') AS product_description,
                COALESCE(sm.quantity, 0)::float8 AS quantity_kg,
                COALESCE(sm.date, '') AS mov_date,
                COALESCE(sm.details, '') AS details,
                p.tipo,
                p.conteudo_valor::float8 AS conteudo_valor,
                p.conteudo_unidade
            FROM stock_movements sm
            LEFT JOIN produtos p ON p.codigo = sm.item_code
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
            "#,
        )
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
            let tipo: Option<String> = r.get("tipo");
            let cv: Option<f64> = r.get("conteudo_valor");
            let cu: Option<String> = r.get("conteudo_unidade");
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
            let un = estimar_unidades(un_det, kg, tipo.as_deref(), cv, cu.as_deref());
            let data = parsear_data_lote(&mov_date);
            registrar_linha(lote, code, desc, un, kg, data, erp_status);
        }
    }

    // 3. producao_planejamento_semanal (fallback caso lote ainda esteja apenas no planejamento)
    if tem_plan {
        let rows = sqlx::query(
            r#"
            SELECT
                COALESCE(NULLIF(TRIM(pp.lote_erp), ''), pp.id) AS lote,
                TRIM(COALESCE(pp.codigo_produto, '')) AS product_code,
                COALESCE(NULLIF(TRIM(p.descricao), ''), NULLIF(TRIM(pp.descricao), ''), TRIM(pp.codigo_produto), '') AS product_description,
                COALESCE(pp.quantidade_planejada, 0)::float8 AS quantity_kg,
                COALESCE(to_char(pp.data_planejada, 'YYYY-MM-DD'), to_char(pp.created_at, 'YYYY-MM-DD')) AS data_plan,
                p.tipo,
                p.conteudo_valor::float8 AS conteudo_valor,
                p.conteudo_unidade
            FROM producao_planejamento_semanal pp
            LEFT JOIN produtos p ON p.codigo = pp.codigo_produto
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
            "#,
        )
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
            let tipo: Option<String> = r.get("tipo");
            let cv: Option<f64> = r.get("conteudo_valor");
            let cu: Option<String> = r.get("conteudo_unidade");
            let un = estimar_unidades(0.0, kg, tipo.as_deref(), cv, cu.as_deref());
            let data = data_raw.as_deref().and_then(parsear_data_lote);
            erp_status_aberto_encontrado = true;
            registrar_linha(lote, code, desc, un, kg, data, "Planejado".to_string());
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
            let ja_no_quadro = ativos_set.contains(&p.product_code);
            produtos.push(LoteLookupProduto {
                product_code: p.product_code,
                product_description: p.product_description,
                quantity_un: p.quantity_un,
                quantity_kg: p.quantity_kg,
                data_lote: p.data_lote.map(|d| d.format("%Y-%m-%d").to_string()),
                erp_status: p.erp_status,
                ja_no_quadro,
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

    struct LoteAcum {
        ordem_produtos: Vec<String>,
        por_produto: HashMap<String, ProdutoBruto>,
    }

    let mut lotes_map: BTreeMap<String, LoteAcum> = BTreeMap::new();
    let mut encerrados_explicitos: HashSet<String> = HashSet::new();

    if tem_custom {
        let fin_rows = sqlx::query(
            "SELECT lote_number, custom_status FROM lote_custom_status",
        )
        .fetch_all(&mut *conn)
        .await?;
        for r in fin_rows {
            let ln: String = r.get("lote_number");
            let cs: String = r.get("custom_status");
            if eh_custom_status_finalizado(&cs) {
                encerrados_explicitos.insert(ln.trim().to_string());
            }
        }
    }

    let mut adicionar_ao_lote = |lote_raw: String,
                                 code: String,
                                 desc: String,
                                 un: f64,
                                 kg: f64,
                                 data: Option<NaiveDate>,
                                 status: String| {
        let lote_key = lote_raw.trim().to_string();
        if lote_key.is_empty() || encerrados_explicitos.contains(&lote_key) {
            return;
        }
        let code_norm = code.trim().to_string();
        let entry = lotes_map.entry(lote_key).or_insert_with(|| LoteAcum {
            ordem_produtos: Vec::new(),
            por_produto: HashMap::new(),
        });
        if let Some(ex) = entry.por_produto.get_mut(&code_norm) {
            if ex.product_description.is_empty() && !desc.trim().is_empty() {
                ex.product_description = desc.trim().to_string();
            }
            if ex.quantity_un <= 0.0 && un > 0.0 {
                ex.quantity_un = un;
            }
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
                    quantity_un: un,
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

        let sql = format!(
            r#"
            SELECT
                TRIM(sm.document_number) AS lote,
                TRIM(COALESCE(sm.item_code, '')) AS product_code,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(sm.item_code), '') AS product_description,
                COALESCE(sm.quantity, 0)::float8 AS quantity_kg,
                COALESCE(sm.date, '') AS mov_date,
                COALESCE(sm.details, '') AS details,
                {laudo_cols}
                p.tipo,
                p.conteudo_valor::float8 AS conteudo_valor,
                p.conteudo_unidade
            FROM stock_movements sm
            LEFT JOIN produtos p ON p.codigo = sm.item_code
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
            let tipo: Option<String> = r.get("tipo");
            let cv: Option<f64> = r.get("conteudo_valor");
            let cu: Option<String> = r.get("conteudo_unidade");
            let (erp_status, un_det) = extrair_detalhes_movimento(&details);
            let un_exp = laudo_un.filter(|v| *v > 0.0).unwrap_or(un_det);
            let un = estimar_unidades(un_exp, kg, tipo.as_deref(), cv, cu.as_deref());
            let data = laudo_data
                .as_deref()
                .and_then(parsear_data_lote)
                .or_else(|| parsear_data_lote(&mov_date));
            adicionar_ao_lote(lote, code, desc, un, kg, data, erp_status);
        }
    }

    // 2. erp_lotes_laudos sem entrada correspondente em stock_movements
    if tem_laudos {
        let not_exists_mov = if tem_movs {
            r#"
              AND NOT EXISTS (
                  SELECT 1 FROM stock_movements sm
                  WHERE sm.item_type = 'produto'
                    AND sm.movement_type = 'entrada'
                    AND TRIM(sm.document_number) = TRIM(ell.lote)
              )
            "#
        } else {
            ""
        };
        let sql = format!(
            r#"
            SELECT
                TRIM(ell.lote) AS lote,
                TRIM(COALESCE(ell.product_code, '')) AS product_code,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(ell.product_code), '') AS product_description,
                COALESCE(ell.unidades, 0)::float8 AS unidades,
                COALESCE(ell.quantidade_kg, 0)::float8 AS quantity_kg,
                COALESCE(ell.data_lote, '') AS data_lote,
                COALESCE(ell.resultado, '') AS resultado,
                p.tipo,
                p.conteudo_valor::float8 AS conteudo_valor,
                p.conteudo_unidade
            FROM erp_lotes_laudos ell
            LEFT JOIN produtos p ON p.codigo = ell.product_code
            WHERE TRIM(COALESCE(ell.lote, '')) != ''
              AND COALESCE(UPPER(TRIM(ell.resultado)), '') != 'RP'
              {not_exists_mov}
            ORDER BY ell.data_lote ASC NULLS LAST, ell.lote ASC
            "#
        );
        let rows = sqlx::query(&sql).fetch_all(&mut *conn).await?;
        for r in rows {
            let lote: String = r.get("lote");
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let un_raw: f64 = r.get("unidades");
            let kg: f64 = r.get("quantity_kg");
            let data_raw: String = r.get("data_lote");
            let resultado: String = r.get("resultado");
            let tipo: Option<String> = r.get("tipo");
            let cv: Option<f64> = r.get("conteudo_valor");
            let cu: Option<String> = r.get("conteudo_unidade");
            let un = estimar_unidades(un_raw, kg, tipo.as_deref(), cv, cu.as_deref());
            let data = parsear_data_lote(&data_raw);
            let status = if !resultado.trim().is_empty() {
                format!("Laudo {}", resultado.trim().to_uppercase())
            } else {
                String::new()
            };
            adicionar_ao_lote(lote, code, desc, un, kg, data, status);
        }
    }

    // 3. producao_planejamento_semanal em aberto (cujo lote_erp não esteja encerrado)
    if tem_plan {
        let not_encerrado_mov = if tem_movs {
            r#"
              AND NOT EXISTS (
                  SELECT 1 FROM stock_movements sm
                  WHERE sm.item_type = 'produto'
                    AND sm.movement_type = 'entrada'
                    AND TRIM(COALESCE(pp.lote_erp, '')) != ''
                    AND TRIM(sm.document_number) = TRIM(pp.lote_erp)
                    AND COALESCE(UPPER(TRIM(substring(sm.details from 'Status:\s*([A-Za-z0-9]+)'))), '') IN ('EA', 'CA', 'FP', 'FI', 'RP')
              )
            "#
        } else {
            ""
        };
        let sql = format!(
            r#"
            SELECT
                COALESCE(NULLIF(TRIM(pp.lote_erp), ''), pp.id) AS lote,
                TRIM(COALESCE(pp.codigo_produto, '')) AS product_code,
                COALESCE(NULLIF(TRIM(p.descricao), ''), NULLIF(TRIM(pp.descricao), ''), TRIM(pp.codigo_produto), '') AS product_description,
                COALESCE(pp.quantidade_planejada, 0)::float8 AS quantity_kg,
                COALESCE(to_char(pp.data_planejada, 'YYYY-MM-DD'), to_char(pp.created_at, 'YYYY-MM-DD')) AS data_plan,
                p.tipo,
                p.conteudo_valor::float8 AS conteudo_valor,
                p.conteudo_unidade
            FROM producao_planejamento_semanal pp
            LEFT JOIN produtos p ON p.codigo = pp.codigo_produto
            WHERE COALESCE(LOWER(TRIM(pp.ordem_status)), '') NOT IN ('cancelado', 'concluido', 'finalizado')
              {not_encerrado_mov}
            "#
        );
        let rows = sqlx::query(&sql).fetch_all(&mut *conn).await?;
        for r in rows {
            let lote: String = r.get("lote");
            let code: String = r.get("product_code");
            let desc: String = r.get("product_description");
            let kg: f64 = r.get("quantity_kg");
            let data_raw: Option<String> = r.get("data_plan");
            let tipo: Option<String> = r.get("tipo");
            let cv: Option<f64> = r.get("conteudo_valor");
            let cu: Option<String> = r.get("conteudo_unidade");
            let un = estimar_unidades(0.0, kg, tipo.as_deref(), cv, cu.as_deref());
            let data = data_raw.as_deref().and_then(parsear_data_lote);
            adicionar_ao_lote(lote, code, desc, un, kg, data, "Planejado".to_string());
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
        let (_, sem_z) = normalizar_numero_lote(&ln);
        ativos_set.insert((ln.trim().to_string(), pc.trim().to_string()));
        if let Some(sz) = sem_z {
            ativos_set.insert((sz, pc.trim().to_string()));
        }
    }

    let hoje = Local::now().date_naive();
    let mut grupos_ordenados: Vec<(bool, Option<NaiveDate>, LoteLookupConferencia)> = Vec::new();

    for (lote_number, mut acum) in lotes_map {
        let (_, lote_sem_zeros) = normalizar_numero_lote(&lote_number);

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

        let mut produtos: Vec<LoteLookupProduto> = Vec::with_capacity(acum.ordem_produtos.len());
        let mut min_date: Option<NaiveDate> = None;
        let mut erp_status_lote = String::new();

        for code in acum.ordem_produtos {
            if let Some(p) = acum.por_produto.remove(&code) {
                if let Some(d) = p.data_lote {
                    min_date = Some(match min_date {
                        Some(prev) => prev.min(d),
                        None => d,
                    });
                }
                if erp_status_lote.is_empty() && !p.erp_status.is_empty() {
                    erp_status_lote = p.erp_status.clone();
                }
                let ja_no_quadro = ativos_set.contains(&(lote_number.clone(), p.product_code.clone()))
                    || lote_sem_zeros
                        .as_ref()
                        .is_some_and(|sz| ativos_set.contains(&(sz.clone(), p.product_code.clone())));
                produtos.push(LoteLookupProduto {
                    product_code: p.product_code,
                    product_description: p.product_description,
                    quantity_un: p.quantity_un,
                    quantity_kg: p.quantity_kg,
                    data_lote: p.data_lote.map(|d| d.format("%Y-%m-%d").to_string()),
                    erp_status: p.erp_status,
                    ja_no_quadro,
                });
            }
        }

        let ja_no_quadro = !produtos.is_empty() && produtos.iter().all(|p| p.ja_no_quadro);
        let item = LoteLookupConferencia {
            lote_number,
            data_lote: min_date.map(|d| d.format("%Y-%m-%d").to_string()),
            dias_atraso: calcular_dias_atraso(min_date, hoje),
            erp_status: erp_status_lote,
            ja_no_quadro,
            produtos,
        };
        grupos_ordenados.push((exact_match, min_date, item));
    }

    grupos_ordenados.sort_by(|(ex_a, da, ga), (ex_b, db, gb)| {
        ex_b.cmp(ex_a)
            .then_with(|| match (da, db) {
                (Some(a), Some(b)) => a.cmp(b),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => Ordering::Equal,
            })
            .then_with(|| ga.lote_number.cmp(&gb.lote_number))
    });

    Ok(grupos_ordenados
        .into_iter()
        .take(limit)
        .map(|(_, _, item)| item)
        .collect())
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
        data_lote: r.get("data_lote"),
        erp_status: r.get("erp_status"),
        status_conferencia: r.get("status_conferencia"),
        motivo: r.get("motivo"),
        quantidade_parcial: r.get("quantidade_parcial"),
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

    let todos_itens: Vec<ConferenciaItem> = rows.iter().map(row_para_item).collect();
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
    fn agrupa_multiproduct_e_ordena_mais_atrasados_primeiro() {
        let hoje = NaiveDate::from_ymd_opt(2026, 12, 9).unwrap();
        let item = |id: i64, lote: &str, prod: &str, data: Option<&str>, st: &str| ConferenciaItem {
            id,
            lote_number: lote.into(),
            product_code: prod.into(),
            product_description: format!("Prod {prod}"),
            quantity_un: 100.0,
            quantity_kg: 50.0,
            data_lote: data.map(str::to_string),
            erp_status: "PG".into(),
            status_conferencia: st.into(),
            motivo: None,
            quantidade_parcial: None,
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

        let lotes_tst = ["TSTCONF1", "TSTCONF2", "TSTCONF_EA", "TSTCONF_FIN"];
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
        sqlx::query("DELETE FROM producao_auditoria WHERE alvo LIKE 'TSTCONF%'")
            .execute(&pool)
            .await
            .unwrap();

        sqlx::query(
            "INSERT INTO erp_lotes_laudos (lote, product_code, data_lote, quantidade_kg, unidades, resultado)
             VALUES ('TSTCONF1', 'ZCONF1', '2026-11-25', 100, 300, 'AP'),
                    ('TSTCONF1', 'ZCONF2', '2026-11-25', 80, 240, 'AP'),
                    ('TSTCONF2', 'ZCONF1', '2026-12-07', 50, 150, 'AG'),
                    ('TSTCONF_EA', 'ZCONF1', '2026-11-20', 40, 120, 'AP'),
                    ('TSTCONF_FIN', 'ZCONF1', '2026-11-21', 40, 120, 'AP')",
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

        // 4. Remover em 2 passos faz soft-delete e permite re-adicionar
        let rem_prev = remover_lote_conferencia(&pool, "TSTCONF1", None, "tester", false).await.unwrap();
        assert!(rem_prev.previa);
        remover_lote_conferencia(&pool, "TSTCONF1", Some("Teste concluído"), "tester", true).await.unwrap();
        let readd = adicionar_lote_conferencia(&pool, "TSTCONF1", "tester", true).await.unwrap();
        assert_eq!(readd.resultado["produtosAdicionados"], 2);

        let audits: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_auditoria WHERE alvo LIKE 'TSTCONF%'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert!(audits >= 5);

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
        sqlx::query("DELETE FROM producao_auditoria WHERE alvo LIKE 'TSTCONF%'")
            .execute(&pool)
            .await
            .unwrap();
    }
}
