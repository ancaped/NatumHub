use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
    Extension, Json, Router,
};
use std::collections::HashMap;
use std::sync::Arc;
use serde_json::json;
use sqlx::Row;

use crate::core::acao::{corpo_acao, Confirmar, ErroApi};
use crate::core::catalogo::{param, Acao};
use crate::core::sales_open::{pedido_aberto_nexus, pedido_atrasado, resumir_pedidos};
use crate::core::vendas_atendimento::{calcular_atendimento, Atendimento};
use crate::handlers::{vendas_cadastros as cad, vendas_pedidos as ped, AppState};
use crate::modules::estoque::escrita::{gravar_auditado, Resp};
use crate::modules::geral::auth::models::AuthContext;

/// Rotas HTTP de Vendas (mesmos caminhos de sempre + cadastros unificados E4 + fluxo E10).
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/vendas/pedidos", get(list_sales_orders).post(create_sales_order_nexus))
        .route("/api/vendas/pedidos/resumo", get(resumo_sales_orders))
        .route("/api/vendas/pedidos/detalhe", get(get_sales_order_detail))
        .route("/api/vendas/pedidos/:id/enviar-separacao", post(post_enviar_separacao))
        .route("/api/vendas/pedidos/:id/faturar", post(post_faturar_pedido))
        .route("/api/vendas/pedidos/:id/cancelar", post(post_cancelar_pedido))
        .route("/api/vendas/faltas", get(list_sales_faltas))
        .route(
            "/api/vendas/clientes",
            get(list_sales_clientes).post(create_cliente_nexus),
        )
        .route(
            "/api/vendas/clientes/:codigo",
            put(update_cliente_e4).delete(delete_cliente_nexus),
        )
        .route("/api/vendas/clientes/:codigo/pedidos", get(list_cliente_sales_orders))
        .route(
            "/api/vendas/transportadoras",
            get(list_transportadoras).post(create_transportadora),
        )
        .route(
            "/api/vendas/transportadoras/:id",
            put(update_transportadora).delete(delete_transportadora),
        )
        .route(
            "/api/vendas/canais",
            get(list_canais_venda).post(create_canal_venda),
        )
        .route("/api/vendas/canais/:id", put(update_canal_venda))
        .route("/api/vendas/janela-faltas", put(alterar_janela_faltas))
}

#[derive(Debug, serde::Deserialize)]
pub struct FaltasParams {
    pub days: Option<i32>,
}

#[derive(Debug, serde::Deserialize)]
pub struct SalesOrdersQueryParams {
    pub search: Option<String>,
    pub status: Option<String>,
    pub days: Option<i32>,
    /// Paginação opcional (só em `GET /api/vendas/pedidos`).
    pub limite: Option<i64>,
    pub pagina: Option<i64>,
    /// Só `GET /api/vendas/pedidos`: `completo`, `parcial` ou `sem_estoque` (pedidos abertos da janela de faltas).
    pub atendimento: Option<String>,
}

type MapaAtendimento = HashMap<(i32, String), Atendimento>;

#[derive(Debug, serde::Deserialize)]
pub struct SalesOrderDetailParams {
    pub id: Option<i64>,
    pub n_pedido: Option<i32>,
    pub d_pedido: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientesQueryParams {
    pub search: Option<String>,
    pub days: Option<i32>,
    pub perfil: Option<String>,
    #[serde(default)]
    pub incluir_inativos: Option<bool>,
}

fn apply_status_filter(qb: &mut sqlx::QueryBuilder<'_, sqlx::Postgres>, status: Option<&str>) {
    let Some(status) = status else { return };
    let st = status.trim();
    if st.is_empty() || st == "ALL" {
        return;
    }
    if st == "ativos" {
        qb.push(format!(
            " AND {}",
            crate::core::sales_open::OPEN_STATUS_SQL_BARE
        ));
    } else if st == "concluidos" {
        qb.push(" AND COALESCE(status_nexus, 'aberto') IN ('faturado', 'despachado', 'cancelado')");
    } else if matches!(
        st,
        "aberto" | "em_separacao" | "faturado" | "despachado" | "cancelado"
    ) {
        qb.push(" AND COALESCE(status_nexus, 'aberto') = ");
        qb.push_bind(st.to_string());
    } else {
        qb.push(" AND c_status = ");
        qb.push_bind(st.to_string());
    }
}

/// Paginação opcional de `GET /api/vendas/pedidos`: sem `limite` nem `pagina` devolve tudo (comportamento antigo).
/// Devolve `(limite, offset)`; `limite` fica entre 1 e 1000 (padrão 100 quando só vier `pagina`) e `pagina` começa em 1.
fn paginacao(limite: Option<i64>, pagina: Option<i64>) -> Option<(i64, i64)> {
    if limite.is_none() && pagina.is_none() {
        return None;
    }
    let limite = limite.unwrap_or(100).clamp(1, 1000);
    let pagina = pagina.unwrap_or(1).max(1);
    Some((limite, (pagina - 1) * limite))
}

fn residual_from_items(items: &[crate::models::SalesOrderItem]) -> i32 {
    items
        .iter()
        .map(|i| (i.n_qtde - i.n_qtde_fat).max(0))
        .sum()
}

/// Busca (cliente ou nº do pedido) e janela em dias sobre `sales_orders`, iguais para a lista e o resumo.
fn aplicar_busca_e_janela(
    qb: &mut sqlx::QueryBuilder<'_, sqlx::Postgres>,
    search: Option<&str>,
    days: Option<i32>,
) {
    if let Some(search) = search.map(str::trim).filter(|s| !s.is_empty()) {
        let like_pattern = format!("%{search}%");
        qb.push(" AND (c_nome LIKE ");
        qb.push_bind(like_pattern.clone());
        qb.push(" OR CAST(n_pedido AS TEXT) LIKE ");
        qb.push_bind(like_pattern);
        qb.push(")");
    }
    if let Some(days) = days.filter(|d| *d > 0) {
        qb.push(format!(
            " AND d_pedido::date >= (CURRENT_DATE - INTERVAL '{days} days')"
        ));
    }
}

fn hoje() -> chrono::NaiveDate {
    chrono::Local::now().date_naive()
}

fn normalize_d_pedido(d: &str) -> String {
    let t = d.trim();
    if t.len() >= 10 {
        t[..10].to_string()
    } else {
        t.to_string()
    }
}

const SALES_ORDER_SELECT_SQL: &str = "SELECT n_pedido, d_pedido, n_codigo, c_nome, n_valor_tot, c_status, n_nota_fiscal, \
    d_previsao, d_entrega, m_observac, id, COALESCE(origem, 'erp'), COALESCE(status_nexus, 'aberto'), \
    COALESCE(cliente_codigo, n_codigo::TEXT), transportadora, codigo_rastreio, volumes, separado_por, \
    despachado_em::text, despachado_por ";

// GET /api/vendas/pedidos
pub async fn list_sales_orders(
    State(state): State<Arc<AppState>>,
    Query(params): Query<SalesOrdersQueryParams>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let mut qb = sqlx::QueryBuilder::new(SALES_ORDER_SELECT_SQL);
    qb.push("FROM sales_orders WHERE 1=1");

    apply_status_filter(&mut qb, params.status.as_deref());
    aplicar_busca_e_janela(&mut qb, params.search.as_deref(), params.days);

    let atendimentos = match mapa_atendimento(&state).await {
        Ok(m) => m,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };
    if let Some(situacao) = params.atendimento.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let (pedidos, datas): (Vec<i32>, Vec<String>) = atendimentos
            .iter()
            .filter(|(_, a)| a.situacao == situacao)
            .map(|((n, d), _)| (*n, d.clone()))
            .unzip();
        qb.push(" AND (n_pedido, d_pedido) IN (SELECT v.n, v.d FROM UNNEST(");
        qb.push_bind(pedidos);
        qb.push("::int4[], ");
        qb.push_bind(datas);
        qb.push("::text[]) AS v(n, d))");
    }

