import { eBase } from '../../../../../geral/lib/regrasProduto';
import { getProductProcessType } from '../../../../lib/processoProduto';

/** Quantidade sugerida do item: a mesma fonte do Gerenciamento (produção recomendada / estoque ideal / lote mínimo). */
export function sugestaoParaFila(p: any): { base: boolean; unidade: 'un' | 'kg'; quantidade: number; kg: number; pesoUn: number | null } {
  const base = eBase(p.tipo, p.categoria_produto, p.status_produto);
  const proc = getProductProcessType(p);
  if (base || proc.unitWeightKg == null) {
    return { base, unidade: 'kg', quantidade: proc.reqQtyKg, kg: proc.reqQtyKg, pesoUn: null };
  }
  return { base, unidade: 'un', quantidade: proc.reqUnits, kg: proc.reqQtyKg, pesoUn: proc.unitWeightKg };
}

export interface SolicitacaoTerceirizadoFila {
  id: number;
  productCode: string;
  productDescription: string;
  quantity: number;
  unit?: string | null;
  quantityKg?: number | null;
  quantityUn?: number | null;
  fornecedor?: string | null;
  previsaoEntrega?: string | null;
  status?: string | null;
  loteNumber?: string | null;
  observacoes?: string | null;
}

const STATUS_TERCEIRIZADO_ENCERRADO = new Set(['FINALIZADO', 'CANCELADO', 'ENTREGUE']);

export function ehProdutoInativoOuOculto(p: any): boolean {
  if (!p) return false;
  const st = p.status_produto || p.status || '';
  return p.visivel === 0 || st === 'descontinuado' || st === 'inativo' || st === 'terceirizado';
}

export function statusBadgeProdutoFila(p: any): { rotulo: string; classe: string } | null {
  if (!p) return null;
  if (eBase(p.tipo, p.categoria_produto, p.status_produto)) {
    return { rotulo: 'Base', classe: 'bg-zinc-100 text-zinc-800 border-zinc-300' };
  }
  const st = p.status_produto || p.status;
  if (st === 'terceirizado' || p.origem_demanda === 'terceirizado' || p.terceirizado_solicitacao_id) {
    return { rotulo: 'Terceirizado', classe: 'bg-zinc-100 text-zinc-700 border-zinc-300' };
  }
  if (st === 'descontinuado') {
    return { rotulo: 'Descontinuado', classe: 'bg-zinc-100 text-zinc-600 border-zinc-200' };
  }
  if (st === 'inativo' || p.visivel === 0) {
    return { rotulo: 'Inativo', classe: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  if (st === 'saindo_de_linha') {
    return { rotulo: 'Saindo de linha', classe: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  if (st === 'lancamento') {
    return { rotulo: 'Lançamento', classe: 'bg-zinc-100 text-zinc-800 border-zinc-300' };
  }
  return null;
}

/**
 * Busca em todo o catálogo (ativos e inativos), priorizando correspondência exata
 * e por prefixo de código antes de ocorrências na descrição.
 */
export function filtrarProdutosParaFila(products: any[], busca: string, limite = 50): any[] {
  const q = busca.trim().toLowerCase();
  if (!q) return [];

  const ranqueados: Array<{ produto: any; rank: number; inativo: number }> = [];
  for (const p of products) {
    const code = String(p.codigo || '').trim().toLowerCase();
    const desc = String(p.descricao || '').toLowerCase();
    let rank = -1;
    if (code === q) rank = 0;
    else if (code.startsWith(q)) rank = 1;
    else if (code.includes(q)) rank = 2;
    else if (desc.includes(q)) rank = 3;
    if (rank < 0) continue;
    ranqueados.push({ produto: p, rank, inativo: ehProdutoInativoOuOculto(p) ? 1 : 0 });
  }

  ranqueados.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.inativo !== b.inativo) return a.inativo - b.inativo;
    return String(a.produto.descricao || '').localeCompare(String(b.produto.descricao || ''), 'pt-BR');
  });

  return ranqueados.slice(0, limite).map((item) => item.produto);
}

export function solicitacoesTerceirizadasEmAberto(
  solicitacoes: SolicitacaoTerceirizadoFila[],
  busca = '',
): SolicitacaoTerceirizadoFila[] {
  const q = busca.trim().toLowerCase();
  return solicitacoes
    .filter((s) => !STATUS_TERCEIRIZADO_ENCERRADO.has(String(s.status || '').trim().toUpperCase()))
    .filter((s) => {
      if (!q) return true;
      return (
        String(s.productCode || '').toLowerCase().includes(q) ||
        String(s.productDescription || '').toLowerCase().includes(q) ||
        String(s.fornecedor || '').toLowerCase().includes(q) ||
        String(s.loteNumber || '').toLowerCase().includes(q) ||
        `#${s.id}`.includes(q)
      );
    });
}

export function prefillDeSolicitacaoTerceirizada(
  sol: SolicitacaoTerceirizadoFila,
  products: any[],
): {
  produto: any;
  quantidade: number;
  observacoes: string;
  origemDemanda: 'terceirizado';
  terceirizadoSolicitacaoId: number;
} {
  const codeTrim = String(sol.productCode || '').trim();
  const encontrado = products.find((p) => String(p.codigo || '').trim() === codeTrim);
  const produto = encontrado || {
    codigo: codeTrim,
    descricao: sol.productDescription || codeTrim,
    status_produto: 'terceirizado',
    visivel: 0,
  };

  const sug = sugestaoParaFila(produto);
  const solUnitKg = String(sol.unit || '').trim().toLowerCase() === 'kg';
  let quantidade = Number(sol.quantity) || 0;
  if (sug.unidade === 'kg') {
    quantidade = sol.quantityKg != null && sol.quantityKg > 0 ? Number(sol.quantityKg) : quantidade;
  } else {
    if (sol.quantityUn != null && sol.quantityUn > 0) {
      quantidade = Number(sol.quantityUn);
    } else if (solUnitKg && sug.pesoUn && sug.pesoUn > 0) {
      quantidade = Math.ceil(quantidade / sug.pesoUn);
    }
  }
  if (!(quantidade > 0)) {
    quantidade = sug.quantidade;
  }

  const partes = [
    `Terceirizado #${sol.id}`,
    sol.fornecedor ? sol.fornecedor.trim() : '',
    sol.previsaoEntrega ? `Prev. ${sol.previsaoEntrega}` : '',
    sol.observacoes ? sol.observacoes.trim() : '',
  ].filter(Boolean);

  return {
    produto,
    quantidade: Math.round(quantidade * 100) / 100,
    observacoes: partes.join(' · '),
    origemDemanda: 'terceirizado',
    terceirizadoSolicitacaoId: sol.id,
  };
}
