use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Extension, Json,
};
use serde_json::json;
use std::sync::Arc;

use crate::handlers::AppState;
use super::models::{
    AuthContext, AuthUser, LoginRequest, LoginResponse, NivelAcesso, SalvarSetorRequest,
    SaveOperatorRequest, SetupStatusResponse, SetupSupervisorRequest, UpdateDeviceRequest,
};
use super::modules_registry;
use super::store;

pub async fn setup_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();

    let _ = store::init_auth_tables(pool).await;
    match store::setup_status(pool).await {
        Ok((has_supervisor, has_password)) => (
            StatusCode::OK,
            Json(SetupStatusResponse {
                needs_supervisor_setup: !has_password,
                has_supervisor,
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn setup_supervisor(
    State(state): State<Arc<AppState>>,
    Json(body): Json<SetupSupervisorRequest>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let _ = store::init_auth_tables(pool).await;

    match store::setup_supervisor(
        pool,
        &body.display_name,
        &body.password,
        body.device_id.as_deref(),
        body.device_label.as_deref(),
        None,
    )
    .await
    {
        Ok((token, operator, modules, expires_at)) => {
            let user = store::build_auth_user(pool, &operator, modules)
                .await
                .unwrap_or_else(|_| AuthUser {
                    id: operator.id.clone(),
                    display_name: operator.display_name.clone(),
                    role: operator.role.clone(),
                    photo_url: String::new(),
                    pode_logar: true,
                    setor_principal_id: None,
                    setores_atuacao: vec![],
                    modules: vec![],
                    permissions: std::collections::HashMap::new(),
                    is_supervisor: true,
                });
            (
                StatusCode::CREATED,
                Json(LoginResponse {
                    token,
                    user,
                    expires_at,
                }),
            )
                .into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn list_operators(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();

    let _ = store::init_auth_tables(pool).await;
    match store::list_active_operators(pool).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

#[derive(Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncluirInativosQuery {
    #[serde(default)]
    pub incluir_inativos: Option<bool>,
}

pub async fn list_setores(
    State(state): State<Arc<AppState>>,
    axum::extract::Query(q): axum::extract::Query<IncluirInativosQuery>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }
    let incluir_inativos = q.incluir_inativos.unwrap_or(false);
    match store::list_setores(pool, incluir_inativos).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn update_setor(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Extension(ctx): Extension<AuthContext>,
    axum::extract::Query(q): axum::extract::Query<crate::core::acao::Confirmar>,
    Json(body): Json<SalvarSetorRequest>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }
    let confirmar_q = if q.confirmar { Some(true) } else { None };
    match store::atualizar_setor_2_passos(pool, &ctx, &id, body, confirmar_q).await {
        Ok(corpo) => (StatusCode::OK, Json(corpo)).into_response(),
        Err(e) => e.into_response(),
    }
}

#[derive(Debug, Default, serde::Deserialize)]
pub struct SetorFiltroQuery {
    pub setor: Option<String>,
}

pub async fn list_colaboradores(
    State(state): State<Arc<AppState>>,
    axum::extract::Query(q): axum::extract::Query<SetorFiltroQuery>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }
    match store::list_colaboradores(pool, q.setor.as_deref()).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn module_registry() -> impl IntoResponse {
    (StatusCode::OK, Json(modules_registry::module_registry())).into_response()
}

pub async fn list_operators_manage(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();

    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }
    match store::list_all_operators(pool).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn create_operator(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Json(body): Json<SaveOperatorRequest>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }

    match store::create_operator(
        pool,
        &body.display_name,
        &body.role,
        body.pode_logar.unwrap_or(true),
        body.setor_principal_id.as_deref(),
        body.setores_atuacao.as_deref(),
        &body.modules,
        body.permissions.as_ref(),
        body.password.as_deref(),
    )
    .await
    {
        Ok(op) => {
            crate::modules::geral::audit::record_domain(
                pool,
                Some(&ctx),
                "hub_operadores",
                "create",
                "operator",
                &op.id,
                &format!("Operador criado: {}", op.display_name),
                None,
                Some(json!({ "id": op.id, "displayName": op.display_name, "role": op.role })),
            )
            .await;
            (StatusCode::CREATED, Json(op)).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn update_operator(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Extension(ctx): Extension<AuthContext>,
    Json(body): Json<SaveOperatorRequest>,
) -> impl IntoResponse {
    if id == ctx.operator_id && body.active == Some(false) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Você não pode desativar sua própria conta." })),
        )
            .into_response();
    }

    let pool = state.db.pool();

    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }

    let active = body.active.unwrap_or(true);
    let pode_logar = body.pode_logar.unwrap_or(true);
    match store::update_operator(
        pool,
        &id,
        &body.display_name,
        &body.role,
        active,
        pode_logar,
        body.setor_principal_id.as_deref(),
        body.setores_atuacao.as_deref(),
        &body.modules,
        body.permissions.as_ref(),
        body.password.as_deref(),
        Some(&ctx.operator_id),
        body.supervisor_password.as_deref(),
    )
    .await
    {
        Ok(op) => {
            crate::modules::geral::audit::record_domain(
                pool,
                Some(&ctx),
                "hub_operadores",
                "update",
                "operator",
                &op.id,
                &format!("Operador atualizado: {}", op.display_name),
                None,
                Some(json!({
                    "id": op.id,
                    "displayName": op.display_name,
                    "role": op.role,
                    "active": op.active
                })),
            )
            .await;
            (StatusCode::OK, Json(op)).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

/// Cópia do operador para a auditoria. Lista as colunas uma a uma: nunca `to_jsonb(o)`, para `password_hash`
/// (e qualquer segredo que a tabela ganhe) não ir parar na auditoria.
pub const COPIA_OPERADOR: &str = "SELECT jsonb_build_object('id', o.id, 'displayName', o.display_name, 'role', o.role, 'active', o.active, \
    'podeLogar', COALESCE(o.pode_logar, TRUE), 'setorPrincipalId', o.setor_principal_id, 'setoresAtuacao', COALESCE(o.setores_atuacao, '{}'::TEXT[]), \
    'modulos', COALESCE((SELECT jsonb_agg(jsonb_build_object('modulo', m.module_key, 'nivel', m.access_level)) \
                         FROM hub_operator_modules m WHERE m.operator_id = o.id), '[]'::jsonb)) \
    FROM hub_operators o WHERE o.id = $1";

pub async fn delete_operator(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Extension(ctx): Extension<AuthContext>,
    axum::extract::Query(m): axum::extract::Query<crate::core::acao::Motivo>,
) -> impl IntoResponse {
    if !ctx.role.is_admin() && !ctx.role.is_supervisor() {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Apenas o supervisor pode excluir operadores." })),
        )
            .into_response();
    }

    let pool = state.db.pool();
    if let Err(e) = store::init_auth_tables(pool).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response();
    }

    // Exclusão direta: motivo sempre obrigatório; a cópia (sem senha) vai para a auditoria.
    let copia = match crate::core::exclusao::preparar(pool, m.motivo.as_deref(), "o operador", COPIA_OPERADOR, &[&id]).await {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };
    match store::delete_operator(pool, &id, &ctx.operator_id).await {
        Ok(()) => {
            copia.registrar(pool, &ctx, "hub_operadores", "delete", "operator", &id, "Operador excluído").await;
            (StatusCode::OK, Json(json!({ "status": "success" }))).into_response()
        }
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn list_devices_manage(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();

    let _ = store::init_auth_tables(pool).await;
    match store::list_devices(pool).await {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn update_device_manage(
    State(state): State<Arc<AppState>>,
    Path(device_id): Path<String>,
    Extension(ctx): Extension<AuthContext>,
    Json(body): Json<UpdateDeviceRequest>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let _ = store::init_auth_tables(pool).await;

    if let Some(pwd) = body.supervisor_password.as_deref() {
        match store::verify_supervisor_password(pool, &ctx.operator_id, pwd).await {
            Ok(true) => {}
            Ok(false) => {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "Senha do supervisor incorreta." })),
                )
                    .into_response();
            }
            Err(e) => {
                return (StatusCode::FORBIDDEN, Json(json!({ "error": e }))).into_response();
            }
        }
    } else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Confirme com a senha do supervisor." })),
        )
            .into_response();
    }

    match store::update_device(pool, &device_id, body.label.as_deref()).await {
        Ok(device) => (StatusCode::OK, Json(device)).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response(),
    }
}

pub async fn login(
    State(state): State<Arc<AppState>>,
    Json(body): Json<LoginRequest>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    let limitador = super::limite_login::global();

    if let Some(espera) = limitador.bloqueado(&body.display_name, std::time::Instant::now()) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": super::limite_login::mensagem_bloqueio(espera) })),
        )
            .into_response();
    }

    let _ = store::init_auth_tables(pool).await;
    let _ = store::purge_expired_sessions(pool).await;

    match store::create_session(
        pool,
        &body.display_name,
        &body.password,
        body.device_id.as_deref(),
        body.device_label.as_deref(),
        body.client_ip.as_deref(),
    )
    .await
    {
        Ok((token, operator, modules, expires_at)) => {
            limitador.limpar(&body.display_name);
            let is_supervisor = NivelAcesso::parse(&operator.role).is_supervisor();
            let user = store::build_auth_user(pool, &operator, modules)
                .await
                .unwrap_or_else(|_| AuthUser {
                    id: operator.id.clone(),
                    display_name: operator.display_name.clone(),
                    role: operator.role.clone(),
                    photo_url: String::new(),
                    pode_logar: true,
                    setor_principal_id: None,
                    setores_atuacao: vec![],
                    modules: vec![],
                    permissions: std::collections::HashMap::new(),
                    is_supervisor,
                });
            (
                StatusCode::OK,
                Json(LoginResponse {
                    token,
                    user,
                    expires_at,
                }),
            )
                .into_response()
        }
        Err(_) => {
            limitador.registrar_falha(&body.display_name, std::time::Instant::now());
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "Nome ou senha inválidos." })),
            )
                .into_response()
        }
    }
}

pub async fn logout(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let Some(token) = extract_bearer(&headers) else {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Token ausente" }))).into_response();
    };

    let pool = state.db.pool();

    match store::revoke_session(pool, &token).await {
        Ok(()) => (StatusCode::OK, Json(json!({ "status": "success" }))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub async fn me(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let Some(token) = extract_bearer(&headers) else {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Token ausente" }))).into_response();
    };

    let pool = state.db.pool();

    match store::resolve_session(pool, &token).await {
        Ok(Some(ctx)) => {
            let operator = super::models::Operator {
                id: ctx.operator_id.clone(),
                display_name: ctx.display_name.clone(),
                role: ctx.role.as_str().to_string(),
            };
            match store::build_auth_user(pool, &operator, ctx.modules.clone()).await {
                Ok(user) => (StatusCode::OK, Json(user)).into_response(),
                Err(e) => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": e })),
                )
                    .into_response(),
            }
        }
        Ok(None) => (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Sessão inválida ou expirada" })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

pub fn extract_bearer(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}
