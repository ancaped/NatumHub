//! Serviços E10 (Vendas): criação de pedidos próprios no Nexus (`origem = 'nexus'`)
//! e transições canônicas (`aberto` -> `em_separacao` -> `faturado` / `cancelado`),
//! com prévia em 2 passos (`?confirmar=true`) e cálculo imediato de reserva × falta.

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgPool, Row};

use crate::core::acao::ErroApi;
use crate::core::sales_open::{
    STATUS_ABERTO, STATUS_CANCELADO, STATUS_DESPACHADO, STATUS_EM_SEPARACAO, STATUS_FATURADO,
};
use crate::modules::estoque::escrita::{gravar_auditado, Resp};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CriarPedidoItemInput {
    pub codigo: String,
    pub quantidade: i32,
    #[serde(default)]
    pub preco: Option<f64>,
    #[serde(default)]
    pub lote: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CriarPedidoNexusBody {
    pub cliente_codigo: Option<String>,
    pub nome_cliente: Option<String>,
    pub previsao: Option<String>,
    pub observacoes: Option<String>,
    #[serde(default)]
    pub enviar_separacao: bool,
    pub itens: Vec<CriarPedidoItemInput>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FaturarPedidoBody {
    pub nota_fiscal: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemReservaFaltaPreview {
    pub codigo: String,
    pub descricao: String,
    pub solicitado: i32,
    pub estoque_disponivel: f64,
    pub reservado_agora: f64,
    pub falta_producao: f64,
}

pub async fn criar_pedido_nexus(
    pool: &PgPool,
    body: CriarPedidoNexusBody,
    autor: &str,
    confirmar: bool,
) -> Resp {
    if body.itens.is_empty() {
        return Err(ErroApi::invalido("Informe ao menos um item para o pedido."));
    }
    let mut itens_norm = Vec::with_capacity(body.itens.len());
    for it in &body.itens {
        let cod = it.codigo.trim().to_string();
        if cod.is_empty() {
            return Err(ErroApi::invalido("Código do produto obrigatório em todos os itens."));
        }
        if it.quantidade <= 0 {
            return Err(ErroApi::invalido(format!(
                "Quantidade do produto {cod} deve ser maior que zero."
            )));
        }
        let preco = it.preco.unwrap_or(0.0).max(0.0);
        let lote = it
            .lote
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        itens_norm.push((cod, it.quantidade, preco, lote));
    }

    let cliente_codigo = body
        .cliente_codigo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let nome_manual = body
        .nome_cliente
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    if cliente_codigo.is_none() && nome_manual.is_none() {
        return Err(ErroApi::invalido("Informe o cliente ou o nome do cliente."));
    }

    let previsao = body
        .previsao
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(10).collect::<String>());
    let observacoes = body
        .observacoes
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let status_destino = if body.enviar_separacao {
        STATUS_EM_SEPARACAO
    } else {
        STATUS_ABERTO
    };
    let c_status_compat = if body.enviar_separacao { "EX" } else { "PP" };

    let entrada = json!({
        "clienteCodigo": cliente_codigo,
        "nomeCliente": nome_manual,
        "previsao": previsao,
        "enviarSeparacao": body.enviar_separacao,
        "itensCount": itens_norm.len(),
    });

    gravar_auditado(
        pool,
        "criar_pedido_venda",
        autor,
        "sales_orders",
        entrada,
        confirmar,
        move |conn| {
            Box::pin(async move {
                let (c_nome, n_codigo_num, resolved_codigo): (String, Option<i32>, Option<String>) =
                    if let Some(ref cod) = cliente_codigo {
                        let row = sqlx::query(
                            "SELECT codigo, nome FROM clientes WHERE codigo = $1 LIMIT 1",
                        )
                        .bind(cod)
                        .fetch_optional(&mut *conn)
                        .await?;
                        match row {
                            Some(r) => {
                                let c: String = r.get(0);
                                let n: String = r.get(1);
                                let num = c.parse::<i32>().ok();
                                (nome_manual.clone().unwrap_or(n), num, Some(c))
                            }
                            None => {
                                return Err(ErroApi::nao_encontrado(format!(
                                    "Cliente '{cod}' não encontrado em `clientes`."
                                )));
                            }
                        }
                    } else {
                        (
                            nome_manual.clone().unwrap_or_else(|| "Consumidor final".into()),
                            None,
                            None,
                        )
                    };

                // Verifica disponibilidade atual por SKU antes de inserir o pedido.
                let mut resumo_itens: Vec<ItemReservaFaltaPreview> =
                    Vec::with_capacity(itens_norm.len());
                let mut valor_total = 0.0_f64;

                for (cod, qtd, preco, _lote) in &itens_norm {
                    let row = sqlx::query(
                        r#"
                        SELECT COALESCE(p.descricao, 'Produto sem cadastro'),
                               COALESCE(ea.estoque, 0)::float8,
                               COALESCE((
                                   SELECT SUM(GREATEST(soi.n_qtde - soi.n_qtde_fat, 0))
                                   FROM sales_order_items soi
                                   JOIN sales_orders so
                                     ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
                                   WHERE soi.c_cod_prod = $1
                                     AND COALESCE(so.status_nexus, 'aberto') IN ('aberto', 'em_separacao')
                               ), 0)::float8
                        FROM (SELECT $1::text AS codigo) ref
                        LEFT JOIN produtos p ON p.codigo = ref.codigo
                        LEFT JOIN estoque_atual ea ON ea.codigo = ref.codigo
                        "#,
                    )
                    .bind(cod)
                    .fetch_one(&mut *conn)
                    .await?;

                    let desc: String = row.get(0);
                    let estoque_bruto = crate::core::pg_row::pg_f64(&row, 1);
                    let ja_comprometido = crate::core::pg_row::pg_f64(&row, 2);
                    let estoque_disp = (estoque_bruto - ja_comprometido).max(0.0);
                    let reservado = (f64::from(*qtd)).min(estoque_disp);
                    let falta = (f64::from(*qtd) - reservado).max(0.0);
                    valor_total += f64::from(*qtd) * *preco;

                    resumo_itens.push(ItemReservaFaltaPreview {
                        codigo: cod.clone(),
                        descricao: desc,
                        solicitado: *qtd,
                        estoque_disponivel: estoque_disp,
                        reservado_agora: reservado,
                        falta_producao: falta,
                    });
                }

                let n_pedido: i32 = sqlx::query_scalar::<_, i64>(
                    "SELECT nextval('seq_sales_orders_nexus')",
                )
                .fetch_one(&mut *conn)
                .await? as i32;
                let d_pedido = chrono::Local::now().format("%Y-%m-%d").to_string();

                let id: i64 = sqlx::query_scalar(
                    r#"
                    INSERT INTO sales_orders (
                        n_pedido, d_pedido, n_codigo, c_nome, n_valor_tot, c_status,
                        n_nota_fiscal, d_previsao, m_observac, origem, status_nexus, cliente_codigo
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, 'nexus', $9, $10)
                    RETURNING id
                    "#,
                )
                .bind(n_pedido)
                .bind(&d_pedido)
                .bind(n_codigo_num)
                .bind(&c_nome)
                .bind(valor_total)
                .bind(c_status_compat)
                .bind(&previsao)
                .bind(&observacoes)
                .bind(status_destino)
                .bind(&resolved_codigo)
                .fetch_one(&mut *conn)
                .await?;

                for (idx, (cod, qtd, preco, lote)) in itens_norm.iter().enumerate() {
                    sqlx::query(
                        r#"
                        INSERT INTO sales_order_items (
                            n_pedido, d_pedido, n_registro, c_cod_prod, n_qtde, n_qtde_fat, n_preco, c_lote
                        )
                        VALUES ($1, $2, $3, $4, $5, 0, $6, $7)
                        "#,
                    )
                    .bind(n_pedido)
                    .bind(&d_pedido)
                    .bind((idx + 1) as i32)
                    .bind(cod)
                    .bind(*qtd)
                    .bind(*preco)
                    .bind(lote)
                    .execute(&mut *conn)
                    .await?;
                }

                let faltas: Vec<&ItemReservaFaltaPreview> = resumo_itens
                    .iter()
                    .filter(|i| i.falta_producao > 0.0)
                    .collect();

                Ok(json!({
                    "id": id,
                    "nPedido": n_pedido,
                    "dPedido": d_pedido,
                    "origem": "nexus",
                    "statusNexus": status_destino,
                    "clienteNome": c_nome,
                    "valorTotal": valor_total,
                    "itens": resumo_itens,
                    "temFaltaProducao": !faltas.is_empty(),
                    "itensComFalta": faltas.len(),
                }))
            })
        },
    )
    .await
}

pub async fn enviar_pedido_separacao(
    pool: &PgPool,
    id: i64,
    autor: &str,
    confirmar: bool,
) -> Resp {
    gravar_auditado(
        pool,
        "enviar_pedido_separacao",
        autor,
        &format!("sales_orders:{id}"),
        json!({ "id": id }),
        confirmar,
        move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, n_pedido, d_pedido, c_nome, status_nexus \
                     FROM sales_orders WHERE id = $1 FOR UPDATE",
                )
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?;

                let Some(row) = row else {
                    return Err(ErroApi::nao_encontrado("Pedido não encontrado."));
                };
                let n_pedido = crate::core::pg_row::pg_i32(&row, 1);
                let d_pedido: String = row.get(2);
                let c_nome: Option<String> = row.get(3);
                let status_atual: String = row.get(4);

                if matches!(
                    status_atual.as_str(),
                    STATUS_DESPACHADO | STATUS_CANCELADO | STATUS_FATURADO
                ) {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} está '{status_atual}' e não pode ir para separação."
                    )));
                }
                if status_atual == STATUS_EM_SEPARACAO {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} já está em separação."
                    )));
                }

                let residual_total: i64 = sqlx::query_scalar(
                    "SELECT COALESCE(SUM(GREATEST(n_qtde - n_qtde_fat, 0)), 0)::bigint \
                     FROM sales_order_items WHERE n_pedido = $1 AND d_pedido = $2",
                )
                .bind(n_pedido)
                .bind(&d_pedido)
                .fetch_one(&mut *conn)
                .await?;

                sqlx::query(
                    "UPDATE sales_orders \
                     SET status_nexus = $2, \
                         c_status = CASE WHEN COALESCE(origem, 'erp') = 'nexus' THEN 'EX' ELSE c_status END \
                     WHERE id = $1",
                )
                .bind(id)
                .bind(STATUS_EM_SEPARACAO)
                .execute(&mut *conn)
                .await?;

                Ok(json!({
                    "id": id,
                    "nPedido": n_pedido,
                    "dPedido": d_pedido,
                    "cliente": c_nome,
                    "statusAntes": status_atual,
                    "statusDepois": STATUS_EM_SEPARACAO,
                    "residualUnidades": residual_total,
                }))
            })
        },
    )
    .await
}

