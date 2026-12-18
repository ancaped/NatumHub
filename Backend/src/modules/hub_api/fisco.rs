use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
    routing::{delete, get},
    Json, Router,
};
use std::sync::Arc;

use crate::handlers::AppState;
use crate::{FiscoQuimicaPattern, FiscoQuimicaAgent, FiscoQuimicaAnalysis};
use crate::lab_queries::*;
use crate::modules::hub_api::util::{bad_request, db_err, not_found, ok_json, ok_status, with_pool};

async fn get_patterns_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match with_pool(&state, |pool| get_fisco_quimica_patterns_query(pool)).await {
        Ok(v) => ok_json(v).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn save_pattern_handler(State(state): State<Arc<AppState>>, Json(pattern): Json<FiscoQuimicaPattern>) -> impl IntoResponse {
    match with_pool(&state, |pool| save_fisco_quimica_pattern_query(pool, &pattern)).await {
        Ok(()) => ok_status().into_response(),
        Err(e) => e.into_response(),
    }
}

async fn delete_pattern_handler(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
    Path(code): Path<String>,
    axum::extract::Query(m): axum::extract::Query<crate::core::acao::Motivo>,
) -> impl IntoResponse {
    let copia = match crate::core::exclusao::preparar(state.db.pool(), m.motivo.as_deref(), "o padrão do produto", "SELECT to_jsonb(p) || jsonb_build_object('agentesDoProduto', COALESCE((SELECT jsonb_agg(to_jsonb(a)) FROM fisco_quimica_product_agents a WHERE a.product_code = p.product_code), '[]'::jsonb)) FROM fisco_quimica_patterns p WHERE p.product_code = $1", &[&code]).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    match with_pool(&state, |pool| delete_fisco_quimica_pattern_query(pool, &code)).await {
        Ok(()) => {
            copia.registrar(state.db.pool(), &ctx, "fisco_quimica", "excluir_padrao_fisco", "fisco_pattern", &code, "Padrão fisco-químico excluído").await;
            ok_status().into_response()
        }
        Err(e) => e.into_response(),
    }
}

async fn get_agents_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match with_pool(&state, |pool| get_fisco_quimica_agents_query(pool)).await {
        Ok(v) => ok_json(v).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn save_agent_handler(State(state): State<Arc<AppState>>, Json(agent): Json<FiscoQuimicaAgent>) -> impl IntoResponse {
    match with_pool(&state, |pool| save_fisco_quimica_agent_query(pool, &agent)).await {
        Ok(()) => ok_status().into_response(),
        Err(e) => e.into_response(),
    }
}

async fn delete_agent_handler(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
    Path(id): Path<String>,
    axum::extract::Query(m): axum::extract::Query<crate::core::acao::Motivo>,
) -> impl IntoResponse {
    let copia = match crate::core::exclusao::preparar(state.db.pool(), m.motivo.as_deref(), "o agente corretivo", "SELECT to_jsonb(a) FROM fisco_quimica_corrective_agents a WHERE a.id = $1", &[&id]).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    match with_pool(&state, |pool| delete_fisco_quimica_agent_query(pool, &id)).await {
        Ok(()) => {
            copia.registrar(state.db.pool(), &ctx, "fisco_quimica", "excluir_agente_fisco", "fisco_agent", &id, "Agente corretivo excluído").await;
            ok_status().into_response()
        }
        Err(e) => e.into_response(),
    }
}

async fn get_all_fisco_products_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();
    let rows = sqlx::query(
        "SELECT codigo, COALESCE(descricao, ''), tipo, familia, conteudo_valor::float8, conteudo_unidade, validade_meses \
         FROM produtos ORDER BY codigo ASC"
    )
    .fetch_all(pool)
    .await;

    match rows {
        Ok(r) => {
            use sqlx::Row;
            let items: Vec<serde_json::Value> = r
                .into_iter()
                .map(|row| {
                    let codigo: String = row.get(0);
                    let descricao: String = row.get(1);
                    let tipo: Option<String> = row.get(2);
                    let familia: Option<String> = row.get(3);
                    let cv: Option<f64> = row.get(4);
                    let cu: Option<String> = row.get(5);
                    let vm: Option<i32> = row.get(6);
                    serde_json::json!({
                        "codigo": codigo,
                        "descricao": descricao,
                        "tipo": tipo,
                        "familia": familia,
                        "conteudoValor": cv,
                        "conteudoUnidade": cu,
                        "validadeMeses": vm,
                    })
                })
                .collect();
            ok_json(items).into_response()
        }
        Err(e) => (
            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn get_analyses_handler(
    State(state): State<Arc<AppState>>,
    Query(filtro): Query<FiltroAnalisesFisco>,
) -> impl IntoResponse {
    match get_fisco_quimica_analyses_query(state.db.pool().clone(), &filtro).await {
        Ok(v) => ok_json(v).into_response(),
        // data fora do formato é erro de quem chamou; o resto é do banco
        Err(e) if e.starts_with('`') => bad_request(e).into_response(),
        Err(e) => db_err(e).into_response(),
    }
}

#[derive(Debug, serde::Deserialize)]
struct SalvarAnaliseQuery {
    /// `?editar=true` atualiza um laudo existente; sem isso a rota só cria.
    editar: Option<bool>,
}

async fn save_analysis_handler(
    State(state): State<Arc<AppState>>,
    Query(q): Query<SalvarAnaliseQuery>,
    Json(analysis): Json<FiscoQuimicaAnalysis>,
) -> impl IntoResponse {
    let editar = q.editar.unwrap_or(false);
    match save_fisco_quimica_analysis_query(state.db.pool().clone(), &analysis, editar).await {
        Ok(gravada) => ok_json(serde_json::json!({
            "status": "success",
            "id": gravada.id,
            "analise": gravada,
        }))
        .into_response(),
        Err(ErroGravarAnalise::Invalida(m)) => bad_request(m).into_response(),
        Err(ErroGravarAnalise::Conflito(m)) => (
            axum::http::StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": m })),
        )
            .into_response(),
        Err(ErroGravarAnalise::NaoEncontrada(m)) => not_found(m).into_response(),
        Err(ErroGravarAnalise::Banco(m)) => db_err(m).into_response(),
    }
}

/// Serviço de "Excluir laudo fisco-químico": exclusão direta (sem prévia), então o motivo é sempre obrigatório.
/// A cópia do laudo apagado vai para a auditoria (`hub_audit_events.before_json`) junto com o motivo.
pub async fn excluir_analise_fisco(
    pool: &sqlx::PgPool,
    ctx: &crate::modules::geral::auth::models::AuthContext,
    id: &str,
    motivo: Option<&str>,
) -> Result<(), crate::core::acao::ErroApi> {
    use crate::core::acao::{exigir_motivo, ErroApi};
    let motivo = exigir_motivo(true, motivo, "o laudo fisco-químico")?;
    let mut tx = pool.begin().await?;
    let copia: Option<serde_json::Value> = sqlx::query_scalar("SELECT to_jsonb(t) FROM fisco_quimica_analyses t WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    let copia = copia.ok_or_else(|| ErroApi::nao_encontrado("Laudo não encontrado."))?;
    sqlx::query("DELETE FROM fisco_quimica_analyses WHERE id = $1").bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    crate::modules::geral::audit::record_domain(
        pool,
        Some(ctx),
        "fisco_quimica",
        "excluir_analise_fisco",
        "fisco_quimica_analysis",
        id,
        &format!("Laudo fisco-químico {id} excluído: {motivo}"),
        Some(serde_json::json!({ "motivo": motivo, "copia": copia })),
        None,
    )
    .await;
    Ok(())
}

async fn delete_analysis_handler(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
    Path(id): Path<String>,
    Query(m): Query<crate::core::acao::Motivo>,
) -> impl IntoResponse {
    match excluir_analise_fisco(state.db.pool(), &ctx, &id, m.motivo.as_deref()).await {
        Ok(()) => ok_status().into_response(),
        Err(e) => e.into_response(),
    }
}

async fn get_config_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match with_pool(&state, |pool| get_fisco_config_query(pool)).await {
        Ok(v) => ok_json(v).into_response(),
        Err(e) => e.into_response(),
    }
}

async fn save_config_handler(State(state): State<Arc<AppState>>, Json(config): Json<serde_json::Value>) -> impl IntoResponse {
    match with_pool(&state, |pool| save_config_fisco_query(pool, &config)).await {
        Ok(()) => ok_status().into_response(),
        Err(e) => e.into_response(),
    }
}

#[derive(Debug, serde::Deserialize)]
pub struct ErpLotesQuery {
    pub search: Option<String>,
    pub status_laudo: Option<String>,
    pub status_erp: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub page: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, serde::Serialize)]
pub struct FiscoErpLoteItem {
    pub lote: String,
    pub product_code: String,
    pub product_name: String,
    pub qty_kg: f64,
    pub date_erp: String,
    pub status_erp: String,
    pub fabricated_by: String,
    pub authorized_by: String,
    pub unidades: f64,
    pub qtde_cx: i32,
    pub d_pesado: Option<String>,
    pub d_envase: Option<String>,
    pub ph_erp: Option<f64>,
    pub viscosidade_erp: Option<f64>,
    pub densidade_erp: Option<f64>,
    pub viscosidade_24h_erp: Option<f64>,
    pub responsavel_cq_erp: Option<String>,
    pub resultado_cq_erp: Option<String>,
    pub data_inspecao_erp: Option<String>,
    pub observacoes_erp: Option<String>,
    pub has_laudo_erp: bool,
    pub has_laudo_hub: bool,
    pub has_laudo: bool,
    pub laudo_id: Option<String>,
    pub laudo_date: Option<String>,
    pub technician: Option<String>,
    pub ph_measured: Option<f64>,
    pub viscosity_measured: Option<f64>,
    pub density_measured: Option<f64>,
    pub fraction_weight: Option<f64>,
    pub has_adjustment: Option<bool>,
}

#[derive(Debug, serde::Serialize)]
pub struct FiscoErpLoteInsumo {
    pub item_code: String,
    pub item_description: String,
    pub unit: Option<String>,
    pub quantity: f64,
    pub date: String,
    pub user: Option<String>,
    pub justificativa: Option<String>,
}

async fn get_erp_lotes_handler(
    State(state): State<Arc<AppState>>,
    axum::extract::Query(params): axum::extract::Query<ErpLotesQuery>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let page = params.page.unwrap_or(1).max(1);
    let limit = params.limit.unwrap_or(50).clamp(1, 500);
    let offset = (page - 1) * limit;

    let search_term = params.search.as_deref().unwrap_or("").trim().to_lowercase();
    let status_laudo = params.status_laudo.as_deref().unwrap_or("ALL").to_lowercase();
    let date_from = params.date_from.as_deref().unwrap_or("").trim();
    let date_to = params.date_to.as_deref().unwrap_or("").trim();

    // 1. Stats query across all lotes
    let stats = {
        let mut sqb = sqlx::QueryBuilder::new(
            r#"
            SELECT 
                COUNT(*) AS total_lotes,
                COUNT(CASE WHEN (el.ph IS NOT NULL OR el.viscosidade IS NOT NULL OR el.densidade IS NOT NULL OR el.resultado IS NOT NULL) THEN 1 END) AS com_laudo_erp,
                COUNT(CASE WHEN (el.ph IS NULL AND el.viscosidade IS NULL AND el.densidade IS NULL AND el.resultado IS NULL) THEN 1 END) AS sem_laudo_erp,
                COUNT(fqa.id) AS com_laudo_hub,
                COALESCE(SUM(el.quantidade_kg), 0)::float8 AS total_kg
            FROM erp_lotes_laudos el
            LEFT JOIN LATERAL (
                SELECT id FROM fisco_quimica_analyses
                WHERE batch = el.lote OR batch = TRIM(el.lote)
                LIMIT 1
            ) fqa ON true
            WHERE 1=1
            "#
        );
        if !date_from.is_empty() {
            sqb.push(" AND el.data_lote >= ");
            sqb.push_bind(date_from);
        }
        if !date_to.is_empty() {
            sqb.push(" AND el.data_lote <= ");
            sqb.push_bind(date_to);
        }
        let row = sqb.build().fetch_optional(pool).await.ok().flatten();
        if let Some(r) = row {
            use sqlx::Row;
            let total_lotes: i64 = r.get(0);
            let com_laudo_erp: i64 = r.get(1);
            let sem_laudo_erp: i64 = r.get(2);
            let com_laudo_hub: i64 = r.get(3);
            let total_kg: f64 = r.get(4);
            serde_json::json!({
                "total_lotes": total_lotes,
                "com_laudo_erp": com_laudo_erp,
                "sem_laudo_erp": sem_laudo_erp,
                "com_laudo_hub": com_laudo_hub,
                "com_laudo": com_laudo_erp,
                "sem_laudo": sem_laudo_erp,
                "total_kg": total_kg
            })
        } else {
            serde_json::json!({
                "total_lotes": 0,
                "com_laudo_erp": 0,
                "sem_laudo_erp": 0,
                "com_laudo_hub": 0,
                "com_laudo": 0,
                "sem_laudo": 0,
                "total_kg": 0.0
            })
        }
    };

    // 2. Count query for current filters
    let mut cqb = sqlx::QueryBuilder::new(
        r#"
        SELECT COUNT(*)
        FROM erp_lotes_laudos el
        LEFT JOIN produtos p ON el.product_code = p.codigo
        LEFT JOIN LATERAL (
            SELECT * FROM fisco_quimica_analyses
            WHERE batch = el.lote OR batch = TRIM(el.lote)
            ORDER BY (TRIM(product_code) = TRIM(el.product_code)) DESC, created_at DESC NULLS LAST
            LIMIT 1
        ) fqa ON true
        WHERE 1=1
        "#
    );

    if !search_term.is_empty() {
        let like = format!("%{}%", search_term);
        cqb.push(" AND (LOWER(el.lote) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(el.product_code) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(COALESCE(p.descricao, '')) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(COALESCE(el.fabricado_por, '')) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(COALESCE(el.autorizado_por, '')) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(COALESCE(el.responsavel, '')) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(COALESCE(el.resultado, '')) LIKE ");
        cqb.push_bind(like.clone());
        cqb.push(" OR LOWER(COALESCE(el.observacoes, '')) LIKE ");
        cqb.push_bind(like);
        cqb.push(")");
    }

    if status_laudo == "com_laudo_erp" || status_laudo == "com_laudo" {
        cqb.push(" AND (el.ph IS NOT NULL OR el.viscosidade IS NOT NULL OR el.densidade IS NOT NULL OR el.resultado IS NOT NULL)");
    } else if status_laudo == "sem_laudo_erp" || status_laudo == "sem_laudo" {
        cqb.push(" AND (el.ph IS NULL AND el.viscosidade IS NULL AND el.densidade IS NULL AND el.resultado IS NULL)");
    } else if status_laudo == "com_laudo_hub" {
        cqb.push(" AND fqa.id IS NOT NULL");
    } else if status_laudo == "sem_laudo_hub" {
        cqb.push(" AND fqa.id IS NULL");
    }

    if !date_from.is_empty() {
        cqb.push(" AND el.data_lote >= ");
        cqb.push_bind(date_from);
    }

    if !date_to.is_empty() {
        cqb.push(" AND el.data_lote <= ");
        cqb.push_bind(date_to);
    }

    let total: i64 = match cqb.build_query_scalar::<i64>().fetch_one(pool).await {
        Ok(t) => t,
        Err(_) => 0,
    };

    // 3. Data query
    let mut dqb = sqlx::QueryBuilder::new(
        r#"
        SELECT 
            el.lote,
            el.product_code,
            COALESCE(p.descricao, '') AS product_name,
            el.quantidade_kg::float8 AS qty_kg,
            COALESCE(el.data_lote, '') AS date_erp,
            COALESCE(el.fabricado_por, '') AS fabricated_by,
            COALESCE(el.autorizado_por, '') AS authorized_by,
            el.unidades::float8 AS unidades,
            el.data_pesado,
            el.data_envase,
            el.ph::float8 AS ph_erp,
            el.viscosidade::float8 AS viscosidade_erp,
            el.densidade::float8 AS densidade_erp,
            el.viscosidade_24h::float8 AS viscosidade_24h_erp,
            el.responsavel AS responsavel_cq_erp,
            el.resultado AS resultado_cq_erp,
            el.data_inspecao AS data_inspecao_erp,
            el.observacoes AS observacoes_erp,
            (el.ph IS NOT NULL OR el.viscosidade IS NOT NULL OR el.densidade IS NOT NULL OR el.resultado IS NOT NULL) AS has_laudo_erp,
            (fqa.id IS NOT NULL) AS has_laudo_hub,
            fqa.id AS laudo_id,
            fqa.analysis_date,
            fqa.technician,
            fqa.ph_measured::float8,
            fqa.viscosity_measured::float8,
            fqa.density_measured::float8,
            fqa.fraction_weight::float8,
            fqa.has_adjustment,
            COALESCE(p.qtde_cx, 0) AS qtde_cx
        FROM erp_lotes_laudos el
        LEFT JOIN produtos p ON el.product_code = p.codigo
        LEFT JOIN LATERAL (
            SELECT * FROM fisco_quimica_analyses
            WHERE batch = el.lote OR batch = TRIM(el.lote)
            ORDER BY (TRIM(product_code) = TRIM(el.product_code)) DESC, created_at DESC NULLS LAST
            LIMIT 1
        ) fqa ON true
        WHERE 1=1
        "#
    );

    if !search_term.is_empty() {
        let like = format!("%{}%", search_term);
        dqb.push(" AND (LOWER(el.lote) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(el.product_code) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(COALESCE(p.descricao, '')) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(COALESCE(el.fabricado_por, '')) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(COALESCE(el.autorizado_por, '')) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(COALESCE(el.responsavel, '')) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(COALESCE(el.resultado, '')) LIKE ");
        dqb.push_bind(like.clone());
        dqb.push(" OR LOWER(COALESCE(el.observacoes, '')) LIKE ");
        dqb.push_bind(like);
        dqb.push(")");
    }

    if status_laudo == "com_laudo_erp" || status_laudo == "com_laudo" {
        dqb.push(" AND (el.ph IS NOT NULL OR el.viscosidade IS NOT NULL OR el.densidade IS NOT NULL OR el.resultado IS NOT NULL)");
    } else if status_laudo == "sem_laudo_erp" || status_laudo == "sem_laudo" {
        dqb.push(" AND (el.ph IS NULL AND el.viscosidade IS NULL AND el.densidade IS NULL AND el.resultado IS NULL)");
    } else if status_laudo == "com_laudo_hub" {
        dqb.push(" AND fqa.id IS NOT NULL");
    } else if status_laudo == "sem_laudo_hub" {
        dqb.push(" AND fqa.id IS NULL");
    }

    if !date_from.is_empty() {
        dqb.push(" AND el.data_lote >= ");
        dqb.push_bind(date_from);
    }

    if !date_to.is_empty() {
        dqb.push(" AND el.data_lote <= ");
        dqb.push_bind(date_to);
    }

    dqb.push(" ORDER BY el.data_lote DESC, el.lote DESC");
    dqb.push(format!(" LIMIT {} OFFSET {}", limit, offset));

    let rows = match dqb.build().fetch_all(pool).await {
        Ok(r) => r,
        Err(e) => {
            return (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    use sqlx::Row;
    let mut items = Vec::new();
    for row in rows {
        let has_laudo_erp: bool = row.get(18);
        let has_laudo_hub: bool = row.get(19);
        let laudo_id: Option<String> = row.get(20);
        let has_adj_int: Option<i32> = row.get(27);

        items.push(FiscoErpLoteItem {
            lote: row.get(0),
            product_code: row.get(1),
            product_name: row.get(2),
            qty_kg: row.get(3),
            date_erp: row.get(4),
            status_erp: row.get::<Option<String>, _>(15).unwrap_or_else(|| "AP".to_string()),
            fabricated_by: row.get(5),
            authorized_by: row.get(6),
            unidades: row.get(7),
            d_pesado: row.get(8),
            d_envase: row.get(9),
            ph_erp: row.get(10),
            viscosidade_erp: row.get(11),
            densidade_erp: row.get(12),
            viscosidade_24h_erp: row.get(13),
            responsavel_cq_erp: row.get(14),
            resultado_cq_erp: row.get(15),
            data_inspecao_erp: row.get(16),
            observacoes_erp: row.get(17),
            has_laudo_erp,
            has_laudo_hub,
            has_laudo: has_laudo_erp || has_laudo_hub,
            laudo_id,
            laudo_date: row.get(21),
            technician: row.get(22),
            ph_measured: row.get(23),
            viscosity_measured: row.get(24),
            density_measured: row.get(25),
            fraction_weight: row.get(26),
            has_adjustment: has_adj_int.map(|v| v == 1),
            qtde_cx: row.get(28),
        });
    }

    let total_pages = (total + limit - 1) / limit;

    (
        axum::http::StatusCode::OK,
        Json(serde_json::json!({
            "items": items,
            "total": total,
            "page": page,
            "limit": limit,
            "total_pages": total_pages,
            "stats": stats
        })),
    )
        .into_response()
}

async fn get_erp_lote_insumos_handler(
    State(state): State<Arc<AppState>>,
    Path(lote): Path<String>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let rows = match sqlx::query(
        r#"
        SELECT 
            sm.item_code,
            COALESCE(i.description, p.descricao, '') AS item_description,
            i.unit,
            sm.quantity::float8 AS quantity,
            sm.date,
            COALESCE(sm.details, '') AS details
        FROM stock_movements sm
        LEFT JOIN items i ON sm.item_code = i.code
        LEFT JOIN produtos p ON sm.item_code = p.codigo
        WHERE sm.document_number = $1 AND sm.item_type = 'insumo'
        ORDER BY sm.quantity DESC
        "#
    )
    .bind(&lote)
    .fetch_all(pool)
    .await
    {
        Ok(r) => r,
        Err(e) => {
            return (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    use sqlx::Row;
    let mut insumos = Vec::new();
    for row in rows {
        let details: String = row.get(5);
        let mut user: Option<String> = None;
        let mut justificativa: Option<String> = None;

        for part in details.split('|') {
            let part = part.trim();
            if part.starts_with("Usuário:") || part.starts_with("Usuario:") {
                let u = part
                    .trim_start_matches("Usuário:")
                    .trim_start_matches("Usuario:")
                    .trim();
                if !u.is_empty() {
                    user = Some(u.to_string());
                }
            } else if part.starts_with("Justificativa:") {
                let j = part.trim_start_matches("Justificativa:").trim();
                if !j.is_empty() {
                    justificativa = Some(j.to_string());
                }
            }
        }

        insumos.push(FiscoErpLoteInsumo {
            item_code: row.get(0),
            item_description: row.get(1),
            unit: row.get(2),
            quantity: row.get(3),
            date: row.get(4),
            user,
            justificativa,
        });
    }

    (
        axum::http::StatusCode::OK,
        Json(insumos),
    )
        .into_response()
}

#[derive(serde::Deserialize)]
struct PushToErpRequest {
    analysis_ids: Option<Vec<String>>,
    #[allow(dead_code)]
    all_pending: Option<bool>,
    /// Sem `confirmar=true` só devolve a prévia (nada é gravado no ERP).
    #[serde(default)]
    confirmar: bool,
}

#[derive(serde::Deserialize)]
struct ToggleCorrectiveBaixaRequest {
    week_key: String,
    is_baixa: bool,
    observacoes: Option<String>,
    /// Sem `confirmar=true` só devolve a prévia (nada é gravado).
    #[serde(default)]
    confirmar: bool,
}

#[derive(serde::Serialize, Clone)]
struct CorrectiveBatchItem {
    analysis_id: String,
    batch: String,
    product_code: String,
    product_name: String,
    analysis_date: String,
    agent_name: String,
    agent_category: String,
    trial_qty_g_per_l: Option<f64>,
    batch_size_kg: Option<f64>,
    total_agent_kg: f64,
    notes: Option<String>,
}

#[derive(serde::Serialize)]
struct CorrectiveWeekSummary {
    week_key: String,
    label: String,
    year: i32,
    week_num: u32,
    is_baixa_realizada: bool,
    baixa_data: Option<String>,
    baixa_usuario: Option<String>,
    observacoes: Option<String>,
    total_agents_kg: f64,
    agent_totals: std::collections::HashMap<String, f64>,
    items: Vec<CorrectiveBatchItem>,
}

/// Serviço "Lançar laudos no ERP": grava pH, viscosidade, densidade e responsáveis no cadastro do lote (SQL Server).
/// Sem `confirmar` só devolve a prévia (quais lotes seriam atualizados) e não conecta no ERP; com `confirmar` grava e
/// registra na auditoria quem lançou. `ids` vazio = todos os laudos ainda não lançados.
pub async fn lancar_laudos_no_erp(
    pool: &sqlx::PgPool,
    ctx: &crate::modules::geral::auth::models::AuthContext,
    ids: Option<Vec<String>>,
    confirmar: bool,
) -> Result<serde_json::Value, crate::core::acao::ErroApi> {
    use sqlx::Row;

    let rows = if let Some(ids) = ids.filter(|ids| !ids.is_empty()) {
        sqlx::query(
            "SELECT id, product_code, batch, ph_measured, viscosity_measured, density_measured, fabricated_by, authorized_by, technician
             FROM fisco_quimica_analyses
             WHERE id = ANY($1)"
        )
        .bind(&ids)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query(
            "SELECT id, product_code, batch, ph_measured, viscosity_measured, density_measured, fabricated_by, authorized_by, technician
             FROM fisco_quimica_analyses
             WHERE (synced_to_erp IS FALSE OR synced_to_erp IS NULL)
               AND batch IS NOT NULL AND batch <> ''"
        )
        .fetch_all(pool)
        .await?
    };

    let lotes: Vec<String> = rows.iter().map(|r| r.get::<String, _>(2)).collect();
    if rows.is_empty() || !confirmar {
        let ponte_ativa = crate::integrations::dgi::client::escrita_fisco_habilitada(pool).await;
        return Ok(serde_json::json!({
            "success": true,
            "previa": !confirmar,
            "acao": "lancar_laudos_no_erp",
            "qtd": rows.len(),
            "lotes": lotes,
            "updated_count": 0,
            "ponteDgiAtiva": ponte_ativa,
            "message": if rows.is_empty() { "Nenhum laudo pendente para lançar no ERP." } else { "Prévia: nada foi gravado no ERP." },
            "confirmar": if rows.is_empty() { serde_json::Value::Null } else { serde_json::json!("repita com confirmar=true para gravar") },
        }));
    }

    let laudos: Vec<crate::integrations::dgi::contrato::LaudoQualidadeNexus> = rows
        .into_iter()
        .map(|row| crate::integrations::dgi::contrato::LaudoQualidadeNexus {
            analysis_id: row.get(0),
            batch: row.get(2),
            ph: row.get(3),
            viscosidade: row.get(4),
            densidade: row.get(5),
            fabricado_por: row.get::<Option<String>, _>(6).unwrap_or_default(),
            autorizado_por: row.get::<Option<String>, _>(7).unwrap_or_default(),
            responsavel: row.get::<Option<String>, _>(8).unwrap_or_default(),
        })
        .collect();

    let res = crate::integrations::dgi::outbox::despachar_laudos(pool, &laudos).await?;
    let updated_count = res.updated_count;
    let queued_count = res.queued_count;
    let outbox_ids = res.outbox_ids;
    let error_messages = res.errors;

    crate::modules::geral::audit::record_domain(
        pool,
        Some(ctx),
        "fisco_quimica",
        "lancar_laudos_no_erp",
        "fisco_quimica_analysis",
        &format!("{} laudo(s)", updated_count + queued_count),
        &format!(
            "{updated_count} laudo(s) fisco-químico(s) lançado(s) no ERP e {queued_count} enfileirado(s) na outbox DGI (lotes: {})",
            lotes.join(", ")
        ),
        None,
        Some(serde_json::json!({
            "lotes": lotes,
            "lancados": updated_count,
            "enfileirados": queued_count,
            "outboxIds": outbox_ids,
            "erros": error_messages,
        })),
    )
    .await;

    Ok(serde_json::json!({
        "success": true,
        "previa": false,
        "updated_count": updated_count,
        "queued_count": queued_count,
        "enfileirado": queued_count > 0,
        "outbox_ids": outbox_ids,
        "errors": error_messages,
    }))
}

async fn push_to_erp_handler(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
    Json(payload): Json<PushToErpRequest>,
) -> impl IntoResponse {
    match lancar_laudos_no_erp(state.db.pool(), &ctx, payload.analysis_ids, payload.confirmar).await {
        Ok(v) => ok_json(v).into_response(),
        Err(e) => e.into_response(),
    }
}

fn parse_ph_adjustment(notes: &str) -> Option<(String, f64)> {
    let start = notes.find("[Ajuste de pH: ")?;
    let rest = &notes[start + 15..];
    let end = rest.find(']')?;
    let body = &rest[..end];
    let mut name = String::new();
    let mut total = 0.0;
    for part in body.split('|') {
        let part = part.trim();
        let lower = part.to_lowercase();
        if lower.starts_with("total:") {
            let num = lower
                .trim_start_matches("total:")
                .trim()
                .trim_end_matches("kg")
                .trim()
                .replace(',', ".");
            total = num.parse().unwrap_or(0.0);
        } else if name.is_empty()
            && !lower.starts_with("dose")
            && !lower.starts_with("ph ")
            && !lower.starts_with("ph:")
        {
            name = part.to_string();
        }
    }
    if name.is_empty() || total <= 0.0 {
        return None;
    }
    Some((name, total))
}

async fn get_corrective_batches_handler(
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let week_rows = sqlx::query(
        "SELECT week_key, year, week_num, month_name, is_baixa_realizada, to_char(baixa_data, 'YYYY-MM-DD HH24:MI:SS'), baixa_usuario, observacoes FROM fisco_quimica_corrective_weeks"
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    use sqlx::Row;
    let mut weeks_map = std::collections::HashMap::new();
    for r in week_rows {
        let key: String = r.get(0);
        let is_baixa: bool = r.get(4);
        let b_data: Option<String> = r.get(5);
        let b_user: Option<String> = r.get(6);
        let obs: Option<String> = r.get(7);
        weeks_map.insert(key, (is_baixa, b_data, b_user, obs));
    }

    let analyses_rows = sqlx::query(
        r#"
        SELECT 
            fa.id,
            fa.batch,
            fa.product_code,
            fa.product_name,
            fa.analysis_date,
            COALESCE(ag.name, fa.corrective_agent_id, 'Agente Corretivo') AS agent_name,
            COALESCE(ag.category, 'VISCOSIDADE') AS agent_category,
            fa.agent_qty_per_liter,
            fa.batch_size,
            COALESCE(fa.total_agent_required, 0) AS total_agent_required,
            fa.notes,
            fa.has_adjustment
        FROM fisco_quimica_analyses fa
        LEFT JOIN fisco_quimica_corrective_agents ag ON fa.corrective_agent_id = ag.id
        WHERE fa.has_adjustment = 1 
           OR fa.corrective_agent_id IS NOT NULL 
           OR fa.total_agent_required > 0 
           OR fa.notes LIKE '%[Ajuste de pH:%'
        ORDER BY fa.analysis_date DESC
        "#
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    use chrono::Datelike;
    let mut groups: std::collections::BTreeMap<String, CorrectiveWeekSummary> = std::collections::BTreeMap::new();

    for row in analyses_rows {
        let id: String = row.get(0);
        let batch: String = row.get(1);
        let prod_code: String = row.get(2);
        let prod_name: String = row.get(3);
        let date_str: String = row.get(4);
        let mut agent_name: String = row.get(5);
        let agent_cat: String = row.get(6);
        let dose_per_l: Option<f64> = row.get(7);
        let batch_size: Option<f64> = row.get(8);
        let mut total_kg: f64 = row.get(9);
        let notes: Option<String> = row.get(10);

        if total_kg <= 0.0 {
            if let (Some(d), Some(bs)) = (dose_per_l, batch_size) {
                if bs > 0.0 && d > 0.0 {
                    total_kg = (d * bs) / 1000.0;
                }
            }
        }

        let mut extra_ph: Option<(String, f64)> = None;
        if let Some(ref n) = notes {
            if let Some((ph_name, ph_kg)) = parse_ph_adjustment(n) {
                if agent_name == "Agente Corretivo" || agent_name == ph_name || total_kg <= 0.0 {
                    agent_name = ph_name;
                    if total_kg <= 0.0 {
                        total_kg = ph_kg;
                    }
                } else if ph_kg > 0.0 {
                    extra_ph = Some((ph_name, ph_kg));
                }
            }
        }

        let clean_date = date_str.split(' ').next().unwrap_or(&date_str).split('T').next().unwrap_or(&date_str);
        let parsed_date = chrono::NaiveDate::parse_from_str(clean_date, "%Y-%m-%d")
            .unwrap_or_else(|_| chrono::Utc::now().date_naive());

        let iso_year = parsed_date.iso_week().year();
        let iso_week = parsed_date.iso_week().week();
        let week_key = format!("{}-W{:02}", iso_year, iso_week);

        let month_num = parsed_date.month();
        let month_names = [
            "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
            "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
        ];
        let month_label = month_names.get((month_num as usize).saturating_sub(1)).unwrap_or(&"Mês");
        let label = format!("{} / {} — Semana {}", month_label, iso_year, iso_week);

        let ph_item = extra_ph.as_ref().map(|(ph_name, ph_kg)| CorrectiveBatchItem {
            analysis_id: id.clone(),
            batch: batch.clone(),
            product_code: prod_code.clone(),
            product_name: prod_name.clone(),
            analysis_date: date_str.clone(),
            agent_name: ph_name.clone(),
            agent_category: "PH".to_string(),
            trial_qty_g_per_l: None,
            batch_size_kg: batch_size,
            total_agent_kg: *ph_kg,
            notes: notes.clone(),
        });

        let item = CorrectiveBatchItem {
            analysis_id: id,
            batch,
            product_code: prod_code,
            product_name: prod_name,
            analysis_date: date_str,
            agent_name: agent_name.clone(),
            agent_category: agent_cat,
            trial_qty_g_per_l: dose_per_l,
            batch_size_kg: batch_size,
            total_agent_kg: total_kg,
            notes,
        };

        let summary = groups.entry(week_key.clone()).or_insert_with(|| {
            let (is_b, b_d, b_u, obs) = weeks_map.get(&week_key).cloned().unwrap_or((false, None, None, None));
            CorrectiveWeekSummary {
                week_key: week_key.clone(),
                label,
                year: iso_year,
                week_num: iso_week,
                is_baixa_realizada: is_b,
                baixa_data: b_d,
                baixa_usuario: b_u,
                observacoes: obs,
                total_agents_kg: 0.0,
                agent_totals: std::collections::HashMap::new(),
                items: Vec::new(),
            }
        });

        summary.total_agents_kg += total_kg;
        *summary.agent_totals.entry(agent_name).or_insert(0.0) += total_kg;
        summary.items.push(item);
        if let Some(ph) = ph_item {
            let ph_name = ph.agent_name.clone();
            let ph_kg = ph.total_agent_kg;
            summary.total_agents_kg += ph_kg;
            *summary.agent_totals.entry(ph_name).or_insert(0.0) += ph_kg;
            summary.items.push(ph);
        }
    }

    let result: Vec<CorrectiveWeekSummary> = groups.into_values().rev().collect();
    (axum::http::StatusCode::OK, Json(result)).into_response()
}

/// Serviço "Baixa semanal dos corretivos": marca (ou reabre) a semana como baixada no ERP. O usuário é o da sessão.
/// Sem `confirmar` só devolve a prévia; com `confirmar` grava e registra na auditoria.
pub async fn alternar_baixa_corretivos(
    pool: &sqlx::PgPool,
    ctx: &crate::modules::geral::auth::models::AuthContext,
    week_key: &str,
    is_baixa: bool,
    observacoes: Option<String>,
    confirmar: bool,
) -> Result<serde_json::Value, crate::core::acao::ErroApi> {
    use crate::core::acao::ErroApi;
    let parts: Vec<&str> = week_key.split("-W").collect();
    let year: i32 = parts.first().and_then(|s| s.parse().ok()).ok_or_else(|| ErroApi::invalido("Semana inválida (use AAAA-Wnn)."))?;
    let week_num: i32 = parts.get(1).and_then(|s| s.parse().ok()).ok_or_else(|| ErroApi::invalido("Semana inválida (use AAAA-Wnn)."))?;

    let antes: Option<bool> = sqlx::query_scalar("SELECT is_baixa_realizada FROM fisco_quimica_corrective_weeks WHERE week_key = $1")
        .bind(week_key)
        .fetch_optional(pool)
        .await?;
    let antes = antes.unwrap_or(false);
    if !confirmar {
        return Ok(serde_json::json!({
            "success": true,
            "previa": true,
            "acao": "alternar_baixa_corretivos",
            "semana": week_key,
            "de": if antes { "baixada" } else { "pendente" },
            "para": if is_baixa { "baixada" } else { "pendente" },
            "confirmar": "repita com confirmar=true para gravar",
        }));
    }

    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO fisco_quimica_corrective_weeks (week_key, year, week_num, is_baixa_realizada, baixa_data, baixa_usuario, observacoes, updated_at)
        VALUES ($1, $2, $3, $4, CASE WHEN $4 THEN NOW() ELSE NULL END, $5, $6, NOW())
        ON CONFLICT (week_key) DO UPDATE SET
            is_baixa_realizada = EXCLUDED.is_baixa_realizada,
            baixa_data = EXCLUDED.baixa_data,
            baixa_usuario = EXCLUDED.baixa_usuario,
            observacoes = EXCLUDED.observacoes,
            updated_at = NOW()
        "#
    )
    .bind(week_key)
    .bind(year)
    .bind(week_num)
    .bind(is_baixa)
    .bind(&ctx.display_name)
    .bind(observacoes)
    .execute(&mut *tx)
    .await?;

    let prefixo_corr = format!("CORR:{week_key}:%");
    if is_baixa {
        use sqlx::Row;
        let corr_rows = sqlx::query(
            r#"
            SELECT
                COALESCE(
                    NULLIF(TRIM(ag.item_code), ''),
                    (SELECT i.code FROM items i WHERE LOWER(TRIM(i.description)) = LOWER(TRIM(ag.name)) LIMIT 1)
                ) AS item_code,
                COALESCE(SUM(COALESCE(fa.total_agent_required, 0.0)), 0.0)::float8 AS total_kg
            FROM fisco_quimica_analyses fa
            LEFT JOIN fisco_quimica_corrective_agents ag ON fa.corrective_agent_id = ag.id
            WHERE (fa.has_adjustment = 1 OR fa.corrective_agent_id IS NOT NULL OR fa.total_agent_required > 0)
              AND fa.analysis_date ~ '^\d{4}-\d{2}-\d{2}'
              AND to_char(LEFT(fa.analysis_date, 10)::date, 'IYYY-"W"IW') = $1
            GROUP BY 1
            "#,
        )
        .bind(week_key)
        .fetch_all(&mut *tx)
        .await?;

        let hoje = chrono::Local::now().format("%Y-%m-%d").to_string();
        for cr in corr_rows {
            let item_code: Option<String> = cr.get(0);
            let total_kg: f64 = cr.get(1);
            if let Some(code) = item_code.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                if total_kg > 0.0 {
                    let _ = crate::modules::estoque::movimento_nexus::aplicar_movimento_tx(
                        &mut *tx,
                        &crate::modules::estoque::movimento_nexus::MovimentoNexusInput {
                            referencia_chave: format!("CORR:{week_key}:{code}"),
                            item_code: code,
                            item_type: Some("insumo".into()),
                            movement_type: "saida".into(),
                            quantity: total_kg,
                            date: hoje.clone(),
                            document_number: week_key.to_string(),
                            details: format!("Baixa de corretivos {week_key} | {}", ctx.display_name),
                        },
                    )
                    .await?;
                }
            }
        }
    } else {
        crate::modules::estoque::movimento_nexus::reverter_movimentos_pendentes_tx(
            &mut *tx,
            &prefixo_corr,
        )
        .await?;
    }
    tx.commit().await?;

    crate::modules::geral::audit::record_domain(
        pool,
        Some(ctx),
        "fisco_quimica",
        "alternar_baixa_corretivos",
        "fisco_quimica_corrective_week",
        week_key,
        &format!("Baixa dos corretivos da semana {week_key}: {}", if is_baixa { "marcada como feita no ERP" } else { "reaberta" }),
        Some(serde_json::json!({ "baixada": antes })),
        Some(serde_json::json!({ "baixada": is_baixa })),
    )
    .await;

    Ok(serde_json::json!({ "success": true, "previa": false, "status": "success", "semana": week_key, "baixada": is_baixa }))
}

async fn toggle_corrective_baixa_handler(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
    Json(payload): Json<ToggleCorrectiveBaixaRequest>,
) -> impl IntoResponse {
    match alternar_baixa_corretivos(state.db.pool(), &ctx, &payload.week_key, payload.is_baixa, payload.observacoes, payload.confirmar).await {
        Ok(v) => ok_json(v).into_response(),
        Err(e) => e.into_response(),
    }
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/hub/fisco/config", get(get_config_handler).post(save_config_handler))
        .route("/api/hub/fisco/patterns", get(get_patterns_handler).post(save_pattern_handler))
        .route("/api/hub/fisco/patterns/:code", delete(delete_pattern_handler))
        .route("/api/hub/fisco/agents", get(get_agents_handler).post(save_agent_handler))
        .route("/api/hub/fisco/agents/:id", delete(delete_agent_handler))
        .route("/api/hub/fisco/analyses", get(get_analyses_handler).post(save_analysis_handler))
        .route("/api/hub/fisco/analyses/:id", delete(delete_analysis_handler))
        .route("/api/hub/fisco/push-to-erp", axum::routing::post(push_to_erp_handler))
        .route("/api/hub/fisco/corrective-batches", get(get_corrective_batches_handler))
        .route("/api/hub/fisco/corrective-batches/toggle-baixa", axum::routing::post(toggle_corrective_baixa_handler))
        .route("/api/hub/fisco/erp-lotes", get(get_erp_lotes_handler))
        .route("/api/hub/fisco/erp-lotes/:lote/insumos", get(get_erp_lote_insumos_handler))
        .route("/api/hub/fisco/products", get(get_all_fisco_products_handler))
}

/// Ações de leitura do Fisco Químico (ver `core::catalogo`).
pub fn acoes() -> Vec<crate::core::catalogo::Acao> {
    use crate::core::catalogo::{param, Acao};
    vec![
        Acao::leitura(
            "listar_lotes_fisco",
            "fisco_quimica",
            "Lista os lotes do ERP com a situação do laudo fisco-químico, paginados (padrão 50, máximo 500 por página). Filtre por busca, `status_laudo` (ALL por padrão), `status_erp` e período. Use para achar lotes sem laudo; para o insumo de um lote use `listar_insumos_lote_fisco`.",
            "/api/hub/fisco/erp-lotes",
            vec![
                param("search", "query", "texto", false, "Texto de busca."),
                param("status_laudo", "query", "texto", false, "Situação do laudo (ALL por padrão)."),
                param("status_erp", "query", "texto", false, "Status no ERP."),
                param("date_from", "query", "data", false, "Data inicial."),
                param("date_to", "query", "data", false, "Data final."),
                param("page", "query", "inteiro", false, "Página, a partir de 1."),
                param("limit", "query", "inteiro", false, "Linhas por página (50 por padrão, máximo 500)."),
            ],
        ),
        Acao::leitura(
            "listar_insumos_lote_fisco",
            "fisco_quimica",
            "Insumos consumidos em um lote (movimentos de saída do ERP), do maior para o menor: código, descrição, unidade e quantidade. Use para consultar o que entrou no lote ao fazer o laudo.",
            "/api/hub/fisco/erp-lotes/:lote/insumos",
            vec![
                param("lote", "caminho", "texto", true, "Número do lote."),
            ],
        ),
        Acao::leitura(
            "listar_analises_fisco",
            "fisco_quimica",
            "Lista as análises fisco-químicas salvas (laudos): produto, lote, data, técnico, pH, viscosidade e densidade medidos, ajuste com agente corretivo e se foi enviada ao ERP. Sem filtro devolve todas (muitas): use `desde`/`ate`, `busca`, `lote`, `id` e `limite` (padrão 500 com filtro, máximo 5000).",
            "/api/hub/fisco/analyses",
            vec![
                param("desde", "query", "data", false, "Análises a partir desta data (AAAA-MM-DD)."),
                param("ate", "query", "data", false, "Análises até esta data (AAAA-MM-DD)."),
                param("busca", "query", "texto", false, "Parte do lote, do código ou do nome do produto."),
                param("lote", "query", "texto", false, "Lote exato."),
                param("id", "query", "texto", false, "Id de uma análise."),
                param("limite", "query", "inteiro", false, "Máximo de análises (500 por padrão com filtro; máximo 5000)."),
            ],
        ),
        Acao::leitura(
            "listar_lotes_corretivos_fisco",
            "fisco_quimica",
            "Lotes que precisaram de agente corretivo (viscosidade ou pH), agrupados por semana: agente, dose por litro, tamanho do lote, total em kg, e se a baixa do agente no estoque já foi feita (quem e quando). Use para conferir as baixas pendentes.",
            "/api/hub/fisco/corrective-batches",
            vec![],
        ),
        Acao::gravacao(
            "lancar_laudos_fisco_no_erp",
            "fisco_quimica",
            "Lança no ERP (cadastro do lote, SQL Server) o pH, a viscosidade, a densidade e os responsáveis de laudos já salvos. Sem `confirmar=true` devolve só a prévia (quais lotes seriam atualizados); com `confirmar=true` grava e registra quem lançou. Sem `analysis_ids`, vale para todos os laudos ainda não lançados.",
            "POST",
            "/api/hub/fisco/push-to-erp",
            true,
            vec![
                param("analysis_ids", "corpo", "lista de textos", false, "Ids dos laudos; vazio = todos os pendentes."),
                param("confirmar", "corpo", "booleano", false, "true para gravar; ausente = só prévia."),
            ],
        ),
        Acao::gravacao(
            "alternar_baixa_corretivos_fisco",
            "fisco_quimica",
            "Marca (ou reabre) a baixa semanal dos agentes corretivos no estoque do ERP. Sem `confirmar=true` devolve só a prévia (de/para); com `confirmar=true` grava e registra quem fez.",
            "POST",
            "/api/hub/fisco/corrective-batches/toggle-baixa",
            true,
            vec![
                param("week_key", "corpo", "texto", true, "Semana, no formato AAAA-Wnn (ex.: 2026-W45)."),
                param("is_baixa", "corpo", "booleano", true, "true = baixa feita; false = reabrir."),
                param("observacoes", "corpo", "texto", false, "Observação."),
                param("confirmar", "corpo", "booleano", false, "true para gravar; ausente = só prévia."),
            ],
        ),
    ]
}
