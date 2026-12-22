export interface Estrutura {
  id: string;
  nome: string;
  descricao: string | null;
  galpao: string;
  zona: 'nobre' | 'afastado' | string;
  linhasPermitidas: string[];
  estradoLarguraCm: number;
  estradoComprimentoCm: number;
  folgaLarguraPaleteCm?: number;
  pickingMinCaixas?: number;
  tetoCaixasSku?: number;
  ordem: number;
  ativo: boolean;
  totalPosicoes: number;
  posicoesOcupadas: number;
  ocupacaoMediaPct: number;
  posicoesAlturaNaoMedida?: number;
}

export type TipoOcupacaoVao = 'padrao' | 'misto' | 'reservado';

export interface Posicao {
  id: string;
  estruturaId: string;
  codigo: string;
  coluna: string;
  colunaOrdem: number;
  nivel: number;
  andar: number;
  lado: number;
  papel: 'picking' | 'pulmao' | string;
  larguraCm: number;
  comprimentoCm: number;
  alturaCm: number;
  ativo: boolean;
  observacoes: string | null;
  tipoOcupacao?: TipoOcupacaoVao | string;
  ocupacaoManualPct?: number | null;
  etiquetaLivre?: string | null;
  reservaMotivo?: string | null;
  reservaAte?: string | null;
  compartilhadoFracionado?: boolean;
  alturaMedida?: boolean;
  linhasPermitidas?: string[];
}

export interface AtualizarPosicaoInput {
  alturaCm?: number;
  larguraCm?: number;
  comprimentoCm?: number;
  papel?: string;
  ativo?: boolean;
  observacoes?: string | null;
  aplicarAoAndar?: boolean;
  tipoOcupacao?: 'padrao' | 'misto' | 'reservado';
  ocupacaoManualPct?: number | null;
  etiquetaLivre?: string | null;
  reservaMotivo?: string | null;
  reservaAte?: string | null;
  compartilhadoFracionado?: boolean;
  alturaMedida?: boolean;
  linhasPermitidas?: string[];
}

export interface Caixa {
  id: string;
  codigo: string;
  nome: string;
  alturaCm: number;
  comprimentoCm: number;
  larguraCm: number;
  empilhamentoMax: number;
  insumoErpCodigo: string | null;
  podeGirar?: boolean;
  pesoBrutoKg?: number | null;
  pesoTaraKg?: number | null;
  ativo: boolean;
  observacoes: string | null;
  cadastroIncompleto?: boolean;
  camposPendentes?: string[];
}

export interface Atacadista {
  id: string;
  nomeExibicao: string;
  termoBusca: string;
  clienteCodigo: number | null;
  ativo: boolean;
  pedidosEncontrados: number;
}

export interface AlocacaoItemView {
  id: string;
  posicaoId: string;
  posicaoCodigo: string;
  estruturaId: string;
  papel: 'picking' | 'pulmao' | string;
  andar: number;
  nivel: number;
  produtoCodigo: string;
  produtoDescricao: string;
  linhaPrefix: string;
  nomeLinha: string;
  fileirasLargura: number;
  camadasAltura: number;
  fixado: boolean;
  observacoes: string | null;
  caixaId: string | null;
  caixaCodigo: string | null;
  caixaAlturaCm: number | null;
  caixaComprimentoCm: number | null;
  caixaLarguraCm: number | null;
  caixasComprimento: number;
  maxCamadas: number;
  totalCaixas: number;
  qtdeCx: number | null;
  totalUnidades: number;
  larguraOcupadaCm: number;
  alturaOcupadaCm: number;
  alturaVaoCm: number;
  estouroAltura: boolean;
  coberturaMeses: number | null;
  pesoEstimadoKg?: number | null;
  orientacaoModo?: 'auto' | 'normal' | 'rotacionado' | 'amarracao' | string;
  orientacaoEfetiva?: 'normal' | 'rotacionado' | 'amarracao' | string;
  modoPedido?: string;
  modoAplicado?: string;
  motivoAplicacao?: string;
  estabilidadeStatus?: string;
  empilhadoSobre?: string | null;
  zBaseCm?: number;
  volumeOcupadoM3?: number;
  amarrado?: boolean;
  apoioPct?: number | null;
  alertaEstabilidade?: string | null;
}

export interface AlocacaoLoteView {
  id: string;
  posicaoId: string;
  posicaoCodigo: string;
  estruturaId?: string;
  papel: 'picking' | 'pulmao' | string;
  andar: number;
  produtoCodigo: string;
  produtoDescricao: string;
  lote: string;
  caixas: number;
  dataFabricacao: string | null;
  dataValidade: string | null;
  diasParaVencer: number | null;
  statusValidade: 'vencido' | 'critico_90d' | 'atencao_180d' | 'ok' | 'sem_data' | string;
  observacoes: string | null;
}

