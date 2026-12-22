use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Estrutura {
    pub id: String,
    pub nome: String,
    pub descricao: Option<String>,
    pub galpao: String,
    pub zona: String,
    pub linhas_permitidas: Vec<String>,
    pub estrado_largura_cm: f64,
    pub estrado_comprimento_cm: f64,
    pub folga_largura_palete_cm: f64,
    #[serde(default = "default_picking_min_caixas")]
    pub picking_min_caixas: i32,
    #[serde(default = "default_teto_caixas_sku")]
    pub teto_caixas_sku: i32,
    pub ordem: i32,
    pub ativo: bool,
    pub total_posicoes: usize,
    pub posicoes_ocupadas: usize,
    pub ocupacao_media_pct: f64,
    #[serde(default)]
    pub posicoes_altura_nao_medida: usize,
}

fn default_picking_min_caixas() -> i32 {
    1
}

fn default_teto_caixas_sku() -> i32 {
    240
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Posicao {
    pub id: String,
    pub estrutura_id: String,
    pub codigo: String,
    pub coluna: String,
    pub coluna_ordem: i32,
    pub nivel: i32,
    pub andar: i32,
    pub lado: i32,
    pub papel: String,
    pub largura_cm: f64,
    pub comprimento_cm: f64,
    pub altura_cm: f64,
    pub ativo: bool,
    pub observacoes: Option<String>,
    pub tipo_ocupacao: String,
    pub ocupacao_manual_pct: Option<f64>,
    pub etiqueta_livre: Option<String>,
    pub reserva_motivo: Option<String>,
    pub reserva_ate: Option<String>,
    pub compartilhado_fracionado: bool,
    #[serde(default)]
    pub altura_medida: bool,
    #[serde(default)]
    pub linhas_permitidas: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Caixa {
    pub id: String,
    pub codigo: String,
    pub nome: String,
    pub altura_cm: f64,
    pub comprimento_cm: f64,
    pub largura_cm: f64,
    pub empilhamento_max: i32,
    pub insumo_erp_codigo: Option<String>,
    pub pode_girar: bool,
    pub peso_bruto_kg: Option<f64>,
    #[serde(default)]
    pub peso_tara_kg: Option<f64>,
    pub ativo: bool,
    pub observacoes: Option<String>,
    #[serde(default)]
    pub cadastro_incompleto: bool,
    #[serde(default)]
    pub campos_pendentes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Atacadista {
    pub id: String,
    pub nome_exibicao: String,
    pub termo_busca: String,
    pub cliente_codigo: Option<i32>,
    pub ativo: bool,
    pub pedidos_encontrados: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlocacaoItemView {
    pub id: String,
    pub posicao_id: String,
    pub posicao_codigo: String,
    pub estrutura_id: String,
    pub papel: String,
    pub andar: i32,
    pub nivel: i32,
    pub produto_codigo: String,
    pub produto_descricao: String,
    pub linha_prefix: String,
    pub nome_linha: String,
    pub fileiras_largura: i32,
    pub camadas_altura: i32,
    pub fixado: bool,
    pub observacoes: Option<String>,
    pub caixa_id: Option<String>,
    pub caixa_codigo: Option<String>,
    pub caixa_altura_cm: Option<f64>,
    pub caixa_comprimento_cm: Option<f64>,
    pub caixa_largura_cm: Option<f64>,
    pub caixas_comprimento: i32,
    pub max_camadas: i32,
    pub total_caixas: i32,
    pub qtde_cx: Option<i32>,
    pub total_unidades: i32,
    pub largura_ocupada_cm: f64,
    pub altura_ocupada_cm: f64,
    pub altura_vao_cm: f64,
    pub estouro_altura: bool,
    pub cobertura_meses: Option<f64>,
    pub peso_estimado_kg: Option<f64>,
    pub orientacao_modo: String,
    pub orientacao_efetiva: String,
    #[serde(default)]
    pub modo_pedido: String,
    #[serde(default)]
    pub modo_aplicado: String,
    #[serde(default)]
    pub motivo_aplicacao: String,
    #[serde(default)]
    pub estabilidade_status: String,
    pub empilhado_sobre: Option<String>,
    pub z_base_cm: f64,
    pub volume_ocupado_m3: f64,
    pub amarrado: bool,
    pub apoio_pct: Option<f64>,
    pub alerta_estabilidade: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PosicaoComItens {
    #[serde(flatten)]
    pub posicao: Posicao,
    pub itens: Vec<AlocacaoItemView>,
    pub lotes: Vec<AlocacaoLoteView>,
    pub largura_ocupada_cm: f64,
    pub largura_livre_cm: f64,
    pub ocupacao_pct: f64,
    pub tem_estouro: bool,
    pub total_caixas: i32,
    pub total_unidades: i32,
    pub peso_carga_kg: f64,
    pub peso_total_com_palete_kg: f64,
    pub cota_base_cm: f64,
    pub acesso_equipamento: String,
    pub volume_vao_m3: f64,
    pub volume_ocupado_m3: f64,
    pub cubagem_pct: f64,
    pub area_ocupada_pct: f64,
    pub estabilidade_status: String,
    pub estabilidade_resumo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProdutoDimensao {
    pub codigo: String,
    pub descricao: String,
    pub codigo_barras: Option<String>,
    pub linha_prefix: String,
    pub nome_linha: String,
    pub linha_principal: Option<String>,
    pub situacao: String,
    pub tipo: String,
    pub familia: Option<String>,
    pub incluir_abc_override: Option<bool>,
    pub incluir_abc_efetivo: bool,
    pub motivo_fora_abc: Option<String>,
    pub atendimento: String,
    pub eh_kit: bool,
    pub eh_coloracao: bool,
    pub grupo_alocacao: String,
    pub grupo_alocacao_nome: String,
    pub estoque_atual: f64,
    pub estoque_caixas: Option<i32>,
    pub qtde_cx_erp: Option<i32>,
    pub qtde_cx_efetiva: Option<i32>,
    pub qtde_cx_origem: String,
    pub caixa_id: Option<String>,
    pub caixa_codigo: Option<String>,
    pub caixa_nome: Option<String>,
    pub caixa_origem: String,
    pub caixa_altura_cm: Option<f64>,
    pub caixa_comprimento_cm: Option<f64>,
    pub caixa_largura_cm: Option<f64>,
    pub empilhamento_max: Option<i32>,
    pub peso_unitario_kg: Option<f64>,
    pub peso_caixa_estimado_kg: Option<f64>,
    pub classe_empilhamento: String,
    pub insumo_caixa_erp: Option<String>,
    pub insumo_caixa_erp_desc: Option<String>,
    pub camadas_override: Option<i32>,
    pub vendas_varejo: f64,
    pub media_varejo: f64,
    pub vendas_atacado: f64,
    pub media_atacado: f64,
    pub vendas_total: f64,
    pub media_total: f64,
    pub percentual_abc: f64,
    pub acumulado_abc: f64,
    pub curva_abc: String,
    pub meta_meses_efetiva: f64,
    pub caixas_necessarias_picking: i32,
    pub caixas_necessarias_pulmao: i32,
    pub caixas_necessarias_total: i32,
    pub alocacoes: Vec<AlocacaoItemView>,
    pub enderecos_picking: Vec<String>,
    pub enderecos_pulmao: Vec<String>,
    pub total_caixas_alocadas: i32,
    pub total_unidades_alocadas: i32,
    pub cobertura_meses_alocada: Option<f64>,
    pub situacao_alocacao: String,
    pub op_pendente_unidades: i32,
    pub op_pendente_caixas: i32,
    pub op_pendente_lotes: usize,
    pub op_proxima_etapa: Option<String>,
    #[serde(default)]
    pub vendas_abertas_unidades: i32,
    #[serde(default)]
    pub vendas_abertas_caixas: i32,
    #[serde(default)]
    pub saldo_projetado_unidades: i32,
    #[serde(default)]
    pub caixas_alvo_estoque: i32,
    #[serde(default)]
    pub enderecos_picking_global: Vec<String>,
    #[serde(default)]
    pub enderecos_pulmao_global: Vec<String>,
    #[serde(default)]
    pub estruturas_alocadas: Vec<String>,
    #[serde(default)]
    pub total_caixas_alocadas_global: i32,
    #[serde(default)]
    pub total_unidades_alocadas_global: i32,
    #[serde(default = "default_true")]
    pub tem_estrutura_liberada: bool,
    #[serde(default)]
    pub sugestao_caixa_id: Option<String>,
    #[serde(default)]
    pub sugestao_caixa_codigo: Option<String>,
    #[serde(default)]
    pub sugestao_insumo_erp: Option<String>,
    #[serde(default)]
    pub motivo_sugestao_caixa: Option<String>,
    #[serde(default)]
    pub frequencia_pedidos_mes: f64,
    #[serde(default)]
    pub demanda_pico_p85_mes: f64,
    #[serde(default)]
    pub estabilidade_picking: String,
    #[serde(default)]
    pub afinidade_top: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InsumoCaixaErpNaoVinculado {
    pub ingredient_code: String,
    pub description: String,
    pub qtd_produtos: i64,
    pub exemplos_produtos: Vec<String>,
    #[serde(default)]
    pub largura_cm: Option<f64>,
    #[serde(default)]
    pub altura_cm: Option<f64>,
    #[serde(default)]
    pub comprimento_cm: Option<f64>,
    #[serde(default)]
    pub peso_tara_kg: Option<f64>,
    #[serde(default)]
    pub origem_deteccao: String,
    #[serde(default)]
    pub registrada_no_nexus: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinhaSemEstruturaResumo {
    pub linha_prefix: String,
    pub nome_linha: String,
    pub produtos_ativos_count: usize,
    pub ops_chegando_count: usize,
    pub exemplos_produtos: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PainelResumo {
    pub total_produtos: usize,
    pub alocados: usize,
    pub sem_endereco: usize,
    #[serde(default)]
    pub alocados_outra_estrutura: usize,
    #[serde(default)]
    pub linha_sem_estrutura: usize,
    pub sem_caixa: usize,
    #[serde(default)]
    pub sem_caixa_acabados_kits: usize,
    #[serde(default)]
    pub sem_caixa_apoio: usize,
    pub sem_qtde_cx: usize,
    pub estoque_acima_capacidade: usize,
    #[serde(default)]
    pub produtos_sem_estoque_alocados: usize,
    #[serde(default)]
    pub caixas_incompletas_count: usize,
    #[serde(default)]
    pub caixas_erp_nao_cadastradas_count: usize,
    #[serde(default)]
    pub vaos_altura_nao_medida_count: usize,
    #[serde(default)]
    pub linhas_sem_estrutura: Vec<LinhaSemEstruturaResumo>,
    pub total_posicoes: usize,
    pub posicoes_ocupadas: usize,
    pub ocupacao_media_pct: f64,
    pub ops_chegando_count: usize,
    pub ops_com_alerta_espaco: usize,
    pub lotes_alocados_count: usize,
    pub alertas_fefo_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PainelAlocacaoResponse {
    pub janela_meses: i32,
    pub meta_meses: f64,
    pub usar_meta_linha: bool,
    pub estrutura_ativa_id: String,
    pub estruturas: Vec<Estrutura>,
    pub posicoes: Vec<PosicaoComItens>,
    pub caixas: Vec<Caixa>,
    pub atacadistas: Vec<Atacadista>,
    pub produtos: Vec<ProdutoDimensao>,
    pub insumos_caixa_erp: Vec<InsumoCaixaErpNaoVinculado>,
    pub resumo: PainelResumo,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PainelQuery {
    pub estrutura_id: Option<String>,
    pub janela_meses: Option<i32>,
    pub meta_meses: Option<f64>,
    pub usar_meta_linha: Option<bool>,
    pub incluir_inativos: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientesSugestaoQuery {
    pub search: Option<String>,
    pub janela_meses: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClienteSugestao {
    pub codigo: Option<i32>,
    pub nome: String,
    pub pedidos: i64,
    pub unidades: i64,
    pub ja_atacadista: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EstruturaInput {
    pub nome: String,
    pub descricao: Option<String>,
    pub galpao: Option<String>,
    pub zona: Option<String>,
    pub linhas_permitidas: Option<Vec<String>>,
    pub estrado_largura_cm: Option<f64>,
    pub estrado_comprimento_cm: Option<f64>,
    pub folga_largura_palete_cm: Option<f64>,
    #[serde(default)]
    pub picking_min_caixas: Option<i32>,
    #[serde(default)]
    pub teto_caixas_sku: Option<i32>,
    pub ordem: Option<i32>,
    pub ativo: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AndarConfigInput {
    pub andar: i32,
    pub altura_cm: f64,
    pub papel: String,
    pub lados: Option<i32>,
    #[serde(default)]
    pub altura_medida: Option<bool>,
    #[serde(default)]
    pub linhas_permitidas: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GerarGradeInput {
    pub colunas: Vec<String>,
    pub andares: Vec<AndarConfigInput>,
    pub largura_cm: Option<f64>,
    pub comprimento_cm: Option<f64>,
    pub substituir_nao_fixadas: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PosicaoUpdateInput {
    pub altura_cm: Option<f64>,
    pub largura_cm: Option<f64>,
    pub comprimento_cm: Option<f64>,
    pub papel: Option<String>,
    pub ativo: Option<bool>,
    pub observacoes: Option<String>,
    pub aplicar_ao_andar: Option<bool>,
    pub tipo_ocupacao: Option<String>,
    pub ocupacao_manual_pct: Option<f64>,
    pub etiqueta_livre: Option<String>,
    pub reserva_motivo: Option<String>,
    pub reserva_ate: Option<String>,
    pub compartilhado_fracionado: Option<bool>,
    #[serde(default)]
    pub altura_medida: Option<bool>,
    #[serde(default)]
    pub linhas_permitidas: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaixaInput {
    pub codigo: String,
    pub nome: String,
    pub altura_cm: f64,
    pub comprimento_cm: f64,
    pub largura_cm: f64,
    pub empilhamento_max: Option<i32>,
    pub insumo_erp_codigo: Option<String>,
    pub pode_girar: Option<bool>,
    pub peso_bruto_kg: Option<f64>,
    #[serde(default)]
    pub peso_tara_kg: Option<f64>,
    pub ativo: Option<bool>,
    pub observacoes: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProdutoCaixaInput {
    pub caixa_id: Option<String>,
    pub qtde_cx_manual: Option<i32>,
    pub camadas_override: Option<i32>,
    pub observacoes: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtacadistaInput {
    pub nome_exibicao: String,
    pub termo_busca: String,
    pub cliente_codigo: Option<i32>,
    pub ativo: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlocacaoUpsertInput {
    pub posicao_id: String,
    pub produto_codigo: String,
    pub fileiras_largura: i32,
    pub camadas_altura: i32,
    pub fixado: Option<bool>,
    pub observacoes: Option<String>,
    pub orientacao_modo: Option<String>,
    pub empilhado_sobre: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SugerirInput {
    pub estrutura_id: Option<String>,
    pub janela_meses: Option<i32>,
    pub meta_meses: Option<f64>,
    pub usar_meta_linha: Option<bool>,
    pub linha_prefix: Option<String>,
    pub incluir_saindo_de_linha: Option<bool>,
    pub manter_fixados: Option<bool>,
    pub limpar_nao_fixados: Option<bool>,
    pub considerar_ops_chegando: Option<bool>,
    #[serde(default)]
    pub picking_min_caixas: Option<i32>,
    #[serde(default)]
    pub teto_caixas_sku: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SugestaoProposta {
    pub produto_codigo: String,
    pub produto_descricao: String,
    pub curva_abc: String,
    pub linha_prefix: String,
    pub posicao_id: String,
    pub posicao_codigo: String,
    pub papel: String,
    pub acesso_equipamento: String,
    pub motivo_escolha: String,
    pub fileiras_largura: i32,
    #[serde(default)]
    pub caixas_comprimento: i32,
    pub camadas_altura: i32,
    pub total_caixas: i32,
    pub total_unidades: i32,
    pub largura_ocupada_cm: f64,
    pub orientacao_modo: String,
    #[serde(default)]
    pub modo_pedido: String,
    #[serde(default)]
    pub modo_aplicado: String,
    #[serde(default)]
    pub motivo_aplicacao: String,
    #[serde(default)]
    pub estabilidade_status: String,
    #[serde(default)]
    pub apoio_pct: Option<f64>,
    pub empilhado_sobre: Option<String>,
    pub amarrado: bool,
    pub volume_ocupado_m3: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SugestaoNaoAlocado {
    pub produto_codigo: String,
    pub produto_descricao: String,
    pub curva_abc: String,
    pub motivo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SugestaoResumo {
    pub estrutura_id: String,
    pub removidas_count: usize,
    pub propostas_count: usize,
    pub produtos_alocados: usize,
    pub posicoes_usadas: usize,
    pub nao_alocados_count: usize,
    pub ocupacao_media_pct: f64,
    pub propostas_manual_count: usize,
    pub propostas_empilhadeira_count: usize,
    pub produtos_com_op_cobertos: usize,
    pub cubagem_media_pct: f64,
    pub paletes_amarrados_count: usize,
    pub itens_empilhados_mistos_count: usize,
    pub itens_so_atacado_no_pulmao: usize,
    pub folga_largura_palete_cm: f64,
    #[serde(default)]
    pub itens_amarrados_count: usize,
    #[serde(default)]
    pub itens_girados_count: usize,
    #[serde(default)]
    pub itens_alinhados_count: usize,
    #[serde(default)]
    pub motivos_orientacao: std::collections::BTreeMap<String, usize>,
    #[serde(default)]
    pub itens_pulmao_zerados_sem_estoque: usize,
    #[serde(default = "default_picking_min_caixas")]
    pub picking_min_caixas: i32,
    #[serde(default = "default_teto_caixas_sku")]
    pub teto_caixas_sku: i32,
    #[serde(default)]
    pub pickings_mantidos_estaveis: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpsChegandoQuery {
    pub estrutura_id: Option<String>,
    pub etapa: Option<String>,
    pub apenas_alertas: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpChegandoItem {
    pub lote_number: String,
    pub status_erp: String,
    pub etapa: String,
    pub etapa_ordem: i32,
    pub produto_codigo: String,
    pub produto_descricao: String,
    pub grupo_alocacao: String,
    pub grupo_alocacao_nome: String,
    pub quantidade_kg: f64,
    pub unidades_estimadas: i32,
    pub caixas_chegando: i32,
    pub qtde_cx_efetiva: Option<i32>,
    pub estoque_caixas: Option<i32>,
    pub capacidade_alocada_caixas: i32,
    pub deficit_caixas: i32,
    pub situacao_espaco: String,
    pub enderecos_picking: Vec<String>,
    pub enderecos_pulmao: Vec<String>,
    #[serde(default)]
    pub estruturas_alocadas: Vec<String>,
    #[serde(default)]
    pub alocado_em_outra_estrutura: bool,
    #[serde(default = "default_true")]
    pub tem_estrutura_liberada: bool,
    #[serde(default)]
    pub enderecos_outras_estruturas: Vec<String>,
    pub data_lote: Option<String>,
    pub data_previsao: Option<String>,
    pub motivo_espera: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpsChegandoResumo {
    pub total_ops: usize,
    pub em_envase_rotulagem: usize,
    pub liberado_envase: usize,
    pub produzido: usize,
    #[serde(default)]
    pub planejado_quadro: usize,
    #[serde(default)]
    pub montagem_kits: usize,
    pub sem_endereco: usize,
    #[serde(default)]
    pub alocado_outra_estrutura: usize,
    #[serde(default)]
    pub linha_sem_estrutura: usize,
    pub falta_espaco: usize,
    pub total_caixas_chegando: i32,
    #[serde(default)]
    pub linhas_sem_estrutura: Vec<LinhaSemEstruturaResumo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpsChegandoResponse {
    pub estrutura_ativa_id: String,
    pub resumo: OpsChegandoResumo,
    pub itens: Vec<OpChegandoItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlocacaoLoteView {
    pub id: String,
    pub posicao_id: String,
    pub posicao_codigo: String,
    #[serde(default)]
    pub estrutura_id: String,
    pub papel: String,
    pub andar: i32,
    pub produto_codigo: String,
    pub produto_descricao: String,
    pub lote: String,
    pub caixas: i32,
    pub data_fabricacao: Option<String>,
    pub data_validade: Option<String>,
    pub dias_para_vencer: Option<i64>,
    pub status_validade: String,
    pub observacoes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoteErpSugestao {
    pub lote: String,
    pub data_fabricacao: Option<String>,
    pub data_validade_sugerida: Option<String>,
    pub quantidade_kg: Option<f64>,
    pub unidades: Option<f64>,
    pub resultado: Option<String>,
    pub status_erp: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalvarLotePosicaoInput {
    pub posicao_id: String,
    pub produto_codigo: String,
    pub lote: String,
    pub caixas: i32,
    pub data_fabricacao: Option<String>,
    pub data_validade: Option<String>,
    pub observacoes: Option<String>,
    pub garantir_alocacao: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoverLoteInput {
    pub lote_id: String,
    pub destino_posicao_id: String,
    pub caixas: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReposicaoFefoQuery {
    pub estrutura_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TarefaReposicaoFefo {
    pub tipo: String,
    pub prioridade: i32,
    pub produto_codigo: String,
    pub produto_descricao: String,
    pub lote_id: String,
    pub lote: String,
    pub data_validade: Option<String>,
    pub dias_para_vencer: Option<i64>,
    pub origem_posicao_id: String,
    pub origem_posicao_codigo: String,
    pub destino_posicao_id: String,
    pub destino_posicao_codigo: String,
    pub caixas_disponiveis: i32,
    pub caixas_sugeridas: i32,
    pub motivo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReposicaoFefoResumo {
    pub total_lotes: usize,
    pub total_caixas_em_lotes: i32,
    pub vencidos: usize,
    pub criticos_90d: usize,
    pub atencao_180d: usize,
    pub violacoes_fefo: usize,
    pub reposicoes_pendentes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReposicaoFefoResponse {
    pub estrutura_ativa_id: String,
    pub resumo: ReposicaoFefoResumo,
    pub tarefas: Vec<TarefaReposicaoFefo>,
    pub lotes_validade: Vec<AlocacaoLoteView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SugestaoResultado {
    pub propostas: Vec<SugestaoProposta>,
    pub nao_alocados: Vec<SugestaoNaoAlocado>,
    pub resumo: SugestaoResumo,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoverAlocacaoInput {
    pub alocacao_id: String,
    pub destino_posicao_id: String,
    #[serde(default)]
    pub copiar: bool,
    pub fileiras_largura: Option<i32>,
    pub camadas_altura: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProdutoCaixaLoteInput {
    pub produto_codigos: Vec<String>,
    pub caixa_id: Option<String>,
    #[serde(default)]
    pub limpar_caixa: bool,
    pub qtde_cx_manual: Option<i32>,
    #[serde(default)]
    pub limpar_qtde_cx: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AbcElegibilidadeLoteInput {
    pub produto_codigos: Vec<String>,
    pub incluir_abc: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportarMapaItemInput {
    pub posicao_codigo: String,
    pub produto_codigo: String,
    pub fileiras_largura: i32,
    pub camadas_altura: Option<i32>,
    #[serde(default = "default_true")]
    pub fixado: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportarMapaLoteInput {
    pub estrutura_id: String,
    #[serde(default)]
    pub substituir_estrutura: bool,
    pub itens: Vec<ImportarMapaItemInput>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertasQuery {
    pub estrutura_id: Option<String>,
    pub tipo: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertaAlocacaoItem {
    pub tipo: String,
    pub severidade: String,
    pub estrutura_id: Option<String>,
    pub estrutura_nome: Option<String>,
    pub posicao_id: Option<String>,
    pub posicao_codigo: Option<String>,
    pub produto_codigo: Option<String>,
    pub produto_descricao: Option<String>,
    pub lote: Option<String>,
    pub titulo: String,
    pub detalhe: String,
    pub sugestao: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertasAlocacaoResumo {
    pub total: usize,
    pub vao_sem_estoque: usize,
    pub caixa_incompleta: usize,
    pub produto_sem_caixa: usize,
    pub caixa_erp_nao_cadastrada: usize,
    pub amarracao_nao_aplicada: usize,
    pub op_sem_endereco: usize,
    pub linha_sem_estrutura: usize,
    pub op_falta_espaco: usize,
    pub lote_fora_fefo: usize,
    pub altura_nao_medida: usize,
    #[serde(default)]
    pub vao_fora_medicao_real: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertasAlocacaoResponse {
    pub estrutura_filtro_id: Option<String>,
    pub resumo: AlertasAlocacaoResumo,
    pub itens: Vec<AlertaAlocacaoItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricoQuery {
    pub estrutura_id: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoricoAlocacaoItem {
    pub id: String,
    pub estrutura_id: String,
    pub estrutura_nome: String,
    pub tipo_operacao: String,
    pub usuario_id: Option<String>,
    pub usuario_nome: String,
    pub created_at: String,
    pub parametros: serde_json::Value,
    pub antes_count: usize,
    pub depois_count: usize,
    pub resumo: serde_json::Value,
    pub motivos_amostra: Vec<String>,
    pub desfeito_em: Option<String>,
    pub desfeito_por: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesfazerOrganizacaoInput {
    pub estrutura_id: Option<String>,
    pub historico_id: Option<String>,
}

fn validar_texto_obrigatorio(valor: &str, max_chars: usize, msg_vazio: &str, msg_longo: &str) -> Result<(), crate::core::acao::ErroApi> {
    let t = valor.trim();
    if t.is_empty() {
        return Err(crate::core::acao::ErroApi::invalido(msg_vazio));
    }
    if t.chars().count() > max_chars {
        return Err(crate::core::acao::ErroApi::invalido(msg_longo));
    }
    Ok(())
}

fn validar_f64_faixa(v: f64, min: f64, max: f64, msg: &str) -> Result<(), crate::core::acao::ErroApi> {
    if !v.is_finite() || v < min || v > max {
        return Err(crate::core::acao::ErroApi::invalido(msg));
    }
    Ok(())
}

fn validar_i32_faixa(v: i32, min: i32, max: i32, msg: &str) -> Result<(), crate::core::acao::ErroApi> {
    if v < min || v > max {
        return Err(crate::core::acao::ErroApi::invalido(msg));
    }
    Ok(())
}

impl PainelQuery {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(j) = self.janela_meses {
            validar_i32_faixa(j, 1, 120, "Janela de vendas deve estar entre 1 e 120 meses.")?;
        }
        if let Some(m) = self.meta_meses {
            if !m.is_finite() || m <= 0.0 || m > 120.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Meta de cobertura (meses) deve ser finita, positiva e até 120.",
                ));
            }
        }
        Ok(())
    }
}

impl ClientesSugestaoQuery {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(j) = self.janela_meses {
            validar_i32_faixa(j, 1, 120, "Janela de vendas deve estar entre 1 e 120 meses.")?;
        }
        Ok(())
    }
}

impl EstruturaInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.nome,
            200,
            "Informe o nome da estrutura.",
            "Nome da estrutura excede o limite de 200 caracteres.",
        )?;
        if let Some(l) = self.estrado_largura_cm {
            if !l.is_finite() || l <= 0.0 || l > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Largura do estrado deve ser positiva e até 5000 cm.",
                ));
            }
        }
        if let Some(c) = self.estrado_comprimento_cm {
            if !c.is_finite() || c <= 0.0 || c > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Comprimento do estrado deve ser positivo e até 5000 cm.",
                ));
            }
        }
        if let Some(f) = self.folga_largura_palete_cm {
            validar_f64_faixa(
                f,
                0.0,
                100.0,
                "Folga de largura do palete deve estar entre 0 e 100 cm.",
            )?;
        }
        if let Some(p) = self.picking_min_caixas {
            validar_i32_faixa(p, 0, 500, "Mínimo de caixas no picking deve estar entre 0 e 500.")?;
        }
        if let Some(t) = self.teto_caixas_sku {
            validar_i32_faixa(t, 1, 50_000, "Teto de caixas por SKU deve estar entre 1 e 50000.")?;
        }
        Ok(())
    }
}

impl GerarGradeInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if self.colunas.len() > 200 {
            return Err(crate::core::acao::ErroApi::invalido(
                "Limite máximo de 200 colunas por grade.",
            ));
        }
        if self.andares.len() > 50 {
            return Err(crate::core::acao::ErroApi::invalido(
                "Limite máximo de 50 andares por grade.",
            ));
        }
        for a in &self.andares {
            validar_i32_faixa(a.andar, 1, 50, "Número do andar deve estar entre 1 e 50.")?;
            if !a.altura_cm.is_finite() || a.altura_cm <= 0.0 || a.altura_cm > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Altura do andar deve ser positiva e até 5000 cm.",
                ));
            }
            if let Some(lados) = a.lados {
                validar_i32_faixa(lados, 1, 2, "Quantidade de lados do andar deve ser 1 ou 2.")?;
            }
        }
        if let Some(l) = self.largura_cm {
            if !l.is_finite() || l <= 0.0 || l > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Largura da posição deve ser positiva e até 5000 cm.",
                ));
            }
        }
        if let Some(c) = self.comprimento_cm {
            if !c.is_finite() || c <= 0.0 || c > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Comprimento da posição deve ser positivo e até 5000 cm.",
                ));
            }
        }
        Ok(())
    }
}

impl PosicaoUpdateInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(a) = self.altura_cm {
            if !a.is_finite() || a <= 0.0 || a > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Altura do vão deve ser positiva e até 5000 cm.",
                ));
            }
        }
        if let Some(l) = self.largura_cm {
            if !l.is_finite() || l <= 0.0 || l > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Largura do vão deve ser positiva e até 5000 cm.",
                ));
            }
        }
        if let Some(c) = self.comprimento_cm {
            if !c.is_finite() || c <= 0.0 || c > 5000.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Comprimento do vão deve ser positivo e até 5000 cm.",
                ));
            }
        }
        if let Some(pct) = self.ocupacao_manual_pct {
            validar_f64_faixa(pct, 0.0, 100.0, "Ocupação estimada deve estar entre 0% e 100%.")?;
        }
        Ok(())
    }
}

impl CaixaInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.codigo,
            120,
            "Informe o código da caixa.",
            "Código da caixa excede o limite de 120 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.nome,
            200,
            "Informe o nome da caixa.",
            "Nome da caixa excede o limite de 200 caracteres.",
        )?;
        if !self.altura_cm.is_finite()
            || !self.comprimento_cm.is_finite()
            || !self.largura_cm.is_finite()
            || !(0.5..=250.0).contains(&self.altura_cm)
            || !(0.5..=250.0).contains(&self.comprimento_cm)
            || !(0.5..=250.0).contains(&self.largura_cm)
        {
            return Err(crate::core::acao::ErroApi::invalido(
                "Altura, comprimento e largura da caixa devem estar entre 0,5 cm e 250 cm.",
            ));
        }
        if let Some(emp) = self.empilhamento_max {
            validar_i32_faixa(emp, 1, 200, "Empilhamento máximo deve estar entre 1 e 200.")?;
        }
        if let Some(p) = self.peso_bruto_kg {
            validar_f64_faixa(p, 0.0, 10_000.0, "Peso bruto (kg) deve estar entre 0 e 10000 kg.")?;
        }
        if let Some(t) = self.peso_tara_kg {
            validar_f64_faixa(t, 0.0, 10_000.0, "Tara da caixa (kg) deve estar entre 0 e 10000 kg.")?;
        }
        Ok(())
    }
}

impl ProdutoCaixaInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(q) = self.qtde_cx_manual {
            validar_i32_faixa(q, 1, 100_000, "Qtde/caixa manual deve estar entre 1 e 100000.")?;
        }
        if let Some(c) = self.camadas_override {
            validar_i32_faixa(c, 1, 100, "Camadas por pilha deve estar entre 1 e 100.")?;
        }
        Ok(())
    }
}

impl AtacadistaInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.nome_exibicao,
            200,
            "Informe o nome do cliente atacadista.",
            "Nome do cliente atacadista excede o limite de 200 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.termo_busca,
            200,
            "Informe o termo de busca (como aparece no ERP).",
            "Termo de busca excede o limite de 200 caracteres.",
        )?;
        if let Some(cod) = self.cliente_codigo {
            if cod <= 0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Código do cliente deve ser positivo.",
                ));
            }
        }
        Ok(())
    }
}

impl AlocacaoUpsertInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.posicao_id,
            120,
            "Informe a posição.",
            "Identificador da posição excede o limite de 120 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.produto_codigo,
            120,
            "Informe o produto.",
            "Código do produto excede o limite de 120 caracteres.",
        )?;
        validar_i32_faixa(
            self.fileiras_largura,
            1,
            500,
            "Fileiras na largura devem estar entre 1 e 500.",
        )?;
        validar_i32_faixa(
            self.camadas_altura,
            1,
            100,
            "Camadas na altura devem estar entre 1 e 100.",
        )?;
        Ok(())
    }
}