pub async fn faturar_pedido(
    pool: &PgPool,
    id: i64,
    nota_fiscal: Option<i32>,
    autor: &str,
    confirmar: bool,
) -> Resp {
    gravar_auditado(
        pool,
        "faturar_pedido_venda",
        autor,
        &format!("sales_orders:{id}"),
        json!({ "id": id, "notaFiscal": nota_fiscal }),
        confirmar,
        move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, n_pedido, d_pedido, c_nome, status_nexus, n_nota_fiscal \
                     FROM sales_orders WHERE id = $1 FOR UPDATE",
                )
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?;

                let Some(row) = row else {
                    return Err(ErroApi::nao_encontrado("Pedido não encontrado."));
                };
                let n_pedido = crate::core::pg_row::pg_i32(&row, 1);
                let c_nome: Option<String> = row.get(3);
                let status_atual: String = row.get(4);
                let nf_atual = crate::core::pg_row::pg_i32(&row, 5);

                if matches!(status_atual.as_str(), STATUS_DESPACHADO | STATUS_CANCELADO) {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} está '{status_atual}' e não pode ser faturado."
                    )));
                }
                if status_atual == STATUS_FATURADO {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} já está faturado."
                    )));
                }
                let nf_final = nota_fiscal.unwrap_or(nf_atual).max(0);

                sqlx::query(
                    "UPDATE sales_orders \
                     SET status_nexus = $2, n_nota_fiscal = $3, c_status = 'FT' \
                     WHERE id = $1",
                )
                .bind(id)
                .bind(STATUS_FATURADO)
                .bind(nf_final)
                .execute(&mut *conn)
                .await?;

                Ok(json!({
                    "id": id,
                    "nPedido": n_pedido,
                    "cliente": c_nome,
                    "statusAntes": status_atual,
                    "statusDepois": STATUS_FATURADO,
                    "notaFiscal": nf_final,
                }))
            })
        },
    )
    .await
}

