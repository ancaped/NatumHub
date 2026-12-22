import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as galpao3d from '../../src/modules/expedicao/alocacao/galpao3dLayout';
import {
  CAMERA_ENTRADA,
  CAMERA_FUNDOS,
  ESPESSURA_LONGARINA_M,
  GALPAO_LAJES,
  MODULO_COMPRIMENTO_M,
  PRATELEIRAS_GALPAO_3D,
  RAMPA_GALPAO,
  calcularAlturaTotalPrateleiraM,
  calcularCotasLongarinasZ,
  calcularFitGalpao3d,
  calcularLayoutPrateleira3d,
  corOcupacaoHsl,
  facesVisiveisPorCamera,
  ordenarBlocosCamera,
  projetarCamera3d,
  resolverEstruturaParaSpec,
  segmentosPrateleira3d,
  verificarSemSobreposicaoXY,
} from '../../src/modules/expedicao/alocacao/galpao3dLayout';
import type { Estrutura, PosicaoComItens } from '../../src/modules/expedicao/alocacao/types';

function makeEstrutura(overrides: Partial<Estrutura>): Estrutura {
  return {
    id: 'estante_principal',
    nome: 'Prateleira 1 — Esq.',
    descricao: null,
    galpao: 'Galpão 1',
    zona: 'nobre',
    linhasPermitidas: [],
    estradoLarguraCm: 100,
    estradoComprimentoCm: 120,
    ordem: 1,
    ativo: true,
    totalPosicoes: 60,
    posicoesOcupadas: 30,
    ocupacaoMediaPct: 50,
    ...overrides,
  };
}

test('ausência de Caixas Vazias e zero sobreposição XY entre P1–P8 e Rampa', () => {
  assert.equal('AREA_CAIXAS_VAZIAS' in galpao3d, false);
  assert.equal(PRATELEIRAS_GALPAO_3D.length, 8);

  const blocos = [
    ...PRATELEIRAS_GALPAO_3D.map((p) => ({ id: p.id, bounds: p.bounds })),
    { id: RAMPA_GALPAO.id, bounds: RAMPA_GALPAO.bounds },
  ];
  const conflitos = verificarSemSobreposicaoXY(blocos);
  assert.deepEqual(conflitos, []);
});

test('P3 alinhada com P1/P2 no fundo (lado da rampa, y1 === 18.1) e estendida para a frente (P3.y0 < P1.y0)', () => {
  const p1 = PRATELEIRAS_GALPAO_3D.find((p) => p.id === 'P1')!;
  const p2 = PRATELEIRAS_GALPAO_3D.find((p) => p.id === 'P2')!;
  const p3 = PRATELEIRAS_GALPAO_3D.find((p) => p.id === 'P3')!;

  assert.equal(p1.bounds.y1, 18.1);
  assert.equal(p2.bounds.y1, 18.1);
  assert.equal(p3.bounds.y1, 18.1);
  assert.equal(RAMPA_GALPAO.bounds.y0, 18.1);
  assert.ok(p3.bounds.y0 < p1.bounds.y0);
  assert.ok(p3.bounds.y0 < p2.bounds.y0);
  assert.equal(p3.bounds.y0, 2.0);
  assert.equal(p1.bounds.y0, 4.3);
  assert.equal(p2.bounds.y0, 4.3);
});

