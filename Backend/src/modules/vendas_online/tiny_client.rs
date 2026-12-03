//! Cliente HTTP SOMENTE LEITURA para a API v2 do Tiny ERP (`api.tiny.com.br/api2`).
//!
//! Regras de segurança e operação:
//! - Token lido estritamente de `TINY_API_TOKEN` (nunca hardcoded, nunca logado, nunca exposto ao front).
//! - Somente métodos de leitura (`pedidos.pesquisa`, `pedido.obter`, `produto.obter`,
//!   `produto.obter.estoque`, `notas.fiscais.pesquisa`, `nota.fiscal.obter`).
//! - Rate limiter serializado <= 57 req/min (espaçamento mínimo de 1050 ms entre chamadas)
//!   com backoff automático para HTTP 429 / bloqueios temporários de API do Tiny.

use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{NaiveDate, NaiveDateTime};
use reqwest::Client;
use serde_json::Value;
use tokio::sync::Mutex;

use super::models::{
    TinyNotaFiscal, TinyPedidoDetalhe, TinyPedidoItem, TinyPedidoResumo, TinyProdutoInfo,
};

const TINY_BASE_URL: &str = "https://api.tiny.com.br/api2";
const MIN_INTERVAL_MS: u64 = 1050; // ~57 req/min (< limite de 60 req/min do Tiny)
const MAX_RETRIES: usize = 3;

const NO_RECORDS_PHRASES: &[&str] = &[
    "nao retornou registros",
    "não retornou registros",
    "nenhum registro encontrado",
    "nenhum registro foi encontrado",
    "sem registros",
    "no records found",
    "a consulta nao retornou",
    "a consulta não retornou",
];

fn text_indicates_no_records(text: &str) -> bool {
    let lower = text.to_lowercase();
    NO_RECORDS_PHRASES.iter().any(|p| lower.contains(p))
}

fn error_is_rate_limit(msg: &str) -> bool {
    let lower = msg.to_lowercase();
    lower.contains("bloqueada")
        || lower.contains("excedido")
        || lower.contains("limite")
        || lower.contains("too many")
        || lower.contains("rate")
}

/// Lê o token da API do Tiny:
/// 1. Variável de ambiente `TINY_API_TOKEN`
/// 2. Arquivo `Saves/tiny_ecommerce.env` (`TINY_API_TOKEN=...` ou valor direto)
/// 3. Setting `tiny_ecommerce_api_token` (ofuscada, somente supervisor)
pub async fn resolver_token_tiny(db: &crate::core::db::Db) -> Option<(String, &'static str)> {
    if let Some(t) = tiny_token_from_env() {
        return Some((t, "env"));
    }

    let env_file = crate::core::app_config::saves_dir().join("tiny_ecommerce.env");
    if let Ok(content) = std::fs::read_to_string(&env_file) {
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let val = trimmed
                .strip_prefix("TINY_API_TOKEN=")
                .unwrap_or(trimmed)
                .trim()
                .trim_matches('"')
                .trim_matches('\'');
            if !val.is_empty() {
                return Some((val.to_string(), "arquivo"));
            }
        }
    }

    if let Ok(Some(stored)) = db.get_setting("tiny_ecommerce_api_token").await {
        let plain = crate::modules::financeiro::models::deobfuscate_token(&stored);
        let t = plain.trim().to_string();
        if !t.is_empty() {
            return Some((t, "settings"));
        }
    }

    None
}

/// Lê o token da API do Tiny exclusivamente da variável de ambiente do servidor.
pub fn tiny_token_from_env() -> Option<String> {
    std::env::var("TINY_API_TOKEN")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub async fn tiny_token_source(db: &crate::core::db::Db) -> Option<&'static str> {
    resolver_token_tiny(db).await.map(|(_, src)| src)
}

pub fn tiny_token_configured() -> bool {
    tiny_token_from_env().is_some()
}

pub fn parse_tiny_f64(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                return 0.0;
            }
            if t.contains(',') && t.contains('.') {
                t.replace('.', "").replace(',', ".").parse::<f64>().unwrap_or(0.0)
            } else if t.contains(',') {
                t.replace(',', ".").parse::<f64>().unwrap_or(0.0)
            } else {
                t.parse::<f64>().unwrap_or(0.0)
            }
        }
        _ => 0.0,
    }
}

