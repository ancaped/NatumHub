//! Fachada HTTP/Domínio da Ponte DGI (`/api/import/ponte-dgi`).
//!
//! Toda conexão com SQL Server e tradução de tabelas/colunas do DGI vive exclusivamente
//! em `crate::integrations::dgi`.

use axum::{
    extract::{Query, State},
    response::IntoResponse,
    routing::{get, post},
    Extension, Json, Router,
};
use serde::Deserialize;
use serde_json::json;
use sqlx::PgPool;
use std::sync::Arc;

use crate::core::acao::ErroApi;
use crate::core::catalogo::{param, Acao};
use crate::handlers::AppState;
use crate::modules::geral::audit;
use crate::modules::geral::auth::models::AuthContext;

pub use crate::integrations::dgi::client::{
    carregar_chaves, conexao_configurada, escrita_conversao_habilitada, escrita_fisco_habilitada,
    escrita_kits_habilitada, leitura_habilitada, salvar_chaves,
};
pub use crate::integrations::dgi::contrato::{
    AlvoEscritaMovimento, ChavesIntegracaoDgi as ChavesPonteDgi, ErroIntegracaoDgi,
    LaudoQualidadeNexus as LaudoLoteDgi, ResultadoGravacaoDgi as GravacaoErp,
    ResultadoLaudosDgi, SolicitacaoMovimentoNexus,
};
pub use crate::integrations::dgi::escrita::{
    gravar_lancamento_movimentos, lancar_laudos_lotes,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route(
            "/api/import/ponte-dgi",
            get(get_chaves_handler).post(atualizar_chaves_handler),
        )
        .route("/api/import/ponte-dgi/resumo", get(resumo_integracao_handler))
        .route("/api/import/ponte-dgi/outbox", get(listar_outbox_handler))
        .route(
            "/api/import/ponte-dgi/outbox/processar",
            post(processar_outbox_handler),
        )
}

pub fn acoes() -> Vec<Acao> {
    vec![
        Acao::leitura(
            "consultar_chaves_ponte_dgi",
            "hub_settings",
            "Consulta o estado atual das chaves liga/desliga da integração ERP (leitura_dgi, escrita_kits, escrita_conversao, escrita_fisco) e indica se as credenciais estão configuradas.",
            "/api/import/ponte-dgi",
            vec![],
        ),
        Acao::leitura(
            "consultar_resumo_ponte_dgi",
            "hub_settings",
            "Retorna o resumo administrativo completo da Ponte DGI: saúde da conexão legada, última sincronização, chaves e fluxos convertidos para o Postgres.",
            "/api/import/ponte-dgi/resumo",
            vec![],
        ),
        Acao::leitura(
            "consultar_fila_outbox_dgi",
            "hub_settings",
            "Lista os itens pendentes, com falha temporária ou concluídos na fila dgi_outbox de espelhamento assíncrono para o ERP.",
            "/api/import/ponte-dgi/outbox",
            vec![],
        ),
        Acao::gravacao(
            "configurar_chaves_ponte_dgi",
            "hub_settings",
            "Altera as chaves liga/desliga da integração ERP (leitura_dgi, escrita_kits, escrita_conversao, escrita_fisco). Apenas supervisor; sem confirmar=true devolve a prévia com antes/depois, e com confirmar=true grava e audita.",
            "POST",
            "/api/import/ponte-dgi",
            true,
            vec![
                param("leituraDgi", "corpo", "booleano", false, "Liga ou desliga leitura/sync do ERP."),
                param("escritaKits", "corpo", "booleano", false, "Liga ou desliga espelhamento de kits no ERP."),
                param("escritaConversao", "corpo", "booleano", false, "Liga ou desliga espelhamento de conversão no ERP."),
                param("escritaFisco", "corpo", "booleano", false, "Liga ou desliga espelhamento de laudos físico-químicos no ERP."),
                param("confirmar", "query", "booleano", false, "true grava as chaves; omitido ou false devolve apenas a prévia."),
            ],
        ),
        Acao::gravacao(
            "processar_fila_outbox_dgi",
            "hub_settings",
            "Reprocessa imediatamente itens pendentes ou com falha temporária na fila dgi_outbox (2 passos: sem confirmar=true mostra quantos estão elegíveis; com confirmar=true despacha ao DGI).",
            "POST",
            "/api/import/ponte-dgi/outbox/processar",
            true,
            vec![param("confirmar", "query", "booleano", false, "true processa o lote; omitido devolve apenas a prévia.")],
        ),
    ]
}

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

