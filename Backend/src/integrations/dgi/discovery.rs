use chrono::NaiveDate;
use serde_json::json;
use sqlx::PgPool;
use std::fs;
use std::path::PathBuf;

use super::client::connect_sql_server;

pub async fn run_discover_produtos_barcode(pool: &PgPool) -> anyhow::Result<()> {
    let mut client = connect_sql_server(pool).await?;
    let mut out = String::from("# Discovery — código de barras em Produtos\n\n");

    out.push_str("## Colunas candidatas (Produtos)\n\n");
    let stream = client
        .query(
            r#"
SELECT COLUMN_NAME COLLATE Latin1_General_CI_AS,
       DATA_TYPE COLLATE Latin1_General_CI_AS,
       CHARACTER_MAXIMUM_LENGTH
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_NAME = N'Produtos'
  AND (
    COLUMN_NAME LIKE '%Bar%'
    OR COLUMN_NAME LIKE '%barr%'
    OR COLUMN_NAME LIKE '%EAN%'
    OR COLUMN_NAME LIKE '%ean%'
    OR COLUMN_NAME LIKE '%GTIN%'
    OR COLUMN_NAME LIKE '%gtin%'
    OR COLUMN_NAME LIKE '%CodBar%'
    OR COLUMN_NAME LIKE '%CODIGO_BAR%'
  )
ORDER BY ORDINAL_POSITION
"#,
            &[],
        )
        .await?;
    let rows = stream.into_first_result().await?;
    out.push_str("| Coluna | Tipo | Len |\n|--------|------|-----|\n");
    let mut candidates: Vec<String> = Vec::new();
    for r in &rows {
        let name: &str = r.get(0).unwrap_or("").trim();
        let dtype: &str = r.get(1).unwrap_or("").trim();
        let len: Option<i32> = r.get(2);
        out.push_str(&format!(
            "| {name} | {dtype} | {} |\n",
            len.map(|n| n.to_string()).unwrap_or_else(|| "—".into())
        ));
        if !name.is_empty() {
            candidates.push(name.to_string());
        }
    }
    if candidates.is_empty() {
        out.push_str("\nNenhuma coluna com nome óbvio. Listando TODAS as colunas texto de Produtos:\n\n");
        let stream = client
            .query(
                r#"
SELECT COLUMN_NAME COLLATE Latin1_General_CI_AS,
       DATA_TYPE COLLATE Latin1_General_CI_AS,
       CHARACTER_MAXIMUM_LENGTH
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_NAME = N'Produtos'
  AND DATA_TYPE IN ('varchar','nvarchar','char','nchar','text','ntext')
ORDER BY ORDINAL_POSITION
"#,
                &[],
            )
            .await?;
        let all = stream.into_first_result().await?;
        out.push_str("| Coluna | Tipo | Len |\n|--------|------|-----|\n");
        for r in &all {
            let name: &str = r.get(0).unwrap_or("").trim();
            let dtype: &str = r.get(1).unwrap_or("").trim();
            let len: Option<i32> = r.get(2);
            out.push_str(&format!(
                "| {name} | {dtype} | {} |\n",
                len.map(|n| n.to_string()).unwrap_or_else(|| "—".into())
            ));
            let u = name.to_ascii_lowercase();
            if u.contains("bar") || u.contains("ean") || u.contains("gtin") || u.contains("upc") {
                candidates.push(name.to_string());
            }
        }
    }

    out.push_str("\n## Amostras\n\n");
    for col in candidates.iter().take(8) {
        let safe = col.replace(']', "]]");
        let q = format!(
            "SELECT TOP 25 \
                LTRIM(RTRIM(cCodProd)) COLLATE Latin1_General_CI_AS, \
                LTRIM(RTRIM(CAST([{safe}] AS nvarchar(80)))) COLLATE Latin1_General_CI_AS \
             FROM Produtos WITH (NOLOCK) \
             WHERE [{safe}] IS NOT NULL \
               AND LTRIM(RTRIM(CAST([{safe}] AS nvarchar(80)))) <> '' \
               AND (cInativo = 'N' OR cInativo IS NULL) \
             ORDER BY cCodProd"
        );
        out.push_str(&format!("### Produtos.{col}\n\n| Codigo | Valor |\n|--------|-------|\n"));
        match client.query(q.as_str(), &[]).await {
            Ok(s) => {
                let rows = s.into_first_result().await?;
                for r in rows {
                    let c: &str = r.get(0).unwrap_or("").trim();
                    let v: &str = r.get(1).unwrap_or("").trim();
                    out.push_str(&format!("| {c} | {} |\n", v.replace('|', "\\|")));
                }
                out.push('\n');
            }
            Err(e) => out.push_str(&format!("erro: {e}\n\n")),
        }
    }

    let dest = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("erp-import")
        .join("discovery-produtos-barcode.md");
    fs::write(&dest, &out)?;
    println!("Escrito: {}", dest.display());
    println!("Candidatas: {:?}", candidates);
    Ok(())
}

