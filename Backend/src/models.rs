use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LineConfig {
    pub linha_prefix: String,
    pub nome_linha: String,
    pub estoque_ideal_mult: f64,
    pub abrir_ordem_mult: f64,
    pub abrir_prod_mult: f64,
    pub fator_seguranca_z: f64,
    pub visivel: Option<i32>,
}

/// Linha como o `GET /api/configs` devolve: os campos de `LineConfig` + a linha principal (nula = linha própria).
/// Struct à parte para o `PUT /api/configs` seguir aceitando o corpo sem `linha_principal` (que só muda pela ação própria).
#[derive(Debug, Serialize, Clone)]
pub struct LineConfigComPrincipal {
    #[serde(flatten)]
    pub config: LineConfig,
    pub linha_principal: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Product {
    pub codigo: String,
    pub descricao: String,
    pub linha_prefix: String,
    pub base: Option<String>,
    pub base_codigo: Option<String>,
    pub media_levantamento: f64,
    #[serde(default)]
    pub tipo: Option<String>,
    #[serde(default)]
    pub familia: Option<String>,
    #[serde(default)]
    pub conteudo_valor: Option<f64>,
    #[serde(default)]
    pub conteudo_unidade: Option<String>,
    #[serde(default)]
    pub data_cadastro: Option<String>,
    #[serde(default)]
    pub vendas_30d: i64,
    #[serde(default)]
    pub ruptura_recente: bool,
    #[serde(default)]
    pub tendencia_ativa: Option<bool>,
    #[serde(default)]
    pub tendencia_teto_mult: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Stock {
    pub codigo: String,
    pub estoque: i64,
    pub producao: i64,
    pub pedidos_aberto: i64,
    pub fase: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FaturamentoRecord {
    pub codigo: String,
    pub mes: i32,
    pub quantidade: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProductOverride {
    pub codigo: String,
    pub estoque_ideal_manual: Option<i64>,
    pub pedidos_manual: Option<i64>,
    pub media_manual: Option<f64>,
    pub is_lancamento_manual: Option<i32>,
    pub visivel: Option<i32>,
    pub observacao: Option<String>,
    pub linha_prefix_manual: Option<String>,
    pub status_produto: Option<String>,
    pub categoria_produto: Option<String>,
    pub produzir_apenas_kit: Option<i32>,
    pub lancamento_meta_meses: Option<i64>,
    pub lancamento_data_inicio: Option<String>,
    /// Atualiza `produtos.base_codigo` quando a chave vem no corpo (não persiste em overrides).
    /// Omitido na saída: o GET de overrides não carrega esse valor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_codigo: Option<String>,
    pub terceirizado_modo: Option<String>,
    pub is_producao_programada: Option<i32>,
    pub producao_programada_disparo: Option<i64>,
    pub producao_programada_objetivo: Option<i64>,
    /// Estoque mínimo que dispara produção de um lançamento.
    #[serde(default)]
    pub lancamento_gatilho: Option<i64>,
    /// Teto de estoque do lançamento. A sugestão completa até esse valor.
    #[serde(default)]
    pub lancamento_estoque_maximo: Option<i64>,
    /// Família dentro da linha (Cachos, Mandioca, Cronograma…).
    #[serde(default)]
    pub familia_produto: Option<String>,
    /// Regras de planejamento por produto (P6). None = automático (comportamento de sempre).
    #[serde(default)]
    pub processo_termico: Option<String>,
    #[serde(default)]
    pub exclusivo_no_dia: Option<bool>,
    #[serde(default)]
    pub permite_bombona: Option<bool>,
    #[serde(default)]
    pub dias_ate_envase: Option<i32>,
    #[serde(default)]
    pub producao_minima_kg: Option<f64>,
    #[serde(default)]
    pub rotulagem_manual: Option<bool>,
    /// Preenchido pela rota: chaves presentes no corpo. Só essas colunas são gravadas
    /// (`null` limpa); as ausentes mantêm o valor atual.
    #[serde(skip)]
    pub campos_enviados: std::collections::HashSet<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProductCalculationResult {
    // Basic fields
    pub codigo: String,
    pub descricao: String,
    pub linha_prefix: String,
    pub nome_linha: String,
    pub base: Option<String>,
    pub base_codigo: Option<String>,
    pub fase: Option<String>,
    #[serde(default)]
    pub tipo: Option<String>,
    #[serde(default)]
    pub familia: Option<String>,
    #[serde(default)]
    pub conteudo_valor: Option<f64>,
    #[serde(default)]
    pub conteudo_unidade: Option<String>,

    // Stock fields
    pub estoque: i64,
    pub producao: i64,
    pub pedidos_aberto: i64,
    pub estoque_futuro: i64,
    pub estoque_futuro_com_producao: i64,

    // Overrides Indicator
    pub estoque_ideal_manual: Option<i64>,
    pub pedidos_manual: Option<i64>,
    pub media_manual: Option<f64>,
    pub is_lancamento_manual: Option<i32>,
    pub visivel: Option<i32>,
    pub observacao: Option<String>,
    pub linha_prefix_manual: Option<String>,
    pub status_produto: Option<String>,
    pub categoria_produto: Option<String>,
    pub produzir_apenas_kit: Option<i32>,
    pub lancamento_meta_meses: Option<i64>,
    pub lancamento_data_inicio: Option<String>,
    pub terceirizado_modo: Option<String>,
    pub is_kit_component: Option<bool>,
    pub is_producao_programada: Option<i32>,
    pub producao_programada_disparo: Option<i64>,
    pub producao_programada_objetivo: Option<i64>,
    #[serde(default)]
    pub lancamento_gatilho: Option<i64>,
    #[serde(default)]
    pub lancamento_estoque_maximo: Option<i64>,
    #[serde(default)]
    pub familia_produto: Option<String>,
    /// Regras de planejamento por produto (P6). None = automático (comportamento de sempre).
    #[serde(default)]
    pub processo_termico: Option<String>,
    #[serde(default)]
    pub exclusivo_no_dia: Option<bool>,
    #[serde(default)]
    pub permite_bombona: Option<bool>,
    #[serde(default)]
    pub dias_ate_envase: Option<i32>,
    #[serde(default)]
    pub producao_minima_kg: Option<f64>,
    #[serde(default)]
    pub rotulagem_manual: Option<bool>,

    // Sales Statistics
    pub media_vendas: f64,          // Mean of sales
    pub desvio_padrao: f64,         // Standard deviation of sales
    pub demanda_ajustada: f64,      // Media + Z * StdDev
    pub is_lancamento: bool,        // True só com etiqueta manual (is_lancamento_manual = 1)

    // Config thresholds
    pub estoque_ideal_meses: f64,
    pub abrir_ordem_meses: f64,
    pub abrir_prod_meses: f64,

    pub estoque_ideal_qtd: f64,
    pub abrir_ordem_qtd: f64,
    pub abrir_prod_qtd: f64,

    // Computed Durations
    pub duracao_meses: f64,
    pub duracao_dias: f64,

    // Recommendations & Status
    pub status: String,             // Alert levels: "critico", "ordem", "saudavel", "abundante"
    pub status_label: String,       // User friendly Portuguese text
    pub producao_recomendada: i64,  // Units to produce

    pub has_formulation: bool,
    pub missing_ingredients: Vec<String>,

    pub faltas_ativas: Option<i64>,
    pub pedidos_compra_aberto: Option<i64>,
    pub sugestao_compra: Option<i64>,

    pub is_kit: Option<bool>,
    pub parent_kits: Option<Vec<String>>,

    #[serde(default)]
    pub na_fila: Option<bool>,
    #[serde(default)]
    pub planejado_semana: Option<bool>,
    #[serde(default)]
    pub conflito_regra: Option<bool>,
    /// Saindo de linha: unidades que a embalagem exclusiva que sobrou ainda permite produzir (`producao::saindo_de_linha`).
    #[serde(default)]
    pub ate_acabar_embalagem: Option<i64>,
    /// Saindo de linha: item de embalagem exclusiva que limita (código — descrição).
    #[serde(default)]
    pub embalagem_limitante: Option<String>,
    /// Saindo de linha sem embalagem exclusiva: segue pela venda, a decidir pelo Edson.
    #[serde(default)]
    pub saindo_sem_embalagem: Option<bool>,
    /// Saindo de linha: teto de 6 meses de venda, em unidades.
    #[serde(default)]
    pub saindo_teto_meses: Option<i64>,
    /// Saindo de linha: o que limitou a sugestão, "embalagem" ou "teto".
    #[serde(default)]
    pub saindo_limite: Option<String>,

    // P1a: Ciclo de Vida & Motor de Tendências
    #[serde(default)]
    pub data_cadastro: Option<String>,
    #[serde(default)]
    pub meses_ativos: u8,
    #[serde(default)]
    pub media_12m: f64,
    #[serde(default)]
    pub media_3m: f64,
    #[serde(default)]
    pub vendas_30d: i64,
    #[serde(default)]
    pub tendencia_status: String,
    #[serde(default)]
    pub tendencia_pct: f64,
}

#[derive(Debug, Default, Deserialize)]
pub struct QueryParams {
    pub search: Option<String>,
    pub linha: Option<String>,
    pub status: Option<String>,
    pub categoria: Option<String>,
    pub base: Option<String>,
    pub page: Option<usize>,
    pub limit: Option<usize>,
    pub show_hidden: Option<bool>,
    pub sort: Option<String>,
    pub order: Option<String>,
    pub suspended_only: Option<bool>,
    pub programadas_only: Option<bool>,
    pub include_programadas: Option<bool>,
    pub include_kits: Option<bool>,
    pub include_bases: Option<bool>,
    /// Só itens em regime de produção fixa (marca manual, gatilho ou teto).
    pub fixas_only: Option<bool>,
    pub include_fixas: Option<bool>,
    pub include_all_regimes: Option<bool>,
    pub segment: Option<String>,
    pub tendencia: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SalesOrderItem {
    pub id: i64,
    pub n_pedido: i32,
    pub d_pedido: String,
    pub n_registro: Option<i32>,
    pub c_cod_prod: String,
    pub n_qtde: i32,
    pub n_qtde_fat: i32,
    pub n_preco: f64,
    pub c_lote: Option<String>,
    /// Só no detalhe do pedido: descrição do produto e estoque atual (`estoque_atual`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub descricao: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub estoque: Option<f64>,
    /// Só no detalhe do pedido: quanto do estoque atual fica para este item (`core::vendas_atendimento`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alocado: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SalesOrder {
    #[serde(default)]
    pub id: i64,
    #[serde(default = "default_origem_erp")]
    pub origem: String,
    #[serde(default = "default_status_nexus_aberto")]
    pub status_nexus: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cliente_codigo: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transportadora: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub codigo_rastreio: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volumes: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub separado_por: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub despachado_em: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub despachado_por: Option<String>,
    pub n_pedido: i32,
    pub d_pedido: String,
    pub n_codigo: Option<i32>,
    pub c_nome: Option<String>,
    pub n_valor_tot: f64,
    pub c_status: Option<String>,
    pub n_nota_fiscal: i32,
    pub d_previsao: Option<String>,
    pub d_entrega: Option<String>,
    pub m_observac: Option<String>,
    pub items: Vec<SalesOrderItem>,
    /// SUM GREATEST(n_qtde - n_qtde_fat, 0) dos itens.
    #[serde(default)]
    pub residual_un: i32,
    /// Status em aberto (regra do servidor: `core::sales_open::pedido_aberto_nexus`).
    #[serde(default)]
    pub aberto: bool,
    /// Aberto, com residual e previsão vencida (`core::sales_open::pedido_atrasado`).
    #[serde(default)]
    pub atrasado: bool,
    /// `completo`, `parcial` ou `sem_estoque`; ausente para pedido fora da conta (não aberto, sem residual ou fora da janela).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub atendimento: Option<String>,
}

fn default_origem_erp() -> String {
    "erp".to_string()
}

fn default_status_nexus_aberto() -> String {
    "aberto".to_string()
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProductFaltaItem {
    pub n_pedido: i32,
    pub d_pedido: String,
    pub c_nome: Option<String>,
    pub c_status: Option<String>,
    pub n_qtde: i32,
    pub n_qtde_fat: i32,
    pub falta: i32,
    pub d_previsao: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub n_codigo: Option<i32>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProductFaltaGroup {
    pub c_cod_prod: String,
    pub c_nome_prod: String,
    pub c_nome_linha: String,
    pub total_falta: i32,
    pub pedidos_afetados: Vec<ProductFaltaItem>,
    pub estoque: i64,
    pub producao: i64,
    pub transit_purchase: i64,
    pub falta_net: i64,
    /// Lotes de produção abertos deste produto (mesma fonte da coluna Prod da Demanda de Produção).
    #[serde(default)]
    pub lotes_abertos: Vec<LoteAbertoResumo>,
    /// O código é um kit (existe como `kit_codigo` em `kit_composicao`).
    #[serde(default)]
    pub eh_kit: bool,
    /// Quantos kits podem ser montados agora com componentes líquidos em estoque (P2a).
    #[serde(default)]
    pub kits_montaveis_agora: i64,
    /// Próxima ação recomendada para kits em falta: montar_kit | produzir_componentes | comprar_embalagem.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub acao_sugerida: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LoteAbertoResumo {
    pub lote: String,
    pub data: Option<String>,
    pub unidades: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PendingOrdersResponse {
    pub pending_sales_orders: Vec<ProductFaltaItem>,
    pub in_transit_purchase_orders: Vec<PendingPurchaseOrderItem>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PendingPurchaseOrderItem {
    pub n_pedido: i32,
    pub c_nome_f: Option<String>,
    pub d_previsao: Option<String>,
    pub n_qtde: f64,
    pub n_chegou: f64,
    pub n_pendente: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PaginatedResponse<T> {
    pub items: Vec<T>,
    pub total: usize,
    pub page: usize,
    pub limit: usize,
    pub total_pages: usize,
}

#[derive(Debug, Deserialize, Clone)]
pub struct BulkOverrideRequest {
    pub codigos: Vec<String>,
    pub action: String,
    pub value_str: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct KitComponentDetail {
    pub codigo: String,
    pub descricao: String,
    pub estoque: i64,
    pub producao: i64,
    pub pedidos_aberto: i64,
    pub estoque_futuro_com_producao: i64,
    pub producao_recomendada: i64,
    pub status: String,
    pub status_label: String,
    pub quantidade: f64,
    pub fator_proporcao_qtd: Option<f64>,
    pub fator_proporcao_kits: Option<i32>,
    pub necessita_producao: bool,
    /// `produto` | `item` (embalagem/insumo ERP)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fonte: Option<String>,
    /// 1 = produzido só para kit; 0 = também vendido avulso.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub produzir_apenas_kit: Option<i32>,
    /// Quantidade do componente comprometida em ordens de montagem abertas (já descontada do montável).
    #[serde(default)]
    pub reservado_ordens: i64,
    /// Quantos kits o estoque livre deste componente monta (com fatores e já sem a reserva).
    #[serde(default)]
    pub kits_cobertos: i64,
}

#[derive(Debug, Serialize, Clone)]
pub struct KitCalculationResult {
    #[serde(flatten)]
    pub kit_detalhes: ProductCalculationResult,
    pub componentes: Vec<KitComponentDetail>,
    /// Capacidade com EFP (estoque + produção − pedidos).
    pub max_montavel: i64,
    /// Capacidade só com estoque físico dos componentes.
    pub max_montavel_estoque: i64,
    pub componentes_criticos: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NewProducaoEntry {
    pub data_producao: String,
    pub codigo: String,
    pub quantidade: i64,
    pub observacoes: Option<String>,
    // Snapshot do produto no momento do lançamento
    pub snap_estoque: Option<i64>,
    pub snap_producao: Option<i64>,
    pub snap_pedidos: Option<i64>,
    pub snap_efp: Option<i64>,
    pub snap_media_vendas: Option<f64>,
    pub snap_duracao_meses: Option<f64>,
    pub snap_status: Option<String>,
    pub snap_status_label: Option<String>,
    pub snap_producao_recomendada: Option<i64>,
    pub snap_estoque_ideal_qtd: Option<f64>,
    pub snap_demanda_ajustada: Option<f64>,

    // Base control fields
    pub consume_base: Option<bool>,
    pub base_code: Option<String>,
    pub lote_erp: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProducaoHistoryRecord {
    pub id: i64,
    pub data_producao: String,
    pub codigo: String,
    pub descricao: String,
    pub linha_prefix: String,
    pub nome_linha: String,
    pub quantidade: i64,
    pub observacoes: Option<String>,
    pub criado_em: String,
    // Snapshot
    pub snap_estoque: Option<i64>,
    pub snap_producao: Option<i64>,
    pub snap_pedidos: Option<i64>,
    pub snap_efp: Option<i64>,
    pub snap_media_vendas: Option<f64>,
    pub snap_duracao_meses: Option<f64>,
    pub snap_status: Option<String>,
    pub snap_status_label: Option<String>,
    pub snap_producao_recomendada: Option<i64>,
    pub snap_estoque_ideal_qtd: Option<f64>,
    pub snap_demanda_ajustada: Option<f64>,

    // Base control fields
    pub consume_base: Option<bool>,
    pub base_code: Option<String>,
    pub lote_erp: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct HistoryQueryParams {
    pub search: Option<String>,
    pub linha: Option<String>,
    pub data: Option<String>,
    pub sort: Option<String>,
    pub order: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImportRecord {
    pub id: i64,
    pub tipo: String,
    pub nome_arquivo: String,
    pub importado_em: String,
    pub registros: i64,
    pub status: String,
    pub mensagem: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImportStatus {
    pub tipo: String,
    pub ultimo_arquivo: Option<String>,
    pub importado_em: Option<String>,
    pub dias_sem_importar: Option<i64>,
}

pub use crate::modules::geral::configuracoes::models::WatchConfig;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct KitComposicaoRow {
    pub kit_codigo: String,
    pub kit_descricao: String,
    pub componente_codigo: String,
    pub componente_descricao: String,
    pub quantidade: f64,
    pub fator_proporcao_qtd: Option<f64>,
    pub fator_proporcao_kits: Option<i32>,
    /// `erp` (Passo P) ou `manual` (CRUD/Excel).
    #[serde(default = "default_kit_origem")]
    pub origem: String,
    #[serde(default)]
    pub estoque_componente: Option<i64>,
}

fn default_kit_origem() -> String {
    "manual".into()
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NewKitComposicao {
    pub kit_codigo: String,
    pub componente_codigo: String,
    #[serde(default = "default_quantidade_f64")]
    pub quantidade: f64,
    pub fator_proporcao_qtd: Option<f64>,
    pub fator_proporcao_kits: Option<i32>,
}

fn default_quantidade_f64() -> f64 { 1.0 }

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FormulationLine {
    pub product_code: String,
    pub ingredient_code: String,
    pub description: Option<String>,
    pub quantity: f64,
    pub percentage: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: String,
    pub item_code: String,
    pub item_type: String,         // 'insumo' | 'produto' | 'material'
    pub movement_type: String,     // 'entrada' | 'saida'
    pub quantity: f64,
    pub date: String,              // YYYY-MM-DD HH:MM:SS
    pub document_number: Option<String>,
    pub details: Option<String>,
    pub created_at: Option<String>,
    #[serde(default)]
    pub origem: Option<String>,
    #[serde(default)]
    pub sincronizado_erp: Option<bool>,
    #[serde(default)]
    pub referencia_chave: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DbDumpResult {
    pub filename: String,
    pub size_bytes: u64,
    pub tables_copied: Vec<String>,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub table_row_counts: std::collections::HashMap<String, i64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SimilarProductResult {
    pub product: ProductCalculationResult,
    pub similarity: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct RecalculationPreviewResponse {
    pub product_code: String,
    pub product_description: String,
    pub ingredient_code: String,
    pub ingredient_description: String,
    pub total_produced: i64,
    pub qty_per_unit: f64,
    pub total_consumption: f64,
    pub current_stock: f64,
    pub expected_stock: f64,
}

#[derive(Debug, Deserialize, Clone)]
pub struct RecalculationAdjustmentRequest {
    pub ingredient_code: String,
    pub adjustment_qty: f64,
    pub reason: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PendingPurchaseOrderInfo {
    pub n_pedido: i32,
    pub d_pedido: Option<String>,
    pub c_nome_f: Option<String>,
    pub n_qtde: f64,
    pub n_chegou: f64,
    pub n_preco: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InsumoQuotationItem {
    pub id: String,
    pub title: String,
    pub status: String,
    pub recommended_qty: f64,
    pub approved_qty: Option<f64>,
    pub final_qty: Option<f64>,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InsumoDetalhesResponse {
    pub code: String,
    pub description: String,
    pub unit: String,
    pub notes: Option<String>,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub is_ignored: bool,
    pub current_stock: f64,
    /// Presente quando o estoque mostrado é calibrado manualmente (o do ERP vem dentro).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calibracao: Option<crate::modules::compras::planejamento::models::Calibracao>,
    #[serde(default)]
    pub reserved_qty: f64,
    #[serde(default)]
    pub in_production: f64,
    #[serde(default)]
    pub in_orders: f64,
    #[serde(default)]
    pub available_qty: f64,
    pub consumption_yoy: Vec<ConsumptionYoYItem>,
    pub monthly_purchases: Vec<MonthlyPurchaseItem>,
    pub monthly_consumption: Vec<MonthlyConsumptionItem>,
    pub recent_invoices: Vec<InsumoInvoiceItem>,
    pub last_used_date: Option<String>,
    pub last_used_lote: Option<String>,
    pub last_received_date: Option<String>,
    pub last_received_doc: Option<String>,
    pub products_used_in: Vec<InsumoUsedInProductItem>,
    pub pending_orders: Vec<PendingPurchaseOrderInfo>,
    #[serde(default)]
    pub all_orders: Vec<PendingPurchaseOrderInfo>,
    pub quotations: Vec<InsumoQuotationItem>,
    pub open_production_orders: Vec<OpenProductionOrderItem>,
    pub consumed_since_last_received: Option<f64>,
    pub days_since_last_received: Option<i64>,
    pub avg_monthly_since_last_received: Option<f64>,
    #[serde(default)]
    pub simulation: InsumoSimulationBreakdown,
    #[serde(default)]
    pub product_sales_yoy: Vec<ProductSalesYoYItem>,
    #[serde(default)]
    pub monthly_product_sales_units: Vec<MonthlyConsumptionItem>,
    #[serde(default)]
    pub monthly_product_sales_equiv: Vec<MonthlyConsumptionItem>,
    #[serde(default)]
    pub product_sales_by_year: Vec<ProductSalesBreakdownItem>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct InsumoSimulationBreakdown {
    pub total_insumo_qty: f64,
    pub product_count: i32,
    pub products: Vec<InsumoSimulationProduct>,
    /// Quanto da previsão deste insumo foi trocado para outro por decisão do Edson.
    #[serde(default)]
    pub trocas: Vec<InsumoSimulationTroca>,
    #[serde(default)]
    pub total_ordem_qty: f64,
    #[serde(default)]
    pub total_fila_manual_qty: f64,
    #[serde(default)]
    pub total_sugestao_qty: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InsumoSimulationTroca {
    pub insumo_para: String,
    pub descricao_para: String,
    pub quantidade: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InsumoSimulationProduct {
    pub product_code: String,
    pub description: String,
    pub status: String,
    pub status_label: String,
    pub production_qty: f64,
    pub qty_per_unit: f64,
    pub insumo_qty: f64,
    #[serde(default)]
    pub camada: String,
    #[serde(default)]
    pub firme: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dia: Option<String>,
    #[serde(default)]
    pub unidade_producao: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InsumoUsedInProductItem {
    pub product_code: String,
    pub description: String,
    pub quantity: f64,
    #[serde(default)]
    pub media_vendas: f64,
    #[serde(default)]
    pub estoque_pronto: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OpenProductionOrderItem {
    pub product_code: String,
    pub product_description: String,
    pub production_date: String,
    pub quantity_produced: f64,
    pub insumo_qty_per_unit: f64,
    pub insumo_qty_needed: f64,
    pub observations: Option<String>,
    pub lote_number: String,
    pub status: String,
    pub status_label: String,
    pub insumo_qty_weighed: f64,
    pub pesagem_completed: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConsumptionYoYItem {
    pub year: i32,
    pub total_qty: f64,
    pub monthly_avg: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyPurchaseItem {
    pub month: String,
    pub qty: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyConsumptionItem {
    pub month: String,
    pub qty: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductSalesYoYItem {
    pub year: i32,
    pub total_products_qty: f64,
    pub monthly_avg_products: f64,
    pub total_equiv_qty: f64,
    pub monthly_avg_equiv: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductSalesBreakdownItem {
    pub year: i32,
    pub product_code: String,
    pub description: String,
    pub qty_per_unit: f64,
    pub sold_qty: f64,
    pub equiv_qty: f64,
    pub active_months: i32,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InsumoInvoiceItem {
    pub invoice_number: String,
    pub quantity: f64,
    pub unit_price: f64,
    pub total_value: f64,
    pub supplier_name: String,
    pub invoice_date: String,
    pub cfop: Option<String>,
    pub icms_value: f64,
    pub ipi_value: f64,
    pub freight_value: f64,
    pub entry_date: Option<String>,
    pub carrier_name: Option<String>,
    pub supplier_cnpj: Option<String>,
    pub payment_installments: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductDetalhesResponse {
    pub code: String,
    pub description: String,
    pub unit: String,
    pub current_stock: f64,
    pub formulation: Vec<ProductFormulationLine>,
    pub sales_yoy: Vec<SalesYoYItem>,
    pub monthly_sales: Vec<MonthlySalesItem>,
    pub recent_invoices: Vec<InsumoInvoiceItem>,
    pub last_production_date: Option<String>,
    pub last_production_qty: Option<f64>,
    pub last_lots: Vec<ProductionLote>,
    #[serde(default)]
    pub rotulagem_manual: Option<bool>,
    #[serde(default)]
    pub data_cadastro: Option<String>,
    #[serde(default)]
    pub meses_ativos: u8,
    #[serde(default)]
    pub media_12m: f64,
    #[serde(default)]
    pub media_3m: f64,
    #[serde(default)]
    pub vendas_30d: i64,
    #[serde(default)]
    pub tendencia_status: String,
    #[serde(default)]
    pub tendencia_pct: f64,
    #[serde(default)]
    pub media_vendas: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductFormulationLine {
    pub product_code: String,
    pub ingredient_code: String,
    pub description: String,
    pub quantity: f64,
    pub percentage: Option<f64>,
    pub current_stock: f64,
    pub category_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SalesYoYItem {
    pub year: i32,
    pub total_qty: f64,
    pub monthly_avg: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonthlySalesItem {
    pub month: String,
    pub qty: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProductionLote {
    pub id: String,
    pub lote_number: String,
    pub product_code: String,
    pub product_description: String,
    pub quantity: f64,
    pub date: String,
    pub status: String,
    pub fabricated_by: String,
    pub authorized_by: String,
    pub yield_error: Option<bool>,
    pub pesagem_error: Option<bool>,
    pub envase_error: Option<bool>,
    pub conferencia_error: Option<bool>,
    pub is_resolved: Option<bool>,
    pub resolution_obs: Option<String>,
    pub snap_estoque: Option<i64>,
    pub snap_producao: Option<i64>,
    pub snap_pedidos: Option<i64>,
    pub snap_efp: Option<i64>,
    pub snap_media_vendas: Option<f64>,
    pub snap_duracao_meses: Option<f64>,
    pub snap_status: Option<String>,
    pub snap_status_label: Option<String>,
    pub snap_producao_recomendada: Option<i64>,
    pub snap_estoque_ideal_qtd: Option<f64>,
    pub snap_demanda_ajustada: Option<f64>,
    pub observacoes: Option<String>,
    pub custom_status: Option<String>,
    pub is_terceirizado: Option<bool>,
    pub data_previsao: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LoteErrorResolution {
    pub lote_number: String,
    pub is_resolved: bool,
    pub resolved_by: Option<String>,
    pub resolved_at: Option<String>,
    pub observations: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KitAssemblyOrder {
    pub id: i64,
    pub order_number: String,
    pub kit_product_code: String,
    pub kit_product_description: String,
    pub quantity: f64,
    pub status: String,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub assembled_by: Option<String>,
    pub checked_by: Option<String>,
    pub observations: Option<String>,
    pub erp_launched: i32,
    pub components_lotes: Option<String>,
    pub quantity_assembled: Option<f64>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CreateKitOrderRequest {
    pub order_number: String,
    pub kit_product_code: String,
    pub kit_product_description: String,
    pub quantity: f64,
    pub status: Option<String>,
    pub assembled_by: Option<String>,
    pub checked_by: Option<String>,
    pub observations: Option<String>,
    pub components_lotes: Option<String>,
    pub quantity_assembled: Option<f64>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateKitOrderRequest {
    pub order_number: Option<String>,
    pub quantity: Option<f64>,
    pub status: Option<String>,
    pub completed_at: Option<String>,
    pub assembled_by: Option<String>,
    pub checked_by: Option<String>,
    pub observations: Option<String>,
    pub erp_launched: Option<i32>,
    pub components_lotes: Option<String>,
    pub quantity_assembled: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ViraComposicaoRow {
    pub de_produto_codigo: String,
    pub de_produto_descricao: String,
    pub para_produto_codigo: String,
    pub para_produto_descricao: String,
    pub quantidade: f64,
    /// A venda do destino baixa a origem no planejamento (troca fixa, ex.: Natum 5 L vendido como Liss Shine 5 L).
    #[serde(default)]
    pub baixa_origem_na_venda: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NewViraComposicao {
    pub de_produto_codigo: String,
    pub para_produto_codigo: String,
    pub quantidade: f64,
    /// Ausente = mantém o valor já gravado do par.
    #[serde(default)]
    pub baixa_origem_na_venda: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ViraOrder {
    pub id: i64,
    pub order_number: String,
    pub de_produto_codigo: String,
    pub de_produto_descricao: String,
    pub para_produto_codigo: String,
    pub para_produto_descricao: String,
    pub quantity: f64,
    pub status: String,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub assembled_by: Option<String>,
    pub checked_by: Option<String>,
    pub observations: Option<String>,
    pub erp_launched: i32,
    pub quantity_assembled: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub packaging_deductions: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub motivo: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CreateViraOrderRequest {
    pub order_number: String,
    pub de_produto_codigo: String,
    pub para_produto_codigo: String,
    pub quantity: f64,
    pub status: Option<String>,
    pub assembled_by: Option<String>,
    pub checked_by: Option<String>,
    pub observations: Option<String>,
    pub quantity_assembled: Option<f64>,
    pub packaging_deductions: Option<String>,
    pub motivo: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateViraOrderRequest {
    pub status: Option<String>,
    pub completed_at: Option<String>,
    pub assembled_by: Option<String>,
    pub checked_by: Option<String>,
    pub observations: Option<String>,
    pub erp_launched: Option<i32>,
    pub quantity_assembled: Option<f64>,
    pub packaging_deductions: Option<String>,
    pub motivo: Option<String>,
}


