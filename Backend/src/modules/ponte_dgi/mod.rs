//! Módulo único da Ponte DGI (SQL Server legado NATUM).
//!
//! Concentra:
//! - Conexão única `connect_sql_server` / `conectar_leitura` (retirando `tiberius` de `producao/` e `hub_api/`).
//! - Chaves liga/desliga persistidas em `settings` (`leitura_dgi`, `escrita_kits`, `escrita_conversao`, `escrita_fisco`).
//! - Operações de escrita no ERP (`ENTDEV`/`ENTDEVINS` para Kits/Conversão e `Lotes` para Físico-Química).
//! - Endpoints `/api/import/ponte-dgi` (leitura e gravação em 2 passos com auditoria) para Configurações Gerais e agentes.

use axum::{
    extract::{Query, State},
    response::IntoResponse,
    routing::get,
    Extension, Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::PgPool;
use std::sync::Arc;
use tiberius::{Client, Config};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use crate::core::acao::ErroApi;
use crate::core::catalogo::{param, Acao};
use crate::handlers::AppState;
use crate::modules::geral::audit;
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::producao::kits_erp::Lancamento;

const KEY_LEITURA_DGI: &str = "ponte_dgi_leitura_dgi";
const KEY_ESCRITA_KITS: &str = "ponte_dgi_escrita_kits";
const KEY_ESCRITA_CONVERSAO: &str = "ponte_dgi_escrita_conversao";
const KEY_ESCRITA_FISCO: &str = "ponte_dgi_escrita_fisco";

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route(
        "/api/import/ponte-dgi",
        get(get_chaves_handler).post(atualizar_chaves_handler),
    )
}

pub fn acoes() -> Vec<Acao> {
    vec![
        Acao::leitura(
            "consultar_chaves_ponte_dgi",
            "hub_settings",
            "Consulta o estado atual das chaves liga/desliga da Ponte DGI (leitura_dgi, escrita_kits, escrita_conversao, escrita_fisco) e indica se as credenciais do SQL Server estão configuradas.",
            "/api/import/ponte-dgi",
            vec![],
        ),
        Acao::gravacao(
            "configurar_chaves_ponte_dgi",
            "hub_settings",
            "Altera as chaves liga/desliga da Ponte DGI (leitura_dgi, escrita_kits, escrita_conversao, escrita_fisco). Apenas supervisor; sem confirmar=true devolve a prévia com antes/depois, e com confirmar=true grava e audita.",
            "POST",
            "/api/import/ponte-dgi",
            true,
            vec![
                param("leituraDgi", "corpo", "booleano", false, "Liga ou desliga leitura/sync do DGI."),
                param("escritaKits", "corpo", "booleano", false, "Liga ou desliga gravação de kits em ENTDEV/ENTDEVINS."),
                param("escritaConversao", "corpo", "booleano", false, "Liga ou desliga gravação de conversão em ENTDEV/ENTDEVINS."),
                param("escritaFisco", "corpo", "booleano", false, "Liga ou desliga gravação de laudos em Lotes do DGI."),
                param("confirmar", "query", "booleano", false, "true grava as chaves; omitido ou false devolve apenas a prévia."),
            ],
        ),
    ]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChavesPonteDgi {
    pub leitura_dgi: bool,
    pub escrita_kits: bool,
    pub escrita_conversao: bool,
    pub escrita_fisco: bool,
}

impl Default for ChavesPonteDgi {
    fn default() -> Self {
        Self {
            leitura_dgi: true,
            escrita_kits: true,
            escrita_conversao: true,
            escrita_fisco: true,
        }
    }
}

fn parse_bool_setting(raw: Option<String>, default: bool) -> bool {
    let Some(s) = raw else {
        return default;
    };
    match s.trim().to_ascii_lowercase().as_str() {
        "true" | "1" | "sim" | "on" | "yes" => true,
        "false" | "0" | "nao" | "não" | "off" | "no" => false,
        _ => default,
    }
}

async fn ler_setting(pool: &PgPool, key: &str) -> Option<String> {
    sqlx::query_scalar::<_, String>("SELECT value FROM settings WHERE key = $1")
        .bind(key)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
}

async fn salvar_setting(pool: &PgPool, key: &str, value: &str) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    )
    .bind(key)
    .bind(value)
    .execute(pool)
    .await
    .map(|_| ())
    .map_err(|e| format!("Falha ao salvar configuração {key}: {e}"))
}

