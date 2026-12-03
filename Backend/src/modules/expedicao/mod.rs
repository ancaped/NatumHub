pub mod models;
pub mod handlers;
pub mod lookup_models;
pub mod lookup_handlers;
pub mod alocacao;
pub mod ordens_separacao;
pub mod ecommerce_tiny;

use std::sync::Arc;
use axum::{
    routing::{get, post, put},
    Router,
};
use crate::handlers::AppState;

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/expedicao/ecommerce", get(handlers::list_ecommerce_orders).post(handlers::create_ecommerce_order))
        .route("/api/expedicao/ecommerce/fila", get(ecommerce_tiny::get_fila_ecommerce))
        .route("/api/expedicao/ecommerce/tiny/:tiny_pedido_id/despachar", post(ecommerce_tiny::post_despachar_tiny))
        .route("/api/expedicao/ecommerce/:id", put(handlers::update_ecommerce_order).delete(handlers::delete_ecommerce_order))
        .route("/api/expedicao/ecommerce/import", post(handlers::import_ecommerce_orders))
        .route("/api/expedicao/lookups/platforms", get(lookup_handlers::list_platforms).post(lookup_handlers::create_platform))
        .route("/api/expedicao/lookups/platforms/:id", put(lookup_handlers::update_platform).delete(lookup_handlers::delete_platform))
        .route("/api/expedicao/lookups/shipping", get(lookup_handlers::list_shipping).post(lookup_handlers::create_shipping))
        .route("/api/expedicao/lookups/shipping/:id", put(lookup_handlers::update_shipping).delete(lookup_handlers::delete_shipping))
        .route("/api/expedicao/lookups/clients", get(lookup_handlers::list_clients).post(lookup_handlers::create_client))
        .route("/api/expedicao/lookups/clients/:id", put(lookup_handlers::update_client).delete(lookup_handlers::delete_client))
        .route("/api/expedicao/ordens-separacao", get(ordens_separacao::list_ordens_separacao))
        .route("/api/expedicao/ordens-separacao/:id/despachar", post(ordens_separacao::post_despachar_ordem))
        .merge(alocacao::router())
}

