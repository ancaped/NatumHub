import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProductUnitWeightKg, unidadesParaKg, unidadesDeKg, formatUnitsToKg, ehBaseProduto } from '../../src/modules/producao/lib/unitConversion';

test('parseProductUnitWeightKg: ml, kg, g e l a partir de conteudo_valor/conteudo_unidade', () => {
  assert.equal(parseProductUnitWeightKg({ conteudo_valor: 500, conteudo_unidade: 'ml' }), 0.5);
  assert.equal(parseProductUnitWeightKg({ conteudo_valor: 1.5, conteudo_unidade: 'kg' }), 1.5);
  assert.equal(parseProductUnitWeightKg({ conteudo_valor: 250, conteudo_unidade: 'g' }), 0.25);
  assert.equal(parseProductUnitWeightKg({ conteudo_valor: 1, conteudo_unidade: 'l' }), 1);
  assert.equal(parseProductUnitWeightKg({ conteudo_valor: 905, conteudo_unidade: 'g' }), 0.905);
});

test('parseProductUnitWeightKg: sem conteúdo, nulo ou zero é desconhecido (null), nunca 1', () => {
  assert.equal(parseProductUnitWeightKg({}), null);
  assert.equal(parseProductUnitWeightKg(undefined), null);
  assert.equal(parseProductUnitWeightKg({ conteudo_valor: 0, conteudo_unidade: 'ml' }), null);
});

test('conversões com peso desconhecido não calculam', () => {
  const sh = { conteudo_valor: 500, conteudo_unidade: 'ml' };
  const sem = {};
  assert.equal(unidadesParaKg(10, sh), 5);
  assert.equal(unidadesDeKg(5, sh), 10);
  assert.equal(unidadesParaKg(10, sem), null);
  assert.equal(unidadesDeKg(5, sem), null);
  assert.equal(formatUnitsToKg(10, sem), '— kg');
});

test('base vale 1 kg por unidade, mesmo sem conteúdo cadastrado', () => {
  const base = { tipo: 'base' };
  assert.equal(parseProductUnitWeightKg(base, true), 1);
  assert.equal(unidadesParaKg(40, base, true), 40);
  assert.equal(unidadesDeKg(40, base, true), 40);
  assert.equal(ehBaseProduto({ tipo: 'base' }), true);
  assert.equal(ehBaseProduto({ categoria_produto: 'cat_base' }), true);
  assert.equal(ehBaseProduto({ status_produto: 'bases' }), true);
  assert.equal(ehBaseProduto({ tipo: 'acabado' }), false);
});
