import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as galpao3d from '../../src/modules/expedicao/alocacao/galpao3dLayout';
import {
  CAMERA_ENTRADA,
  CAMERA_FUNDOS,
  GALPAO_LAJES,
  PRATELEIRAS_GALPAO_3D,
  RAMPA_GALPAO,
  calcularFitGalpao3d,
  corOcupacaoHsl,
  facesVisiveisPorCamera,
  ordenarBlocosCamera,
  projetarCamera3d,
  resolverEstruturaParaSpec,
  verificarSemSobreposicaoXY,
} from '../../src/modules/expedicao/alocacao/galpao3dLayout';
import type { Estrutura } from '../../src/modules/expedicao/alocacao/types';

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
