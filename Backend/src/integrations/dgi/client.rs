use sqlx::PgPool;
use tiberius::{Client, Config};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use super::contrato::ChavesIntegracaoDgi;

const KEY_LEITURA_DGI: &str = "ponte_dgi_leitura_dgi";
const KEY_ESCRITA_KITS: &str = "ponte_dgi_escrita_kits";
const KEY_ESCRITA_CONVERSAO: &str = "ponte_dgi_escrita_conversao";
const KEY_ESCRITA_FISCO: &str = "ponte_dgi_escrita_fisco";

pub(crate) fn parse_bool_setting(raw: Option<String>, default: bool) -> bool {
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

pub async fn carregar_chaves(pool: &PgPool) -> ChavesIntegracaoDgi {
    ChavesIntegracaoDgi {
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

pub async fn salvar_chaves(pool: &PgPool, c: ChavesIntegracaoDgi) -> Result<(), String> {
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
    tokio::time::timeout(std::time::Duration::from_secs(timeout_secs), async {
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
    })
    .await
    .map_err(|_| anyhow::anyhow!("Timeout ({timeout_secs}s) ao conectar em {host}:{port}"))?
}

/// Ponto único de conexão com o SQL Server do DGI — visibilidade restrita a `integrations::dgi`.
pub(super) async fn connect_sql_server(pool: &PgPool) -> anyhow::Result<Client<Compat<TcpStream>>> {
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
            eprintln!("[Integração DGI] Host principal ({host}:{port}) inacessível: {e}");
        }
    }

    let trimmed_fallback = fallback_host.trim();
    if !trimmed_fallback.is_empty() && trimmed_fallback != host.trim() {
        eprintln!("[Integração DGI] Tentando host fallback ({trimmed_fallback}:{port})...");
        match try_connect_tiberius(trimmed_fallback, port, &user, &password, &database, 5).await {
            Ok(client) => {
                eprintln!("[Integração DGI] Conectado via host fallback ({trimmed_fallback}:{port})!");
                return Ok(client);
            }
            Err(e) => {
                eprintln!("[Integração DGI] Host fallback ({trimmed_fallback}:{port}) também falhou: {e}");
            }
        }
    }

    anyhow::bail!(
        "Não foi possível conectar ao SQL Server do ERP ({host}:{port}). Verifique se está na rede da fábrica ou com ponte ativa."
    );
}

/// Abre conexão para leitura respeitando a chave `leitura_dgi` — restrita a `integrations::dgi`.
pub(super) async fn conectar_leitura(pool: &PgPool) -> anyhow::Result<Client<Compat<TcpStream>>> {
    if !leitura_habilitada(pool).await {
        anyhow::bail!("Ponte DGI: leitura do DGI está desligada nas Configurações Gerais.");
    }
    connect_sql_server(pool).await
}