test('projeção contínua sem NaN em 8 ângulos (0°–315°) e facesVisiveisPorCamera retorna 1 face X e 1 face Y', () => {
  const yaws = [0, 45, 90, 135, 180, 225, 270, 315];

  for (const yawDeg of yaws) {
    const cam = { yawDeg, pitchDeg: 36, zoom: 1 };
    const fit = calcularFitGalpao3d(cam, 780, 490);
    assert.ok(Number.isFinite(fit.scale) && fit.scale > 0);
    assert.ok(Number.isFinite(fit.offsetX));
    assert.ok(Number.isFinite(fit.offsetY));

    const faces = facesVisiveisPorCamera(cam);
    assert.ok(faces.xFace === 'x0' || faces.xFace === 'x1');
    assert.ok(faces.yFace === 'y0' || faces.yFace === 'y1');
    assert.equal(faces.zFace, 'z1');

    for (const p of PRATELEIRAS_GALPAO_3D) {
      const raw = projetarCamera3d({ x: p.bounds.x0, y: p.bounds.y0, z: p.bounds.z1 }, cam);
      assert.ok(Number.isFinite(raw.x) && Number.isFinite(raw.y));

      const tela = projetarCamera3d({ x: p.bounds.x1, y: p.bounds.y1, z: p.bounds.z1 }, cam, fit);
      assert.ok(Number.isFinite(tela.x) && Number.isFinite(tela.y));
      assert.ok(tela.x >= 0 && tela.x <= fit.vw);
      assert.ok(tela.y >= 0 && tela.y <= fit.vh);
    }
  }
});

test('ordenarBlocosCamera mantém lajes sempre atrás dos blocos acima delas em qualquer ângulo', () => {
  const itens = [
    ...GALPAO_LAJES.map((l) => ({ id: l.id, bounds: l.bounds })),
    { id: RAMPA_GALPAO.id, bounds: RAMPA_GALPAO.bounds },
    ...PRATELEIRAS_GALPAO_3D.map((p) => ({ id: p.id, bounds: p.bounds })),
  ];

  const cameras = [
    CAMERA_ENTRADA,
    CAMERA_FUNDOS,
    { yawDeg: 0, pitchDeg: 36, zoom: 1 },
    { yawDeg: 90, pitchDeg: 36, zoom: 1 },
    { yawDeg: 135, pitchDeg: 45, zoom: 1 },
    { yawDeg: 270, pitchDeg: 36, zoom: 1 },
  ];

  for (const cam of cameras) {
    const ordenados = ordenarBlocosCamera(itens, cam).map((i) => i.id);
    assert.equal(ordenados.length, itens.length);

    for (const idG1 of ['P1', 'P2', 'P3', RAMPA_GALPAO.id]) {
      assert.ok(ordenados.indexOf('g1') < ordenados.indexOf(idG1));
    }
    for (const idG2 of ['P4', 'P5', 'P6', 'P7', 'P8']) {
      assert.ok(ordenados.indexOf('g2') < ordenados.indexOf(idG2));
    }
  }

  const entrada = ordenarBlocosCamera(itens, CAMERA_ENTRADA).map((i) => i.id);
  assert.ok(entrada.indexOf('g2') < entrada.indexOf('P3'));
  assert.ok(entrada.indexOf('P6') < entrada.indexOf('P7'));

  const fundos = ordenarBlocosCamera(itens, CAMERA_FUNDOS).map((i) => i.id);
  assert.ok(fundos.indexOf('P7') < fundos.indexOf('P6'));
  assert.ok(fundos.indexOf('P3') < fundos.indexOf('g2'));
});

