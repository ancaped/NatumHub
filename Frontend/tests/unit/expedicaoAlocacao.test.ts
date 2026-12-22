import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { montarWorkbookAlocacao } from '../../src/modules/expedicao/alocacao/exportarPlanilha';
import { parsearPlanilhaMapa } from '../../src/modules/expedicao/alocacao/importarPlanilha';
import {
  calcularPaletizacao,
  calcularPlantaVao,
  cruzaJuntasReais,
  verificarApoioCamada,
} from '../../src/modules/expedicao/alocacao/paletizacao';
import {
  distribuirEstoquePorAlocacao,
  gerarLayoutVao3d,
  resumoTipoOcupacaoVao,
} from '../../src/modules/expedicao/alocacao/caixas3d';
import type {
  AlocacaoItemView,
  Caixa,
  PainelAlocacaoResponse,
  PosicaoComItens,
  ProdutoDimensao,
} from '../../src/modules/expedicao/alocacao/types';

test('montarWorkbookAlocacao gera as 4 abas esperadas com dados reais do painel', () => {
  const painel: PainelAlocacaoResponse = {
    janelaMeses: 12,
    metaMeses: 2,
    usarMetaLinha: false,
    estruturaAtivaId: 'estante_principal',
    estruturas: [
      {
        id: 'estante_principal',
        nome: 'Prateleira 1 — Hair Extrattus',
        descricao: null,
        galpao: 'Galpão 1 (Área Nobre)',
        zona: 'nobre',
        linhasPermitidas: ['2'],
        estradoLarguraCm: 100,
        estradoComprimentoCm: 120,
        ordem: 1,
        ativo: true,
        totalPosicoes: 1,
        posicoesOcupadas: 1,
        ocupacaoMediaPct: 47.4,
      },
    ],
    posicoes: [
      {
        id: 'estante_principal:A1',
        estruturaId: 'estante_principal',
        codigo: 'A1',
        coluna: 'A',
        colunaOrdem: 1,
        nivel: 1,
        andar: 1,
        lado: 1,
        papel: 'picking',
        larguraCm: 100,
        comprimentoCm: 120,
        alturaCm: 74.1,
        ativo: true,
        observacoes: null,
        larguraOcupadaCm: 47.4,
        larguraLivreCm: 52.6,
        ocupacaoPct: 47.4,
        temEstouro: false,
        totalCaixas: 36,
        totalUnidades: 432,
        itens: [
          {
            id: 'al1',
            posicaoId: 'estante_principal:A1',
            posicaoCodigo: 'A1',
            estruturaId: 'estante_principal',
            papel: 'picking',
            andar: 1,
            nivel: 1,
            produtoCodigo: '2.13.023',
            produtoDescricao: 'MASC MATIZER BLOND 250 GR HAIR EXTRATTUS',
            linhaPrefix: '2.13',
            nomeLinha: 'Hair Extrattus',
            fileirasLargura: 3,
            camadasAltura: 3,
            fixado: true,
            observacoes: null,
            caixaId: 'cx_24',
            caixaCodigo: '24',
            caixaAlturaCm: 24.7,
            caixaComprimentoCm: 26.8,
            caixaLarguraCm: 15.8,
            caixasComprimento: 4,
            maxCamadas: 3,
            totalCaixas: 36,
            qtdeCx: 12,
            totalUnidades: 432,
            larguraOcupadaCm: 47.4,
            alturaOcupadaCm: 74.1,
            alturaVaoCm: 74.1,
            estouroAltura: false,
            coberturaMeses: 2.1,
          },
        ],
      },
    ],
    caixas: [
      {
        id: 'cx_24',
        codigo: '24',
        nome: 'Caixa 24',
        alturaCm: 24.7,
        comprimentoCm: 26.8,
        larguraCm: 15.8,
        empilhamentoMax: 4,
        insumoErpCodigo: null,
        ativo: true,
        observacoes: null,
      },
    ],
    atacadistas: [],
    produtos: [
      {
        codigo: '2.13.023',
        descricao: 'MASC MATIZER BLOND 250 GR HAIR EXTRATTUS',
        codigoBarras: null,
        linhaPrefix: '2.13',
        nomeLinha: 'Hair Extrattus',
        linhaPrincipal: null,
        situacao: 'ativo',
        incluirAbcOverride: null,
        incluirAbcEfetivo: true,
        motivoForaAbc: null,
        atendimento: 'estoque',
        ehKit: false,
        ehColoracao: false,
        grupoAlocacao: '2',
        grupoAlocacaoNome: 'Hair Extrattus',
        estoqueAtual: 240,
        estoqueCaixas: 20,
        qtdeCxErp: 12,
        qtdeCxEfetiva: 12,
        qtdeCxOrigem: 'erp',
        caixaId: 'cx_24',
        caixaCodigo: '24',
        caixaNome: 'Caixa 24',
        caixaOrigem: 'manual',
        caixaAlturaCm: 24.7,
        caixaComprimentoCm: 26.8,
        caixaLarguraCm: 15.8,
        empilhamentoMax: 4,
        insumoCaixaErp: null,
        insumoCaixaErpDesc: null,
        camadasOverride: null,
        vendasVarejo: 1200,
        mediaVarejo: 100,
        vendasAtacado: 1200,
        mediaAtacado: 100,
        vendasTotal: 2400,
        mediaTotal: 200,
        percentualAbc: 100,
        acumuladoAbc: 100,
        curvaAbc: 'A',
        metaMesesEfetiva: 2,
        caixasNecessariasPicking: 17,
        caixasNecessariasPulmao: 17,
        caixasNecessariasTotal: 34,
        alocacoes: [],
        enderecosPicking: ['A1'],
        enderecosPulmao: [],
        totalCaixasAlocadas: 36,
        totalUnidadesAlocadas: 432,
        coberturaMesesAlocada: 2.16,
        situacaoAlocacao: 'ok',
      },
    ],
    insumosCaixaErp: [],
    resumo: {
      totalProdutos: 1,
      alocados: 1,
      semEndereco: 0,
      semCaixa: 0,
      semQtdeCx: 0,
      estoqueAcimaCapacidade: 0,
      totalPosicoes: 1,
      posicoesOcupadas: 1,
      ocupacaoMediaPct: 47.4,
    },
  };

  const wb = montarWorkbookAlocacao(painel);
  assert.deepEqual(wb.SheetNames, [
    'Dimensionamento ABC',
    'Mapa Estantes',
    'Caixas',
    'Conferencia ERP',
  ]);
  const dim = XLSX.utils.sheet_to_json(wb.Sheets['Dimensionamento ABC'], { header: 1 }) as unknown[][];
  assert.ok(dim.length >= 4);
  assert.equal((dim[3] as unknown[])[2], '2.13.023');

  const mapaRows = XLSX.utils.sheet_to_json(wb.Sheets['Mapa Estantes'], { header: 1 }) as unknown[][];
  const mapaText = mapaRows.flat().map(String).join(' | ');
  assert.ok(mapaText.includes('MAPA DA ESTRUTURA: Prateleira 1 — Hair Extrattus'));
  assert.ok(mapaText.includes('Pátio / Chão · Nível 1'));
  assert.ok(!mapaText.includes('Prateleira 1 (PICKING'));
});

