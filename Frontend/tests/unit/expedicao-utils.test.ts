import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classificarStatusValidade,
  ehLoteErpReal,
  parseIntSafe,
} from '../../src/modules/expedicao/alocacao/utils';

test('parseIntSafe trata entradas inválidas, limites min/max e números finitos', () => {
  assert.equal(parseIntSafe('42', 1), 42);
  assert.equal(parseIntSafe('  15 ', 1), 15);
  assert.equal(parseIntSafe('', 7), 7);
  assert.equal(parseIntSafe('abc', 3), 3);
  assert.equal(parseIntSafe(null, 5), 5);
  assert.equal(parseIntSafe(undefined, 9), 9);
  assert.equal(parseIntSafe(Number.NaN, 4), 4);
  assert.equal(parseIntSafe(Number.POSITIVE_INFINITY, 4), 4);
  assert.equal(parseIntSafe(Number.NEGATIVE_INFINITY, 4), 4);
  assert.equal(parseIntSafe(12.9, 1), 12);
  assert.equal(parseIntSafe('0', 5, 1, 10), 1);
  assert.equal(parseIntSafe('-8', 5, 0, 50), 0);
  assert.equal(parseIntSafe('999', 5, 1, 50), 50);
  assert.equal(parseIntSafe('', 0, 1, 50), 1);
});

test('ehLoteErpReal diferencia lotes reais do ERP de códigos PLAN- e KIT-', () => {
  assert.equal(ehLoteErpReal('15885'), true);
  assert.equal(ehLoteErpReal(' 16002 '), true);
  assert.equal(ehLoteErpReal(''), false);
  assert.equal(ehLoteErpReal('   '), false);
  assert.equal(ehLoteErpReal(null), false);
  assert.equal(ehLoteErpReal(undefined), false);
  assert.equal(ehLoteErpReal('PLAN-123'), false);
  assert.equal(ehLoteErpReal('plan-999'), false);
  assert.equal(ehLoteErpReal('KIT-45'), false);
  assert.equal(ehLoteErpReal('kit-45'), false);
});

test('classificarStatusValidade retorna label, variante e className consistentes', () => {
  assert.deepEqual(classificarStatusValidade('vencido'), {
    label: 'Vencido',
    variante: 'critico',
    className: 'status-badge critico',
  });
  assert.deepEqual(classificarStatusValidade('critico_90d', 45), {
    label: '45d',
    variante: 'critico',
    className: 'status-badge critico',
  });
  assert.deepEqual(classificarStatusValidade('critico_90d'), {
    label: '≤ 90d',
    variante: 'critico',
    className: 'status-badge critico',
  });
  assert.deepEqual(classificarStatusValidade('atencao_180d', 120), {
    label: '120d',
    variante: 'aguardando',
    className: 'status-badge aguardando',
  });
  assert.deepEqual(classificarStatusValidade('ok', 250, '2027-08-01'), {
    label: 'OK',
    variante: 'saudavel',
    className: 'status-badge saudavel',
  });
  assert.deepEqual(classificarStatusValidade('sem_data', null, null), {
    label: 'Sem validade',
    variante: 'descontinuado',
    className: 'status-badge descontinuado',
  });
  assert.deepEqual(classificarStatusValidade(null), {
    label: 'Sem validade',
    variante: 'descontinuado',
    className: 'status-badge descontinuado',
  });
});
