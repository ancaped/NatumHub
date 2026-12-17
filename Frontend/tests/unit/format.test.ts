import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatarDataBR,
  formatarDataHoraBR,
  formatarMoedaBR,
  formatarNumeroBR,
  formatarQuantidade,
} from '../../src/modules/geral/lib/format';

test('formatarDataBR formata data ISO pura sem recuar por fuso horário', () => {
  assert.equal(formatarDataBR('2026-12-10'), '10/12/2026');
  assert.equal(formatarDataBR('2026-12-10', true), '10/12');
  assert.equal(formatarDataBR(null), '—');
  assert.equal(formatarDataBR('invalida'), '—');
});

test('formatarDataHoraBR formata timestamp e trata inválidos com traço', () => {
  const res = formatarDataHoraBR('2026-12-10T14:35:00');
  assert.equal(res, '10/12/2026 14:35');
  assert.equal(formatarDataHoraBR(undefined), '—');
});

test('formatarNumeroBR, formatarMoedaBR e formatarQuantidade seguem padrão PT-BR', () => {
  assert.equal(formatarNumeroBR(1250), '1.250');
  assert.equal(formatarNumeroBR(12.5, 1), '12,5');
  assert.equal(formatarNumeroBR(Number.NaN), '—');

  const moeda = formatarMoedaBR(1234.56);
  assert.ok(moeda.includes('1.234,56'));
  assert.ok(moeda.includes('R$'));
  assert.equal(formatarMoedaBR(null), '—');

  assert.equal(formatarQuantidade(1000, 'kg'), '1.000 kg');
  assert.equal(formatarQuantidade(null, 'kg'), '—');
});
