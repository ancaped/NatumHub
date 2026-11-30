import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filtrarProdutosParaFila,
  prefillDeSolicitacaoTerceirizada,
  solicitacoesTerceirizadasEmAberto,
  statusBadgeProdutoFila,
} from '../../src/modules/producao/gerenciamento/components/planejamento/lib/buscaAdicionarFila';

test('filtrarProdutosParaFila encontra inativos e prioriza código exato e prefixo', () => {
  const catalogo = [
    { codigo: '1.13.024', descricao: 'MASCARA 5.13.024 OUTRA', visivel: 1 },
    { codigo: '5.13.0240', descricao: 'BOTOX EXTRA', visivel: 0 },
    { codigo: '5.13.024', descricao: 'BOTOX RETEXTURIZADOR 300G FRANCIS', visivel: 0, status_produto: 'terceirizado' },
    { codigo: '2.10.001', descricao: 'CREME INATIVO', visivel: 1, status_produto: 'descontinuado' },
  ];

  const exato = filtrarProdutosParaFila(catalogo, '5.13.024');
  assert.equal(exato[0].codigo, '5.13.024');
  assert.equal(exato[1].codigo, '5.13.0240');
  assert.equal(exato[2].codigo, '1.13.024');

  const desc = filtrarProdutosParaFila(catalogo, 'creme inativo');
  assert.equal(desc.length, 1);
  assert.equal(desc[0].codigo, '2.10.001');
});

test('statusBadgeProdutoFila identifica inativo, descontinuado e terceirizado', () => {
  assert.equal(statusBadgeProdutoFila({ visivel: 1 }) , null);
  assert.equal(statusBadgeProdutoFila({ visivel: 0 })?.rotulo, 'Inativo');
  assert.equal(statusBadgeProdutoFila({ status_produto: 'descontinuado' })?.rotulo, 'Descontinuado');
  assert.equal(statusBadgeProdutoFila({ status_produto: 'terceirizado', visivel: 0 })?.rotulo, 'Terceirizado');
  assert.equal(statusBadgeProdutoFila({ origem_demanda: 'terceirizado' })?.rotulo, 'Terceirizado');
});

test('solicitacoesTerceirizadasEmAberto filtra encerradas e busca por código ou fornecedor', () => {
  const lista = [
    { id: 10, productCode: '5.13.024', productDescription: 'BOTOX 300G', quantity: 500, unit: 'UN', status: 'APROVADO', fornecedor: 'Francis' },
    { id: 11, productCode: '5.13.034', productDescription: 'BOTOX 1KG', quantity: 200, unit: 'UN', status: 'SOLICITADO', fornecedor: 'Europe' },
    { id: 12, productCode: '5.12.008', productDescription: 'SHAMPOO', quantity: 100, unit: 'UN', status: 'FINALIZADO', fornecedor: 'Francis' },
    { id: 13, productCode: '5.12.009', productDescription: 'CONDICIONADOR', quantity: 100, unit: 'UN', status: 'CANCELADO', fornecedor: 'Francis' },
  ];

  const abertas = solicitacoesTerceirizadasEmAberto(lista);
  assert.deepEqual(abertas.map((x) => x.id), [10, 11]);

  const francis = solicitacoesTerceirizadasEmAberto(lista, 'francis');
  assert.deepEqual(francis.map((x) => x.id), [10]);
});

test('prefillDeSolicitacaoTerceirizada preenche quantidade, origem e id da solicitação', () => {
  const catalogo = [
    { codigo: '5.13.024', descricao: 'BOTOX RETEXTURIZADOR 300G FRANCIS', conteudo_valor: 300, conteudo_unidade: 'g', visivel: 0 },
  ];
  const res = prefillDeSolicitacaoTerceirizada(
    {
      id: 42,
      productCode: '5.13.024',
      productDescription: 'BOTOX RETEXTURIZADOR 300G FRANCIS',
      quantity: 300,
      unit: 'kg',
      quantityUn: 1000,
      fornecedor: 'Francis Cosméticos',
      previsaoEntrega: '2026-12-05',
      status: 'APROVADO',
    },
    catalogo,
  );

  assert.equal(res.produto.codigo, '5.13.024');
  assert.equal(res.quantidade, 1000);
  assert.equal(res.origemDemanda, 'terceirizado');
  assert.equal(res.terceirizadoSolicitacaoId, 42);
  assert.match(res.observacoes, /Terceirizado #42/);
  assert.match(res.observacoes, /Francis/);

  const fallback = prefillDeSolicitacaoTerceirizada(
    { id: 99, productCode: '9.99.999', productDescription: 'NOVO TERCEIRIZADO', quantity: 50, unit: 'kg', status: 'SOLICITADO' },
    [],
  );
  assert.equal(fallback.produto.codigo, '9.99.999');
  assert.equal(fallback.produto.status_produto, 'terceirizado');
  assert.equal(fallback.quantidade, 50);
  assert.equal(fallback.terceirizadoSolicitacaoId, 99);
});