pub async fn carregar_chaves(pool: &PgPool) -> ChavesPonteDgi {
    ChavesPonteDgi {
        leitura_dgi: parse_bool_setting(ler_setting(pool, KEY_LEITURA_DGI).await, true),
        escrita_kits: parse_bool_setting(ler_setting(pool, KEY_ESCRITA_KITS).await, true),
        escrita_conversao: parse_bool_setting(ler_setting(pool, KEY_ESCRITA_CONVERSAO).await, true),
        escrita_fisco: parse_bool_setting(ler_setting(pool, KEY_ESCRITA_FISCO).await, true),
    }
}

pub async fn leitura_habilitada(pool: &PgPool) -> bool {
    parse_bool_setting(ler_setting(pool, KEY_LEITURA_DGI).await, true)
}

pub async fn escrita_kits_habilitada(pool: &PgPool) -> bool {
    parse_bool_setting(ler_setting(pool, KEY_ESCRITA_KITS).await, true)
}

pub async fn escrita_conversao_habilitada(pool: &PgPool) -> bool {
    parse_bool_setting(ler_setting(pool, KEY_ESCRITA_CONVERSAO).await, true)
}

pub async fn escrita_fisco_habilitada(pool: &PgPool) -> bool {
    parse_bool_setting(ler_setting(pool, KEY_ESCRITA_FISCO).await, true)
}

pub async fn salvar_chaves(pool: &PgPool, c: ChavesPonteDgi) -> Result<(), String> {
    let bool_txt = |b: bool| if b { "true" } else { "false" };
    salvar_setting(pool, KEY_LEITURA_DGI, bool_txt(c.leitura_dgi)).await?;
    salvar_setting(pool, KEY_ESCRITA_KITS, bool_txt(c.escrita_kits)).await?;
    salvar_setting(pool, KEY_ESCRITA_CONVERSAO, bool_txt(c.escrita_conversao)).await?;
    salvar_setting(pool, KEY_ESCRITA_FISCO, bool_txt(c.escrita_fisco)).await?;
    Ok(())
}

async fn env_or_setting(pool: &PgPool, env_key: &str, setting_key: &str, default: &str) -> String {
    if let Ok(v) = std::env::var(env_key) {
        if !v.is_empty() {
            return v;
        }
    }
    if let Some(v) = ler_setting(pool, setting_key).await {
        if !v.is_empty() {
            return v;
        }
    }
    default.to_string()
}

pub async fn conexao_configurada(pool: &PgPool) -> bool {
    let host = env_or_setting(pool, "NATUM_SQL_HOST", "sql_host", "").await;
    let user = env_or_setting(pool, "NATUM_SQL_USER", "sql_user", "").await;
    let password = env_or_setting(pool, "NATUM_SQL_PASSWORD", "sql_password", "").await;
    let database = env_or_setting(pool, "NATUM_SQL_DATABASE", "sql_database", "").await;
    !host.trim().is_empty()
        && !user.trim().is_empty()
        && !password.is_empty()
        && !database.trim().is_empty()
}

async fn try_connect_tiberius(
    host: &str,
    port: u16,
    user: &str,
    password: &str,
    database: &str,
    timeout_secs: u64,
) -> anyhow::Result<Client<Compat<TcpStream>>> {
    tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs),
        async {
            let mut config = Config::new();
            config.host(host);
            config.port(port);
            config.authentication(tiberius::AuthMethod::sql_server(user, password));
            config.database(database);
            config.trust_cert();

            let tcp = TcpStream::connect(config.get_addr()).await?;
            tcp.set_nodelay(true)?;

            let client = Client::connect(config, tcp.compat_write()).await?;
            Ok(client)
        },
    )
    .await
    .map_err(|_| anyhow::anyhow!("Timeout ({timeout_secs}s) ao conectar em {host}:{port}"))?
}

