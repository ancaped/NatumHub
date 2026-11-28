use axum::{
    extract::{Query, State},
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::{PgPool, Row};
use std::sync::Arc;

use crate::core::acao::{executar_em_2_passos, Confirmar, ErroApi, RespostaAcao};
use crate::handlers::AppState;
use crate::modules::geral::audit;
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::geral::auth::modules_registry::MODULE_ADMIN_LINHA_PRODUTOS;

const MODULO_AUDITORIA: &str = "admin_linha_produtos";

pub const TIPOS_PRODUTO: [&str; 4] = ["acabado", "base", "kit", "apoio"];
pub const UNIDADES_CONTEUDO: [&str; 5] = ["g", "kg", "ml", "l", "un"];
pub const FAMILIAS_PADRAO: [(&str, &str); 12] = [
    ("shampoo", "Shampoo"),
    ("condicionador", "Condicionador"),
    ("mascara", "Máscara"),
    ("coloracao", "Coloração"),
    ("tonalizante", "Tonalizante"),
    ("oxidante", "Oxidante"),
    ("po_descolorante", "Pó Descolorante"),
    ("oleo_reparador", "Óleo / Reparador"),
    ("sache", "Sachê / Ampola"),
    ("bottox_alisante", "Bottox / Alisante"),
    ("finalizador", "Finalizador / Leave-in"),
    ("corporal", "Corporal"),
];

pub const CAMPOS_ATRIBUTOS: [&str; 6] = [
    "tipo",
    "familia",
    "conteudo_valor",
    "conteudo_unidade",
    "peso_bruto_kg",
    "validade_meses",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AtributosProduto {
    pub tipo: String,
    pub familia: Option<String>,
    pub conteudo_valor: Option<f64>,
    pub conteudo_unidade: Option<String>,
    pub peso_bruto_kg: Option<f64>,
    pub validade_meses: Option<i32>,
    pub origem: String,
}

#[derive(Debug, Default)]
struct PedidoAtributos {
    tipo: Option<String>,
    familia: Option<Option<String>>,
    conteudo_valor: Option<Option<f64>>,
    conteudo_unidade: Option<Option<String>>,
    peso_bruto_kg: Option<Option<f64>>,
    validade_meses: Option<Option<i32>>,
}

fn pode_editar(ctx: &AuthContext) -> Result<(), ErroApi> {
    if ctx.role.is_supervisor() || ctx.can_edit_module(MODULE_ADMIN_LINHA_PRODUTOS) {
        Ok(())
    } else {
        Err(ErroApi::sem_permissao("Sem permissão para editar Linha de Produtos."))
    }
}

fn normalizar_unidade(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "g" | "gr" => Some("g"),
        "kg" => Some("kg"),
        "ml" => Some("ml"),
        "l" => Some("l"),
        "un" => Some("un"),
        _ => None,
    }
}

fn ler_numero_positivo(v: &Value, campo: &str) -> Result<Option<f64>, ErroApi> {
    match v {
        Value::Null => Ok(None),
        Value::Number(n) => {
            let f = n.as_f64().ok_or_else(|| ErroApi::invalido(format!("{campo} inválido.")))?;
            if !f.is_finite() || f <= 0.0 {
                return Err(ErroApi::regra(format!("{campo} deve ser maior que zero.")));
            }
            Ok(Some(f))
        }
        _ => Err(ErroApi::invalido(format!("{campo} deve ser número ou null."))),
    }
}

fn ler_inteiro_meses(v: &Value) -> Result<Option<i32>, ErroApi> {
    match v {
        Value::Null => Ok(None),
        Value::Number(n) => {
            let i = n.as_i64().ok_or_else(|| ErroApi::regra("validade_meses deve ser um número inteiro de meses."))?;
            if !(1..=120).contains(&i) {
                return Err(ErroApi::regra("validade_meses deve estar entre 1 e 120 meses."));
            }
            Ok(Some(i as i32))
        }
        _ => Err(ErroApi::invalido("validade_meses deve ser inteiro ou null.")),
    }
}

fn ler_corpo(corpo: &Value) -> Result<(String, PedidoAtributos), ErroApi> {
    let obj = corpo.as_object().ok_or_else(|| ErroApi::invalido("Corpo inválido."))?;
    let codigo = obj.get("codigo").and_then(Value::as_str).map(str::trim).unwrap_or("");
    if codigo.is_empty() {
        return Err(ErroApi::invalido("Informe o código do produto."));
    }
    if let Some(k) = obj.keys().find(|k| k.as_str() != "codigo" && !CAMPOS_ATRIBUTOS.contains(&k.as_str())) {
        return Err(ErroApi::invalido(format!(
            "Campo não pertence aos atributos base do produto: {k}. Use: {}.",
            CAMPOS_ATRIBUTOS.join(", ")
        )));
    }

    let mut pedido = PedidoAtributos::default();
    let mut informou = false;

    if let Some(v) = obj.get("tipo") {
        informou = true;
        let s = v
            .as_str()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| ErroApi::regra(format!("tipo deve ser um de: {}.", TIPOS_PRODUTO.join(", "))))?;
        if !TIPOS_PRODUTO.contains(&s.as_str()) {
            return Err(ErroApi::regra(format!("Tipo desconhecido: {s}. Use um de: {}.", TIPOS_PRODUTO.join(", "))));
        }
        pedido.tipo = Some(s);
    }

    if let Some(v) = obj.get("familia") {
        informou = true;
        let fam = match v {
            Value::Null => None,
            Value::String(s) => {
                let t = s.trim();
                if t.is_empty() {
                    None
                } else {
                    if t.chars().count() > 60 || t.chars().any(char::is_control) {
                        return Err(ErroApi::regra("familia deve ter até 60 caracteres válidos."));
                    }
                    Some(t.to_string())
                }
            }
            _ => return Err(ErroApi::invalido("familia deve ser texto ou null.")),
        };
        pedido.familia = Some(fam);
    }

    if let Some(v) = obj.get("conteudo_valor") {
        informou = true;
        pedido.conteudo_valor = Some(ler_numero_positivo(v, "conteudo_valor")?);
    }

    if let Some(v) = obj.get("conteudo_unidade") {
        informou = true;
        let un = match v {
            Value::Null => None,
            Value::String(s) if s.trim().is_empty() => None,
            Value::String(s) => {
                let norm = normalizar_unidade(s).ok_or_else(|| {
                    ErroApi::regra(format!(
                        "conteudo_unidade desconhecida: {}. Use uma de: {}.",
                        s.trim(),
                        UNIDADES_CONTEUDO.join(", ")
                    ))
                })?;
                Some(norm.to_string())
            }
            _ => return Err(ErroApi::invalido("conteudo_unidade deve ser texto ou null.")),
        };
        pedido.conteudo_unidade = Some(un);
    }

    if let Some(v) = obj.get("peso_bruto_kg") {
        informou = true;
        pedido.peso_bruto_kg = Some(ler_numero_positivo(v, "peso_bruto_kg")?);
    }

    if let Some(v) = obj.get("validade_meses") {
        informou = true;
        pedido.validade_meses = Some(ler_inteiro_meses(v)?);
    }

    if !informou {
        return Err(ErroApi::invalido(format!("Informe ao menos um campo: {}.", CAMPOS_ATRIBUTOS.join(", "))));
    }

    Ok((codigo.to_string(), pedido))
}

