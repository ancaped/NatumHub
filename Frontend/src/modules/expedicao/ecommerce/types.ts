export interface FilaKitComponente {
  codigoNexus: string;
  descricao: string;
  quantidade: number;
  enderecoGalpao: string | null;
}

export interface FilaEcommerceItem {
  skuTiny: string | null;
  codigoNexus: string | null;
  descricao: string;
  quantidade: number;
  ehKit: boolean;
  kitComponentes: FilaKitComponente[];
  enderecoGalpao: string | null;
  statusMapeamento: string;
}

export interface FilaEcommercePedido {
  origem: 'tiny' | 'manual' | string;
  id: string;
  tinyPedidoId: number | null;
  numeroPedido: string | null;
  numeroLoja: string | null;
  dataPedido: string;
  canal: string;
  clienteNome: string;
  situacaoTiny: string | null;
  situacaoGrupo: string;
  nfNumero: string | null;
  nfSerie: string | null;
  valorTotal: number;
  statusExpedicao: 'Pendente' | 'Em Separação' | 'Despachado' | 'Cancelado' | string;
  quemSeparou: string | null;
  transportadora: string | null;
  codigoRastreio: string | null;
  volumes: number | null;
  observacoes: string | null;
  despachadoEm: string | null;
  despachadoPor: string | null;
  itens: FilaEcommerceItem[];
}

export interface FilaEcommerceResumo {
  aSeparar: number;
  emSeparacao: number;
  despachados: number;
  todos: number;
  canais: string[];
}

export interface LookupItem {
  id: string;
  nome: string;
  ativo: boolean;
}