pub async fn run_discover_recebimento_erp(pool: &PgPool) -> anyhow::Result<()> {
    let mut client = connect_sql_server(pool).await?;
    println!("Conexao com SQL Server OK!");

    let query_tables = r#"
        SELECT TABLE_NAME
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_TYPE = 'BASE TABLE'
        ORDER BY TABLE_NAME
    "#;
    let stream = client.query(query_tables, &[]).await?;
    let rows = stream.into_first_result().await?;
    for r in &rows {
        if let Some(tbl) = r.get::<&str, _>(0) {
            let lower = tbl.to_lowercase();
            if lower.contains("receb")
                || lower.contains("insum")
                || lower.contains("entrad")
                || lower.contains("compra")
                || lower.contains("lote")
                || lower.contains("laudo")
                || lower.contains("qualid")
                || lower.contains("nota")
                || lower.contains("estoq")
                || lower.contains("analis")
            {
                println!("Tabela candidata: {}", tbl);
            }
        }
    }

    let q_rel_4482 = r#"
        SELECT 
            Registro_Rel, Registro, CAST(cNomeF AS NVARCHAR(200)) AS Fornecedor, NOTA,
            CAST(cReferencia AS NVARCHAR(100)) AS CodigoRef, CAST(cDescricao AS NVARCHAR(200)) AS InsumoDesc,
            CAST(cLoteFornec AS NVARCHAR(100)) AS LoteFornec, CONVERT(NVARCHAR(10), dRelatorio, 103) AS DataRelatorio,
            CAST(cSituacao AS NVARCHAR(50)) AS Situacao, CAST(cAnalista AS NVARCHAR(100)) AS Analista,
            CAST(cResponsavel AS NVARCHAR(100)) AS Responsavel,
            CAST(cEspecificacao1 AS NVARCHAR(200)) AS Esp1, CAST(cResultado1 AS NVARCHAR(200)) AS Res1,
            CAST(cEspecificacao2 AS NVARCHAR(200)) AS Esp2, CAST(cResultado2 AS NVARCHAR(200)) AS Res2,
            CAST(cEspecificacao3 AS NVARCHAR(200)) AS Esp3, CAST(cResultado3 AS NVARCHAR(200)) AS Res3,
            CAST(cEspecificacao4 AS NVARCHAR(200)) AS Esp4, CAST(cResultado4 AS NVARCHAR(200)) AS Res4
        FROM Recebe_Insumos_Rel WITH (NOLOCK)
        WHERE Registro = 4482
    "#;
    if let Ok(stream) = client.query(q_rel_4482, &[]).await {
        if let Ok(rows) = stream.into_first_result().await {
            println!("Encontrados em Recebe_Insumos_Rel: {}", rows.len());
        }
    }

    for tbl in &[
        "Recebe_Insumos",
        "Recebe_Insumos_Rel",
        "Recebe_Insumos_Rel2",
        "Recebe_Insumos_Rel3",
        "Lotes_InsRel",
        "Lotes_CQ1",
        "Lotes_CQ2",
        "Lotes_CQ3",
    ] {
        let q = format!("SELECT COUNT(*) FROM {} WITH (NOLOCK)", tbl);
        if let Ok(s) = client.query(&q, &[]).await {
            if let Ok(rows) = s.into_first_result().await {
                let cnt: i32 = rows[0].get(0).unwrap_or(0);
                println!("Tabela {}: {} linhas", tbl, cnt);
            }
        }
    }

    Ok(())
}

