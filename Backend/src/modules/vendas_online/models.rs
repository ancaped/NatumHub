use serde::{Deserialize, Serialize};

/// Classificação canônica das situações de pedido vindas do Tiny ERP.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SituacaoGrupo {
    Aberto,
    Faturado,
    Cancelado,
}

impl SituacaoGrupo {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Aberto => "aberto",
            Self::Faturado => "faturado",
            Self::Cancelado => "cancelado",
        }
    }
}

/// Normaliza a string de situação do Tiny (case-insensitive, sem acentos simples) para `SituacaoGrupo`.
pub fn classificar_situacao_tiny(situacao: &str) -> SituacaoGrupo {
    let s = situacao
        .trim()
        .to_lowercase()
        .replace('á', "a")
        .replace('ã', "a")
        .replace('â', "a")
        .replace('é', "e")
        .replace('ê', "e")
        .replace('í', "i")
        .replace('ó', "o")
        .replace('ô', "o")
        .replace('ú', "u")
        .replace('ç', "c");

    if s.contains("cancelad") || s.contains("devolvid") || s == "nao entregue" {
        SituacaoGrupo::Cancelado
    } else if s.contains("faturad")
        || s.contains("enviad")
        || s.contains("entregue")
        || s.contains("atendid")
        || s.contains("concluid")
    {
        SituacaoGrupo::Faturado
    } else {
        // aberto, em aberto, aprovado, preparando envio, pronto para envio, dados incompletos...
        SituacaoGrupo::Aberto
    }
}

/// Deriva o status inicial de expedição no Nexus a partir da situação lida no Tiny.
pub fn exp_status_inicial_tiny(situacao: &str) -> &'static str {
    let grupo = classificar_situacao_tiny(situacao);
    if grupo == SituacaoGrupo::Cancelado {
        return "Cancelado";
    }
    let s = situacao.trim().to_lowercase();
    if s.contains("enviad") || s.contains("entreg") || s.contains("conclu") || s.contains("atendid") {
        "Despachado"
    } else {
        "Pendente"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TinyPedidoResumo {
    pub tiny_pedido_id: i64,
    pub numero: Option<String>,
    pub numero_ecommerce: Option<String>,
    pub data_pedido: Option<String>, // ISO YYYY-MM-DD
    pub situacao: String,
    pub cliente_nome: Option<String>,
    pub valor_total: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TinyPedidoItem {
    pub id_produto_tiny: Option<i64>,
    pub sku_tiny: String,
    pub gtin: Option<String>,
    pub descricao_tiny: Option<String>,
    pub quantidade: f64,
    pub valor_unitario: f64,
    pub valor_total: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TinyPedidoDetalhe {
    pub tiny_pedido_id: i64,
    pub numero: Option<String>,
    pub numero_ordem_compra: Option<String>,
    pub numero_ecommerce: Option<String>,
    pub canal: String,
    pub data_pedido: Option<String>,          // ISO YYYY-MM-DD
    pub data_atualizacao_tiny: Option<String>, // ISO RFC3339/timestamp
    pub situacao: String,
    pub cliente_nome: Option<String>,
    pub valor_total: f64,
    pub tiny_nf_id: Option<i64>,
    pub nf_numero: Option<String>,
    pub forma_envio: Option<String>,
    pub transportadora_tiny: Option<String>,
    pub codigo_rastreio: Option<String>,
    pub url_rastreamento: Option<String>,
    pub itens: Vec<TinyPedidoItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TinyProdutoInfo {
    pub id_produto_tiny: i64,
    pub sku_tiny: Option<String>,
    pub gtin: Option<String>,
    pub nome: Option<String>,
    pub classe_produto: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TinyNotaFiscal {
    pub tiny_nf_id: i64,
    pub numero: Option<String>,
    pub serie: Option<String>,
    pub chave_acesso: Option<String>,
    pub data_emissao: Option<String>, // ISO YYYY-MM-DD
    pub valor: Option<f64>,
    pub situacao: Option<String>,
    pub numero_ecommerce: Option<String>,
    pub id_venda: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanalContagem {
    pub canal: String,
    pub total_pedidos: i64,
    pub pedidos_abertos: i64,
    pub pedidos_faturados: i64,
    pub pedidos_cancelados: i64,
    pub valor_total: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpactoProduto {
    pub codigo_nexus: String,
    pub descricao: String,
    pub linha_prefix: String,
    pub estoque_fisico: f64,
    pub em_producao: f64,
    pub pedidos_fabrica_abertos: i64,
    pub pedidos_ecommerce_abertos: f64,
    pub estoque_futuro_atual: f64,
    pub estoque_futuro_com_ecommerce: f64,
    pub variacao_estoque_futuro: f64,
    pub media_mensal_fabrica: f64,
    pub vendas_ecommerce_90d: f64,
    pub media_mensal_ecommerce_fechados: f64,
    pub media_mensal_combinada: f64,
    pub meses_fechados_considerados: i64,
    pub qtd_pedidos_abertos: i64,
    pub inclui_via_kit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticoNfDgi {
    pub total_pedidos_com_nf: i64,
    pub total_nfs_em_vendas_dgi: i64,
    pub total_nfs_em_sales_orders_dgi: i64,
    pub amostra_nfs_duplicadas: Vec<String>,
    pub recomendacao: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkuSemMapaItem {
    pub sku_tiny: String,
    pub id_produto_tiny: Option<i64>,
    pub gtin_tiny: Option<String>,
    pub descricao_tiny: Option<String>,
    pub eh_kit_suspeito: bool,
    pub ocorrencias_pedidos: i64,
    pub quantidade_total: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkuDuplicadoAlerta {
    pub chave: String,
    pub motivo: String,
    pub skus_tiny: Vec<String>,
    pub ids_tiny: Vec<i64>,
    pub codigo_nexus: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifica_situacoes_tiny() {
        assert_eq!(classificar_situacao_tiny("Em aberto"), SituacaoGrupo::Aberto);
        assert_eq!(classificar_situacao_tiny("Aprovado"), SituacaoGrupo::Aberto);
        assert_eq!(classificar_situacao_tiny("Preparando envio"), SituacaoGrupo::Aberto);
        assert_eq!(classificar_situacao_tiny("Pronto para envio"), SituacaoGrupo::Aberto);
        assert_eq!(classificar_situacao_tiny("Faturado"), SituacaoGrupo::Faturado);
        assert_eq!(classificar_situacao_tiny("Enviado"), SituacaoGrupo::Faturado);
        assert_eq!(classificar_situacao_tiny("Entregue"), SituacaoGrupo::Faturado);
        assert_eq!(classificar_situacao_tiny("Cancelado"), SituacaoGrupo::Cancelado);
        assert_eq!(classificar_situacao_tiny("Não entregue"), SituacaoGrupo::Cancelado);
    }
}