async fn resumo_integracao_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match crate::integrations::dgi::outbox::obter_resumo_integracao(state.db.pool()).await {
        Ok(resumo) => Json(resumo).into_response(),
        Err(e) => ErroApi::interno(e).into_response(),
    }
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
        return ErroApi::sem_permissao("Apenas supervisor pode alterar as chaves da Ponte DGI.")
            .into_response();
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

/// Verifica se uma escrita foi desligada ou falhou ao traduzir erro para a rota.
pub fn erro_integracao_para_api(e: ErroIntegracaoDgi) -> ErroApi {
    e.into()
}

async fn listar_outbox_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    match crate::integrations::dgi::outbox::listar_outbox(state.db.pool(), 100).await {
        Ok(itens) => Json(json!({ "itens": itens })).into_response(),
        Err(e) => ErroApi::interno(e).into_response(),
    }
}

async fn processar_outbox_handler(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(q): Query<ConfirmarQuery>,
) -> impl IntoResponse {
    if !ctx.role.is_supervisor() {
        return ErroApi::sem_permissao("Apenas supervisor pode reprocessar a fila da Ponte DGI.")
            .into_response();
    }
    let pool = state.db.pool();
    if !q.confirmar.unwrap_or(false) {
        let itens = crate::integrations::dgi::outbox::listar_outbox(pool, 100)
            .await
            .unwrap_or_default();
        let elegiveis = itens
            .iter()
            .filter(|i| i.status == "pendente" || i.status == "falha_temporaria")
            .count();
        return Json(json!({
            "previa": true,
            "elegiveis": elegiveis,
            "confirmar": "repita com confirmar=true para processar a fila dgi_outbox",
        }))
        .into_response();
    }

    match crate::integrations::dgi::outbox::processar_pendentes_com_gateway(
        pool,
        &crate::integrations::dgi::contrato::RealDgiGateway,
        50,
    )
    .await
    {
        Ok(resumo) => {
            audit::record_domain(
                pool,
                Some(&ctx),
                "configuracoes",
                "processar_fila_outbox_dgi",
                "dgi_outbox",
                "lote",
                "Reprocessamento manual da fila dgi_outbox",
                None,
                Some(json!(&resumo)),
            )
            .await;
            Json(json!({ "previa": false, "resumo": resumo })).into_response()
        }
        Err(e) => ErroApi::interno(e).into_response(),
    }
}

#[allow(dead_code)]
async fn _ensure_pool_type(_p: &PgPool) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::integrations::dgi::client::parse_bool_setting;
    use crate::integrations::dgi::contrato::SolicitacaoMovimentoNexus;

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
        assert!(!leitura_habilitada(&pool).await);

        let lanc_dummy = SolicitacaoMovimentoNexus {
            observacao: "TEST".into(),
            linhas: vec![],
        };
        assert!(matches!(
            gravar_lancamento_movimentos(
                &pool,
                AlvoEscritaMovimento::Kits,
                &lanc_dummy,
                "montagem",
                1,
                "1",
                "X",
                "kit_assembly_orders",
                "Teste"
            )
            .await,
            Err(ErroIntegracaoDgi::Desligada(_))
        ));
        assert!(matches!(
            gravar_lancamento_movimentos(
                &pool,
                AlvoEscritaMovimento::Conversao,
                &lanc_dummy,
                "conversao",
                1,
                "1",
                "X",
                "vira_ordens",
                "Teste"
            )
            .await,
            Err(ErroIntegracaoDgi::Desligada(_))
        ));
        assert!(matches!(
            lancar_laudos_lotes(&pool, &[]).await,
            Err(ErroIntegracaoDgi::Desligada(_))
        ));

        salvar_chaves(&pool, antes).await.unwrap();
    }
}
