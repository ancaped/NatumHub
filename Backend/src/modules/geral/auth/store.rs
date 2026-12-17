use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use chrono::{Duration, Utc};
use rand_core::OsRng;
use sqlx::PgPool;
use uuid::Uuid;

use super::models::{
    AuthContext, AuthUser, HubDevice, NivelAcesso, Operator, OperatorDetail, OperatorPublic, Origem,
    SalvarSetorRequest, SetorOperacional,
};
use super::modules_registry::{
    ALL_MODULE_KEYS, MODULE_OPERADORES, all_module_keys_vec, default_modules_for_role,
    normalize_modules,
};

const SESSION_DAYS: i64 = 30;
const MIN_SUPERVISOR_PASSWORD_LEN: usize = 8;
const MIN_OPERATOR_PASSWORD_LEN: usize = 4;

static AUTH_INIT_DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Setting (tabela `settings`) que liga a restrição de leitura por módulo para operadores. Ausente = desligada.
pub const SETTING_RESTRINGIR_LEITURA: &str = "restringir_leitura_operadores";

static RESTRINGIR_LEITURA: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn restricao_leitura_ligada() -> bool {
    RESTRINGIR_LEITURA.load(std::sync::atomic::Ordering::Relaxed)
}

pub fn definir_restricao_leitura(ligada: bool) {
    RESTRINGIR_LEITURA.store(ligada, std::sync::atomic::Ordering::Relaxed);
}

/// Lê o setting no boot. Qualquer falha deixa a restrição desligada (como sempre foi).
async fn carregar_restricao_leitura(pool: &PgPool) {
    let _ = sqlx::query("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)")
        .execute(pool)
        .await;
    let valor: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = $1")
        .bind(SETTING_RESTRINGIR_LEITURA)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
    definir_restricao_leitura(valor.as_deref() == Some("true"));
}

pub async fn init_auth_tables(pool: &PgPool) -> Result<(), String> {
    if AUTH_INIT_DONE.load(std::sync::atomic::Ordering::Relaxed) {
        return Ok(());
    }
    ensure_e1_columns(pool).await;
    seed_default_operators(pool).await?;
    migrate_operator_modules(pool).await?;
    migrate_operator_modules_access_level(pool).await?;
    migrate_linha_produtos_module_key(pool).await?;
    migrate_estoque_submodules(pool).await?;
    migrate_supervisor_role(pool).await?;
    migrate_kit_composicao_schema(pool).await?;
    migrate_overrides_programadas_schema(pool).await?;
    let _ = ensure_supervisor_password_ready(pool).await;
    carregar_restricao_leitura(pool).await;
    AUTH_INIT_DONE.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

async fn ensure_e1_columns(pool: &PgPool) {
    let _ = sqlx::query(
        "ALTER TABLE pop_sectors ADD COLUMN IF NOT EXISTS modulos_padrao TEXT[] NOT NULL DEFAULT '{}'::TEXT[]",
    )
    .execute(pool)
    .await;
    let _ = sqlx::query(
        "ALTER TABLE hub_operators
         ADD COLUMN IF NOT EXISTS pode_logar BOOLEAN NOT NULL DEFAULT TRUE,
         ADD COLUMN IF NOT EXISTS setor_principal_id TEXT,
         ADD COLUMN IF NOT EXISTS setores_atuacao TEXT[] NOT NULL DEFAULT '{}'::TEXT[]",
    )
    .execute(pool)
    .await;
}

async fn migrate_operator_modules_access_level(pool: &PgPool) -> Result<(), String> {
    sqlx::query("ALTER TABLE hub_operator_modules ADD COLUMN IF NOT EXISTS access_level VARCHAR(20) NOT NULL DEFAULT 'edit'")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

async fn seed_default_operators(pool: &PgPool) -> Result<(), String> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM hub_operators")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    if count > 0 {
        return Ok(());
    }

    let defaults: &[(&str, &str)] = &[
        ("Edson", "supervisor"),
        ("Estoque", "estoque"),
        ("Produção", "producao"),
        ("Microbiologia", "micro"),
        ("Físico-Química", "fisco"),
        ("Compras", "compras"),
        ("Financeiro", "financeiro"),
        ("Vendas", "vendas"),
    ];

    for (name, role) in defaults {
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO hub_operators (id, display_name, role) VALUES ($1, $2, $3)
             ON CONFLICT (display_name) DO NOTHING",
        )
        .bind(&id)
        .bind(name)
        .bind(role)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

        let modules = default_modules_for_role(role);
        let _ = set_operator_modules(pool, &id, &modules).await;
    }

    Ok(())
}