impl SugerirInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(j) = self.janela_meses {
            validar_i32_faixa(j, 1, 120, "Janela de vendas deve estar entre 1 e 120 meses.")?;
        }
        if let Some(m) = self.meta_meses {
            if !m.is_finite() || m <= 0.0 || m > 120.0 {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Meta de cobertura (meses) deve ser finita, positiva e até 120.",
                ));
            }
        }
        if let Some(p) = self.picking_min_caixas {
            validar_i32_faixa(p, 0, 500, "Mínimo de caixas no picking deve estar entre 0 e 500.")?;
        }
        if let Some(t) = self.teto_caixas_sku {
            validar_i32_faixa(t, 1, 50_000, "Teto de caixas por SKU deve estar entre 1 e 50000.")?;
        }
        Ok(())
    }
}

impl MoverAlocacaoInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.alocacao_id,
            120,
            "Informe a alocação de origem.",
            "Identificador da alocação excede o limite de 120 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.destino_posicao_id,
            120,
            "Informe a posição de destino.",
            "Identificador da posição de destino excede o limite de 120 caracteres.",
        )?;
        if let Some(f) = self.fileiras_largura {
            validar_i32_faixa(f, 1, 500, "Fileiras na largura devem estar entre 1 e 500.")?;
        }
        if let Some(c) = self.camadas_altura {
            validar_i32_faixa(c, 1, 100, "Camadas na altura devem estar entre 1 e 100.")?;
        }
        Ok(())
    }
}

impl ProdutoCaixaLoteInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(q) = self.qtde_cx_manual {
            validar_i32_faixa(q, 1, 100_000, "Qtde/Cx manual deve estar entre 1 e 100000.")?;
        }
        Ok(())
    }
}

impl ImportarMapaLoteInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.estrutura_id,
            120,
            "Informe a estrutura de destino.",
            "Identificador da estrutura excede o limite de 120 caracteres.",
        )?;
        if self.itens.is_empty() || self.itens.len() > 2000 {
            return Err(crate::core::acao::ErroApi::invalido(
                "Envie entre 1 e 2000 itens para importar no mapa.",
            ));
        }
        for it in &self.itens {
            validar_i32_faixa(
                it.fileiras_largura,
                0,
                500,
                "Fileiras na largura de cada item devem estar entre 0 e 500.",
            )?;
            if let Some(c) = it.camadas_altura {
                validar_i32_faixa(c, 0, 100, "Camadas de cada item devem estar entre 0 e 100.")?;
            }
        }
        Ok(())
    }
}

impl SalvarLotePosicaoInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.posicao_id,
            120,
            "Informe o vão de destino.",
            "Identificador do vão excede o limite de 120 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.produto_codigo,
            120,
            "Informe o código do produto.",
            "Código do produto excede o limite de 120 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.lote,
            120,
            "Informe o número do lote.",
            "Número do lote excede o limite de 120 caracteres.",
        )?;
        validar_i32_faixa(
            self.caixas,
            0,
            1_000_000,
            "Quantidade de caixas do lote deve estar entre 0 e 1000000.",
        )?;
        Ok(())
    }
}

