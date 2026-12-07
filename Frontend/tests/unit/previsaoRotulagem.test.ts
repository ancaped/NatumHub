import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filtrarPrevisaoRotulagem,
  linhasExportacaoRotulagem,
  montarHtmlImpressaoRotulagem,
  ordenarPrevisaoRotulagem,
  rotuloStatusRotulagem,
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
    estoqueFuturoProjetado: 20,
    mediaVendas: 120,
    demandaAjustada: 120,
    duracaoMesesAtual: 0.3,
    duracaoMesesProjetada: 0.2,
    duracaoDias: 5,
    estoqueIdealMeses: 6,
    estoqueIdealQtd: 720,
    producaoRecomendada: 200,
    estoqueObjetivoUn: 720,
    quantidadePrevistaUn: 700,
    precisaNoPeriodo: true,
    regime: 'normal',
    origem: 'cobertura_periodo',
    status: 'critico',
    statusLabel: 'Produzir Urgente',
    statusProjetado: 'critico',
    statusLabelProjetado: 'Produzir Urgente',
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

test('filtrarPrevisaoRotulagem filtra por segmento, sublinha, alerta projetado, base, agendados e busca', () => {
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
      statusProjetado: 'critico',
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
      statusProjetado: 'ordem',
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
      statusProjetado: 'abundante',
      hasFormulation: false,
      rotulagemStatus: 'maquina',
      rotulagemManual: false,
    }),
  ];

  assert.equal(rotuloStatusRotulagem('maquina'), 'Máquina');
  assert.equal(filtrarPrevisaoRotulagem(itens, { segmento: 'needed' }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { segmento: 'normal' }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { segmento: 'kit_mixed' }).length, 1);

  assert.equal(filtrarPrevisaoRotulagem(itens, { linha: '1', configs }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { linha: '1A', configs }).length, 1);

  assert.equal(filtrarPrevisaoRotulagem(itens, { status: 'maquina' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { statusAlerta: 'ordem' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { statusAlerta: 'ERR_NO_FORMULA' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { base: 'NO_BASE' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { base: 'HAS_BASE' }).length, 2);
  assert.equal(filtrarPrevisaoRotulagem(itens, { ocultarAgendados: true }).length, 2);

  const busca = filtrarPrevisaoRotulagem(itens, { busca: 'mascara' });
  assert.equal(busca.length, 1);
  assert.equal(busca[0].codigo, '2.01.002');
});

test('ordenarPrevisaoRotulagem ordena por duração projetada e previsão mantendo nulos por último', () => {
  const itens = [
    itemBase({ codigo: '1.01.001', descricao: 'B', duracaoMesesProjetada: 0, duracaoDias: null, quantidadePrevistaUn: 100 }),
    itemBase({ codigo: '1.01.002', descricao: 'A', duracaoMesesProjetada: 2.4, duracaoDias: 72, quantidadePrevistaUn: 500 }),
    itemBase({ codigo: '1.01.003', descricao: 'C', duracaoMesesProjetada: 0.5, duracaoDias: 15, quantidadePrevistaUn: 250 }),
  ];

  const durAsc = ordenarPrevisaoRotulagem(itens, 'duracaoMesesProjetada', 'asc');
  assert.deepEqual(durAsc.map((i) => i.codigo), ['1.01.003', '1.01.002', '1.01.001']);

  const desc = ordenarPrevisaoRotulagem(itens, 'quantidadePrevistaUn', 'desc');
  assert.deepEqual(desc.map((i) => i.codigo), ['1.01.002', '1.01.003', '1.01.001']);
});

test('linhasExportacaoRotulagem e montarHtmlImpressaoRotulagem trazem Máquina, EFP projetado e duração', () => {
  const itens = [
    itemBase({
      codigo: '1.01.001',
      descricao: 'SHAMPOO <A&B>',
      estoqueFuturoProjetado: 150,
      duracaoMesesProjetada: 2.4,
      statusLabelProjetado: 'Produzir Urgente',
      quantidadePrevistaUn: 350,
      rotulagemStatus: 'a_definir',
    }),
    itemBase({
      codigo: '2.01.002',
      descricao: 'MASCARA 500G',
      estoqueFuturoProjetado: 90,
      duracaoMesesProjetada: 1.2,
      statusLabelProjetado: 'Abrir Ordem',
      quantidadePrevistaUn: 120,
      rotulagemStatus: 'maquina',
      rotulagemManual: false,
    }),
  ];

  const linhas = linhasExportacaoRotulagem(itens, 60);
  assert.equal(linhas[0]['Código'], '1.01.001');
  assert.equal(linhas[0]['EFP (60d)'], 150);
  assert.equal(linhas[0]['Duração (60d)'], '2.4m');
  assert.equal(linhas[0]['Sug. Prod. (un)'], 350);
  assert.equal(linhas[0]['Rotulagem'], 'A definir');
  assert.equal(linhas[1]['Rotulagem'], 'Máquina');

  const html = montarHtmlImpressaoRotulagem(itens, {
    dias: 60,
    de: '2026-12-07',
    ate: '2027-02-05',
  });
  assert.match(html, /60 dias/);
  assert.match(html, /SHAMPOO &lt;A&amp;B&gt;/);
  assert.match(html, /\[ \] Manual/);
  assert.match(html, /\[ \] Máquina/);
  assert.match(html, />Máquina</);
});
