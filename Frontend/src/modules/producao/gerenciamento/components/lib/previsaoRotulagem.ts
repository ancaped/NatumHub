import * as XLSX from 'xlsx';
import type { LinhaBase } from '../../../../geral/lib/linhas';
import { linhaCasa } from '../../../lib/linhasProducao';

export type StatusRotulagem = 'a_definir' | 'manual' | 'maquina';

export type SegmentoPrevisao =
  | 'needed'
  | 'normal'
  | 'kit_mixed'
  | 'kit_only'
  | 'programadas'
  | 'fixas';

export type CampoOrdenacaoPrevisao =
  | 'codigo'
  | 'descricao'
  | 'estoqueFuturo'
  | 'estoqueFuturoProjetado'
  | 'mediaVendas'
  | 'duracaoDias'
  | 'duracaoMesesProjetada'
  | 'statusProjetado'
  | 'estoqueObjetivoUn'
  | 'quantidadePrevistaUn'
  | 'dataPrevista'
  | 'rotulagemStatus';

export type DirecaoOrdenacao = 'asc' | 'desc';

export interface ItemPrevisaoRotulagem {
  codigo: string;
  descricao: string;
  linhaPrefix: string;
  nomeLinha: string;
  base: string | null;
  familiaProduto: string | null;
  estoque: number;
  emProducao: number;
  pedidosAberto: number;
  estoqueFuturo: number;
  estoqueFuturoProjetado: number;
  mediaVendas: number;
  demandaAjustada: number;
  duracaoMesesAtual: number;
  duracaoMesesProjetada: number;
  duracaoDias: number | null;
  estoqueIdealMeses: number;
  estoqueIdealQtd: number;
  producaoRecomendada: number;
  estoqueObjetivoUn: number;
  quantidadePrevistaUn: number;
  precisaNoPeriodo: boolean;
  regime: Exclude<SegmentoPrevisao, 'needed'> | string;
  origem: string;
  status: string;
  statusLabel: string;
  statusProjetado: string;
  statusLabelProjetado: string;
  naFila: boolean;
  planejadoSemana: boolean;
  hasFormulation: boolean;
  missingIngredients: string[];
  dataPrevista: string | null;
  rotulagemManual: boolean | null;
  rotulagemStatus: StatusRotulagem;
  conteudoValor: number | null;
  conteudoUnidade: string | null;
}

export interface ContagensPrevisaoRotulagem {
  total: number;
  manual: number;
  maquina: number;
  aDefinir: number;
  totalUnidades: number;
  unidadesManual: number;
  unidadesMaquina: number;
  unidadesADefinir: number;
}

export interface ContagensSegmentosPrevisao {
  needed: number;
  normal: number;
  kitMixed: number;
  kitOnly: number;
  programadas: number;
  fixas: number;
}

export interface FiltrosPrevisaoRotulagem {
  segmento?: SegmentoPrevisao;
  status?: 'ALL' | StatusRotulagem;
  linha?: string;
  configs?: readonly LinhaBase[];
  statusAlerta?: string;
  base?: string;
  familia?: string;
  ocultarAgendados?: boolean;
  busca?: string;
}

const REGRAS_FAMILIA: Array<[string, string]> = [
  ['CRONOGRAMA', 'Cronograma'],
  ['CACHOS', 'Cachos'],
  ['MANDIOCA', 'Mandioca'],
  ['BOMBA', 'S.O.S Bomba'],
  ['DESMAIA', 'Desmaia Fios'],
  ['MILAGRE', 'Milagre dos Fios'],
  ['MAIS LISO', 'Mais Liso'],
  ['PESSEGO', 'Pêssego'],
  ['PÊSSEGO', 'Pêssego'],
];

export function inferirFamiliaProduto(item: Pick<ItemPrevisaoRotulagem, 'familiaProduto' | 'descricao'>): string {
  const manual = String(item.familiaProduto || '').trim();
  if (manual && manual !== '-') return manual;
  const desc = String(item.descricao || '').toUpperCase();
  for (const [chave, nome] of REGRAS_FAMILIA) {
    if (desc.includes(chave)) return nome;
  }
  return 'Geral';
}

