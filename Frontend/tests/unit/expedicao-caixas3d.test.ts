import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcularApoioSobreBase,
  corLinhaVao3d,
  coresCaixaFuturo,
  coresItemVao3d,
  criarCamera3d,
  distribuirEstoquePorAlocacao,
  gerarCaixasItem3d,
  gerarLayoutVao3d,
  ordenarCaixas3dPorCamera,
  projetarPonto3d,
  resumoTipoOcupacaoVao,
} from '../../src/modules/expedicao/alocacao/caixas3d';
import { verificarApoioCamada } from '../../src/modules/expedicao/alocacao/paletizacao';
import type {
  AlocacaoItemView,
  Caixa,
  PosicaoComItens,
  ProdutoDimensao,
} from '../../src/modules/expedicao/alocacao/types';

function makeItem(overrides: Partial<AlocacaoItemView>): AlocacaoItemView {
  return {
    id: 'al-1',
    posicaoId: 'p-1',
    posicaoCodigo: 'A1',
    estruturaId: 'est-1',
    papel: 'picking',
    andar: 1,
    nivel: 1,
    produtoCodigo: '2.13.036',
    produtoDescricao: 'BOTTOX 100G',
    linhaPrefix: '2',
    nomeLinha: 'Hair Extrattus',
    fileirasLargura: 2,
    camadasAltura: 3,
    fixado: false,
    observacoes: null,
    caixaId: 'cx-1',
    caixaCodigo: '24',
    caixaAlturaCm: 20,
    caixaComprimentoCm: 35,
    caixaLarguraCm: 22,
    caixasComprimento: 3,
    maxCamadas: 3,
    totalCaixas: 18,
    qtdeCx: 24,
    totalUnidades: 432,
    larguraOcupadaCm: 44,
    alturaOcupadaCm: 60,
    alturaVaoCm: 74,
    estouroAltura: false,
    coberturaMeses: 1,
    pesoEstimadoKg: 40,
    ...overrides,
  };
}

function makePos(
  id: string,
  codigo: string,
  papel: 'picking' | 'pulmao',
  andar: number,
  itens: AlocacaoItemView[],
): PosicaoComItens {
  return {
    id,
    estruturaId: 'est-1',
    codigo,
    coluna: codigo[0] ?? 'A',
    colunaOrdem: 1,
    nivel: 1,
    andar,
    lado: 1,
    papel,
    larguraCm: 100,
    comprimentoCm: 120,
    alturaCm: 74,
    ativo: true,
    observacoes: null,
    itens,
    larguraOcupadaCm: 44,
    larguraLivreCm: 56,
    ocupacaoPct: 44,
    temEstouro: false,
    totalCaixas: itens.reduce((s, i) => s + i.totalCaixas, 0),
    totalUnidades: itens.reduce((s, i) => s + i.totalUnidades, 0),
  };
}

function makeProd(overrides: Partial<ProdutoDimensao>): ProdutoDimensao {
  return {
    codigo: '2.13.036',
    descricao: 'BOTTOX 100G',
    codigoBarras: null,
    linhaPrefix: '2',
    nomeLinha: 'Hair Extrattus',
    linhaPrincipal: null,
    situacao: 'A',
    incluirAbcOverride: null,
    incluirAbcEfetivo: true,
    motivoForaAbc: null,
    atendimento: 'normal',
    ehKit: false,
    ehColoracao: false,
    grupoAlocacao: '2',
    grupoAlocacaoNome: 'Hair Extrattus',
    estoqueAtual: 600,
    estoqueCaixas: 25,
    qtdeCxErp: 24,
    qtdeCxEfetiva: 24,
    qtdeCxOrigem: 'erp',
    caixaId: 'cx-1',
    caixaCodigo: '24',
    caixaNome: 'CX 24',
    caixaOrigem: 'manual',
    caixaAlturaCm: 20,
    caixaComprimentoCm: 35,
    caixaLarguraCm: 22,
    empilhamentoMax: 4,
    insumoCaixaErp: null,
    insumoCaixaErpDesc: null,
    camadasOverride: null,
    vendasVarejo: 10,
    mediaVarejo: 10,
    vendasAtacado: 5,
    mediaAtacado: 5,
    vendasTotal: 15,
    mediaTotal: 15,
    percentualAbc: 10,
    acumuladoAbc: 10,
    curvaAbc: 'A',
    metaMesesEfetiva: 2,
    caixasNecessariasPicking: 18,
    caixasNecessariasPulmao: 0,
    caixasNecessariasTotal: 18,
    alocacoes: [],
    enderecosPicking: ['A1'],
    enderecosPulmao: ['A5'],
    totalCaixasAlocadas: 36,
    totalUnidadesAlocadas: 864,
    coberturaMesesAlocada: 2,
    situacaoAlocacao: 'ok',
    ...overrides,
  };
}

test('distribuirEstoquePorAlocacao prioriza picking antes de pulmão e limita pela capacidade', () => {
  const pulmaoItem = makeItem({
    id: 'al-pulmao',
    posicaoId: 'pos-a5',
    posicaoCodigo: 'A5',
    papel: 'pulmao',
    andar: 3,
    totalCaixas: 18,
  });
  const pickingItem = makeItem({
    id: 'al-picking',
    posicaoId: 'pos-a1',
    posicaoCodigo: 'A1',
    papel: 'picking',
    andar: 1,
    totalCaixas: 18,
  });

  const posicoes = [
    makePos('pos-a5', 'A5', 'pulmao', 3, [pulmaoItem]),
    makePos('pos-a1', 'A1', 'picking', 1, [pickingItem]),
  ];
  const prods = new Map([['2.13.036', makeProd({ estoqueCaixas: 25 })]]);

  const saldos = distribuirEstoquePorAlocacao(posicoes, prods);
  assert.equal(saldos.get('al-picking')?.caixasEstoque, 18);
  assert.equal(saldos.get('al-picking')?.caixasCapacidade, 18);
  assert.equal(saldos.get('al-pulmao')?.caixasEstoque, 7);
  assert.equal(saldos.get('al-pulmao')?.caixasCapacidade, 18);
  assert.equal(saldos.get('al-pulmao')?.semSaldoInfo, false);
});