test('calcularPaletizacao calcula normal, rotacionado e amarração espelhada sem ultrapassar o palete', () => {
  // Caixa 24 (A=22.5, C=19.5, L=14.7) no palete 100x120 e vão 74.1 cm
  const res = calcularPaletizacao(
    { alturaCm: 22.5, comprimentoCm: 19.5, larguraCm: 14.7, empilhamentoMax: 4, podeGirar: true, pesoBrutoKg: 4.5 },
    100,
    120,
    74.1,
  );
  assert.equal(res.normal.caixasPorLastro, 36);
  assert.equal(res.rotacionado?.caixasPorLastro, 40);
  assert.equal(res.amarracao.caixasPorLastro, 40);
  assert.equal(res.amarracao.temAmarracaoReal, true);
  assert.equal(res.melhorPadrao, 'amarracao');
  assert.equal(res.amarracao.maxCamadas, 3);
  assert.equal(res.amarracao.totalCaixasPalete, 120);
  assert.equal(res.amarracao.pesoTotalKg, 540);

  for (const c of [...res.amarracao.caixasImpar, ...res.amarracao.caixasPar]) {
    assert.ok(c.x >= -1e-6 && c.x + c.w <= 100 + 1e-6);
    assert.ok(c.y >= -1e-6 && c.y + c.h <= 120 + 1e-6);
  }
});

test('calcularPaletizacao respeita podeGirar = false e desabilita rotação/amarração mista', () => {
  const res = calcularPaletizacao(
    { alturaCm: 20, comprimentoCm: 30, larguraCm: 20, empilhamentoMax: 5, podeGirar: false },
    100,
    120,
    100,
  );
  assert.equal(res.rotacionado, null);
  assert.equal(res.normal.caixasPorLastro, 20);
  assert.equal(res.amarracao.caixasPorLastro, 20);
  assert.equal(res.amarracao.temAmarracaoReal, false);
  assert.ok(res.amarracao.caixasImpar.every((c) => !c.rotacionada));
  assert.equal(res.melhorPadrao, 'normal');
});