impl MoverLoteInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        validar_texto_obrigatorio(
            &self.lote_id,
            120,
            "Informe o lote de origem.",
            "Identificador do lote excede o limite de 120 caracteres.",
        )?;
        validar_texto_obrigatorio(
            &self.destino_posicao_id,
            120,
            "Informe o vão de destino.",
            "Identificador do vão de destino excede o limite de 120 caracteres.",
        )?;
        if let Some(cx) = self.caixas {
            validar_i32_faixa(
                cx,
                1,
                1_000_000,
                "Quantidade de caixas para mover deve estar entre 1 e 1000000.",
            )?;
        }
        Ok(())
    }
}

impl HistoricoQuery {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(l) = self.limit {
            if !(0..=10_000).contains(&l) {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Limite do histórico deve estar entre 0 e 10000.",
                ));
            }
        }
        Ok(())
    }
}

impl DesfazerOrganizacaoInput {
    pub fn validar(&self) -> Result<(), crate::core::acao::ErroApi> {
        if let Some(ref est) = self.estrutura_id {
            if est.trim().is_empty() {
                return Err(crate::core::acao::ErroApi::invalido(
                    "Informe a estrutura específica para desfazer.",
                ));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validacao_rejeita_nan_infinito_e_limites_absurdos_em_queries_e_inputs() {
        let q_nan = PainelQuery {
            estrutura_id: None,
            janela_meses: Some(12),
            meta_meses: Some(f64::NAN),
            usar_meta_linha: None,
            incluir_inativos: None,
        };
        assert!(q_nan.validar().is_err());

        let q_inf = PainelQuery {
            estrutura_id: None,
            janela_meses: Some(12),
            meta_meses: Some(f64::INFINITY),
            usar_meta_linha: None,
            incluir_inativos: None,
        };
        assert!(q_inf.validar().is_err());

        let q_ok = PainelQuery {
            estrutura_id: Some("TODAS".into()),
            janela_meses: Some(12),
            meta_meses: Some(2.0),
            usar_meta_linha: Some(true),
            incluir_inativos: Some(false),
        };
        assert!(q_ok.validar().is_ok());

        let sug_zero_meta = SugerirInput {
            estrutura_id: Some("est".into()),
            janela_meses: Some(12),
            meta_meses: Some(0.0),
            usar_meta_linha: None,
            linha_prefix: None,
            incluir_saindo_de_linha: None,
            manter_fixados: None,
            limpar_nao_fixados: None,
            considerar_ops_chegando: None,
            picking_min_caixas: Some(-1),
            teto_caixas_sku: None,
        };
        assert!(sug_zero_meta.validar().is_err());

        let imp_absurdo = ImportarMapaLoteInput {
            estrutura_id: "est".into(),
            substituir_estrutura: false,
            itens: vec![ImportarMapaItemInput {
                posicao_codigo: "A1".into(),
                produto_codigo: "2.11.001".into(),
                fileiras_largura: 9999,
                camadas_altura: None,
                fixado: true,
            }],
        };
        assert!(imp_absurdo.validar().is_err());

        let at_cod_zero = AtacadistaInput {
            nome_exibicao: "Cliente".into(),
            termo_busca: "CLIENTE".into(),
            cliente_codigo: Some(0),
            ativo: Some(true),
        };
        assert!(at_cod_zero.validar().is_err());

        let est_absurda = EstruturaInput {
            nome: "Est".into(),
            descricao: None,
            galpao: None,
            zona: None,
            linhas_permitidas: None,
            estrado_largura_cm: Some(100_000.0),
            estrado_comprimento_cm: None,
            folga_largura_palete_cm: None,
            picking_min_caixas: None,
            teto_caixas_sku: None,
            ordem: None,
            ativo: None,
        };
        assert!(est_absurda.validar().is_err());
    }
}