test('distribuirEstoquePorAlocacao trata estoque zero, excesso e saldo desconhecido', () => {
  const itemZero = makeItem({ id: 'al-zero', produtoCodigo: 'P_ZERO', totalCaixas: 12 });
  const itemCheio = makeItem({ id: 'al-cheio', produtoCodigo: 'P_EXCESSO', totalCaixas: 10 });
  const itemSemInfo = makeItem({
    id: 'al-sem',
    produtoCodigo: 'P_SEM_INFO',
    qtdeCx: null,
    totalCaixas: 9,
  });

  const posicoes = [makePos('pos-1', 'B1', 'picking', 1, [itemZero, itemCheio, itemSemInfo])];
  const prods = new Map([
    ['P_ZERO', makeProd({ codigo: 'P_ZERO', estoqueAtual: 0, estoqueCaixas: 0 })],
    ['P_EXCESSO', makeProd({ codigo: 'P_EXCESSO', estoqueAtual: 500, estoqueCaixas: 40 })],
    [
      'P_SEM_INFO',
      makeProd({
        codigo: 'P_SEM_INFO',
        estoqueAtual: 120,
        estoqueCaixas: null,
        qtdeCxEfetiva: null,
      }),
    ],
  ]);

  const saldos = distribuirEstoquePorAlocacao(posicoes, prods);
  assert.equal(saldos.get('al-zero')?.caixasEstoque, 0);
  assert.equal(saldos.get('al-cheio')?.caixasEstoque, 10);
  assert.equal(saldos.get('al-sem')?.semSaldoInfo, true);
  assert.equal(saldos.get('al-sem')?.caixasEstoque, 9);
});

test('gerarCaixasItem3d retorna lista vazia quando quantidade alvo é 0', () => {
  const res = gerarCaixasItem3d({
    xStart: 10,
    yStart: 6,
    zBase: 11,
    maxWidthCm: 80,
    slotDepthCm: 110,
    maxHeightCm: 63,
    fileirasLargura: 3,
    caixasComprimento: 3,
    camadasAltura: 3,
    larguraOcupadaCm: 66,
    alturaOcupadaCm: 60,
    caixaLarguraCm: 22,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 0,
    dirSign: 1,
    modoDetalhe: 'foco',
  });
  assert.equal(res.caixas.length, 0);
});

test('gerarCaixasItem3d aplica hidden-box culling em bloco 3x3x3 e preserva folgas', () => {
  const res = gerarCaixasItem3d({
    xStart: 10,
    yStart: 6,
    zBase: 11,
    maxWidthCm: 80,
    slotDepthCm: 110,
    maxHeightCm: 63,
    fileirasLargura: 3,
    caixasComprimento: 3,
    camadasAltura: 3,
    larguraOcupadaCm: 66,
    alturaOcupadaCm: 60,
    caixaLarguraCm: 22,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 27,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: false,
  });

  assert.equal(res.caixas.length, 19);

  const filaFrente = res.caixas
    .filter((c) => c.iy === 0 && c.iz === 0)
    .sort((a, b) => a.ix - b.ix);
  assert.equal(filaFrente.length, 3);
  assert.ok(filaFrente[1].x > filaFrente[0].x + filaFrente[0].dx);

  const colFrente = res.caixas
    .filter((c) => c.ix === 0 && c.iy === 0)
    .sort((a, b) => a.iz - b.iz);
  assert.equal(colFrente.length, 3);
  assert.ok(colFrente[1].z > colFrente[0].z + colFrente[0].dz);
});

test('gerarCaixasItem3d preenche pilha parcial pela frente e respeita ordem painter', () => {
  const baseParams = {
    xStart: 0,
    yStart: 6,
    zBase: 11,
    maxWidthCm: 90,
    slotDepthCm: 110,
    maxHeightCm: 63,
    fileirasLargura: 3,
    caixasComprimento: 2,
    camadasAltura: 2,
    larguraOcupadaCm: 66,
    alturaOcupadaCm: 40,
    caixaLarguraCm: 22,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 5,
    modoDetalhe: 'foco' as const,
    usarAmarracao: false,
  };

  const dirPos = gerarCaixasItem3d({ ...baseParams, dirSign: 1 });
  assert.equal(dirPos.caixas.length, 5);
  assert.ok(dirPos.caixas.every((c) => c.iz === 0));
  const firstFrenteIdx = dirPos.caixas.findIndex((c) => c.iy === 0);
  const lastFundoIdx = dirPos.caixas.reduce((acc, c, idx) => (c.iy === 1 ? idx : acc), -1);
  assert.ok(lastFundoIdx < firstFrenteIdx);
  const rowDirPos = dirPos.caixas.filter((c) => c.iy === 0).map((c) => c.ix);
  assert.deepEqual(rowDirPos, [0, 1, 2]);

  const dirNeg = gerarCaixasItem3d({ ...baseParams, dirSign: -1 });
  const rowDirNeg = dirNeg.caixas.filter((c) => c.iy === 0).map((c) => c.ix);
  assert.deepEqual(rowDirNeg, [2, 1, 0]);
});

test('gerarCaixasItem3d limita subdivisões conforme LOD panorama x foco', () => {
  const comum = {
    xStart: 0,
    yStart: 6,
    zBase: 11,
    maxWidthCm: 90,
    slotDepthCm: 110,
    maxHeightCm: 63,
    fileirasLargura: 10,
    caixasComprimento: 10,
    camadasAltura: 8,
    larguraOcupadaCm: 90,
    alturaOcupadaCm: 60,
    caixaLarguraCm: 9,
    caixaComprimentoCm: 11,
    caixaAlturaCm: 7.5,
    qtdCaixasAlvo: 800,
    dirSign: 1 as const,
    usarAmarracao: false,
  };

  const pan = gerarCaixasItem3d({ ...comum, modoDetalhe: 'panorama' });
  assert.equal(pan.nx, 5);
  assert.equal(pan.ny, 4);
  assert.equal(pan.nz, 5);

  const foco = gerarCaixasItem3d({ ...comum, modoDetalhe: 'foco' });
  assert.equal(foco.nx, 8);
  assert.equal(foco.ny, 6);
  assert.equal(foco.nz, 8);
});