    qb.push(" ORDER BY d_pedido DESC, n_pedido DESC");

    if let Some((limite, offset)) = paginacao(params.limite, params.pagina) {
        qb.push(" LIMIT ");
        qb.push_bind(limite);
        qb.push(" OFFSET ");
        qb.push_bind(offset);
    }

    match fetch_sales_orders_with_items(pool, qb, &atendimentos).await {
        Ok(sales_orders) => (StatusCode::OK, Json(sales_orders)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

/// Atendimento dos pedidos abertos na janela de faltas (mesma janela da Demanda de Produção).
async fn mapa_atendimento(state: &AppState) -> Result<MapaAtendimento, sqlx::Error> {
    let days = crate::core::sales_open::resolve_faltas_days(&state.db).await;
    calcular_atendimento(state.db.pool(), days).await
}

/// GET /api/vendas/pedidos/resumo?search=&days= — contagens (abertos, atrasados, total, prontos, parciais, sem estoque) e residual dos abertos.
pub async fn resumo_sales_orders(
    State(state): State<Arc<AppState>>,
    Query(params): Query<SalesOrdersQueryParams>,
) -> Result<Json<crate::core::sales_open::ResumoPedidos>, ErroApi> {
    let mut qb = sqlx::QueryBuilder::new(
        "SELECT COALESCE(status_nexus, 'aberto'), d_previsao, \
                COALESCE((SELECT SUM(GREATEST(i.n_qtde - i.n_qtde_fat, 0)) FROM sales_order_items i \
                          WHERE i.n_pedido = sales_orders.n_pedido AND i.d_pedido = sales_orders.d_pedido), 0)::bigint, \
                n_pedido, d_pedido \
         FROM sales_orders WHERE 1=1",
    );
    aplicar_busca_e_janela(&mut qb, params.search.as_deref(), params.days);
    let rows = qb.build().fetch_all(state.db.pool()).await?;
    let linhas: Vec<(Option<String>, Option<String>, i64)> = rows
        .iter()
        .map(|r| {
            (
                r.get::<Option<String>, _>(0),
                r.get::<Option<String>, _>(1),
                crate::core::pg_row::pg_i64(r, 2),
            )
        })
        .collect();
    let mut resumo = resumir_pedidos(&linhas, hoje());
    let atendimentos = mapa_atendimento(&state).await?;
    for r in &rows {
        let chave = (crate::core::pg_row::pg_i32(r, 3), r.get::<String, _>(4));
        match atendimentos.get(&chave).map(|a| a.situacao) {
            Some(crate::core::vendas_atendimento::COMPLETO) => resumo.prontos += 1,
            Some(crate::core::vendas_atendimento::PARCIAL) => resumo.parciais += 1,
            Some(crate::core::vendas_atendimento::SEM_ESTOQUE) => resumo.sem_estoque += 1,
            _ => {}
        }
    }
    Ok(Json(resumo))
}

async fn fetch_sales_orders_with_items(
    pool: &sqlx::PgPool,
    mut qb: sqlx::QueryBuilder<'_, sqlx::Postgres>,
    atendimentos: &MapaAtendimento,
) -> Result<Vec<crate::models::SalesOrder>, sqlx::Error> {
    let rows = qb.build().fetch_all(pool).await?;

    let mut order_keys: Vec<(i32, String)> = Vec::new();
    let mut order_meta = Vec::new();

    for row in rows {
        let n_pedido = crate::core::pg_row::pg_i32(&row, 0);
        let d_pedido: String = row.get(1);
        order_keys.push((n_pedido, d_pedido.clone()));
        order_meta.push((
            n_pedido,
            d_pedido,
            crate::core::pg_row::pg_opt_i32(&row, 2),
            row.get::<Option<String>, _>(3),
            row.get::<f64, _>(4),
            row.get::<Option<String>, _>(5),
            crate::core::pg_row::pg_i32(&row, 6),
            row.get::<Option<String>, _>(7),
            row.get::<Option<String>, _>(8),
            row.get::<Option<String>, _>(9),
            crate::core::pg_row::pg_i64(&row, 10),
            row.get::<String, _>(11),
            row.get::<String, _>(12),
            row.get::<Option<String>, _>(13),
            row.get::<Option<String>, _>(14),
            row.get::<Option<String>, _>(15),
            crate::core::pg_row::pg_opt_i32(&row, 16),
            row.get::<Option<String>, _>(17),
            row.get::<Option<String>, _>(18),
            row.get::<Option<String>, _>(19),
        ));
    }

    let mut items_by_order: HashMap<(i32, String), Vec<crate::models::SalesOrderItem>> =
        HashMap::new();
    if !order_keys.is_empty() {
        let pedidos: Vec<i32> = order_keys.iter().map(|(p, _)| *p).collect();
        let datas: Vec<String> = order_keys.iter().map(|(_, d)| d.clone()).collect();
        let item_rows = sqlx::query(
            r#"
            SELECT i.id, i.n_pedido, i.d_pedido, i.n_registro, i.c_cod_prod, i.n_qtde, i.n_qtde_fat, i.n_preco, i.c_lote
            FROM sales_order_items i
            INNER JOIN UNNEST($1::int4[], $2::text[]) AS v(n_pedido, d_pedido)
              ON i.n_pedido = v.n_pedido AND i.d_pedido = v.d_pedido
            "#,
        )
        .bind(&pedidos)
        .bind(&datas)
        .fetch_all(pool)
        .await?;

        for row_item in item_rows {
            let n_pedido = crate::core::pg_row::pg_i32(&row_item, 1);
            let d_pedido: String = row_item.get(2);
            items_by_order
                .entry((n_pedido, d_pedido))
                .or_default()
                .push(crate::models::SalesOrderItem {
                    id: crate::core::pg_row::pg_i64(&row_item, 0),
                    n_pedido,
                    d_pedido: row_item.get(2),
                    n_registro: crate::core::pg_row::pg_opt_i32(&row_item, 3),
                    c_cod_prod: row_item.get(4),
                    n_qtde: crate::core::pg_row::pg_i32(&row_item, 5),
                    n_qtde_fat: crate::core::pg_row::pg_i32(&row_item, 6),
                    n_preco: crate::core::pg_row::pg_f64(&row_item, 7),
                    c_lote: row_item.get(8),
                    descricao: None,
                    estoque: None,
                    alocado: None,
                });
        }
    }

    let mut sales_orders = Vec::with_capacity(order_meta.len());
    for (
        n_pedido,
        d_pedido,
        n_codigo,
        c_nome,
        n_valor_tot,
        c_status,
        n_nota_fiscal,
        d_previsao,
        d_entrega,
        m_observac,
        id,
        origem,
        status_nexus,
        cliente_codigo,
        transportadora,
        codigo_rastreio,
        volumes,
        separado_por,
        despachado_em,
        despachado_por,
    ) in order_meta
    {
        let items = items_by_order
            .remove(&(n_pedido, d_pedido.clone()))
            .unwrap_or_default();
        let residual_un = residual_from_items(&items);
        let aberto = pedido_aberto_nexus(Some(&status_nexus), c_status.as_deref());
        let atrasado = pedido_atrasado(aberto, residual_un as i64, d_previsao.as_deref(), hoje());
        let atendimento = atendimentos
            .get(&(n_pedido, d_pedido.clone()))
            .map(|a| a.situacao.to_string());
        sales_orders.push(crate::models::SalesOrder {
            id,
            origem,
            status_nexus,
            cliente_codigo,
            transportadora,
            codigo_rastreio,
            volumes,
            separado_por,
            despachado_em,
            despachado_por,
            n_pedido,
            d_pedido,
            n_codigo,
            c_nome,
            n_valor_tot,
            c_status,
            n_nota_fiscal,
            d_previsao,
            d_entrega,
            m_observac,
            items,
            residual_un,
            aberto,
            atrasado,
            atendimento,
        });
    }

    Ok(sales_orders)
}

/// GET /api/vendas/pedidos/detalhe?id= OU ?n_pedido=&d_pedido=
pub async fn get_sales_order_detail(
    State(state): State<Arc<AppState>>,
    Query(params): Query<SalesOrderDetailParams>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let fetched = if let Some(id) = params.id {
        sqlx::query(&format!("{SALES_ORDER_SELECT_SQL} FROM sales_orders WHERE id = $1"))
            .bind(id)
            .fetch_optional(pool)
            .await
    } else if let (Some(np), Some(dp)) = (params.n_pedido, params.d_pedido.as_deref()) {
        let d_ymd = normalize_d_pedido(dp);
        sqlx::query(&format!(
            "{SALES_ORDER_SELECT_SQL} FROM sales_orders WHERE n_pedido = $1 AND d_pedido::date = $2::date"
        ))
        .bind(np)
        .bind(&d_ymd)
        .fetch_optional(pool)
        .await
    } else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Informe `id` ou `n_pedido` + `d_pedido`." })),
        )
            .into_response();
    };

    let row = match fetched {
        Ok(Some(r)) => r,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "Pedido não encontrado" })),
            )
                .into_response();
        }
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    let n_pedido = crate::core::pg_row::pg_i32(&row, 0);
    let d_pedido: String = row.get(1);

    let item_rows = match sqlx::query(
        r#"
        SELECT soi.id, soi.n_pedido, soi.d_pedido, soi.n_registro, soi.c_cod_prod, soi.n_qtde,
               soi.n_qtde_fat, soi.n_preco, soi.c_lote, p.descricao, ea.estoque::float8
        FROM sales_order_items soi
        LEFT JOIN produtos p ON p.codigo = soi.c_cod_prod
        LEFT JOIN estoque_atual ea ON ea.codigo = soi.c_cod_prod
        WHERE soi.n_pedido = $1 AND soi.d_pedido = $2
        ORDER BY soi.n_registro NULLS LAST, soi.c_cod_prod
        "#,
    )
    .bind(n_pedido)
    .bind(&d_pedido)
    .fetch_all(pool)
    .await
    {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    let mut items: Vec<crate::models::SalesOrderItem> = item_rows
        .into_iter()
        .map(|row_item| crate::models::SalesOrderItem {
            id: crate::core::pg_row::pg_i64(&row_item, 0),
            n_pedido: crate::core::pg_row::pg_i32(&row_item, 1),
            d_pedido: row_item.get(2),
            n_registro: crate::core::pg_row::pg_opt_i32(&row_item, 3),
            c_cod_prod: row_item.get(4),
            n_qtde: crate::core::pg_row::pg_i32(&row_item, 5),
            n_qtde_fat: crate::core::pg_row::pg_i32(&row_item, 6),
            n_preco: crate::core::pg_row::pg_f64(&row_item, 7),
            c_lote: row_item.get(8),
            descricao: row_item.get(9),
            estoque: row_item.get(10),
            alocado: None,
        })
        .collect();

    let atendimentos = match mapa_atendimento(&state).await {
        Ok(m) => m,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };
    let atendimento = atendimentos.get(&(n_pedido, d_pedido.clone()));
    if let Some(a) = atendimento {
        // Reparte o alocado de cada código pelos itens do pedido, na ordem das linhas.
        let mut restante = a.itens.clone();
        for item in items.iter_mut() {
            let residual = (item.n_qtde - item.n_qtde_fat).max(0) as f64;
            let saldo = restante.entry(item.c_cod_prod.trim().to_string()).or_insert(0.0);
            let alocado = residual.min(*saldo);
            *saldo -= alocado;
            item.alocado = Some(alocado);
        }
    }

    let residual_un = residual_from_items(&items);
    let c_status: Option<String> = row.get(5);
    let d_previsao: Option<String> = row.get(7);
    let id = crate::core::pg_row::pg_i64(&row, 10);
    let origem: String = row.get(11);
    let status_nexus: String = row.get(12);
    let aberto = pedido_aberto_nexus(Some(&status_nexus), c_status.as_deref());
    let atrasado = pedido_atrasado(aberto, residual_un as i64, d_previsao.as_deref(), hoje());
    let order = crate::models::SalesOrder {
        id,
        origem,
        status_nexus,
        cliente_codigo: row.get(13),
        transportadora: row.get(14),
        codigo_rastreio: row.get(15),
        volumes: crate::core::pg_row::pg_opt_i32(&row, 16),
        separado_por: row.get(17),
        despachado_em: row.get(18),
        despachado_por: row.get(19),
        n_pedido,
        d_pedido,
        n_codigo: crate::core::pg_row::pg_opt_i32(&row, 2),
        c_nome: row.get(3),
        n_valor_tot: row.get(4),
        c_status,
        n_nota_fiscal: crate::core::pg_row::pg_i32(&row, 6),
        d_previsao,
        d_entrega: row.get(8),
        m_observac: row.get(9),
        items,
        residual_un,
        aberto,
        atrasado,
        atendimento: atendimento.map(|a| a.situacao.to_string()),
    };

    (StatusCode::OK, Json(order)).into_response()
}