export interface LoteErpSugestao {
  lote: string;
  dataFabricacao: string | null;
  dataValidadeSugerida: string | null;
  quantidadeKg: number | null;
  unidades: number | null;
  resultado: string | null;
  statusErp?: string | null;
}

export interface PosicaoComItens extends Posicao {
  itens: AlocacaoItemView[];
  lotes?: AlocacaoLoteView[];
  larguraOcupadaCm: number;
  larguraLivreCm: number;
  ocupacaoPct: number;
  temEstouro: boolean;
  totalCaixas: number;
  totalUnidades: number;
  pesoCargaKg?: number;
  pesoTotalComPaleteKg?: number;
  cotaBaseCm?: number;
  acessoEquipamento?: 'manual' | 'empilhadeira' | string;
  volumeVaoM3?: number;
  volumeOcupadoM3?: number;
  cubagemPct?: number;
  areaOcupadaPct?: number;
  estabilidadeStatus?: 'vazio' | 'amarrado' | 'coluna_estavel' | 'misto_estavel' | 'alerta' | string;
  estabilidadeResumo?: string;
}

export type SituacaoAlocacao =
  | 'ok'
  | 'sem_caixa'
  | 'sem_qtde_cx'
  | 'sem_endereco'
  | 'estoque_acima_capacidade'
  | 'estouro_vao';

export interface ProdutoDimensao {
  codigo: string;
  descricao: string;
  codigoBarras: string | null;
  linhaPrefix: string;
  nomeLinha: string;
  linhaPrincipal: string | null;
  situacao: string;
  tipo?: string;
  familia?: string | null;
  incluirAbcOverride: boolean | null;
  incluirAbcEfetivo: boolean;
  motivoForaAbc: string | null;
  atendimento: string;
  ehKit: boolean;
  ehColoracao: boolean;
  grupoAlocacao: string;
  grupoAlocacaoNome: string;
  estoqueAtual: number;
  estoqueCaixas: number | null;
  qtdeCxErp: number | null;
  qtdeCxEfetiva: number | null;
  qtdeCxOrigem: 'manual' | 'erp' | 'ausente' | string;
  caixaId: string | null;
  caixaCodigo: string | null;
  caixaNome: string | null;
  caixaOrigem: 'manual' | 'erp_formula' | 'kit_composicao' | 'ausente' | string;
  caixaAlturaCm: number | null;
  caixaComprimentoCm: number | null;
  caixaLarguraCm: number | null;
  empilhamentoMax: number | null;
  pesoUnitarioKg?: number | null;
  pesoCaixaEstimadoKg?: number | null;
  classeEmpilhamento?: 'base' | 'padrao' | 'topo' | string;
  insumoCaixaErp: string | null;
  insumoCaixaErpDesc: string | null;
  camadasOverride: number | null;
  vendasVarejo: number;
  mediaVarejo: number;
  vendasAtacado: number;
  mediaAtacado: number;
  vendasTotal: number;
  mediaTotal: number;
  percentualAbc: number;
  acumuladoAbc: number;
  curvaAbc: 'A' | 'B' | 'C' | 'FORA' | string;
  metaMesesEfetiva: number;
  caixasNecessariasPicking: number;
  caixasNecessariasPulmao: number;
  caixasNecessariasTotal: number;
  alocacoes: AlocacaoItemView[];
  enderecosPicking: string[];
  enderecosPulmao: string[];
  totalCaixasAlocadas: number;
  totalUnidadesAlocadas: number;
  coberturaMesesAlocada: number | null;
  situacaoAlocacao: SituacaoAlocacao | string;
  opPendenteUnidades?: number;
  opPendenteCaixas?: number;
  opPendenteLotes?: number;
  opProximaEtapa?: string | null;
  vendasAbertasUnidades?: number;
  vendasAbertasCaixas?: number;
  saldoProjetadoUnidades?: number;
  caixasAlvoEstoque?: number;
  enderecosPickingGlobal?: string[];
  enderecosPulmaoGlobal?: string[];
  estruturasAlocadas?: string[];
  totalCaixasAlocadasGlobal?: number;
  totalUnidadesAlocadasGlobal?: number;
  temEstruturaLiberada?: boolean;
  sugestaoCaixaId?: string | null;
  sugestaoCaixaCodigo?: string | null;
  sugestaoInsumoErp?: string | null;
  motivoSugestaoCaixa?: string | null;
  frequenciaPedidosMes?: number;
  demandaPicoP85Mes?: number;
  estabilidadePicking?: string;
  afinidadeTop?: string[];
}