async fn foto(conn: &mut sqlx::PgConnection, codigo: &str) -> Result<Option<(String, AtributosProduto)>, ErroApi> {
    let row = sqlx::query(
        "SELECT descricao, tipo, familia, conteudo_valor, conteudo_unidade, peso_bruto_kg, validade_meses, origem \
         FROM produtos WHERE codigo = $1",
    )
    .bind(codigo)
    .fetch_optional(&mut *conn)
    .await?;

    Ok(row.map(|r| {
        let desc: Option<String> = r.get(0);
        let atr = AtributosProduto {
            tipo: r.get(1),
            familia: r.get(2),
            conteudo_valor: r.get(3),
            conteudo_unidade: r.get(4),
            peso_bruto_kg: r.get(5),
            validade_meses: r.get(6),
            origem: r.get(7),
        };
        (desc.unwrap_or_default(), atr)
    }))
}

fn opt_f64_igual(a: Option<f64>, b: Option<f64>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => (x - y).abs() <= 1e-9,
        _ => false,
    }
}

fn montar_mudancas(antes: &AtributosProduto, depois: &AtributosProduto) -> Vec<Value> {
    let mut mudancas = Vec::new();
    if antes.tipo != depois.tipo {
        mudancas.push(json!({ "campo": "tipo", "de": antes.tipo, "para": depois.tipo }));
    }
    if antes.familia != depois.familia {
        mudancas.push(json!({ "campo": "familia", "de": antes.familia, "para": depois.familia }));
    }
    if !opt_f64_igual(antes.conteudo_valor, depois.conteudo_valor) {
        mudancas.push(json!({ "campo": "conteudo_valor", "de": antes.conteudo_valor, "para": depois.conteudo_valor }));
    }
    if antes.conteudo_unidade != depois.conteudo_unidade {
        mudancas.push(json!({ "campo": "conteudo_unidade", "de": antes.conteudo_unidade, "para": depois.conteudo_unidade }));
    }
    if !opt_f64_igual(antes.peso_bruto_kg, depois.peso_bruto_kg) {
        mudancas.push(json!({ "campo": "peso_bruto_kg", "de": antes.peso_bruto_kg, "para": depois.peso_bruto_kg }));
    }
    if antes.validade_meses != depois.validade_meses {
        mudancas.push(json!({ "campo": "validade_meses", "de": antes.validade_meses, "para": depois.validade_meses }));
    }
    mudancas
}