fn autor_de(ctx: &AuthContext) -> &str {
    let t = ctx.display_name.trim();
    if t.is_empty() { "Operador" } else { t }
}

#[derive(Debug, Default, serde::Deserialize)]
pub struct ConfirmarMotivoQuery {
    #[serde(default)]
    pub confirmar: bool,
    #[serde(default)]
    pub motivo: Option<String>,
}

/// GET /api/vendas/clientes?search=&days=&perfil=&incluirInativos=
pub async fn list_sales_clientes(
    State(state): State<Arc<AppState>>,
    Query(params): Query<ClientesQueryParams>,
) -> impl IntoResponse {
    let filtro = cad::FiltroClientesE4 {
        search: params.search,
        days: params.days,
        perfil: params.perfil,
        incluir_inativos: params.incluir_inativos,
    };
    match cad::listar_clientes(state.db.pool(), &filtro).await {
        Ok(clientes) => (StatusCode::OK, Json(clientes)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub async fn create_cliente_nexus(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(body): Json<cad::CriarClienteNexusBody>,
) -> Result<Response, ErroApi> {
    let r = cad::criar_cliente_nexus(state.db.pool(), body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn update_cliente_e4(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(codigo): Path<String>,
    Query(c): Query<Confirmar>,
    Json(body): Json<cad::AtualizarClienteE4Body>,
) -> Result<Response, ErroApi> {
    let r = cad::atualizar_cliente_e4(state.db.pool(), codigo, body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn delete_cliente_nexus(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(codigo): Path<String>,
    Query(q): Query<ConfirmarMotivoQuery>,
) -> Result<Response, ErroApi> {
    let motivo = q.motivo.unwrap_or_default();
    let r = cad::excluir_cliente_nexus(state.db.pool(), codigo, motivo, autor_de(&ctx), q.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn list_transportadoras(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match cad::listar_transportadoras(state.db.pool()).await {
        Ok(rows) => (StatusCode::OK, Json(rows)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub async fn create_transportadora(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(body): Json<cad::TransportadoraBody>,
) -> Result<Response, ErroApi> {
    let r = cad::salvar_transportadora(state.db.pool(), None, body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn update_transportadora(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<uuid::Uuid>,
    Query(c): Query<Confirmar>,
    Json(body): Json<cad::TransportadoraBody>,
) -> Result<Response, ErroApi> {
    let r = cad::salvar_transportadora(state.db.pool(), Some(id), body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn delete_transportadora(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<uuid::Uuid>,
    Query(q): Query<ConfirmarMotivoQuery>,
) -> Result<Response, ErroApi> {
    let motivo = q.motivo.unwrap_or_default();
    let r = cad::excluir_transportadora(state.db.pool(), id, motivo, autor_de(&ctx), q.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn list_canais_venda(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match cad::listar_canais_venda(state.db.pool()).await {
        Ok(rows) => (StatusCode::OK, Json(rows)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub async fn create_canal_venda(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(body): Json<cad::CanalVendaBody>,
) -> Result<Response, ErroApi> {
    let r = cad::salvar_canal_venda(state.db.pool(), None, body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

pub async fn update_canal_venda(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<uuid::Uuid>,
    Query(c): Query<Confirmar>,
    Json(body): Json<cad::CanalVendaBody>,
) -> Result<Response, ErroApi> {
    let r = cad::salvar_canal_venda(state.db.pool(), Some(id), body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

/// GET /api/vendas/clientes/:codigo/pedidos?status=&days=
pub async fn list_cliente_sales_orders(
    State(state): State<Arc<AppState>>,
    Path(codigo): Path<String>,
    Query(params): Query<SalesOrdersQueryParams>,
) -> impl IntoResponse {
    let pool = state.db.pool();

    let mut qb = sqlx::QueryBuilder::new(SALES_ORDER_SELECT_SQL);
    qb.push("FROM sales_orders WHERE (n_codigo::TEXT = ");
    qb.push_bind(codigo.clone());
    qb.push(" OR cliente_codigo = ");
    qb.push_bind(codigo);
    qb.push(")");

    apply_status_filter(&mut qb, params.status.as_deref());

    if let Some(days) = params.days {
        if days > 0 {
            qb.push(format!(
                " AND d_pedido::date >= (CURRENT_DATE - INTERVAL '{days} days')"
            ));
        }
    }

    qb.push(" ORDER BY d_pedido DESC, n_pedido DESC");

    let atendimentos = match mapa_atendimento(&state).await {
        Ok(m) => m,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };
    match fetch_sales_orders_with_items(pool, qb, &atendimentos).await {
        Ok(sales_orders) => (StatusCode::OK, Json(sales_orders)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

// GET /api/vendas/faltas
pub async fn list_sales_faltas(
    State(state): State<Arc<AppState>>,
    Query(params): Query<FaltasParams>,
) -> impl IntoResponse {
    let pool = state.db.pool();
    let days = params
        .days
        .unwrap_or(crate::core::sales_open::DEFAULT_SALES_FALTAS_DAYS);

    let mut stock_map: HashMap<String, (i64, i64)> = HashMap::new();
    if let Ok(rows) = sqlx::query("SELECT codigo, estoque, producao FROM estoque_atual")
        .fetch_all(pool)
        .await
    {
        for row in rows {
            let code: String = row.get(0);
            let estoque: f64 = row.get(1);
            let producao: f64 = row.get(2);
            stock_map.insert(code, (estoque.round() as i64, producao.round() as i64));
        }
    }

    let mut purchase_transit_map: HashMap<String, i64> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT poi.c_referencia, SUM(poi.n_qtde - poi.n_chegou)
         FROM purchase_order_items poi
         JOIN purchase_orders po ON poi.n_pedido_registro = po.n_registro
         WHERE po.c_status <> 'T' AND (poi.n_qtde > poi.n_chegou)
         GROUP BY poi.c_referencia",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            let code: String = row.get(0);
            let qty: f64 = row.get(1);
            purchase_transit_map.insert(code, qty.round() as i64);
        }
    }

    // Lotes de produção abertos por produto (código sem zero à esquerda) e códigos que são kits.
    let mut lotes_por_produto: HashMap<String, Vec<crate::models::LoteAbertoResumo>> = HashMap::new();
    for l in crate::core::production_reserve::fetch_open_lotes_por_produto(pool).await {
        let chave = l.item_code.trim().trim_start_matches('0').to_string();
        lotes_por_produto.entry(chave).or_default().push(crate::models::LoteAbertoResumo {
            lote: l.lote,
            data: l.data,
            unidades: l.unidades,
        });
    }
    let kits: std::collections::HashSet<String> =
        sqlx::query_scalar::<_, String>("SELECT DISTINCT TRIM(kit_codigo) FROM kit_composicao")
            .fetch_all(pool)
            .await
            .unwrap_or_default()
            .into_iter()
            .collect();
    let kits_montaveis = crate::core::vendas_atendimento::calcular_kits_montaveis_mapa(pool).await;

    let open_st = crate::core::sales_open::OPEN_STATUS_SQL;
    let join_linha = crate::core::regras_produto::JOIN_LINHA_EFETIVA_SQL;
    let active_query = if days > 0 {
        format!(
            "SELECT soi.c_cod_prod, p.descricao,
                    COALESCE(cl.nome_linha, 'Outros/Geral') as nome_linha,
                    soi.n_pedido, soi.d_pedido, so.c_nome, so.c_status,
                    soi.n_qtde, soi.n_qtde_fat, (soi.n_qtde - soi.n_qtde_fat) as falta_qty, so.d_previsao,
                    so.n_codigo
             FROM sales_order_items soi
             JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
             LEFT JOIN produtos p ON soi.c_cod_prod = p.codigo
             {join_linha}
             WHERE {open_st} AND (soi.n_qtde > soi.n_qtde_fat)
               AND so.d_pedido::date >= (CURRENT_DATE - INTERVAL '{days} days')
             ORDER BY soi.c_cod_prod, soi.d_pedido DESC"
        )
    } else {
        format!(
            "SELECT soi.c_cod_prod, p.descricao,
                    COALESCE(cl.nome_linha, 'Outros/Geral') as nome_linha,
                    soi.n_pedido, soi.d_pedido, so.c_nome, so.c_status,
                    soi.n_qtde, soi.n_qtde_fat, (soi.n_qtde - soi.n_qtde_fat) as falta_qty, so.d_previsao,
                    so.n_codigo
             FROM sales_order_items soi
             JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
             LEFT JOIN produtos p ON soi.c_cod_prod = p.codigo
             {join_linha}
             WHERE {open_st} AND (soi.n_qtde > soi.n_qtde_fat)
             ORDER BY soi.c_cod_prod, soi.d_pedido DESC"
        )
    };

    let active_rows = match sqlx::query(&active_query).fetch_all(pool).await {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    let mut active_map: HashMap<String, (String, String, i32, Vec<crate::models::ProductFaltaItem>)> =
        HashMap::new();

    for row in active_rows {
        let code: String = row.get(0);
        let desc: String = row
            .get::<Option<String>, _>(1)
            .unwrap_or_else(|| "Produto Legado".to_string());
        let linha: String = row.get(2);
        let n_pedido = crate::core::pg_row::pg_i32(&row, 3);
        let d_pedido: String = row.get(4);
        let c_nome: Option<String> = row.get(5);
        let c_status: Option<String> = row.get(6);
        let n_qtde = crate::core::pg_row::pg_i32(&row, 7);
        let n_qtde_fat = crate::core::pg_row::pg_i32(&row, 8);
        let falta_qty = crate::core::pg_row::pg_i32(&row, 9);
        let d_previsao: Option<String> = row.get(10);
        let n_codigo = crate::core::pg_row::pg_opt_i32(&row, 11);

        let entry = active_map
            .entry(code.clone())
            .or_insert_with(|| (desc, linha, 0, Vec::new()));
        entry.2 += falta_qty;
        entry.3.push(crate::models::ProductFaltaItem {
            n_pedido,
            d_pedido,
            c_nome,
            c_status,
            n_qtde,
            n_qtde_fat,
            falta: falta_qty,
            d_previsao,
            n_codigo,
        });
    }

    let mut active_groups: Vec<crate::models::ProductFaltaGroup> = active_map
        .into_iter()
        .map(|(code, (desc, linha, total, items))| {
            let (estoque, producao) = stock_map.get(&code).cloned().unwrap_or((0, 0));
            let transit = purchase_transit_map.get(&code).cloned().unwrap_or(0);
            let available = estoque + producao + transit;
            let net = if (total as i64) > available {
                (total as i64) - available
            } else {
                0
            };
            let lotes_abertos = lotes_por_produto
                .get(code.trim().trim_start_matches('0'))
                .cloned()
                .unwrap_or_default();
            let eh_kit = kits.contains(code.trim());
            let (kits_montaveis_agora, acao_sugerida) = if eh_kit {
                match kits_montaveis.get(code.trim()) {
                    Some((q, a)) => (*q, Some((*a).to_string())),
                    None => (0, Some("produzir_componentes".to_string())),
                }
            } else {
                (0, None)
            };
            crate::models::ProductFaltaGroup {
                c_cod_prod: code,
                c_nome_prod: desc,
                c_nome_linha: linha,
                total_falta: total,
                pedidos_afetados: items,
                estoque,
                producao,
                transit_purchase: transit,
                falta_net: net,
                lotes_abertos,
                eh_kit,
                kits_montaveis_agora,
                acao_sugerida,
            }
        })
        .collect();
    active_groups.sort_by(|a, b| b.total_falta.cmp(&a.total_falta));

    let hist_query = if days > 0 {
        format!(
            "SELECT soi.c_cod_prod, p.descricao,
                    COALESCE(cl.nome_linha, 'Outros/Geral') as nome_linha,
                    soi.n_pedido, soi.d_pedido, so.c_nome, so.c_status,
                    soi.n_qtde, soi.n_qtde_fat, (soi.n_qtde - soi.n_qtde_fat) as falta_qty, so.d_previsao
             FROM sales_order_items soi
             JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
             LEFT JOIN produtos p ON soi.c_cod_prod = p.codigo
             {join_linha}
             WHERE COALESCE(so.status_nexus, 'aberto') IN ('faturado', 'despachado', 'cancelado')
               AND (soi.n_qtde > soi.n_qtde_fat)
               AND so.d_pedido::date >= (CURRENT_DATE - INTERVAL '{} days')
             ORDER BY soi.c_cod_prod, soi.d_pedido DESC",
            days
        )
    } else {
        format!("SELECT soi.c_cod_prod, p.descricao,
                COALESCE(cl.nome_linha, 'Outros/Geral') as nome_linha,
                soi.n_pedido, soi.d_pedido, so.c_nome, so.c_status,
                soi.n_qtde, soi.n_qtde_fat, (soi.n_qtde - soi.n_qtde_fat) as falta_qty, so.d_previsao
         FROM sales_order_items soi
         JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
         LEFT JOIN produtos p ON soi.c_cod_prod = p.codigo
         {join_linha}
         WHERE COALESCE(so.status_nexus, 'aberto') IN ('faturado', 'despachado', 'cancelado')
           AND (soi.n_qtde > soi.n_qtde_fat)
         ORDER BY soi.c_cod_prod, soi.d_pedido DESC")
    };

    let hist_rows = match sqlx::query(&hist_query).fetch_all(pool).await {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
                .into_response();
        }
    };

    let mut hist_map: HashMap<String, (String, String, i32, Vec<crate::models::ProductFaltaItem>)> =
        HashMap::new();

    for row in hist_rows {
        let code: String = row.get(0);
        let desc: String = row
            .get::<Option<String>, _>(1)
            .unwrap_or_else(|| "Produto Legado".to_string());
        let linha: String = row.get(2);
        let n_pedido = crate::core::pg_row::pg_i32(&row, 3);
        let d_pedido: String = row.get(4);
        let c_nome: Option<String> = row.get(5);
        let c_status: Option<String> = row.get(6);
        let n_qtde = crate::core::pg_row::pg_i32(&row, 7);
        let n_qtde_fat = crate::core::pg_row::pg_i32(&row, 8);
        let falta_qty = crate::core::pg_row::pg_i32(&row, 9);
        let d_previsao: Option<String> = row.get(10);

        let entry = hist_map
            .entry(code.clone())
            .or_insert_with(|| (desc, linha, 0, Vec::new()));
        entry.2 += falta_qty;
        entry.3.push(crate::models::ProductFaltaItem {
            n_pedido,
            d_pedido,
            c_nome,
            c_status,
            n_qtde,
            n_qtde_fat,
            falta: falta_qty,
            d_previsao,
            n_codigo: None,
        });
    }

    let mut hist_groups: Vec<crate::models::ProductFaltaGroup> = hist_map
        .into_iter()
        .map(|(code, (desc, linha, total, items))| crate::models::ProductFaltaGroup {
            c_cod_prod: code,
            c_nome_prod: desc,
            c_nome_linha: linha,
            total_falta: total,
            pedidos_afetados: items,
            estoque: 0,
            producao: 0,
            transit_purchase: 0,
            falta_net: 0,
            lotes_abertos: Vec::new(),
            eh_kit: false,
            kits_montaveis_agora: 0,
            acao_sugerida: None,
        })
        .collect();
    hist_groups.sort_by(|a, b| b.total_falta.cmp(&a.total_falta));

    (
        StatusCode::OK,
        Json(json!({
            "ativas": active_groups,
            "historicas": hist_groups,
        })),
    )
        .into_response()
}

#[derive(Debug, serde::Deserialize)]
pub struct JanelaFaltasCorpo {
    /// Janela em dias dos pedidos considerados (1 a 365; 0 = sem limite).
    pub dias: i32,
}

/// Janela (dias) usada por Faltas, Pedidos e Clientes: grava a setting `sales_faltas_days_limit`.
/// Escrita em 2 passos, auditada. Devolve `{ antes, depois }`.
pub async fn definir_janela_faltas(
    pool: &sqlx::PgPool,
    dias: i32,
    autor: &str,
    confirmar: bool,
) -> Resp {
    if !(0..=365).contains(&dias) {
        return Err(ErroApi::invalido("A janela deve ter de 1 a 365 dias (0 = sem limite)."));
    }
    gravar_auditado(
        pool,
        "alterar_janela_faltas_venda",
        autor,
        "sales_faltas_days_limit",
        json!({ "dias": dias }),
        confirmar,
        move |c| {
            Box::pin(async move {
                let antes: Option<String> =
                    sqlx::query_scalar("SELECT value FROM settings WHERE key = 'sales_faltas_days_limit' FOR UPDATE")
                        .fetch_optional(&mut *c)
                        .await?;
                sqlx::query(
                    "INSERT INTO settings (key, value) VALUES ('sales_faltas_days_limit', $1)
                     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value",
                )
                .bind(dias.to_string())
                .execute(&mut *c)
                .await?;
                let antes = crate::core::sales_open::parse_faltas_days(antes.as_deref());
                Ok(json!({ "antes": antes, "depois": dias }))
            })
        },
    )
    .await
}

/// PUT /api/vendas/janela-faltas?confirmar= — corpo `{ "dias": N }`.
pub async fn alterar_janela_faltas(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(corpo): Json<JanelaFaltasCorpo>,
) -> Result<Response, ErroApi> {
    let autor = if ctx.display_name.trim().is_empty() { "Operador" } else { ctx.display_name.trim() };
    let r = definir_janela_faltas(state.db.pool(), corpo.dias, autor, c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

/// POST /api/vendas/pedidos?confirmar=
pub async fn create_sales_order_nexus(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(body): Json<ped::CriarPedidoNexusBody>,
) -> Result<Response, ErroApi> {
    let r = ped::criar_pedido_nexus(state.db.pool(), body, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

/// POST /api/vendas/pedidos/:id/enviar-separacao?confirmar=
pub async fn post_enviar_separacao(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(c): Query<Confirmar>,
) -> Result<Response, ErroApi> {
    let r = ped::enviar_pedido_separacao(state.db.pool(), id, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

/// POST /api/vendas/pedidos/:id/faturar?confirmar=
pub async fn post_faturar_pedido(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(c): Query<Confirmar>,
    body: Option<Json<ped::FaturarPedidoBody>>,
) -> Result<Response, ErroApi> {
    let nf = body.and_then(|b| b.0.nota_fiscal);
    let r = ped::faturar_pedido(state.db.pool(), id, nf, autor_de(&ctx), c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

#[derive(Debug, Default, serde::Deserialize)]
pub struct CancelarCorpo {
    #[serde(default)]
    pub motivo: Option<String>,
}

/// POST /api/vendas/pedidos/:id/cancelar?confirmar=&motivo=
pub async fn post_cancelar_pedido(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(q): Query<ConfirmarMotivoQuery>,
    body: Option<Json<CancelarCorpo>>,
) -> Result<Response, ErroApi> {
    let motivo = body
        .and_then(|b| b.0.motivo)
        .filter(|m| !m.trim().is_empty())
        .or(q.motivo)
        .unwrap_or_default();
    let r = ped::cancelar_pedido(state.db.pool(), id, motivo, autor_de(&ctx), q.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}

/// Ações de Vendas descritas para agentes (ver `core::catalogo`).
pub fn acoes_vendas() -> Vec<Acao> {
    const M: &str = "vendas";
    vec![
        Acao::leitura(
            "listar_pedidos_venda",
            M,
            "Lista pedidos de venda com itens, do mais novo ao mais antigo; cada pedido aberto traz `atendimento` (completo, parcial ou sem_estoque: estoque atual dividido do pedido mais antigo ao mais novo). A base tem dezenas de milhares de pedidos: prefira `days`/`status` e use `limite`+`pagina`. Sem `limite` nem `pagina` devolve tudo.",
            "/api/vendas/pedidos",
            vec![
                param("search", "query", "texto", false, "Parte do nome do cliente ou do número do pedido."),
                param("status", "query", "texto", false, "ativos, concluidos, ALL ou o código do status do ERP."),
                param("days", "query", "inteiro", false, "Só pedidos dos últimos N dias."),
                param("limite", "query", "inteiro", false, "Pedidos por página (1 a 1000; 100 se só `pagina` for informada)."),
                param("pagina", "query", "inteiro", false, "Número da página, a partir de 1 (usa `limite`)."),
                param("atendimento", "query", "texto", false, "completo, parcial ou sem_estoque: só pedidos abertos (na janela de faltas) que o estoque atual cobre por inteiro, em parte ou nada."),
            ],
        ),
        Acao::leitura(
            "resumir_pedidos_venda",
            M,
            "Contagens da lista de pedidos de venda: abertos, atrasados (aberto, com residual e previsão vencida), total, residual somado dos abertos e quantos estão prontos (estoque cobre tudo), parciais e sem estoque.",
            "/api/vendas/pedidos/resumo",
            vec![
                param("search", "query", "texto", false, "Parte do nome do cliente ou do número do pedido."),
                param("days", "query", "inteiro", false, "Só pedidos dos últimos N dias."),
            ],
        ),
        Acao::leitura(
            "detalhar_pedido_venda",
            M,
            "Detalhe de um pedido de venda (cabeçalho, itens, residual, `atendimento` e `alocado` por item: quanto do estoque atual fica para o pedido).",
            "/api/vendas/pedidos/detalhe",
            vec![
                param("n_pedido", "query", "inteiro", true, "Número do pedido."),
                param("d_pedido", "query", "data", true, "Data do pedido (AAAA-MM-DD)."),
            ],
        ),
        Acao::leitura(
            "listar_clientes_venda",
            M,
            "Lista os clientes cadastrados na tabela única `clientes` com perfil, matriz (`parentId`), CNPJ/CPF, origem e totais de pedidos no período (`pedidos_total`, `pedidos_abertos`, `valor_abertos`). Filtre por busca ou `perfil`.",
            "/api/vendas/clientes",
            vec![
                param("search", "query", "texto", false, "Parte do nome, código ou CNPJ/CPF."),
                param("days", "query", "inteiro", false, "Janela em dias dos pedidos considerados."),
                param("perfil", "query", "texto", false, "padrao, atacadista, distribuidor ou ecommerce."),
            ],
        ),
        Acao::gravacao(
            "criar_cliente_nexus",
            M,
            "Cadastra um novo cliente próprio no Nexus (`origem='nexus'`) sem depender do ERP DGI, com perfil comercial, CPF/CNPJ, cidade/UF e matriz opcional. Sem `confirmar=true` só devolve prévia; com ele grava e audita.",
            "POST",
            "/api/vendas/clientes",
            true,
            vec![
                param("nome", "corpo", "texto", true, "Razão social ou nome do cliente."),
                param("perfil", "corpo", "texto", false, "padrao, atacadista, distribuidor ou ecommerce."),
                param("cpfCnpj", "corpo", "texto", false, "CPF ou CNPJ."),
                param("parentId", "corpo", "texto", false, "Código do cliente matriz."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "atualizar_cliente_vendas",
            M,
            "Atualiza perfil comercial (`padrao`, `atacadista`, `distribuidor`, `ecommerce`), matriz (`parentId`), nome fantasia, CPF/CNPJ, contato e cidade/UF de um cliente; razão social oficial só muda quando `origem='nexus'`. Em 2 passos com prévia.",
            "PUT",
            "/api/vendas/clientes/:codigo",
            true,
            vec![
                param("codigo", "caminho", "texto", true, "Código único do cliente."),
                param("perfil", "corpo", "texto", false, "padrao, atacadista, distribuidor ou ecommerce."),
                param("ativo", "corpo", "booleano", false, "Ativo ou inativo."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::exclusao(
            "excluir_cliente_nexus",
            M,
            "Exclui permanentemente um cliente criado no Nexus (`origem='nexus'`) sem pedidos ou filiais vinculados. Em 2 passos com prévia, `motivo` obrigatório e cópia salva na auditoria (agentes não podem executar exclusões).",
            "DELETE",
            "/api/vendas/clientes/:codigo",
            vec![
                param("codigo", "caminho", "texto", true, "Código do cliente Nexus."),
                param("confirmar", "query", "booleano", false, "true exclui; ausente só devolve prévia."),
            ],
        ),
        Acao::leitura(
            "listar_transportadoras",
            M,
            "Lista as transportadoras compartilhadas entre Vendas e Expedição (id, nome, cnpj, contato, ativa, origem) cadastradas no sistema.",
            "/api/vendas/transportadoras",
            vec![],
        ),
        Acao::gravacao(
            "criar_transportadora",
            M,
            "Cadastra uma nova transportadora no cadastro compartilhado entre Vendas e Expedição. Sem `confirmar=true` só devolve a prévia; com ele grava e audita.",
            "POST",
            "/api/vendas/transportadoras",
            true,
            vec![
                param("nome", "corpo", "texto", true, "Nome da transportadora."),
                param("cnpj", "corpo", "texto", false, "CNPJ."),
                param("contato", "corpo", "texto", false, "Telefone ou e-mail."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "atualizar_transportadora",
            M,
            "Atualiza nome, CNPJ, contato e status ativo/inativo de uma transportadora compartilhada entre Vendas e Expedição. Em 2 passos com prévia e auditoria.",
            "PUT",
            "/api/vendas/transportadoras/:id",
            true,
            vec![
                param("id", "caminho", "texto", true, "UUID da transportadora."),
                param("nome", "corpo", "texto", true, "Nome da transportadora."),
                param("ativo", "corpo", "booleano", false, "Ativa ou inativa."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::exclusao(
            "excluir_transportadora",
            M,
            "Exclui uma transportadora do cadastro compartilhado entre Vendas e Expedição. Em 2 passos com prévia, `motivo` obrigatório e cópia salva na auditoria (agentes não podem executar exclusões).",
            "DELETE",
            "/api/vendas/transportadoras/:id",
            vec![
                param("id", "caminho", "texto", true, "UUID da transportadora."),
                param("confirmar", "query", "booleano", false, "true exclui; ausente só devolve prévia."),
            ],
        ),
        Acao::leitura(
            "listar_canais_venda",
            M,
            "Lista os canais e plataformas de venda unificados (`ecommerce_platforms`: nome, url, notas e ativa), usados em Vendas e na Expedição.",
            "/api/vendas/canais",
            vec![],
        ),
        Acao::gravacao(
            "criar_canal_venda",
            M,
            "Cadastra um novo canal/plataforma de venda unificado (Mercado Livre, Shopee, Loja Própria, etc.) compartilhado com a Expedição. Em 2 passos com prévia e auditoria.",
            "POST",
            "/api/vendas/canais",
            true,
            vec![
                param("nome", "corpo", "texto", true, "Nome do canal/plataforma."),
                param("url", "corpo", "texto", false, "URL opcional."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "atualizar_canal_venda",
            M,
            "Atualiza nome, URL, observações e status de um canal de venda unificado compartilhado entre Vendas e Expedição. Em 2 passos com prévia e auditoria.",
            "PUT",
            "/api/vendas/canais/:id",
            true,
            vec![
                param("id", "caminho", "texto", true, "UUID do canal."),
                param("nome", "corpo", "texto", true, "Nome do canal."),
                param("ativo", "corpo", "booleano", false, "Ativo ou inativo."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::leitura(
            "listar_pedidos_do_cliente",
            M,
            "Pedidos de venda de um cliente do ERP, do mais novo ao mais antigo, cada um com seus itens e a situação de atendimento (`atendimento`). Filtre por status e janela em dias; para um pedido só use `detalhar_pedido_venda`.",
            "/api/vendas/clientes/:codigo/pedidos",
            vec![
                param("codigo", "caminho", "inteiro", true, "Código do cliente no ERP."),
                param("status", "query", "texto", false, "ativos, concluidos, ALL ou o código do status do ERP."),
                param("days", "query", "inteiro", false, "Só pedidos dos últimos N dias."),
            ],
        ),
        Acao::leitura(
            "listar_faltas_venda",
            M,
            "Produtos com falta nos pedidos em aberto (ativas e históricas), com estoque, produção, compras em trânsito, lotes de produção abertos (`lotes_abertos`) e se o código é kit (`eh_kit`).",
            "/api/vendas/faltas",
            vec![param("days", "query", "inteiro", false, "Janela em dias dos pedidos considerados.")],
        ),
        Acao::gravacao(
            "alterar_janela_faltas_venda",
            M,
            "Altera a janela padrão (dias) das telas de Vendas (Pedidos, Faltas, Clientes). A prévia mostra o valor de antes e o de depois.",
            "PUT",
            "/api/vendas/janela-faltas",
            true,
            vec![
                param("dias", "corpo", "inteiro", true, "Janela em dias (1 a 365; 0 = sem limite)."),
                param("confirmar", "query", "booleano", false, "true grava; sem ele só a prévia."),
            ],
        ),
        Acao::gravacao(
            "criar_pedido_venda",
            M,
            "Cria um pedido de venda próprio no Nexus (`origem='nexus'`) com itens, reserva imediata em estoque, falta para Produção e opção de envio direto para separação na Expedição. Sem `confirmar=true` só devolve a prévia; com ele grava e audita.",
            "POST",
            "/api/vendas/pedidos",
            true,
            vec![
                param("clienteCodigo", "corpo", "texto", false, "Código do cliente cadastrado em `clientes`."),
                param("nomeCliente", "corpo", "texto", false, "Nome do cliente quando não vinculado por código."),
                param("previsao", "corpo", "data", false, "Data prevista de entrega (AAAA-MM-DD)."),
                param("enviarSeparacao", "corpo", "booleano", false, "true já coloca o pedido em `em_separacao`."),
                param("itens", "corpo", "lista", true, "Itens `{ codigo, quantidade, preco?, lote? }`."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "enviar_pedido_separacao",
            M,
            "Envia um pedido de venda em aberto (`status_nexus='aberto'`) para a fila de separação da Expedição (`status_nexus='em_separacao'`). Em 2 passos com prévia e auditoria.",
            "POST",
            "/api/vendas/pedidos/:id/enviar-separacao",
            true,
            vec![
                param("id", "caminho", "inteiro", true, "ID canônico do pedido (`sales_orders.id`)."),
                param("confirmar", "query", "booleano", false, "true confirma envio; ausente só devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "faturar_pedido_venda",
            M,
            "Marca um pedido de venda (`aberto` ou `em_separacao`) como `faturado`, registrando nota fiscal opcional, em 2 passos com prévia e auditoria.",
            "POST",
            "/api/vendas/pedidos/:id/faturar",
            true,
            vec![
                param("id", "caminho", "inteiro", true, "ID canônico do pedido (`sales_orders.id`)."),
                param("notaFiscal", "corpo", "inteiro", false, "Número da NF opcional."),
                param("confirmar", "query", "booleano", false, "true grava; ausente só devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "cancelar_pedido_venda",
            M,
            "Cancela um pedido de venda ainda não despachado (`status_nexus='cancelado'`), exigindo `motivo` obrigatório e mantendo cópia na auditoria, em 2 passos.",
            "POST",
            "/api/vendas/pedidos/:id/cancelar",
            true,
            vec![
                param("id", "caminho", "inteiro", true, "ID canônico do pedido (`sales_orders.id`)."),
                param("motivo", "corpo", "texto", true, "Motivo obrigatório do cancelamento."),
                param("confirmar", "query", "booleano", false, "true cancela; ausente só devolve prévia."),
            ],
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::paginacao;

    #[test]
    fn sem_parametros_nao_pagina() {
        assert_eq!(paginacao(None, None), None);
    }

    #[test]
    fn calcula_limite_e_offset() {
        assert_eq!(paginacao(Some(50), Some(1)), Some((50, 0)));
        assert_eq!(paginacao(Some(50), Some(3)), Some((50, 100)));
        assert_eq!(paginacao(Some(50), None), Some((50, 0)));
        assert_eq!(paginacao(None, Some(2)), Some((100, 100)));
    }

    #[test]
    fn limites_fora_da_faixa_sao_ajustados() {
        assert_eq!(paginacao(Some(0), Some(0)), Some((1, 0)));
        assert_eq!(paginacao(Some(99999), Some(-4)), Some((1000, 0)));
    }
}