test('corOcupacaoHsl retorna exclusivamente cores HSL para todos os estados', () => {
  const hexRegex = /#[0-9a-fA-F]{3,8}/;
  const casos = [
    corOcupacaoHsl(0, 0, false),
    corOcupacaoHsl(0, 0, true),
    corOcupacaoHsl(45, 12, true),
    corOcupacaoHsl(90, 54, true),
    corOcupacaoHsl(98, 59, true),
  ];

  assert.equal(casos[0].status, 'nao_cadastrada');
  assert.equal(casos[1].status, 'vazia');
  assert.equal(casos[2].status, 'em_uso');
  assert.equal(casos[3].status, 'critica');
  assert.equal(casos[4].status, 'critica');

  for (const paleta of casos) {
    for (const valor of Object.values(paleta)) {
      if (typeof valor === 'string' && valor !== paleta.status) {
        assert.match(valor, /^hsl\(/);
        assert.equal(hexRegex.test(valor), false);
      }
    }
  }
});

test('resolverEstruturaParaSpec encontra estruturas por ID/nome e retorna null quando ausente sem quebrar', () => {
  const parciais: Estrutura[] = [
    makeEstrutura({ id: 'estante_principal', nome: 'Prateleira 1 — Esq.', ocupacaoMediaPct: 62 }),
    makeEstrutura({ id: 'g1_prateleira_3', nome: 'Prateleira 3 — Dir.', ocupacaoMediaPct: 91 }),
    makeEstrutura({ id: 'custom_p5', nome: 'Prateleira 5 — Em L após P4', ocupacaoMediaPct: 18 }),
    makeEstrutura({ id: 'g2_prateleira_6', nome: 'Prateleira 6 — F→D (lado de P7)', ocupacaoMediaPct: 40 }),
  ];

  const p1 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[0], parciais);
  const p2 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[1], parciais);
  const p3 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[2], parciais);
  const p4 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[3], parciais);
  const p5 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[4], parciais);
  const p6 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[5], parciais);
  const p7 = resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[6], parciais);

  assert.equal(p1?.id, 'estante_principal');
  assert.equal(p2, null);
  assert.equal(p3?.id, 'g1_prateleira_3');
  assert.equal(p4, null);
  assert.equal(p5?.id, 'custom_p5');
  assert.equal(p6?.id, 'g2_prateleira_6');
  assert.equal(p7, null);
});

test('galpao3dLayout protege funções contra NaN, Infinity, vw <= 0 e entradas inválidas sem propagar NaN', () => {
  const camInvalida = {
    yawDeg: Number.NaN,
    pitchDeg: Number.POSITIVE_INFINITY,
    zoom: Number.NEGATIVE_INFINITY,
  };

  for (const [vw, vh] of [
    [0, 0],
    [-120, -50],
    [Number.NaN, Number.POSITIVE_INFINITY],
    [40, 40],
  ] as const) {
    const fit = calcularFitGalpao3d(camInvalida, vw, vh);
    assert.ok(Number.isFinite(fit.scale) && fit.scale > 0);
    assert.ok(Number.isFinite(fit.offsetX));
    assert.ok(Number.isFinite(fit.offsetY));
    assert.ok(Number.isFinite(fit.vw) && fit.vw > 0);
    assert.ok(Number.isFinite(fit.vh) && fit.vh > 0);
  }

  const pInvalido = projetarCamera3d(
    { x: Number.NaN, y: Number.POSITIVE_INFINITY, z: Number.NEGATIVE_INFINITY },
    camInvalida,
    { scale: Number.NaN, offsetX: Number.POSITIVE_INFINITY, offsetY: Number.NaN, vw: 0, vh: 0 },
  );
  assert.ok(Number.isFinite(pInvalido.x));
  assert.ok(Number.isFinite(pInvalido.y));

  const blocosInvalidos = [
    {
      id: 'a',
      bounds: {
        x0: Number.NaN,
        x1: Number.POSITIVE_INFINITY,
        y0: 0,
        y1: 2,
        z0: Number.NEGATIVE_INFINITY,
        z1: 1,
      },
    },
    { id: 'b', bounds: { x0: 1, x1: 3, y0: 1, y1: 4, z0: 0, z1: 2 } },
  ];
  const ordenados = ordenarBlocosCamera(blocosInvalidos, camInvalida);
  assert.equal(ordenados.length, 2);

  assert.equal(corOcupacaoHsl(50, Number.NaN, true).status, 'vazia');
  assert.equal(corOcupacaoHsl(Number.NaN, 10, true).status, 'vazia');
  assert.equal(corOcupacaoHsl(Number.POSITIVE_INFINITY, 10, true).status, 'vazia');
  assert.equal(corOcupacaoHsl(null, 10, true).status, 'vazia');

  assert.equal(resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[0], []), null);
  const comCamposNulos = [
    { ...makeEstrutura({}), id: undefined as unknown as string, nome: null as unknown as string },
  ];
  assert.equal(resolverEstruturaParaSpec(PRATELEIRAS_GALPAO_3D[0], comCamposNulos), null);
});

