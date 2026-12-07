import * as XLSX from 'xlsx';

export type StatusRotulagem = 'a_definir' | 'manual' | 'automatica';

export interface ItemPrevisaoRotulagem {
  codigo: string;
  descricao: string;
  linhaPrefix: string;
  nomeLinha: string;
  estoque: number;
  emProducao: number;
  pedidosAberto: number;
  estoqueFuturo: number;
  mediaVendas: number;
  duracaoDias: number | null;
  producaoRecomendada: number;
  quantidadePrevistaUn: number;
  origem: string;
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
  filtros: { status?: 'ALL' | StatusRotulagem; linha?: string; busca?: string },
): ItemPrevisaoRotulagem[] {
  const status = filtros.status ?? 'ALL';
  const linha = filtros.linha ?? 'ALL';
  const q = (filtros.busca ?? '').trim().toLowerCase();

  return itens.filter((it) => {
    if (status !== 'ALL' && it.rotulagemStatus !== status) return false;
    if (linha !== 'ALL' && it.linhaPrefix !== linha) return false;
    if (q) {
      const cod = it.codigo.toLowerCase();
      const desc = it.descricao.toLowerCase();
      const nomeLinha = (it.nomeLinha || '').toLowerCase();
      if (!cod.includes(q) && !desc.includes(q) && !nomeLinha.includes(q)) return false;
    }
    return true;
  });
}

export function linhasExportacaoRotulagem(itens: ItemPrevisaoRotulagem[]) {
  return itens.map((it) => ({
    'Código': it.codigo,
    'Produto': it.descricao,
    'Linha': it.nomeLinha || it.linhaPrefix,
    'Qtd. Prevista (un)': it.quantidadePrevistaUn,
    'Cobertura (dias)': it.duracaoDias !== null ? Math.round(it.duracaoDias) : '',
    'Previsão': formatarDataBr(it.dataPrevista),
    'Estoque Atual': it.estoque,
    'Em Produção': it.emProducao,
    'Pedidos': it.pedidosAberto,
    'Média/mês': Math.round(it.mediaVendas),
    'Origem': rotuloOrigemPrevisao(it.origem),
    'Rotulagem': rotuloStatusRotulagem(it.rotulagemStatus),
  }));
}

export function exportarPrevisaoRotulagemXlsx(itens: ItemPrevisaoRotulagem[], dias: number): void {
  const linhas = linhasExportacaoRotulagem(itens);
  const ws = XLSX.utils.json_to_sheet(linhas);
  ws['!cols'] = [
    { wch: 12 },
    { wch: 44 },
    { wch: 18 },
    { wch: 16 },
    { wch: 15 },
    { wch: 12 },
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
  <h1>Previsão de Produção — Definição de Rotulagem (${meta.dias} dias)</h1>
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
        <th class="num">Qtd. (un)</th>
        <th class="num">Cobert.</th>
        <th class="num">Prev.</th>
        <th>Origem</th>
        <th>Rotulagem</th>
      </tr>
    </thead>
    <tbody>
      ${linhasHtml || '<tr><td colspan="8" style="text-align:center;color:#71717a;">Nenhum produto para o filtro selecionado.</td></tr>'}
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