pub async fn run_discover_movimentos_insumos(pool: &PgPool) -> anyhow::Result<()> {
    let mut client = connect_sql_server(pool).await?;
    let mut out = String::new();
    out.push_str("# Discovery — movimentos insumos (ERP)\n\n");
    out.push_str(&format!(
        "Gerado em {} (UTC). Somente leitura.\n\n",
        chrono::Utc::now().format("%Y-%m-%d %H:%M:%S")
    ));

    out.push_str("## 1. Tabelas candidatas\n\n");
    let stream = client
        .query(
            r#"
SELECT TABLE_SCHEMA, TABLE_NAME
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_TYPE = 'BASE TABLE'
  AND (
    TABLE_NAME LIKE '%Estoque%'
    OR TABLE_NAME LIKE '%Mov%'
    OR TABLE_NAME LIKE '%Hist%'
    OR TABLE_NAME LIKE '%Invent%'
    OR TABLE_NAME LIKE '%Acerto%'
    OR TABLE_NAME LIKE '%Ajuste%'
    OR TABLE_NAME LIKE '%Kardex%'
    OR TABLE_NAME LIKE '%Insumo%'
    OR TABLE_NAME LIKE '%Lanc%'
    OR TABLE_NAME LIKE '%Manual%'
  )
ORDER BY TABLE_NAME
"#,
            &[],
        )
        .await?;
    let tables = stream.into_first_result().await?;
    out.push_str("| Schema | Tabela |\n|--------|--------|\n");
    let mut table_names: Vec<String> = Vec::new();
    for row in &tables {
        let schema: &str = row.get(0).unwrap_or("");
        let name: &str = row.get(1).unwrap_or("");
        out.push_str(&format!("| {schema} | {name} |\n"));
        table_names.push(name.trim().to_string());
    }
    out.push_str(&format!("\nTotal: {} tabelas.\n\n", table_names.len()));

    out.push_str("## 2. Lotes_Baixas — justificativas acerto/ajuste/invent/manual\n\n");
    let stream = client
        .query(
            r#"
SELECT TOP 80
  LTRIM(RTRIM(CAST(cJustificativa AS nvarchar(400)))) AS justif,
  COUNT(*) AS qtd
FROM Lotes_Baixas WITH (NOLOCK)
WHERE cJustificativa IS NOT NULL
  AND (
    cJustificativa LIKE '%acerto%'
    OR cJustificativa LIKE '%ajuste%'
    OR cJustificativa LIKE '%invent%'
    OR cJustificativa LIKE '%manual%'
  )
GROUP BY LTRIM(RTRIM(CAST(cJustificativa AS nvarchar(400))))
ORDER BY qtd DESC
"#,
            &[],
        )
        .await?;
    let baixas = stream.into_first_result().await?;
    out.push_str("| Justificativa | Qtd |\n|---------------|-----|\n");
    for row in &baixas {
        let j: &str = row.get(0).unwrap_or("").trim();
        let q: i32 = row.get(1).unwrap_or(0);
        out.push_str(&format!("| {} | {q} |\n", j.replace('|', "\\|")));
    }

    let dest = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("erp-import")
        .join("discovery-movimentos-insumos-result.md");
    fs::write(&dest, &out)?;
    println!("Escrito: {}", dest.display());
    Ok(())
}

