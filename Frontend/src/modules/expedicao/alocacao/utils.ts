import type { VarianteBadge } from '../../geral/components/ui/ReportKit';
import type { Posicao } from './types';

function clampNumber(value: number, min?: number, max?: number): number {
  let out = value;
  if (min !== undefined && Number.isFinite(min) && out < min) out = min;
  if (max !== undefined && Number.isFinite(max) && out > max) out = max;
  return out === 0 ? 0 : out;
}

/**
 * Garante um número finito para formatação segura de campos numéricos vindos de DTOs
 * (evita exibir `NaN` ou `Infinity` em `.toFixed(...)` e `Math.round(...)`).
 */
export function numFinito(v: number | null | undefined, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return Number.isFinite(fallback) ? fallback : 0;
}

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
  return clampNumber(parsed, min, max);
}

/**
 * Converte string/número em decimal finito (aceita vírgula ou ponto decimal),
 * retornando `fallback` quando inválido e respeitando limites opcionais `min` e `max`.
 */
export function parseFloatSafe(
  raw: string | number | null | undefined,
  fallback: number,
  min?: number,
  max?: number,
): number {
  const fb = Number.isFinite(fallback) ? fallback : 0;
  let parsed: number;
  if (typeof raw === 'number') {
    parsed = Number.isFinite(raw) ? raw : fb;
  } else if (typeof raw === 'string') {
    const normalized = raw.trim().replace(',', '.');
    const num = normalized ? Number(normalized) : Number.NaN;
    parsed = Number.isFinite(num) ? num : fb;
  } else {
    parsed = fb;
  }
  return clampNumber(parsed, min, max);
}

/**
 * Retorna o rótulo legível de uma situação de alocação.
 * `modo = 'completo'` preserva descrições mais explícitas para planilhas exportadas.
 */
export function rotuloSituacaoAlocacao(
  situacao: string,
  modo: 'curto' | 'completo' = 'curto',
): string {
  switch (situacao) {
    case 'ok':
      return 'OK';
    case 'sem_caixa':
      return 'Sem caixa';
    case 'sem_qtde_cx':
      return modo === 'completo' ? 'Sem qtde/cx' : 'Sem un./cx';
    case 'sem_endereco':
      return 'Sem endereço';
    case 'alocado_outra_estrutura':
      return 'Outra estante';
    case 'linha_sem_estrutura':
      return 'Linha s/ estante';
    case 'estoque_acima_capacidade':
      return modo === 'completo' ? 'Estoque > capacidade' : 'Acima cap.';
    case 'estouro_vao':
      return modo === 'completo' ? 'Estouro de vão' : 'Estouro vão';
    default:
      return situacao;
  }
}

/**
 * Indica se o código de lote corresponde a um lote real do ERP
 * (exclui códigos sintéticos de planejamento/kit como PLAN-* e KIT-*).
 */
export function ehLoteErpReal(lote: string | null | undefined): boolean {
  const texto = typeof lote === 'string' ? lote.trim() : '';
  return Boolean(texto) && !/^(?:PLAN|KIT)-/i.test(texto);
}

export interface ClassificacaoValidade {
  label: string;
  className: string;
  variante: VarianteBadge;
}

/**
 * Indica se o vão está marcado como fora da medição real (sobra antiga a realocar e desativar).
 */
export function ehVaoForaMedicaoReal(
  pos: Pick<Posicao, 'observacoes'> | null | undefined,
): boolean {
  const obs = typeof pos?.observacoes === 'string' ? pos.observacoes : '';
  if (!obs.trim()) return false;
  const normalizado = obs
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return normalizado.includes('fora da medicao real');
}

/**
 * Resume o motivo técnico de aplicação de orientação/amarração em rótulo curto e legível.
 */
export function resumirMotivoAplicacao(motivo?: string | null): string {
  const texto = typeof motivo === 'string' ? motivo.trim() : '';
  if (!texto) return '';
  const norm = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (norm.includes('nao permite giro') || norm.includes('podegirar=false')) {
    return 'Caixa não permite giro';
  }
  if (norm.includes('camada unica')) {
    return 'Camada única';
  }
  if (norm.includes('quadrada sem defasagem')) {
    return 'Quadrada sem defasagem';
  }
  if (norm.includes('1 fileira')) {
    return 'Faixa de 1 fileira';
  }
  if (norm.includes('espaco residual estreito')) {
    return 'Espaço estreito (1 camada)';
  }
  if (norm.includes('apoio < 80%') || norm.includes('sem apoio') || norm.includes('sem amarracao segura')) {
    return 'Apoio < 80%';
  }
  return texto;
}

/**
 * Indica se o item pediu amarração/automático e foi rebaixado para modo normal.
 */
export function foiRebaixadoParaNormal(
  modoPedido?: string | null,
  modoAplicado?: string | null,
): boolean {
  const ped = typeof modoPedido === 'string' ? modoPedido.trim() : '';
  const apl = typeof modoAplicado === 'string' ? modoAplicado.trim() : '';
  return (ped === 'amarracao' && apl !== 'amarracao') || (ped === 'auto' && apl === 'normal');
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
  if (status === 'ok' || (Boolean(dataValidade?.trim()) && status !== 'sem_data')) {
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