test('calcularPlantaVao posiciona blocos lado a lado e sinaliza estouro de largura', () => {
  const pos: PosicaoComItens = {
    id: 'est:A1',
    estruturaId: 'est',
    codigo: 'A1',
    coluna: 'A',
    colunaOrdem: 1,
    nivel: 1,
    andar: 1,
    lado: 1,
    papel: 'picking',
    larguraCm: 100,
    comprimentoCm: 120,
    alturaCm: 74.1,
    ativo: true,
    observacoes: null,
    larguraOcupadaCm: 110,
    larguraLivreCm: 0,
    ocupacaoPct: 110,
    temEstouro: true,
    totalCaixas: 40,
    totalUnidades: 480,
    itens: [
      {
        id: 'i1',
        posicaoId: 'est:A1',
        posicaoCodigo: 'A1',
        estruturaId: 'est',
        papel: 'picking',
        andar: 1,
        nivel: 1,
        produtoCodigo: '2.13.023',
        produtoDescricao: 'ITEM A',
        linhaPrefix: '2.13',
        nomeLinha: 'Hair',
        fileirasLargura: 3,
        camadasAltura: 3,
        fixado: false,
        observacoes: null,
        caixaId: 'cx',
        caixaCodigo: '24',
        caixaAlturaCm: 22.5,
        caixaComprimentoCm: 20,
        caixaLarguraCm: 20,
        caixasComprimento: 6,
        maxCamadas: 3,
        totalCaixas: 54,
        qtdeCx: 12,
        totalUnidades: 648,
        larguraOcupadaCm: 60,
        alturaOcupadaCm: 67.5,
        alturaVaoCm: 74.1,
        estouroAltura: false,
        coberturaMeses: 2,
      },
      {
        id: 'i2',
        posicaoId: 'est:A1',
        posicaoCodigo: 'A1',
        estruturaId: 'est',
        papel: 'picking',
        andar: 1,
        nivel: 1,
        produtoCodigo: '4.10.001',
        produtoDescricao: 'KIT B',
        linhaPrefix: '4.10',
        nomeLinha: 'Natum',
        fileirasLargura: 2,
        camadasAltura: 3,
        fixado: false,
        observacoes: null,
        caixaId: 'cx2',
        caixaCodigo: '29',
        caixaAlturaCm: 22.5,
        caixaComprimentoCm: 20,
        caixaLarguraCm: 25,
        caixasComprimento: 4,
        maxCamadas: 3,
        totalCaixas: 24,
        qtdeCx: 6,
        totalUnidades: 144,
        larguraOcupadaCm: 50,
        alturaOcupadaCm: 67.5,
        alturaVaoCm: 74.1,
        estouroAltura: false,
        coberturaMeses: 1,
      },
    ],
  };

  const planta = calcularPlantaVao(pos);
  assert.equal(planta.blocos.length, 2);
  assert.equal(planta.blocos[0].x, 0);
  assert.equal(planta.blocos[0].w, 60);
  assert.equal(planta.blocos[0].estouroLargura, false);
  assert.equal(planta.blocos[1].x, 60);
  assert.equal(planta.blocos[1].w, 50);
  assert.equal(planta.blocos[1].estouroLargura, true);
});

test('parsearPlanilhaMapa lê formato exportado do Nexus e formato Mapas_0309 (com deslocamentos)', () => {
  // 1) Formato exportado pelo Nexus (Dimensionamento ABC)
  const wbNexus = XLSX.utils.book_new();
  const wsDim = XLSX.utils.aoa_to_sheet([
    ['Local Picking', 'Local Pulmão', 'Código', 'Descrição'],
    ['A1, B2', 'A7', '2.13.036', 'BOTTOX VINTAGE 100 GR'],
    ['—', '—', '2.11.001', 'SEM ENDEREÇO'],
  ]);
  XLSX.utils.book_append_sheet(wbNexus, wsDim, 'Dimensionamento ABC');
  const resNexus = parsearPlanilhaMapa(wbNexus);
  assert.equal(resNexus.formato, 'nexus_dim');
  assert.equal(resNexus.produtosUnicos, 1);
  assert.deepEqual(
    resNexus.itens.map((i) => `${i.posicaoCodigo}:${i.produtoCodigo}`),
    ['A1:2.13.036', 'B2:2.13.036', 'A7:2.13.036'],
  );

  // 2) Formato grade Mapas_0309 (inclusive deslocamento 1 coluna à esquerda e 2 colunas E)
  const grid: unknown[][] = Array.from({ length: 15 }, () => Array(12).fill(''));
  grid[0][2] = 'E4';
  grid[1][2] = '2.11.019';
  grid[1][3] = '2.14.032'; // 2a coluna dentro do mesmo bloco E4
  grid[5][6] = 'D2'; // cabecalho na col 6, codigos deslocados na col 5 (estilo R61 Mapas_0309)
  grid[6][5] = '2.13.021';
  grid[7][5] = '2.13.021';

  const wb0309 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb0309, XLSX.utils.aoa_to_sheet(grid), 'Mapas_0309');
  const res0309 = parsearPlanilhaMapa(wb0309);
  assert.equal(res0309.formato, 'mapas_0309');
  assert.equal(res0309.abaUsada, 'Mapas_0309');
  assert.equal(res0309.produtosUnicos, 3);
  const byKey = new Map(res0309.itens.map((i) => [`${i.posicaoCodigo}:${i.produtoCodigo}`, i.fileirasLargura]));
  assert.equal(byKey.get('E4:2.11.019'), 1);
  assert.equal(byKey.get('E4:2.14.032'), 1);
  assert.equal(byKey.get('D2:2.13.021'), 2);
});

