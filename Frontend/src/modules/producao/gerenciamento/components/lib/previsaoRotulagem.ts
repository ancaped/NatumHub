import * as XLSX from 'xlsx';
import type { LinhaBase } from '../../../../geral/lib/linhas';
import { linhaCasa } from '../../../lib/linhasProducao';

export type StatusRotulagem = 'a_definir' | 'manual' | 'automatica';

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
  | 'mediaVendas'
  | 'duracaoDias'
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
  mediaVendas: number;
  duracaoDias: number | null;
  producaoRecomendada: number;
  estoqueObjetivoUn: number;
  quantidadePrevistaUn: number;
  precisaNoPeriodo: boolean;
  regime: Exclude<SegmentoPrevisao, 'needed'> | string;
  origem: string;
  status: string;
  statusLabel: string;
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
  automatica: number;
  aDefinir: number;
  totalUnidades: number;
  unidadesManual: number;
  unidadesAutomatica: number;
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
      return 'Cobertura no período';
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
    case 'automatica':
      return 'Automática';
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
      } else if (it.status !== statusAlerta) {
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
      case 'mediaVendas':
        cmp = (a.mediaVendas - b.mediaVendas) * fator;
        break;
      case 'duracaoDias':
        cmp = compararOpcionalNumero(a.duracaoDias, b.duracaoDias, direcao);
        break;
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
        cmp = rotuloStatusRotulagem(a.rotulagemStatus).localeCompare(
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
  const colObjetivo = `Objetivo (${dias}d)`;
  return itens.map((it) => ({
    'Código': it.codigo,
    'Produto': it.descricao,
    'Linha': it.nomeLinha || it.linhaPrefix,
    [colObjetivo]: it.estoqueObjetivoUn,
    'Qtd. Prevista (un)': it.quantidadePrevistaUn,
    'Cobertura (dias)': it.duracaoDias !== null ? Math.round(it.duracaoDias) : '',
    'Previsão': formatarDataBr(it.dataPrevista),
    'EFP': it.estoqueFuturo,
    'Estoque Atual': it.estoque,
    'Em Produção': it.emProducao,
    'Pedidos': it.pedidosAberto,
    'Média/mês': Math.round(it.mediaVendas),
    'Origem': rotuloOrigemPrevisao(it.origem),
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
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 12 },
    { wch: 11 },
    { wch: 13 },
    { wch: 13 },
    { wch: 10 },
    { wch: 11 },
    { wch: 20 },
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
          : it.rotulagemStatus === 'automatica'
            ? 'Automática'
            : '[ ] Manual &nbsp;&nbsp; [ ] Automática';
      const cob = it.duracaoDias !== null ? `${Math.round(it.duracaoDias)}d` : '—';
      return `<tr>
        <td class="mono">${escaparHtml(it.codigo)}</td>
        <td>${escaparHtml(it.descricao)}</td>
        <td>${escaparHtml(it.nomeLinha || it.linhaPrefix)}</td>
        <td class="num">${Number(it.estoqueObjetivoUn || 0).toLocaleString('pt-BR')}</td>
        <td class="num"><strong>${Number(it.quantidadePrevistaUn).toLocaleString('pt-BR')}</strong></td>
        <td class="num">${cob}</td>
        <td class="num">${escaparHtml(formatarDataBr(it.dataPrevista))}</td>
        <td>${escaparHtml(rotuloOrigemPrevisao(it.origem))}</td>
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
  <h1>Previsão de Produção — Definição de Rotulagem (Objetivo ${meta.dias} dias)</h1>
  <div class="sub">
    Período: ${escaparHtml(formatarDataBr(meta.de))} a ${escaparHtml(formatarDataBr(meta.ate))}
    · ${itens.length} produto(s) · ${totalUn.toLocaleString('pt-BR')} un previstas
    ${meta.filtroLabel ? ` · Filtro: ${escaparHtml(meta.filtroLabel)}` : ''}
  </div>
  <table>
    <thead>
      <tr>
        <th>Código</th>
        <th>Produto</th>
        <th>Linha</th>
        <th class="num">Obj. (${meta.dias}d)</th>
        <th class="num">Qtd. (un)</th>
        <th class="num">Cobert.</th>
        <th class="num">Prev.</th>
        <th>Origem</th>
        <th>Rotulagem</th>
      </tr>
    </thead>
    <tbody>
      ${linhasHtml || '<tr><td colspan="9" style="text-align:center;color:#71717a;">Nenhum produto para o filtro selecionado.</td></tr>'}
    </tbody>
  </table>
  <div class="rodape">
    <span>Emitido em ${new Date().toLocaleString('pt-BR')}</span>
    <span>Marcar: Manual ou Automática e devolver ao PCP</span>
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
