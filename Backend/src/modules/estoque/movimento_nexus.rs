//! Motor único de movimentação local **Nexus-first** em `stock_movements`.
//!
//! Toda operação local que altera saldo físico (Kit montado, Conversão, Ordem Manual postada,
//! Baixa de Corretivo, Laudo CQ aprovado ou Despacho de Expedição) grava imediatamente aqui com
//! `origem = 'nexus'`, `sincronizado_erp = FALSE` e `referencia_chave` única (idempotente),
//! atualizando o saldo local (`estoque_atual` ou `stock_snapshots`) na mesma transação.
//!
//! Quando a Ponte DGI escreve no ERP (`ENTDEV`/`ENTDEVINS`/`Lotes`), marca `sincronizado_erp = TRUE`.
//! Nos syncs `D1`/`D7`, `legacy_db` soma ao saldo ERP apenas os movimentos locais com
//! `sincronizado_erp = FALSE`, evitando qualquer dupla contagem.

use std::collections::HashMap;

use sqlx::{PgConnection, PgPool, Row};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct MovimentoNexusInput {
    pub referencia_chave: String,
    pub item_code: String,
    /// `"produto"` | `"insumo"`. Se `None`, deduz consultando `produtos`.
    pub item_type: Option<String>,
    /// `"entrada"` | `"saida"`.
    pub movement_type: String,
    pub quantity: f64,
    pub date: String,
    pub document_number: String,
    pub details: String,
}

fn normalizar_movimento_tipo(raw: &str) -> &'static str {
    let r = raw.trim().to_ascii_lowercase();
    if r == "entrada" || r == "e" {
        "entrada"
    } else {
        "saida"
    }
}

pub async fn resolver_tipo_item_tx(
    tx: &mut PgConnection,
    code: &str,
    hint: Option<&str>,
) -> Result<&'static str, sqlx::Error> {
    if let Some(h) = hint {
        let low = h.trim().to_ascii_lowercase();
        if low == "produto" {
            return Ok("produto");
        }
        if low == "insumo" {
            return Ok("insumo");
        }
    }
    let eh_prod: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM produtos WHERE TRIM(codigo) = TRIM($1))",
    )
    .bind(code)
    .fetch_one(&mut *tx)
    .await?;
    Ok(if eh_prod { "produto" } else { "insumo" })
}

async fn ajustar_saldo_item_tx(
    tx: &mut PgConnection,
    item_code: &str,
    item_type: &str,
    signed_delta: f64,
) -> Result<(), sqlx::Error> {
    if !signed_delta.is_finite() || signed_delta.abs() <= 1e-12 {
        return Ok(());
    }
    let code = item_code.trim();
    if item_type == "produto" {
        let existe_prod: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM produtos WHERE codigo = $1)",
        )
        .bind(code)
        .fetch_one(&mut *tx)
        .await?;
        if !existe_prod {
            return Ok(());
        }
        sqlx::query(
            "INSERT INTO estoque_atual (codigo, estoque, producao, pedidos_aberto)
             VALUES ($1, $2, 0.0, 0.0)
             ON CONFLICT (codigo) DO UPDATE SET
                 estoque = COALESCE(estoque_atual.estoque, 0.0) + $2",
        )
        .bind(code)
        .bind(signed_delta)
        .execute(&mut *tx)
        .await?;
        return Ok(());
    }

    // Insumo: ajusta o snapshot mais recente; se ainda não existe, cria um snapshot inicial nexus_first (se `items` existir).
    let snap_id: Option<String> = sqlx::query_scalar(
        "SELECT id FROM stock_snapshots
         WHERE TRIM(item_code) = TRIM($1)
         ORDER BY snapshot_date DESC NULLS LAST, id DESC
         LIMIT 1",
    )
    .bind(code)
    .fetch_optional(&mut *tx)
    .await?;

    if let Some(id) = snap_id {
        sqlx::query("UPDATE stock_snapshots SET stock_qty = COALESCE(stock_qty, 0.0) + $2 WHERE id = $1")
            .bind(id)
            .bind(signed_delta)
            .execute(&mut *tx)
            .await?;
        return Ok(());
    }

    let existe_item: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM items WHERE code = $1)",
    )
    .bind(code)
    .fetch_one(&mut *tx)
    .await?;
    if !existe_item {
        return Ok(());
    }

    sqlx::query(
        "INSERT INTO stock_imports (id, filename, source, item_count)
         VALUES ('nexus_first', 'Movimentação Nexus-first', 'nexus', 0)
         ON CONFLICT (id) DO NOTHING",
    )
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO stock_snapshots (id, import_id, item_code, stock_qty, reserved_qty, in_production, in_orders)
         VALUES ($1, 'nexus_first', $2, $3, 0.0, 0.0, 0.0)",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(code)
    .bind(signed_delta)
    .execute(&mut *tx)
    .await?;

    Ok(())
}

