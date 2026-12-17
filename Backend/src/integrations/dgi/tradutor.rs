use super::contrato::{CategoriaMovimentoErp, DirecaoMovimento, LinhaMovimentoNexus};

/// Traduz categoria limpa do Nexus para a tabela física legada do SQL Server do DGI.
pub fn tabela_dgi_de_categoria(cat: CategoriaMovimentoErp) -> &'static str {
    match cat {
        CategoriaMovimentoErp::ProdutoAcabado => "ENTDEV",
        CategoriaMovimentoErp::InsumoEmbalagem => "ENTDEVINS",
    }
}

/// Rótulo legível da categoria para exibição na interface do Nexus.
pub fn rotulo_categoria_nexus(cat: CategoriaMovimentoErp) -> &'static str {
    match cat {
        CategoriaMovimentoErp::ProdutoAcabado => "Produto Acabado",
        CategoriaMovimentoErp::InsumoEmbalagem => "Insumo / Embalagem",
    }
}

/// Traduz direção limpa do Nexus para a sigla legada (`E` / `S`) do DGI.
pub fn tipo_es_dgi(dir: DirecaoMovimento) -> &'static str {
    match dir {
        DirecaoMovimento::Entrada => "E",
        DirecaoMovimento::Saida => "S",
    }
}

/// Classifica código de item no modelo do Nexus (`9.*` -> insumo/embalagem; demais -> produto acabado).
pub fn categoria_movimento_por_codigo(codigo: &str) -> CategoriaMovimentoErp {
    if codigo.trim().starts_with("9.") {
        CategoriaMovimentoErp::InsumoEmbalagem
    } else {
        CategoriaMovimentoErp::ProdutoAcabado
    }
}

/// Traduz status bruto de pedido de venda do DGI (`cStatus`) para contrato canônico do Nexus.
pub fn status_pedido_venda_nexus(c_status: Option<&str>) -> &'static str {
    match c_status.map(str::trim) {
        Some("CA") => "cancelado",
        Some("FT") => "faturado",
        Some("EX" | "CF") => "em_separacao",
        _ => "aberto",
    }
}

/// Traduz status bruto de pedido de compra do DGI (`cStatus`) para contrato canônico do Nexus.
pub fn status_pedido_compra_nexus(c_status: Option<&str>) -> &'static str {
    match c_status.map(str::trim).unwrap_or("") {
        "T" | "F" | "FECHADO" | "CONCLUIDO" => "despachado",
        "C" | "CA" | "CANCELADO" => "cancelado",
        _ => "aberto",
    }
}

/// Linha traduzida exclusivamente dentro da fronteira DGI.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LinhaDgiTraduzida {
    pub tabela_dgi: &'static str,
    pub codigo: String,
    pub quantidade: i64,
    pub tipo_es: &'static str,
    pub eh_produto_acabado: bool,
}

pub(crate) fn traduzir_linhas_para_dgi(linhas: &[LinhaMovimentoNexus]) -> Vec<LinhaDgiTraduzida> {
    linhas
        .iter()
        .map(|l| LinhaDgiTraduzida {
            tabela_dgi: tabela_dgi_de_categoria(l.categoria),
            codigo: l.codigo.trim().to_string(),
            quantidade: l.quantidade,
            tipo_es: tipo_es_dgi(l.direcao),
            eh_produto_acabado: l.categoria == CategoriaMovimentoErp::ProdutoAcabado,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traduz_categoria_e_direcao_para_dgi_somente_no_adaptador() {
        let linhas = vec![
            LinhaMovimentoNexus {
                categoria: CategoriaMovimentoErp::ProdutoAcabado,
                codigo: " 2.11.064 ".into(),
                quantidade: 12,
                direcao: DirecaoMovimento::Entrada,
            },
            LinhaMovimentoNexus {
                categoria: CategoriaMovimentoErp::InsumoEmbalagem,
                codigo: "9.04.083".into(),
                quantidade: 24,
                direcao: DirecaoMovimento::Saida,
            },
        ];

        let traduzidas = traduzir_linhas_para_dgi(&linhas);
        assert_eq!(
            traduzidas[0],
            LinhaDgiTraduzida {
                tabela_dgi: "ENTDEV",
                codigo: "2.11.064".into(),
                quantidade: 12,
                tipo_es: "E",
                eh_produto_acabado: true,
            }
        );
        assert_eq!(
            traduzidas[1],
            LinhaDgiTraduzida {
                tabela_dgi: "ENTDEVINS",
                codigo: "9.04.083".into(),
                quantidade: 24,
                tipo_es: "S",
                eh_produto_acabado: false,
            }
        );
    }

    #[test]
    fn classifica_codigo_e_traduz_status_de_pedidos() {
        assert_eq!(
            categoria_movimento_por_codigo("9.15.001"),
            CategoriaMovimentoErp::InsumoEmbalagem
        );
        assert_eq!(
            categoria_movimento_por_codigo("2.13.101"),
            CategoriaMovimentoErp::ProdutoAcabado
        );

        assert_eq!(status_pedido_venda_nexus(Some("CA")), "cancelado");
        assert_eq!(status_pedido_venda_nexus(Some("FT")), "faturado");
        assert_eq!(status_pedido_venda_nexus(Some("EX")), "em_separacao");
        assert_eq!(status_pedido_venda_nexus(Some("CF")), "em_separacao");
        assert_eq!(status_pedido_venda_nexus(Some("PP")), "aberto");
        assert_eq!(status_pedido_venda_nexus(None), "aberto");

        assert_eq!(status_pedido_compra_nexus(Some("T")), "despachado");
        assert_eq!(status_pedido_compra_nexus(Some("C")), "cancelado");
        assert_eq!(status_pedido_compra_nexus(Some("A")), "aberto");
    }
}