test('resumoTipoOcupacaoVao diferencia padrao, misto e reservado com altura proporcional', () => {
  const misto = resumoTipoOcupacaoVao({
    tipoOcupacao: 'misto',
    ocupacaoManualPct: 75,
    alturaCm: 74,
    itens: [],
  });
  assert.equal(misto.tipoVao, 'misto');
  assert.equal(misto.ehMistoVazio, true);
  assert.equal(misto.ehReservadoVazio, false);
  assert.equal(misto.pctMisto, 75);
  assert.ok(misto.alturaMistoCm > 30 && misto.alturaMistoCm < 65);

  const reservado = resumoTipoOcupacaoVao({
    tipoOcupacao: 'reservado',
    ocupacaoManualPct: null,
    alturaCm: 74,
    itens: [],
  });
  assert.equal(reservado.tipoVao, 'reservado');
  assert.equal(reservado.ehReservadoVazio, true);
  assert.equal(reservado.ehMistoVazio, false);

  const padrao = resumoTipoOcupacaoVao({
    tipoOcupacao: undefined,
    ocupacaoManualPct: null,
    alturaCm: 74,
    itens: [],
  });
  assert.equal(padrao.tipoVao, 'padrao');
  assert.equal(padrao.ehMistoVazio, false);
  assert.equal(padrao.ehReservadoVazio, false);
});

test('calcularPaletizacao aplica amarração por transpasse em caixa quadrada Cx 132 (E12) e bloco parcial 2 fileiras (G1)', () => {
  const cx132 = {
    alturaCm: 17.6,
    comprimentoCm: 26.4,
    larguraCm: 26.4,
    empilhamentoMax: 4,
    podeGirar: true,
  };

  // E12 (100x120): 3x4 = 12 cx/lastro com transpasse (tijolinho)
  const resE12 = calcularPaletizacao(cx132, 100, 120, 74.0);
  assert.equal(resE12.amarracao.caixasPorLastro, 12);
  assert.equal(resE12.amarracao.temAmarracaoReal, true);
  assert.equal(resE12.melhorPadrao, 'amarracao');
  assert.equal(verificarApoioCamada(resE12.amarracao.caixasImpar, resE12.amarracao.caixasPar, 0.75), true);
  assert.equal(verificarApoioCamada(resE12.amarracao.caixasPar, resE12.amarracao.caixasImpar, 0.75), true);
  const mudouE12 = resE12.amarracao.caixasImpar.some(
    (c, i) =>
      Math.abs(c.y - resE12.amarracao.caixasPar[i].y) > 0.5 ||
      Math.abs(c.x - resE12.amarracao.caixasPar[i].x) > 0.5,
  );
  assert.equal(mudouE12, true);

  // Bloco parcial G1 (2 fileiras + 6 cm = 58.8x120): 2x4 = 8 cx/lastro amarrado
  const resG1 = calcularPaletizacao(cx132, 58.8, 120, 74.1);
  assert.equal(resG1.amarracao.caixasPorLastro, 8);
  assert.equal(resG1.amarracao.temAmarracaoReal, true);
  assert.equal(verificarApoioCamada(resG1.amarracao.caixasImpar, resG1.amarracao.caixasPar, 0.75), true);
  assert.equal(verificarApoioCamada(resG1.amarracao.caixasPar, resG1.amarracao.caixasImpar, 0.75), true);
});

