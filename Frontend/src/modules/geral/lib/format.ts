/**
 * Utilitários canônicos de formatação (datas, números, moeda e massas em PT-BR).
 * Evita variações de fuso horário ao formatar datas puras (AAAA-MM-DD).
 */

function parseDataSegura(valor: string | Date | null | undefined): Date | null {
  if (valor == null) return null;
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor;
  }
  const texto = String(valor).trim();
  if (!texto) return null;

  // Data pura AAAA-MM-DD: fixa meio-dia local para não voltar 1 dia em UTC-3.
  const matchIsoCurta = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (matchIsoCurta) {
    const [, ano, mes, dia] = matchIsoCurta;
    const d = new Date(Number(ano), Number(mes) - 1, Number(dia), 12, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(texto);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Formata data como DD/MM/AAAA (`'—'` quando ausente ou inválida). */
export function formatarDataBR(valor: string | Date | null | undefined, curto = false): string {
  const d = parseDataSegura(valor);
  if (!d) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  if (curto) return `${dd}/${mm}`;
  return `${dd}/${mm}/${d.getFullYear()}`;
}

/** Formata data e hora como DD/MM/AAAA HH:MM (`'—'` quando ausente ou inválida). */
export function formatarDataHoraBR(valor: string | Date | null | undefined): string {
  const d = parseDataSegura(valor);
  if (!d) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatarDataBR(d)} ${hh}:${min}`;
}

/** Formata número no padrão brasileiro (ex.: `1.250,5`). Retorna `'—'` se nulo/NaN. */
export function formatarNumeroBR(
  valor: number | string | null | undefined,
  decimais = 0,
): string {
  if (valor == null || valor === '') return '—';
  const num = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', {
    minimumFractionDigits: decimais,
    maximumFractionDigits: decimais,
  });
}

/** Formata valor monetário em Real brasileiro (`R$ 1.234,56`). */
export function formatarMoedaBR(valor: number | string | null | undefined): string {
  if (valor == null || valor === '') return '—';
  const num = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

/** Formata quantidade com unidade (`1.000 kg`, `4.000 un`). */
export function formatarQuantidade(
  valor: number | string | null | undefined,
  unidade = 'un',
  decimais = 0,
): string {
  const fmt = formatarNumeroBR(valor, decimais);
  if (fmt === '—') return '—';
  return `${fmt} ${unidade}`.trim();
}