/// Ponto único de conexão com o SQL Server do ERP legado DGI.
pub async fn connect_sql_server(pool: &PgPool) -> anyhow::Result<Client<Compat<TcpStream>>> {
    let host = env_or_setting(pool, "NATUM_SQL_HOST", "sql_host", "127.0.0.1").await;
    let port_str = env_or_setting(pool, "NATUM_SQL_PORT", "sql_port", "1433").await;
    let user = env_or_setting(pool, "NATUM_SQL_USER", "sql_user", "").await;
    let password = env_or_setting(pool, "NATUM_SQL_PASSWORD", "sql_password", "").await;
    let database = env_or_setting(pool, "NATUM_SQL_DATABASE", "sql_database", "").await;
    let fallback_host =
        env_or_setting(pool, "NATUM_SQL_FALLBACK_HOST", "sql_fallback_host", "100.120.161.52").await;

    if host.trim().is_empty() || user.trim().is_empty() || password.is_empty() || database.trim().is_empty() {
        anyhow::bail!(
            "Credenciais SQL Server incompletas. Configure host, usuário, senha e banco em Configurações \
             (ou via NATUM_SQL_HOST/USER/PASSWORD/DATABASE)."
        );
    }

    let port: u16 = port_str.parse().unwrap_or(1433);

    match try_connect_tiberius(&host, port, &user, &password, &database, 3).await {
        Ok(client) => return Ok(client),
        Err(e) => {
            eprintln!("[Ponte DGI] Host principal ({host}:{port}) inacessível: {e}");
        }
    }

    let trimmed_fallback = fallback_host.trim();
    if !trimmed_fallback.is_empty() && trimmed_fallback != host.trim() {
        eprintln!("[Ponte DGI] Tentando host fallback ({trimmed_fallback}:{port})...");
        match try_connect_tiberius(trimmed_fallback, port, &user, &password, &database, 5).await {
            Ok(client) => {
                eprintln!("[Ponte DGI] Conectado via host fallback ({trimmed_fallback}:{port})!");
                return Ok(client);
            }
            Err(e) => {
                eprintln!("[Ponte DGI] Host fallback ({trimmed_fallback}:{port}) também falhou: {e}");
            }
        }
    }

    anyhow::bail!(
        "Não foi possível conectar ao SQL Server do ERP ({host}:{port}). Verifique se está na rede da fábrica ou com ponte ativa."
    );
}

/// Abre conexão para leitura respeitando a chave `leitura_dgi`.
pub async fn conectar_leitura(pool: &PgPool) -> anyhow::Result<Client<Compat<TcpStream>>> {
    if !leitura_habilitada(pool).await {
        anyhow::bail!("Ponte DGI: leitura do DGI está desligada nas Configurações Gerais.");
    }
    connect_sql_server(pool).await
}

// ==========================================
// ESCRITA NO DGI — KITS & CONVERSÃO (ENTDEV/ENTDEVINS)
// ==========================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlvoEscritaEntdev {
    Kits,
    Conversao,
}

pub struct GravacaoErp {
    pub lancamento_id: i64,
    pub data_registro: String,
    pub n_registro: i32,
}

pub enum ErroGravacaoDgi {
    Desligada(String),
    Falha(String),
}