export interface InsumoCaixaErpNaoVinculado {
  ingredientCode: string;
  description: string;
  qtdProdutos: number;
  exemplosProdutos: string[];
  larguraCm?: number | null;
  alturaCm?: number | null;
  comprimentoCm?: number | null;
  pesoTaraKg?: number | null;
  origemDeteccao?: string;
  registradaNoNexus?: boolean;
}

export interface LinhaSemEstruturaResumo {
  linhaPrefix: string;
  nomeLinha: string;
  produtosAtivosCount: number;
  opsChegandoCount: number;
  exemplosProdutos: string[];
}

export interface PainelResumo {
  totalProdutos: number;
  alocados: number;
  semEndereco: number;
  alocadosOutraEstrutura?: number;
  linhaSemEstrutura?: number;
  semCaixa: number;
  semCaixaAcabadosKits?: number;
  semCaixaApoio?: number;
  semQtdeCx: number;
  estoqueAcimaCapacidade: number;
  produtosSemEstoqueAlocados?: number;
  caixasIncompletasCount?: number;
  caixasErpNaoCadastradasCount?: number;
  vaosAlturaNaoMedidaCount?: number;
  linhasSemEstrutura?: LinhaSemEstruturaResumo[];
  totalPosicoes: number;
  posicoesOcupadas: number;
  ocupacaoMediaPct: number;
  opsChegandoCount?: number;
  opsComAlertaEspaco?: number;
  lotesAlocadosCount?: number;
  alertasFefoCount?: number;
}

export interface PainelAlocacaoResponse {
  janelaMeses: number;
  metaMeses: number;
  usarMetaLinha: boolean;
  estruturaAtivaId: string;
  estruturas: Estrutura[];
  posicoes: PosicaoComItens[];
  caixas: Caixa[];
  atacadistas: Atacadista[];
  produtos: ProdutoDimensao[];
  insumosCaixaErp: InsumoCaixaErpNaoVinculado[];
  resumo: PainelResumo;
}

export interface ClienteSugestao {
  codigo: number | null;
  nome: string;
  pedidos: number;
  unidades: number;
  jaAtacadista: boolean;
}

export interface SugestaoProposta {
  produtoCodigo: string;
  produtoDescricao: string;
  curvaAbc: string;
  linhaPrefix: string;
  posicaoId: string;
  posicaoCodigo: string;
  papel: string;
  acessoEquipamento?: 'manual' | 'empilhadeira' | string;
  motivoEscolha?: string;
  fileirasLargura: number;
  caixasComprimento?: number;
  camadasAltura: number;
  totalCaixas: number;
  totalUnidades: number;
  larguraOcupadaCm: number;
  orientacaoModo?: string;
  modoPedido?: string;
  modoAplicado?: string;
  motivoAplicacao?: string;
  estabilidadeStatus?: string;
  apoioPct?: number | null;
  empilhadoSobre?: string | null;
  amarrado?: boolean;
  volumeOcupadoM3?: number;
}

export interface SugestaoNaoAlocado {
  produtoCodigo: string;
  produtoDescricao: string;
  curvaAbc: string;
  motivo: string;
}

export interface SugestaoResumo {
  estruturaId: string;
  removidasCount: number;
  propostasCount: number;
  produtosAlocados: number;
  posicoesUsadas: number;
  naoAlocadosCount: number;
  ocupacaoMediaPct: number;
  propostasManualCount?: number;
  propostasEmpilhadeiraCount?: number;
  produtosComOpCobertos?: number;
  cubagemMediaPct?: number;
  paletesAmarradosCount?: number;
  itensEmpilhadosMistosCount?: number;
  itensSoAtacadoNoPulmao?: number;
  folgaLarguraPaleteCm?: number;
  itensAmarradosCount?: number;
  itensGiradosCount?: number;
  itensAlinhadosCount?: number;
  motivosOrientacao?: Record<string, number>;
  itensPulmaoZeradosSemEstoque?: number;
  pickingMinCaixas?: number;
  tetoCaixasSku?: number;
  pickingsMantidosEstaveis?: number;
}

export interface OpChegandoItem {
  loteNumber: string;
  statusErp?: string;
  etapa: string;
  etapaOrdem: number;
  produtoCodigo: string;
  produtoDescricao: string;
  grupoAlocacao: string;
  grupoAlocacaoNome: string;
  quantidadeKg: number;
  unidadesEstimadas: number;
  caixasChegando: number;
  qtdeCxEfetiva: number | null;
  estoqueCaixas: number | null;
  capacidadeAlocadaCaixas: number;
  deficitCaixas: number;
  situacaoEspaco:
    | 'ok'
    | 'falta_espaco'
    | 'sem_endereco'
    | 'alocado_outra_estrutura'
    | 'linha_sem_estrutura'
    | 'sem_qtde_cx'
    | string;
  enderecosPicking: string[];
  enderecosPulmao: string[];
  estruturasAlocadas?: string[];
  alocadoEmOutraEstrutura?: boolean;
  temEstruturaLiberada?: boolean;
  enderecosOutrasEstruturas?: string[];
  dataLote?: string | null;
  dataPrevisao: string | null;
  motivoEspera: string | null;
}