/// Serviço: atualiza atributos base de UM produto na tabela `produtos`. 2 passos; só grava com `confirmar`.
pub async fn atualizar_atributos_produto(
    pool: &PgPool,
    ctx: &AuthContext,
    corpo: Value,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    pode_editar(ctx)?;
    let (codigo, pedido) = ler_corpo(&corpo)?;
    let codigo_tx = codigo.clone();

    let resposta = executar_em_2_passos(pool, "atualizar_atributos_produto", confirmar, move |tx| {
        Box::pin(async move {
            let conn: &mut sqlx::PgConnection = &mut **tx;
            let (descricao, antes) = foto(conn, &codigo_tx)
                .await?
                .ok_or_else(|| ErroApi::nao_encontrado(format!("Produto {} não existe.", codigo_tx)))?;

            let novo_tipo = pedido.tipo.unwrap_or_else(|| antes.tipo.clone());
            let nova_familia = pedido.familia.unwrap_or_else(|| antes.familia.clone());
            let novo_conteudo_valor = pedido.conteudo_valor.unwrap_or(antes.conteudo_valor);
            let nova_conteudo_unidade = pedido.conteudo_unidade.unwrap_or_else(|| antes.conteudo_unidade.clone());
            let novo_peso_bruto = pedido.peso_bruto_kg.unwrap_or(antes.peso_bruto_kg);
            let nova_validade = pedido.validade_meses.unwrap_or(antes.validade_meses);

            if novo_conteudo_valor.is_some() != nova_conteudo_unidade.is_some() {
                return Err(ErroApi::regra(
                    "Informe valor e unidade do conteúdo juntos (ou limpe ambos).",
                ));
            }

            let previsto = AtributosProduto {
                tipo: novo_tipo,
                familia: nova_familia,
                conteudo_valor: novo_conteudo_valor,
                conteudo_unidade: nova_conteudo_unidade,
                peso_bruto_kg: novo_peso_bruto,
                validade_meses: nova_validade,
                origem: antes.origem.clone(),
            };
            let mudancas = montar_mudancas(&antes, &previsto);

            if !mudancas.is_empty() {
                sqlx::query(
                    "UPDATE produtos SET \
                        tipo = $2, \
                        familia = $3, \
                        conteudo_valor = $4, \
                        conteudo_unidade = $5, \
                        peso_bruto_kg = $6, \
                        validade_meses = $7 \
                     WHERE codigo = $1",
                )
                .bind(&codigo_tx)
                .bind(&previsto.tipo)
                .bind(&previsto.familia)
                .bind(previsto.conteudo_valor)
                .bind(&previsto.conteudo_unidade)
                .bind(previsto.peso_bruto_kg)
                .bind(previsto.validade_meses)
                .execute(&mut *conn)
                .await?;
            }

            let depois = if mudancas.is_empty() {
                antes.clone()
            } else {
                foto(conn, &codigo_tx).await?.map(|(_, a)| a).unwrap_or(previsto)
            };

            Ok(json!({
                "codigo": codigo_tx,
                "descricao": descricao,
                "muda": !mudancas.is_empty(),
                "mudancas": mudancas,
                "antes": antes,
                "depois": depois,
            }))
        })
    })
    .await?;

    if confirmar && resposta.resultado["muda"] == json!(true) {
        audit::record_domain(
            pool,
            Some(ctx),
            MODULO_AUDITORIA,
            "atualizar_atributos_produto",
            "produto_atributos",
            &codigo,
            &format!("Atributos base do produto {codigo} alterados"),
            Some(resposta.resultado["antes"].clone()),
            Some(resposta.resultado["depois"].clone()),
        )
        .await;
    }

    Ok(resposta)
}

