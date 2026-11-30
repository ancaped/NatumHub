import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarGuardaBuscaLote } from '../../src/modules/producao/lib/loteLookup';

test('criarGuardaBuscaLote descarta resposta atrasada de prefixo (ex.: 1593 vs 15938)', () => {
  const guarda = criarGuardaBuscaLote();

  const token1593 = guarda.iniciar('1593');
  assert.equal(guarda.aindaValida(token1593, '1593'), true);

  const token15938 = guarda.iniciar('15938');
  assert.equal(guarda.aindaValida(token1593, '15938'), false);
  assert.equal(guarda.aindaValida(token15938, '15938'), true);

  // Mesmo se 15938 já retornou antes de 1593, a resposta antiga de 1593 segue inválida.
  assert.equal(guarda.aindaValida(token1593), false);

  // Se o operador alterar o campo enquanto 15938 está em voo, token15938 também caduca.
  guarda.definirLote('15939');
  assert.equal(guarda.aindaValida(token15938, '15939'), false);
});
