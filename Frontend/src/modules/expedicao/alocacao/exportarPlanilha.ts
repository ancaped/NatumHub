import * as XLSX from 'xlsx';
import type { PainelAlocacaoResponse, PosicaoComItens, ProdutoDimensao } from './types';
import { numFinito, rotuloSituacaoAlocacao } from './utils';

function round2(n: number | null | undefined): number | string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  return Math.round(n * 100) / 100;
}

function numeroOuVazio(n: number | null | undefined): number | string {
  return typeof n === 'number' && Number.isFinite(n) ? n : '';
}

export function montarWorkbookAlocacao(
  painel: PainelAlocacaoResponse,
  produtosFiltrados?: ProdutoDimensao[],
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const produtosPainel = painel.produtos ?? [];
  const posicoesPainel = painel.posicoes ?? [];
  const estruturasPainel = painel.estruturas ?? [];
  const caixasPainel = painel.caixas ?? [];
  const listaProds = produtosFiltrados ?? produtosPainel;

  // 1) Aba Dimensionamento ABC (espelha e amplia a planilha expedição_0309)
  const cabecalhoDim = [
    'Local Picking',
    'Local Pulmão',
    'Código',
    'Descrição',
    'Linha',
    'Situação Catálogo',
    'Curva ABC',
    'Vendas Varejo',
    'Média Varejo/Mês',
    'Vendas Atacado',
    'Média Atacado/Mês',
    'Vendas Total',
    'Média Total/Mês',
    'Qtde/Cx',
    'Origem Qtde/Cx',
    'Caixa Nº',
    'Origem Caixa',
    'A (cm)',
    'C (cm)',
    'L (cm)',
    'Camadas (Vão 1)',
    'Fileiras Larg.',
    'Caixas Comp.',
    'Total Caixas Aloc.',
    'Total Unid. Aloc.',
    'Altura Vão (cm)',
    'Picking Nec. (cx)',
    'Pulmão Nec. (cx)',
    'Cobertura Aloc. (meses)',
    'Estoque ERP (un)',
    'Estoque ERP (cx)',
    'Situação Alocação',
  ];

  const linhasDim = listaProds.map((p) => {
    const alocacoes = p.alocacoes ?? [];
    const primeira = alocacoes[0];
    const somaFileiras = alocacoes.reduce((acc, a) => acc + numFinito(a.fileirasLargura, 0), 0);
    const totalCaixasAloc = numFinito(p.totalCaixasAlocadas, 0);
    const totalUnidAloc = numFinito(p.totalUnidadesAlocadas, 0);
    return [
      (p.enderecosPicking ?? []).join(', ') || '—',
      (p.enderecosPulmao ?? []).join(', ') || '—',
      p.codigo ?? '',
      p.descricao ?? '',
      `${p.linhaPrefix ?? ''} - ${p.nomeLinha ?? ''}`,
      p.situacao ?? '',
      p.curvaAbc ?? '',
      Math.round(numFinito(p.vendasVarejo, 0)),
      round2(p.mediaVarejo),
      Math.round(numFinito(p.vendasAtacado, 0)),
      round2(p.mediaAtacado),
      Math.round(numFinito(p.vendasTotal, 0)),
      round2(p.mediaTotal),
      numeroOuVazio(p.qtdeCxEfetiva),
      p.qtdeCxOrigem ?? '',
      p.caixaCodigo ?? '',
      p.caixaOrigem ?? '',
      numeroOuVazio(p.caixaAlturaCm),
      numeroOuVazio(p.caixaComprimentoCm),
      numeroOuVazio(p.caixaLarguraCm),
      primeira ? numeroOuVazio(primeira.camadasAltura) : '',
      somaFileiras > 0 ? somaFileiras : '',
      primeira ? numeroOuVazio(primeira.caixasComprimento) : '',
      totalCaixasAloc || '',
      totalUnidAloc || '',
      primeira ? numeroOuVazio(primeira.alturaVaoCm) : '',
      numFinito(p.caixasNecessariasPicking, 0),
      numFinito(p.caixasNecessariasPulmao, 0),
      round2(p.coberturaMesesAlocada),
      round2(p.estoqueAtual),
      numeroOuVazio(p.estoqueCaixas),
      rotuloSituacaoAlocacao(p.situacaoAlocacao ?? '', 'completo'),
    ];
  });

  const wsDim = XLSX.utils.aoa_to_sheet([
    [
      'DIMENSIONAMENTO & CURVA ABC - EXPEDIÇÃO',
      `Janela: ${numFinito(painel.janelaMeses, 12)} meses`,
      `Meta: ${painel.usarMetaLinha ? 'Da linha' : `${numFinito(painel.metaMeses, 2)} meses`}`,
      `Gerado em: ${new Date().toLocaleString('pt-BR')}`,
    ],
    [],
    cabecalhoDim,
    ...linhasDim,
  ]);
  wsDim['!cols'] = [
    { wch: 14 }, { wch: 16 }, { wch: 12 }, { wch: 42 }, { wch: 24 },
    { wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 12 },
    { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 9 }, { wch: 12 },
    { wch: 10 }, { wch: 12 }, { wch: 8 }, { wch: 8 }, { wch: 8 },
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 14 },
    { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 14 },
    { wch: 14 }, { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDim, 'Dimensionamento ABC');

  // 2) Aba Mapa Estantes (grade visual por nível de cima para baixo, colunas G..A como na planilha)
  const estAtiva = estruturasPainel.find((e) => e.id === painel.estruturaAtivaId);
  const colunasOrdenadas = Array.from(
    new Map(posicoesPainel.map((p) => [p.coluna, numFinito(p.colunaOrdem, 0)])).entries(),
  )
    .sort((a, b) => b[1] - a[1])
    .map((e) => e[0]);

  const andaresOrdenados = Array.from(
    new Set(posicoesPainel.map((p) => numFinito(p.andar, 0))),
  ).sort((a, b) => b - a);

  const linhasMapa: (string | number)[][] = [
    [
      `MAPA DA ESTRUTURA: ${estAtiva?.nome ?? painel.estruturaAtivaId ?? ''}`,
      `Estrado: ${numFinito(estAtiva?.estradoLarguraCm, 100)} × ${numFinito(estAtiva?.estradoComprimentoCm, 120)} cm`,
    ],
    [],
  ];

  for (const andar of andaresOrdenados) {
    const posAndar = posicoesPainel.filter((p) => numFinito(p.andar, 0) === andar);
    const niveis = Array.from(
      new Set(posAndar.map((p) => numFinito(p.nivel, 0))),
    ).sort((a, b) => b - a);
    const posPorColNivel = new Map<string, PosicaoComItens>();
    for (const p of posAndar) {
      posPorColNivel.set(`${p.coluna}\0${numFinito(p.nivel, 0)}`, p);
    }
    const alturaAndar = numFinito(posAndar[0]?.alturaCm, 0);
    const papelAndar = posAndar[0]?.papel === 'pulmao' ? 'PULMÃO' : 'PICKING';

    const rotuloAndar =
      andaresOrdenados.length === 1
        ? `Pátio / Chão · Nível ${andar}`
        : `Andar ${andar}`;
    const headerRow: (string | number)[] = [`${rotuloAndar} (${papelAndar} · Vão ${alturaAndar} cm)`];
    for (const col of colunasOrdenadas) {
      for (const nv of niveis) {
        headerRow.push(`${col}${nv}`);
        headerRow.push('Larg (cm)');
      }
    }
    linhasMapa.push(headerRow);

    const maxItens = Math.max(
      1,
      ...posAndar.map((p) => (p.itens ?? []).length),
    );
    for (let idx = 0; idx < maxItens; idx++) {
      const itemRow: (string | number)[] = [idx === 0 ? 'Produtos' : ''];
      for (const col of colunasOrdenadas) {
        for (const nv of niveis) {
          const pos = posPorColNivel.get(`${col}\0${nv}`);
          const item = (pos?.itens ?? [])[idx];
          if (item) {
            itemRow.push(
              `${item.produtoCodigo ?? ''} (${numFinito(item.fileirasLargura, 0)}x${numFinito(item.camadasAltura, 0)})`,
            );
            itemRow.push(round2(item.larguraOcupadaCm));
          } else {
            itemRow.push('');
            itemRow.push('');
          }
        }
      }
      linhasMapa.push(itemRow);
    }

    const totalRow: (string | number)[] = ['Total ocupado (cm)'];
    for (const col of colunasOrdenadas) {
      for (const nv of niveis) {
        const pos = posPorColNivel.get(`${col}\0${nv}`);
        totalRow.push(pos ? `${numFinito(pos.totalCaixas, 0)} cx` : '');
        totalRow.push(pos ? round2(pos.larguraOcupadaCm) : '');
      }
    }
    linhasMapa.push(totalRow);
    linhasMapa.push([]);
  }

  const wsMapa = XLSX.utils.aoa_to_sheet(linhasMapa);
  XLSX.utils.book_append_sheet(wb, wsMapa, 'Mapa Estantes');

  // 3) Aba Caixas
  const wsCaixas = XLSX.utils.aoa_to_sheet([
    ['Código', 'Nome', 'Altura (cm)', 'Comprimento (cm)', 'Largura (cm)', 'Empilhamento Máx.', 'Insumo ERP', 'Ativa', 'Observações'],
    ...caixasPainel.map((c) => [
      c.codigo ?? '',
      c.nome ?? '',
      numeroOuVazio(c.alturaCm),
      numeroOuVazio(c.comprimentoCm),
      numeroOuVazio(c.larguraCm),
      numeroOuVazio(c.empilhamentoMax),
      c.insumoErpCodigo ?? '',
      c.ativo ? 'Sim' : 'Não',
      c.observacoes ?? '',
    ]),
  ]);
  wsCaixas['!cols'] = [
    { wch: 12 }, { wch: 30 }, { wch: 12 }, { wch: 16 }, { wch: 12 },
    { wch: 16 }, { wch: 14 }, { wch: 8 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsCaixas, 'Caixas');

  // 4) Aba Conferência ERP
  const pendencias = produtosPainel.filter((p) => p.situacaoAlocacao !== 'ok');
  const wsConf = XLSX.utils.aoa_to_sheet([
    ['Código', 'Descrição', 'Linha', 'Pendência', 'Caixa Atual', 'Insumo ERP (Fórmula)', 'Qtde/Cx Efetiva', 'Qtde/Cx ERP', 'Estoque (un)', 'Estoque (cx)', 'Cap. Alocada (cx)'],
    ...pendencias.map((p) => [
      p.codigo ?? '',
      p.descricao ?? '',
      `${p.linhaPrefix ?? ''} - ${p.nomeLinha ?? ''}`,
      rotuloSituacaoAlocacao(p.situacaoAlocacao ?? '', 'completo'),
      p.caixaCodigo ?? '',
      p.insumoCaixaErp ? `${p.insumoCaixaErp} (${p.insumoCaixaErpDesc ?? ''})` : '',
      numeroOuVazio(p.qtdeCxEfetiva),
      numeroOuVazio(p.qtdeCxErp),
      round2(p.estoqueAtual),
      numeroOuVazio(p.estoqueCaixas),
      numFinito(p.totalCaixasAlocadas, 0),
    ]),
  ]);
  wsConf['!cols'] = [
    { wch: 12 }, { wch: 42 }, { wch: 22 }, { wch: 22 }, { wch: 12 },
    { wch: 32 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, wsConf, 'Conferencia ERP');

  return wb;
}

export function baixarPlanilhaAlocacao(
  painel: PainelAlocacaoResponse,
  produtosFiltrados?: ProdutoDimensao[],
): string {
  const wb = montarWorkbookAlocacao(painel, produtosFiltrados);
  const stamp = new Date().toISOString().slice(0, 10);
  const nome = `expedicao-alocacao-${stamp}.xlsx`;
  XLSX.writeFile(wb, nome);
  return nome;
}
