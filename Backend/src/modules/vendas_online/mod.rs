pub mod handlers;
pub mod impacto;
pub mod models;
pub mod sku_map;
pub mod sync;
pub mod tiny_client;

use std::sync::Arc;

use axum::{
    routing::{get, post},
    Router,
};

use crate::core::catalogo::{param, Acao};
use crate::handlers::AppState;

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/vendas/online/resumo", get(handlers::get_resumo))
        .route(
            "/api/vendas/online/vendas-produtos",
            get(handlers::get_vendas_produtos),
        )
        .route("/api/vendas/online/pedidos", get(handlers::get_pedidos))
        .route(
            "/api/vendas/online/pedidos-abertos-produto",
            get(handlers::get_pedidos_abertos_produto),
        )
        .route("/api/vendas/online/skus", get(handlers::get_skus))
        .route(
            "/api/vendas/online/produtos-nexus",
            get(handlers::get_produtos_nexus_busca),
        )
        .route(
            "/api/vendas/online/impacto-previa",
            get(handlers::get_impacto_previa),
        )
        .route(
            "/api/vendas/online/diagnostico-nf-dgi",
            get(handlers::get_diagnostico_nf_dgi),
        )
        .route(
            "/api/vendas/online/diagnostico-estoque",
            get(handlers::get_diagnostico_estoque),
        )
        .route("/api/vendas/online/sync", post(handlers::post_sync_tiny))
        .route("/api/vendas/online/token", post(handlers::post_salvar_token_tiny))
        .route(
            "/api/vendas/online/skus/mapear",
            post(handlers::post_mapear_sku),
        )
        .route(
            "/api/vendas/online/webhook/tiny",
            post(handlers::post_webhook_tiny),
        )
}