/// Serviço: leitura enxuta dos atributos base de todos os produtos (`GET /api/admin/produtos-ativos/atributos`).
pub async fn listar_atributos(pool: &PgPool) -> Result<Value, ErroApi> {
    let rows = sqlx::query(
        "SELECT codigo, tipo, familia, conteudo_valor, conteudo_unidade, peso_bruto_kg, validade_meses, origem \
         FROM produtos ORDER BY codigo",
    )
    .fetch_all(pool)
    .await?;

    let mut produtos = Map::new();
    for r in rows {
        let codigo: String = r.get(0);
        let atr = AtributosProduto {
            tipo: r.get(1),
            familia: r.get(2),
            conteudo_valor: r.get(3),
            conteudo_unidade: r.get(4),
            peso_bruto_kg: r.get(5),
            validade_meses: r.get(6),
            origem: r.get(7),
        };
        produtos.insert(codigo, json!(atr));
    }

    let familias: Vec<Value> = FAMILIAS_PADRAO
        .iter()
        .map(|(valor, rotulo)| json!({ "value": valor, "label": rotulo }))
        .collect();

    Ok(json!({
        "produtos": produtos,
        "familiasPadrao": familias,
    }))
}

/// GET /api/admin/produtos-ativos/atributos
pub async fn listar_handler(State(state): State<Arc<AppState>>) -> Response {
    match listar_atributos(state.db.pool()).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => e.into_response(),
    }
}

