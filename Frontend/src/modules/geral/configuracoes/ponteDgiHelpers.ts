export type StatusFiltroOutbox = 'todos' | 'pendente' | 'enviado' | 'erro';
export type DependenciaFiltroFluxo = 'todos' | 'independente' | 'hibrido' | 'dependencia_fiscal';

export interface HistoricoErroOutbox {
  tentativa?: number;
  em?: string;
  tipoErro?: string;
  erro?: string;
}

export interface OutboxItem {
  id: number;
  chaveIdempotencia: string;
  modulo: string;
  alvo: string;
  status: 'pendente' | 'falha_temporaria' | 'concluido' | 'erro' | string;
  tentativas: number;
  maxTentativas: number;
  ultimoErro: string | null;
  historicoErros: HistoricoErroOutbox[] | unknown;
  proximaTentativaEm: string;
  criadoEm: string;
  processadoEm: string | null;
}

export interface FluxoImportacaoItem {
  id: string;
  passo?: string;
  fluxo: string;
  origemLegado: string;
  destinoNexus: string;
  frequencia?: string;
  modulosConsumidores?: string;
  regrasConversao?: string[];
  ultimaExecucao: string | null;
  volume: number;
  status: 'ativo' | 'pausado' | string;
  dependencia: 'independente' | 'hibrido' | 'dependencia_fiscal' | string;
  observacao: string;
}

export interface ChavesPonteDgi {
  leituraDgi: boolean;
  escritaKits: boolean;
  escritaConversao: boolean;
  escritaFisco: boolean;
}

export function classificarStatusOutbox(status: string): Exclude<StatusFiltroOutbox, 'todos'> {
  if (status === 'concluido') return 'enviado';
  if (status === 'erro') return 'erro';
  return 'pendente';
}

export function rotuloAlvoOutbox(alvo: string): string {
  if (alvo === 'kits') return 'Produção · Kits';
  if (alvo === 'conversao') return 'Produção · Conversão';
  if (alvo === 'fisco') return 'Qualidade · Laudo Físico-Químico';
  return alvo;
}

export function rotuloStatusOutbox(status: string): string {
  if (status === 'concluido') return 'Enviado';
  if (status === 'falha_temporaria') return 'Aguardando retry';
  if (status === 'erro') return 'Erro';
  return 'Pendente';
}

export function contarPorStatusOutbox(itens: OutboxItem[]): Record<StatusFiltroOutbox, number> {
  const counts: Record<StatusFiltroOutbox, number> = {
    todos: itens.length,
    pendente: 0,
    enviado: 0,
    erro: 0,
  };
  for (const item of itens) {
    counts[classificarStatusOutbox(item.status)] += 1;
  }
  return counts;
}

export function filtrarItensOutbox(
  itens: OutboxItem[],
  filtro: StatusFiltroOutbox,
  busca: string,
): OutboxItem[] {
  const q = busca.trim().toLowerCase();
  return itens.filter((item) => {
    if (filtro !== 'todos' && classificarStatusOutbox(item.status) !== filtro) {
      return false;
    }
    if (!q) return true;
    return (
      item.chaveIdempotencia.toLowerCase().includes(q) ||
      rotuloAlvoOutbox(item.alvo).toLowerCase().includes(q) ||
      (item.ultimoErro ?? '').toLowerCase().includes(q) ||
      String(item.id).includes(q)
    );
  });
}

export function contarPorDependenciaFluxos(
  fluxos: FluxoImportacaoItem[],
): Record<DependenciaFiltroFluxo, number> {
  const counts: Record<DependenciaFiltroFluxo, number> = {
    todos: fluxos.length,
    independente: 0,
    hibrido: 0,
    dependencia_fiscal: 0,
  };
  for (const f of fluxos) {
    if (f.dependencia === 'independente') counts.independente += 1;
    else if (f.dependencia === 'hibrido') counts.hibrido += 1;
    else counts.dependencia_fiscal += 1;
  }
  return counts;
}

export function filtrarFluxosImportacao(
  fluxos: FluxoImportacaoItem[],
  filtro: DependenciaFiltroFluxo,
  busca: string,
): FluxoImportacaoItem[] {
  const q = busca.trim().toLowerCase();
  return fluxos.filter((f) => {
    if (filtro !== 'todos' && f.dependencia !== filtro) {
      return false;
    }
    if (!q) return true;
    return (
      f.fluxo.toLowerCase().includes(q) ||
      f.origemLegado.toLowerCase().includes(q) ||
      f.destinoNexus.toLowerCase().includes(q) ||
      (f.modulosConsumidores ?? '').toLowerCase().includes(q) ||
      (f.passo ?? '').toLowerCase().includes(q)
    );
  });
}

export function formatarDataHoraCurta(raw?: string | null): string {
  if (!raw) return '—';
  const cleaned = raw.replace('T', ' ').replace(/\.\d+.*$/, '').trim();
  const m = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}:\d{2}))?/);
  if (!m) return cleaned.slice(0, 16);
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

export function normalizarHistoricoErros(raw: unknown): HistoricoErroOutbox[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is HistoricoErroOutbox => typeof x === 'object' && x !== null);
}