async fn migrate_supervisor_role(pool: &PgPool) -> Result<(), String> {
    let supervisor_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM hub_operators WHERE role = 'supervisor' AND active = 1",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;

    if supervisor_count == 0 {
        let first_admin: Option<String> = sqlx::query_scalar(
            "SELECT id FROM hub_operators WHERE role = 'admin' AND active = 1 ORDER BY created_at LIMIT 1",
        )
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;

        if let Some(first_admin) = first_admin {
            sqlx::query("UPDATE hub_operators SET role = 'supervisor' WHERE id = $1")
                .bind(&first_admin)
                .execute(pool)
                .await
                .map_err(|e| e.to_string())?;

            sqlx::query(
                "UPDATE hub_operators SET role = 'operador' WHERE role = 'admin' AND id != $1",
            )
            .bind(&first_admin)
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Confere colunas de proporção em kit_composicao (DDL fica em Backend/supabase/005_kit_composicao.sql —
/// o role da app em geral não tem ALTER TABLE).
async fn migrate_kit_composicao_schema(pool: &PgPool) -> Result<(), String> {
    let _ = sqlx::query(
        "ALTER TABLE kit_composicao ALTER COLUMN quantidade TYPE NUMERIC(12,4) USING COALESCE(quantidade, 1)::numeric(12,4)",
    )
    .execute(pool)
    .await;

    let _ = sqlx::query(
        "ALTER TABLE kit_composicao ADD COLUMN IF NOT EXISTS fator_proporcao_qtd NUMERIC(12,4) DEFAULT 1.0",
    )
    .execute(pool)
    .await;

    let _ = sqlx::query(
        "ALTER TABLE kit_composicao ADD COLUMN IF NOT EXISTS fator_proporcao_kits INTEGER DEFAULT 1",
    )
    .execute(pool)
    .await;

    let _ = sqlx::query(
        "ALTER TABLE kit_composicao ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'manual'",
    )
    .execute(pool)
    .await;

    let ok: bool = sqlx::query_scalar(
        "SELECT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'kit_composicao' AND column_name = 'fator_proporcao_qtd'
         ) AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'kit_composicao' AND column_name = 'fator_proporcao_kits'
         ) AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'kit_composicao' AND column_name = 'origem'
         )",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;

    if !ok {
        return Err(
            "Tabela kit_composicao sem fator_proporcao_qtd/fator_proporcao_kits/origem. \
             Aplique Backend/supabase/005_kit_composicao.sql e 027_kit_composicao_origem.sql no Postgres."
                .into(),
        );
    }
    Ok(())
}

/// Garante colunas de produções programadas em overrides_produtos.
async fn migrate_overrides_programadas_schema(pool: &PgPool) -> Result<(), String> {
    let _ = sqlx::query(
        "ALTER TABLE overrides_produtos
         ADD COLUMN IF NOT EXISTS is_producao_programada INTEGER DEFAULT 0,
         ADD COLUMN IF NOT EXISTS producao_programada_disparo BIGINT,
         ADD COLUMN IF NOT EXISTS producao_programada_objetivo BIGINT,
         ADD COLUMN IF NOT EXISTS lancamento_gatilho BIGINT,
         ADD COLUMN IF NOT EXISTS lancamento_estoque_maximo BIGINT,
         ADD COLUMN IF NOT EXISTS familia_produto TEXT",
    )
    .execute(pool)
    .await;
    Ok(())
}

pub fn hash_password(password: &str) -> Result<String, String> {
    let trimmed = password.trim();
    if trimmed.is_empty() {
        return Err("Senha não pode ser vazia.".to_string());
    }
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(trimmed.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("Erro ao gerar hash: {e}"))
}

/// Hash de mentira, só para gastar o mesmo tempo quando o nome não existe (não dá para descobrir nomes pelo tempo de resposta).
fn hash_falso() -> &'static str {
    static H: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    H.get_or_init(|| hash_password("senha-falsa-para-igualar-tempo").unwrap_or_default())
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    if hash.is_empty() {
        return false;
    }
    PasswordHash::new(hash)
        .ok()
        .and_then(|parsed| Argon2::default().verify_password(password.trim().as_bytes(), &parsed).ok())
        .is_some()
}

pub fn validate_supervisor_password(password: &str) -> Result<(), String> {
    if password.trim().len() < MIN_SUPERVISOR_PASSWORD_LEN {
        return Err(format!(
            "Senha do supervisor deve ter no mínimo {MIN_SUPERVISOR_PASSWORD_LEN} caracteres."
        ));
    }
    Ok(())
}

pub fn validate_operator_password(password: &str) -> Result<(), String> {
    if password.trim().len() < MIN_OPERATOR_PASSWORD_LEN {
        return Err(format!(
            "Senha do operador deve ter no mínimo {MIN_OPERATOR_PASSWORD_LEN} caracteres."
        ));
    }
    Ok(())
}

pub async fn setup_status(pool: &PgPool) -> Result<(bool, bool), String> {
    let has_supervisor: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM hub_operators WHERE role IN ('supervisor', 'admin') AND active = 1",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;

    let supervisor_with_password: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM hub_operators WHERE role IN ('supervisor', 'admin') AND active = 1 AND password_hash IS NOT NULL AND password_hash != ''",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok((has_supervisor > 0, supervisor_with_password > 0))
}

/// Encerra sessões antigas (login sem senha) enquanto supervisor não tiver senha definida.
async fn ensure_supervisor_password_ready(pool: &PgPool) -> Result<(), String> {
    if let Ok((_, has_password)) = setup_status(pool).await {
        if !has_password {
            sqlx::query("DELETE FROM hub_sessions")
                .execute(pool)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub async fn setup_supervisor(
    pool: &PgPool,
    display_name: &str,
    password: &str,
    device_id: Option<&str>,
    device_label: Option<&str>,
    client_ip: Option<&str>,
) -> Result<(String, Operator, Vec<String>, String), String> {
    let (_, has_password) = setup_status(pool).await?;
    if has_password {
        return Err("Supervisor já configurado. Faça login.".to_string());
    }

    validate_supervisor_password(password)?;

    let name = display_name.trim();
    if name.is_empty() {
        return Err("Nome do supervisor é obrigatório.".to_string());
    }

    let hash = hash_password(password)?;

    let existing = find_operator_by_name(pool, name).await?;
    let operator = if let Some(op) = existing {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM hub_operators WHERE role IN ('supervisor', 'admin') AND active = 1 AND id != $1",
        )
        .bind(&op.id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
        if count > 0 {
            sqlx::query(
                "UPDATE hub_operators SET role = 'operador', active = 0 WHERE role IN ('supervisor', 'admin') AND id != $1",
            )
            .bind(&op.id)
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?;
        }
        sqlx::query(
            "UPDATE hub_operators SET role = 'supervisor', active = 1, pode_logar = TRUE, password_hash = $2 WHERE id = $1",
        )
        .bind(&op.id)
        .bind(&hash)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
        Operator {
            id: op.id,
            display_name: op.display_name,
            role: "supervisor".to_string(),
        }
    } else {
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO hub_operators (id, display_name, role, active, pode_logar, password_hash) VALUES ($1, $2, 'supervisor', 1, TRUE, $3)",
        )
        .bind(&id)
        .bind(name)
        .bind(&hash)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
        let modules = all_module_keys_vec();
        set_operator_modules(pool, &id, &modules).await?;
        Operator {
            id,
            display_name: name.to_string(),
            role: "supervisor".to_string(),
        }
    };

    if let Some(did) = device_id.filter(|s| !s.trim().is_empty()) {
        register_or_update_device(
            pool,
            did,
            device_label.unwrap_or("Supervisor"),
            Some(&operator.id),
            client_ip,
        )
        .await?;
    }

    create_session_for_operator(pool, &operator).await
}

pub async fn register_or_update_device(
    pool: &PgPool,
    device_id: &str,
    label: &str,
    registered_by: Option<&str>,
    client_ip: Option<&str>,
) -> Result<HubDevice, String> {
    let did = device_id.trim();
    if did.is_empty() {
        return Err("deviceId é obrigatório.".to_string());
    }

    let now = Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
    let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM hub_devices WHERE device_id = $1")
        .bind(did)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;

    if exists == 0 {
        sqlx::query(
            "INSERT INTO hub_devices (device_id, label, last_ip, last_seen, registered_by) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(did)
        .bind(label.trim())
        .bind(client_ip)
        .bind(&now)
        .bind(registered_by)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    } else {
        sqlx::query(
            "UPDATE hub_devices SET label = CASE WHEN $2 != '' THEN $2 ELSE label END, last_ip = COALESCE($3, last_ip), last_seen = $4, registered_by = COALESCE($5, registered_by) WHERE device_id = $1",
        )
        .bind(did)
        .bind(label.trim())
        .bind(client_ip)
        .bind(&now)
        .bind(registered_by)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    }

    get_device_by_id(pool, did)
        .await?
        .ok_or_else(|| "Falha ao registrar dispositivo.".to_string())
}

pub async fn list_devices(pool: &PgPool) -> Result<Vec<HubDevice>, String> {
    let rows = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, Option<String>, Option<String>)>(
        "SELECT device_id, label, last_ip, last_seen, registered_by, registered_at FROM hub_devices ORDER BY last_seen DESC NULLS LAST, LOWER(label)",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|(device_id, label, last_ip, last_seen, registered_by, registered_at)| {
            HubDevice {
                device_id,
                label,
                last_ip,
                last_seen,
                registered_by,
                registered_at,
            }
        })
        .collect())
}

pub async fn get_device_by_id(pool: &PgPool, device_id: &str) -> Result<Option<HubDevice>, String> {
    let row = sqlx::query_as::<_, (String, String, Option<String>, Option<String>, Option<String>, Option<String>)>(
        "SELECT device_id, label, last_ip, last_seen, registered_by, registered_at FROM hub_devices WHERE device_id = $1",
    )
    .bind(device_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(row.map(
        |(device_id, label, last_ip, last_seen, registered_by, registered_at)| HubDevice {
            device_id,
            label,
            last_ip,
            last_seen,
            registered_by,
            registered_at,
        },
    ))
}

pub async fn update_device(
    pool: &PgPool,
    device_id: &str,
    label: Option<&str>,
) -> Result<HubDevice, String> {
    if let Some(l) = label {
        sqlx::query("UPDATE hub_devices SET label = $2 WHERE device_id = $1")
            .bind(device_id)
            .bind(l.trim())
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?;
    }
    get_device_by_id(pool, device_id)
        .await?
        .ok_or_else(|| "Dispositivo não encontrado.".to_string())
}

pub async fn verify_supervisor_password(
    pool: &PgPool,
    operator_id: &str,
    password: &str,
) -> Result<bool, String> {
    let row: (String, Option<String>) = sqlx::query_as(
        "SELECT role, password_hash FROM hub_operators WHERE id = $1 AND active = 1",
    )
    .bind(operator_id)
    .fetch_one(pool)
    .await
    .map_err(|_| "Operador não encontrado.".to_string())?;

    let (role, hash) = row;

    if role != "supervisor" && role != "admin" {
        return Err("Apenas o supervisor pode executar esta ação.".to_string());
    }

    match hash {
        Some(h) if !h.is_empty() => Ok(verify_password(password, &h)),
        _ => Err("Supervisor sem senha configurada.".to_string()),
    }
}

async fn migrate_operator_modules(pool: &PgPool) -> Result<(), String> {
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT id, role FROM hub_operators")
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;

    for (id, role) in rows {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM hub_operator_modules WHERE operator_id = $1",
        )
        .bind(&id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
        if count == 0 {
            let modules = default_modules_for_role(&role);
            let _ = set_operator_modules(pool, &id, &modules).await;
        }
    }
    Ok(())
}

/// `estoque_ativos` → `admin_linha_produtos` (Linha de Produtos no Administrativo).
async fn migrate_linha_produtos_module_key(pool: &PgPool) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO hub_operator_modules (operator_id, module_key)
         SELECT operator_id, 'admin_linha_produtos' FROM hub_operator_modules WHERE module_key = 'estoque_ativos'
         ON CONFLICT DO NOTHING",
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    sqlx::query("DELETE FROM hub_operator_modules WHERE module_key = 'estoque_ativos'")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// `estoque_insumos` → submódulos espelhando Compras (`estoque_produtos` foi movido para Expedição).
async fn migrate_estoque_submodules(pool: &PgPool) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO hub_operator_modules (operator_id, module_key)
         SELECT operator_id, 'estoque_materia_prima' FROM hub_operator_modules WHERE module_key = 'estoque_insumos'
         ON CONFLICT DO NOTHING",
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    sqlx::query(
        "INSERT INTO hub_operator_modules (operator_id, module_key)
         SELECT operator_id, 'estoque_embalagens' FROM hub_operator_modules WHERE module_key = 'estoque_insumos'
         ON CONFLICT DO NOTHING",
    )
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;

    sqlx::query("DELETE FROM hub_operator_modules WHERE module_key = 'estoque_insumos'")
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn get_operator_modules(pool: &PgPool, operator_id: &str) -> Result<Vec<String>, String> {
    let rows: Vec<(String,)> = sqlx::query_as(
        "SELECT module_key FROM hub_operator_modules WHERE operator_id = $1 ORDER BY module_key",
    )
    .bind(operator_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows.into_iter().map(|(k,)| k).collect())
}

pub async fn get_operator_modules_and_permissions(
    pool: &PgPool,
    operator_id: &str,
) -> Result<(Vec<String>, std::collections::HashMap<String, String>), String> {
    let rows: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT module_key, access_level FROM hub_operator_modules WHERE operator_id = $1 ORDER BY module_key",
    )
    .bind(operator_id)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut modules = Vec::new();
    let mut perms = std::collections::HashMap::new();
    for (key, level) in rows {
        let lvl = level.unwrap_or_else(|| "edit".to_string());
        perms.insert(key.clone(), lvl);
        modules.push(key);
    }
    Ok((modules, perms))
}

pub async fn set_operator_modules(
    pool: &PgPool,
    operator_id: &str,
    modules: &[String],
) -> Result<(), String> {
    set_operator_modules_with_permissions(pool, operator_id, modules, None).await
}

pub async fn set_operator_modules_with_permissions(
    pool: &PgPool,
    operator_id: &str,
    modules: &[String],
    permissions: Option<&std::collections::HashMap<String, String>>,
) -> Result<(), String> {
    let normalized = normalize_modules(modules);
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    // Nível já gravado nunca muda sozinho: só `permissions` explícito o troca; módulo novo entra como "view".
    let atuais: std::collections::HashMap<String, String> =
        sqlx::query_as::<_, (String, String)>("SELECT module_key, access_level FROM hub_operator_modules WHERE operator_id = $1")
            .bind(operator_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .into_iter()
            .collect();
    sqlx::query("DELETE FROM hub_operator_modules WHERE operator_id = $1")
        .bind(operator_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    for key in normalized {
        let level = permissions
            .and_then(|p| p.get(&key))
            .or_else(|| atuais.get(&key))
            .map(|s| s.as_str())
            .unwrap_or("view");
        let level = if level == "edit" { "edit" } else { "view" };
        sqlx::query(
            "INSERT INTO hub_operator_modules (operator_id, module_key, access_level) VALUES ($1, $2, $3)",
        )
        .bind(operator_id)
        .bind(&key)
        .bind(level)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

async fn resolve_modules_for_operator(
    pool: &PgPool,
    operator_id: &str,
    role: &str,
) -> Result<(Vec<String>, std::collections::HashMap<String, String>), String> {
    let (stored, perms) = get_operator_modules_and_permissions(pool, operator_id).await?;
    if !stored.is_empty() {
        return Ok((stored, perms));
    }
    let default_mods = default_modules_for_role(role);
    let mut default_perms = std::collections::HashMap::new();
    for m in &default_mods {
        default_perms.insert(m.clone(), "edit".to_string());
    }
    Ok((default_mods, default_perms))
}

fn normalizar_nivel_acesso_str(role: &str) -> &'static str {
    NivelAcesso::parse(role).as_str()
}

pub fn normalizar_setores_atuacao(
    setor_principal_id: Option<&str>,
    setores_atuacao: Option<&[String]>,
) -> (Option<String>, Vec<String>) {
    let principal = setor_principal_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let mut lista: Vec<String> = Vec::new();
    if let Some(ref p) = principal {
        lista.push(p.clone());
    }
    if let Some(items) = setores_atuacao {
        for s in items {
            let t = s.trim();
            if !t.is_empty() && !lista.iter().any(|x| x == t) {
                lista.push(t.to_string());
            }
        }
    }
    (principal, lista)
}

pub async fn modulos_padrao_do_setor(pool: &PgPool, setor_id: &str) -> Result<Vec<String>, String> {
    let raw: Option<Vec<String>> = sqlx::query_scalar(
        "SELECT COALESCE(modulos_padrao, '{}'::TEXT[]) FROM pop_sectors WHERE id = $1",
    )
    .bind(setor_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(normalize_modules(&raw.unwrap_or_default()))
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColaboradorResumo {
    pub id: String,
    pub display_name: String,
    pub full_name: String,
    pub pode_logar: bool,
    pub setor_principal_id: Option<String>,
    pub setores_atuacao: Vec<String>,
    pub no_setor: bool,
}

/// Lista colaboradores humanos ativos para seletores operacionais (Kits, Físico-Química, Expedição),
/// filtrando/priorizando quando `setor` é informado (aceita id ou nome em `pop_sectors`).
pub async fn list_colaboradores(
    pool: &PgPool,
    setor: Option<&str>,
) -> Result<Vec<ColaboradorResumo>, String> {
    let setor_trim = setor.map(str::trim).filter(|s| !s.is_empty());
    let sector_id: Option<String> = if let Some(s) = setor_trim {
        sqlx::query_scalar(
            "SELECT id FROM pop_sectors
             WHERE active = TRUE AND (LOWER(id) = LOWER($1) OR LOWER(name) = LOWER($1))
             LIMIT 1",
        )
        .bind(s)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?
        .or_else(|| Some(s.to_string()))
    } else {
        None
    };

    let rows: Vec<(String, String, Option<String>, bool, Option<String>, Vec<String>)> =
        sqlx::query_as(
            "SELECT o.id,
                    o.display_name,
                    p.full_name,
                    COALESCE(o.pode_logar, TRUE),
                    o.setor_principal_id,
                    COALESCE(o.setores_atuacao, '{}'::TEXT[])
             FROM hub_operators o
             LEFT JOIN hub_operator_profiles p ON p.operator_id = o.id
             WHERE o.active = 1
               AND COALESCE(to_jsonb(o) ->> 'kind', 'humano') <> 'agente'
             ORDER BY LOWER(o.display_name)",
        )
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;

    let mut out: Vec<ColaboradorResumo> = rows
        .into_iter()
        .map(|(id, display_name, full_name, pode_logar, setor_principal_id, setores_atuacao)| {
            let no_setor = match sector_id.as_deref() {
                Some(sid) => {
                    setor_principal_id.as_deref() == Some(sid)
                        || setores_atuacao.iter().any(|x| x == sid)
                }
                None => true,
            };
            ColaboradorResumo {
                id,
                display_name,
                full_name: full_name.unwrap_or_default(),
                pode_logar,
                setor_principal_id,
                setores_atuacao,
                no_setor,
            }
        })
        .collect();

    if sector_id.is_some() {
        out.sort_by(|a, b| {
            b.no_setor
                .cmp(&a.no_setor)
                .then_with(|| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()))
        });
    }
    Ok(out)
}

pub async fn list_setores(pool: &PgPool, incluir_inativos: bool) -> Result<Vec<SetorOperacional>, String> {
    let rows: Vec<(String, String, i32, bool, Vec<String>)> = sqlx::query_as(
        "SELECT id, name, sort_order, active, COALESCE(modulos_padrao, '{}'::TEXT[])
         FROM pop_sectors
         WHERE $1 OR active = TRUE
         ORDER BY sort_order, LOWER(name)",
    )
    .bind(incluir_inativos)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|(id, name, sort_order, active, modulos_padrao)| SetorOperacional {
            id,
            name,
            sort_order,
            active,
            modulos_padrao: normalize_modules(&modulos_padrao),
        })
        .collect())
}

pub async fn atualizar_setor_2_passos(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    body: SalvarSetorRequest,
    confirmar_query: Option<bool>,
) -> Result<serde_json::Value, crate::core::acao::ErroApi> {
    use crate::core::acao::{ErroApi, corpo_acao, executar_em_2_passos};

    let atual: Option<(String, String, i32, bool, Vec<String>)> = sqlx::query_as(
        "SELECT id, name, sort_order, active, COALESCE(modulos_padrao, '{}'::TEXT[]) FROM pop_sectors WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;

    let Some((_, nome_atual, sort_order, active_atual, modulos_atuais_raw)) = atual else {
        return Err(ErroApi::nao_encontrado(format!("Setor '{id}' não encontrado.")));
    };
    let modulos_atuais = normalize_modules(&modulos_atuais_raw);

    let novo_nome = match body.name.as_deref() {
        Some(n) => {
            let trimmed = n.trim();
            if trimmed.is_empty() {
                return Err(ErroApi::invalido("Nome do setor não pode ser vazio."));
            }
            trimmed.to_string()
        }
        None => nome_atual.clone(),
    };
    let novo_active = body.active.unwrap_or(active_atual);
    let novos_modulos = match body.modulos_padrao {
        Some(lista) => {
            for k in &lista {
                if !ALL_MODULE_KEYS.contains(&k.as_str()) {
                    return Err(ErroApi::invalido(format!("Módulo inválido em modulosPadrao: '{k}'.")));
                }
            }
            normalize_modules(&lista)
        }
        None => modulos_atuais.clone(),
    };

    let antes = serde_json::json!({
        "id": id,
        "name": nome_atual,
        "sortOrder": sort_order,
        "active": active_atual,
        "modulosPadrao": modulos_atuais,
    });
    let depois = serde_json::json!({
        "id": id,
        "name": novo_nome,
        "sortOrder": sort_order,
        "active": novo_active,
        "modulosPadrao": novos_modulos,
    });

    let confirmar = confirmar_query.or(body.confirmar).unwrap_or(false);
    let id_owned = id.to_string();
    let novo_nome_q = novo_nome.clone();
    let novos_modulos_q = novos_modulos.clone();
    let antes_res = antes.clone();
    let depois_res = depois.clone();

    let resp = executar_em_2_passos(pool, "atualizar_setor", confirmar, |tx| {
        Box::pin(async move {
            sqlx::query(
                "UPDATE pop_sectors SET name = $2, active = $3, modulos_padrao = $4 WHERE id = $1",
            )
            .bind(&id_owned)
            .bind(&novo_nome_q)
            .bind(novo_active)
            .bind(&novos_modulos_q)
            .execute(&mut **tx)
            .await?;

            Ok(serde_json::json!({
                "antes": antes_res,
                "depois": depois_res,
                "setor": depois_res,
            }))
        })
    })
    .await?;

    if !resp.previa {
        crate::modules::geral::audit::record_domain(
            pool,
            Some(ctx),
            MODULE_OPERADORES,
            "update",
            "setor",
            id,
            &format!("Setor atualizado: {}", novo_nome),
            Some(antes),
            Some(depois),
        )
        .await;
    }

    Ok(corpo_acao(&resp))
}

pub async fn list_active_operators(pool: &PgPool) -> Result<Vec<OperatorPublic>, String> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT display_name, role FROM hub_operators \
         WHERE active = 1 AND COALESCE(pode_logar, TRUE) = TRUE \
           AND COALESCE(to_jsonb(hub_operators) ->> 'kind', 'humano') <> 'agente' \
         ORDER BY LOWER(display_name)",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|(display_name, role)| OperatorPublic { display_name, role })
        .collect())
}

pub async fn list_all_operators(pool: &PgPool) -> Result<Vec<OperatorDetail>, String> {
    let rows: Vec<(
        String,
        String,
        String,
        i32,
        Option<String>,
        bool,
        Option<String>,
        Vec<String>,
    )> = sqlx::query_as(
        "SELECT id, display_name, role, active, password_hash, \
                COALESCE(pode_logar, TRUE), setor_principal_id, COALESCE(setores_atuacao, '{}'::TEXT[]) \
         FROM hub_operators \
         WHERE COALESCE(to_jsonb(hub_operators) ->> 'kind', 'humano') <> 'agente' \
         ORDER BY LOWER(display_name)",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for (
        id,
        display_name,
        role,
        active_raw,
        password_hash,
        pode_logar,
        setor_principal_id,
        setores_atuacao,
    ) in rows
    {
        let active = active_raw == 1;
        let (modules, permissions) = resolve_modules_for_operator(pool, &id, &role).await?;
        let has_password = password_hash.as_ref().is_some_and(|h| !h.is_empty());
        out.push(OperatorDetail {
            id,
            display_name,
            role,
            active,
            pode_logar,
            setor_principal_id,
            setores_atuacao,
            modules,
            permissions,
            has_password,
        });
    }
    Ok(out)
}

async fn find_operator_by_name(pool: &PgPool, display_name: &str) -> Result<Option<Operator>, String> {
    let row: Option<(String, String, String)> = sqlx::query_as(
        "SELECT id, display_name, role FROM hub_operators \
         WHERE active = 1 AND COALESCE(pode_logar, TRUE) = TRUE AND LOWER(display_name) = LOWER($1)",
    )
    .bind(display_name.trim())
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(row.map(|(id, display_name, role)| Operator {
        id,
        display_name,
        role,
    }))
}

pub async fn find_operator_by_id(pool: &PgPool, id: &str) -> Result<Option<OperatorDetail>, String> {
    let row: Option<(
        String,
        String,
        String,
        i32,
        Option<String>,
        bool,
        Option<String>,
        Vec<String>,
    )> = sqlx::query_as(
        "SELECT id, display_name, role, active, password_hash, \
                COALESCE(pode_logar, TRUE), setor_principal_id, COALESCE(setores_atuacao, '{}'::TEXT[]) \
         FROM hub_operators WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    match row {
        Some((
            id,
            display_name,
            role,
            active_raw,
            password_hash,
            pode_logar,
            setor_principal_id,
            setores_atuacao,
        )) => {
            let active = active_raw == 1;
            let (modules, permissions) = resolve_modules_for_operator(pool, &id, &role).await?;
            Ok(Some(OperatorDetail {
                id,
                display_name,
                role,
                active,
                pode_logar,
                setor_principal_id,
                setores_atuacao,
                modules,
                permissions,
                has_password: password_hash.as_ref().is_some_and(|h| !h.is_empty()),
            }))
        }
        None => Ok(None),
    }
}

async fn operator_password_hash(pool: &PgPool, operator_id: &str) -> Result<Option<String>, String> {
    sqlx::query_scalar("SELECT password_hash FROM hub_operators WHERE id = $1")
        .bind(operator_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())
}

pub async fn create_session(
    pool: &PgPool,
    display_name: &str,
    password: &str,
    device_id: Option<&str>,
    device_label: Option<&str>,
    client_ip: Option<&str>,
) -> Result<(String, Operator, Vec<String>, String), String> {
    let name = display_name.trim();
    if name.is_empty() {
        return Err("Nome do operador é obrigatório.".to_string());
    }

    let operator = match find_operator_by_name(pool, name).await? {
        Some(o) => o,
        None => {
            let _ = verify_password(password, hash_falso());
            return Err("Nome ou senha inválidos.".to_string());
        }
    };

    // Agente de IA não entra por senha: só pelo token próprio (`nxa_...`).
    // Sem a coluna `kind` (migração 056 não aplicada) não há agentes: o login segue normal.
    let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM hub_operators WHERE id = $1")
        .bind(&operator.id)
        .fetch_optional(pool)
        .await
        .unwrap_or(None);
    if kind.as_deref() == Some("agente") {
        let _ = verify_password(password, hash_falso());
        return Err("Nome ou senha inválidos.".to_string());
    }

    let hash = operator_password_hash(pool, &operator.id).await?;
    match hash {
        Some(h) if !h.is_empty() => {
            if !verify_password(password, &h) {
                return Err("Nome ou senha inválidos.".to_string());
            }
        }
        _ => {
            let _ = verify_password(password, hash_falso());
            return Err("Nome ou senha inválidos.".to_string());
        }
    }

    if let Some(did) = device_id.filter(|s| !s.trim().is_empty()) {
        register_or_update_device(
            pool,
            did,
            device_label.unwrap_or("NatumHub"),
            Some(&operator.id),
            client_ip,
        )
        .await?;
    }

    create_session_for_operator(pool, &operator).await
}

async fn create_session_for_operator(
    pool: &PgPool,
    operator: &Operator,
) -> Result<(String, Operator, Vec<String>, String), String> {
    let (modules, _) = resolve_modules_for_operator(pool, &operator.id, &operator.role).await?;

    let token = Uuid::new_v4().to_string();
    let expires_at = (Utc::now() + Duration::days(SESSION_DAYS))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();

    sqlx::query("INSERT INTO hub_sessions (token, operator_id, expires_at) VALUES ($1, $2, $3)")
        .bind(&token)
        .bind(&operator.id)
        .bind(&expires_at)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok((token, operator.clone(), modules, expires_at))
}

pub async fn build_auth_user(
    pool: &PgPool,
    operator: &Operator,
    modules: Vec<String>,
) -> Result<AuthUser, String> {
    let role = NivelAcesso::parse(&operator.role);
    let (resolved_modules, mut permissions) =
        resolve_modules_for_operator(pool, &operator.id, &operator.role).await?;
    let mut final_modules = if modules.is_empty() {
        resolved_modules
    } else {
        modules
    };
    if role.is_supervisor() {
        final_modules = all_module_keys_vec();
        permissions.clear();
        for m in &final_modules {
            permissions.insert(m.clone(), "edit".to_string());
        }
    }

    let (pode_logar, setor_principal_id, setores_atuacao): (bool, Option<String>, Vec<String>) =
        sqlx::query_as(
            "SELECT COALESCE(pode_logar, TRUE), setor_principal_id, COALESCE(setores_atuacao, '{}'::TEXT[]) \
             FROM hub_operators WHERE id = $1",
        )
        .bind(&operator.id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .unwrap_or((true, None, Vec::new()));

    Ok(AuthUser {
        id: operator.id.clone(),
        display_name: operator.display_name.clone(),
        role: operator.role.clone(),
        photo_url: AuthContext {
            operator_id: operator.id.clone(),
            display_name: operator.display_name.clone(),
            role,
            modules: final_modules.clone(),
            permissions: permissions.clone(),
            origem: Origem::Tela,
        }
        .avatar_url(),
        pode_logar,
        setor_principal_id,
        setores_atuacao,
        modules: final_modules,
        permissions,
        is_supervisor: role.is_supervisor(),
    })
}

pub async fn create_operator(
    pool: &PgPool,
    display_name: &str,
    role: &str,
    pode_logar: bool,
    setor_principal_id: Option<&str>,
    setores_atuacao: Option<&[String]>,
    modules: &[String],
    permissions: Option<&std::collections::HashMap<String, String>>,
    password: Option<&str>,
) -> Result<OperatorDetail, String> {
    let name = display_name.trim();
    if name.is_empty() {
        return Err("Nome é obrigatório.".to_string());
    }

    let role_norm = normalizar_nivel_acesso_str(role);
    if role_norm == "supervisor" {
        if !pode_logar {
            return Err("Supervisor deve ter permissão de login.".to_string());
        }
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM hub_operators WHERE role IN ('supervisor', 'admin') AND active = 1",
        )
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
        if count > 0 {
            return Err("Já existe um supervisor ativo. Só é permitida uma conta master.".to_string());
        }
    }

    let hash: Option<String> = if let Some(pwd) = password.map(str::trim).filter(|s| !s.is_empty()) {
        if role_norm == "supervisor" {
            validate_supervisor_password(pwd)?;
        } else {
            validate_operator_password(pwd)?;
        }
        Some(hash_password(pwd)?)
    } else if pode_logar {
        return Err("Senha do operador é obrigatória quando o acesso por login está ativo.".to_string());
    } else {
        None
    };

    let (principal, setores) = normalizar_setores_atuacao(setor_principal_id, setores_atuacao);
    let id = Uuid::new_v4().to_string();

    let result = sqlx::query(
        "INSERT INTO hub_operators (id, display_name, role, active, pode_logar, setor_principal_id, setores_atuacao, password_hash)
         VALUES ($1, $2, $3, 1, $4, $5, $6, $7)",
    )
    .bind(&id)
    .bind(name)
    .bind(role_norm)
    .bind(pode_logar)
    .bind(principal.as_deref())
    .bind(&setores)
    .bind(hash.as_deref())
    .execute(pool)
    .await;

    match result {
        Ok(_) => {}
        Err(sqlx::Error::Database(ref e)) if e.code().as_deref() == Some("23505") => {
            return Err("Já existe um operador com este nome.".to_string());
        }
        Err(e) => return Err(e.to_string()),
    }

    let mods = if role_norm == "supervisor" {
        all_module_keys_vec()
    } else if !modules.is_empty() {
        normalize_modules(modules)
    } else if let Some(ref sid) = principal {
        let do_setor = modulos_padrao_do_setor(pool, sid).await?;
        if do_setor.is_empty() {
            default_modules_for_role(role)
        } else {
            do_setor
        }
    } else {
        default_modules_for_role(role)
    };
    set_operator_modules_with_permissions(pool, &id, &mods, permissions).await?;

    find_operator_by_id(pool, &id)
        .await?
        .ok_or_else(|| "Falha ao criar operador.".to_string())
}

pub async fn update_operator(
    pool: &PgPool,
    id: &str,
    display_name: &str,
    role: &str,
    active: bool,
    pode_logar: bool,
    setor_principal_id: Option<&str>,
    setores_atuacao: Option<&[String]>,
    modules: &[String],
    permissions: Option<&std::collections::HashMap<String, String>>,
    password: Option<&str>,
    supervisor_id: Option<&str>,
    supervisor_password: Option<&str>,
) -> Result<OperatorDetail, String> {
    let role_norm = normalizar_nivel_acesso_str(role);

    if role_norm == "supervisor" && active {
        if !pode_logar {
            return Err("Supervisor deve ter permissão de login.".to_string());
        }
        let current_role: Option<String> =
            sqlx::query_scalar("SELECT role FROM hub_operators WHERE id = $1")
                .bind(id)
                .fetch_optional(pool)
                .await
                .map_err(|e| e.to_string())?;
        let already_supervisor = current_role
            .as_deref()
            .is_some_and(|r| r == "supervisor" || r == "admin");
        if !already_supervisor {
            let count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM hub_operators WHERE role IN ('supervisor', 'admin') AND active = 1",
            )
            .fetch_one(pool)
            .await
            .map_err(|e| e.to_string())?;
            if count > 0 {
                return Err("Já existe um supervisor ativo.".to_string());
            }
        }
    }

    if let (Some(sup_id), Some(sup_pwd)) = (supervisor_id, supervisor_password) {
        if !verify_supervisor_password(pool, sup_id, sup_pwd).await? {
            return Err("Senha do supervisor incorreta.".to_string());
        }
    }

    let (principal, setores) = normalizar_setores_atuacao(setor_principal_id, setores_atuacao);
    let active_val: i32 = if active { 1 } else { 0 };
    let pwd_trimmed = password.map(str::trim).filter(|p| !p.is_empty());

    if let Some(pwd) = pwd_trimmed {
        if role_norm == "supervisor" {
            validate_supervisor_password(pwd)?;
        } else {
            validate_operator_password(pwd)?;
        }
        let hash = hash_password(pwd)?;
        sqlx::query(
            "UPDATE hub_operators
             SET display_name = $2, role = $3, active = $4, pode_logar = $5,
                 setor_principal_id = $6, setores_atuacao = $7, password_hash = $8
             WHERE id = $1",
        )
        .bind(id)
        .bind(display_name.trim())
        .bind(role_norm)
        .bind(active_val)
        .bind(pode_logar)
        .bind(principal.as_deref())
        .bind(&setores)
        .bind(&hash)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    } else {
        if pode_logar {
            let tem_senha: bool = operator_password_hash(pool, id)
                .await?
                .is_some_and(|h| !h.is_empty());
            if !tem_senha {
                return Err("Defina uma senha para liberar o login deste usuário.".to_string());
            }
        }
        sqlx::query(
            "UPDATE hub_operators
             SET display_name = $2, role = $3, active = $4, pode_logar = $5,
                 setor_principal_id = $6, setores_atuacao = $7
             WHERE id = $1",
        )
        .bind(id)
        .bind(display_name.trim())
        .bind(role_norm)
        .bind(active_val)
        .bind(pode_logar)
        .bind(principal.as_deref())
        .bind(&setores)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    }

    let mods = if role_norm == "supervisor" {
        all_module_keys_vec()
    } else if !modules.is_empty() {
        normalize_modules(modules)
    } else if let Some(ref sid) = principal {
        let do_setor = modulos_padrao_do_setor(pool, sid).await?;
        if do_setor.is_empty() {
            default_modules_for_role(role)
        } else {
            do_setor
        }
    } else {
        default_modules_for_role(role)
    };
    set_operator_modules_with_permissions(pool, id, &mods, permissions).await?;

    if !active || !pode_logar {
        sqlx::query("DELETE FROM hub_sessions WHERE operator_id = $1")
            .bind(id)
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?;
    }

    find_operator_by_id(pool, id)
        .await?
        .ok_or_else(|| "Operador não encontrado.".to_string())
}

/// Remove operador permanentemente (encerra sessões). Bloqueia autoexclusão e último supervisor.
pub async fn delete_operator(
    pool: &PgPool,
    id: &str,
    requester_id: &str,
) -> Result<(), String> {
    if id == requester_id {
        return Err("Você não pode excluir sua própria conta.".to_string());
    }

    let target = find_operator_by_id(pool, id)
        .await?
        .ok_or_else(|| "Operador não encontrado.".to_string())?;

    let is_supervisor_role = target.role == "supervisor" || target.role == "admin";
    if is_supervisor_role && target.active {
        let other_supervisors: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM hub_operators WHERE role IN ('supervisor', 'admin') AND active = 1 AND id != $1",
        )
        .bind(id)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
        if other_supervisors == 0 {
            return Err("Não é possível excluir o último supervisor ativo.".to_string());
        }
    }

    sqlx::query("DELETE FROM hub_sessions WHERE operator_id = $1")
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    // Limpa módulos vinculados se existir tabela
    let _ = sqlx::query("DELETE FROM hub_operator_modules WHERE operator_id = $1")
        .bind(id)
        .execute(pool)
        .await;

    let res = sqlx::query("DELETE FROM hub_operators WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    if res.rows_affected() == 0 {
        return Err("Operador não encontrado.".to_string());
    }
    Ok(())
}

pub async fn revoke_session(pool: &PgPool, token: &str) -> Result<(), String> {
    sqlx::query("DELETE FROM hub_sessions WHERE token = $1")
        .bind(token)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn resolve_session(pool: &PgPool, token: &str) -> Result<Option<AuthContext>, String> {
    if token.starts_with(crate::modules::geral::agentes::PREFIXO_TOKEN) {
        return crate::modules::geral::agentes::resolver_token(pool, token).await;
    }
    let now = Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

    let row: Option<(String, String, String)> = sqlx::query_as(
        "
        SELECT o.id, o.display_name, o.role
        FROM hub_sessions s
        JOIN hub_operators o ON o.id = s.operator_id
        WHERE s.token = $1 AND s.expires_at > $2 AND o.active = 1
        ",
    )
    .bind(token)
    .bind(&now)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;

    match row {
        Some((id, display_name, role_str)) => {
            let role = NivelAcesso::from_role_e_origem(&role_str, Origem::Tela);
            let (mut modules, mut permissions) = resolve_modules_for_operator(pool, &id, &role_str).await?;
            if role.is_supervisor() {
                modules = all_module_keys_vec();
                permissions.clear();
                for m in &modules {
                    permissions.insert(m.clone(), "edit".to_string());
                }
            }
            Ok(Some(AuthContext {
                operator_id: id,
                display_name,
                role,
                modules,
                permissions,
                origem: Origem::Tela,
            }))
        }
        None => Ok(None),
    }
}

pub async fn purge_expired_sessions(pool: &PgPool) -> Result<(), String> {
    let now = Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
    sqlx::query("DELETE FROM hub_sessions WHERE expires_at <= $1")
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn log_audit(
    pool: &PgPool,
    ctx: &AuthContext,
    method: &str,
    path: &str,
) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO hub_audit_log (operator_id, operator_name, method, path) VALUES ($1, $2, $3, $4)",
    )
    .bind(&ctx.operator_id)
    .bind(&ctx.display_name)
    .bind(method)
    .bind(path)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn is_public_path(path: &str) -> bool {
    // SPA / assets estáticos (servidos fora do middleware via fallback; defesa em profundidade)
    if !path.starts_with("/api") {
        return true;
    }
    matches!(
        path,
        "/api/health"
            | "/api/auth/login"
            | "/api/auth/setup-status"
            | "/api/auth/setup-supervisor"
            | "/api/auth/modules/registry"
            | "/api/settings/report-logo"
            | "/api/qualidade/pops/settings/logo"
    ) || path == "/api/hub/public-config"
        || path.starts_with("/api/hub/feedbacks")
        || path == "/api/server-manager/status"
        || path == "/api/server-manager/links"
        || path.starts_with("/api/google/callback")
        || path == "/api/vendas/online/webhook/tiny"
}

/// Settings com segredo ou que decidem onde o servidor conecta no ERP/Tiny: só o supervisor lê e grava.
/// (Antes qualquer operador logado lia `sql_password` e podia trocar `sql_host`.)
const SETTINGS_SO_SUPERVISOR: [&str; 8] = [
    "sql_host",
    "sql_fallback_host",
    "sql_port",
    "sql_user",
    "sql_password",
    "sql_database",
    "tiny_api_token",
    "tiny_ecommerce_api_token",
];

/// Decodifica `%XX` (o middleware vê o caminho cru; o axum decodifica a chave depois).
fn decodificar_percentual(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn setting_so_supervisor(path: &str) -> bool {
    let Some(resto) = path.strip_prefix("/api/settings/") else {
        return false;
    };
    let chave = decodificar_percentual(resto.split('?').next().unwrap_or(""))
        .trim_end_matches('/')
        .to_lowercase();
    SETTINGS_SO_SUPERVISOR.contains(&chave.as_str())
}

pub fn requires_supervisor(path: &str, method: &str) -> bool {
    if setting_so_supervisor(path) {
        return true;
    }
    if path.starts_with("/api/server-manager") {
        return matches!(method, "POST" | "PUT" | "DELETE");
    }
    if path.starts_with("/api/mapa") {
        return matches!(method, "GET" | "POST" | "PUT" | "PATCH" | "DELETE");
    }
    if path.starts_with("/api/admin/db-usage") {
        return matches!(method, "GET");
    }
    if path == "/api/admin/pg-backup" {
        return matches!(method, "GET");
    }
    if path.starts_with("/api/admin/pg-backup/") {
        return matches!(method, "POST");
    }
    if path == "/api/admin/audit/events" {
        return matches!(method, "GET");
    }
    if path == "/api/admin/audit/stock/resync-insumos"
        || path == "/api/admin/audit/stock/resync-produtos"
        || path == "/api/admin/audit/stock/verify-insumos"
        || path == "/api/admin/audit/stock/verify-all"
    {
        return matches!(method, "POST");
    }
    if path.starts_with("/api/admin/audit/stock/") {
        if path.ends_with("/refresh") {
            return matches!(method, "POST");
        }
        return matches!(method, "GET");
    }
    if path.starts_with("/api/auth/operators/manage") {
        return matches!(method, "GET" | "POST" | "PUT" | "DELETE");
    }
    if path.starts_with("/api/auth/setores") {
        return matches!(method, "POST" | "PUT" | "DELETE");
    }
    if path.starts_with("/api/admin/agentes") || path.starts_with("/api/admin/permissoes") {
        return true;
    }
    if path.starts_with("/api/auth/devices/manage") {
        return matches!(method, "GET" | "PUT");
    }
    if path == "/api/settings/report-logo" || path == "/api/qualidade/pops/settings/logo" {
        return matches!(method, "POST" | "PUT" | "DELETE");
    }
    if !matches!(method, "POST" | "PUT" | "DELETE" | "PATCH") {
        return false;
    }
    // Configuração de Compras (Disp/Obj, regras, config app). Apagar categoria continua só com o supervisor.
    // Criar (POST) e ajustar (PATCH) em /categories seguem: a família é checada no handler.
    if path.starts_with("/api/hub/compras/custom-configs")
        || path == "/api/hub/compras/config"
        || path == "/api/hub/compras/pinned-subcategories"
        || path == "/api/hub/compras/items/category"
        || (path.starts_with("/api/hub/compras/categories") && method == "DELETE")
        || (path.starts_with("/api/hub/compras/categories/propostas/") && method == "POST")
    {
        return true;
    }
    path.starts_with("/api/import/sync")
        || path.starts_with("/api/import/dump")
        || path.starts_with("/api/import/erp-sync-schedule")
        || path.starts_with("/api/import/ponte-dgi")
        || path.starts_with("/api/admin/db-reset")
        || path.contains("/hub/client-config")
}

pub fn requires_module(path: &str, method: &str) -> Option<&'static str> {
    if !matches!(method, "POST" | "PUT" | "DELETE" | "PATCH") {
        return None;
    }
    if path.starts_with("/api/qualidade/recebimento-mp") {
        return Some(super::modules_registry::MODULE_QUALIDADE_RECEBIMENTO_MP);
    }
    if path.starts_with("/api/qualidade/avarias") {
        return Some(super::modules_registry::MODULE_QUALIDADE_AVARIAS);
    }
    if path.starts_with("/api/hub/microbio") {
        return Some(super::modules_registry::MODULE_MICROBIOLOGIA);
    }
    if path.starts_with("/api/hub/fisco") {
        return Some(super::modules_registry::MODULE_FISCO_QUIMICA);
    }
    if path.starts_with("/api/financeiro") {
        return Some(super::modules_registry::MODULE_FINANCEIRO);
    }
    if path.starts_with("/api/almox/demands") {
        return Some(super::modules_registry::MODULE_ESTOQUE_ALMOX);
    }
    if path.starts_with("/api/almox/equipments") {
        return Some(super::modules_registry::MODULE_ESTOQUE_EQUIPAMENTOS);
    }
    if path.starts_with("/api/almox/maintenances") {
        return Some(super::modules_registry::MODULE_ESTOQUE_MANUTENCOES);
    }
    // Writes em /api/almox: liberados no middleware se tiver qualquer módulo ops;
    // handlers validam a section específica.
    if path.starts_with("/api/almox") {
        return None;
    }
    None
}

/// Módulos que dão acesso a uma rota da API (qualquer um deles basta). Usado para limitar agentes de IA:
/// sem módulo mapeado, o agente não lê nem grava. Operadores não passam por aqui.
pub fn modulos_da_rota(path: &str) -> Option<&'static [&'static str]> {
    use super::modules_registry::*;
    const COMPRAS: &[&str] = &[
        MODULE_COMPRAS_MP, MODULE_COMPRAS_EMB, MODULE_COMPRAS_COLOR, MODULE_COMPRAS_APOIO,
        MODULE_COMPRAS_COT, MODULE_COMPRAS_PEDIDOS, MODULE_COMPRAS_NOTAS, MODULE_COMPRAS_SIMULATION,
    ];
    const PRODUCAO: &[&str] = &[
        MODULE_PRODUCAO, MODULE_PLANEJAMENTO_PRODUCAO, MODULE_PRODUCAO_BASES, MODULE_PRODUCAO_LOTES, MODULE_PRODUCAO_PROC,
    ];
    const PLANEJAMENTO: &[&str] = &[MODULE_PLANEJAMENTO_PRODUCAO, MODULE_PRODUCAO];
    const ACOMPANHAMENTO: &[&str] = &[MODULE_ADMIN_ACOMPANHAMENTO_PRODUCAO, MODULE_PRODUCAO, MODULE_PLANEJAMENTO_PRODUCAO];
    const ALMOX: &[&str] = &[
        MODULE_ESTOQUE_ITENS, MODULE_ESTOQUE_ALMOX, MODULE_ESTOQUE_SUPERMERCADO, MODULE_ESTOQUE_PECAS,
        MODULE_ESTOQUE_EQUIPAMENTOS, MODULE_ESTOQUE_MANUTENCOES,
    ];
    const ESTOQUE: &[&str] = &[
        MODULE_ESTOQUE_PRODUTOS, MODULE_ESTOQUE_MP, MODULE_ESTOQUE_EMB, MODULE_ESTOQUE_COLOR,
        MODULE_ESTOQUE_APOIO, MODULE_ESTOQUE_ORDENS_MANUAIS, MODULE_ESTOQUE_ITENS, MODULE_ESTOQUE_ALMOX,
    ];
    const QUALIDADE: &[&str] = &[
        MODULE_CONTROLE_QUALIDADE, MODULE_QUALIDADE_POPS, MODULE_QUALIDADE_TREINAMENTOS, MODULE_QUALIDADE_TEMPERATURA,
        MODULE_QUALIDADE_LIMPEZA, MODULE_QUALIDADE_RECEBIMENTO_MP, MODULE_QUALIDADE_DOCUMENTACAO,
        MODULE_QUALIDADE_DEVOLUCOES, MODULE_QUALIDADE_AVARIAS,
    ];
    // Quem só tem "Categorias" lê as categorias e os itens, não o resto de Compras.
    const COMPRAS_E_CATEGORIAS: &[&str] = &[
        MODULE_COMPRAS_MP, MODULE_COMPRAS_EMB, MODULE_COMPRAS_COLOR, MODULE_COMPRAS_APOIO,
        MODULE_COMPRAS_COT, MODULE_COMPRAS_PEDIDOS, MODULE_COMPRAS_NOTAS, MODULE_COMPRAS_SIMULATION,
        MODULE_COMPRAS_CATEGORIAS,
    ];
    // Cadastro de produtos: consultado por produção, vendas, compras e estoque.
    const CADASTRO_PRODUTOS: &[&str] = &[
        MODULE_PRODUCAO, MODULE_PLANEJAMENTO_PRODUCAO, MODULE_VENDAS, MODULE_COMPRAS_MP, MODULE_COMPRAS_EMB,
        MODULE_COMPRAS_COLOR, MODULE_COMPRAS_APOIO, MODULE_ESTOQUE_PRODUTOS, MODULE_ADMIN_LINHA_PRODUTOS,
    ];
    // Do mais específico para o mais geral: o primeiro prefixo que casar decide.
    const MAPA: &[(&str, &[&str])] = &[
        ("/api/auth/setores", &[MODULE_OPERADORES]),
        ("/api/auth/colaboradores", &[MODULE_OPERADORES]),
        ("/api/auth/modules/registry", &[MODULE_OPERADORES, MODULE_CONFIGURACOES]),
        ("/api/vendas", &[MODULE_VENDAS, MODULE_VENDAS_ONLINE]),
        ("/api/expedicao/alocacao", &[MODULE_EXPEDICAO_ALOCACAO, MODULE_EXPEDICAO_ECOMMERCE]),
        ("/api/expedicao", &[MODULE_EXPEDICAO_ECOMMERCE, MODULE_EXPEDICAO_SEPARACAO, MODULE_EXPEDICAO_ALOCACAO]),
        ("/api/financeiro", &[MODULE_FINANCEIRO]),
        ("/api/hub/compras/categorias", &[MODULE_COMPRAS_CATEGORIAS]),
        ("/api/hub/compras/categories", COMPRAS_E_CATEGORIAS),
        ("/api/hub/compras/items", COMPRAS_E_CATEGORIAS),
        ("/api/hub/compras", COMPRAS),
        ("/api/compras", COMPRAS),
        ("/api/hub/microbio", &[MODULE_MICROBIOLOGIA]),
        ("/api/hub/fisco", &[MODULE_FISCO_QUIMICA]),
        ("/api/hub/feedbacks", &[MODULE_CONFIGURACOES]),
        ("/api/qualidade/recebimento-mp", &[MODULE_QUALIDADE_RECEBIMENTO_MP]),
        ("/api/qualidade/avarias", &[MODULE_QUALIDADE_AVARIAS]),
        ("/api/qualidade/devolucoes", &[MODULE_QUALIDADE_DEVOLUCOES]),
        ("/api/qualidade/documentacao", &[MODULE_QUALIDADE_DOCUMENTACAO]),
        ("/api/qualidade/pops", &[MODULE_QUALIDADE_POPS]),
        ("/api/qualidade", QUALIDADE),
        ("/api/almox/equipments", &[MODULE_ESTOQUE_EQUIPAMENTOS]),
        ("/api/almox/maintenances", &[MODULE_ESTOQUE_MANUTENCOES]),
        ("/api/almox", ALMOX),
        ("/api/estoque/ordens-manuais", &[MODULE_ESTOQUE_ORDENS_MANUAIS]),
        ("/api/estoque", ESTOQUE),
        ("/api/producao/proc", &[MODULE_PRODUCAO_PROC]),
        ("/api/producao/lotes", &[MODULE_PRODUCAO_LOTES, MODULE_PRODUCAO]),
        ("/api/producao/planejamento-semanal", PLANEJAMENTO),
        ("/api/producao/fila-demandas", PLANEJAMENTO),
        ("/api/producao/produtos-sem-peso", ACOMPANHAMENTO),
        ("/api/producao/reatores", PLANEJAMENTO),
        ("/api/producao/cobertura", PLANEJAMENTO),
        ("/api/producao/planejamento", PLANEJAMENTO),
        ("/api/producao/regras", PLANEJAMENTO),
        ("/api/producao/produtos", PLANEJAMENTO),
        ("/api/producao", PRODUCAO),
        ("/api/products", CADASTRO_PRODUTOS),
        ("/api/produtos", CADASTRO_PRODUTOS),
        ("/api/overrides", PRODUCAO),
        ("/api/configs", PRODUCAO),
        ("/api/historico", PRODUCAO),
        ("/api/lotes", PRODUCAO),
        ("/api/lancamento", PRODUCAO),
        ("/api/kits", &[MODULE_MONTAGEM_KITS]),
        ("/api/turnovers", &[MODULE_MONTAGEM_KITS]),
        ("/api/administrativo/funcionarios", &[MODULE_ADMIN_FUNCIONARIOS]),
        ("/api/administrativo", ACOMPANHAMENTO),
        ("/api/admin/produtos-ativos", &[MODULE_ADMIN_PRODUTOS_ATIVOS_RELATORIOS, MODULE_ADMIN_LINHA_PRODUTOS]),
        ("/api/ferramentas/etiquetas", &[MODULE_FERRAMENTAS_ETIQUETAS, MODULE_FERRAMENTAS_EDITOR]),
        ("/api/ferramentas/impressoras", &[MODULE_FERRAMENTAS_IMPRESSORAS]),
        ("/api/ferramentas/balanca", &[MODULE_FERRAMENTAS_BALANCA]),
        ("/api/agentes/criar", &[MODULE_OPERADORES]),
        ("/api/agentes/criados", &[MODULE_OPERADORES]),
        ("/api/settings", &[MODULE_CONFIGURACOES]),
        ("/api/import", &[MODULE_CONFIGURACOES]),
    ];
    MAPA.iter()
        .find(|(prefixo, _)| path == *prefixo || path.starts_with(&format!("{prefixo}/")))
        .map(|(_, modulos)| *modulos)
}

/// Leitura (GET/HEAD). Supervisor lê tudo. Agente só lê rotas dos módulos que tem. Operador comum lê tudo,
/// a não ser que a restrição de leitura esteja ligada (setting `restringir_leitura_operadores`): aí rota
/// mapeada exige algum dos módulos da rota; rota sem mapeamento segue liberada.
pub fn has_read_access(ctx: &AuthContext, path: &str, method: &str) -> bool {
    has_read_access_com(ctx, path, method, restricao_leitura_ligada())
}

pub fn has_read_access_com(ctx: &AuthContext, path: &str, method: &str, restringir: bool) -> bool {
    if ctx.role.is_supervisor() || !matches!(method, "GET" | "HEAD") {
        return true;
    }
    if path == "/api/health" || path.starts_with("/api/agentes/") {
        return true;
    }
    if ctx.is_agente() {
        return modulos_da_rota(path).is_some_and(|ms| ms.iter().any(|m| ctx.has_module(m)));
    }
    // Configurações gerais, setores e colaboradores são lidos por telas de qualquer módulo.
    if !restringir
        || path == "/api/settings"
        || path.starts_with("/api/settings/")
        || path == "/api/auth/setores"
        || path == "/api/auth/colaboradores"
    {
        return true;
    }
    modulos_da_rota(path).is_none_or(|ms| ms.iter().any(|m| ctx.has_module(m)))
}

/// Settings que só a Linha de Produtos grava (escrever exige "editar" nesse módulo).
const SETTINGS_LINHA_PRODUTOS: [&str; 1] = ["lancamento_meta_meses_global"];
/// Settings compartilhadas com a tela de Produção (decisões 15/16): Linha de Produtos ou Produção.
const SETTINGS_LINHA_OU_PRODUCAO: [&str; 3] = ["ignored_product_statuses", "dias_comerciais", "limit_per_page"];

/// `path` é a rota `base` ou algo abaixo dela (`base/...`), sem confundir `/api/configsX`.
fn rota_de(path: &str, base: &str) -> bool {
    path == base || path.strip_prefix(base).is_some_and(|r| r.starts_with('/') || r.starts_with('?'))
}

pub fn has_write_access(ctx: &AuthContext, path: &str, method: &str) -> bool {
    if ctx.role.is_supervisor() {
        return true;
    }
    if !matches!(method, "POST" | "PUT" | "DELETE" | "PATCH") {
        return true;
    }
    if path.starts_with("/api/hub/compras") {
        use super::modules_registry::MODULE_COMPRAS_CATEGORIAS;
        if rota_de(path, "/api/hub/compras/categorias") {
            return ctx.can_edit_module(MODULE_COMPRAS_CATEGORIAS);
        }
        return ctx.modules.iter().any(|m| m != MODULE_COMPRAS_CATEGORIAS && m.starts_with("compras") && ctx.can_edit_module(m));
    }
    if path.starts_with("/api/almox") && !path.starts_with("/api/almox/demands") {
        use super::modules_registry::*;
        return ctx.modules.iter().any(|m| {
            matches!(
                m.as_str(),
                MODULE_ESTOQUE_ITENS
                    | MODULE_ESTOQUE_ALMOX
                    | MODULE_ESTOQUE_SUPERMERCADO
                    | MODULE_ESTOQUE_PECAS
                    | MODULE_ESTOQUE_EQUIPAMENTOS
                    | MODULE_ESTOQUE_MANUTENCOES
            ) && ctx.can_edit_module(m)
        });
    }
    // Linha de Produtos: definição das linhas e settings de regra só com "editar" no módulo;
    // os ajustes por produto (/api/overrides) também ficam com a Produção.
    if rota_de(path, "/api/configs") || SETTINGS_LINHA_PRODUTOS.iter().any(|k| rota_de(path, &format!("/api/settings/{k}"))) {
        return ctx.can_edit_module(super::modules_registry::MODULE_ADMIN_LINHA_PRODUTOS);
    }
    if rota_de(path, "/api/overrides") || SETTINGS_LINHA_OU_PRODUCAO.iter().any(|k| rota_de(path, &format!("/api/settings/{k}"))) {
        return ctx.can_edit_module(super::modules_registry::MODULE_ADMIN_LINHA_PRODUTOS)
            || ctx.can_edit_module(super::modules_registry::MODULE_PRODUCAO);
    }
    if let Some(required) = requires_module(path, method) {
        return ctx.can_edit_module(required);
    }
    if path.starts_with("/api/products") || path.starts_with("/api/lotes") {
        return ctx.can_edit_module(super::modules_registry::MODULE_PRODUCAO);
    }
    if path.starts_with("/api/kits") {
        return ctx.can_edit_module(super::modules_registry::MODULE_MONTAGEM_KITS);
    }
    if path.starts_with("/api/qualidade") {
        return ctx.can_edit_module(super::modules_registry::MODULE_CONTROLE_QUALIDADE)
            || ctx.can_edit_module(super::modules_registry::MODULE_QUALIDADE_POPS)
            || ctx.can_edit_module(super::modules_registry::MODULE_QUALIDADE_DEVOLUCOES)
            || ctx.can_edit_module(super::modules_registry::MODULE_QUALIDADE_DOCUMENTACAO)
            || ctx.can_edit_module(super::modules_registry::MODULE_QUALIDADE_RECEBIMENTO_MP);
    }
    if path.starts_with("/api/vendas") {
        return ctx.can_edit_module(super::modules_registry::MODULE_VENDAS);
    }
    // Caminho sem regra acima: operador segue liberado (como sempre foi); agente precisa de "editar"
    // num módulo da rota (`modulos_da_rota`), e rota sem módulo mapeado é negada.
    if ctx.is_agente() {
        return modulos_da_rota(path).is_some_and(|ms| ms.iter().any(|m| ctx.can_edit_module(m)));
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::geral::auth::models::Origem;
    use std::collections::HashMap;

    fn ctx(role: NivelAcesso, origem: Origem, modulos: &[&str]) -> AuthContext {
        AuthContext {
            operator_id: "o1".into(),
            display_name: "Teste".into(),
            role,
            modules: modulos.iter().map(|m| m.to_string()).collect(),
            permissions: modulos.iter().map(|m| (m.to_string(), "view".to_string())).collect(),
            origem,
        }
    }

    #[test]
    fn linha_de_produtos_so_edita_quem_tem_o_modulo() {
        let edita = |role, mods: &[&str]| {
            let mut c = ctx(role, Origem::Tela, mods);
            for m in mods {
                c.permissions.insert(m.to_string(), "edit".to_string());
            }
            c
        };
        let linha = edita(NivelAcesso::Operador, &["admin_linha_produtos"]);
        let prod = edita(NivelAcesso::Operador, &["producao"]);
        let outro = edita(NivelAcesso::Operador, &["vendas"]);
        let sup = ctx(NivelAcesso::Supervisor, Origem::Tela, &[]);
        for (c, esperado) in [(&linha, true), (&prod, false), (&outro, false), (&sup, true)] {
            assert_eq!(has_write_access(c, "/api/configs", "PUT"), esperado);
            assert_eq!(has_write_access(c, "/api/configs/recalcular-linhas", "POST"), esperado);
            assert_eq!(has_write_access(c, "/api/configs/1", "DELETE"), esperado);
            assert_eq!(has_write_access(c, "/api/settings/lancamento_meta_meses_global", "PUT"), esperado);
        }
        // settings compartilhadas com a Produção: linha de produtos ou produção
        for (c, esperado) in [(&linha, true), (&prod, true), (&outro, false), (&sup, true)] {
            assert_eq!(has_write_access(c, "/api/settings/dias_comerciais", "PUT"), esperado);
            assert_eq!(has_write_access(c, "/api/settings/ignored_product_statuses", "POST"), esperado);
            assert_eq!(has_write_access(c, "/api/settings/limit_per_page", "PUT"), esperado);
        }
        // overrides: linha de produtos ou produção
        assert!(has_write_access(&linha, "/api/overrides/bulk", "POST"));
        assert!(has_write_access(&prod, "/api/overrides", "POST"));
        assert!(!has_write_access(&outro, "/api/overrides", "POST"));
        // outras settings seguem como estavam (operador liberado)
        assert!(has_write_access(&outro, "/api/settings/qualquer_outra", "PUT"));
        // leitura nunca é bloqueada aqui
        assert!(has_write_access(&outro, "/api/configs", "GET"));
    }

    #[test]
    fn operador_le_tudo_com_restricao_desligada() {
        let op = ctx(NivelAcesso::Operador, Origem::Tela, &["vendas"]);
        assert!(has_read_access_com(&op, "/api/producao/auditoria", "GET", false));
        assert!(has_read_access_com(&op, "/api/notifications", "GET", false));
    }

    #[test]
    fn operador_com_restricao_ligada_le_so_seus_modulos() {
        let op = ctx(NivelAcesso::Operador, Origem::Tela, &["vendas"]);
        assert!(has_read_access_com(&op, "/api/vendas/pedidos", "GET", true));
        assert!(!has_read_access_com(&op, "/api/producao/auditoria", "GET", true));
        assert!(has_read_access_com(&op, "/api/notifications", "GET", true), "rota sem mapeamento segue liberada");
        assert!(has_read_access_com(&op, "/api/settings/qualquer", "GET", true), "settings gerais seguem liberadas");
        assert!(has_read_access_com(&op, "/api/health", "GET", true));
        assert!(has_read_access_com(&op, "/api/producao/lotes", "POST", true), "restrição é só de leitura");
    }

    #[test]
    fn segredos_em_settings_so_para_supervisor_em_qualquer_metodo() {
        for chave in ["sql_password", "sql_host", "sql_fallback_host", "sql_user", "sql_port", "sql_database", "tiny_api_token"] {
            for m in ["GET", "POST", "PUT", "DELETE"] {
                assert!(requires_supervisor(&format!("/api/settings/{chave}"), m), "{chave} {m}");
            }
        }
        // tentativas de burlar com codificação, caixa ou barra no fim
        assert!(requires_supervisor("/api/settings/sql%5Fpassword", "GET"));
        assert!(requires_supervisor("/api/settings/SQL_PASSWORD", "GET"));
        assert!(requires_supervisor("/api/settings/sql_password/", "GET"));
        assert!(requires_supervisor("/api/settings/sql_password?x=1", "GET"));
        // o resto das settings segue como estava
        assert!(!requires_supervisor("/api/settings/dias_comerciais", "GET"));
        assert!(!requires_supervisor("/api/settings/limit_per_page", "POST"));
        assert!(!requires_supervisor("/api/settings/report-logo", "GET"));
        assert!(!requires_supervisor("/api/settings/sql_passwordx", "GET"));
    }

    #[test]
    fn criar_e_ajustar_categoria_nao_exigem_supervisor_apagar_exige() {
        assert!(!requires_supervisor("/api/hub/compras/categories", "POST"));
        assert!(!requires_supervisor("/api/hub/compras/categories/cat_x", "PATCH"));
        assert!(!requires_supervisor("/api/hub/compras/categories", "GET"));
        assert!(requires_supervisor("/api/hub/compras/categories/cat_x", "DELETE"));
        assert!(requires_supervisor("/api/hub/compras/categories/propostas/prop_x/aprovar", "POST"));
        assert!(!requires_supervisor("/api/hub/compras/categories/propostas", "GET"));
        assert!(!requires_supervisor("/api/hub/compras/categories/cat_x/arquivar", "POST"));
        assert!(requires_supervisor("/api/hub/compras/config", "POST"));
    }

    #[test]
    fn supervisor_le_tudo_e_agente_segue_como_antes() {
        let sup = ctx(NivelAcesso::Supervisor, Origem::Tela, &[]);
        assert!(has_read_access_com(&sup, "/api/producao/auditoria", "GET", true));
        let ag = ctx(NivelAcesso::Agente, Origem::Agente, &["vendas"]);
        assert!(has_read_access_com(&ag, "/api/vendas/pedidos", "GET", false));
        assert!(!has_read_access_com(&ag, "/api/producao/auditoria", "GET", false));
        assert!(!has_read_access_com(&ag, "/api/notifications", "GET", false));
    }

    #[test]
    fn nivel_acesso_normaliza_legados() {
        assert_eq!(NivelAcesso::parse("admin"), NivelAcesso::Supervisor);
        assert_eq!(NivelAcesso::parse("supervisor"), NivelAcesso::Supervisor);
        assert_eq!(NivelAcesso::parse("agente"), NivelAcesso::Agente);
        assert_eq!(NivelAcesso::parse("producao"), NivelAcesso::Operador);
        assert_eq!(NivelAcesso::parse("compras"), NivelAcesso::Operador);
    }

    /// Roda contra um Postgres de teste: `NEXUS_TEST_DATABASE_URL=... cargo test -- --ignored`.
    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn salvar_modulos_preserva_nivel_existente_e_novo_entra_como_view() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        init_auth_tables(&pool).await.unwrap();
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO hub_operators (id, display_name, role, active) VALUES ($1, $2, 'operador', 1)",
        )
        .bind(&id)
        .bind(format!("teste-permissoes-{id}"))
        .execute(&pool)
        .await
        .unwrap();
        let niveis = |pool: PgPool, id: String| async move {
            sqlx::query_as::<_, (String, String)>("SELECT module_key, access_level FROM hub_operator_modules WHERE operator_id = $1")
                .bind(id)
                .fetch_all(&pool)
                .await
                .unwrap()
                .into_iter()
                .collect::<HashMap<_, _>>()
        };

        let resultado = async {
            let inicial = HashMap::from([("producao".to_string(), "edit".to_string())]);
            set_operator_modules_with_permissions(&pool, &id, &["producao".to_string()], Some(&inicial)).await.unwrap();
            let mods = ["producao".to_string(), "vendas".to_string()];

            set_operator_modules_with_permissions(&pool, &id, &mods, None).await.unwrap();
            let n = niveis(pool.clone(), id.clone()).await;
            assert_eq!(n["producao"], "edit", "nível existente não muda");
            assert_eq!(n["vendas"], "view", "módulo novo entra como view");

            let explicito = HashMap::from([("vendas".to_string(), "edit".to_string())]);
            set_operator_modules_with_permissions(&pool, &id, &mods, Some(&explicito)).await.unwrap();
            let n = niveis(pool.clone(), id.clone()).await;
            assert_eq!(n["vendas"], "edit", "permissions explícito vale");
            assert_eq!(n["producao"], "edit");
        }
        .await;

        sqlx::query("DELETE FROM hub_operator_modules WHERE operator_id = $1").bind(&id).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM hub_operators WHERE id = $1").bind(&id).execute(&pool).await.unwrap();
        resultado
    }

    #[test]
    fn registry_move_estoque_produtos_para_expedicao() {
        let groups = super::super::modules_registry::module_registry();
        let exp = groups.iter().find(|g| g.key == "expedicao").expect("grupo expedicao");
        let est = groups.iter().find(|g| g.key == "estoque").expect("grupo estoque");
        assert!(exp.children.iter().any(|c| c.key == "estoque_produtos"));
        assert!(!est.children.iter().any(|c| c.key == "estoque_produtos"));
        let comp = groups.iter().find(|g| g.key == "compras").expect("grupo compras");
        let cat = comp.children.iter().find(|c| c.key == "compras_categorias").expect("compras_categorias");
        assert!(cat.so_permissao);
    }

    #[test]
    fn is_public_path_bloqueia_rotas_autenticadas() {
        assert!(is_public_path("/api/health"));
        assert!(is_public_path("/api/auth/login"));
        assert!(is_public_path("/api/hub/public-config"));
        assert!(!is_public_path("/api/producao/ultimo-lote"));
        assert!(!is_public_path("/api/producao/ultimo-lote/PROD-01"));
        assert!(!is_public_path("/api/hub/client-config"));
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn e1_pode_logar_setores_atuacao_e_setor_dois_passos() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        init_auth_tables(&pool).await.unwrap();

        let sup = ctx(NivelAcesso::Supervisor, Origem::Tela, &[]);
        let nome = format!("Operador Sem Login {}", &Uuid::new_v4().to_string()[..8]);
        let criado = create_operator(
            &pool,
            &nome,
            "operador",
            false,
            Some("prd"),
            Some(&["kits".to_string()]),
            &[],
            None,
            None,
        )
        .await
        .unwrap();
        assert!(!criado.pode_logar);
        assert!(!criado.has_password);
        assert_eq!(criado.setor_principal_id.as_deref(), Some("prd"));
        assert_eq!(criado.setores_atuacao, vec!["prd".to_string(), "kits".to_string()]);
        assert!(!criado.modules.is_empty(), "herda modulos_padrao do setor prd");

        let ativos = list_active_operators(&pool).await.unwrap();
        assert!(!ativos.iter().any(|o| o.display_name == nome));
        assert!(create_session(&pool, &nome, "1234", None, None, None).await.is_err());

        // 2 passos em setor: prévia não grava; confirmar grava + audita.
        let antes = list_setores(&pool, true).await.unwrap().into_iter().find(|s| s.id == "exp").unwrap();
        assert!(antes.modulos_padrao.contains(&"estoque_produtos".to_string()));
        let prev = atualizar_setor_2_passos(
            &pool,
            &sup,
            "exp",
            SalvarSetorRequest {
                name: Some("Expedição Teste".into()),
                active: None,
                modulos_padrao: None,
                confirmar: Some(false),
            },
            None,
        )
        .await
        .unwrap();
        assert_eq!(prev["previa"], true);
        let depois_prev = list_setores(&pool, true).await.unwrap().into_iter().find(|s| s.id == "exp").unwrap();
        assert_eq!(depois_prev.name, antes.name);

        let conf = atualizar_setor_2_passos(
            &pool,
            &sup,
            "exp",
            SalvarSetorRequest {
                name: Some(antes.name.clone()),
                active: Some(antes.active),
                modulos_padrao: Some(antes.modulos_padrao.clone()),
                confirmar: Some(true),
            },
            Some(true),
        )
        .await
        .unwrap();
        assert_eq!(conf["previa"], false);

        sqlx::query("DELETE FROM hub_operator_modules WHERE operator_id = $1").bind(&criado.id).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM hub_operators WHERE id = $1").bind(&criado.id).execute(&pool).await.unwrap();
    }
}