/// Ações de leitura da Expedição (ver `core::catalogo`).
pub fn acoes() -> Vec<crate::core::catalogo::Acao> {
    use crate::core::catalogo::{param, Acao};
    let mut v = vec![
        Acao::leitura(
            "listar_pedidos_ecommerce",
            "expedicao_ecommerce",
            "Lista os pedidos do e-commerce na expedição, dos mais recentes aos mais antigos: data de emissão, NF, cliente, plataforma e forma de envio, status, quem separou, se pagamento e frete estão ok, data de envio e observações. Filtre por busca (NF, cliente, observação), status e plataforma.",
            "/api/expedicao/ecommerce",
            vec![
                param("search", "query", "texto", false, "NF, cliente ou observação."),
                param("status", "query", "texto", false, "Filtra por status."),
                param("plataforma", "query", "texto", false, "Filtra por plataforma."),
            ],
        ),
        Acao::leitura(
            "listar_plataformas_expedicao",
            "expedicao_ecommerce",
            "Lista as plataformas de venda cadastradas na expedição (id, nome, ativa), por nome. Use para obter o valor de `plataforma` dos filtros de `listar_pedidos_ecommerce`.",
            "/api/expedicao/lookups/platforms",
            vec![],
        ),
        Acao::leitura(
            "listar_transportes_expedicao",
            "expedicao_ecommerce",
            "Lista as formas de envio cadastradas na expedição (id, nome, ativa), por nome. Use para conferir os valores válidos de forma de envio dos pedidos.",
            "/api/expedicao/lookups/shipping",
            vec![],
        ),
        Acao::leitura(
            "listar_clientes_expedicao",
            "expedicao_ecommerce",
            "Lista os clientes de e-commerce da expedição (id/código, nome, ativo) diretamente da tabela única `clientes` (`perfil = 'ecommerce'`).",
            "/api/expedicao/lookups/clients",
            vec![],
        ),
        Acao::leitura(
            "listar_ordens_separacao",
            "expedicao_ecommerce",
            "Lista as ordens de separação originadas em Vendas (`sales_orders`) com status canônico (`em_separacao`, `aberto`, `faturado`, `despachado`), itens residuais, estoque e rastreio.",
            "/api/expedicao/ordens-separacao",
            vec![
                param("status", "query", "texto", false, "pendentes, em_separacao, aberto, faturado, despachado ou todos."),
                param("search", "query", "texto", false, "Cliente, número do pedido ou código de rastreio."),
            ],
        )
        .com_familias(&["expedicao_ecommerce", "expedicao_separacao"]),
        Acao::gravacao(
            "despachar_ordem_separacao",
            "expedicao_ecommerce",
            "Registra o despacho de uma ordem de separação de Vendas com transportadora, código de rastreio, volumes e separador, baixando automaticamente o produto acabado no estoque (`stock_movements` / `estoque_atual`) em 2 passos com auditoria.",
            "POST",
            "/api/expedicao/ordens-separacao/:id/despachar",
            true,
            vec![
                param("id", "caminho", "inteiro", true, "ID canônico do pedido (`sales_orders.id`)."),
                param("transportadora", "corpo", "texto", false, "Transportadora selecionada."),
                param("codigoRastreio", "corpo", "texto", false, "Código de rastreio."),
                param("volumes", "corpo", "inteiro", false, "Quantidade de volumes."),
                param("separadoPor", "corpo", "texto", false, "Nome do colaborador que separou."),
                param("confirmar", "query", "booleano", false, "true confirma despacho e baixa estoque; ausente só devolve prévia."),
            ],
        )
        .com_familias(&["expedicao_ecommerce", "expedicao_separacao"]),
        Acao::leitura(
            "listar_fila_ecommerce_expedicao",
            "expedicao_ecommerce",
            "Lista a fila integrada de separação e despacho do E-commerce (pedidos automáticos do Tiny ERP com kits explodidos e endereço de picking, além de pedidos avulsos).",
            "/api/expedicao/ecommerce/fila",
            vec![
                param("status", "query", "texto", false, "a_separar, em_separacao, despachado, cancelado ou todos."),
                param("canal", "query", "texto", false, "Canal de venda (Shopee, Shopify, Yampi, Mercado Livre)."),
                param("search", "query", "texto", false, "Pedido Tiny, pedido loja, NF, cliente, rastreio ou SKU."),
            ],
        )
        .com_familias(&["expedicao_ecommerce", "expedicao_separacao"]),
        Acao::gravacao(
            "despachar_ecommerce_tiny",
            "expedicao_ecommerce",
            "Registra conferência/separação/despacho operacional de pedido e-commerce Tiny no Nexus (sem gravar no Tiny e sem alterar estoque). Sem confirmar=true devolve apenas prévia.",
            "POST",
            "/api/expedicao/ecommerce/tiny/:tiny_pedido_id/despachar",
            true,
            vec![
                param("tiny_pedido_id", "caminho", "inteiro", true, "ID do pedido no Tiny."),
                param("status", "corpo", "texto", false, "Pendente, Em Separação ou Despachado."),
                param("quemSeparou", "corpo", "texto", false, "Nome do colaborador que separou."),
                param("transportadora", "corpo", "texto", false, "Forma de envio ou transportadora."),
                param("codigoRastreio", "corpo", "texto", false, "Código de rastreio."),
                param("volumes", "corpo", "inteiro", false, "Quantidade de volumes."),
                param("confirmar", "query", "booleano", false, "true confirma atualização; omitido devolve prévia."),
            ],
        )
        .com_familias(&["expedicao_ecommerce", "expedicao_separacao"]),
    ];
    v.extend(alocacao::acoes());
    v
}
