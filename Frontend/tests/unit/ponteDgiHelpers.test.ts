import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classificarStatusOutbox,
  contarPorDependenciaFluxos,
  contarPorStatusOutbox,
  filtrarFluxosImportacao,
  filtrarItensOutbox,
  formatarDataHoraCurta,
  rotuloAlvoOutbox,
  type FluxoImportacaoItem,
  type OutboxItem,
} from '../../src/modules/geral/configuracoes/ponteDgiHelpers.ts';

function itemBase(over: Partial<OutboxItem>): OutboxItem {
  return {
    id: 1,
    chaveIdempotencia: 'mov:kits:10:montagem',
    modulo: 'producao',
    alvo: 'kits',
    status: 'pendente',
    tentativas: 0,
    maxTentativas: 8,
    ultimoErro: null,
    historicoErros: [],
    proximaTentativaEm: '2026-12-17 18:00:00',
    criadoEm: '2026-12-17 17:55:00',
    processadoEm: null,
    ...over,
  };
}

test('contarPorStatusOutbox agrupa pendente e falha_temporaria no filtro pendente', () => {
  const itens = [
    itemBase({ id: 1, status: 'pendente' }),
    itemBase({ id: 2, status: 'falha_temporaria', ultimoErro: 'timeout' }),
    itemBase({ id: 3, status: 'concluido' }),
    itemBase({ id: 4, status: 'erro', alvo: 'fisco', ultimoErro: 'esgotado' }),
  ];
  assert.deepEqual(contarPorStatusOutbox(itens), {
    todos: 4,
    pendente: 2,
    enviado: 1,
    erro: 1,
  });
  assert.equal(classificarStatusOutbox('falha_temporaria'), 'pendente');
  assert.equal(classificarStatusOutbox('concluido'), 'enviado');
});

test('filtrarItensOutbox filtra por status e texto amigavel', () => {
  const itens = [
    itemBase({ id: 10, alvo: 'kits', status: 'concluido' }),
    itemBase({ id: 11, alvo: 'fisco', status: 'erro', chaveIdempotencia: 'fisco_laudo:ana-1' }),
  ];
  assert.equal(filtrarItensOutbox(itens, 'erro', '').length, 1);
  assert.equal(filtrarItensOutbox(itens, 'todos', 'ana-1')[0]?.id, 11);
  assert.equal(rotuloAlvoOutbox('conversao'), 'Produção · Conversão');
  assert.equal(formatarDataHoraCurta('2026-12-17 20:15:33.123+00'), '17/12/2026 20:15');
});

test('contarPorDependenciaFluxos e filtrarFluxosImportacao classificam fluxos reais', () => {
  const fluxos: FluxoImportacaoItem[] = [
    {
      id: 'produtos',
      passo: 'Passos A + D7',
      fluxo: 'Catálogo de Produtos',
      origemLegado: 'Produtos, VENDAS2',
      destinoNexus: 'produtos, estoque_atual',
      modulosConsumidores: 'Produção, Vendas',
      ultimaExecucao: '2026-12-17 18:30:00',
      volume: 842,
      status: 'ativo',
      dependencia: 'independente',
      observacao: 'Ok',
    },
    {
      id: 'lotes',
      passo: 'Passos H + I',
      fluxo: 'Lotes e OPs',
      origemLegado: 'Lotes, Lotes_Baixas',
      destinoNexus: 'erp_lotes_laudos',
      modulosConsumidores: 'Qualidade',
      ultimaExecucao: null,
      volume: 100,
      status: 'ativo',
      dependencia: 'hibrido',
      observacao: 'Outbox',
    },
    {
      id: 'fiscal',
      passo: 'Passos J, M, N',
      fluxo: 'Fiscal / NF-e',
      origemLegado: 'VENDAS1/2',
      destinoNexus: 'sales_orders, erp_vendas_nf',
      modulosConsumidores: 'Vendas, Tiny',
      ultimaExecucao: null,
      volume: 500,
      status: 'ativo',
      dependencia: 'dependencia_fiscal',
      observacao: 'Fiscal',
    },
  ];
  assert.deepEqual(contarPorDependenciaFluxos(fluxos), {
    todos: 3,
    independente: 1,
    hibrido: 1,
    dependencia_fiscal: 1,
  });
  assert.equal(filtrarFluxosImportacao(fluxos, 'dependencia_fiscal', '').length, 1);
  assert.equal(filtrarFluxosImportacao(fluxos, 'todos', 'VENDAS2')[0]?.id, 'produtos');
});
