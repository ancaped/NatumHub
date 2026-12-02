import { eBase } from '../../geral/lib/regrasProduto';

export interface ProdutoMedida {
  tipo?: string | null;
  categoria_produto?: string | null;
  status_produto?: string | null;
  conteudo_valor?: number | null;
  conteudo_unidade?: string | null;
}

/**
 * Converte `produtos.conteudo_valor` e `conteudo_unidade` para kg por unidade.
 * Sem conteúdo válido o peso é DESCONHECIDO (`null`): quem usa decide (não converter, mostrar "—").
 */
export function pesoKgDeConteudo(conteudoValor?: number | null, conteudoUnidade?: string | null): number | null {
  const val = Number(conteudoValor);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = String(conteudoUnidade ?? '').trim().toUpperCase();
  if (unit === 'KG' || unit === 'L') return val;
  if (unit === 'G' || unit === 'GR' || unit === 'ML') return val / 1000.0;
  return null;
}

/**
 * Peso líquido (kg) de uma unidade (frasco, pote, bisnaga) a partir de `produtos.conteudo_valor` e `conteudo_unidade`
 * (bases valem 1 kg). Sem conteúdo cadastrado o peso é DESCONHECIDO (`null`).
 */
export function parseProductUnitWeightKg(produto?: ProdutoMedida | null, ehBase = false): number | null {
  if (ehBase || (produto && ehBaseProduto(produto))) return 1.0; // base é medida em kg: 1 un = 1 kg
  return pesoKgDeConteudo(produto?.conteudo_valor, produto?.conteudo_unidade);
}

/** Kg em unidades (arredondado); `null` quando o peso unitário é desconhecido. */
export function unidadesDeKg(kg: number, produto?: ProdutoMedida | null, ehBase = false): number | null {
  const weight = parseProductUnitWeightKg(produto, ehBase);
  return weight == null ? null : Math.round(kg / weight);
}

/** Unidades em kg; `null` quando o peso unitário é desconhecido. */
export function unidadesParaKg(units: number, produto?: ProdutoMedida | null, ehBase = false): number | null {
  const weight = parseProductUnitWeightKg(produto, ehBase);
  return weight == null ? null : units * weight;
}

export function formatUnitsToKg(units: number, produto?: ProdutoMedida | null, ehBase = false): string {
  if (!units || units <= 0) return '0 kg';
  const totalKg = unidadesParaKg(units, produto, ehBase);
  if (totalKg == null) return '— kg';
  return totalKg >= 10 ? `${Math.round(totalKg)} kg` : `${totalKg.toFixed(1)} kg`;
}

/** Base de produção (`produtos.tipo === 'base'`, categoria `cat_base` ou status `bases`): peso unitário 1 kg. */
export function ehBaseProduto(p: ProdutoMedida): boolean {
  return eBase(p.tipo, p.categoria_produto, p.status_produto);
}