test('gerarCaixasItem3d calcula amarração real com espelhamento de camada e respeita limites', () => {
  const res = gerarCaixasItem3d({
    xStart: 5,
    yStart: 6,
    zBase: 11,
    maxWidthCm: 100,
    slotDepthCm: 120,
    maxHeightCm: 63,
    fileirasLargura: 4,
    caixasComprimento: 3,
    camadasAltura: 2,
    larguraOcupadaCm: 100,
    alturaOcupadaCm: 40,
    caixaLarguraCm: 22,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 26,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: true,
    podeGirar: true,
    aplicarCulling: false,
  });

  assert.equal(res.amarrado, true);
  assert.equal(res.caixas.length, 26);

  const c1 = res.caixas.filter((c) => c.camada === 1);
  const c2 = res.caixas.filter((c) => c.camada === 2);
  assert.equal(c1.length, 13);
  assert.equal(c2.length, 13);
  assert.ok(c1.some((c) => c.rotacionada) && c1.some((c) => !c.rotacionada));

  // Camada 2 é espelhada em X/Y no palete em relação à camada 1
  const minXRotC1 = Math.min(...c1.filter((c) => c.rotacionada).map((c) => c.x));
  const minXRotC2 = Math.min(...c2.filter((c) => c.rotacionada).map((c) => c.x));
  assert.notEqual(Math.round(minXRotC1), Math.round(minXRotC2));

  // Nenhuma caixa ultrapassa o footprint do item
  for (const b of res.caixas) {
    assert.ok(b.x >= 5 && b.x + b.dx <= 5 + res.footprintW + 0.01);
    assert.ok(b.y >= 6 && b.y + b.dy <= 6 + res.footprintD + 0.01);
  }

  // Camada 2 deve estar fisicamente apoiada sobre a camada 1 sem ponta flutuando
  const toRects = (arr: typeof c1) =>
    arr.map((b) => ({ x: b.x, y: b.y, w: b.dx + 1.5, h: b.dy + 1.5, rotacionada: b.rotacionada }));
  assert.equal(verificarApoioCamada(toRects(c1), toRects(c2), 0.85, 1.5), true);
});

test('gerarCaixasItem3d não deixa pontas flutuando em caso de caixa quase quadrada (ex.: CX 132 em Vão A11)', () => {
  const res = gerarCaixasItem3d({
    xStart: 0,
    yStart: 0,
    zBase: 11,
    maxWidthCm: 100,
    slotDepthCm: 120,
    maxHeightCm: 74,
    fileirasLargura: 3,
    caixasComprimento: 4,
    camadasAltura: 4,
    larguraOcupadaCm: 79.2,
    alturaOcupadaCm: 72,
    caixaLarguraCm: 26.4,
    caixaComprimentoCm: 24.4,
    caixaAlturaCm: 18,
    qtdCaixasAlvo: 48,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: true,
    podeGirar: true,
    aplicarCulling: false,
  });

  const porCamada = [1, 2, 3, 4].map((cam) =>
    res.caixas
      .filter((c) => c.camada === cam)
      .map((c) => ({ x: c.x, y: c.y, w: c.dx, h: c.dy, rotacionada: c.rotacionada })),
  );

  for (let i = 0; i < porCamada.length - 1; i++) {
    assert.equal(
      verificarApoioCamada(porCamada[i], porCamada[i + 1], 0.85, 1.5),
      true,
      `Camada ${i + 2} não pode ter ponta flutuando sobre camada ${i + 1}`,
    );
  }
});

test('gerarLayoutVao3d mantém paridade física entre Prateleira 3D (com culling) e Palete 3D (sem culling)', () => {
  const itemA = makeItem({
    id: 'al-a',
    produtoCodigo: '2.11.054',
    fileirasLargura: 3,
    caixasComprimento: 4,
    camadasAltura: 4,
    caixaId: 'cx-9',
    caixaLarguraCm: 19,
    caixaComprimentoCm: 29,
    caixaAlturaCm: 18,
    larguraOcupadaCm: 57,
    alturaOcupadaCm: 72,
    totalCaixas: 48,
  });
  const itemB = makeItem({
    id: 'al-b',
    produtoCodigo: '2.13.039',
    fileirasLargura: 2,
    caixasComprimento: 3,
    camadasAltura: 3,
    caixaId: 'cx-fix',
    caixaLarguraCm: 20,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    larguraOcupadaCm: 40,
    alturaOcupadaCm: 60,
    totalCaixas: 18,
  });
  const pos = makePos('p-b2', 'B2', 'picking', 1, [itemA, itemB]);
  const prods = new Map<string, ProdutoDimensao>([
    ['2.11.054', makeProd({ codigo: '2.11.054', estoqueCaixas: 60 })],
    ['2.13.039', makeProd({ codigo: '2.13.039', estoqueCaixas: 20 })],
  ]);
  const saldos = distribuirEstoquePorAlocacao([pos], prods);
  const caixasMap = new Map<string, Caixa>([
    [
      'cx-fix',
      {
        id: 'cx-fix',
        codigo: 'FIX',
        nome: 'Sem giro',
        alturaCm: 20,
        comprimentoCm: 35,
        larguraCm: 20,
        empilhamentoMax: 4,
        insumoErpCodigo: null,
        podeGirar: false,
        ativo: true,
        observacoes: null,
      },
    ],
  ]);

  const palete = gerarLayoutVao3d({
    posicao: pos,
    saldos,
    caixaPorId: caixasMap,
    modoQtd: 'capacidade',
    usarAmarracao: true,
    aplicarCulling: false,
    dirSign: 1,
  });
  const prateleira = gerarLayoutVao3d({
    posicao: pos,
    saldos,
    caixaPorId: caixasMap,
    modoQtd: 'capacidade',
    usarAmarracao: true,
    aplicarCulling: true,
    dirSign: 1,
  });

  assert.equal(prateleira.itens.length, palete.itens.length);
  for (let i = 0; i < palete.itens.length; i++) {
    assert.equal(prateleira.itens[i].amarrado, palete.itens[i].amarrado);
    // podeGirar = false no itemB impede rotação nos dois modos
    if (palete.itens[i].item.id === 'al-b') {
      assert.equal(palete.itens[i].amarrado, false);
      assert.ok(palete.itens[i].caixas.every((c) => !c.rotacionada));
      assert.ok(prateleira.itens[i].caixas.every((c) => !c.rotacionada));
    }

    // Fila frontal (menor Y) idêntica nos dois modos
    const minYP = Math.min(...palete.itens[i].caixas.map((c) => c.y));
    const frontPal = palete.itens[i].caixas.filter((c) => Math.abs(c.y - minYP) < 1);
    const frontPrat = prateleira.itens[i].caixas.filter((c) => Math.abs(c.y - minYP) < 1);
    assert.equal(frontPrat.length, frontPal.length);

    // Camada superior (maior Z) idêntica nos dois modos
    const maxZP = Math.max(...palete.itens[i].caixas.map((c) => c.z));
    const topPal = palete.itens[i].caixas.filter((c) => Math.abs(c.z - maxZP) < 1);
    const topPrat = prateleira.itens[i].caixas.filter((c) => Math.abs(c.z - maxZP) < 1);
    assert.equal(topPrat.length, topPal.length);

    // Culling reduz caixas internas sem alterar faces visíveis em pilhas densas
    assert.ok(prateleira.itens[i].caixas.length < palete.itens[i].caixas.length);
  }
});