/// Grava linhas em `ENTDEV` / `ENTDEVINS` no SQL Server numa transação, respeitando a chave
/// `escrita_kits` ou `escrita_conversao` e salvando backup prévio em `kit_erp_lancamentos`.
#[allow(clippy::too_many_arguments)]
pub async fn gravar_lancamento_entdev(
    pool: &PgPool,
    alvo: AlvoEscritaEntdev,
    lanc: &Lancamento,
    tipo_txt: &str,
    ordem_id: i64,
    numero: &str,
    produto: &str,
    tabela_ordem: &str,
    operador: &str,
) -> Result<GravacaoErp, ErroGravacaoDgi> {
    let chave_ok = match alvo {
        AlvoEscritaEntdev::Kits => escrita_kits_habilitada(pool).await,
        AlvoEscritaEntdev::Conversao => escrita_conversao_habilitada(pool).await,
    };
    if !chave_ok {
        let nome = match alvo {
            AlvoEscritaEntdev::Kits => "escrita de kits",
            AlvoEscritaEntdev::Conversao => "escrita de conversão",
        };
        return Err(ErroGravacaoDgi::Desligada(format!(
            "Ponte DGI: a {nome} no DGI está desligada nas Configurações Gerais."
        )));
    }

    let mut sql = connect_sql_server(pool)
        .await
        .map_err(|e| ErroGravacaoDgi::Falha(format!("Sem conexão com o ERP: {e}")))?;
    let hoje = chrono::Local::now().format("%Y%m%d").to_string();
    let hora = chrono::Local::now().format("%H:%M:%S").to_string();
    let oper: String = operador.to_uppercase().chars().take(20).collect();

    let lista = |prod: bool| -> String {
        lanc.linhas
            .iter()
            .filter(|l| (l.tabela == "ENTDEV") == prod)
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
            .map_err(|e| ErroGravacaoDgi::Falha(format!("Erro ao ler o saldo atual: {e}")))?
            .into_first_result()
            .await
            .map_err(|e| ErroGravacaoDgi::Falha(format!("Erro ao ler o saldo atual: {e}")))?;
        for r in rows {
            let cod: &str = r.get(0).unwrap_or("");
            let saldo: f64 = r.get(1).unwrap_or(0.0);
            backup.insert(format!("{tabela}:{}", cod.trim()), json!(saldo));
        }
    }

    let lanc_id: i64 = sqlx::query_scalar(
        "INSERT INTO kit_erp_lancamentos (ordem_id, ordem_numero, tipo, kit_codigo, observacao, linhas, backup_antes, criado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    )
    .bind(ordem_id)
    .bind(numero)
    .bind(tipo_txt)
    .bind(produto)
    .bind(&lanc.observacao)
    .bind(json!(lanc.linhas))
    .bind(serde_json::Value::Object(backup))
    .bind(operador)
    .fetch_one(pool)
    .await
    .map_err(|e| ErroGravacaoDgi::Falha(format!("Não consegui guardar o backup: {e}")))?;

    let resultado = escrever_entdev_no_sql_server(&mut sql, lanc, &hoje, &hora, &oper).await;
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
                AlvoEscritaEntdev::Kits => format!("KIT:{ordem_id}:%"),
                AlvoEscritaEntdev::Conversao => format!("VIRA:{ordem_id}:%"),
            };
            let _ = crate::modules::estoque::movimento_nexus::marcar_sincronizado_erp(pool, &prefixo).await;
            Ok(GravacaoErp {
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
            Err(ErroGravacaoDgi::Falha(e))
        }
    }
}

