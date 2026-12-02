//! E10 (Expedição): fila de Ordens de Separação de Vendas e Despacho com baixa
//! automática de produto acabado (`movimento_nexus::aplicar_movimento_tx`) e rastreio.

use std::collections::HashMap;
use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Row};

use crate::core::acao::{corpo_acao, Confirmar, ErroApi};
use crate::core::sales_open::{STATUS_CANCELADO, STATUS_DESPACHADO};
use crate::handlers::AppState;
use crate::modules::estoque::escrita::{gravar_auditado, Resp};
use crate::modules::estoque::movimento_nexus::{aplicar_movimento_tx, MovimentoNexusInput};
use crate::modules::geral::auth::models::AuthContext;

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OrdensSeparacaoQuery {
    pub status: Option<String>,
    pub search: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DespacharOrdemBody {
    pub transportadora: Option<String>,
    pub codigo_rastreio: Option<String>,
    pub volumes: Option<i32>,
    pub separado_por: Option<String>,
    pub nota_fiscal: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdemSeparacaoItemDto {
    pub codigo: String,
    pub descricao: String,
    pub solicitado: i32,
    pub faturado: i32,
    pub residual: i32,
    pub estoque: f64,
    pub lote: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrdemSeparacaoDto {
    pub id: i64,
    pub n_pedido: i32,
    pub d_pedido: String,
    pub origem: String,
    pub status_nexus: String,
    pub cliente_nome: String,
    pub cliente_codigo: Option<String>,
    pub nota_fiscal: i32,
    pub previsao: Option<String>,
    pub observacoes: Option<String>,
    pub transportadora: Option<String>,
    pub codigo_rastreio: Option<String>,
    pub volumes: Option<i32>,
    pub separado_por: Option<String>,
    pub despachado_em: Option<String>,
    pub despachado_por: Option<String>,
    pub residual_total: i32,
    pub itens: Vec<OrdemSeparacaoItemDto>,
}

pub async fn listar_ordens_separacao(
    pool: &PgPool,
    status: Option<&str>,
    search: Option<&str>,
) -> Result<Vec<OrdemSeparacaoDto>, sqlx::Error> {
    let mut qb = sqlx::QueryBuilder::new(
        "SELECT so.id, so.n_pedido, so.d_pedido, COALESCE(so.origem, 'erp'), \
                COALESCE(so.status_nexus, 'aberto'), COALESCE(NULLIF(TRIM(so.c_nome), ''), 'Consumidor final'), \
                COALESCE(so.cliente_codigo, so.n_codigo::TEXT), COALESCE(so.n_nota_fiscal, 0), \
                so.d_previsao, so.m_observac, so.transportadora, so.codigo_rastreio, \
                so.volumes, so.separado_por, so.despachado_em::text, so.despachado_por \
         FROM sales_orders so \
         WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado'",
    );

    let st = status.map(str::trim).unwrap_or("");
    if st.is_empty() || st == "pendentes" {
        qb.push(" AND COALESCE(so.status_nexus, 'aberto') IN ('em_separacao', 'aberto', 'faturado')");
    } else if st != "todos" {
        qb.push(" AND COALESCE(so.status_nexus, 'aberto') = ");
        qb.push_bind(st.to_string());
    }

    if let Some(q) = search.map(str::trim).filter(|s| !s.is_empty()) {
        let pat = format!("%{q}%");
        qb.push(" AND (COALESCE(so.c_nome, '') ILIKE ");
        qb.push_bind(pat.clone());
        qb.push(" OR CAST(so.n_pedido AS TEXT) LIKE ");
        qb.push_bind(pat.clone());
        qb.push(" OR COALESCE(so.codigo_rastreio, '') ILIKE ");
        qb.push_bind(pat);
        qb.push(")");
    }

    qb.push(
        " ORDER BY CASE COALESCE(so.status_nexus, 'aberto') \
            WHEN 'em_separacao' THEN 0 \
            WHEN 'faturado' THEN 1 \
            WHEN 'aberto' THEN 2 \
            WHEN 'despachado' THEN 3 \
            ELSE 4 END, \
          so.d_pedido DESC, so.id DESC \
         LIMIT 150",
    );

    let rows = qb.build().fetch_all(pool).await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }

    let mut keys_ped: Vec<i32> = Vec::with_capacity(rows.len());
    let mut keys_dp: Vec<String> = Vec::with_capacity(rows.len());
    for r in &rows {
        keys_ped.push(crate::core::pg_row::pg_i32(r, 1));
        keys_dp.push(r.get::<String, _>(2));
    }

    let item_rows = sqlx::query(
        r#"
        SELECT soi.n_pedido, soi.d_pedido, soi.c_cod_prod,
               COALESCE(p.descricao, 'Produto sem cadastro'),
               soi.n_qtde, soi.n_qtde_fat,
               COALESCE(ea.estoque, 0)::float8,
               soi.c_lote
        FROM sales_order_items soi
        INNER JOIN UNNEST($1::int4[], $2::text[]) AS v(n_pedido, d_pedido)
          ON soi.n_pedido = v.n_pedido AND soi.d_pedido = v.d_pedido
        LEFT JOIN produtos p ON p.codigo = soi.c_cod_prod
        LEFT JOIN estoque_atual ea ON ea.codigo = soi.c_cod_prod
        ORDER BY soi.n_registro NULLS LAST, soi.c_cod_prod
        "#,
    )
    .bind(&keys_ped)
    .bind(&keys_dp)
    .fetch_all(pool)
    .await?;

    let mut itens_por_pedido: HashMap<(i32, String), Vec<OrdemSeparacaoItemDto>> = HashMap::new();
    for ir in item_rows {
        let n_ped = crate::core::pg_row::pg_i32(&ir, 0);
        let d_ped: String = ir.get(1);
        let sol = crate::core::pg_row::pg_i32(&ir, 4);
        let fat = crate::core::pg_row::pg_i32(&ir, 5);
        let res = (sol - fat).max(0);
        itens_por_pedido
            .entry((n_ped, d_ped))
            .or_default()
            .push(OrdemSeparacaoItemDto {
                codigo: ir.get(2),
                descricao: ir.get(3),
                solicitado: sol,
                faturado: fat,
                residual: res,
                estoque: crate::core::pg_row::pg_f64(&ir, 6),
                lote: ir.get(7),
            });
    }

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let n_pedido = crate::core::pg_row::pg_i32(&r, 1);
        let d_pedido: String = r.get(2);
        let itens = itens_por_pedido
            .remove(&(n_pedido, d_pedido.clone()))
            .unwrap_or_default();
        let residual_total = itens.iter().map(|i| i.residual).sum();
        out.push(OrdemSeparacaoDto {
            id: crate::core::pg_row::pg_i64(&r, 0),
            n_pedido,
            d_pedido,
            origem: r.get(3),
            status_nexus: r.get(4),
            cliente_nome: r.get(5),
            cliente_codigo: r.get(6),
            nota_fiscal: crate::core::pg_row::pg_i32(&r, 7),
            previsao: r.get(8),
            observacoes: r.get(9),
            transportadora: r.get(10),
            codigo_rastreio: r.get(11),
            volumes: crate::core::pg_row::pg_opt_i32(&r, 12),
            separado_por: r.get(13),
            despachado_em: r.get(14),
            despachado_por: r.get(15),
            residual_total,
            itens,
        });
    }

    Ok(out)
}

pub async fn despachar_ordem_separacao(
    pool: &PgPool,
    id: i64,
    body: DespacharOrdemBody,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let transportadora = body
        .transportadora
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let codigo_rastreio = body
        .codigo_rastreio
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let separado_por = body
        .separado_por
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let volumes = body.volumes.filter(|v| *v > 0);
    let nota_fiscal = body.nota_fiscal.filter(|n| *n > 0);
    let autor_owned = autor.to_string();

    gravar_auditado(
        pool,
        "despachar_ordem_separacao",
        autor,
        &format!("sales_orders:{id}"),
        json!({
            "id": id,
            "transportadora": transportadora,
            "codigoRastreio": codigo_rastreio,
            "volumes": volumes,
            "separadoPor": separado_por,
            "notaFiscal": nota_fiscal,
        }),
        confirmar,
        move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, n_pedido, d_pedido, COALESCE(c_nome, 'Consumidor final'), \
                            COALESCE(status_nexus, 'aberto'), COALESCE(n_nota_fiscal, 0) \
                     FROM sales_orders WHERE id = $1 FOR UPDATE",
                )
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?;

                let Some(row) = row else {
                    return Err(ErroApi::nao_encontrado("Ordem de separação não encontrada."));
                };
                let n_pedido = crate::core::pg_row::pg_i32(&row, 1);
                let d_pedido: String = row.get(2);
                let c_nome: String = row.get(3);
                let status_atual: String = row.get(4);
                let nf_atual = crate::core::pg_row::pg_i32(&row, 5);

                if status_atual == STATUS_DESPACHADO {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} já foi despachado."
                    )));
                }
                if status_atual == STATUS_CANCELADO {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} está cancelado e não pode ser despachado."
                    )));
                }

                let item_rows = sqlx::query(
                    "SELECT TRIM(c_cod_prod), SUM(GREATEST(n_qtde - n_qtde_fat, 0))::float8 \
                     FROM sales_order_items \
                     WHERE n_pedido = $1 AND d_pedido = $2 \
                     GROUP BY TRIM(c_cod_prod)",
                )
                .bind(n_pedido)
                .bind(&d_pedido)
                .fetch_all(&mut *conn)
                .await?;

                let hoje = chrono::Local::now().format("%Y-%m-%d").to_string();
                let nf_final = nota_fiscal.unwrap_or(nf_atual);
                let doc = if nf_final > 0 {
                    format!("PED #{n_pedido} NF {nf_final}")
                } else {
                    format!("PED #{n_pedido}")
                };

                let mut baixas = Vec::new();
                for ir in item_rows {
                    let cod: String = ir.get(0);
                    let qtd = crate::core::pg_row::pg_f64(&ir, 1);
                    if cod.is_empty() || qtd <= 0.0 {
                        continue;
                    }
                    let aplicada = aplicar_movimento_tx(
                        conn,
                        &MovimentoNexusInput {
                            referencia_chave: format!("EXP_PED:{id}:{cod}"),
                            item_code: cod.clone(),
                            item_type: Some("produto".into()),
                            movement_type: "saida".into(),
                            quantity: qtd,
                            date: hoje.clone(),
                            document_number: doc.clone(),
                            details: format!("Despacho Expedição Pedido #{n_pedido} — {c_nome}"),
                        },
                    )
                    .await?;
                    baixas.push(json!({
                        "codigo": cod,
                        "quantidade": qtd,
                        "movimentoNovo": aplicada,
                    }));
                }

                sqlx::query(
                    r#"
                    UPDATE sales_orders
                    SET status_nexus = $2,
                        c_status = 'FT',
                        transportadora = COALESCE($3, transportadora),
                        codigo_rastreio = COALESCE($4, codigo_rastreio),
                        volumes = COALESCE($5, volumes),
                        separado_por = COALESCE($6, separado_por),
                        n_nota_fiscal = CASE WHEN $7 > 0 THEN $7 ELSE n_nota_fiscal END,
                        d_entrega = $8,
                        despachado_em = NOW(),
                        despachado_por = $9
                    WHERE id = $1
                    "#,
                )
                .bind(id)
                .bind(STATUS_DESPACHADO)
                .bind(&transportadora)
                .bind(&codigo_rastreio)
                .bind(volumes)
                .bind(&separado_por)
                .bind(nf_final)
                .bind(&hoje)
                .bind(&autor_owned)
                .execute(&mut *conn)
                .await?;

                Ok(json!({
                    "id": id,
                    "nPedido": n_pedido,
                    "cliente": c_nome,
                    "statusAntes": status_atual,
                    "statusDepois": STATUS_DESPACHADO,
                    "transportadora": transportadora,
                    "codigoRastreio": codigo_rastreio,
                    "volumes": volumes,
                    "separadoPor": separado_por,
                    "baixasEstoque": baixas,
                }))
            })
        },
    )
    .await
}

pub async fn list_ordens_separacao(
    State(state): State<Arc<AppState>>,
    Query(params): Query<OrdensSeparacaoQuery>,
) -> impl IntoResponse {
    match listar_ordens_separacao(
        state.db.pool(),
        params.status.as_deref(),
        params.search.as_deref(),
    )
    .await
    {
        Ok(lista) => (StatusCode::OK, Json(lista)).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub async fn post_despachar_ordem(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(c): Query<Confirmar>,
    Json(body): Json<DespacharOrdemBody>,
) -> Result<Response, ErroApi> {
    let autor = if ctx.display_name.trim().is_empty() {
        "Operador"
    } else {
        ctx.display_name.trim()
    };
    let r = despachar_ordem_separacao(state.db.pool(), id, body, autor, c.confirmar).await?;
    Ok((StatusCode::OK, Json(corpo_acao(&r))).into_response())
}
