use serde_json::json;
use sqlx::PgPool;
use tiberius::Client;
use tokio::net::TcpStream;
use tokio_util::compat::Compat;

use super::client::{
    connect_sql_server, escrita_conversao_habilitada, escrita_fisco_habilitada,
    escrita_kits_habilitada,
};
use super::contrato::{
    AlvoEscritaMovimento, ErroIntegracaoDgi, LaudoQualidadeNexus, ResultadoGravacaoDgi,
    ResultadoLaudosDgi, SolicitacaoMovimentoNexus,
};
use super::tradutor::{traduzir_linhas_para_dgi, LinhaDgiTraduzida};

/// Valida que códigos usados em consulta `IN (...)` seguem o padrão estrito da fábrica.
pub fn codigo_item_seguro(c: &str) -> bool {
    !c.is_empty() && c.len() <= 30 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ".-_ ".contains(ch))
}

/// Grava linhas de movimentação traduzidas para `ENTDEV`/`ENTDEVINS` no SQL Server em transação,
/// respeitando as chaves da Ponte DGI e salvando backup prévio em `kit_erp_lancamentos`.
#[allow(clippy::too_many_arguments)]
pub async fn gravar_lancamento_movimentos(
    pool: &PgPool,
    alvo: AlvoEscritaMovimento,
    solicitacao: &SolicitacaoMovimentoNexus,
    tipo_txt: &str,
    ordem_id: i64,
    numero: &str,
    produto: &str,
    tabela_ordem: &str,
    operador: &str,
) -> Result<ResultadoGravacaoDgi, ErroIntegracaoDgi> {
    gravar_lancamento_movimentos_com_registro(
        pool,
        alvo,
        solicitacao,
        tipo_txt,
        ordem_id,
        numero,
        produto,
        tabela_ordem,
        operador,
        None,
    )
    .await
}

/// Variante que permite reutilizar um registro prévio em `kit_erp_lancamentos` (usado pela `dgi_outbox`).
#[allow(clippy::too_many_arguments)]
pub async fn gravar_lancamento_movimentos_com_registro(
    pool: &PgPool,
    alvo: AlvoEscritaMovimento,
    solicitacao: &SolicitacaoMovimentoNexus,
    tipo_txt: &str,
    ordem_id: i64,
    numero: &str,
    produto: &str,
    tabela_ordem: &str,
    operador: &str,
    lancamento_id_existente: Option<i64>,
) -> Result<ResultadoGravacaoDgi, ErroIntegracaoDgi> {
    if solicitacao.linhas.iter().any(|l| !codigo_item_seguro(&l.codigo)) {
        return Err(ErroIntegracaoDgi::Falha(
            "Há código de item fora do padrão; o lançamento foi recusado.".into(),
        ));
    }

    let chave_ok = match alvo {
        AlvoEscritaMovimento::Kits => escrita_kits_habilitada(pool).await,
        AlvoEscritaMovimento::Conversao => escrita_conversao_habilitada(pool).await,
    };
    if !chave_ok {
        let nome = match alvo {
            AlvoEscritaMovimento::Kits => "escrita de kits",
            AlvoEscritaMovimento::Conversao => "escrita de conversão",
        };
        return Err(ErroIntegracaoDgi::Desligada(format!(
            "Ponte DGI: a {nome} no DGI está desligada nas Configurações Gerais."
        )));
    }

    let mut sql = connect_sql_server(pool)
        .await
        .map_err(|e| ErroIntegracaoDgi::Indisponivel(format!("Sem conexão com o ERP: {e}")))?;
    let hoje = chrono::Local::now().format("%Y%m%d").to_string();
    let hora = chrono::Local::now().format("%H:%M:%S").to_string();
    let oper: String = operador.to_uppercase().chars().take(20).collect();

    let traduzidas = traduzir_linhas_para_dgi(&solicitacao.linhas);
    let lista = |prod: bool| -> String {
        traduzidas
            .iter()
            .filter(|l| l.eh_produto_acabado == prod)
            .map(|l| format!("'{}'", l.codigo))
            .collect::<Vec<_>>()
            .join(",")
    };
    let mut backup = serde_json::Map::new();
    for (prod, tabela, col) in [(true, "Produtos", "cCodProd"), (false, "Insumos", "cReferencia")] {
        let itens = lista(prod);
        if itens.is_empty() {
            continue;
        }
        let q = format!(
            "SELECT {col}, CAST(nQtdeEstoque AS FLOAT) FROM {tabela} WITH (NOLOCK) WHERE {col} IN ({itens})"
        );
        let rows = sql
            .simple_query(q)
            .await
            .map_err(|e| ErroIntegracaoDgi::Falha(format!("Erro ao ler o saldo atual: {e}")))?
            .into_first_result()
            .await
            .map_err(|e| ErroIntegracaoDgi::Falha(format!("Erro ao ler o saldo atual: {e}")))?;
        for r in rows {
            let cod: &str = r.get(0).unwrap_or("");
            let saldo: f64 = r.get(1).unwrap_or(0.0);
            backup.insert(format!("{tabela}:{}", cod.trim()), json!(saldo));
        }
    }

    let lanc_id: i64 = if let Some(id_existente) = lancamento_id_existente {
        sqlx::query("UPDATE kit_erp_lancamentos SET backup_antes = $2 WHERE id = $1")
            .bind(id_existente)
            .bind(serde_json::Value::Object(backup))
            .execute(pool)
            .await
            .map_err(|e| ErroIntegracaoDgi::Falha(format!("Não consegui atualizar o backup: {e}")))?;
        id_existente
    } else {
        sqlx::query_scalar(
            "INSERT INTO kit_erp_lancamentos (ordem_id, ordem_numero, tipo, kit_codigo, observacao, linhas, backup_antes, criado_por)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
        )
        .bind(ordem_id)
        .bind(numero)
        .bind(tipo_txt)
        .bind(produto)
        .bind(&solicitacao.observacao)
        .bind(json!(&solicitacao.linhas))
        .bind(serde_json::Value::Object(backup))
        .bind(operador)
        .fetch_one(pool)
        .await
        .map_err(|e| ErroIntegracaoDgi::Falha(format!("Não consegui guardar o backup: {e}")))?
    };

    let resultado =
        escrever_entdev_no_sql_server(&mut sql, &solicitacao.observacao, &traduzidas, &hoje, &hora, &oper).await;
    match resultado {
        Ok(n) => {
            let _ = sqlx::query(
                "UPDATE kit_erp_lancamentos SET status='gravado', data_registro=$2, n_registro=$3 WHERE id=$1",
            )
            .bind(lanc_id)
            .bind(&hoje)
            .bind(n)
            .execute(pool)
            .await;
            let lancada = if matches!(tipo_txt, "desmontagem" | "reversao") { 0 } else { 1 };
            let _ = sqlx::query(&format!("UPDATE {tabela_ordem} SET erp_launched = {lancada} WHERE id = $1"))
                .bind(ordem_id)
                .execute(pool)
                .await;
            let prefixo = match alvo {
                AlvoEscritaMovimento::Kits => format!("KIT:{ordem_id}:%"),
                AlvoEscritaMovimento::Conversao => format!("VIRA:{ordem_id}:%"),
            };
            let _ = crate::modules::estoque::movimento_nexus::marcar_sincronizado_erp(pool, &prefixo).await;
            Ok(ResultadoGravacaoDgi {
                lancamento_id: lanc_id,
                data_registro: hoje,
                n_registro: n,
            })
        }
        Err(e) => {
            let _ = sqlx::query("UPDATE kit_erp_lancamentos SET status='erro', erro=$2 WHERE id=$1")
                .bind(lanc_id)
                .bind(&e)
                .execute(pool)
                .await;
            Err(ErroIntegracaoDgi::Falha(e))
        }
    }
}