async fn escrever_entdev_no_sql_server(
    sql: &mut Client<Compat<TcpStream>>,
    lanc: &Lancamento,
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
                &[&lanc.observacao],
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
        for l in &lanc.linhas {
            if l.tabela == "ENTDEV" {
                let qtd = l.quantidade as i32;
                sql.execute(
                    "INSERT INTO ENTDEV (dRegistro, nRegistro, nCodFornec, nCodProd, nQtde, cTipoES, CHORA, COPERADOR, mObservac) VALUES (@P1,@P2,1,@P3,@P4,@P5,@P6,@P7,@P8)",
                    &[&hoje, &n, &l.codigo.as_str(), &qtd, &l.tipo_es, &hora, &oper, &lanc.observacao.as_str()],
                )
                .await
                .map_err(|e| e.to_string())?;
            } else {
                let qtd = l.quantidade as f64;
                sql.execute(
                    "INSERT INTO ENTDEVINS (dRegistro, nRegistro, cReferencia, nQtde, cTipoES, cHora, cOperador, mObservac) VALUES (@P1,@P2,@P3,@P4,@P5,@P6,@P7,@P8)",
                    &[&hoje, &n, &l.codigo.as_str(), &qtd, &l.tipo_es, &hora, &oper, &lanc.observacao.as_str()],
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

// ==========================================
// ESCRITA NO DGI — FÍSICO-QUÍMICO (Lotes)
// ==========================================

pub struct LaudoLoteDgi {
    pub analysis_id: String,
    pub batch: String,
    pub ph: f64,
    pub viscosidade: f64,
    pub densidade: f64,
    pub fabricado_por: String,
    pub autorizado_por: String,
    pub responsavel: String,
}

pub struct ResultadoLaudosDgi {
    pub updated_count: usize,
    pub errors: Vec<String>,
}

/// Atualiza `Lotes` no SQL Server para laudos físico-químicos aprovados, respeitando `escrita_fisco`.
pub async fn lancar_laudos_lotes(
    pool: &PgPool,
    laudos: &[LaudoLoteDgi],
) -> Result<ResultadoLaudosDgi, ErroApi> {
    if !escrita_fisco_habilitada(pool).await {
        return Err(ErroApi::regra(
            "Ponte DGI: a escrita de laudos do Físico-Químico no DGI está desligada nas Configurações Gerais.",
        ));
    }

    let mut client = connect_sql_server(pool)
        .await
        .map_err(|e| ErroApi::interno(format!("Falha ao conectar no SQL Server do ERP: {e}")))?;

    let mut updated_count = 0usize;
    let mut errors = Vec::new();

    for l in laudos {
        let sql_update = format!(
            "UPDATE Lotes SET \
             nPH = {ph:.2}, \
             nviscosidade = {visc:.2}, \
             ndensidade = {dens:.4}, \
             cFabricadopor = CASE WHEN '{fab_esc}' <> '' THEN '{fab_esc}' ELSE cFabricadopor END, \
             cAutorizadopor = CASE WHEN '{aut_esc}' <> '' THEN '{aut_esc}' ELSE cAutorizadopor END, \
             cResponsavel1 = CASE WHEN '{tech_esc}' <> '' THEN '{tech_esc}' ELSE cResponsavel1 END, \
             cResultado1 = 'AP', \
             dinspecao1 = GETDATE(), \
             cStatus = CASE WHEN cStatus = 'EA' THEN 'EA' ELSE 'EN' END \
             WHERE nLote = TRY_CAST('{batch_esc}' AS INT) OR CAST(nLote AS VARCHAR(50)) = '{batch_esc}'",
            ph = l.ph,
            visc = l.viscosidade,
            dens = l.densidade,
            fab_esc = l.fabricado_por.replace('\'', "''"),
            aut_esc = l.autorizado_por.replace('\'', "''"),
            tech_esc = l.responsavel.replace('\'', "''"),
            batch_esc = l.batch.replace('\'', "''")
        );

        match client.simple_query(&sql_update).await {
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
                    &format!("CQ:{}:%", l.batch.trim()),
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

// ==========================================
// HANDLERS HTTP (/api/import/ponte-dgi)
// ==========================================

async fn get_chaves_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let pool = state.db.pool();
    let chaves = carregar_chaves(pool).await;
    let configurada = conexao_configurada(pool).await;
    Json(json!({
        "chaves": chaves,
        "conexaoConfigurada": configurada,
    }))
    .into_response()
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AtualizarChavesBody {
    leitura_dgi: Option<bool>,
    escrita_kits: Option<bool>,
    escrita_conversao: Option<bool>,
    escrita_fisco: Option<bool>,
    confirmar: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
struct ConfirmarQuery {
    confirmar: Option<bool>,
}

fn aplicar_patch(atual: ChavesPonteDgi, body: &AtualizarChavesBody) -> ChavesPonteDgi {
    ChavesPonteDgi {
        leitura_dgi: body.leitura_dgi.unwrap_or(atual.leitura_dgi),
        escrita_kits: body.escrita_kits.unwrap_or(atual.escrita_kits),
        escrita_conversao: body.escrita_conversao.unwrap_or(atual.escrita_conversao),
        escrita_fisco: body.escrita_fisco.unwrap_or(atual.escrita_fisco),
    }
}

async fn atualizar_chaves_handler(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(q): Query<ConfirmarQuery>,
    Json(body): Json<AtualizarChavesBody>,
) -> impl IntoResponse {
    if !ctx.role.is_supervisor() {
        return ErroApi::sem_permissao("Apenas supervisor pode alterar as chaves da Ponte DGI.").into_response();
    }
    let pool = state.db.pool();
    let antes = carregar_chaves(pool).await;
    let depois = aplicar_patch(antes, &body);
    let alterado = antes != depois;
    let confirmar = q.confirmar.or(body.confirmar).unwrap_or(false);

    if !confirmar {
        return Json(json!({
            "previa": true,
            "alterado": alterado,
            "antes": antes,
            "depois": depois,
            "confirmar": "repita com confirmar=true para gravar as chaves da Ponte DGI",
        }))
        .into_response();
    }

    if let Err(e) = salvar_chaves(pool, depois).await {
        return ErroApi::interno(e).into_response();
    }

    audit::record_domain(
        pool,
        Some(&ctx),
        "configuracoes",
        "atualizar_chaves_ponte_dgi",
        "ponte_dgi",
        "chaves",
        "Chaves liga/desliga da Ponte DGI atualizadas",
        Some(json!(antes)),
        Some(json!(depois)),
    )
    .await;

    Json(json!({
        "previa": false,
        "gravado": true,
        "alterado": alterado,
        "chaves": depois,
    }))
    .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chaves_padrao_comecam_ativas() {
        let c = ChavesPonteDgi::default();
        assert!(c.leitura_dgi);
        assert!(c.escrita_kits);
        assert!(c.escrita_conversao);
        assert!(c.escrita_fisco);
    }

    #[test]
    fn parse_bool_setting_aceita_variacoes_e_fallback() {
        assert!(parse_bool_setting(None, true));
        assert!(!parse_bool_setting(None, false));
        assert!(parse_bool_setting(Some("true".into()), false));
        assert!(parse_bool_setting(Some("1".into()), false));
        assert!(parse_bool_setting(Some("sim".into()), false));
        assert!(!parse_bool_setting(Some("false".into()), true));
        assert!(!parse_bool_setting(Some("0".into()), true));
        assert!(!parse_bool_setting(Some("nao".into()), true));
        assert!(parse_bool_setting(Some("invalido".into()), true));
    }

    #[test]
    fn aplicar_patch_preserva_nao_enviados() {
        let base = ChavesPonteDgi::default();
        let patch = AtualizarChavesBody {
            leitura_dgi: Some(false),
            escrita_kits: None,
            escrita_conversao: Some(false),
            escrita_fisco: None,
            confirmar: None,
        };
        let res = aplicar_patch(base, &patch);
        assert_eq!(
            res,
            ChavesPonteDgi {
                leitura_dgi: false,
                escrita_kits: true,
                escrita_conversao: false,
                escrita_fisco: true,
            }
        );
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn chaves_ponte_dgi_persistem_e_bloqueiam_leitura_e_escrita() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        crate::modules::geral::postgres_bootstrap::commands::run_schema_migrations(&pool)
            .await
            .unwrap();

        let antes = carregar_chaves(&pool).await;
        let desligadas = ChavesPonteDgi {
            leitura_dgi: false,
            escrita_kits: false,
            escrita_conversao: false,
            escrita_fisco: false,
        };
        salvar_chaves(&pool, desligadas).await.unwrap();
        assert_eq!(carregar_chaves(&pool).await, desligadas);

        let err_leitura = conectar_leitura(&pool).await.err().unwrap().to_string();
        assert!(err_leitura.contains("desligada"), "{err_leitura}");

        let lanc_dummy = Lancamento {
            observacao: "TEST".into(),
            linhas: vec![],
        };
        assert!(matches!(
            gravar_lancamento_entdev(
                &pool,
                AlvoEscritaEntdev::Kits,
                &lanc_dummy,
                "montagem",
                1,
                "1",
                "X",
                "kit_assembly_orders",
                "Teste"
            )
            .await,
            Err(ErroGravacaoDgi::Desligada(_))
        ));
        assert!(matches!(
            gravar_lancamento_entdev(
                &pool,
                AlvoEscritaEntdev::Conversao,
                &lanc_dummy,
                "conversao",
                1,
                "1",
                "X",
                "vira_ordens",
                "Teste"
            )
            .await,
            Err(ErroGravacaoDgi::Desligada(_))
        ));
        assert!(lancar_laudos_lotes(&pool, &[]).await.is_err());

        salvar_chaves(&pool, antes).await.unwrap();
    }
}
