import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AREA_CAIXAS_VAZIAS,
  GALPAO_LAJES,
  PRATELEIRAS_GALPAO_3D,
  RAMPA_GALPAO,
  calcularFitGalpao3d,
  corOcupacaoHsl,
  ordenarBlocosPainter,
  projetarComFit,
  projetarIsometrico,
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

test('projeção isométrica e auto-fit geram coordenadas finitas (sem NaN) em ambos os ângulos', () => {
  for (const angulo of ['entrada', 'fundos'] as const) {
    const fit = calcularFitGalpao3d(angulo, 780, 490);
    assert.ok(Number.isFinite(fit.scale) && fit.scale > 0);
    assert.ok(Number.isFinite(fit.offsetX));
    assert.ok(Number.isFinite(fit.offsetY));

    for (const p of PRATELEIRAS_GALPAO_3D) {
      const iso = projetarIsometrico({ x: p.bounds.x0, y: p.bounds.y0, z: p.bounds.z1 }, angulo);
      assert.ok(Number.isFinite(iso.x) && Number.isFinite(iso.y));

      const tela = projetarComFit({ x: p.bounds.x1, y: p.bounds.y1, z: p.bounds.z1 }, angulo, fit);
      assert.ok(Number.isFinite(tela.x) && Number.isFinite(tela.y));
      assert.ok(tela.x >= 0 && tela.x <= fit.vw);
      assert.ok(tela.y >= 0 && tela.y <= fit.vh);
    }
  }
});

test('zero sobreposição XY entre P1–P8, Rampa e Caixas Vazias', () => {
  assert.equal(PRATELEIRAS_GALPAO_3D.length, 8);
  const blocos = [
    ...PRATELEIRAS_GALPAO_3D.map((p) => ({ id: p.id, bounds: p.bounds })),
    { id: RAMPA_GALPAO.id, bounds: RAMPA_GALPAO.bounds },
    { id: AREA_CAIXAS_VAZIAS.id, bounds: AREA_CAIXAS_VAZIAS.bounds },
  ];
  const conflitos = verificarSemSobreposicaoXY(blocos);
  assert.deepEqual(conflitos, []);
});

test('ordenação painter posiciona lajes antes das prateleiras e respeita oclusão nos dois ângulos', () => {
  const itens = [
    ...GALPAO_LAJES.map((l) => ({ id: l.id, bounds: l.bounds })),
    { id: RAMPA_GALPAO.id, bounds: RAMPA_GALPAO.bounds },
    { id: AREA_CAIXAS_VAZIAS.id, bounds: AREA_CAIXAS_VAZIAS.bounds },
    ...PRATELEIRAS_GALPAO_3D.map((p) => ({ id: p.id, bounds: p.bounds })),
  ];

  // Ângulo Entrada: P3 está atrás da Rampa (x maior, y se sobrepõe); G2 atrás de P1/P2/P3
  const entrada = ordenarBlocosPainter(itens, 'entrada').map((i) => i.id);
  assert.equal(entrada.length, itens.length);
  assert.ok(entrada.indexOf('g1') < entrada.indexOf('P1'));
  assert.ok(entrada.indexOf('g2') < entrada.indexOf('P4'));
  assert.ok(entrada.indexOf('g2') < entrada.indexOf('P3'));
  assert.ok(entrada.indexOf('P3') < entrada.indexOf(RAMPA_GALPAO.id));
  assert.ok(entrada.indexOf('P6') < entrada.indexOf('P7'));

  // Ângulo Fundos (180°): P7 agora fica atrás de P6; P1/P2/P3 atrás de G2; Rampa atrás de P3
  const fundos = ordenarBlocosPainter(itens, 'fundos').map((i) => i.id);
  assert.equal(fundos.length, itens.length);
  assert.ok(fundos.indexOf('g1') < fundos.indexOf('P1'));
  assert.ok(fundos.indexOf('g2') < fundos.indexOf('P5'));
  assert.ok(fundos.indexOf('P7') < fundos.indexOf('P6'));
  assert.ok(fundos.indexOf(RAMPA_GALPAO.id) < fundos.indexOf('P3'));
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

test('lookup resiliente encontra estruturas por ID e retorna null quando ausente sem quebrar', () => {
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