test('coresItemVao3d atribui cores distintas para múltiplos produtos no mesmo vão', () => {
  const swatches = [0, 1, 2, 3, 4].map(
    (idx) => coresItemVao3d(idx, 5, false, false, false, false).swatch,
  );
  assert.equal(new Set(swatches).size, 5);
  assert.equal(
    coresItemVao3d(0, 1, false, false, false, false).swatch,
    coresItemVao3d(1, 1, false, false, false, false).swatch,
  );
});

test('gerarCaixasItem3d com podeGirar=false não rotaciona nenhuma caixa', () => {
  const res = gerarCaixasItem3d({
    xStart: 0,
    yStart: 0,
    zBase: 11,
    maxWidthCm: 100,
    slotDepthCm: 120,
    maxHeightCm: 63,
    fileirasLargura: 4,
    caixasComprimento: 3,
    camadasAltura: 2,
    larguraOcupadaCm: 100,
    alturaOcupadaCm: 40,
    caixaLarguraCm: 22,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 16,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: true,
    podeGirar: false,
    aplicarCulling: false,
  });

  assert.equal(res.amarrado, false);
  assert.ok(res.caixas.every((c) => c.rotacionada === false));
});

test('ordenarCaixas3dPorCamera ordena profundidade e camadas corretamente em todos os quadrantes', () => {
  const frente = { id: 'frente', x: 0, y: 0, z: 0, dx: 20, dy: 20, dz: 18 };
  const fundo = { id: 'fundo', x: 0, y: 60, z: 0, dx: 20, dy: 20, dz: 18 };
  const dir = { id: 'dir', x: 50, y: 0, z: 0, dx: 20, dy: 20, dz: 18 };
  const topo = { id: 'topo', x: 0, y: 0, z: 20, dx: 20, dy: 20, dz: 18 };

  const ord0 = ordenarCaixas3dPorCamera([frente, fundo], 0).map((c) => c.id);
  assert.deepEqual(ord0, ['fundo', 'frente']);

  const ord180 = ordenarCaixas3dPorCamera([frente, fundo], 180).map((c) => c.id);
  assert.deepEqual(ord180, ['frente', 'fundo']);

  const ord90 = ordenarCaixas3dPorCamera([frente, dir], 90).map((c) => c.id);
  assert.deepEqual(ord90, ['frente', 'dir']);

  for (const yaw of [0, 90, 180, 270]) {
    const ordZ = ordenarCaixas3dPorCamera([topo, frente], yaw).map((c) => c.id);
    assert.deepEqual(ordZ, ['frente', 'topo']);
  }
});

test('gerarLayoutVao3d ativa amarração real em vãos multi-produto em modo auto (ex.: Vão F6)', () => {
  const itemF6A = makeItem({
    id: 'al-f6a',
    produtoCodigo: '2.11.010',
    fileirasLargura: 2,
    caixasComprimento: 4,
    camadasAltura: 3,
    caixaId: 'cx-24',
    caixaLarguraCm: 15.8,
    caixaComprimentoCm: 26.8,
    caixaAlturaCm: 24.7,
    larguraOcupadaCm: 31.6,
    alturaOcupadaCm: 74.1,
    totalCaixas: 24,
    orientacaoModo: 'auto',
    orientacaoEfetiva: 'normal',
    amarrado: false,
  });
  const itemF6B = makeItem({
    id: 'al-f6b',
    produtoCodigo: '2.11.011',
    fileirasLargura: 2,
    caixasComprimento: 4,
    camadasAltura: 3,
    caixaId: 'cx-24',
    caixaLarguraCm: 15.8,
    caixaComprimentoCm: 26.8,
    caixaAlturaCm: 24.7,
    larguraOcupadaCm: 31.6,
    alturaOcupadaCm: 74.1,
    totalCaixas: 24,
    orientacaoModo: 'auto',
    orientacaoEfetiva: 'normal',
    amarrado: false,
  });
  const posF6 = makePos('p-f6', 'F6', 'picking', 3, [itemF6A, itemF6B]);
  const prods = new Map<string, ProdutoDimensao>([
    ['2.11.010', makeProd({ codigo: '2.11.010', estoqueCaixas: 30 })],
    ['2.11.011', makeProd({ codigo: '2.11.011', estoqueCaixas: 30 })],
  ]);
  const saldos = distribuirEstoquePorAlocacao([posF6], prods);
  const res = gerarLayoutVao3d({
    posicao: posF6,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'capacidade',
    usarAmarracao: true,
    aplicarCulling: false,
    dirSign: 1,
  });

  assert.equal(res.itens[0].amarrado, true);
  assert.equal(res.itens[1].amarrado, true);
  assert.ok(res.itens[0].caixas.some((c) => c.rotacionada));
  assert.ok(res.itens[0].caixas.some((c) => !c.rotacionada));
});

