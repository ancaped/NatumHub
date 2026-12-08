//! Registro real de eventos das etapas de produção (`producao_etapa_eventos`) e métricas
//! empíricas de lead time (P4), substituindo a antiga presunção de conclusão às 18h.

use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool, Row};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use crate::core::acao::ErroApi;
use crate::handlers::AppState;

#[derive(Debug, Deserialize)]
pub struct MetricasEtapasQuery {
    pub dias: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct EventoEtapaInput<'a> {
    pub lote_number: &'a str,
    pub codigo_produto: Option<&'a str>,
    pub etapa: &'a str,
    pub evento: &'a str,
    pub motivo_codigo: Option<&'a str>,
    pub detalhe: Option<&'a str>,
    pub operador: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct EventoEtapaRow {
    pub lote_key: String,
    pub codigo_produto: Option<String>,
    pub etapa: String,
    pub evento: String,
    pub motivo_codigo: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MotivoEsperaResumo {
    pub motivo: String,
    pub ocorrencias: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MetricaProdutoEtapas {
    pub codigo_produto: String,
    pub lotes_concluidos: usize,
    pub media_horas_total: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MetricasEtapasResponse {
    pub dias: i32,
    pub total_eventos: usize,
    pub total_lotes_com_eventos: usize,
    pub media_horas_pesagem: Option<f64>,
    pub media_horas_producao: Option<f64>,
    pub media_horas_envase: Option<f64>,
    pub media_horas_rotulagem: Option<f64>,
    pub p90_horas_total: Option<f64>,
    pub taxa_espera_pct: f64,
    pub principais_motivos_espera: Vec<MotivoEsperaResumo>,
    pub por_produto: Vec<MetricaProdutoEtapas>,
}

pub fn mapear_evento_etapa(status: &str, tem_motivo: bool) -> &'static str {
    let lower = status.trim().to_lowercase();
    if tem_motivo || lower.contains("espera") {
        "em_espera"
    } else if lower.contains("conclu") || lower.contains("finaliz") {
        "concluiu"
    } else if lower.contains("program") {
        "programado"
    } else if lower.contains("em_") || lower == "ativo" || lower == "pesagem" || lower == "produção" || lower == "envase" || lower == "rotulagem" {
        "iniciou"
    } else {
        "atualizou"
    }
}

pub fn inferir_etapa_de_status(custom_status: &str) -> &'static str {
    let lower = custom_status.trim().to_lowercase();
    if lower.contains("pesag") {
        "pesagem"
    } else if lower.contains("rotul") {
        "rotulagem"
    } else if lower.contains("envas") || lower.contains("liberado") || lower.contains("parcial") {
        "envase"
    } else if lower.contains("finaliz") {
        "ordens"
    } else {
        "producao"
    }
}

fn separar_ids_lote(raw: &str) -> (String, Option<String>, Option<String>) {
    let trimmed = raw.trim();
    let up = trimmed.to_uppercase();
    if up.starts_with("PLAN_") || up.starts_with("PL-") {
        (trimmed.to_string(), Some(trimmed.to_string()), None)
    } else {
        (trimmed.to_string(), None, Some(trimmed.to_string()))
    }
}

/// Registra evento na mesma transação SQL (não falha o fluxo caso planejamento ainda não exista).
pub async fn registrar_evento_conn(
    conn: &mut PgConnection,
    input: &EventoEtapaInput<'_>,
) -> Result<(), sqlx::Error> {
    let (lote_key, mut planning_id, mut lote_erp) = separar_ids_lote(input.lote_number);
    if lote_key.is_empty() {
        return Ok(());
    }

    let mut prod_cod = input
        .codigo_produto
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if planning_id.is_some() && (lote_erp.is_none() || prod_cod.is_none()) {
        if let Ok(Some(r)) = sqlx::query(
            "SELECT NULLIF(TRIM(COALESCE(lote_erp, '')), ''), NULLIF(TRIM(COALESCE(codigo_produto, '')), '')
             FROM producao_planejamento_semanal WHERE id = $1 LIMIT 1",
        )
        .bind(&lote_key)
        .fetch_optional(&mut *conn)
        .await
        {
            if lote_erp.is_none() {
                lote_erp = r.get(0);
            }
            if prod_cod.is_none() {
                prod_cod = r.get(1);
            }
        }
    } else if let Some(ref erp) = lote_erp {
        if let Ok(Some(r)) = sqlx::query(
            "SELECT id, NULLIF(TRIM(COALESCE(codigo_produto, '')), '')
             FROM producao_planejamento_semanal WHERE TRIM(lote_erp) = $1 LIMIT 1",
        )
        .bind(erp)
        .fetch_optional(&mut *conn)
        .await
        {
            planning_id = Some(r.get(0));
            if prod_cod.is_none() {
                prod_cod = r.get(1);
            }
        }
    }

    let chave_canon = lote_erp.clone().unwrap_or(lote_key);
    sqlx::query(
        "INSERT INTO producao_etapa_eventos
            (lote_key, planning_id, lote_erp, codigo_produto, etapa, evento, motivo_codigo, detalhe, operador)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(&chave_canon)
    .bind(&planning_id)
    .bind(&lote_erp)
    .bind(&prod_cod)
    .bind(input.etapa.trim())
    .bind(input.evento.trim())
    .bind(input.motivo_codigo.map(str::trim).filter(|s| !s.is_empty()))
    .bind(input.detalhe.map(str::trim).filter(|s| !s.is_empty()))
    .bind(input.operador.map(str::trim).filter(|s| !s.is_empty()))
    .execute(&mut *conn)
    .await?;

    Ok(())
}

pub async fn registrar_evento_pool(pool: &PgPool, input: &EventoEtapaInput<'_>) {
    if let Ok(mut conn) = pool.acquire().await {
        let _ = registrar_evento_conn(&mut conn, input).await;
    }
}

/// Atualiza eventos antigos gravados como `PLAN_x` quando o planejamento ganha `lote_erp`.
pub async fn backfill_lote_erp_em_eventos(
    conn: &mut PgConnection,
    planning_id: &str,
    lote_erp: &str,
) -> Result<u64, sqlx::Error> {
    let res = sqlx::query(
        "UPDATE producao_etapa_eventos
         SET lote_erp = $2,
             lote_key = $2
         WHERE (planning_id = $1 OR lote_key = $1)
           AND (lote_erp IS NULL OR lote_erp = '')",
    )
    .bind(planning_id.trim())
    .bind(lote_erp.trim())
    .execute(&mut *conn)
    .await?;
    Ok(res.rows_affected())
}

fn arred1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn media_slice(vals: &[f64]) -> Option<f64> {
    if vals.is_empty() {
        None
    } else {
        Some(arred1(vals.iter().sum::<f64>() / vals.len() as f64))
    }
}

pub fn calcular_metricas_de_eventos(dias: i32, eventos: &[EventoEtapaRow]) -> MetricasEtapasResponse {
    let mut por_lote_etapa: HashMap<(&str, &str), Vec<&EventoEtapaRow>> = HashMap::new();
    let mut por_lote_todos: HashMap<&str, Vec<&EventoEtapaRow>> = HashMap::new();
    let mut motivos_count: HashMap<String, usize> = HashMap::new();
    let mut espera_eventos = 0usize;

    for ev in eventos {
        por_lote_etapa
            .entry((ev.lote_key.as_str(), ev.etapa.as_str()))
            .or_default()
            .push(ev);
        por_lote_todos.entry(ev.lote_key.as_str()).or_default().push(ev);
        if ev.evento == "em_espera" {
            espera_eventos += 1;
            let mot = ev
                .motivo_codigo
                .clone()
                .unwrap_or_else(|| "Não informado".to_string());
            *motivos_count.entry(mot).or_insert(0) += 1;
        }
    }

    let mut horas_por_etapa: HashMap<&str, Vec<f64>> = HashMap::new();
    for ((_, etapa), mut list) in por_lote_etapa {
        list.sort_by_key(|e| e.created_at);
        let inicio = list
            .iter()
            .find(|e| matches!(e.evento.as_str(), "iniciou" | "programado" | "atualizou"))
            .map(|e| e.created_at);
        let fim = list
            .iter()
            .rev()
            .find(|e| e.evento == "concluiu")
            .map(|e| e.created_at);
        if let (Some(i), Some(f)) = (inicio, fim) {
            if f >= i {
                let hrs = (f - i).num_seconds() as f64 / 3600.0;
                horas_por_etapa.entry(etapa).or_default().push(hrs);
            }
        }
    }

    let mut totais_lote: Vec<f64> = Vec::new();
    let mut prod_totais: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    for (_lote, mut list) in por_lote_todos {
        list.sort_by_key(|e| e.created_at);
        let primeiro = list.first().map(|e| e.created_at);
        let ultimo_concluiu = list
            .iter()
            .rev()
            .find(|e| e.evento == "concluiu")
            .map(|e| e.created_at);
        if let (Some(a), Some(b)) = (primeiro, ultimo_concluiu) {
            if b > a {
                let hrs = (b - a).num_seconds() as f64 / 3600.0;
                totais_lote.push(hrs);
                if let Some(cod) = list.iter().find_map(|e| e.codigo_produto.clone()) {
                    prod_totais.entry(cod).or_default().push(hrs);
                }
            }
        }
    }

    totais_lote.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p90_horas_total = if totais_lote.is_empty() {
        None
    } else {
        let idx = ((totais_lote.len() as f64 * 0.9).ceil() as usize)
            .saturating_sub(1)
            .min(totais_lote.len() - 1);
        Some(arred1(totais_lote[idx]))
    };

    let taxa_espera_pct = if eventos.is_empty() {
        0.0
    } else {
        arred1((espera_eventos as f64 / eventos.len() as f64) * 100.0)
    };

    let mut principais_motivos_espera: Vec<MotivoEsperaResumo> = motivos_count
        .into_iter()
        .map(|(motivo, ocorrencias)| MotivoEsperaResumo { motivo, ocorrencias })
        .collect();
    principais_motivos_espera.sort_by(|a, b| b.ocorrencias.cmp(&a.ocorrencias).then_with(|| a.motivo.cmp(&b.motivo)));
    principais_motivos_espera.truncate(10);

    let mut por_produto: Vec<MetricaProdutoEtapas> = prod_totais
        .into_iter()
        .map(|(codigo_produto, vals)| MetricaProdutoEtapas {
            codigo_produto,
            lotes_concluidos: vals.len(),
            media_horas_total: arred1(vals.iter().sum::<f64>() / vals.len() as f64),
        })
        .collect();
    por_produto.sort_by(|a, b| {
        b.media_horas_total
            .partial_cmp(&a.media_horas_total)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    por_produto.truncate(30);

    let lotes_unicos: std::collections::HashSet<&str> =
        eventos.iter().map(|e| e.lote_key.as_str()).collect();

    MetricasEtapasResponse {
        dias,
        total_eventos: eventos.len(),
        total_lotes_com_eventos: lotes_unicos.len(),
        media_horas_pesagem: horas_por_etapa.get("pesagem").and_then(|v| media_slice(v)),
        media_horas_producao: horas_por_etapa.get("producao").and_then(|v| media_slice(v)),
        media_horas_envase: horas_por_etapa.get("envase").and_then(|v| media_slice(v)),
        media_horas_rotulagem: horas_por_etapa.get("rotulagem").and_then(|v| media_slice(v)),
        p90_horas_total,
        taxa_espera_pct,
        principais_motivos_espera,
        por_produto,
    }
}

pub async fn carregar_metricas_etapas(
    pool: &PgPool,
    dias: i32,
) -> Result<MetricasEtapasResponse, ErroApi> {
    let dias = dias.clamp(1, 365);
    let rows = sqlx::query(
        "SELECT lote_key, codigo_produto, etapa, evento, motivo_codigo, created_at
         FROM producao_etapa_eventos
         WHERE created_at >= (NOW() - make_interval(days => $1))
         ORDER BY created_at ASC",
    )
    .bind(dias)
    .fetch_all(pool)
    .await?;

    let eventos: Vec<EventoEtapaRow> = rows
        .into_iter()
        .map(|r| EventoEtapaRow {
            lote_key: r.get(0),
            codigo_produto: r.get(1),
            etapa: r.get(2),
            evento: r.get(3),
            motivo_codigo: r.get(4),
            created_at: r.get(5),
        })
        .collect();

    Ok(calcular_metricas_de_eventos(dias, &eventos))
}

/// GET /api/administrativo/acompanhamento-producao/metricas-etapas?dias=60 (P4)
pub async fn get_metricas_etapas(
    State(state): State<Arc<AppState>>,
    Query(q): Query<MetricasEtapasQuery>,
) -> Result<Response, ErroApi> {
    let dias = q.dias.unwrap_or(60);
    let resp = carregar_metricas_etapas(state.db.pool(), dias).await?;
    Ok((
        StatusCode::OK,
        Json(serde_json::to_value(resp).unwrap_or_default()),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    #[test]
    fn metricas_etapas_calculam_medias_p90_e_esperas() {
        let base = DateTime::parse_from_rfc3339("2026-12-01T08:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let eventos = vec![
            EventoEtapaRow {
                lote_key: "L1".into(),
                codigo_produto: Some("1.01.001".into()),
                etapa: "pesagem".into(),
                evento: "iniciou".into(),
                motivo_codigo: None,
                created_at: base,
            },
            EventoEtapaRow {
                lote_key: "L1".into(),
                codigo_produto: Some("1.01.001".into()),
                etapa: "pesagem".into(),
                evento: "concluiu".into(),
                motivo_codigo: None,
                created_at: base + Duration::hours(2),
            },
            EventoEtapaRow {
                lote_key: "L1".into(),
                codigo_produto: Some("1.01.001".into()),
                etapa: "producao".into(),
                evento: "em_espera".into(),
                motivo_codigo: Some("Falta MP".into()),
                created_at: base + Duration::hours(3),
            },
            EventoEtapaRow {
                lote_key: "L1".into(),
                codigo_produto: Some("1.01.001".into()),
                etapa: "producao".into(),
                evento: "concluiu".into(),
                motivo_codigo: None,
                created_at: base + Duration::hours(8),
            },
        ];

        let m = calcular_metricas_de_eventos(60, &eventos);
        assert_eq!(m.total_eventos, 4);
        assert_eq!(m.total_lotes_com_eventos, 1);
        assert_eq!(m.media_horas_pesagem, Some(2.0));
        assert_eq!(m.p90_horas_total, Some(8.0));
        assert!((m.taxa_espera_pct - 25.0).abs() < 0.05);
        assert_eq!(m.principais_motivos_espera[0].motivo, "Falta MP");
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn eventos_etapa_persistem_e_backfill_funciona() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .or_else(|_| std::env::var("DATABASE_URL"))
            .expect("NEXUS_TEST_DATABASE_URL");
        let pool = sqlx::PgPool::connect(&url).await.expect("conectar PostgreSQL");

        sqlx::query("DELETE FROM producao_etapa_eventos WHERE lote_key IN ('PLAN_P4_TEST', '9999P4')")
            .execute(&pool)
            .await
            .expect("limpeza prévia");

        let mut conn = pool.acquire().await.expect("conn");
        registrar_evento_conn(
            &mut conn,
            &EventoEtapaInput {
                lote_number: "PLAN_P4_TEST",
                codigo_produto: Some("1.01.001"),
                etapa: "pesagem",
                evento: "iniciou",
                motivo_codigo: None,
                detalhe: Some("teste p4"),
                operador: Some("Teste"),
            },
        )
        .await
        .expect("registrar evento iniciado");

        let atualizados = backfill_lote_erp_em_eventos(&mut conn, "PLAN_P4_TEST", "9999P4")
            .await
            .expect("backfill");
        assert!(atualizados >= 1);

        let m = carregar_metricas_etapas(&pool, 30)
            .await
            .expect("carregar metricas");
        assert!(m.total_eventos >= 1);

        sqlx::query("DELETE FROM producao_etapa_eventos WHERE lote_key IN ('PLAN_P4_TEST', '9999P4')")
            .execute(&pool)
            .await
            .ok();
    }
}
