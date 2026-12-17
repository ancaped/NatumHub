import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extrairMensagemCorpoApi,
  mensagemErroApi,
  mensagemPorStatusHttp,
} from '../../src/modules/geral/lib/apiError';

test('extrairMensagemCorpoApi prioriza erro.mensagem, error e message', () => {
  assert.equal(
    extrairMensagemCorpoApi({ erro: { mensagem: 'Regra violada no PCP.' } }),
    'Regra violada no PCP.',
  );
  assert.equal(extrairMensagemCorpoApi({ error: 'Token inválido' }), 'Token inválido');
  assert.equal(extrairMensagemCorpoApi({ message: 'Falha externa' }), 'Falha externa');
  assert.equal(extrairMensagemCorpoApi(null), null);
});

test('mensagemErroApi transforma erro de rede, 500 e JSON cru em texto amigável', () => {
  assert.match(
    mensagemErroApi(new Error('Failed to fetch')),
    /Sem comunicação com o servidor/,
  );
  assert.match(
    mensagemErroApi({ status: 503 }),
    /ERP demorou para responder/,
  );
  assert.equal(
    mensagemErroApi('{ "raw": 123 }', 'Fallback limpo'),
    'Fallback limpo',
  );
  assert.equal(
    mensagemPorStatusHttp(403),
    'Você não tem permissão para executar esta ação.',
  );
});
