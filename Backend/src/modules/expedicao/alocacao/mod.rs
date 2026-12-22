pub mod calculo;
pub mod handlers;
pub mod models;
pub mod service;

use std::sync::Arc;
use axum::{
    routing::{delete, get, post, put},
    Router,
};

use crate::core::catalogo::{param, Acao};
use crate::handlers::AppState;

const FAMILIAS: &[&str] = &["expedicao_alocacao", "expedicao_ecommerce"];

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/expedicao/alocacao/painel", get(handlers::get_painel))
        .route("/api/expedicao/alocacao/ops-chegando", get(handlers::get_ops_chegando))
        .route("/api/expedicao/alocacao/clientes-sugestao", get(handlers::get_clientes_sugestao))
        .route("/api/expedicao/alocacao/estruturas", post(handlers::post_estrutura))
        .route(
            "/api/expedicao/alocacao/estruturas/:id",
            put(handlers::put_estrutura).delete(handlers::delete_estrutura),
        )
        .route(
            "/api/expedicao/alocacao/estruturas/:id/gerar-grade",
            post(handlers::post_gerar_grade),
        )
        .route(
            "/api/expedicao/alocacao/posicoes/:id",
            put(handlers::put_posicao).delete(handlers::delete_posicao),
        )
        .route("/api/expedicao/alocacao/caixas", post(handlers::post_caixa))
        .route(
            "/api/expedicao/alocacao/caixas/:id",
            put(handlers::put_caixa).delete(handlers::delete_caixa),
        )
        .route(
            "/api/expedicao/alocacao/produtos/:codigo/caixa",
            put(handlers::put_produto_caixa),
        )
        .route("/api/expedicao/alocacao/atacadistas", post(handlers::post_atacadista))
        .route(
            "/api/expedicao/alocacao/atacadistas/:id",
            put(handlers::put_atacadista).delete(handlers::delete_atacadista),
        )
        .route("/api/expedicao/alocacao/alocacoes", post(handlers::post_alocacao))
        .route("/api/expedicao/alocacao/alocacoes/:id", delete(handlers::delete_alocacao))
        .route("/api/expedicao/alocacao/sugerir", post(handlers::post_sugerir))
        .route("/api/expedicao/alocacao/mover", post(handlers::post_mover_alocacao))
        .route(
            "/api/expedicao/alocacao/produtos-lote",
            post(handlers::post_produtos_caixa_lote),
        )
        .route("/api/expedicao/alocacao/abc-lote", post(handlers::post_abc_lote))
        .route("/api/expedicao/alocacao/importar-lote", post(handlers::post_importar_lote))
        .route("/api/expedicao/alocacao/reposicao-fefo", get(handlers::get_reposicao_fefo))
        .route(
            "/api/expedicao/alocacao/produtos/:codigo/lotes-erp",
            get(handlers::get_lotes_erp_produto),
        )
        .route("/api/expedicao/alocacao/lotes", post(handlers::post_salvar_lote))
        .route("/api/expedicao/alocacao/lotes/mover", post(handlers::post_mover_lote))
        .route("/api/expedicao/alocacao/lotes/:id", delete(handlers::delete_lote))
        .route("/api/expedicao/alocacao/alertas", get(handlers::get_alertas))
        .route("/api/expedicao/alocacao/historico", get(handlers::get_historico))
        .route(
            "/api/expedicao/alocacao/historico/desfazer",
            post(handlers::post_desfazer_organizacao),
        )
}

