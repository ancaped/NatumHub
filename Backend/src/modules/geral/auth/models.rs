use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Nível de segurança da sessão: apenas supervisor, operador ou agente.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NivelAcesso {
    Supervisor,
    Operador,
    Agente,
}

impl NivelAcesso {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Supervisor => "supervisor",
            Self::Operador => "operador",
            Self::Agente => "agente",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "supervisor" | "admin" => Self::Supervisor,
            "agente" => Self::Agente,
            _ => Self::Operador,
        }
    }

    pub fn from_role_e_origem(role: &str, origem: Origem) -> Self {
        if origem == Origem::Agente {
            Self::Agente
        } else {
            Self::parse(role)
        }
    }

    /// Conta master — supervisor ou admin legado.
    pub fn is_supervisor(self) -> bool {
        matches!(self, Self::Supervisor)
    }

    pub fn is_admin(self) -> bool {
        self.is_supervisor()
    }

    pub fn is_agente(self) -> bool {
        matches!(self, Self::Agente)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Operator {
    pub id: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorPublic {
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModulePermission {
    pub module_key: String,
    pub access_level: String, // "view" | "edit"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperatorDetail {
    pub id: String,
    pub display_name: String,
    pub role: String,
    pub active: bool,
    pub pode_logar: bool,
    pub setor_principal_id: Option<String>,
    #[serde(default)]
    pub setores_atuacao: Vec<String>,
    pub modules: Vec<String>,
    #[serde(default)]
    pub permissions: HashMap<String, String>,
    pub has_password: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOperatorRequest {
    pub display_name: String,
    pub role: String,
    pub active: Option<bool>,
    #[serde(default)]
    pub pode_logar: Option<bool>,
    #[serde(default)]
    pub setor_principal_id: Option<String>,
    #[serde(default)]
    pub setores_atuacao: Option<Vec<String>>,
    pub modules: Vec<String>,
    #[serde(default)]
    pub permissions: Option<HashMap<String, String>>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub supervisor_password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetorOperacional {
    pub id: String,
    pub name: String,
    pub sort_order: i32,
    pub active: bool,
    #[serde(default)]
    pub modulos_padrao: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalvarSetorRequest {
    pub name: Option<String>,
    pub active: Option<bool>,
    pub modulos_padrao: Option<Vec<String>>,
    #[serde(default)]
    pub confirmar: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    pub display_name: String,
    pub password: String,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub device_label: Option<String>,
    #[serde(default)]
    pub client_ip: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupSupervisorRequest {
    pub display_name: String,
    pub password: String,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default)]
    pub device_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatusResponse {
    pub needs_supervisor_setup: bool,
    pub has_supervisor: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubDevice {
    pub device_id: String,
    pub label: String,
    pub last_ip: Option<String>,
    pub last_seen: Option<String>,
    pub registered_by: Option<String>,
    pub registered_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDeviceRequest {
    pub label: Option<String>,
    #[serde(default)]
    pub supervisor_password: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUser {
    pub id: String,
    pub display_name: String,
    pub role: String,
    pub photo_url: String,
    pub pode_logar: bool,
    pub setor_principal_id: Option<String>,
    #[serde(default)]
    pub setores_atuacao: Vec<String>,
    pub modules: Vec<String>,
    #[serde(default)]
    pub permissions: HashMap<String, String>,
    pub is_supervisor: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginResponse {
    pub token: String,
    pub user: AuthUser,
    pub expires_at: String,
}

/// De onde veio a sessão: operador logado na tela ou agente de IA com token próprio.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origem {
    Tela,
    Agente,
}

impl Origem {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Tela => "tela",
            Self::Agente => "agente",
        }
    }
}

#[derive(Debug, Clone)]
pub struct AuthContext {
    pub operator_id: String,
    pub display_name: String,
    pub role: NivelAcesso,
    pub modules: Vec<String>,
    pub permissions: HashMap<String, String>,
    pub origem: Origem,
}

impl AuthContext {
    pub fn is_agente(&self) -> bool {
        self.origem == Origem::Agente || self.role.is_agente()
    }

    pub fn avatar_url(&self) -> String {
        let encoded: String = self
            .display_name
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '+' })
            .collect();
        format!(
            "https://ui-avatars.com/api/?name={}&background=18181b&color=fff",
            encoded
        )
    }

    pub fn has_module(&self, key: &str) -> bool {
        self.role.is_supervisor() || self.modules.iter().any(|m| m == key)
    }

    pub fn can_view_module(&self, key: &str) -> bool {
        self.has_module(key)
    }

    pub fn can_edit_module(&self, key: &str) -> bool {
        if self.role.is_supervisor() {
            return true;
        }
        if !self.modules.iter().any(|m| m == key) {
            return false;
        }
        // If not explicitly "view", defaults to "edit"
        self.permissions.get(key).map(|lvl| lvl != "view").unwrap_or(true)
    }
}
