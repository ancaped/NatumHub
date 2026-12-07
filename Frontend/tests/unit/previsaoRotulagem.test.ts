import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filtrarPrevisaoRotulagem,
  linhasExportacaoRotulagem,
  montarHtmlImpressaoRotulagem,
  ordenarPrevisaoRotulagem,
  type ItemPrevisaoRotulagem,
} from '../../src/modules/producao/gerenciamento/components/lib/previsaoRotulagem';

function itemBase(parcial: Partial<ItemPrevisaoRotulagem>): ItemPrevisaoRotulagem {
  return {
    codigo: '1.01.001',
    descricao: 'SHAMPOO TESTE 300ML',
    linhaPrefix: '1',
    nomeLinha: 'Natum',
    base: 'BASE SHAMPOO',
    familiaProduto: null,
    estoque: 50,
    emProducao: 0,
    pedidosAberto: 10,
    estoqueFuturo: 40,
    mediaVendas: 120,
    duracaoDias: 10,
    producaoRecomendada: 200,
    estoqueObjetivoUn: 240,
    quantidadePrevistaUn: 200,
    precisaNoPeriodo: true,
    regime: 'normal',
    origem: 'cobertura_periodo',
    status: 'critico',
    statusLabel: 'Crítico',
    naFila: false,
    planejadoSemana: false,
    hasFormulation: true,
    missingIngredients: [],
    dataPrevista: '2026-12-17',
    rotulagemManual: null,
    rotulagemStatus: 'a_definir',
    conteudoValor: 300,
    conteudoUnidade: 'ml',
    ...parcial,
  };
}

test('filtrarPrevisaoRotulagem filtra por segmento, sublinha, alerta, base, agendados e busca', () => {
  const configs = [
    { linha_prefix: '1', nome_linha: 'Natum', linha_principal: null },
    { linha_prefix: '1A', nome_linha: 'Natum Extra', linha_principal: '1' },
    { linha_prefix: '2', nome_linha: 'Hair Extrattus', linha_principal: null },
  ];

  const itens = [
    itemBase({
      codigo: '1.01.001',
      descricao: 'SHAMPOO NATUM',
      linhaPrefix: '1',
      regime: 'normal',
      precisaNoPeriodo: true,
      rotulagemStatus: 'a_definir',
    }),
    itemBase({
      codigo: '1A.01.001',
      descricao: 'CONDICIONADOR NATUM EXTRA',
      linhaPrefix: '1A',
      nomeLinha: 'Natum Extra',
      regime: 'kit_mixed',
      precisaNoPeriodo: true,
      naFila: true,
      status: 'ordem',
      base: null,
      rotulagemStatus: 'manual',
      rotulagemManual: true,
    }),
    itemBase({
      codigo: '2.01.002',
      descricao: 'MASCARA HAIR',
      linhaPrefix: '2',
      nomeLinha: 'Hair Extrattus',
      regime: 'normal',
      precisaNoPeriodo: false,
      quantidadePrevistaUn: 0,
      status: 'saudavel',
      hasFormulation: false,
      rotulagemStatus: 'automatica',
      rotulagemManual: false,
    }),
  ];

  assert.equal(filtrarPrevisaoRotulagem(itens, { segmento: 'needed' }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { segmento: 'normal' }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { segmento: 'kit_mixed' }).length, 1);

  // Linha principal '1' inclui sublinha '1A'
  assert.equal(filtrarPrevisaoRotulagem(itens, { linha: '1', configs }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { linha: '1A', configs }).length, 1);

  assert.equal(filtrarPrevisaoRotulagem(itens, { status: 'manual' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { statusAlerta: 'ERR_NO_FORMULA' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { base: 'NO_BASE' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { base: 'HAS_BASE' }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { ocultarAgendados: true }).length, 2);

  const busca = filtrarPrevisaoRotulagem(itens, { busca: 'mascara' });
  assert.equal(busca.length, 1);
  assert.equal(busca[0].codigo, '2.01.002');
});

test('ordenarPrevisaoRotulagem ordena do maior para o menor e do menor para o maior mantendo nulos por último', () => {
  const itens = [
    itemBase({ codigo: '1.01.001', descricao: 'B', quantidadePrevistaUn: 100, duracaoDias: null }),
    itemBase({ codigo: '1.01.002', descricao: 'A', quantidadePrevistaUn: 500, duracaoDias: 15 }),
    itemBase({ codigo: '1.01.003', descricao: 'C', quantidadePrevistaUn: 250, duracaoDias: 5 }),
  ];

  const desc = ordenarPrevisaoRotulagem(itens, 'quantidadePrevistaUn', 'desc');
  assert.deepEqual(desc.map((i) => i.codigo), ['1.01.002', '1.01.003', '1.01.001']);

  const asc = ordenarPrevisaoRotulagem(itens, 'quantidadePrevistaUn', 'asc');
  assert.deepEqual(asc.map((i) => i.codigo), ['1.01.001', '1.01.003', '1.01.002']);

  const cobAsc = ordenarPrevisaoRotulagem(itens, 'duracaoDias', 'asc');
  assert.deepEqual(cobAsc.map((i) => i.codigo), ['1.01.003', '1.01.002', '1.01.001']);
});

test('linhasExportacaoRotulagem e montarHtmlImpressaoRotulagem trazem objetivo, previsão e marcação', () => {
  const itens = [
    itemBase({
      codigo: '1.01.001',
      descricao: 'SHAMPOO <A&B>',
      estoqueObjetivoUn: 400,
      quantidadePrevistaUn: 350,
      rotulagemStatus: 'a_definir',
    }),
    itemBase({
      codigo: '2.01.002',
      descricao: 'MASCARA 500G',
      estoqueObjetivoUn: 200,
      quantidadePrevistaUn: 120,
      rotulagemStatus: 'manual',
      rotulagemManual: true,
    }),
  ];

  const linhas = linhasExportacaoRotulagem(itens, 60);
  assert.equal(linhas[0]['Código'], '1.01.001');
  assert.equal(linhas[0]['Objetivo (60d)'], 400);
  assert.equal(linhas[0]['Qtd. Prevista (un)'], 350);
  assert.equal(linhas[0]['Rotulagem'], 'A definir');
  assert.equal(linhas[1]['Rotulagem'], 'Manual');

  const html = montarHtmlImpressaoRotulagem(itens, {
    dias: 60,
    de: '2026-12-07',
    ate: '2027-02-05',
  });
  assert.match(html, /Objetivo 60 dias/);
  assert.match(html, /Obj\. \(60d\)/);
  assert.match(html, /SHAMPOO &lt;A&amp;B&gt;/);
  assert.match(html, /\[ \] Manual/);
  assert.match(html, /<strong>Manual<\/strong>/);
});