/// Grava o movimento em `stock_movements` de forma idempotente via `referencia_chave` e
/// atualiza o saldo local (`estoque_atual` / `stock_snapshots`) dentro da mesma transação.
/// Retorna `Ok(true)` quando um novo movimento foi gravado, ou `Ok(false)` se já existia ou qty <= 0.
pub async fn aplicar_movimento_tx(
    tx: &mut PgConnection,
    input: &MovimentoNexusInput,
) -> Result<bool, sqlx::Error> {
    let ref_key = input.referencia_chave.trim();
    let code = input.item_code.trim();
    if ref_key.is_empty() || code.is_empty() || !input.quantity.is_finite() || input.quantity <= 0.0 {
        return Ok(false);
    }
    let mtype = normalizar_movimento_tipo(&input.movement_type);
    let itype = resolver_tipo_item_tx(tx, code, input.item_type.as_deref()).await?;
    let id = format!("nx_{}", Uuid::new_v4().simple());

    let inserted: Option<String> = sqlx::query_scalar(
        "INSERT INTO stock_movements
            (id, item_code, item_type, movement_type, quantity, date, document_number, details, origem, sincronizado_erp, referencia_chave)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'nexus', FALSE, $9)
         ON CONFLICT (referencia_chave) WHERE referencia_chave IS NOT NULL DO NOTHING
         RETURNING id",
    )
    .bind(&id)
    .bind(code)
    .bind(itype)
    .bind(mtype)
    .bind(input.quantity)
    .bind(&input.date)
    .bind(&input.document_number)
    .bind(&input.details)
    .bind(ref_key)
    .fetch_optional(&mut *tx)
    .await?;

    if inserted.is_none() {
        return Ok(false);
    }

    let delta = if mtype == "entrada" { input.quantity } else { -input.quantity };
    ajustar_saldo_item_tx(tx, code, itype, delta).await?;
    Ok(true)
}

/// Estorna movimentos Nexus ainda **não** enviados ao ERP cujo `referencia_chave LIKE prefixo`
/// (usado ao reabrir Ordem Manual, Kit, Conversão, Baixa ou Despacho antes de sincronizar no DGI).
pub async fn reverter_movimentos_pendentes_tx(
    tx: &mut PgConnection,
    prefixo_like: &str,
) -> Result<usize, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT id, item_code, item_type, movement_type, quantity::float8
         FROM stock_movements
         WHERE origem = 'nexus'
           AND sincronizado_erp = FALSE
           AND referencia_chave LIKE $1
         FOR UPDATE",
    )
    .bind(prefixo_like)
    .fetch_all(&mut *tx)
    .await?;

    let mut count = 0usize;
    for r in rows {
        let id: String = r.get(0);
        let code: String = r.get(1);
        let itype: String = r.get(2);
        let mtype: String = r.get(3);
        let qty: f64 = r.get(4);
        let estorno = if mtype == "entrada" { -qty } else { qty };
        ajustar_saldo_item_tx(tx, &code, &itype, estorno).await?;
        sqlx::query("DELETE FROM stock_movements WHERE id = $1")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
        count += 1;
    }
    Ok(count)
}