/// POST /api/admin/produtos-ativos/atributos (sem `?confirmar=true` só devolve a prévia).
pub async fn atualizar_handler(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(c): Query<Confirmar>,
    Json(corpo): Json<Value>,
) -> Response {
    match atualizar_atributos_produto(state.db.pool(), &ctx, corpo, c.confirmar).await {
        Ok(r) => Json(r).into_response(),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::geral::auth::models::{OperatorRole, Origem};
    use std::collections::HashMap;

    fn supervisor() -> AuthContext {
        AuthContext {
            operator_id: "t1".into(),
            display_name: "Teste".into(),
            role: OperatorRole::Supervisor,
            modules: vec![],
            permissions: HashMap::new(),
            origem: Origem::Tela,
        }
    }

    #[test]
    fn corpo_valida_campos_tipos_e_unidades() {
        let err = ler_corpo(&json!({ "codigo": "1", "origem": "nexus" })).unwrap_err();
        assert!(err.corpo()["error"].as_str().unwrap().contains("origem"));

        let err = ler_corpo(&json!({ "codigo": "1", "tipo": "invalido" })).unwrap_err();
        assert!(err.corpo()["error"].as_str().unwrap().contains("Tipo desconhecido"));

        let err = ler_corpo(&json!({ "codigo": "1", "conteudo_valor": 0 })).unwrap_err();
        assert!(err.corpo()["error"].as_str().unwrap().contains("maior que zero"));

        let err = ler_corpo(&json!({ "codigo": "1", "validade_meses": 240 })).unwrap_err();
        assert!(err.corpo()["error"].as_str().unwrap().contains("1 e 120"));

        let (cod, p) = ler_corpo(&json!({
            "codigo": " 1.11.001 ",
            "tipo": "acabado",
            "familia": " shampoo ",
            "conteudo_valor": 500,
            "conteudo_unidade": "GR",
            "peso_bruto_kg": 0.56,
            "validade_meses": 24
        }))
        .unwrap();
        assert_eq!(cod, "1.11.001");
        assert_eq!(p.tipo.as_deref(), Some("acabado"));
        assert_eq!(p.familia, Some(Some("shampoo".into())));
        assert_eq!(p.conteudo_valor, Some(Some(500.0)));
        assert_eq!(p.conteudo_unidade, Some(Some("g".into())));
        assert_eq!(p.peso_bruto_kg, Some(Some(0.56)));
        assert_eq!(p.validade_meses, Some(Some(24)));
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn e2_backfill_unico_e_edicao_em_2_passos_com_auditoria() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();

        let cods = ["ZZE2.11.001", "ZZE2.36.001", "ZZE2.12.001", "ZZE2.30.001", "ZZE2.34.001"];
        for sql in [
            "DELETE FROM kit_composicao WHERE kit_codigo = 'ZZE2.12.001'",
            "DELETE FROM overrides_produtos WHERE codigo = ANY($1)",
            "DELETE FROM produtos WHERE codigo = ANY($1)",
            "DELETE FROM hub_audit_events WHERE entity_id = ANY($1)",
        ] {
            if sql.contains("$1") {
                sqlx::query(sql).bind(&cods[..]).execute(&pool).await.unwrap();
            } else {
                sqlx::query(sql).execute(&pool).await.unwrap();
            }
        }
        sqlx::query("DELETE FROM settings WHERE key = 'produtos_atributos_e2_backfill'")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('ZZE2', 'Linha Teste E2') ON CONFLICT (linha_prefix) DO NOTHING")
            .execute(&pool)
            .await
            .unwrap();

        for (cod, desc) in [
            ("ZZE2.11.001", "SHAMPOO TESTE E2 500 ML"),
            ("ZZE2.36.001", "BASE SHAMPOO TESTE E2"),
            ("ZZE2.12.001", "KIT TESTE E2"),
            ("ZZE2.30.001", "SACOLA TESTE E2"),
            ("ZZE2.34.001", "TONALIZANTE TESTE 60 G"),
        ] {
            sqlx::query("INSERT INTO produtos (codigo, descricao, linha_prefix, media_levantamento) VALUES ($1, $2, 'ZZE2', 0)")
                .bind(cod)
                .bind(desc)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("INSERT INTO kit_composicao (kit_codigo, componente_codigo, quantidade) VALUES ('ZZE2.12.001', 'ZZE2.11.001', 1)")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO overrides_produtos (codigo, categoria_produto) VALUES ('ZZE2.34.001', 'cat_coloracao')")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO overrides_produtos (codigo, categoria_produto) VALUES ('ZZE2.30.001', 'cat_apoio')")
            .execute(&pool)
            .await
            .unwrap();

        sqlx::raw_sql(include_str!("../../../../supabase/135_produtos_atributos_base.sql"))
            .execute(&pool)
            .await
            .unwrap();

        let listar = listar_atributos(&pool).await.unwrap();
        let prods = listar["produtos"].as_object().unwrap();
        assert_eq!(prods["ZZE2.11.001"]["tipo"], json!("acabado"));
        assert_eq!(prods["ZZE2.11.001"]["familia"], json!("shampoo"));
        assert_eq!(prods["ZZE2.11.001"]["conteudo_valor"], json!(500.0));
        assert_eq!(prods["ZZE2.11.001"]["conteudo_unidade"], json!("ml"));
        assert_eq!(prods["ZZE2.11.001"]["origem"], json!("erp"));
        assert_eq!(prods["ZZE2.36.001"]["tipo"], json!("base"));
        assert_eq!(prods["ZZE2.12.001"]["tipo"], json!("kit"));
        assert_eq!(prods["ZZE2.30.001"]["tipo"], json!("apoio"));
        assert_eq!(prods["ZZE2.34.001"]["familia"], json!("tonalizante"));
        assert_eq!(prods["ZZE2.34.001"]["conteudo_valor"], json!(60.0));
        assert_eq!(prods["ZZE2.34.001"]["conteudo_unidade"], json!("g"));

        let ctx = supervisor();

        // Prévia não grava
        let prev = atualizar_atributos_produto(
            &pool,
            &ctx,
            json!({
                "codigo": "ZZE2.36.001",
                "tipo": "acabado",
                "peso_bruto_kg": 1.15,
                "validade_meses": 24
            }),
            false,
        )
        .await
        .unwrap();
        assert!(prev.previa);
        assert_eq!(prev.resultado["muda"], json!(true));
        let tipo_db: String = sqlx::query_scalar("SELECT tipo FROM produtos WHERE codigo = 'ZZE2.36.001'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(tipo_db, "base");

        // Valor sem unidade é recusado
        assert!(atualizar_atributos_produto(
            &pool,
            &ctx,
            json!({ "codigo": "ZZE2.36.001", "conteudo_valor": 905 }),
            false,
        )
        .await
        .is_err());

        // Confirmar grava e audita
        let conf = atualizar_atributos_produto(
            &pool,
            &ctx,
            json!({
                "codigo": "ZZE2.36.001",
                "tipo": "acabado",
                "peso_bruto_kg": 1.15,
                "validade_meses": 24
            }),
            true,
        )
        .await
        .unwrap();
        assert!(!conf.previa);
        assert_eq!(conf.resultado["depois"]["tipo"], json!("acabado"));
        assert_eq!(conf.resultado["depois"]["validade_meses"], json!(24));

        // Re-executar a migração 135 NÃO sobrescreve a edição manual de ZZE2.36.001
        sqlx::raw_sql(include_str!("../../../../supabase/135_produtos_atributos_base.sql"))
            .execute(&pool)
            .await
            .unwrap();
        let tipo_apos_reexec: String = sqlx::query_scalar("SELECT tipo FROM produtos WHERE codigo = 'ZZE2.36.001'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(tipo_apos_reexec, "acabado");

        let audits: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM hub_audit_events WHERE module_key = 'admin_linha_produtos' AND action = 'atualizar_atributos_produto' AND entity_id = 'ZZE2.36.001'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(audits, 1);

        // Limpeza
        for sql in [
            "DELETE FROM kit_composicao WHERE kit_codigo = 'ZZE2.12.001'",
            "DELETE FROM overrides_produtos WHERE codigo = ANY($1)",
            "DELETE FROM produtos WHERE codigo = ANY($1)",
            "DELETE FROM hub_audit_events WHERE entity_id = ANY($1)",
        ] {
            if sql.contains("$1") {
                sqlx::query(sql).bind(&cods[..]).execute(&pool).await.unwrap();
            } else {
                sqlx::query(sql).execute(&pool).await.unwrap();
            }
        }
        sqlx::query("DELETE FROM config_linhas WHERE linha_prefix = 'ZZE2'").execute(&pool).await.unwrap();
    }
}