test('matriz_parametrica_paletizacao_e_3d_sem_nan_nem_flutuar', () => {
  const vaos = [
    { w: 80, d: 100, h: 55 },
    { w: 100, d: 120, h: 74 },
    { w: 120, d: 140, h: 110 },
    { w: 200, d: 120, h: 180 },
  ];
  const caixasSpec = [
    { id: 'c1', alt: 8, comp: 10, larg: 10, emp: 6, podeGirar: true },
    { id: 'c2', alt: 17.6, comp: 26.4, larg: 26.4, emp: 4, podeGirar: true },
    { id: 'c3', alt: 32.3, comp: 30.3, larg: 20.3, emp: 4, podeGirar: false },
    { id: 'c4', alt: 35, comp: 50, larg: 40, emp: 3, podeGirar: true },
  ];
  const paleteH = 11;

  for (const vao of vaos) {
    for (const cx of caixasSpec) {
      const pal = calcularPaletizacao(
        {
          alturaCm: cx.alt,
          comprimentoCm: cx.comp,
          larguraCm: cx.larg,
          empilhamentoMax: cx.emp,
          podeGirar: cx.podeGirar,
          pesoBrutoKg: 5,
        },
        vao.w,
        vao.d,
        vao.h,
      );

      for (const lay of [pal.normal, pal.amarracao, ...(pal.rotacionado ? [pal.rotacionado] : [])]) {
        assert.ok(Number.isFinite(lay.aproveitamentoAreaPct));
        assert.ok(Number.isFinite(lay.alturaPilhaCm));
        assert.ok(Number.isFinite(lay.sobraLarguraCm));
        assert.ok(Number.isFinite(lay.sobraComprimentoCm));
        for (const r of [...lay.caixasImpar, ...lay.caixasPar]) {
          assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h));
          assert.ok(r.x >= -1e-6 && r.x + r.w <= vao.w + 1e-6, `estouro X em ${vao.w}x${vao.d}`);
          assert.ok(r.y >= -1e-6 && r.y + r.h <= vao.d + 1e-6, `estouro Y em ${vao.w}x${vao.d}`);
        }
      }

      const fil = Math.max(1, Math.floor(vao.w / cx.larg));
      const comp = Math.max(1, Math.floor(vao.d / cx.comp));
      const cam = Math.max(1, Math.min(cx.emp, Math.floor(vao.h / cx.alt)));
      const totalCx = fil * comp * cam;
      const item: AlocacaoItemView = {
        id: `it-${vao.w}-${cx.id}`,
        posicaoId: 'pos-mat',
        posicaoCodigo: 'M1',
        estruturaId: 'est',
        papel: 'picking',
        andar: 1,
        nivel: 1,
        produtoCodigo: '2.99.001',
        produtoDescricao: 'ITEM MATRIZ',
        linhaPrefix: '2',
        nomeLinha: 'Hair',
        fileirasLargura: fil,
        camadasAltura: cam,
        fixado: false,
        observacoes: null,
        caixaId: cx.id,
        caixaCodigo: cx.id,
        caixaAlturaCm: cx.alt,
        caixaComprimentoCm: cx.comp,
        caixaLarguraCm: cx.larg,
        caixasComprimento: comp,
        maxCamadas: cam,
        totalCaixas: totalCx,
        qtdeCx: 12,
        totalUnidades: totalCx * 12,
        larguraOcupadaCm: Math.min(vao.w, fil * cx.larg),
        alturaOcupadaCm: Math.min(vao.h, cam * cx.alt),
        alturaVaoCm: vao.h,
        estouroAltura: false,
        coberturaMeses: 1,
        orientacaoModo: 'auto',
        orientacaoEfetiva: 'normal',
      };
      const pos: PosicaoComItens = {
        id: 'pos-mat',
        estruturaId: 'est',
        codigo: 'M1',
        coluna: 'M',
        colunaOrdem: 1,
        nivel: 1,
        andar: 1,
        lado: 1,
        papel: 'picking',
        larguraCm: vao.w,
        comprimentoCm: vao.d,
        alturaCm: vao.h,
        ativo: true,
        observacoes: null,
        itens: [item],
        larguraOcupadaCm: item.larguraOcupadaCm,
        larguraLivreCm: Math.max(0, vao.w - item.larguraOcupadaCm),
        ocupacaoPct: 50,
        temEstouro: false,
        totalCaixas: totalCx,
        totalUnidades: totalCx * 12,
      };
      const prod: ProdutoDimensao = {
        codigo: '2.99.001',
        descricao: 'ITEM MATRIZ',
        codigoBarras: null,
        linhaPrefix: '2',
        nomeLinha: 'Hair',
        linhaPrincipal: null,
        situacao: 'A',
        incluirAbcOverride: null,
        incluirAbcEfetivo: true,
        motivoForaAbc: null,
        atendimento: 'estoque',
        ehKit: false,
        ehColoracao: false,
        grupoAlocacao: '2',
        grupoAlocacaoNome: 'Hair',
        estoqueAtual: 120,
        estoqueCaixas: Math.max(1, Math.floor(totalCx / 2)),
        opPendenteCaixas: Math.max(1, Math.floor(totalCx / 2)),
        qtdeCxErp: 12,
        qtdeCxEfetiva: 12,
        qtdeCxOrigem: 'erp',
        caixaId: cx.id,
        caixaCodigo: cx.id,
        caixaNome: cx.id,
        caixaOrigem: 'manual',
        caixaAlturaCm: cx.alt,
        caixaComprimentoCm: cx.comp,
        caixaLarguraCm: cx.larg,
        empilhamentoMax: cx.emp,
        insumoCaixaErp: null,
        insumoCaixaErpDesc: null,
        camadasOverride: null,
        vendasVarejo: 10,
        mediaVarejo: 10,
        vendasAtacado: 0,
        mediaAtacado: 0,
        vendasTotal: 10,
        mediaTotal: 10,
        percentualAbc: 100,
        acumuladoAbc: 100,
        curvaAbc: 'A',
        metaMesesEfetiva: 2,
        caixasNecessariasPicking: totalCx,
        caixasNecessariasPulmao: 0,
        caixasNecessariasTotal: totalCx,
        alocacoes: [],
        enderecosPicking: ['M1'],
        enderecosPulmao: [],
        totalCaixasAlocadas: totalCx,
        totalUnidadesAlocadas: totalCx * 12,
        coberturaMesesAlocada: 1,
        situacaoAlocacao: 'ok',
      };
      const cxMap = new Map<string, Caixa>([
        [
          cx.id,
          {
            id: cx.id,
            codigo: cx.id,
            nome: cx.id,
            alturaCm: cx.alt,
            comprimentoCm: cx.comp,
            larguraCm: cx.larg,
            empilhamentoMax: cx.emp,
            insumoErpCodigo: null,
            podeGirar: cx.podeGirar,
            ativo: true,
            observacoes: null,
          },
        ],
      ]);
      const saldos = distribuirEstoquePorAlocacao([pos], new Map([[prod.codigo, prod]]), true);

      for (const modoQtd of ['estoque', 'fisico', 'capacidade'] as const) {
        const layout = gerarLayoutVao3d({
          posicao: pos,
          saldos,
          caixaPorId: cxMap,
          modoQtd,
          usarAmarracao: true,
          zBase: paleteH,
          alturaMaxCaixasCm: vao.h,
          aplicarCulling: false,
          dirSign: 1,
        });
        const caixas3d = layout.itens[0]?.caixas ?? [];
        for (const b of caixas3d) {
          assert.ok(
            Number.isFinite(b.x) &&
              Number.isFinite(b.y) &&
              Number.isFinite(b.z) &&
              Number.isFinite(b.dx) &&
              Number.isFinite(b.dy) &&
              Number.isFinite(b.dz),
            `NaN em 3D ${vao.w}x${vao.d}x${vao.h} ${cx.id} ${modoQtd}`,
          );
          assert.ok(b.x >= -1e-6 && b.x + b.dx <= vao.w + 1e-6, `estouro X 3D em ${vao.w}x${vao.d}`);
          assert.ok(b.y >= -1e-6 && b.y + b.dy <= vao.d + 1e-6, `estouro Y 3D em ${vao.w}x${vao.d}`);
          assert.ok(
            b.z >= paleteH - 1e-6 && b.z + b.dz <= paleteH + vao.h + 0.05,
            `estouro Z 3D em ${vao.w}x${vao.d}x${vao.h}`,
          );
          if (b.z > paleteH + 0.05) {
            const abaixo = caixas3d.filter(
              (o) => o !== b && o.z + o.dz <= b.z + 0.1 && b.z - (o.z + o.dz) <= 2.5,
            );
            assert.ok(abaixo.length > 0, `caixa flutuante em z=${b.z} (${vao.w}x${vao.d}x${vao.h})`);
            let overlap = 0;
            for (const o of abaixo) {
              const ix = Math.max(0, Math.min(b.x + b.dx, o.x + o.dx) - Math.max(b.x, o.x));
              const iy = Math.max(0, Math.min(b.y + b.dy, o.y + o.dy) - Math.max(b.y, o.y));
              overlap += ix * iy;
            }
            assert.ok(
              overlap / Math.max(1e-6, b.dx * b.dy) >= 0.7,
              `apoio insuficiente em ${vao.w}x${vao.d}x${vao.h}`,
            );
          }
        }
      }
    }
  }
});