test('Loop 29: P1–P8 têm modulos (6,6,7,4,5,3,3,5 × 2,30m), alturasAndaresCm reais e z1 proporcional', () => {
  const esperado: Record<
    string,
    { modulos: number; alturas: number[]; orientacao: 'vertical' | 'horizontal' }
  > = {
    P1: { modulos: 6, alturas: [80, 80, 80, 80, 80], orientacao: 'vertical' },
    P2: { modulos: 6, alturas: [80, 80, 80, 80, 80], orientacao: 'vertical' },
    P3: { modulos: 7, alturas: [82, 82, 82, 82, 82], orientacao: 'vertical' },
    P4: { modulos: 4, alturas: [120, 120, 100], orientacao: 'vertical' },
    P5: { modulos: 5, alturas: [98, 87, 100], orientacao: 'horizontal' },
    P6: { modulos: 3, alturas: [124, 124, 100], orientacao: 'horizontal' },
    P7: { modulos: 3, alturas: [122, 122, 100], orientacao: 'horizontal' },
    P8: { modulos: 5, alturas: [120, 78, 100], orientacao: 'horizontal' },
  };

  for (const spec of PRATELEIRAS_GALPAO_3D) {
    const exp = esperado[spec.id];
    assert.ok(exp, `Spec inesperada: ${spec.id}`);
    assert.equal(spec.modulos, exp.modulos);
    assert.equal(spec.orientacao, exp.orientacao);
    assert.deepEqual([...spec.alturasAndaresCm], exp.alturas);
    assert.equal(spec.alturasAndaresCm.length, spec.andares);

    const comp =
      spec.orientacao === 'vertical'
        ? spec.bounds.y1 - spec.bounds.y0
        : spec.bounds.x1 - spec.bounds.x0;
    assert.ok(
      Math.abs(comp - spec.modulos * MODULO_COMPRIMENTO_M) < 1e-6,
      `${spec.id} comprimento ${comp} != ${spec.modulos * MODULO_COMPRIMENTO_M}`,
    );

    const trechos = segmentosPrateleira3d(spec);
    const maxZEsperado = Math.max(
      ...trechos.map(
        (t) => spec.bounds.z0 + calcularAlturaTotalPrateleiraM(t.alturasAndaresCm),
      ),
    );
    assert.ok(
      Math.abs(spec.bounds.z1 - maxZEsperado) < 1e-6,
      `${spec.id} z1 ${spec.bounds.z1} != ${maxZEsperado}`,
    );

    // Longarinas acumuladas sempre crescentes e dentro de (z0, z1)
    for (const seg of trechos) {
      const cotas = calcularCotasLongarinasZ(seg.bounds.z0, seg.alturasAndaresCm, ESPESSURA_LONGARINA_M);
      assert.equal(cotas.length, spec.andares - 1);
      for (let i = 0; i < cotas.length; i += 1) {
        assert.ok(cotas[i] > seg.bounds.z0 && cotas[i] < seg.bounds.z1);
        if (i > 0) assert.ok(cotas[i] > cotas[i - 1]);
      }
    }
  }

  // P5 tem 2 segmentos sem sobreposição XY (E–G 87 cm vs H–I 124 cm)
  const p5 = PRATELEIRAS_GALPAO_3D.find((p) => p.id === 'P5')!;
  const segsP5 = segmentosPrateleira3d(p5);
  assert.equal(segsP5.length, 2);
  assert.equal(segsP5[0].modulos, 3);
  assert.equal(segsP5[1].modulos, 2);
  assert.deepEqual([...segsP5[0].alturasAndaresCm], [98, 87, 100]);
  assert.deepEqual([...segsP5[1].alturasAndaresCm], [98, 124, 100]);
  assert.equal(segsP5[0].bounds.z1, 3.6);
  assert.equal(segsP5[1].bounds.z1, 3.97);
  assert.deepEqual(verificarSemSobreposicaoXY(segsP5), []);
});