pub async fn run_import_recebimento_mp_cli(pool: &PgPool) -> anyhow::Result<()> {
    let mut client = connect_sql_server(pool).await?;
    println!("Conexao com SQL Server OK!");

    let q_receb = r#"
        SELECT 
            Registro, nCodFornec, CAST(cNomeF AS NVARCHAR(200)) AS cNomeF, NOTA,
            CONVERT(NVARCHAR(19), DATA_EMISSAO, 120) AS dEmissaoStr,
            CAST(cReferencia AS NVARCHAR(100)) AS cReferencia, CAST(cDescricao AS NVARCHAR(200)) AS cDescricao,
            CAST(UNIDADE AS NVARCHAR(50)) AS UNIDADE, CAST(QUANTIDADE AS FLOAT) AS QUANTIDADE,
            CAST(VALOR_UNITARIO AS FLOAT) AS VALOR_UNITARIO, CAST(VALOR_TOTAL AS FLOAT) AS VALOR_TOTAL,
            CONVERT(NVARCHAR(10), dEntrada, 120) AS dEntradaStr, CAST(cLoteFornec AS NVARCHAR(100)) AS cLoteFornec,
            CONVERT(NVARCHAR(10), dValidade, 120) AS dValidadeStr, CAST(cTipoReceb AS NVARCHAR(50)) AS cTipoReceb,
            CAST(cCodigoReceb AS NVARCHAR(100)) AS cCodigoReceb, CAST(cObservacoes AS NVARCHAR(MAX)) AS cObservacoes,
            CAST(cStatus AS NVARCHAR(50)) AS cStatus, CAST(cUsuario AS NVARCHAR(100)) AS cUsuario, nRegistro
        FROM Recebe_Insumos WITH (NOLOCK)
        ORDER BY Registro ASC
    "#;
    let rows = client.query(q_receb, &[]).await?.into_first_result().await?;
    for chunk in rows.chunks(500) {
        let mut v_registro = Vec::with_capacity(chunk.len());
        let mut v_cod_fornec = Vec::with_capacity(chunk.len());
        let mut v_fornec = Vec::with_capacity(chunk.len());
        let mut v_nota = Vec::with_capacity(chunk.len());
        let mut v_cod_insumo = Vec::with_capacity(chunk.len());
        let mut v_desc_insumo = Vec::with_capacity(chunk.len());
        let mut v_unidade = Vec::with_capacity(chunk.len());
        let mut v_qtd = Vec::with_capacity(chunk.len());
        let mut v_vlr_unit = Vec::with_capacity(chunk.len());
        let mut v_vlr_tot = Vec::with_capacity(chunk.len());
        let mut v_entrada = Vec::with_capacity(chunk.len());
        let mut v_lote = Vec::with_capacity(chunk.len());
        let mut v_validade = Vec::with_capacity(chunk.len());
        let mut v_tipo = Vec::with_capacity(chunk.len());
        let mut v_cod_receb = Vec::with_capacity(chunk.len());
        let mut v_obs = Vec::with_capacity(chunk.len());
        let mut v_status = Vec::with_capacity(chunk.len());
        let mut v_usuario = Vec::with_capacity(chunk.len());
        let mut v_num_reg = Vec::with_capacity(chunk.len());

        for r in chunk {
            v_registro.push(r.get::<i32, _>("Registro").unwrap_or(0));
            v_cod_fornec.push(r.get::<i32, _>("nCodFornec"));
            v_fornec.push(r.get::<&str, _>("cNomeF").map(|s| s.trim().to_string()));
            v_nota.push(r.get::<i32, _>("NOTA"));
            v_cod_insumo.push(r.get::<&str, _>("cReferencia").unwrap_or("").trim().to_string());
            v_desc_insumo.push(r.get::<&str, _>("cDescricao").unwrap_or("").trim().to_string());
            v_unidade.push(r.get::<&str, _>("UNIDADE").map(|s| s.trim().to_string()));
            v_qtd.push(r.get::<f64, _>("QUANTIDADE").unwrap_or(0.0));
            v_vlr_unit.push(r.get::<f64, _>("VALOR_UNITARIO"));
            v_vlr_tot.push(r.get::<f64, _>("VALOR_TOTAL"));
            v_entrada.push(r.get::<&str, _>("dEntradaStr").and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()));
            v_lote.push(r.get::<&str, _>("cLoteFornec").map(|s| s.trim().to_string()));
            v_validade.push(r.get::<&str, _>("dValidadeStr").and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()));
            v_tipo.push(r.get::<&str, _>("cTipoReceb").map(|s| s.trim().to_string()));
            v_cod_receb.push(r.get::<&str, _>("cCodigoReceb").map(|s| s.trim().to_string()));
            v_obs.push(r.get::<&str, _>("cObservacoes").map(|s| s.trim().to_string()));
            v_status.push(r.get::<&str, _>("cStatus").map(|s| s.trim().to_string()));
            v_usuario.push(r.get::<&str, _>("cUsuario").map(|s| s.trim().to_string()));
            v_num_reg.push(r.get::<i32, _>("nRegistro"));
        }

        sqlx::query(
            r#"
            INSERT INTO erp_recebimentos_insumos (
                registro, cod_fornecedor, fornecedor, nota_fiscal,
                codigo_insumo, descricao_insumo, unidade, quantidade,
                valor_unitario, valor_total, data_entrada, lote_fornecedor,
                data_validade, tipo_recebimento, codigo_recebimento,
                observacoes, status_erp, usuario, num_registro, updated_at
            )
            SELECT r, cf, f, nf, ci, di, u, q, vu, vt, de, lf, dv, tr, cr, ob, st, us, nr, NOW()
            FROM UNNEST(
                $1::int4[], $2::int4[], $3::text[], $4::int4[],
                $5::text[], $6::text[], $7::text[], $8::float8[],
                $9::float8[], $10::float8[], $11::date[], $12::text[],
                $13::date[], $14::text[], $15::text[],
                $16::text[], $17::text[], $18::text[], $19::int4[]
            ) AS t(r, cf, f, nf, ci, di, u, q, vu, vt, de, lf, dv, tr, cr, ob, st, us, nr)
            ON CONFLICT (registro) DO UPDATE SET
                cod_fornecedor = EXCLUDED.cod_fornecedor,
                fornecedor = EXCLUDED.fornecedor,
                nota_fiscal = EXCLUDED.nota_fiscal,
                codigo_insumo = EXCLUDED.codigo_insumo,
                descricao_insumo = EXCLUDED.descricao_insumo,
                unidade = EXCLUDED.unidade,
                quantidade = EXCLUDED.quantidade,
                valor_unitario = EXCLUDED.valor_unitario,
                valor_total = EXCLUDED.valor_total,
                data_entrada = EXCLUDED.data_entrada,
                lote_fornecedor = EXCLUDED.lote_fornecedor,
                data_validade = EXCLUDED.data_validade,
                tipo_recebimento = EXCLUDED.tipo_recebimento,
                codigo_recebimento = EXCLUDED.codigo_recebimento,
                observacoes = EXCLUDED.observacoes,
                status_erp = EXCLUDED.status_erp,
                usuario = EXCLUDED.usuario,
                num_registro = EXCLUDED.num_registro,
                updated_at = NOW()
            "#,
        )
        .bind(&v_registro)
        .bind(&v_cod_fornec)
        .bind(&v_fornec)
        .bind(&v_nota)
        .bind(&v_cod_insumo)
        .bind(&v_desc_insumo)
        .bind(&v_unidade)
        .bind(&v_qtd)
        .bind(&v_vlr_unit)
        .bind(&v_vlr_tot)
        .bind(&v_entrada)
        .bind(&v_lote)
        .bind(&v_validade)
        .bind(&v_tipo)
        .bind(&v_cod_receb)
        .bind(&v_obs)
        .bind(&v_status)
        .bind(&v_usuario)
        .bind(&v_num_reg)
        .execute(pool)
        .await?;
    }

    let q_rel = r#"
        SELECT 
            Registro_Rel, Registro, CAST(cNomeF AS NVARCHAR(200)) AS cNomeF, NOTA,
            CAST(cReferencia AS NVARCHAR(100)) AS cReferencia, CAST(cDescricao AS NVARCHAR(200)) AS cDescricao,
            CAST(cLoteFornec AS NVARCHAR(100)) AS cLoteFornec, CONVERT(NVARCHAR(10), dRelatorio, 120) AS dRelatorioStr,
            CAST(cSituacao AS NVARCHAR(50)) AS cSituacao, CAST(cAnalista AS NVARCHAR(100)) AS cAnalista,
            CAST(cResponsavel AS NVARCHAR(100)) AS cResponsavel,
            CAST(cEspecificacao1 AS NVARCHAR(200)) AS cEspecificacao1, CAST(cResultado1 AS NVARCHAR(200)) AS cResultado1,
            CAST(cEspecificacao2 AS NVARCHAR(200)) AS cEspecificacao2, CAST(cResultado2 AS NVARCHAR(200)) AS cResultado2,
            CAST(cEspecificacao3 AS NVARCHAR(200)) AS cEspecificacao3, CAST(cResultado3 AS NVARCHAR(200)) AS cResultado3,
            CAST(cEspecificacao4 AS NVARCHAR(200)) AS cEspecificacao4, CAST(cResultado4 AS NVARCHAR(200)) AS cResultado4,
            CAST(mObservacoes AS NVARCHAR(MAX)) AS mObservacoes
        FROM Recebe_Insumos_Rel WITH (NOLOCK)
        ORDER BY Registro_Rel ASC
    "#;
    let rel_rows = client.query(q_rel, &[]).await?.into_first_result().await?;
    for r in rel_rows {
        let rel_id: i32 = r.get("Registro_Rel").unwrap_or(0);
        let reg_erp: Option<i32> = r.get("Registro");
        let cod_laudo = format!("LAU-MP-ERP-{:04}", rel_id);
        let cod_insumo = r.get::<&str, _>("cReferencia").unwrap_or("").trim().to_string();
        let desc_insumo = r.get::<&str, _>("cDescricao").unwrap_or("").trim().to_string();
        let fornec = r.get::<&str, _>("cNomeF").unwrap_or("").trim().to_string();
        let nota: Option<i32> = r.get("NOTA");
        let lote = r.get::<&str, _>("cLoteFornec").unwrap_or("").trim().to_string();
        let dt_laudo = r
            .get::<&str, _>("dRelatorioStr")
            .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
            .unwrap_or_else(|| chrono::Local::now().date_naive());
        let sit = r.get::<&str, _>("cSituacao").unwrap_or("").trim().to_uppercase();
        let parecer = if sit == "REP" || sit == "REPROVADO" {
            "REPROVADO"
        } else {
            "APROVADO"
        };
        let resp = r
            .get::<&str, _>("cResponsavel")
            .or_else(|| r.get::<&str, _>("cAnalista"))
            .unwrap_or("CQ")
            .trim()
            .to_string();
        let mut testes = Vec::new();
        for i in 1..=4 {
            let esp_key = format!("cEspecificacao{i}");
            let res_key = format!("cResultado{i}");
            if let Some(esp) = r.get::<&str, _>(esp_key.as_str()) {
                let esp_clean = esp.trim();
                if !esp_clean.is_empty() {
                    let res_clean = r.get::<&str, _>(res_key.as_str()).unwrap_or("").trim();
                    testes.push(json!({
                        "ensaio": esp_clean,
                        "especificacao": "",
                        "resultado": res_clean,
                        "conforme": true
                    }));
                }
            }
        }
        let obs = r.get::<&str, _>("mObservacoes").map(|s| s.trim().to_string());
        sqlx::query(
            r#"
            INSERT INTO recebimento_mp_laudos (
                codigo_laudo, registro_erp, codigo_insumo, descricao_insumo, fornecedor, nota_fiscal,
                lote_fornecedor, quantidade, unidade, data_entrada, data_laudo, parecer, responsavel_cq, testes, observacoes
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 'KG', $8, $8, $9, $10, $11, $12)
            ON CONFLICT (codigo_laudo) DO UPDATE SET
                parecer = EXCLUDED.parecer, responsavel_cq = EXCLUDED.responsavel_cq,
                testes = EXCLUDED.testes, observacoes = EXCLUDED.observacoes, updated_at = NOW()
            "#,
        )
        .bind(&cod_laudo)
        .bind(reg_erp)
        .bind(&cod_insumo)
        .bind(&desc_insumo)
        .bind(&fornec)
        .bind(nota)
        .bind(&lote)
        .bind(dt_laudo)
        .bind(parecer)
        .bind(&resp)
        .bind(json!(testes))
        .bind(&obs)
        .execute(pool)
        .await?;
    }
    Ok(())
}
