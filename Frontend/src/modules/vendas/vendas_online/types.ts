export type VendasOnlineTab = 'resumo' | 'pedidos' | 'skus' | 'impacto';

export interface UltimaSyncTiny {
  id: number;
  tipo: string;
  modoPrevia: boolean;
  status: string;
  iniciadoEm: string;
  finalizadoEm: string | null;
  pedidosLidos: number;
  pedidosGravados: number;
  nfsVinculadas: number;
  errosCount: number;
  ultimoErro: string | null;
}

export interface CanalContagem {
  canal: string;
  totalPedidos: number;
  pedidosAbertos: number;
  pedidosFaturados: number;
  pedidosCancelados: number;
  valorTotal: number;
}

export interface MesContagem {
  mes: string;
  pedidos: number;
  valorTotal: number;
  mesFechado: boolean;
}

export interface DiagnosticoNfDgi {
  totalPedidosComNf: number;
  totalNfsEmVendasDgi: number;
  totalNfsEmSalesOrdersDgi: number;
  amostraNfsDuplicadas: string[];
  recomendacao: string;
}

export interface ResumoEcommerce {
  tokenConfigurado: boolean;
  tokenOrigem?: 'env' | 'arquivo' | 'settings' | string | null;
  ativadoNaProducao: boolean;
  dias: number;
  corteMesAtual: string;
  ultimaSync: UltimaSyncTiny | null;
  totais: {
    pedidos: number;
    abertos: number;
    faturados: number;
    cancelados: number;
    valorTotal: number;
  };
  porCanal: CanalContagem[];
  porMes: MesContagem[];
  skusResumo: {
    totalDistintos: number;
    mapeados: number;
    semMapa: number;
    pctMapeados: number;
    duplicadosCount: number;
  };
  diagnosticoNfDgi: DiagnosticoNfDgi;
}

export interface VendaProdutoEcommerce {
  ranking: number;
  codigoNexus: string;
  descricao: string;
  linhaPrefix: string;
  unidadesEcommerce: number;
  valorEcommerce: number;
  unidadesFabrica: number;
  participacaoEcommercePct: number;
  mediaMensalFabrica: number;
  mediaMensalEcommerceFechados: number;
  mediaMensalCombinadaPrevia: number;
  porCanal: Record<string, number>;
}

export interface PedidoTinyItem {
  seqItem: number;
  idProdutoTiny: number | null;
  skuTiny: string;
  gtin: string | null;
  descricaoTiny: string | null;
  quantidade: number;
  valorUnitario: number;
  valorTotal: number;
  codigoNexus: string | null;
  ehKit: boolean;
  statusMapeamento: 'mapeado' | 'kit_mapeado' | 'sem_mapa' | 'duplicado' | string;
}

export interface PedidoTiny {
  tinyPedidoId: number;
  numero: string | null;
  numeroEcommerce: string | null;
  canal: string;
  dataPedido: string | null;
  situacao: string;
  situacaoGrupo: 'aberto' | 'faturado' | 'cancelado' | string;
  clienteNome: string | null;
  valorTotal: number;
  tinyNfId: number | null;
  nfNumero: string | null;
  nfSerie: string | null;
  nfChaveAcesso: string | null;
  nfDataEmissao: string | null;
  nfSituacao: string | null;
  dedupDgiNf: boolean;
  sincronizadoEm: string;
  formaEnvio?: string | null;
  codigoRastreio?: string | null;
  expStatus?: string | null;
  itens: PedidoTinyItem[];
}

export interface PedidoAbertoProduto {
  codigoNexus: string;
  descricao: string;
  linhaPrefix: string;
  quantidadeAberta: number;
  qtdPedidos: number;
  canais: string[];
  incluiKit: boolean;
  estoqueAtual: number;
}

export interface SkuSemMapaItem {
  skuTiny: string;
  idProdutoTiny: number | null;
  gtinTiny: string | null;
  descricaoTiny: string | null;
  ehKitSuspeito: boolean;
  ocorrenciasPedidos: number;
  quantidadeTotal: number;
}

export interface SkuDuplicadoAlerta {
  chave: string;
  motivo: string;
  skusTiny: string[];
  idsTiny: number[];
  codigoNexus: string | null;
}

export interface KitComponente {
  codigoNexus: string;
  descricao?: string | null;
  quantidade: number;
}

export interface SkuMapaRow {
  id: number;
  skuTiny: string;
  idProdutoTiny: number | null;
  gtinTiny: string | null;
  descricaoTiny: string | null;
  codigoNexus: string | null;
  ehKit: boolean;
  origem: 'auto' | 'manual' | string;
  ativo: boolean;
  duplicadoTiny: boolean;
  validadoGtin: boolean | null;
  observacao: string | null;
  componentes: KitComponente[];
}

export interface ImpactoProduto {
  codigoNexus: string;
  descricao: string;
  linhaPrefix: string;
  estoqueFisico: number;
  emProducao: number;
  pedidosFabricaAbertos: number;
  pedidosEcommerceAbertos: number;
  estoqueFuturoAtual: number;
  estoqueFuturoComEcommerce: number;
  variacaoEstoqueFuturo: number;
  mediaMensalFabrica: number;
  vendasEcommerce90d: number;
  mediaMensalEcommerceFechados: number;
  mediaMensalCombinada: number;
  mesesFechadosConsiderados: number;
  qtdPedidosAbertos: number;
  incluiViaKit: boolean;
}
