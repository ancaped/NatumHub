import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filtrarPrevisaoRotulagem,
  linhasExportacaoRotulagem,
  montarHtmlImpressaoRotulagem,
  type ItemPrevisaoRotulagem,
} from '../../src/modules/producao/gerenciamento/components/lib/previsaoRotulagem';

function itemBase(parcial: Partial<ItemPrevisaoRotulagem>): ItemPrevisaoRotulagem {
  return {
    codigo: '1.01.001',
    descricao: 'SHAMPOO TESTE 300ML',
    linhaPrefix: '1',
    nomeLinha: 'Natum',
    estoque: 50,
    emProducao: 0,
    pedidosAberto: 10,
    estoqueFuturo: 40,
    mediaVendas: 120,
    duracaoDias: 10,
    producaoRecomendada: 200,
    quantidadePrevistaUn: 200,
    origem: 'demanda_atual',
    dataPrevista: '2026-12-17',
    rotulagemManual: null,
    rotulagemStatus: 'a_definir',
    conteudoValor: 300,
    conteudoUnidade: 'ml',
    ...parcial,
  };
}

test('filtrarPrevisaoRotulagem filtra por status, linha e busca', () => {
  const itens = [
    itemBase({ codigo: '1.01.001', descricao: 'SHAMPOO NATUM', rotulagemStatus: 'a_definir', rotulagemManual: null }),
    itemBase({
      codigo: '2.01.002',
      descricao: 'MASCARA HAIR',
      linhaPrefix: '2',
      nomeLinha: 'Hair Extrattus',
      rotulagemStatus: 'manual',
      rotulagemManual: true,
    }),
    itemBase({
      codigo: '1.01.003',
      descricao: 'CONDICIONADOR NATUM',
      rotulagemStatus: 'automatica',
      rotulagemManual: false,
    }),
  ];

  assert.equal(filtrarPrevisaoRotulagem(itens, { status: 'manual' }).length, 1);
  assert.equal(filtrarPrevisaoRotulagem(itens, { linha: '1' }).length, 2);
  const busca = filtrarPrevisaoRotulagem(itens, { busca: 'mascara' });
  assert.equal(busca.length, 1);
  assert.equal(busca[0].codigo, '2.01.002');
});

test('linhasExportacaoRotulagem e montarHtmlImpressaoRotulagem trazem colunas e caixas de marcação', () => {
  const itens = [
    itemBase({ codigo: '1.01.001', descricao: 'SHAMPOO <A&B>', quantidadePrevistaUn: 350, rotulagemStatus: 'a_definir' }),
    itemBase({ codigo: '2.01.002', descricao: 'MASCARA 500G', quantidadePrevistaUn: 120, rotulagemStatus: 'manual', rotulagemManual: true }),
  ];

  const linhas = linhasExportacaoRotulagem(itens);
  assert.equal(linhas[0]['Código'], '1.01.001');
  assert.equal(linhas[0]['Qtd. Prevista (un)'], 350);
  assert.equal(linhas[0]['Rotulagem'], 'A definir');
  assert.equal(linhas[1]['Rotulagem'], 'Manual');

  const html = montarHtmlImpressaoRotulagem(itens, {
    dias: 60,
    de: '2026-12-07',
    ate: '2027-02-05',
  });
  assert.match(html, /60 dias/);
  assert.match(html, /SHAMPOO &lt;A&amp;B&gt;/);
  assert.match(html, /\[ \] Manual/);
  assert.match(html, /<strong>Manual<\/strong>/);
});