/// Marca os movimentos Nexus correspondentes como já enviados ao ERP (`sincronizado_erp = TRUE`)
/// para que o próximo sync `D1`/`D7` não os some duas vezes.
pub async fn marcar_sincronizado_erp(
    pool: &PgPool,
    prefixo_like: &str,
) -> Result<u64, sqlx::Error> {
    let res = sqlx::query(
        "UPDATE stock_movements
         SET sincronizado_erp = TRUE
         WHERE origem = 'nexus' AND sincronizado_erp = FALSE AND referencia_chave LIKE $1",
    )
    .bind(prefixo_like)
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}

/// Soma líquida (`entrada - saida`) dos movimentos locais ainda não sincronizados com o DGI,
/// indexada por `TRIM(item_code)`. Usada nos syncs `D1` (insumos) e `D7` (produtos).
pub async fn deltas_pendentes_por_tipo<'e, E>(
    executor: E,
    item_type: &str,
) -> Result<HashMap<String, f64>, sqlx::Error>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    let rows = sqlx::query(
        "SELECT TRIM(item_code),
                COALESCE(SUM(CASE WHEN movement_type = 'entrada' THEN quantity ELSE -quantity END), 0.0)::float8
         FROM stock_movements
         WHERE origem = 'nexus'
           AND sincronizado_erp = FALSE
           AND item_type = $1
         GROUP BY TRIM(item_code)",
    )
    .bind(item_type)
    .fetch_all(executor)
    .await?;

    let mut out = HashMap::with_capacity(rows.len());
    for r in rows {
        let cod: String = r.get(0);
        let delta: f64 = r.get(1);
        if !cod.is_empty() && delta.abs() > 1e-12 {
            out.insert(cod, delta);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod e9_db_tests {
    use super::*;
    use crate::modules::estoque::ordens_manuais::{
        models::{CreateManualOrderRequest, ManualOrderItemIn},
        servicos::{criar_ordem, postar_ordem, reabrir_ordem},
    };

    #[tokio::test]
    #[ignore = "requer PostgreSQL de teste (NEXUS_TEST_DATABASE_URL)"]
    async fn e9_nexus_first_atualiza_saldo_idempotente_reverte_e_evita_dupla_contagem() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .unwrap_or_else(|_| "postgres://postgres:postgres@127.0.0.1:5433/natumhub_e9_test".into());
        let pool = PgPool::connect(&url).await.expect("conectar postgres E9");

        // Setup produto e insumo de teste
        sqlx::query(
            "INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('9', 'E9') ON CONFLICT DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix, tipo, origem)
             VALUES ('E9.PROD.01', 'Produto E9', '9', 'acabado', 'erp')
             ON CONFLICT (codigo) DO UPDATE SET descricao = EXCLUDED.descricao",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO estoque_atual (codigo, estoque, producao, pedidos_aberto)
             VALUES ('E9.PROD.01', 100.0, 0.0, 0.0)
             ON CONFLICT (codigo) DO UPDATE SET estoque = 100.0",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO items (code, description, unit, controla_estoque, origem)
             VALUES ('9.99.E901', 'Insumo E9', 'UN', TRUE, 'erp')
             ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO stock_imports (id, filename, source, item_count) VALUES ('imp_e9', 'e9', 'ERP', 1) ON CONFLICT DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query("DELETE FROM stock_snapshots WHERE TRIM(item_code) = '9.99.E901'")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO stock_snapshots (id, import_id, item_code, stock_qty, reserved_qty, in_production, in_orders)
             VALUES ('snap_e9_01', 'imp_e9', '9.99.E901', 50.0, 0.0, 0.0, 0.0)",
        )
        .execute(&pool)
        .await
        .unwrap();

        // 1) Aplica movimento idempotente (kit/despacho/ordem) e valida saldo imediato
        let mut tx = pool.begin().await.unwrap();
        let m_prod = MovimentoNexusInput {
            referencia_chave: "E9TEST:PROD:01".into(),
            item_code: "E9.PROD.01".into(),
            item_type: Some("produto".into()),
            movement_type: "entrada".into(),
            quantity: 12.0,
            date: "2026-11-30".into(),
            document_number: "KIT-E9".into(),
            details: "Teste E9 entrada produto".into(),
        };
        assert!(aplicar_movimento_tx(&mut *tx, &m_prod).await.unwrap());
        assert!(!aplicar_movimento_tx(&mut *tx, &m_prod).await.unwrap(), "segunda chamada é idempotente");
        tx.commit().await.unwrap();

        let saldo_prod: f64 =
            sqlx::query_scalar("SELECT estoque::float8 FROM estoque_atual WHERE codigo = 'E9.PROD.01'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!((saldo_prod - 112.0).abs() < 1e-6);

        // Delta pendente antes do DGI = +12.0
        let d_antes = deltas_pendentes_por_tipo(&pool, "produto").await.unwrap();
        assert_eq!(d_antes.get("E9.PROD.01").copied(), Some(12.0));

        // 2) Após marcar sincronizado_erp = TRUE, delta pendente zera (sem contagem dupla com D1/D7!)
        let marcados = marcar_sincronizado_erp(&pool, "E9TEST:%").await.unwrap();
        assert_eq!(marcados, 1);
        let d_depois = deltas_pendentes_por_tipo(&pool, "produto").await.unwrap();
        assert!(d_depois.get("E9.PROD.01").is_none());

        // 3) Ordem manual: postar baixa 7 do insumo na hora; reabrir devolve os 7
        let created = criar_ordem(
            &pool,
            CreateManualOrderRequest {
                kind: "saida".into(),
                record_type: "Uso Interno".into(),
                partner_name: "Parceiro E9 Teste".into(),
                order_date: Some("2026-11-30".into()),
                notes: None,
                items: vec![ManualOrderItemIn {
                    item_code: "9.99.E901".into(),
                    description: Some("Insumo E9".into()),
                    unit: Some("UN".into()),
                    qty: 7.0,
                    notes: None,
                }],
            },
            "Teste E9",
            true,
        )
        .await
        .unwrap();
        let ordem_id = created.resultado["id"].as_i64().unwrap();
        let ordem_num = created.resultado["orderNumber"].as_str().unwrap().to_string();

        postar_ordem(&pool, ordem_id, "Teste E9", true).await.unwrap();
        let snap_pos: f64 = sqlx::query_scalar(
            "SELECT stock_qty::float8 FROM stock_snapshots WHERE TRIM(item_code) = '9.99.E901' ORDER BY snapshot_date DESC, id DESC LIMIT 1",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!((snap_pos - 43.0).abs() < 1e-6);

        reabrir_ordem(&pool, ordem_id, "Teste E9", true).await.unwrap();
        let snap_reab: f64 = sqlx::query_scalar(
            "SELECT stock_qty::float8 FROM stock_snapshots WHERE TRIM(item_code) = '9.99.E901' ORDER BY snapshot_date DESC, id DESC LIMIT 1",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!((snap_reab - 50.0).abs() < 1e-6);

        // Cleanup
        let _ = sqlx::query("DELETE FROM manual_stock_orders WHERE order_number = $1")
            .bind(&ordem_num)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM stock_movements WHERE referencia_chave LIKE 'E9TEST:%' OR document_number = $1")
            .bind(&ordem_num)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM stock_snapshots WHERE TRIM(item_code) = '9.99.E901'").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM estoque_atual WHERE codigo = 'E9.PROD.01'").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM items WHERE code = '9.99.E901'").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo = 'E9.PROD.01'").execute(&pool).await;
    }
}
