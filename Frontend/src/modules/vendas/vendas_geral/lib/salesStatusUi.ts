import type { VarianteBadge } from '../../../geral/components/ui/ReportKit';

export const STATUS_LABELS: Record<string, string> = {
  aberto: 'Aberto',
  em_separacao: 'Em Separação',
  faturado: 'Faturado',
  despachado: 'Despachado',
  cancelado: 'Cancelado',
  // Compatibilidade com siglas legadas caso algum registro antigo venha sem status_nexus
  PP: 'Aberto',
  LB: 'Aberto',
  EX: 'Em Separação',
  CF: 'Em Separação',
  AL: 'Aberto',
  FT: 'Faturado',
  FP: 'Faturado Parcial',
  CA: 'Cancelado',
};

export const VARIANTE_STATUS: Record<string, VarianteBadge> = {
  aberto: 'aguardando',
  em_separacao: 'ordem',
  faturado: 'saudavel',
  despachado: 'abundante',
  cancelado: 'critico',
  PP: 'aguardando',
  LB: 'aguardando',
  EX: 'ordem',
  CF: 'ordem',
  AL: 'aguardando',
  FT: 'saudavel',
  FP: 'montar',
  CA: 'critico',
};

export function resolverStatusPedido(statusNexus?: string | null, cStatus?: string | null): string {
  const sn = (statusNexus || '').trim();
  if (sn) return sn;
  return (cStatus || '').trim();
}

export function salesOrderStatusLabel(
  statusNexusOrLegacy?: string | null,
  cStatusFallback?: string | null,
): string {
  const st = resolverStatusPedido(statusNexusOrLegacy, cStatusFallback);
  if (!st) return '—';
  return STATUS_LABELS[st] ?? st;
}

export function salesOrderStatusVariante(
  statusNexusOrLegacy?: string | null,
  cStatusFallback?: string | null,
): VarianteBadge {
  const st = resolverStatusPedido(statusNexusOrLegacy, cStatusFallback);
  return VARIANTE_STATUS[st] ?? 'apoio';
}

export function origemPedidoLabel(origem?: string | null): string {
  const o = (origem || 'erp').trim().toLowerCase();
  if (o === 'nexus') return 'Nexus';
  if (o === 'ecommerce') return 'E-commerce';
  return 'ERP';
}

export function salesOrderKey(nPedido: number, dPedido: string): string {
  return `${nPedido}::${dPedido}`;
}

export function atendimentoUi(atendimento?: string | null): {
  variante: VarianteBadge;
  rotulo: string;
} | null {
  if (atendimento === 'completo') return { variante: 'saudavel', rotulo: 'Atende' };
  if (atendimento === 'parcial') return { variante: 'montar', rotulo: 'Parcial' };
  if (atendimento === 'sem_estoque') return { variante: 'critico', rotulo: 'Sem estoque' };
  return null;
}

export const STATUS_FILTER_CHIPS: { id: string; label: string }[] = [
  { id: 'ALL', label: 'Todos os status' },
  { id: 'ativos', label: 'Em aberto' },
  { id: 'aberto', label: 'Aberto' },
  { id: 'em_separacao', label: 'Em Separação' },
  { id: 'faturado', label: 'Faturado' },
  { id: 'despachado', label: 'Despachado' },
  { id: 'cancelado', label: 'Cancelado' },
];

export const JANELAS_DIAS = [
  { valor: '30', rotulo: '30 dias' },
  { valor: '60', rotulo: '60 dias' },
  { valor: '90', rotulo: '90 dias' },
  { valor: '180', rotulo: '6 meses' },
  { valor: '365', rotulo: '1 ano' },
  { valor: '0', rotulo: 'Sem limite' },
];

export function formatSalesCurrency(value: number | undefined | null): string {
  return (value ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatSalesDate(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const ymd = dateStr.slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return dateStr;
  return `${m[3]}/${m[2]}/${m[1]}`;
}
