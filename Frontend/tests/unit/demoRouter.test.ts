import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { demoResponse } from '../../src/modules/geral/lib/demo/router';

describe('API de exemplo', () => {
  it('responde saúde sem falar com o ERP', () => {
    const saude = demoResponse('GET', '/api/health') as { status: string; nomeServidor: string };
    assert.equal(saude.status, 'ok');
    assert.equal(saude.nomeServidor, 'DEMO');
  });

  it('entrega o registro de módulos e uma lista de produtos', () => {
    const grupos = demoResponse('GET', '/api/auth/modules/registry') as { key: string }[];
    assert.ok(grupos.some((g) => g.key === 'producao'));
    assert.ok(grupos.some((g) => g.key === 'compras'));
    const pagina = demoResponse('GET', '/api/products?segment=needed&limit=50') as { items: { codigo: string }[] };
    assert.ok(pagina.items.length > 0);
    assert.ok(pagina.items.every((p) => p.codigo.startsWith('DM-')));
  });

  it('separa pedido atrasado e não devolve dado real de cliente', () => {
    const atrasados = demoResponse('GET', '/api/compras/pedidos?status=ATRASADO') as { cNomeF: string }[];
    assert.equal(atrasados.length, 1);
    assert.match(atrasados[0].cNomeF, /Demonstração/);
    const vendas = demoResponse('GET', '/api/vendas/pedidos') as { c_nome: string }[];
    assert.ok(vendas.every((p) => String(p.c_nome).includes('Demonstração')));
  });

  it('lista desconhecida volta vazia e o sync não importa nada', () => {
    assert.deepEqual(demoResponse('GET', '/api/rota/que/nao/existe'), []);
    const sync = demoResponse('POST', '/api/import/sync') as { message: string };
    assert.match(sync.message, /não está ligado/);
  });

  it('entra sem senha de operador', () => {
    const login = demoResponse('POST', '/api/auth/login') as { token: string; user: { displayName: string } };
    assert.equal(login.token, 'demo-teste-local');
    assert.equal(login.user.displayName, 'Visitante de teste');
    const setup = demoResponse('GET', '/api/auth/setup-status') as { needsSupervisorSetup: boolean };
    assert.equal(setup.needsSupervisorSetup, false);
  });
});
