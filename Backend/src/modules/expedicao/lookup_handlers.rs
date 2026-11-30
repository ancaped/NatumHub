use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use sqlx::Row;
use std::sync::Arc;
use crate::handlers::AppState;
use super::lookup_models::{CreateLookupInput, EcommerceLookup, UpdateLookupInput};

async fn ensure_lookup_tables(pool: &sqlx::PgPool) -> Result<(), String> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS ecommerce_platforms (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            nome VARCHAR(100) NOT NULL UNIQUE,
            ativo BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )"
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    sqlx::query(
        "CREATE TABLE IF NOT EXISTS transportadoras (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            nome VARCHAR(150) NOT NULL UNIQUE,
            cnpj TEXT,
            contato TEXT,
            ativo BOOLEAN NOT NULL DEFAULT TRUE,
            origem TEXT NOT NULL DEFAULT 'nexus',
            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        )"
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(())
}

async fn list_lookup(pool: &sqlx::PgPool, table: &str) -> Result<Vec<EcommerceLookup>, String> {
    let sql = format!("SELECT id::TEXT AS id, nome, ativo, created_at FROM {table} ORDER BY nome");
    sqlx::query_as::<_, EcommerceLookup>(&sql)
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())
}

async fn create_lookup(
    pool: &sqlx::PgPool,
    table: &str,
    input: CreateLookupInput,
) -> Result<EcommerceLookup, String> {
    let nome = input.nome.trim();
    if nome.is_empty() {
        return Err("Nome obrigatório".into());
    }
    let ativo = input.ativo.unwrap_or(true);
    let sql = format!(
        "INSERT INTO {table} (nome, ativo) VALUES ($1, $2) RETURNING id::TEXT AS id, nome, ativo, created_at"
    );
    sqlx::query_as::<_, EcommerceLookup>(&sql)
        .bind(nome)
        .bind(ativo)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())
}