pub fn parse_tiny_i64(v: Option<&Value>) -> Option<i64> {
    match v {
        Some(Value::Number(n)) => n.as_i64(),
        Some(Value::String(s)) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

pub fn parse_tiny_str(v: Option<&Value>) -> Option<String> {
    match v {
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(Value::Number(n)) => Some(n.to_string()),
        _ => None,
    }
}

/// Converte `dd/mm/yyyy` ou `yyyy-mm-dd` para `yyyy-mm-dd`.
pub fn parse_tiny_date_iso(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    let date_part = s.split_whitespace().next().unwrap_or(s);
    if let Ok(d) = NaiveDate::parse_from_str(date_part, "%d/%m/%Y") {
        return Some(d.format("%Y-%m-%d").to_string());
    }
    if let Ok(d) = NaiveDate::parse_from_str(date_part, "%Y-%m-%d") {
        return Some(d.format("%Y-%m-%d").to_string());
    }
    None
}

/// Converte `dd/mm/yyyy HH:MM:SS` ou ISO para timestamp RFC3339 (`-03:00` / UTC naive).
pub fn parse_tiny_datetime_iso(raw: Option<&str>) -> Option<String> {
    let s = raw?.trim();
    if s.is_empty() {
        return None;
    }
    for fmt in ["%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(s, fmt) {
            return Some(format!("{}-03:00", dt.format("%Y-%m-%dT%H:%M:%S")));
        }
    }
    parse_tiny_date_iso(Some(s)).map(|d| format!("{d}T00:00:00-03:00"))
}

fn normalizar_canal(raw: Option<&str>, numero_ecommerce: Option<&str>) -> String {
    if let Some(c) = raw.map(str::trim).filter(|s| !s.is_empty()) {
        let lower = c.to_lowercase();
        if lower.contains("shopee") {
            return "Shopee".to_string();
        }
        if lower.contains("shopify") {
            return "Shopify".to_string();
        }
        if lower.contains("yampi") {
            return "Yampi".to_string();
        }
        if lower.contains("mercado") || lower.contains("meli") {
            return "Mercado Livre".to_string();
        }
        if lower.contains("amazon") {
            return "Amazon".to_string();
        }
        if lower.contains("magalu") || lower.contains("magazine") {
            return "Magalu".to_string();
        }
        return c.to_string();
    }
    if numero_ecommerce.map(|s| !s.trim().is_empty()).unwrap_or(false) {
        "E-commerce (sem canal)".to_string()
    } else {
        "Tiny Direto".to_string()
    }
}

fn extract_error_message(val: &Value) -> Option<(Option<i64>, String)> {
    let ret = val.get("retorno")?;
    let codigo_erro = parse_tiny_i64(ret.get("codigo_erro"));

    if let Some(Value::Array(erros)) = ret.get("erros") {
        if let Some(first) = erros.first() {
            let msg = first
                .get("erro")
                .or_else(|| first.get("mensagem"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .unwrap_or_else(|| first.to_string());
            return Some((codigo_erro, msg));
        }
    }
    if let Some(msg) = ret
        .get("erro")
        .or_else(|| ret.get("mensagem"))
        .and_then(|v| v.as_str())
    {
        return Some((codigo_erro, msg.to_string()));
    }
    None
}

pub struct TinyEcommerceClient {
    http: Client,
    token: String,
    rate_gate: Arc<Mutex<Option<Instant>>>,
}

impl TinyEcommerceClient {
    pub async fn from_db(db: &crate::core::db::Db) -> Result<Self, String> {
        let (token, _) = resolver_token_tiny(db).await.ok_or_else(|| {
            "Token da API Tiny (E-commerce) não configurado. Defina TINY_API_TOKEN no servidor ou configure pelo botão Token."
                .to_string()
        })?;
        Ok(Self::new(token))
    }

    pub fn from_env() -> Result<Self, String> {
        let token = tiny_token_from_env().ok_or_else(|| {
            "Variável de ambiente TINY_API_TOKEN não configurada no servidor.".to_string()
        })?;
        Ok(Self::new(token))
    }

    pub fn new(token: String) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self {
            http,
            token,
            rate_gate: Arc::new(Mutex::new(None)),
        }
    }

    async fn wait_rate_slot(&self) {
        let mut guard = self.rate_gate.lock().await;
        if let Some(last) = *guard {
            let elapsed = last.elapsed();
            let min_gap = Duration::from_millis(MIN_INTERVAL_MS);
            if elapsed < min_gap {
                tokio::time::sleep(min_gap - elapsed).await;
            }
        }
        *guard = Some(Instant::now());
    }

    /// Executa POST form na API v2 do Tiny respeitando 60 req/min e backoff em bloqueio/429/5xx.
    /// Nunca inclui `token` em mensagens de erro ou logs.
    async fn post_read(&self, endpoint: &str, extra_params: Vec<(&str, String)>) -> Result<Value, String> {
        let url = format!("{TINY_BASE_URL}/{endpoint}");

        for attempt in 0..=MAX_RETRIES {
            self.wait_rate_slot().await;

            let mut form: Vec<(&str, String)> = Vec::with_capacity(extra_params.len() + 2);
            form.push(("token", self.token.clone()));
            form.push(("formato", "json".to_string()));
            for (k, v) in &extra_params {
                form.push((*k, v.clone()));
            }

            let resp = match self.http.post(&url).form(&form).send().await {
                Ok(r) => r,
                Err(e) => {
                    if attempt < MAX_RETRIES {
                        let wait = Duration::from_secs(2u64.pow((attempt + 1) as u32));
                        tokio::time::sleep(wait).await;
                        continue;
                    }
                    return Err(format!("Falha de rede ao consultar Tiny ({endpoint}): {e}"));
                }
            };

            let status = resp.status();
            if status.as_u16() == 429 || status.is_server_error() {
                if attempt < MAX_RETRIES {
                    let wait = Duration::from_secs(3 * (attempt as u64 + 1));
                    tokio::time::sleep(wait).await;
                    continue;
                }
                return Err(format!("Tiny ({endpoint}) retornou HTTP {status}"));
            }

            if !status.is_success() {
                return Err(format!("Tiny ({endpoint}) retornou HTTP {status}"));
            }

            let text = resp
                .text()
                .await
                .map_err(|e| format!("Falha ao ler resposta do Tiny ({endpoint}): {e}"))?;

            if text_indicates_no_records(&text) {
                return Ok(serde_json::json!({ "retorno": { "status": "OK", "_sem_registros": true } }));
            }

            let val: Value = serde_json::from_str(&text).map_err(|e| {
                let preview = &text[..text.len().min(200)];
                format!("JSON inválido do Tiny ({endpoint}): {e} ({preview})")
            })?;

            let ret_status = val
                .get("retorno")
                .and_then(|r| r.get("status"))
                .and_then(|s| s.as_str())
                .unwrap_or("")
                .to_lowercase();

            if ret_status == "erro" {
                let (code, msg) = extract_error_message(&val)
                    .unwrap_or((None, "Erro desconhecido na API do Tiny".to_string()));
                if text_indicates_no_records(&msg) || code == Some(20) {
                    return Ok(serde_json::json!({ "retorno": { "status": "OK", "_sem_registros": true } }));
                }
                if (code == Some(6) || error_is_rate_limit(&msg)) && attempt < MAX_RETRIES {
                    let wait = Duration::from_secs(5 * (attempt as u64 + 1));
                    tokio::time::sleep(wait).await;
                    continue;
                }
                return Err(format!("Tiny ({endpoint}): {msg}"));
            }

            return Ok(val);
        }

        Err(format!("Tiny ({endpoint}): excedeu tentativas após limite de taxa"))
    }

    /// Lista pedidos por janela de data (`dd/mm/yyyy`) ou por `dataAtualizacao`.
    pub async fn pesquisar_pedidos(
        &self,
        data_inicial_br: Option<&str>,
        data_final_br: Option<&str>,
        data_atualizacao_br: Option<&str>,
    ) -> Result<Vec<TinyPedidoResumo>, String> {
        let mut todos = Vec::new();
        let mut pagina = 1i64;

        loop {
            let mut params = vec![("pagina", pagina.to_string())];
            if let Some(d) = data_inicial_br {
                params.push(("dataInicial", d.to_string()));
            }
            if let Some(d) = data_final_br {
                params.push(("dataFinal", d.to_string()));
            }
            if let Some(d) = data_atualizacao_br {
                params.push(("dataAtualizacao", d.to_string()));
            }

            let val = self.post_read("pedidos.pesquisa.php", params).await?;
            let Some(ret) = val.get("retorno") else { break };
            if ret.get("_sem_registros").and_then(|v| v.as_bool()) == Some(true) {
                break;
            }

            let lote = parse_pedidos_pesquisa_retorno(ret);
            if lote.is_empty() {
                break;
            }
            todos.extend(lote);

            let total_paginas = parse_tiny_i64(ret.get("numero_paginas")).unwrap_or(1);
            if pagina >= total_paginas {
                break;
            }
            pagina += 1;
        }

        Ok(todos)
    }

    pub async fn obter_pedido(&self, tiny_pedido_id: i64) -> Result<TinyPedidoDetalhe, String> {
        let val = self
            .post_read("pedido.obter.php", vec![("id", tiny_pedido_id.to_string())])
            .await?;
        parse_pedido_obter_retorno(&val)
    }

    pub async fn obter_produto(&self, id_produto_tiny: i64) -> Result<TinyProdutoInfo, String> {
        let val = self
            .post_read("produto.obter.php", vec![("id", id_produto_tiny.to_string())])
            .await?;
        parse_produto_obter_retorno(&val)
    }

    /// Lista produtos do Tiny (100/página) para pré-carregar GTINs em lote sem chamar produto.obter item a item.
    pub async fn pesquisar_produtos(&self) -> Result<Vec<TinyProdutoInfo>, String> {
        let mut todos = Vec::new();
        let mut pagina = 1i64;
        loop {
            let val = self
                .post_read("produtos.pesquisa.php", vec![("pagina", pagina.to_string())])
                .await?;
            let Some(ret) = val.get("retorno") else { break };
            if ret.get("_sem_registros").and_then(|v| v.as_bool()) == Some(true) {
                break;
            }
            let Some(arr) = ret.get("produtos").and_then(|v| v.as_array()) else {
                break;
            };
            if arr.is_empty() {
                break;
            }
            for entry in arr {
                let p = entry.get("produto").unwrap_or(entry);
                let Some(id_produto_tiny) = parse_tiny_i64(p.get("id")) else { continue };
                todos.push(TinyProdutoInfo {
                    id_produto_tiny,
                    sku_tiny: parse_tiny_str(p.get("codigo")),
                    gtin: parse_tiny_str(p.get("gtin")),
                    nome: parse_tiny_str(p.get("nome")),
                    classe_produto: parse_tiny_str(p.get("tipoVariacao")),
                });
            }
            let total_paginas = parse_tiny_i64(ret.get("numero_paginas")).unwrap_or(1);
            if pagina >= total_paginas {
                break;
            }
            pagina += 1;
        }
        Ok(todos)
    }

    /// Leitura complementar de estoque no Tiny (somente conferência/diagnóstico).
    pub async fn obter_estoque_produto(&self, id_produto_tiny: i64) -> Result<f64, String> {
        let val = self
            .post_read(
                "produto.obter.estoque.php",
                vec![("id", id_produto_tiny.to_string())],
            )
            .await?;
        let saldo = val
            .get("retorno")
            .and_then(|r| r.get("produto"))
            .and_then(|p| p.get("saldo"))
            .map(|v| parse_tiny_f64(Some(v)))
            .unwrap_or(0.0);
        Ok(saldo)
    }

    pub async fn pesquisar_notas_fiscais(
        &self,
        data_inicial_br: Option<&str>,
        data_final_br: Option<&str>,
        numero: Option<&str>,
    ) -> Result<Vec<TinyNotaFiscal>, String> {
        let mut todos = Vec::new();
        let mut pagina = 1i64;

        loop {
            let mut params = vec![
                ("pagina", pagina.to_string()),
                ("tipoNota", "S".to_string()),
            ];
            if let Some(d) = data_inicial_br {
                params.push(("dataInicial", d.to_string()));
            }
            if let Some(d) = data_final_br {
                params.push(("dataFinal", d.to_string()));
            }
            if let Some(n) = numero {
                params.push(("numero", n.to_string()));
            }

            let val = self.post_read("notas.fiscais.pesquisa.php", params).await?;
            let Some(ret) = val.get("retorno") else { break };
            if ret.get("_sem_registros").and_then(|v| v.as_bool()) == Some(true) {
                break;
            }

            let lote = parse_notas_pesquisa_retorno(ret);
            if lote.is_empty() {
                break;
            }
            todos.extend(lote);

            let total_paginas = parse_tiny_i64(ret.get("numero_paginas")).unwrap_or(1);
            if pagina >= total_paginas {
                break;
            }
            pagina += 1;
        }

        Ok(todos)
    }

    pub async fn obter_nota_fiscal(&self, tiny_nf_id: i64) -> Result<TinyNotaFiscal, String> {
        let val = self
            .post_read("nota.fiscal.obter.php", vec![("id", tiny_nf_id.to_string())])
            .await?;
        parse_nota_fiscal_obter_retorno(&val)
    }
}

pub fn parse_pedidos_pesquisa_retorno(ret: &Value) -> Vec<TinyPedidoResumo> {
    let Some(arr) = ret.get("pedidos").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for entry in arr {
        let p = entry.get("pedido").unwrap_or(entry);
        let Some(id) = parse_tiny_i64(p.get("id")) else { continue };
        out.push(TinyPedidoResumo {
            tiny_pedido_id: id,
            numero: parse_tiny_str(p.get("numero")),
            numero_ecommerce: parse_tiny_str(p.get("numero_ecommerce")),
            data_pedido: parse_tiny_date_iso(parse_tiny_str(p.get("data_pedido")).as_deref()),
            situacao: parse_tiny_str(p.get("situacao")).unwrap_or_else(|| "aberto".to_string()),
            cliente_nome: parse_tiny_str(p.get("nome")),
            valor_total: parse_tiny_f64(p.get("valor")),
        });
    }
    out
}

pub fn parse_pedido_obter_retorno(val: &Value) -> Result<TinyPedidoDetalhe, String> {
    let p = val
        .get("retorno")
        .and_then(|r| r.get("pedido"))
        .ok_or_else(|| "Resposta de pedido.obter sem objeto 'pedido'.".to_string())?;

    let tiny_pedido_id = parse_tiny_i64(p.get("id"))
        .ok_or_else(|| "Pedido do Tiny sem campo numérico 'id'.".to_string())?;

    let numero_ecommerce = parse_tiny_str(p.get("numero_ecommerce")).or_else(|| {
        p.get("ecommerce")
            .and_then(|e| parse_tiny_str(e.get("numeroPedidoEcommerce")))
    });

    let canal_raw = p
        .get("ecommerce")
        .and_then(|e| {
            parse_tiny_str(e.get("nomeEcommerce"))
                .or_else(|| parse_tiny_str(e.get("nome")))
                .or_else(|| parse_tiny_str(e.get("canal")))
        })
        .or_else(|| parse_tiny_str(p.get("nome_ecommerce")));

    let canal = normalizar_canal(canal_raw.as_deref(), numero_ecommerce.as_deref());

    let cliente_nome = p
        .get("cliente")
        .and_then(|c| parse_tiny_str(c.get("nome")))
        .or_else(|| parse_tiny_str(p.get("nome")));

    let valor_total = parse_tiny_f64(p.get("total_pedido").or_else(|| p.get("valor")));
    let tiny_nf_id = parse_tiny_i64(p.get("id_nota_fiscal")).filter(|&id| id > 0);
    let nf_numero = parse_tiny_str(p.get("numero_nf").or_else(|| p.get("nota_fiscal")));

    let forma_envio = p
        .get("forma_envio")
        .and_then(|fe| parse_tiny_str(fe.get("nome")).or_else(|| parse_tiny_str(Some(fe))))
        .or_else(|| parse_tiny_str(p.get("forma_frete")));
    let transportadora_tiny = parse_tiny_str(p.get("nome_transportador"))
        .or_else(|| {
            p.get("transportador")
                .and_then(|t| parse_tiny_str(t.get("nome")).or_else(|| parse_tiny_str(Some(t))))
        });
    let codigo_rastreio = parse_tiny_str(p.get("codigo_rastreamento"));
    let url_rastreamento = parse_tiny_str(p.get("url_rastreamento"));

    let mut itens = Vec::new();
    if let Some(arr) = p.get("itens").and_then(|v| v.as_array()) {
        for entry in arr {
            let it = entry.get("item").unwrap_or(entry);
            let sku_tiny = parse_tiny_str(it.get("codigo")).unwrap_or_default();
            if sku_tiny.is_empty() {
                continue;
            }
            let qtd = parse_tiny_f64(it.get("quantidade"));
            let unit = parse_tiny_f64(it.get("valor_unitario"));
            itens.push(TinyPedidoItem {
                id_produto_tiny: parse_tiny_i64(it.get("id_produto")).filter(|&id| id > 0),
                sku_tiny,
                gtin: parse_tiny_str(it.get("gtin").or_else(|| it.get("codigo_barras"))),
                descricao_tiny: parse_tiny_str(it.get("descricao")),
                quantidade: qtd,
                valor_unitario: unit,
                valor_total: (qtd * unit * 100.0).round() / 100.0,
            });
        }
    }

    Ok(TinyPedidoDetalhe {
        tiny_pedido_id,
        numero: parse_tiny_str(p.get("numero")),
        numero_ordem_compra: parse_tiny_str(p.get("numero_ordem_compra")),
        numero_ecommerce,
        canal,
        data_pedido: parse_tiny_date_iso(parse_tiny_str(p.get("data_pedido")).as_deref()),
        data_atualizacao_tiny: parse_tiny_datetime_iso(
            parse_tiny_str(p.get("data_atualizacao").or_else(|| p.get("data_pedido"))).as_deref(),
        ),
        situacao: parse_tiny_str(p.get("situacao")).unwrap_or_else(|| "aberto".to_string()),
        cliente_nome,
        valor_total,
        tiny_nf_id,
        nf_numero,
        forma_envio,
        transportadora_tiny,
        codigo_rastreio,
        url_rastreamento,
        itens,
    })
}

pub fn parse_produto_obter_retorno(val: &Value) -> Result<TinyProdutoInfo, String> {
    let p = val
        .get("retorno")
        .and_then(|r| r.get("produto"))
        .ok_or_else(|| "Resposta de produto.obter sem objeto 'produto'.".to_string())?;
    let id_produto_tiny = parse_tiny_i64(p.get("id"))
        .ok_or_else(|| "Produto do Tiny sem campo numérico 'id'.".to_string())?;
    Ok(TinyProdutoInfo {
        id_produto_tiny,
        sku_tiny: parse_tiny_str(p.get("codigo")),
        gtin: parse_tiny_str(p.get("gtin")),
        nome: parse_tiny_str(p.get("nome")),
        classe_produto: parse_tiny_str(p.get("classe_produto")),
    })
}

pub fn parse_notas_pesquisa_retorno(ret: &Value) -> Vec<TinyNotaFiscal> {
    let Some(arr) = ret.get("notas_fiscais").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for entry in arr {
        let nf = entry.get("nota_fiscal").unwrap_or(entry);
        let Some(id) = parse_tiny_i64(nf.get("id")) else { continue };
        out.push(TinyNotaFiscal {
            tiny_nf_id: id,
            numero: parse_tiny_str(nf.get("numero")),
            serie: parse_tiny_str(nf.get("serie")),
            chave_acesso: parse_tiny_str(nf.get("chave_acesso")),
            data_emissao: parse_tiny_date_iso(parse_tiny_str(nf.get("data_emissao")).as_deref()),
            valor: Some(parse_tiny_f64(nf.get("valor"))),
            situacao: parse_tiny_str(nf.get("descricao_situacao").or_else(|| nf.get("situacao"))),
            numero_ecommerce: parse_tiny_str(nf.get("numero_ecommerce")),
            id_venda: parse_tiny_i64(nf.get("id_venda")).filter(|&id| id > 0),
        });
    }
    out
}

pub fn parse_nota_fiscal_obter_retorno(val: &Value) -> Result<TinyNotaFiscal, String> {
    let nf = val
        .get("retorno")
        .and_then(|r| r.get("nota_fiscal"))
        .ok_or_else(|| "Resposta de nota.fiscal.obter sem objeto 'nota_fiscal'.".to_string())?;
    let tiny_nf_id = parse_tiny_i64(nf.get("id"))
        .ok_or_else(|| "Nota fiscal do Tiny sem campo numérico 'id'.".to_string())?;

    Ok(TinyNotaFiscal {
        tiny_nf_id,
        numero: parse_tiny_str(nf.get("numero")),
        serie: parse_tiny_str(nf.get("serie")),
        chave_acesso: parse_tiny_str(nf.get("chave_acesso")),
        data_emissao: parse_tiny_date_iso(parse_tiny_str(nf.get("data_emissao")).as_deref()),
        valor: Some(parse_tiny_f64(nf.get("valor_nota").or_else(|| nf.get("valor")))),
        situacao: parse_tiny_str(nf.get("descricao_situacao").or_else(|| nf.get("situacao"))),
        numero_ecommerce: parse_tiny_str(nf.get("numero_ecommerce")),
        id_venda: parse_tiny_i64(nf.get("id_venda")).filter(|&id| id > 0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_pedido_obter_extrai_canal_itens_e_nf() {
        let payload = json!({
            "retorno": {
                "status": "OK",
                "pedido": {
                    "id": "901234",
                    "numero": "1542",
                    "numero_ecommerce": "240915SHP001",
                    "data_pedido": "15/11/2026",
                    "data_atualizacao": "15/11/2026 14:20:00",
                    "situacao": "Faturado",
                    "total_pedido": "189.90",
                    "id_nota_fiscal": "778899",
                    "forma_envio": { "nome": "Total Express" },
                    "codigo_rastreamento": "TR123456BR",
                    "cliente": {
                        "nome": "Maria Silva",
                        "cpf_cnpj": "000.000.000-00"
                    },
                    "ecommerce": {
                        "nomeEcommerce": "Shopee Realce",
                        "numeroPedidoEcommerce": "240915SHP001"
                    },
                    "itens": [
                        {
                            "item": {
                                "id_produto": "5511",
                                "codigo": "213063",
                                "descricao": "Shampoo Hair Extrattus",
                                "quantidade": "2,00",
                                "valor_unitario": "49,95"
                            }
                        }
                    ]
                }
            }
        });

        let ped = parse_pedido_obter_retorno(&payload).unwrap();
        assert_eq!(ped.tiny_pedido_id, 901234);
        assert_eq!(ped.canal, "Shopee");
        assert_eq!(ped.data_pedido.as_deref(), Some("2026-11-15"));
        assert_eq!(ped.cliente_nome.as_deref(), Some("Maria Silva"));
        assert_eq!(ped.tiny_nf_id, Some(778899));
        assert_eq!(ped.forma_envio.as_deref(), Some("Total Express"));
        assert_eq!(ped.codigo_rastreio.as_deref(), Some("TR123456BR"));
        assert_eq!(ped.itens.len(), 1);
        assert_eq!(ped.itens[0].sku_tiny, "213063");
        assert!((ped.itens[0].quantidade - 2.0).abs() < 0.001);
        assert!((ped.itens[0].valor_total - 99.9).abs() < 0.01);
    }

    #[test]
    fn parse_nota_fiscal_obter_extrai_serie_e_numero() {
        let payload = json!({
            "retorno": {
                "status": "OK",
                "nota_fiscal": {
                    "id": 778899,
                    "numero": "004321",
                    "serie": "2",
                    "chave_acesso": "35261100000000000100550020000043211000000001",
                    "data_emissao": "16/11/2026",
                    "valor_nota": "189.90",
                    "situacao": "Autorizada"
                }
            }
        });
        let nf = parse_nota_fiscal_obter_retorno(&payload).unwrap();
        assert_eq!(nf.tiny_nf_id, 778899);
        assert_eq!(nf.numero.as_deref(), Some("004321"));
        assert_eq!(nf.serie.as_deref(), Some("2"));
        assert_eq!(nf.data_emissao.as_deref(), Some("2026-11-16"));
    }
}
