pub mod handlers;
pub mod limite_login;
pub mod middleware;
pub mod models;
pub mod modules_registry;
pub mod restricao_leitura;
pub mod store;

use axum::routing::{get, post, put};
use std::sync::Arc;

use crate::handlers::AppState;

pub fn router() -> axum::Router<Arc<AppState>> {
    axum::Router::new()
        .route("/api/auth/setup-status", get(handlers::setup_status))
        .route("/api/auth/setup-supervisor", post(handlers::setup_supervisor))
        .route("/api/auth/operators", get(handlers::list_operators))
        .route("/api/auth/login", post(handlers::login))
        .route("/api/auth/logout", post(handlers::logout))
        .route("/api/auth/me", get(handlers::me))
        .route("/api/auth/modules/registry", get(handlers::module_registry))
        .route("/api/auth/setores", get(handlers::list_setores))
        .route("/api/auth/setores/:id", put(handlers::update_setor))
        .route("/api/auth/colaboradores", get(handlers::list_colaboradores))
        .route(
            "/api/auth/operators/manage",
            get(handlers::list_operators_manage).post(handlers::create_operator),
        )
        .route(
            "/api/auth/operators/manage/:id",
            put(handlers::update_operator).delete(handlers::delete_operator),
        )
        .merge(restricao_leitura::router())
        .route(
            "/api/auth/devices/manage",
            get(handlers::list_devices_manage),
        )
        .route(
            "/api/auth/devices/manage/:device_id",
            put(handlers::update_device_manage),
        )
}

pub fn acoes() -> Vec<crate::core::catalogo::Acao> {
    use crate::core::catalogo::{param, Acao};
    use modules_registry::MODULE_OPERADORES;
    vec![
        Acao::leitura(
            "listar_colaboradores",
            MODULE_OPERADORES,
            "Lista colaboradores ativos (com e sem login) para seletores operacionais de Kits, Físico-Química e Expedição, ordenando ou filtrando por `setor`.",
            "/api/auth/colaboradores",
            vec![param("setor", "query", "texto", false, "Id ou nome do setor em `pop_sectors` (ex.: kits, fisco, exp).")],
        ),
        Acao::leitura(
            "listar_setores",
            MODULE_OPERADORES,
            "Lista os setores operacionais do Nexus (`pop_sectors`) com seus módulos padrão para usuários e POPs.",
            "/api/auth/setores",
            vec![param(
                "incluirInativos",
                "query",
                "booleano",
                false,
                "Inclui setores inativos na listagem quando verdadeiro (padrão falso).",
            )],
        ),
        Acao::gravacao(
            "atualizar_setor",
            MODULE_OPERADORES,
            "Atualiza nome, status ativo ou módulos padrão de um setor operacional em 2 passos com prévia e auditoria.",
            "PUT",
            "/api/auth/setores/:id",
            true,
            vec![
                param("id", "caminho", "texto", true, "Identificador do setor operacional (ex.: prd, almox, exp, adm)."),
                param("name", "corpo", "texto", false, "Novo nome exibido para o setor."),
                param("active", "corpo", "booleano", false, "Define se o setor está ativo no sistema."),
                param("modulosPadrao", "corpo", "lista", false, "Lista de module_key padrão sugeridos ao vincular usuários ao setor."),
            ],
        ),
    ]
}

pub use models::AuthContext;
pub use middleware::auth_middleware;