test('calcularPlantaVao e verificarApoioCamada não propagam NaN nem Infinity', () => {
  const posNan: PosicaoComItens = {
    id: 'pos-nan',
    estruturaId: 'est',
    codigo: 'A1',
    coluna: 'A',
    colunaOrdem: 1,
    nivel: 1,
    andar: 1,
    lado: 1,
    papel: 'picking',
    larguraCm: Number.NaN,
    comprimentoCm: Number.POSITIVE_INFINITY,
    alturaCm: 80,
    ativo: true,
    observacoes: null,
    larguraOcupadaCm: Number.NaN,
    larguraLivreCm: Number.NaN,
    ocupacaoPct: 0,
    temEstouro: false,
    totalCaixas: 0,
    totalUnidades: 0,
    itens: [
      {
        id: 'it-nan',
        posicaoId: 'pos-nan',
        posicaoCodigo: 'A1',
        estruturaId: 'est',
        papel: 'picking',
        andar: 1,
        nivel: 1,
        produtoCodigo: '2.01.001',
        produtoDescricao: 'ITEM NAN',
        linhaPrefix: '2.01',
        nomeLinha: 'Hair',
        fileirasLargura: Number.NaN,
        camadasAltura: Number.NaN,
        fixado: false,
        observacoes: null,
        caixaId: null,
        caixaCodigo: null,
        caixaAlturaCm: Number.NaN,
        caixaComprimentoCm: Number.POSITIVE_INFINITY,
        caixaLarguraCm: Number.NaN,
        caixasComprimento: Number.POSITIVE_INFINITY,
        maxCamadas: 1,
        totalCaixas: Number.NaN,
        qtdeCx: 12,
        totalUnidades: 0,
        larguraOcupadaCm: Number.NaN,
        alturaOcupadaCm: Number.NaN,
        alturaVaoCm: 80,
        estouroAltura: false,
        coberturaMeses: null,
      },
    ],
  };

  const planta = calcularPlantaVao(posNan);
  assert.ok(Number.isFinite(planta.larguraVaoCm));
  assert.ok(Number.isFinite(planta.comprimentoVaoCm));
  assert.ok(Number.isFinite(planta.larguraOcupadaCm));
  assert.ok(Number.isFinite(planta.larguraLivreCm));
  assert.equal(planta.blocos.length, 1);
  const b = planta.blocos[0];
  assert.ok(Number.isFinite(b.w) && Number.isFinite(b.h) && Number.isFinite(b.x));
  assert.equal(b.fileiras, 1);
  assert.equal(b.camadas, 1);
  assert.equal(b.totalCaixas, 0);

  assert.equal(
    verificarApoioCamada(
      [{ x: 0, y: 0, w: 50, h: 50, rotacionada: false }],
      [{ x: 0, y: 0, w: Number.NaN, h: 20, rotacionada: false }],
    ),
    false,
  );
});