async fn update_lookup(
    pool: &sqlx::PgPool,
    table: &str,
    id: uuid::Uuid,
    input: UpdateLookupInput,
) -> Result<EcommerceLookup, String> {
    let sql = format!(
        "UPDATE {table} SET
            nome = COALESCE($1, nome),
            ativo = COALESCE($2, ativo)
        WHERE id = $3
        RETURNING id::TEXT AS id, nome, ativo, created_at"
    );
    sqlx::query_as::<_, EcommerceLookup>(&sql)
        .bind(input.nome.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
        .bind(input.ativo)
        .bind(id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Registro não encontrado".to_string())
}

async fn delete_lookup(pool: &sqlx::PgPool, table: &str, id: uuid::Uuid) -> Result<bool, String> {
    let sql = format!("DELETE FROM {table} WHERE id = $1");
    let res = sqlx::query(&sql)
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.rows_affected() > 0)
}

macro_rules! lookup_handlers {
    ($list:ident, $create:ident, $update:ident, $delete:ident, $table:expr) => {
        pub async fn $list(
            State(state): State<Arc<AppState>>,
        ) -> impl IntoResponse {
            let pool = state.db.pool();
            if let Err(e) = ensure_lookup_tables(pool).await {
                return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
            }
            match list_lookup(pool, $table).await {
                Ok(items) => (StatusCode::OK, Json(items)).into_response(),
                Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
            }
        }

        pub async fn $create(
            State(state): State<Arc<AppState>>,
            Json(input): Json<CreateLookupInput>,
        ) -> impl IntoResponse {
            let pool = state.db.pool();
            if let Err(e) = ensure_lookup_tables(pool).await {
                return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
            }
            match create_lookup(pool, $table, input).await {
                Ok(item) => (StatusCode::CREATED, Json(item)).into_response(),
                Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
            }
        }

        pub async fn $update(
            State(state): State<Arc<AppState>>,
            Path(id): Path<uuid::Uuid>,
            Json(input): Json<UpdateLookupInput>,
        ) -> impl IntoResponse {
            let pool = state.db.pool();
            if let Err(e) = ensure_lookup_tables(pool).await {
                return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
            }
            match update_lookup(pool, $table, id, input).await {
                Ok(item) => (StatusCode::OK, Json(item)).into_response(),
                Err(e) if e == "Registro não encontrado" => {
                    (StatusCode::NOT_FOUND, e).into_response()
                }
                Err(e) => (StatusCode::BAD_REQUEST, e).into_response(),
            }
        }

        pub async fn $delete(
            State(state): State<Arc<AppState>>,
            axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
            Path(id): Path<uuid::Uuid>,
            axum::extract::Query(m): axum::extract::Query<crate::core::acao::Motivo>,
        ) -> impl IntoResponse {
            let pool = state.db.pool();
            if let Err(e) = ensure_lookup_tables(pool).await {
                return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
            }
            // Exclusão direta: motivo sempre obrigatório; a cópia do cadastro vai para a auditoria.
            let copia = match crate::core::exclusao::preparar(
                pool,
                m.motivo.as_deref(),
                "o cadastro",
                &format!("SELECT to_jsonb(t) FROM {} t WHERE t.id = $1::uuid", $table),
                &[&id.to_string()],
            )
            .await
            {
                Ok(p) => p,
                Err(e) => return e.into_response(),
            };
            match delete_lookup(pool, $table, id).await {
                Ok(true) => {
                    copia.registrar(pool, &ctx, "expedicao", "excluir_cadastro_expedicao", $table, &id.to_string(), "Cadastro de apoio da expedição excluído").await;
                    (StatusCode::OK, "Removido").into_response()
                }
                Ok(false) => (StatusCode::NOT_FOUND, "Registro não encontrado").into_response(),
                Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
            }
        }
    };
}

lookup_handlers!(
    list_platforms,
    create_platform,
    update_platform,
    delete_platform,
    "ecommerce_platforms"
);
lookup_handlers!(
    list_shipping,
    create_shipping,
    update_shipping,
    delete_shipping,
    "transportadoras"
);

// Clientes de e-commerce lêem/gravam direto da tabela única `clientes` (`perfil = 'ecommerce'`).
pub async fn list_clients(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();
    match sqlx::query_as::<_, EcommerceLookup>(
        "SELECT codigo AS id, nome, ativo, created_at
         FROM clientes
         WHERE perfil = 'ecommerce'
         ORDER BY nome ASC",
    )
    .fetch_all(pool)
    .await
    {
        Ok(items) => (StatusCode::OK, Json(items)).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

pub async fn create_client(
    State(state): State<Arc<AppState>>,
    Json(input): Json<CreateLookupInput>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    let nome = input.nome.trim();
    if nome.is_empty() {
        return (StatusCode::BAD_REQUEST, "Nome obrigatório").into_response();
    }
    let ativo = input.ativo.unwrap_or(true);
    let existing = sqlx::query(
        "SELECT codigo, origem FROM clientes WHERE LOWER(TRIM(nome)) = LOWER($1) LIMIT 1",
    )
    .bind(nome)
    .fetch_optional(pool)
    .await;

    let res = match existing {
        Ok(Some(row)) => {
            let codigo: String = row.get("codigo");
            sqlx::query_as::<_, EcommerceLookup>(
                "UPDATE clientes
                 SET perfil = 'ecommerce', ativo = $2, updated_at = NOW()
                 WHERE codigo = $1
                 RETURNING codigo AS id, nome, ativo, created_at",
            )
            .bind(&codigo)
            .bind(ativo)
            .fetch_one(pool)
            .await
        }
        Ok(None) => {
            sqlx::query_as::<_, EcommerceLookup>(
                "INSERT INTO clientes (codigo, nome, perfil, ativo, origem)
                 VALUES ('EC-' || nextval('seq_clientes_nexus')::TEXT, $1, 'ecommerce', $2, 'nexus')
                 RETURNING codigo AS id, nome, ativo, created_at",
            )
            .bind(nome)
            .bind(ativo)
            .fetch_one(pool)
            .await
        }
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    };

    match res {
        Ok(item) => (StatusCode::CREATED, Json(item)).into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e.to_string()).into_response(),
    }
}

pub async fn update_client(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(input): Json<UpdateLookupInput>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    let nome_limpo = input
        .nome
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    match sqlx::query_as::<_, EcommerceLookup>(
        "UPDATE clientes SET
            nome = CASE WHEN origem = 'nexus' THEN COALESCE($1, nome) ELSE nome END,
            ativo = COALESCE($2, ativo),
            updated_at = NOW()
         WHERE codigo = $3 AND perfil = 'ecommerce'
         RETURNING codigo AS id, nome, ativo, created_at",
    )
    .bind(nome_limpo)
    .bind(input.ativo)
    .bind(&id)
    .fetch_optional(pool)
    .await
    {
        Ok(Some(item)) => (StatusCode::OK, Json(item)).into_response(),
        Ok(None) => (StatusCode::NOT_FOUND, "Registro não encontrado").into_response(),
        Err(e) => (StatusCode::BAD_REQUEST, e.to_string()).into_response(),
    }
}

pub async fn delete_client(
    State(state): State<Arc<AppState>>,
    axum::Extension(ctx): axum::Extension<crate::modules::geral::auth::models::AuthContext>,
    Path(id): Path<String>,
    axum::extract::Query(m): axum::extract::Query<crate::core::acao::Motivo>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    let copia = match crate::core::exclusao::preparar(
        pool,
        m.motivo.as_deref(),
        "o cliente de e-commerce",
        "SELECT to_jsonb(t) FROM clientes t WHERE t.codigo = $1 AND t.perfil = 'ecommerce'",
        &[&id],
    )
    .await
    {
        Ok(p) => p,
        Err(e) => return e.into_response(),
    };

    let origem: Option<String> = match sqlx::query_scalar(
        "SELECT origem FROM clientes WHERE codigo = $1 AND perfil = 'ecommerce'",
    )
    .bind(&id)
    .fetch_optional(pool)
    .await
    {
        Ok(o) => o,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    };

    let Some(origem) = origem else {
        return (StatusCode::NOT_FOUND, "Registro não encontrado").into_response();
    };

    let res = if origem == "nexus" && id.starts_with("EC-") {
        sqlx::query("DELETE FROM clientes WHERE codigo = $1 AND perfil = 'ecommerce'")
            .bind(&id)
            .execute(pool)
            .await
    } else {
        sqlx::query(
            "UPDATE clientes SET perfil = 'padrao', updated_at = NOW() WHERE codigo = $1 AND perfil = 'ecommerce'",
        )
        .bind(&id)
        .execute(pool)
        .await
    };

    match res {
        Ok(r) if r.rows_affected() > 0 => {
            copia
                .registrar(
                    pool,
                    &ctx,
                    "expedicao",
                    "excluir_cadastro_expedicao",
                    "clientes",
                    &id,
                    "Vínculo e-commerce removido do cliente",
                )
                .await;
            (StatusCode::OK, "Removido").into_response()
        }
        Ok(_) => (StatusCode::NOT_FOUND, "Registro não encontrado").into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}