async fn escrever_entdev_no_sql_server(
    sql: &mut Client<Compat<TcpStream>>,
    observacao: &str,
    linhas: &[LinhaDgiTraduzida],
    hoje: &str,
    hora: &str,
    oper: &str,
) -> Result<i32, String> {
    async fn exec(sql: &mut Client<Compat<TcpStream>>, q: &str) -> Result<(), String> {
        sql.simple_query(q.to_string())
            .await
            .map_err(|e| e.to_string())?
            .into_results()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    exec(sql, "SET XACT_ABORT ON; BEGIN TRANSACTION").await?;
    let r: Result<i32, String> = async {
        let dup = sql
            .query(
                "SELECT COUNT(*) FROM ENTDEV WITH (UPDLOCK, HOLDLOCK) WHERE CAST(mObservac AS NVARCHAR(400)) = @P1",
                &[&observacao],
            )
            .await
            .map_err(|e| e.to_string())?
            .into_first_result()
            .await
            .map_err(|e| e.to_string())?;
        if dup.first().and_then(|r| r.get::<i32, _>(0)).unwrap_or(0) > 0 {
            return Err("O ERP já tem um lançamento com esta observação; nada foi gravado.".into());
        }
        let mut n_max = 0;
        for t in ["ENTDEV", "ENTDEVINS"] {
            let rows = sql
                .query(
                    format!("SELECT ISNULL(MAX(nRegistro),0) FROM {t} WITH (UPDLOCK, HOLDLOCK) WHERE dRegistro = @P1"),
                    &[&hoje],
                )
                .await
                .map_err(|e| e.to_string())?
                .into_first_result()
                .await
                .map_err(|e| e.to_string())?;
            n_max = n_max.max(rows.first().and_then(|r| r.get::<i32, _>(0)).unwrap_or(0));
        }
        let n = n_max + 1;
        for l in linhas {
            if l.tabela_dgi == "ENTDEV" {
                let qtd = l.quantidade as i32;
                sql.execute(
                    "INSERT INTO ENTDEV (dRegistro, nRegistro, nCodFornec, nCodProd, nQtde, cTipoES, CHORA, COPERADOR, mObservac) VALUES (@P1,@P2,1,@P3,@P4,@P5,@P6,@P7,@P8)",
                    &[&hoje, &n, &l.codigo.as_str(), &qtd, &l.tipo_es, &hora, &oper, &observacao],
                )
                .await
                .map_err(|e| e.to_string())?;
            } else {
                let qtd = l.quantidade as f64;
                sql.execute(
                    "INSERT INTO ENTDEVINS (dRegistro, nRegistro, cReferencia, nQtde, cTipoES, cHora, cOperador, mObservac) VALUES (@P1,@P2,@P3,@P4,@P5,@P6,@P7,@P8)",
                    &[&hoje, &n, &l.codigo.as_str(), &qtd, &l.tipo_es, &hora, &oper, &observacao],
                )
                .await
                .map_err(|e| e.to_string())?;
            }
        }
        Ok(n)
    }
    .await;
    match r {
        Ok(n) => {
            exec(sql, "COMMIT TRANSACTION").await?;
            Ok(n)
        }
        Err(e) => {
            let _ = exec(sql, "IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION").await;
            Err(e)
        }
    }
}

/// Atualiza `Lotes` no SQL Server com queries parametrizadas para laudos físico-químicos aprovados,
/// respeitando `escrita_fisco`.
pub async fn lancar_laudos_lotes(
    pool: &PgPool,
    laudos: &[LaudoQualidadeNexus],
) -> Result<ResultadoLaudosDgi, ErroIntegracaoDgi> {
    if !escrita_fisco_habilitada(pool).await {
        return Err(ErroIntegracaoDgi::Desligada(
            "Ponte DGI: a escrita de laudos do Físico-Químico no DGI está desligada nas Configurações Gerais."
                .into(),
        ));
    }

    let mut client = connect_sql_server(pool).await.map_err(|e| {
        ErroIntegracaoDgi::Indisponivel(format!("Falha ao conectar no SQL Server do ERP: {e}"))
    })?;

    let mut updated_count = 0usize;
    let mut errors = Vec::new();

    for l in laudos {
        let ph = (l.ph * 100.0).round() / 100.0;
        let visc = (l.viscosidade * 100.0).round() / 100.0;
        let dens = (l.densidade * 10000.0).round() / 10000.0;
        let fab = l.fabricado_por.trim();
        let aut = l.autorizado_por.trim();
        let tech = l.responsavel.trim();
        let batch = l.batch.trim();

        let sql_update = r#"
            UPDATE Lotes SET
                nPH = @P1,
                nviscosidade = @P2,
                ndensidade = @P3,
                cFabricadopor = CASE WHEN @P4 <> '' THEN @P4 ELSE cFabricadopor END,
                cAutorizadopor = CASE WHEN @P5 <> '' THEN @P5 ELSE cAutorizadopor END,
                cResponsavel1 = CASE WHEN @P6 <> '' THEN @P6 ELSE cResponsavel1 END,
                cResultado1 = 'AP',
                dinspecao1 = GETDATE(),
                cStatus = CASE WHEN cStatus = 'EA' THEN 'EA' ELSE 'EN' END
            WHERE nLote = TRY_CAST(@P7 AS INT) OR CAST(nLote AS VARCHAR(50)) = @P7
        "#;

        match client
            .execute(sql_update, &[&ph, &visc, &dens, &fab, &aut, &tech, &batch])
            .await
        {
            Ok(_) => {
                let _ = sqlx::query(
                    "UPDATE fisco_quimica_analyses SET synced_to_erp = TRUE, erp_synced_at = NOW() WHERE id = $1",
                )
                .bind(&l.analysis_id)
                .execute(pool)
                .await;

                let _ = sqlx::query(
                    "UPDATE erp_lotes_laudos SET ph = $1, viscosidade = $2, densidade = $3,
                     fabricado_por = COALESCE(NULLIF($4, ''), fabricado_por),
                     autorizado_por = COALESCE(NULLIF($5, ''), autorizado_por),
                     responsavel = COALESCE(NULLIF($6, ''), responsavel),
                     resultado = 'AP', updated_at = NOW()
                     WHERE lote = $7",
                )
                .bind(l.ph)
                .bind(l.viscosidade)
                .bind(l.densidade)
                .bind(&l.fabricado_por)
                .bind(&l.autorizado_por)
                .bind(&l.responsavel)
                .bind(&l.batch)
                .execute(pool)
                .await;

                let _ = crate::modules::estoque::movimento_nexus::marcar_sincronizado_erp(
                    pool,
                    &format!("CQ:{}:%", batch),
                )
                .await;

                updated_count += 1;
            }
            Err(e) => {
                errors.push(format!("Lote {}: {}", l.batch, e));
            }
        }
    }

    Ok(ResultadoLaudosDgi {
        updated_count,
        errors,
    })
}