test('montarWorkbookAlocacao não propaga NaN ou Infinity com DTOs parciais', () => {
  const painelSuja: PainelAlocacaoResponse = {
    janelaMeses: Number.NaN,
    metaMeses: Number.POSITIVE_INFINITY,
    usarMetaLinha: false,
    estruturaAtivaId: 'est-1',
    estruturas: [
      {
        id: 'est-1',
        nome: 'Estante Teste',
        descricao: null,
        galpao: 'G1',
        zona: 'nobre',
        linhasPermitidas: ['2'],
        estradoLarguraCm: Number.NaN,
        estradoComprimentoCm: Number.POSITIVE_INFINITY,
        ordem: 1,
        ativo: true,
        totalPosicoes: 1,
        posicoesOcupadas: 1,
        ocupacaoMediaPct: Number.NaN,
      },
    ],
    posicoes: [
      {
        id: 'pos-1',
        estruturaId: 'est-1',
        codigo: 'A1',
        coluna: 'A',
        colunaOrdem: Number.NaN,
        nivel: 1,
        andar: 1,
        lado: 1,
        papel: 'picking',
        larguraCm: 100,
        comprimentoCm: 120,
        alturaCm: Number.NaN,
        ativo: true,
        observacoes: null,
        larguraOcupadaCm: Number.POSITIVE_INFINITY,
        larguraLivreCm: Number.NaN,
        ocupacaoPct: 0,
        temEstouro: false,
        totalCaixas: Number.NaN,
        totalUnidades: 0,
        itens: [
          {
            id: 'it-1',
            posicaoId: 'pos-1',
            posicaoCodigo: 'A1',
            estruturaId: 'est-1',
            papel: 'picking',
            andar: 1,
            nivel: 1,
            produtoCodigo: '2.01.999',
            produtoDescricao: 'PRODUTO BORDA',
            linhaPrefix: '2.01',
            nomeLinha: 'Hair',
            fileirasLargura: Number.NaN,
            camadasAltura: Number.POSITIVE_INFINITY,
            fixado: false,
            observacoes: null,
            caixaId: null,
            caixaCodigo: null,
            caixaAlturaCm: Number.NaN,
            caixaComprimentoCm: null,
            caixaLarguraCm: null,
            caixasComprimento: Number.NaN,
            maxCamadas: 1,
            totalCaixas: 0,
            qtdeCx: null,
            totalUnidades: 0,
            larguraOcupadaCm: Number.POSITIVE_INFINITY,
            alturaOcupadaCm: Number.NaN,
            alturaVaoCm: Number.NaN,
            estouroAltura: false,
            coberturaMeses: Number.NaN,
          },
        ],
      },
    ],
    caixas: [
      {
        id: 'cx-nan',
        codigo: 'CXN',
        nome: 'Caixa Borda',
        alturaCm: Number.NaN,
        comprimentoCm: Number.POSITIVE_INFINITY,
        larguraCm: 20,
        empilhamentoMax: Number.NaN,
        insumoErpCodigo: null,
        ativo: true,
        observacoes: null,
      },
    ],
    atacadistas: [],
    produtos: [
      {
        codigo: '2.01.999',
        descricao: 'PRODUTO BORDA',
        codigoBarras: null,
        linhaPrefix: '2.01',
        nomeLinha: 'Hair',
        linhaPrincipal: null,
        situacao: 'ativo',
        incluirAbcOverride: null,
        incluirAbcEfetivo: true,
        motivoForaAbc: null,
        atendimento: 'estoque',
        ehKit: false,
        ehColoracao: false,
        grupoAlocacao: '2',
        grupoAlocacaoNome: 'Hair',
        estoqueAtual: Number.POSITIVE_INFINITY,
        estoqueCaixas: Number.NaN,
        qtdeCxErp: Number.NaN,
        qtdeCxEfetiva: Number.POSITIVE_INFINITY,
        qtdeCxOrigem: 'ausente',
        caixaId: null,
        caixaCodigo: null,
        caixaNome: null,
        caixaOrigem: 'ausente',
        caixaAlturaCm: Number.NaN,
        caixaComprimentoCm: null,
        caixaLarguraCm: Number.NEGATIVE_INFINITY,
        empilhamentoMax: null,
        insumoCaixaErp: null,
        insumoCaixaErpDesc: null,
        camadasOverride: null,
        vendasVarejo: Number.NaN,
        mediaVarejo: Number.POSITIVE_INFINITY,
        vendasAtacado: Number.NaN,
        mediaAtacado: Number.NaN,
        vendasTotal: Number.NEGATIVE_INFINITY,
        mediaTotal: Number.NaN,
        percentualAbc: 0,
        acumuladoAbc: 0,
        curvaAbc: 'C',
        metaMesesEfetiva: 2,
        caixasNecessariasPicking: Number.NaN,
        caixasNecessariasPulmao: Number.POSITIVE_INFINITY,
        caixasNecessariasTotal: 0,
        alocacoes: [],
        enderecosPicking: [],
        enderecosPulmao: [],
        totalCaixasAlocadas: Number.NaN,
        totalUnidadesAlocadas: Number.POSITIVE_INFINITY,
        coberturaMesesAlocada: Number.POSITIVE_INFINITY,
        situacaoAlocacao: 'sem_caixa',
      },
    ],
    insumosCaixaErp: [],
    resumo: {
      totalProdutos: 1,
      alocados: 0,
      semEndereco: 0,
      semCaixa: 1,
      semQtdeCx: 1,
      estoqueAcimaCapacidade: 0,
      totalPosicoes: 1,
      posicoesOcupadas: 1,
      ocupacaoMediaPct: 0,
    },
  };

  const wb = montarWorkbookAlocacao(painelSuja);
  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 }) as unknown[][];
    for (const row of rows) {
      for (const cell of row) {
        if (typeof cell === 'number') {
          assert.ok(Number.isFinite(cell), `célula numérica não finita em ${sheetName}: ${cell}`);
        } else if (typeof cell === 'string') {
          assert.equal(cell.includes('NaN'), false, `texto NaN em ${sheetName}: ${cell}`);
          assert.equal(cell.includes('Infinity'), false, `texto Infinity em ${sheetName}: ${cell}`);
        }
      }
    }
  }
});