function makePosicaoMock(
  coluna: string,
  colunaOrdem: number,
  andar: number,
  alturaCm: number,
): PosicaoComItens {
  return {
    id: `mock:${coluna}:${andar}`,
    estruturaId: 'mock',
    codigo: `${coluna}${andar}`,
    coluna,
    colunaOrdem,
    nivel: andar * 2 - 1,
    andar,
    lado: 1,
    papel: andar <= 2 ? 'picking' : 'pulmao',
    larguraCm: 100,
    comprimentoCm: 120,
    alturaCm,
    alturaMedida: true,
    cotaBaseCm: 0,
    acessoEquipamento: 'manual',
    ativo: true,
    observacoes: null,
    tipoOcupacao: 'padrao',
    ocupacaoManualPct: null,
    etiquetaLivre: null,
    reservaMotivo: null,
    reservaAte: null,
    compartilhadoFracionado: false,
    linhasPermitidas: [],
    itens: [],
    lotes: [],
    larguraOcupadaCm: 0,
    larguraLivreCm: 100,
    volumeVaoM3: 0,
    volumeOcupadoM3: 0,
    cubagemPct: 0,
    ocupacaoPct: 0,
    totalCaixas: 0,
    totalUnidades: 0,
    pesoCargaKg: 0,
    pesoTotalComPaleteKg: 25,
    estabilidadeStatus: 'vazio',
    estabilidadeResumo: '',
    temEstouro: false,
  };
}

test('Loop 29: calcularLayoutPrateleira3d reflete desnível real de P5 (87 vs 124 cm) e ordem de P8/P3/P6', () => {
  const posP5: PosicaoComItens[] = [];
  ['E', 'F', 'G', 'H', 'I'].forEach((col, idx) => {
    posP5.push(makePosicaoMock(col, idx + 1, 1, 98));
    posP5.push(makePosicaoMock(col, idx + 1, 2, col === 'H' || col === 'I' ? 124 : 87));
    posP5.push(makePosicaoMock(col, idx + 1, 3, 100));
  });

  const geoP5 = calcularLayoutPrateleira3d(['E', 'F', 'G', 'H', 'I'], [3, 2, 1], posP5, 120, 8);
  assert.equal(geoP5.slotGeoPorColAndar.get('E:2')?.altCm, 87);
  assert.equal(geoP5.slotGeoPorColAndar.get('G:2')?.altCm, 87);
  assert.equal(geoP5.slotGeoPorColAndar.get('H:2')?.altCm, 124);
  assert.equal(geoP5.slotGeoPorColAndar.get('I:2')?.altCm, 124);
  assert.equal(geoP5.slotGeoPorColAndar.get('E:3')?.zBase, 98 + 8 + 87);
  assert.equal(geoP5.slotGeoPorColAndar.get('H:3')?.zBase, 98 + 8 + 124);
  assert.equal(geoP5.xCols.find((c) => c.col === 'E')?.maxZ, 301);
  assert.equal(geoP5.xCols.find((c) => c.col === 'H')?.maxZ, 338);
  assert.equal(geoP5.totalZ, 338);

  const posP8: PosicaoComItens[] = [];
  ['M', 'L', 'J', 'I', 'H'].forEach((col, idx) => {
    posP8.push(makePosicaoMock(col, idx + 1, 1, 120));
    posP8.push(makePosicaoMock(col, idx + 1, 2, 78));
    posP8.push(makePosicaoMock(col, idx + 1, 3, 100));
  });
  const geoP8 = calcularLayoutPrateleira3d(['M', 'L', 'J', 'I', 'H'], [1, 2, 3], posP8, 120, 8);
  assert.deepEqual(
    geoP8.xCols.map((c) => c.col),
    ['M', 'L', 'J', 'I', 'H'],
  );
  assert.equal(geoP8.slotGeoPorColAndar.get('M:1')?.altCm, 120);
  assert.equal(geoP8.slotGeoPorColAndar.get('M:2')?.altCm, 78);
  assert.equal(geoP8.slotGeoPorColAndar.get('M:3')?.altCm, 100);
});
