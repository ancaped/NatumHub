import type { VarianteBadge } from '../../geral/components/ui/ReportKit';

/**
 * Converte string/número em inteiro seguro sem retornar NaN ou Infinity,
 * respeitando limites opcionais `min` e `max`.
 */
export function parseIntSafe(
  raw: string | number | null | undefined,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const fb = Number.isFinite(fallback) ? Math.trunc(fallback) : 0;
  let parsed: number;
  if (typeof raw === 'number') {
    parsed = Number.isFinite(raw) ? Math.trunc(raw) : fb;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const num = trimmed ? Number.parseInt(trimmed, 10) : Number.NaN;
    parsed = Number.isFinite(num) ? num : fb;
  } else {
    parsed = fb;
  }
  if (min !== undefined && Number.isFinite(min) && parsed < min) parsed = min;
  if (max !== undefined && Number.isFinite(max) && parsed > max) parsed = max;
  return parsed;
}

/**
 * Indica se o código de lote corresponde a um lote real do ERP
 * (exclui códigos sintéticos de planejamento/kit como PLAN-* e KIT-*).
 */
export function ehLoteErpReal(lote: string | null | undefined): boolean {
  const texto = (lote ?? '').trim();
  return Boolean(texto) && !/^(?:PLAN|KIT)-/i.test(texto);
}

export interface ClassificacaoValidade {
  label: string;
  className: string;
  variante: VarianteBadge;
}

/**
 * Classifica o status de validade de um lote para exibição uniforme em badges.
 */
export function classificarStatusValidade(
  status?: string | null,
  diasParaVencer?: number | null,
  dataValidade?: string | null,
): ClassificacaoValidade {
  if (status === 'vencido') {
    return {
      label: 'Vencido',
      variante: 'critico',
      className: 'status-badge critico',
    };
  }
  if (status === 'critico_90d') {
    return {
      label: diasParaVencer != null && Number.isFinite(diasParaVencer) ? `${diasParaVencer}d` : '≤ 90d',
      variante: 'critico',
      className: 'status-badge critico',
    };
  }
  if (status === 'atencao_180d') {
    return {
      label: diasParaVencer != null && Number.isFinite(diasParaVencer) ? `${diasParaVencer}d` : '≤ 180d',
      variante: 'aguardando',
      className: 'status-badge aguardando',
    };
  }
  if (status === 'ok' || (Boolean(dataValidade) && status !== 'sem_data')) {
    return {
      label: 'OK',
      variante: 'saudavel',
      className: 'status-badge saudavel',
    };
  }
  return {
    label: 'Sem validade',
    variante: 'descontinuado',
    className: 'status-badge descontinuado',
  };
}