test('loop22: calcularPaletizacao aplica regras físicas (>=80% apoio, trava cruzada real, 1 camada e caixas reais)', () => {
  // 1) Caixas reais em 95x120 (com folga de 5 cm): pilhas >= 2 camadas priorizam amarração real
  const cx29 = { alturaCm: 20, comprimentoCm: 23, larguraCm: 15, empilhamentoMax: 4, podeGirar: true };
  const p29 = calcularPaletizacao(cx29, 95, 120, 74.1);
  assert.equal(p29.amarracao.temAmarracaoReal, true);
  assert.equal(p29.melhorPadrao, 'amarracao');
  assert.equal(verificarApoioCamada(p29.amarracao.caixasImpar, p29.amarracao.caixasPar, 0.8), true);
  assert.equal(cruzaJuntasReais(p29.amarracao.caixasImpar, p29.amarracao.caixasPar), true);

  const cx24 = { alturaCm: 24.7, comprimentoCm: 26.8, larguraCm: 15.8, empilhamentoMax: 4, podeGirar: true };
  const p24 = calcularPaletizacao(cx24, 95, 120, 74.1);
  assert.equal(p24.amarracao.temAmarracaoReal, true);
  assert.equal(p24.melhorPadrao, 'amarracao');
  assert.equal(verificarApoioCamada(p24.amarracao.caixasImpar, p24.amarracao.caixasPar, 0.8), true);
  assert.equal(cruzaJuntasReais(p24.amarracao.caixasImpar, p24.amarracao.caixasPar), true);

  const cx19 = { alturaCm: 29, comprimentoCm: 36, larguraCm: 26, empilhamentoMax: 4, podeGirar: true };
  const p19 = calcularPaletizacao(cx19, 95, 120, 74.1);
  assert.equal(p19.amarracao.temAmarracaoReal, true);
  assert.equal(p19.melhorPadrao, 'amarracao');
  assert.equal(p19.amarracao.maxCamadas, 2);
  assert.equal(verificarApoioCamada(p19.amarracao.caixasImpar, p19.amarracao.caixasPar, 0.8), true);
  assert.equal(cruzaJuntasReais(p19.amarracao.caixasImpar, p19.amarracao.caixasPar), true);

  // 2) Camada única (altura do vão permite apenas 1 camada): nunca marca amarrado
  const p19UmaCam = calcularPaletizacao(cx19, 100, 120, 35);
  assert.equal(p19UmaCam.amarracao.maxCamadas, 1);
  assert.equal(p19UmaCam.amarracao.temAmarracaoReal, false);
  assert.notEqual(p19UmaCam.melhorPadrao, 'amarracao');

  // 3) Caixa quadrada cx_132: 100x120 tem transpasse com >=80% apoio; 1xN (28x120) ou apertado (53x53) não amarra
  const cx132 = { alturaCm: 17.6, comprimentoCm: 26.4, larguraCm: 26.4, empilhamentoMax: 4, podeGirar: true };
  const p132 = calcularPaletizacao(cx132, 95, 120, 74.1);
  assert.equal(p132.amarracao.temAmarracaoReal, true);
  assert.equal(verificarApoioCamada(p132.amarracao.caixasImpar, p132.amarracao.caixasPar, 0.8), true);
  assert.equal(cruzaJuntasReais(p132.amarracao.caixasImpar, p132.amarracao.caixasPar), true);

  const p132_1fil = calcularPaletizacao(cx132, 28, 120, 74.1);
  assert.equal(p132_1fil.amarracao.temAmarracaoReal, false);
  assert.equal(p132_1fil.melhorPadrao, 'normal');

  const p132Apertado = calcularPaletizacao(cx132, 53, 53, 74.1);
  assert.equal(p132Apertado.amarracao.temAmarracaoReal, false);
  assert.equal(p132Apertado.melhorPadrao, 'normal');

  // 4) Quase quadrada (26.0 x 26.3) sem folga e faixa 1xN sem trava real (30x32 em 40x120) -> normal
  const cxQuaseQuad = { alturaCm: 20, comprimentoCm: 26.3, larguraCm: 26.0, empilhamentoMax: 4, podeGirar: true };
  const pQQ = calcularPaletizacao(cxQuaseQuad, 79, 106, 74.1);
  assert.equal(pQQ.amarracao.temAmarracaoReal, false);
  assert.equal(pQQ.melhorPadrao, 'normal');

  const p1xNFake = calcularPaletizacao(
    { alturaCm: 20, comprimentoCm: 32, larguraCm: 30, empilhamentoMax: 4, podeGirar: true },
    40,
    120,
    74.1,
  );
  assert.equal(p1xNFake.amarracao.temAmarracaoReal, false);
});