pub async fn cancelar_pedido(
    pool: &PgPool,
    id: i64,
    motivo: String,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let motivo = motivo.trim().to_string();
    if motivo.is_empty() {
        return Err(ErroApi::invalido("Informe o motivo do cancelamento."));
    }
    gravar_auditado(
        pool,
        "cancelar_pedido_venda",
        autor,
        &format!("sales_orders:{id}"),
        json!({ "id": id, "motivo": motivo }),
        confirmar,
        move |conn| {
            Box::pin(async move {
                let row = sqlx::query(
                    "SELECT id, n_pedido, d_pedido, c_nome, status_nexus, origem, n_valor_tot \
                     FROM sales_orders WHERE id = $1 FOR UPDATE",
                )
                .bind(id)
                .fetch_optional(&mut *conn)
                .await?;

                let Some(row) = row else {
                    return Err(ErroApi::nao_encontrado("Pedido não encontrado."));
                };
                let n_pedido = crate::core::pg_row::pg_i32(&row, 1);
                let d_pedido: String = row.get(2);
                let c_nome: Option<String> = row.get(3);
                let status_atual: String = row.get(4);
                let origem: String = row.get(5);
                let valor = crate::core::pg_row::pg_f64(&row, 6);

                if status_atual == STATUS_CANCELADO {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} já está cancelado."
                    )));
                }
                if status_atual == STATUS_DESPACHADO {
                    return Err(ErroApi::conflito(format!(
                        "Pedido #{n_pedido} já foi despachado e baixou estoque."
                    )));
                }

                sqlx::query(
                    "UPDATE sales_orders SET status_nexus = $2, c_status = 'CA' WHERE id = $1",
                )
                .bind(id)
                .bind(STATUS_CANCELADO)
                .execute(&mut *conn)
                .await?;

                Ok(json!({
                    "id": id,
                    "nPedido": n_pedido,
                    "statusAntes": status_atual,
                    "statusDepois": STATUS_CANCELADO,
                    "motivo": motivo,
                    "copia": {
                        "nPedido": n_pedido,
                        "dPedido": d_pedido,
                        "cliente": c_nome,
                        "origem": origem,
                        "valorTotal": valor,
                        "statusAnterior": status_atual,
                    }
                }))
            })
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "requer PostgreSQL ativo (NEXUS_TEST_DATABASE_URL)"]
    async fn e10_contrato_pedido_nexus_separacao_despacho_e_falta() {
        let Ok(url) = std::env::var("NEXUS_TEST_DATABASE_URL") else {
            return;
        };
        let pool = PgPool::connect(&url).await.expect("conecta Postgres de teste");
        crate::modules::geral::postgres_bootstrap::commands::run_schema_migrations(&pool)
            .await
            .expect("migrações");

        // Setup produto acabado + saldo inicial (5 un) + cliente nexus
        let prod_cod = "E10PROD01";
        let cli_cod = "CLI-E10-01";
        let _ = sqlx::query(
            "DELETE FROM stock_movements WHERE referencia_chave LIKE 'EXP_PED:%' OR item_code = $1",
        )
        .bind(prod_cod)
        .execute(&pool)
        .await;
        let _ = sqlx::query(
            "DELETE FROM sales_order_items WHERE c_cod_prod = $1 OR n_pedido >= 900000",
        )
        .bind(prod_cod)
        .execute(&pool)
        .await;
        let _ = sqlx::query("DELETE FROM sales_orders WHERE origem = 'nexus' OR n_pedido = 880101")
            .execute(&pool)
            .await;

        sqlx::query(
            "INSERT INTO config_linhas (linha_prefix, nome_linha) \
             VALUES ('DEFAULT', 'Geral') \
             ON CONFLICT (linha_prefix) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, tipo, linha_prefix) \
             VALUES ($1, 'Produto Teste E10', 'acabado', 'DEFAULT') \
             ON CONFLICT (codigo) DO UPDATE SET descricao = EXCLUDED.descricao",
        )
        .bind(prod_cod)
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO estoque_atual (codigo, estoque, producao) \
             VALUES ($1, 5.0, 0.0) \
             ON CONFLICT (codigo) DO UPDATE SET estoque = 5.0",
        )
        .bind(prod_cod)
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO clientes (codigo, nome, perfil, ativo, origem) \
             VALUES ($1, 'Cliente Contrato E10', 'padrao', TRUE, 'nexus') \
             ON CONFLICT (codigo) DO UPDATE SET nome = EXCLUDED.nome",
        )
        .bind(cli_cod)
        .execute(&pool)
        .await
        .unwrap();

        // 1) Pedido de 8 un (estoque 5 un -> 5 reservadas, 3 em falta)
        let prev = criar_pedido_nexus(
            &pool,
            CriarPedidoNexusBody {
                cliente_codigo: Some(cli_cod.into()),
                nome_cliente: None,
                previsao: Some("2026-12-10".into()),
                observacoes: Some("Teste contrato E10".into()),
                enviar_separacao: false,
                itens: vec![CriarPedidoItemInput {
                    codigo: prod_cod.into(),
                    quantidade: 8,
                    preco: Some(12.5),
                    lote: None,
                }],
            },
            "tester",
            false,
        )
        .await
        .expect("prévia criação");
        assert!(prev.confirmar.is_some());
        assert_eq!(prev.resultado["temFaltaProducao"], json!(true));
        assert_eq!(prev.resultado["itens"][0]["faltaProducao"], json!(3.0));

        // Não gravou na prévia
        let count_prev: i64 =
            sqlx::query_scalar("SELECT COUNT(*)::bigint FROM sales_orders WHERE cliente_codigo = $1")
                .bind(cli_cod)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(count_prev, 0);

        // Confirma criação
        let criado = criar_pedido_nexus(
            &pool,
            CriarPedidoNexusBody {
                cliente_codigo: Some(cli_cod.into()),
                nome_cliente: None,
                previsao: Some("2026-12-10".into()),
                observacoes: Some("Teste contrato E10".into()),
                enviar_separacao: false,
                itens: vec![CriarPedidoItemInput {
                    codigo: prod_cod.into(),
                    quantidade: 8,
                    preco: Some(12.5),
                    lote: None,
                }],
            },
            "tester",
            true,
        )
        .await
        .expect("confirma criação");
        assert!(criado.confirmar.is_none());
        let id = criado.resultado["id"].as_i64().unwrap();
        assert_eq!(criado.resultado["statusNexus"], json!("aberto"));

        // 2) Pedido entra imediatamente na regra canônica de reserva (atendimento) e residual (Produção)
        let residual_map = crate::core::sales_open::fetch_residual_map(&pool, 0)
            .await
            .unwrap();
        assert_eq!(residual_map.get(prod_cod).copied(), Some(8));

        // 3) Envia para separação -> aparece em ordens de separação da Expedição
        let sep = enviar_pedido_separacao(&pool, id, "tester", true)
            .await
            .expect("enviar separação");
        assert_eq!(sep.resultado["statusDepois"], json!("em_separacao"));

        let ordens = crate::modules::expedicao::ordens_separacao::listar_ordens_separacao(
            &pool,
            Some("em_separacao"),
            None,
        )
        .await
        .expect("listar ordens separacao");
        assert!(ordens.iter().any(|o| o.id == id && o.status_nexus == "em_separacao"));

        // 4) Despacho na Expedição -> grava rastreio e baixa produto acabado + cria movimento nexus
        let desp = crate::modules::expedicao::ordens_separacao::despachar_ordem_separacao(
            &pool,
            id,
            crate::modules::expedicao::ordens_separacao::DespacharOrdemBody {
                transportadora: Some("Jadlog".into()),
                codigo_rastreio: Some("BR-E10-999".into()),
                volumes: Some(2),
                separado_por: Some("Carlos".into()),
                nota_fiscal: Some(4321),
            },
            "tester",
            true,
        )
        .await
        .expect("despacho");
        assert_eq!(desp.resultado["statusDepois"], json!("despachado"));
        assert_eq!(desp.resultado["codigoRastreio"], json!("BR-E10-999"));

        // Estoque atualizado: 5.0 - 8.0 = -3.0 (regra real do estoque Nexus-first E9 + E10)
        let saldo_apos: f64 =
            sqlx::query_scalar("SELECT estoque::float8 FROM estoque_atual WHERE codigo = $1")
                .bind(prod_cod)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert!((saldo_apos - (-3.0)).abs() < 0.001);

        let mov_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::bigint FROM stock_movements \
             WHERE referencia_chave = $1 AND origem = 'nexus' AND sincronizado_erp = FALSE",
        )
        .bind(format!("EXP_PED:{id}:{prod_cod}"))
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(mov_count, 1);

        // Pedido despachado sai da demanda residual em aberto
        let residual_apos = crate::core::sales_open::fetch_residual_map(&pool, 0)
            .await
            .unwrap();
        assert_eq!(residual_apos.get(prod_cod).copied(), None);

        // Limpeza
        let _ = sqlx::query("DELETE FROM stock_movements WHERE referencia_chave LIKE 'EXP_PED:%'")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM sales_order_items WHERE c_cod_prod = $1")
            .bind(prod_cod)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM sales_orders WHERE id = $1")
            .bind(id)
            .execute(&pool)
            .await;
    }
}