export interface OpsChegandoResumo {
  totalOps: number;
  emEnvaseRotulagem: number;
  liberadoEnvase: number;
  produzido: number;
  planejadoQuadro?: number;
  montagemKits?: number;
  semEndereco: number;
  alocadoOutraEstrutura?: number;
  linhaSemEstrutura?: number;
  faltaEspaco: number;
  totalCaixasChegando: number;
  linhasSemEstrutura?: LinhaSemEstruturaResumo[];
}

export interface OpsChegandoResponse {
  estruturaAtivaId: string;
  resumo: OpsChegandoResumo;
  itens: OpChegandoItem[];
}

export interface TarefaReposicaoFefo {
  tipo: 'violacao_fefo' | 'reposicao_picking' | string;
  prioridade: number;
  produtoCodigo: string;
  produtoDescricao: string;
  loteId: string;
  lote: string;
  dataValidade: string | null;
  diasParaVencer: number | null;
  origemPosicaoId: string;
  origemPosicaoCodigo: string;
  destinoPosicaoId: string;
  destinoPosicaoCodigo: string;
  caixasDisponiveis: number;
  caixasSugeridas: number;
  motivo: string;
}

export interface ReposicaoFefoResumo {
  totalLotes: number;
  totalCaixasEmLotes: number;
  vencidos: number;
  criticos90d: number;
  atencao180d: number;
  violacoesFefo: number;
  reposicoesPendentes: number;
}

export interface ReposicaoFefoResponse {
  estruturaAtivaId: string;
  resumo: ReposicaoFefoResumo;
  tarefas: TarefaReposicaoFefo[];
  lotesValidade: AlocacaoLoteView[];
}

export interface SugestaoResultado {
  previa?: boolean;
  propostas: SugestaoProposta[];
  naoAlocados: SugestaoNaoAlocado[];
  resumo: SugestaoResumo;
}

export interface MoverAlocacaoInput {
  alocacaoId: string;
  destinoPosicaoId: string;
  copiar?: boolean;
  fileirasLargura?: number | null;
  camadasAltura?: number | null;
}

export interface ProdutoCaixaLoteInput {
  produtoCodigos: string[];
  caixaId?: string | null;
  limparCaixa?: boolean;
  qtdeCxManual?: number | null;
  limparQtdeCx?: boolean;
}

export interface ImportarMapaItemInput {
  posicaoCodigo: string;
  produtoCodigo: string;
  fileirasLargura: number;
  camadasAltura?: number | null;
  fixado?: boolean;
}

export interface ImportarMapaLoteResultado {
  previa?: boolean;
  estruturaId: string;
  substituirEstrutura: boolean;
  validos: number;
  ignoradosPosicao: number;
  ignoradosProduto: number;
  removidosAtuais: number;
  exemplosIgnorados: string[];
}

export interface AlertaAlocacaoItem {
  tipo: string;
  severidade: 'critico' | 'aviso' | string;
  estruturaId: string | null;
  estruturaNome: string | null;
  posicaoId: string | null;
  posicaoCodigo: string | null;
  produtoCodigo: string | null;
  produtoDescricao: string | null;
  lote: string | null;
  titulo: string;
  detalhe: string;
  sugestao: string | null;
}

export interface AlertasAlocacaoResumo {
  total: number;
  vaoSemEstoque: number;
  caixaIncompleta: number;
  produtoSemCaixa: number;
  caixaErpNaoCadastrada: number;
  amarracaoNaoAplicada: number;
  opSemEndereco: number;
  linhaSemEstrutura: number;
  opFaltaEspaco: number;
  loteForaFefo: number;
  alturaNaoMedida: number;
  vaoForaMedicaoReal?: number;
}

export interface AlertasAlocacaoResponse {
  estruturaFiltroId: string | null;
  resumo: AlertasAlocacaoResumo;
  itens: AlertaAlocacaoItem[];
}

export interface HistoricoAlocacaoItem {
  id: string;
  estruturaId: string;
  estruturaNome: string;
  tipoOperacao: string;
  usuarioId: string | null;
  usuarioNome: string;
  createdAt: string;
  parametros: Record<string, unknown>;
  antesCount: number;
  depoisCount: number;
  resumo: Record<string, unknown>;
  motivosAmostra: string[];
  desfeitoEm: string | null;
  desfeitoPor: string | null;
}