test('gerarLayoutVao3d aplica amarração por transpasse em Cx 132 (E12) e em bloco parcial de 2 fileiras (G1)', () => {
  const itemE12 = makeItem({
    id: 'al-e12',
    posicaoId: 'p-e12',
    posicaoCodigo: 'E12',
    papel: 'pulmao',
    andar: 6,
    produtoCodigo: '2.12.053',
    fileirasLargura: 3,
    caixasComprimento: 4,
    camadasAltura: 4,
    caixaId: 'cx_132',
    caixaCodigo: '132',
    caixaLarguraCm: 26.4,
    caixaComprimentoCm: 26.4,
    caixaAlturaCm: 17.6,
    larguraOcupadaCm: 95,
    alturaOcupadaCm: 70.4,
    totalCaixas: 48,
    orientacaoModo: 'amarracao',
    amarrado: true,
  });
  const posE12 = makePos('p-e12', 'E12', 'pulmao', 6, [itemE12]);

  const itemG1 = makeItem({
    id: 'al-g1',
    posicaoId: 'p-g1',
    posicaoCodigo: 'G1',
    papel: 'picking',
    andar: 1,
    produtoCodigo: '2.12.055',
    fileirasLargura: 2,
    caixasComprimento: 4,
    camadasAltura: 4,
    caixaId: 'cx_132',
    caixaCodigo: '132',
    caixaLarguraCm: 26.4,
    caixaComprimentoCm: 26.4,
    caixaAlturaCm: 17.6,
    larguraOcupadaCm: 52.8,
    alturaOcupadaCm: 70.4,
    totalCaixas: 32,
    orientacaoModo: 'auto',
    amarrado: false,
  });
  const posG1 = makePos('p-g1', 'G1', 'picking', 1, [itemG1]);

  const prods = new Map<string, ProdutoDimensao>([
    ['2.12.053', makeProd({ codigo: '2.12.053', estoqueCaixas: 48 })],
    ['2.12.055', makeProd({ codigo: '2.12.055', estoqueCaixas: 32 })],
  ]);
  const saldos = distribuirEstoquePorAlocacao([posE12, posG1], prods);
  const resE12 = gerarLayoutVao3d({
    posicao: posE12,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'capacidade',
    usarAmarracao: true,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(resE12.itens[0].amarrado, true);
  assert.equal(resE12.itens[0].caixas.length, 48);

  const resG1 = gerarLayoutVao3d({
    posicao: posG1,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'capacidade',
    usarAmarracao: true,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(resG1.itens[0].amarrado, true);
  assert.equal(resG1.itens[0].caixas.length, 32);
});

test('distribuirEstoquePorAlocacao soma opPendenteCaixas no padrão e separa Só Físico', () => {
  const itemPick = makeItem({
    id: 'al-fut-1',
    posicaoId: 'pos-a1',
    posicaoCodigo: 'A1',
    papel: 'picking',
    andar: 1,
    produtoCodigo: '2.12.053',
    totalCaixas: 12,
  });
  const itemPulm = makeItem({
    id: 'al-fut-2',
    posicaoId: 'pos-e12',
    posicaoCodigo: 'E12',
    papel: 'pulmao',
    andar: 6,
    produtoCodigo: '2.12.053',
    totalCaixas: 48,
  });
  const posicoes = [
    makePos('pos-a1', 'A1', 'picking', 1, [itemPick]),
    makePos('pos-e12', 'E12', 'pulmao', 6, [itemPulm]),
  ];
  const prods = new Map<string, ProdutoDimensao>([
    [
      '2.12.053',
      makeProd({
        codigo: '2.12.053',
        estoqueAtual: -120,
        estoqueCaixas: 0,
        opPendenteUnidades: 90,
        opPendenteCaixas: 30,
      }),
    ],
  ]);

  // Padrão (Estoque + Prod.): 0 físico + 30 produção futura = 30 cx (12 picking + 18 pulmão)
  const saldosComProd = distribuirEstoquePorAlocacao(posicoes, prods);
  assert.equal(saldosComProd.get('al-fut-1')?.caixasEstoque, 12);
  assert.equal(saldosComProd.get('al-fut-2')?.caixasEstoque, 18);
  assert.equal(saldosComProd.get('al-fut-2')?.estoqueTotalProdutoCx, 30);

  // Só Físico (incluirProducaoFutura = false): 0 físico -> 0 cx
  const saldosSoFisico = distribuirEstoquePorAlocacao(posicoes, prods, false);
  assert.equal(saldosSoFisico.get('al-fut-1')?.caixasEstoque, 0);
  assert.equal(saldosSoFisico.get('al-fut-2')?.caixasEstoque, 0);
});

test('nao_gera_caixa_flutuante_quando_base_vazia_ou_parcial_em_D4', () => {
  const baseItem = makeItem({
    id: 'al-d4-base',
    posicaoId: 'p-d4',
    posicaoCodigo: 'D4',
    papel: 'picking',
    andar: 2,
    produtoCodigo: '2.11.100',
    fileirasLargura: 3,
    caixasComprimento: 4,
    camadasAltura: 2,
    caixaId: 'cx_9',
    caixaCodigo: '9',
    caixaLarguraCm: 14.7,
    caixaComprimentoCm: 19.5,
    caixaAlturaCm: 22.5,
    larguraOcupadaCm: 44.1,
    alturaOcupadaCm: 45,
    totalCaixas: 24,
  });
  const topoItem = makeItem({
    id: 'al-d4-topo',
    posicaoId: 'p-d4',
    posicaoCodigo: 'D4',
    papel: 'picking',
    andar: 2,
    produtoCodigo: '2.11.101',
    fileirasLargura: 2,
    caixasComprimento: 3,
    camadasAltura: 1,
    caixaId: 'cx_9',
    caixaCodigo: '9',
    caixaLarguraCm: 14.7,
    caixaComprimentoCm: 19.5,
    caixaAlturaCm: 22.5,
    larguraOcupadaCm: 29.4,
    alturaOcupadaCm: 22.5,
    totalCaixas: 6,
    empilhadoSobre: '2.11.100',
  });
  const posD4 = makePos('p-d4', 'D4', 'picking', 2, [baseItem, topoItem]);
  const paleteH = 11;

  const assertSemCaixasFlutuantes = (caixas: Array<{ x: number; y: number; z: number; dx: number; dy: number; dz: number }>) => {
    for (const c of caixas) {
      if (c.z <= paleteH + 0.05) continue;
      // Precisa existir ao menos uma caixa imediatamente abaixo cobrindo sua base
      const abaixo = caixas.filter(
        (b) => b !== c && b.z + b.dz <= c.z + 0.1 && c.z - (b.z + b.dz) <= 2.5,
      );
      assert.ok(abaixo.length > 0, `Caixa em z=${c.z} sem apoio imediato abaixo`);
      let overlap = 0;
      for (const b of abaixo) {
        const ix = Math.max(0, Math.min(c.x + c.dx, b.x + b.dx) - Math.max(c.x, b.x));
        const iy = Math.max(0, Math.min(c.y + c.dy, b.y + b.dy) - Math.max(c.y, b.y));
        overlap += ix * iy;
      }
      assert.ok(
        overlap / (c.dx * c.dy) >= 0.7,
        `Caixa em z=${c.z} com apoio insuficiente (${((overlap / (c.dx * c.dy)) * 100).toFixed(1)}%)`,
      );
    }
  };

  // Caso 1: Base com estCx = 0 e topo com estCx = 6 -> topo apoia direto no palete (z = paleteH), nunca suspenso no ar
  const saldosBaseVazia = new Map([
    [
      'al-d4-base',
      {
        caixasEstoque: 0,
        caixasFisico: 0,
        caixasFuturo: 0,
        caixasCapacidade: 24,
        estoqueTotalProdutoCx: 0,
        fisicoTotalProdutoCx: 0,
        futuroTotalProdutoCx: 0,
        semSaldoInfo: false,
      },
    ],
    [
      'al-d4-topo',
      {
        caixasEstoque: 6,
        caixasFisico: 6,
        caixasFuturo: 0,
        caixasCapacidade: 6,
        estoqueTotalProdutoCx: 6,
        fisicoTotalProdutoCx: 6,
        futuroTotalProdutoCx: 0,
        semSaldoInfo: false,
      },
    ],
  ]);
  const resVazia = gerarLayoutVao3d({
    posicao: posD4,
    saldos: saldosBaseVazia,
    caixaPorId: new Map(),
    modoQtd: 'estoque',
    usarAmarracao: true,
    zBase: paleteH,
    alturaMaxCaixasCm: 74,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(resVazia.itens[0].caixas.length, 0);
  assert.equal(resVazia.itens[1].caixas.length, 6);
  assert.ok(resVazia.itens[1].caixas.every((c) => Math.abs(c.z - paleteH) < 0.01));
  assertSemCaixasFlutuantes(resVazia.itens.flatMap((i) => i.caixas));

  // Caso 2: Base com apenas 1 camada (12 cx < 24 capCx) -> topo apoia imediatamente sobre a 1ª camada (não na 2ª vazia!)
  const saldosBase1Camada = new Map([
    [
      'al-d4-base',
      {
        caixasEstoque: 12,
        caixasFisico: 12,
        caixasFuturo: 0,
        caixasCapacidade: 24,
        estoqueTotalProdutoCx: 12,
        fisicoTotalProdutoCx: 12,
        futuroTotalProdutoCx: 0,
        semSaldoInfo: false,
      },
    ],
    [
      'al-d4-topo',
      {
        caixasEstoque: 6,
        caixasFisico: 6,
        caixasFuturo: 0,
        caixasCapacidade: 6,
        estoqueTotalProdutoCx: 6,
        fisicoTotalProdutoCx: 6,
        futuroTotalProdutoCx: 0,
        semSaldoInfo: false,
      },
    ],
  ]);
  const res1Camada = gerarLayoutVao3d({
    posicao: posD4,
    saldos: saldosBase1Camada,
    caixaPorId: new Map(),
    modoQtd: 'estoque',
    usarAmarracao: true,
    zBase: paleteH,
    alturaMaxCaixasCm: 74,
    aplicarCulling: false,
    dirSign: 1,
  });
  const maxZBase = Math.max(...res1Camada.itens[0].caixas.map((c) => c.z + c.dz));
  const minZTopo = Math.min(...res1Camada.itens[1].caixas.map((c) => c.z));
  assert.ok(minZTopo - maxZBase <= 1.0 && minZTopo >= maxZBase, `gap inesperado: ${minZTopo - maxZBase}`);
  assertSemCaixasFlutuantes(res1Camada.itens.flatMap((i) => i.caixas));
});

test('ordenarCaixas3dPorCamera_rapida_em_volume_alto', () => {
  const lote: Array<{ id: number; x: number; y: number; z: number; dx: number; dy: number; dz: number }> = [];
  let id = 0;
  for (let iz = 0; iz < 6; iz++) {
    for (let iy = 0; iy < 6; iy++) {
      for (let ix = 0; ix < 6; ix++) {
        lote.push({
          id: id++,
          x: ix * 16,
          y: iy * 20,
          z: iz * 15,
          dx: 15,
          dy: 19,
          dz: 14,
        });
      }
    }
  }
  const t0 = performance.now();
  const ordenado = ordenarCaixas3dPorCamera(lote, 35);
  const dt = performance.now() - t0;
  assert.equal(ordenado.length, 216);
  // Nenhuma caixa pode aparecer antes de outra estritamente abaixo dela
  const idxMap = new Map(ordenado.map((c, idx) => [c.id, idx]));
  for (const c of lote) {
    if (c.z > 0) {
      const abaixo = lote.find((b) => b.x === c.x && b.y === c.y && b.z + b.dz < c.z);
      if (abaixo) {
        assert.ok((idxMap.get(abaixo.id) ?? 0) < (idxMap.get(c.id) ?? 0));
      }
    }
  }
  assert.ok(dt < 200, `ordenação demorou ${dt.toFixed(1)}ms`);
});

test('distribuirEstoquePorAlocacao_separa_fisico_e_futuro_sem_misturar', () => {
  const itemPick = makeItem({
    id: 'al-sep-pick',
    posicaoId: 'pos-a1',
    posicaoCodigo: 'A1',
    papel: 'picking',
    andar: 1,
    produtoCodigo: '2.15.001',
    totalCaixas: 12,
  });
  const itemPulm = makeItem({
    id: 'al-sep-pulm',
    posicaoId: 'pos-a5',
    posicaoCodigo: 'A5',
    papel: 'pulmao',
    andar: 3,
    produtoCodigo: '2.15.001',
    totalCaixas: 24,
  });
  const posicoes = [
    makePos('pos-a5', 'A5', 'pulmao', 3, [itemPulm]),
    makePos('pos-a1', 'A1', 'picking', 1, [itemPick]),
  ];
  const prods = new Map<string, ProdutoDimensao>([
    [
      '2.15.001',
      makeProd({
        codigo: '2.15.001',
        estoqueAtual: 240,
        estoqueCaixas: 10,
        opPendenteUnidades: 240,
        opPendenteCaixas: 10,
      }),
    ],
  ]);

  const saldos = distribuirEstoquePorAlocacao(posicoes, prods, true);
  const sPick = saldos.get('al-sep-pick');
  const sPulm = saldos.get('al-sep-pulm');

  // Picking (cap 12): 10 físico + 2 futuro = 12
  assert.equal(sPick?.caixasFisico, 10);
  assert.equal(sPick?.caixasFuturo, 2);
  assert.equal(sPick?.caixasEstoque, 12);
  assert.equal(sPick?.fisicoTotalProdutoCx, 10);
  assert.equal(sPick?.futuroTotalProdutoCx, 10);

  // Pulmão (cap 24): 0 físico + 8 futuro restante = 8
  assert.equal(sPulm?.caixasFisico, 0);
  assert.equal(sPulm?.caixasFuturo, 8);
  assert.equal(sPulm?.caixasEstoque, 8);
  assert.equal(sPulm?.semSaldoInfo, false);

  // Sem produção futura: só físico (10 no picking, 0 no pulmão)
  const saldosFis = distribuirEstoquePorAlocacao(posicoes, prods, false);
  assert.equal(saldosFis.get('al-sep-pick')?.caixasFisico, 10);
  assert.equal(saldosFis.get('al-sep-pick')?.caixasFuturo, 0);
  assert.equal(saldosFis.get('al-sep-pulm')?.caixasFisico, 0);
  assert.equal(saldosFis.get('al-sep-pulm')?.caixasFuturo, 0);
});

test('gerarLayoutVao3d_marca_caixas_fisicas_e_futuras_corretamente', () => {
  const item = makeItem({
    id: 'al-vis-1',
    posicaoId: 'p-vis',
    posicaoCodigo: 'B1',
    papel: 'picking',
    andar: 1,
    produtoCodigo: '2.15.002',
    fileirasLargura: 2,
    caixasComprimento: 3,
    camadasAltura: 2,
    caixaLarguraCm: 22,
    caixaComprimentoCm: 35,
    caixaAlturaCm: 20,
    larguraOcupadaCm: 44,
    alturaOcupadaCm: 40,
    totalCaixas: 12,
  });
  const pos = makePos('p-vis', 'B1', 'picking', 1, [item]);
  const prods = new Map<string, ProdutoDimensao>([
    [
      '2.15.002',
      makeProd({
        codigo: '2.15.002',
        estoqueAtual: 144,
        estoqueCaixas: 6,
        opPendenteUnidades: 144,
        opPendenteCaixas: 6,
      }),
    ],
  ]);

  const saldos = distribuirEstoquePorAlocacao([pos], prods, true);

  // 1) Modo 'estoque': 6 físicas (camada inferior z=0) + 6 futuras (camada superior)
  const layoutEstoque = gerarLayoutVao3d({
    posicao: pos,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'estoque',
    usarAmarracao: false,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(layoutEstoque.itens[0].fisCx, 6);
  assert.equal(layoutEstoque.itens[0].futCx, 6);
  const caixasEst = layoutEstoque.itens[0].caixas;
  assert.equal(caixasEst.length, 12);
  const fisicasEst = caixasEst.filter((c) => c.origem === 'fisico');
  const futurasEst = caixasEst.filter((c) => c.origem === 'futuro');
  assert.equal(fisicasEst.length, 6);
  assert.equal(futurasEst.length, 6);
  const maxZFis = Math.max(...fisicasEst.map((c) => c.z));
  const minZFut = Math.min(...futurasEst.map((c) => c.z));
  assert.ok(maxZFis < minZFut, 'caixas físicas devem ficar nas camadas inferiores');

  // 2) Modo 'fisico': apenas 6 caixas, todas 'fisico'
  const layoutFisico = gerarLayoutVao3d({
    posicao: pos,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'fisico',
    usarAmarracao: false,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(layoutFisico.itens[0].futCx, 0);
  assert.equal(layoutFisico.itens[0].caixas.length, 6);
  assert.ok(layoutFisico.itens[0].caixas.every((c) => c.origem === 'fisico'));

  // 3) Modo 'capacidade': 12 caixas, todas 'fisico' (sem filtro futuro)
  const layoutCap = gerarLayoutVao3d({
    posicao: pos,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'capacidade',
    usarAmarracao: false,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(layoutCap.itens[0].futCx, 0);
  assert.equal(layoutCap.itens[0].caixas.length, 12);
  assert.ok(layoutCap.itens[0].caixas.every((c) => c.origem === 'fisico'));

  // Confere coresCaixaFuturo
  const corFut = coresCaixaFuturo();
  assert.equal(corFut.stroke, 'hsl(201 96% 32%)');
});

test('corLinhaVao3d usa apenas HSL para linhas, kits e coloração sem hex literais', () => {
  const corL2 = corLinhaVao3d('2', false, false, false);
  const corL2Rot = corLinhaVao3d('2', false, false, true);
  const corKit = corLinhaVao3d('2', true, false, false);
  const corColoracao = corLinhaVao3d('5', false, true, false);
  const corEstouro = corLinhaVao3d('2', false, false, false, true);

  for (const c of [corL2, corL2Rot, corKit, corColoracao]) {
    for (const val of [c.top, c.front, c.side, c.stroke, c.swatch]) {
      assert.ok(val.startsWith('hsl('), `esperado hsl(...) em ${val}`);
      assert.equal(val.includes('#'), false, `não deve conter hex em ${val}`);
    }
  }
  assert.notEqual(corL2.front, corL2Rot.front);
  assert.notEqual(corKit.front, corL2.front);
  assert.notEqual(corColoracao.front, corL2.front);
  assert.equal(corEstouro.stroke, 'hsl(0 72% 51%)');
  assert.ok(!corEstouro.stroke.includes('#'));
  assert.equal(corLinhaVao3d('2', false, false).swatch, corLinhaVao3d('2', false, false).swatch);
});

test('caixas3d protege funções puras contra NaN, Infinity e divisão por zero', () => {
  const cam = criarCamera3d(Number.NaN, Number.POSITIVE_INFINITY);
  for (const v of [cam.ux, cam.uy, cam.vx, cam.vy, cam.vz, cam.wx, cam.wy, cam.wz]) {
    assert.ok(Number.isFinite(v));
  }

  const pt = projetarPonto3d(cam, Number.NaN, Number.POSITIVE_INFINITY, -10, Number.NaN, 0, 0);
  assert.ok(Number.isFinite(pt.px) && Number.isFinite(pt.py) && Number.isFinite(pt.depth));

  const corNan = coresItemVao3d(Number.NaN, 3, false, false, false, true);
  assert.ok(corNan.front.startsWith('hsl('));
  const corInf = coresItemVao3d(Number.POSITIVE_INFINITY, 3, false, false, false, false);
  assert.ok(corInf.front.startsWith('hsl('));

  const ordenadas = ordenarCaixas3dPorCamera(
    [
      { x: 0, y: 0, z: 0, dx: 10, dy: 10, dz: 10 },
      { x: 20, y: 0, z: 0, dx: 10, dy: 10, dz: 10 },
    ],
    Number.NaN,
  );
  assert.equal(ordenadas.length, 2);

  const apoioInvalido = calcularApoioSobreBase(
    [{ x: 0, y: 0, z: 0, dx: 20, dy: 20, dz: 10, ix: 0, iy: 0, iz: 0, rotacionada: false }],
    Number.NaN,
    0,
    Number.NaN,
  );
  assert.equal(apoioInvalido.apoiadoEmCaixa, false);
  assert.ok(Number.isFinite(apoioInvalido.zTop));
  assert.ok(Number.isFinite(apoioInvalido.maxX) && Number.isFinite(apoioInvalido.maxY));

  const itemBorda = makeItem({
    fileirasLargura: Number.NaN,
    camadasAltura: Number.NaN,
    caixasComprimento: Number.NaN,
    larguraOcupadaCm: Number.NaN,
    alturaOcupadaCm: Number.NaN,
    caixaLarguraCm: Number.POSITIVE_INFINITY,
    caixaComprimentoCm: Number.NaN,
    caixaAlturaCm: Number.NaN,
    totalCaixas: Number.NaN,
    qtdeCx: 12,
  });
  const posBorda = makePos('p-borda', 'A1', 'picking', 1, [itemBorda]);
  posBorda.larguraCm = Number.NaN;
  posBorda.comprimentoCm = Number.NaN;
  posBorda.alturaCm = Number.POSITIVE_INFINITY;
  posBorda.ocupacaoManualPct = Number.NaN;

  const prodBorda = makeProd({
    estoqueAtual: 120,
    estoqueCaixas: Number.NaN,
    qtdeCxEfetiva: Number.NaN,
    opPendenteCaixas: Number.NaN,
    opPendenteUnidades: Number.POSITIVE_INFINITY,
  });
  const saldos = distribuirEstoquePorAlocacao([posBorda], new Map([[prodBorda.codigo, prodBorda]]));
  const saldo = saldos.get(itemBorda.id);
  assert.ok(saldo);
  assert.equal(saldo.caixasFisico, 1);
  assert.ok(Number.isFinite(saldo.caixasEstoque) && Number.isFinite(saldo.caixasCapacidade));

  const layout = gerarLayoutVao3d({
    posicao: posBorda,
    saldos,
    caixaPorId: new Map<string, Caixa>(),
    modoQtd: 'estoque',
    usarAmarracao: true,
    zBase: Number.NaN,
    alturaMaxCaixasCm: Number.NaN,
  });
  assert.ok(Number.isFinite(layout.wVao) && Number.isFinite(layout.larguraLivreCm));
  assert.equal(layout.itens.length, 1);
  for (const c of layout.itens[0].caixas) {
    assert.ok(
      Number.isFinite(c.x) &&
        Number.isFinite(c.y) &&
        Number.isFinite(c.z) &&
        Number.isFinite(c.dx) &&
        Number.isFinite(c.dy) &&
        Number.isFinite(c.dz),
    );
  }

  const genNan = gerarCaixasItem3d({
    xStart: Number.NaN,
    yStart: Number.POSITIVE_INFINITY,
    zBase: Number.NaN,
    maxWidthCm: 0,
    slotDepthCm: -10,
    maxHeightCm: Number.NaN,
    fileirasLargura: 0,
    caixasComprimento: Number.NaN,
    camadasAltura: Number.NaN,
    larguraOcupadaCm: Number.NaN,
    alturaOcupadaCm: Number.NaN,
    caixaLarguraCm: Number.POSITIVE_INFINITY,
    caixaComprimentoCm: Number.NaN,
    caixaAlturaCm: Number.NaN,
    qtdCaixasAlvo: 4,
    dirSign: 1,
    modoDetalhe: 'foco',
  });
  assert.ok(genNan.caixas.length > 0);
  for (const c of genNan.caixas) {
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z));
  }

  const resumoVao = resumoTipoOcupacaoVao(
    { tipoOcupacao: 'misto', ocupacaoManualPct: Number.NaN, alturaCm: Number.POSITIVE_INFINITY, itens: [] },
    Number.NaN,
  );
  assert.equal(resumoVao.ehMistoVazio, true);
  assert.equal(resumoVao.pctMisto, 50);
  assert.ok(Number.isFinite(resumoVao.alturaMistoCm));
});

test('loop22: gerarCaixasItem3d nunca amarra 1 camada, caixa quase quadrada sem folga ou podeGirar=false', () => {
  // 1) 1 camada por altura (nz = 1) -> amarrado = false
  const umaCamada = gerarCaixasItem3d({
    xStart: 0,
    yStart: 0,
    zBase: 11,
    maxWidthCm: 100,
    slotDepthCm: 120,
    maxHeightCm: 35,
    fileirasLargura: 3,
    caixasComprimento: 3,
    camadasAltura: 1,
    larguraOcupadaCm: 100,
    alturaOcupadaCm: 29,
    caixaLarguraCm: 26,
    caixaComprimentoCm: 36,
    caixaAlturaCm: 29,
    qtdCaixasAlvo: 10,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: true,
    podeGirar: true,
    aplicarCulling: false,
  });
  assert.equal(umaCamada.amarrado, false);

  // 2) Quantidade alvo cabe na 1ª camada (sem 2ª camada física) -> amarrado = false
  const soPrimeiraCamada = gerarCaixasItem3d({
    xStart: 0,
    yStart: 0,
    zBase: 11,
    maxWidthCm: 95,
    slotDepthCm: 120,
    maxHeightCm: 74,
    fileirasLargura: 6,
    caixasComprimento: 5,
    camadasAltura: 3,
    larguraOcupadaCm: 95,
    alturaOcupadaCm: 60,
    caixaLarguraCm: 15,
    caixaComprimentoCm: 23,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 12,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: true,
    podeGirar: true,
    aplicarCulling: false,
  });
  assert.equal(soPrimeiraCamada.amarrado, false);

  // 3) Caixa quase quadrada 26.0 x 26.3 sem folga (79x106) -> amarrado = false
  const quaseQuad = gerarCaixasItem3d({
    xStart: 0,
    yStart: 0,
    zBase: 11,
    maxWidthCm: 79,
    slotDepthCm: 106,
    maxHeightCm: 74,
    fileirasLargura: 3,
    caixasComprimento: 4,
    camadasAltura: 3,
    larguraOcupadaCm: 79,
    alturaOcupadaCm: 60,
    caixaLarguraCm: 26.0,
    caixaComprimentoCm: 26.3,
    caixaAlturaCm: 20,
    qtdCaixasAlvo: 36,
    dirSign: 1,
    modoDetalhe: 'foco',
    usarAmarracao: true,
    podeGirar: true,
    aplicarCulling: false,
  });
  assert.equal(quaseQuad.amarrado, false);

  // 4) Backend rejeitou amarração (modoPedido=amarracao, modoAplicado=normal) -> 3D segue paridade
  const itemRejeitado = makeItem({
    id: 'al-rej',
    fileirasLargura: 2,
    caixasComprimento: 2,
    camadasAltura: 3,
    caixaLarguraCm: 26.4,
    caixaComprimentoCm: 26.4,
    caixaAlturaCm: 17.6,
    larguraOcupadaCm: 52.8,
    alturaOcupadaCm: 52.8,
    totalCaixas: 12,
    orientacaoModo: 'amarracao',
    modoPedido: 'amarracao',
    modoAplicado: 'normal',
    amarrado: false,
  });
  const posRej = makePos('p-rej', 'R1', 'picking', 1, [itemRejeitado]);
  posRej.larguraCm = 53;
  posRej.comprimentoCm = 53;
  const saldos = distribuirEstoquePorAlocacao([posRej], new Map());
  const layoutRej = gerarLayoutVao3d({
    posicao: posRej,
    saldos,
    caixaPorId: new Map(),
    modoQtd: 'capacidade',
    usarAmarracao: true,
    aplicarCulling: false,
    dirSign: 1,
  });
  assert.equal(layoutRej.itens[0].amarrado, false);
});