pub fn acoes() -> Vec<Acao> {
    vec![
        Acao::leitura(
            "consultar_painel_alocacao_expedicao",
            "expedicao_alocacao",
            "Retorna o painel completo da Alocação e Endereços da Expedição: estruturas e posições (vãos cadastrados da estrutura com ocupação cm/% e itens), caixas cadastradas, clientes atacadistas, Curva ABC com demanda Varejo × Atacado, estoque atual, diagnóstico de caixas do ERP e resumo geral (suporta estruturaId='TODAS').",
            "/api/expedicao/alocacao/painel",
            vec![
                param("estruturaId", "query", "texto", false, "Id da estrutura física ou 'TODAS' para visão geral consolidada."),
                param("janelaMeses", "query", "inteiro", false, "Janela de vendas em meses (1 a 36; padrão 12)."),
                param("metaMeses", "query", "número", false, "Meta de cobertura em meses (padrão 2.0)."),
                param("usarMetaLinha", "query", "booleano", false, "Se true, usa o estoqueIdealMult da linha quando disponível."),
                param("incluirInativos", "query", "booleano", false, "Se true, inclui produtos inativos/ocultos."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::leitura(
            "listar_alertas_alocacao_expedicao",
            "expedicao_alocacao",
            "Central única de alertas operacionais da Alocação e Endereços: lista estouros físicos, vãos fora da medição real com item alocado, produtos sem endereço em nenhuma estrutura, linhas sem prateleira liberada, violações FEFO, caixas incompletas e saldos negativos no Pulmão.",
            "/api/expedicao/alocacao/alertas",
            vec![
                param("estruturaId", "query", "texto", false, "Filtra alertas de vão por estrutura específica ou 'TODAS'."),
                param("tipo", "query", "texto", false, "Filtra por tipo de alerta (estouro_vao, vao_fora_medicao_real, fefo_violacao, caixa_incompleta, etc.)."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::leitura(
            "listar_historico_alocacao_expedicao",
            "expedicao_alocacao",
            "Lista as organizações automáticas e alterações gravadas em uma estrutura da Expedição, permitindo auditar quem organizou e se o snapshot ainda pode ser desfeito.",
            "/api/expedicao/alocacao/historico",
            vec![
                param("estruturaId", "query", "texto", false, "Id da estrutura física para filtrar o histórico."),
                param("limite", "query", "inteiro", false, "Máximo de registros retornados (padrão 30)."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::leitura(
            "listar_ops_chegando_expedicao",
            "expedicao_alocacao",
            "Lista as ordens de produção (OPs) em etapas próximas da Expedição (Envase, Ordem Parcial, Rotulagem, Liberado para Envase e Produzido), convertendo kg em unidades e caixas e separando vãos em outras estruturas vs linha sem prateleira liberada vs sem endereço.",
            "/api/expedicao/alocacao/ops-chegando",
            vec![
                param("estruturaId", "query", "texto", false, "Id da estrutura física ou 'TODAS'."),
                param("etapa", "query", "texto", false, "Filtra por etapa exata (ex.: 'Envase', 'Liberado para Envase', 'Produzido')."),
                param("apenasAlertas", "query", "booleano", false, "Se true, retorna apenas OPs com alerta de espaço ou sem endereço."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::leitura(
            "listar_reposicao_fefo_expedicao",
            "expedicao_alocacao",
            "Lista lotes alocados por vão ordenados por validade (FEFO), detecta violações FEFO (lote mais antigo no Pulmão que no Picking) e gera a fila de reposição Pulmão → Picking em uma estrutura ou em 'TODAS'.",
            "/api/expedicao/alocacao/reposicao-fefo",
            vec![
                param("estruturaId", "query", "texto", false, "Id da estrutura física ou 'TODAS'."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::leitura(
            "listar_lotes_erp_produto_expedicao",
            "expedicao_alocacao",
            "Lista os últimos lotes fabricados no ERP (erp_lotes_laudos) para um produto, com data de fabricação e validade sugerida pela validade do produto (ou +24 meses) para preenchimento rápido no endereço.",
            "/api/expedicao/alocacao/produtos/:codigo/lotes-erp",
            vec![
                param("codigo", "caminho", "texto", true, "Código do produto acabado (ex.: 2.13.036)."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::leitura(
            "listar_clientes_sugestao_expedicao",
            "expedicao_alocacao",
            "Lista os principais clientes reais dos pedidos do ERP na janela (código, nome, quantidade de pedidos e unidades) indicando quem já corresponde às regras de atacadista da Expedição. Útil para cadastrar ou vincular novos atacadistas.",
            "/api/expedicao/alocacao/clientes-sugestao",
            vec![
                param("search", "query", "texto", false, "Filtro por parte do nome ou código do cliente."),
                param("janelaMeses", "query", "inteiro", false, "Janela de vendas em meses (padrão 12)."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::gravacao(
            "sugerir_alocacao_expedicao",
            "expedicao_alocacao",
            "Simula (sem ?confirmar=true) ou aplica (?confirmar=true) a organização automática da prateleira considerando amarração quando podeGirar=true, bloqueio seguro quando podeGirar=false e dimensionamento por estoque + OPs - vendas em aberto.",
            "POST",
            "/api/expedicao/alocacao/sugerir",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "Sem confirmar=true devolve apenas prévia da simulação; com confirmar=true grava e salva snapshot no histórico."),
                param("estruturaId", "corpo", "texto", true, "Id da estrutura específica (não aceita 'TODAS')."),
                param("pickingMinCaixas", "corpo", "inteiro", false, "Quantidade mínima em caixas mantida no Picking para itens sem saldo no Pulmão."),
                param("tetoCaixasSku", "corpo", "inteiro", false, "Teto máximo de caixas por SKU ao organizar."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::gravacao(
            "salvar_alocacao_expedicao",
            "expedicao_alocacao",
            "Cria ou atualiza em 2 passos (?confirmar=true) a alocação manual de um produto em um vão, validando se a caixa pode girar antes de gravar amarração ou rotação.",
            "POST",
            "/api/expedicao/alocacao/alocacoes",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "Sem confirmar=true devolve prévia; com confirmar=true grava na posição."),
                param("posicaoId", "corpo", "texto", true, "Id da posição/vão de destino."),
                param("produtoCodigo", "corpo", "texto", true, "Código do produto acabado ou kit."),
                param("fileirasLargura", "corpo", "inteiro", true, "Quantidade de fileiras na largura útil do palete."),
                param("camadasAltura", "corpo", "inteiro", true, "Quantidade de camadas na altura."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::gravacao(
            "mover_alocacao_expedicao",
            "expedicao_alocacao",
            "Move ou copia em 2 passos (?confirmar=true) uma alocação para outro vão ajustando camadas compatíveis com a altura do destino e respeitando podeGirar.",
            "POST",
            "/api/expedicao/alocacao/mover",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "Sem confirmar=true devolve prévia do movimento; com confirmar=true aplica."),
                param("alocacaoId", "corpo", "texto", true, "Id da alocação de origem."),
                param("destinoPosicaoId", "corpo", "texto", true, "Id da posição de destino."),
                param("copiar", "corpo", "booleano", false, "Se true copia sem remover a origem."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::gravacao(
            "salvar_lote_expedicao",
            "expedicao_alocacao",
            "Registra ou ajusta em 2 passos (?confirmar=true) a quantidade de caixas, fabricação e validade de um lote físico em um vão para controle FEFO da Expedição.",
            "POST",
            "/api/expedicao/alocacao/lotes",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "Sem confirmar=true devolve prévia; com confirmar=true grava o lote no vão."),
                param("posicaoId", "corpo", "texto", true, "Id da posição/vão onde o lote está."),
                param("produtoCodigo", "corpo", "texto", true, "Código do produto."),
                param("lote", "corpo", "texto", true, "Número do lote."),
                param("caixas", "corpo", "inteiro", true, "Quantidade de caixas físicas desse lote no vão."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::gravacao(
            "vincular_produto_caixa_expedicao",
            "expedicao_alocacao",
            "Vincula em 2 passos (?confirmar=true) um produto acabado ou kit a uma caixa de embarque cadastrada, permitindo aplicar manualmente sugestões ERP com confirmação do operador.",
            "PUT",
            "/api/expedicao/alocacao/produtos/:codigo/caixa",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "Sem confirmar=true devolve prévia; com confirmar=true grava o vínculo."),
                param("codigo", "caminho", "texto", true, "Código do produto acabado."),
                param("caixaId", "corpo", "texto", false, "Id da caixa cadastrada no Nexus."),
            ],
        )
        .com_familias(FAMILIAS),
        Acao::gravacao(
            "desfazer_organizacao_expedicao",
            "expedicao_alocacao",
            "Restaura em 2 passos (?confirmar=true) o estado exato de alocações anterior à última organização automática registrada no histórico da estrutura.",
            "POST",
            "/api/expedicao/alocacao/historico/desfazer",
            true,
            vec![
                param("confirmar", "query", "booleano", false, "Sem confirmar=true devolve prévia de quantas alocações serão restauradas; com confirmar=true restaura."),
                param("estruturaId", "corpo", "texto", true, "Id da estrutura específica cujo estado anterior será restaurado."),
                param("historicoId", "corpo", "texto", false, "Opcional: id específico do histórico (padrão: última organização não desfeita)."),
            ],
        )
        .com_familias(FAMILIAS),
    ]
}