export function rotuloOrigemPrevisao(origem: string): string {
  switch (origem) {
    case 'planejado':
      return 'Planejado';
    case 'fila':
      return 'Na fila';
    case 'demanda_atual':
      return 'Demanda atual';
    case 'cobertura_periodo':
      return 'Entra em falta no prazo';
    case 'estoque_ok':
      return 'Estoque OK';
    default:
      return origem;
  }
}

export function rotuloStatusRotulagem(status: StatusRotulagem | string): string {
  switch (status) {
    case 'manual':
      return 'Manual';
    case 'maquina':
    case 'automatica':
      return 'Máquina';
    default:
      return 'A definir';
  }
}

export function formatarDataBr(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const partes = String(isoDate).slice(0, 10).split('-');
  if (partes.length !== 3) return isoDate;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

export function filtrarPrevisaoRotulagem(
  itens: ItemPrevisaoRotulagem[],
  filtros: FiltrosPrevisaoRotulagem,
): ItemPrevisaoRotulagem[] {
  const segmento = filtros.segmento;
  const status = filtros.status ?? 'ALL';
  const linha = filtros.linha ?? 'ALL';
  const statusAlerta = filtros.statusAlerta ?? 'ALL';
  const baseFiltro = filtros.base ?? 'ALL';
  const familiaFiltro = filtros.familia ?? 'ALL';
  const ocultarAgendados = Boolean(filtros.ocultarAgendados);
  const q = (filtros.busca ?? '').trim().toLowerCase();

  return itens.filter((it) => {
    if (ocultarAgendados && (it.naFila || it.planejadoSemana)) return false;

    if (segmento === 'needed') {
      if (!it.precisaNoPeriodo) return false;
    } else if (segmento && it.regime !== segmento) {
      return false;
    }

    if (segmento === 'fixas' && familiaFiltro !== 'ALL') {
      if (inferirFamiliaProduto(it) !== familiaFiltro) return false;
    }

    if (status !== 'ALL' && it.rotulagemStatus !== status) return false;

    if (linha !== 'ALL') {
      if (filtros.configs && filtros.configs.length > 0) {
        if (!linhaCasa(filtros.configs, linha, it.linhaPrefix)) return false;
      } else if (it.linhaPrefix !== linha) {
        return false;
      }
    }

    if (statusAlerta !== 'ALL') {
      if (statusAlerta === 'ERR_NO_FORMULA') {
        if (it.hasFormulation) return false;
      } else if (statusAlerta === 'ERR_MISSING_MATS') {
        if (!it.missingIngredients || it.missingIngredients.length === 0) return false;
      } else if ((it.statusProjetado || it.status) !== statusAlerta) {
        return false;
      }
    }

    if (baseFiltro !== 'ALL') {
      const baseLimpa = (it.base ?? '').trim();
      if (baseFiltro === 'HAS_BASE') {
        if (!baseLimpa) return false;
      } else if (baseFiltro === 'NO_BASE') {
        if (baseLimpa) return false;
      } else if (baseLimpa !== baseFiltro) {
        return false;
      }
    }

    if (q) {
      const cod = it.codigo.toLowerCase();
      const desc = it.descricao.toLowerCase();
      const nomeLinha = (it.nomeLinha || '').toLowerCase();
      if (!cod.includes(q) && !desc.includes(q) && !nomeLinha.includes(q)) return false;
    }
    return true;
  });
}

function compararOpcionalNumero(a: number | null, b: number | null, direcao: DirecaoOrdenacao): number {
  const aValido = a !== null && Number.isFinite(a);
  const bValido = b !== null && Number.isFinite(b);
  if (!aValido && !bValido) return 0;
  if (!aValido) return 1;
  if (!bValido) return -1;
  const cmp = (a as number) - (b as number);
  return direcao === 'desc' ? -cmp : cmp;
}

function compararOpcionalTexto(a: string | null, b: string | null, direcao: DirecaoOrdenacao): number {
  const aLimpo = (a ?? '').trim();
  const bLimpo = (b ?? '').trim();
  if (!aLimpo && !bLimpo) return 0;
  if (!aLimpo) return 1;
  if (!bLimpo) return -1;
  const cmp = aLimpo.localeCompare(bLimpo, 'pt-BR');
  return direcao === 'desc' ? -cmp : cmp;
}

const ORDEM_STATUS: Record<string, number> = {
  critico: 0,
  ordem: 1,
  saudavel: 2,
  abundante: 3,
};

export function ordenarPrevisaoRotulagem(
  itens: ItemPrevisaoRotulagem[],
  campo: CampoOrdenacaoPrevisao,
  direcao: DirecaoOrdenacao,
): ItemPrevisaoRotulagem[] {
  const copia = [...itens];
  const fator = direcao === 'desc' ? -1 : 1;

  copia.sort((a, b) => {
    let cmp = 0;
    switch (campo) {
      case 'codigo':
        cmp = a.codigo.localeCompare(b.codigo, 'pt-BR', { numeric: true }) * fator;
        break;
      case 'descricao':
        cmp = a.descricao.localeCompare(b.descricao, 'pt-BR') * fator;
        break;
      case 'estoqueFuturo':
        cmp = (a.estoqueFuturo - b.estoqueFuturo) * fator;
        break;
      case 'estoqueFuturoProjetado':
        cmp = (a.estoqueFuturoProjetado - b.estoqueFuturoProjetado) * fator;
        break;
      case 'mediaVendas':
        cmp = (a.mediaVendas - b.mediaVendas) * fator;
        break;
      case 'duracaoDias':
        cmp = compararOpcionalNumero(a.duracaoDias, b.duracaoDias, direcao);
        break;
      case 'duracaoMesesProjetada': {
        const va = a.duracaoDias !== null ? a.duracaoMesesProjetada : null;
        const vb = b.duracaoDias !== null ? b.duracaoMesesProjetada : null;
        cmp = compararOpcionalNumero(va, vb, direcao);
        break;
      }
      case 'statusProjetado': {
        const pa = ORDEM_STATUS[a.statusProjetado] ?? 9;
        const pb = ORDEM_STATUS[b.statusProjetado] ?? 9;
        cmp = (pa - pb) * fator;
        break;
      }
      case 'estoqueObjetivoUn':
        cmp = (a.estoqueObjetivoUn - b.estoqueObjetivoUn) * fator;
        break;
      case 'quantidadePrevistaUn':
        cmp = (a.quantidadePrevistaUn - b.quantidadePrevistaUn) * fator;
        break;
      case 'dataPrevista':
        cmp = compararOpcionalTexto(a.dataPrevista, b.dataPrevista, direcao);
        break;
      case 'rotulagemStatus':
        cmp =
          rotuloStatusRotulagem(a.rotulagemStatus).localeCompare(
            rotuloStatusRotulagem(b.rotulagemStatus),
            'pt-BR',
          ) * fator;
        break;
    }

    if (cmp !== 0) return cmp;
    if (b.quantidadePrevistaUn !== a.quantidadePrevistaUn) {
      return b.quantidadePrevistaUn - a.quantidadePrevistaUn;
    }
    return a.descricao.localeCompare(b.descricao, 'pt-BR');
  });

  return copia;
}

export function linhasExportacaoRotulagem(itens: ItemPrevisaoRotulagem[], dias = 30) {
  return itens.map((it) => ({
    'Código': it.codigo,
    'Produto': it.descricao,
    'Linha': it.nomeLinha || it.linhaPrefix,
    [`EFP (${dias}d)`]: it.estoqueFuturoProjetado,
    'EFP Hoje': it.estoqueFuturo,
    [`Duração (${dias}d)`]: it.duracaoDias !== null ? `${it.duracaoMesesProjetada.toFixed(1)}m` : '—',
    'Duração Hoje': it.duracaoDias !== null ? `${it.duracaoMesesAtual.toFixed(1)}m` : '—',
    [`Status (${dias}d)`]: it.statusLabelProjetado,
    'Sug. Prod. (un)': it.quantidadePrevistaUn,
    'Estoque Ideal (un)': it.estoqueIdealQtd,
    'Média/mês': Math.round(it.mediaVendas),
    'Rotulagem': rotuloStatusRotulagem(it.rotulagemStatus),
  }));
}

export function exportarPrevisaoRotulagemXlsx(itens: ItemPrevisaoRotulagem[], dias: number): void {
  const linhas = linhasExportacaoRotulagem(itens, dias);
  const ws = XLSX.utils.json_to_sheet(linhas);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 44 },
    { wch: 18 },
    { wch: 12 },
    { wch: 12 },
    { wch: 13 },
    { wch: 13 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 11 },
    { wch: 14 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Previsão ${dias}d`);
  const hoje = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `previsao-rotulagem-${dias}d-${hoje}.xlsx`);
}

function escaparHtml(texto: unknown): string {
  return String(texto ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function montarHtmlImpressaoRotulagem(
  itens: ItemPrevisaoRotulagem[],
  meta: { dias: number; de: string; ate: string; filtroLabel?: string },
): string {
  const totalUn = itens.reduce((acc, it) => acc + (Number(it.quantidadePrevistaUn) || 0), 0);
  const linhasHtml = itens
    .map((it) => {
      const marcacao =
        it.rotulagemStatus === 'manual'
          ? '<strong>Manual</strong>'
          : it.rotulagemStatus === 'maquina'
            ? 'Máquina'
            : '[ ] Manual &nbsp;&nbsp; [ ] Máquina';
      const dur = it.duracaoDias !== null ? `${it.duracaoMesesProjetada.toFixed(1)}m` : '—';
      return `<tr>
        <td class="mono">${escaparHtml(it.codigo)}</td>
        <td>${escaparHtml(it.descricao)}</td>
        <td>${escaparHtml(it.nomeLinha || it.linhaPrefix)}</td>
        <td class="num">${Number(it.estoqueFuturoProjetado || 0).toLocaleString('pt-BR')}</td>
        <td class="num">${dur}</td>
        <td>${escaparHtml(it.statusLabelProjetado)}</td>
        <td class="num"><strong>${Number(it.quantidadePrevistaUn).toLocaleString('pt-BR')}</strong></td>
        <td class="marca">${marcacao}</td>
      </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Previsão de Produção e Rotulagem (${meta.dias} dias)</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #18181b; margin: 0; font-size: 11px; }
  h1 { font-size: 15px; margin: 0 0 3px; }
  .sub { color: #52525b; font-size: 10px; margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #d4d4d8; padding: 5px 6px; text-align: left; vertical-align: middle; }
  th { background: #f4f4f5; font-size: 10px; text-transform: uppercase; letter-spacing: 0.03em; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mono { font-family: monospace; white-space: nowrap; }
  .marca { white-space: nowrap; font-size: 10px; }
  .rodape { margin-top: 8px; font-size: 10px; color: #52525b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <h1>Previsão de Produção — Definição de Rotulagem (${meta.dias} dias)</h1>
  <div class="sub">
    Horizonte: ${escaparHtml(formatarDataBr(meta.de))} a ${escaparHtml(formatarDataBr(meta.ate))}
    · ${itens.length} produto(s) · ${totalUn.toLocaleString('pt-BR')} un previstas
    ${meta.filtroLabel ? ` · Filtro: ${escaparHtml(meta.filtroLabel)}` : ''}
  </div>
  <table>
    <thead>
      <tr>
        <th>Código</th>
        <th>Produto</th>
        <th>Linha</th>
        <th class="num">EFP (${meta.dias}d)</th>
        <th class="num">Dur. (${meta.dias}d)</th>
        <th>Status</th>
        <th class="num">Sug. Prod. (un)</th>
        <th>Rotulagem</th>
      </tr>
    </thead>
    <tbody>
      ${linhasHtml || '<tr><td colspan="8" style="text-align:center;color:#71717a;">Nenhum produto para o filtro selecionado.</td></tr>'}
    </tbody>
  </table>
  <div class="rodape">
    <span>Emitido em ${new Date().toLocaleString('pt-BR')}</span>
    <span>Marcar: Manual ou Máquina e devolver ao PCP</span>
  </div>
</body>
</html>`;
}

export function imprimirPrevisaoRotulagem(
  itens: ItemPrevisaoRotulagem[],
  meta: { dias: number; de: string; ate: string; filtroLabel?: string },
): void {
  const html = montarHtmlImpressaoRotulagem(itens, meta);
  const w = window.open('', '_blank', 'width=960,height=720');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}