pub fn acoes() -> Vec<Acao> {
    const M: &str = "vendas_online";
    vec![
        Acao::leitura(
            "resumir_ecommerce_tiny",
            M,
            "Resumo da integração somente leitura com Tiny ERP (Realce Cosméticos): status do token, última sincronização e erros, totais por canal (Shopee, Shopify, Yampi, Mercado Livre), meses fechados, % de SKUs mapeados e diagnóstico de deduplicação NF série 2.",
            "/api/vendas/online/resumo",
            vec![param(
                "dias",
                "query",
                "inteiro",
                false,
                "Janela em dias (padrão 90, máx 365).",
            )],
        ),
        Acao::leitura(
            "listar_vendas_ecommerce_produtos",
            M,
            "Ranking de vendas do e-commerce por produto, canal e meses fechados, comparando fábrica × e-commerce (mês corrente excluído da média por padrão).",
            "/api/vendas/online/vendas-produtos",
            vec![
                param("dias", "query", "inteiro", false, "Janela em dias (padrão 90)."),
                param("canal", "query", "texto", false, "Filtra por canal (Shopee, Shopify, Yampi, Mercado Livre)."),
                param("search", "query", "texto", false, "Busca por código Nexus ou descrição."),
                param("somenteMesesFechados", "query", "booleano", false, "true (padrão) ignora mês corrente."),
                param("limit", "query", "inteiro", false, "Limite de itens (padrão 100)."),
            ],
        ),
        Acao::leitura(
            "listar_pedidos_ecommerce_tiny",
            M,
            "Lista pedidos importados do Tiny ERP (somente leitura) com itens, situação, canal e NF vinculada para conferência.",
            "/api/vendas/online/pedidos",
            vec![
                param("canal", "query", "texto", false, "Canal de venda."),
                param("situacaoGrupo", "query", "texto", false, "aberto, faturado ou cancelado."),
                param("dataInicio", "query", "data", false, "AAAA-MM-DD."),
                param("dataFim", "query", "data", false, "AAAA-MM-DD."),
                param("search", "query", "texto", false, "Número do pedido, loja, NF, cliente ou SKU."),
                param("page", "query", "inteiro", false, "Página."),
                param("limit", "query", "inteiro", false, "Itens por página."),
            ],
        ),
        Acao::leitura(
            "listar_pedidos_abertos_ecommerce_produto",
            M,
            "Agrega pedidos do Tiny em situação aberta por código Nexus (explodindo kits mapeados) para conferência de demanda comprometida.",
            "/api/vendas/online/pedidos-abertos-produto",
            vec![param("search", "query", "texto", false, "Busca por código ou descrição.")],
        ),
        Acao::leitura(
            "listar_skus_ecommerce",
            M,
            "Lista a fila de SKUs sem de/para, alertas de SKUs duplicados no Tiny e todos os vínculos de SKUs e kits.",
            "/api/vendas/online/skus",
            vec![
                param("filtro", "query", "texto", false, "todos, sem_mapa, duplicados ou kits."),
                param("search", "query", "texto", false, "Busca por SKU Tiny, código Nexus ou descrição."),
            ],
        ),
        Acao::leitura(
            "previa_impacto_ecommerce",
            M,
            "Calcula em modo prévia (sem alterar a Produção) o impacto no estoque futuro e na média mensal dos produtos mais vendidos do e-commerce.",
            "/api/vendas/online/impacto-previa",
            vec![
                param("dias", "query", "inteiro", false, "Janela em dias (padrão 90)."),
                param("top", "query", "inteiro", false, "Quantidade de produtos no ranking (padrão 10)."),
            ],
        ),
        Acao::leitura(
            "diagnostico_estoque_vendas_online",
            M,
            "Diagnóstico do estoque/demanda Tiny ERP: quantidade e volume (30d) de SKUs sem_mapa bloqueando a explosão de demanda, e contagem de pedidos abertos já despachados ignorados na demanda.",
            "/api/vendas/online/diagnostico-estoque",
            vec![],
        ),
        Acao::gravacao(
            "sincronizar_tiny_ecommerce",
            M,
            "Dispara sincronização somente leitura do Tiny ERP para as tabelas de e-commerce. Sem confirmar=true devolve apenas a prévia.",
            "POST",
            "/api/vendas/online/sync",
            true,
            vec![
                param("dias", "corpo", "inteiro", false, "Janela em dias (padrão 90)."),
                param("modoPrevia", "corpo", "booleano", false, "Marca execução como carga de prévia (ex.: 90 dias)."),
                param("forcarDetalhe", "corpo", "booleano", false, "Reconsulta pedido.obter mesmo em pedidos fechados."),
                param("confirmar", "query", "booleano", false, "true executa a sincronização; omitido devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "salvar_token_ecommerce_tiny",
            M,
            "Configura (somente supervisor) o token da API Tiny v2 para E-commerce de forma protegida no servidor. Sem confirmar=true devolve prévia.",
            "POST",
            "/api/vendas/online/token",
            true,
            vec![
                param("token", "corpo", "texto", true, "Token da API v2 do Tiny (Realce Cosméticos)."),
                param("confirmar", "query", "booleano", false, "true grava; omitido devolve prévia."),
            ],
        ),
        Acao::gravacao(
            "mapear_sku_ecommerce",
            M,
            "Define vínculo manual de SKU Tiny para código Nexus simples ou componentes de kit. Sem confirmar=true devolve prévia.",
            "POST",
            "/api/vendas/online/skus/mapear",
            true,
            vec![
                param("skuTiny", "corpo", "texto", true, "SKU do Tiny."),
                param("ehKit", "corpo", "booleano", false, "true para compor kit."),
                param("codigoNexus", "corpo", "texto", false, "Código Nexus (quando ehKit=false)."),
                param("componentes", "corpo", "lista", false, "Lista {codigoNexus, quantidade} quando ehKit=true."),
                param("confirmar", "query", "booleano", false, "true grava; omitido devolve prévia."),
            ],
        ),
    ]
}
