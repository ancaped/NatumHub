import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classificarStatusValidade,
  ehLoteErpReal,
  ehVaoForaMedicaoReal,
  foiRebaixadoParaNormal,
  numFinito,
  parseFloatSafe,
  parseIntSafe,
  resumirMotivoAplicacao,
  rotuloSituacaoAlocacao,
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
  assert.equal(parseIntSafe('abc', Number.NaN), 0);
  assert.equal(parseIntSafe('abc', Number.POSITIVE_INFINITY), 0);
  assert.equal(parseIntSafe('25', 1, Number.NaN, Number.POSITIVE_INFINITY), 25);
  assert.equal(parseIntSafe(-12.9, 1), -12);
  assert.equal(Object.is(parseIntSafe('-0', 1), 0), true);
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
  assert.equal(ehLoteErpReal('  PLAN-123 '), false);
  assert.equal(ehLoteErpReal('PLANO-1'), true);
  assert.equal(ehLoteErpReal('15885-KIT'), true);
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
  assert.deepEqual(classificarStatusValidade('atencao_180d', Number.NaN), {
    label: '≤ 180d',
    variante: 'aguardando',
    className: 'status-badge aguardando',
  });
  assert.deepEqual(classificarStatusValidade('critico_90d', Number.POSITIVE_INFINITY), {
    label: '≤ 90d',
    variante: 'critico',
    className: 'status-badge critico',
  });
  assert.deepEqual(classificarStatusValidade('ok', 250, '2027-08-01'), {
    label: 'OK',
    variante: 'saudavel',
    className: 'status-badge saudavel',
  });
  assert.deepEqual(classificarStatusValidade(null, null, '2027-08-01'), {
    label: 'OK',
    variante: 'saudavel',
    className: 'status-badge saudavel',
  });
  assert.deepEqual(classificarStatusValidade(null, null, '   '), {
    label: 'Sem validade',
    variante: 'descontinuado',
    className: 'status-badge descontinuado',
  });
  assert.deepEqual(classificarStatusValidade('sem_data', null, '2027-08-01'), {
    label: 'Sem validade',
    variante: 'descontinuado',
    className: 'status-badge descontinuado',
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

test('parseFloatSafe trata decimais com ponto/vírgula, inválidos e limites min/max', () => {
  assert.equal(parseFloatSafe('22.5', 10), 22.5);
  assert.equal(parseFloatSafe(' 14,7 ', 10), 14.7);
  assert.equal(parseFloatSafe('', 20), 20);
  assert.equal(parseFloatSafe('   ', 20), 20);
  assert.equal(parseFloatSafe('abc', 15.5), 15.5);
  assert.equal(parseFloatSafe(null, 5.2), 5.2);
  assert.equal(parseFloatSafe(undefined, 9.1), 9.1);
  assert.equal(parseFloatSafe(Number.NaN, 4.5), 4.5);
  assert.equal(parseFloatSafe(Number.POSITIVE_INFINITY, 4.5), 4.5);
  assert.equal(parseFloatSafe('0', 20, 0.1, 100), 0.1);
  assert.equal(parseFloatSafe('-3,5', 5, 0, 30), 0);
  assert.equal(parseFloatSafe('45.8', 5, 0, 30), 30);
  assert.equal(parseFloatSafe(12.34, 1, 0, 50), 12.34);
  assert.equal(parseFloatSafe('abc', Number.NaN), 0);
  assert.equal(parseFloatSafe('Infinity', 3.5), 3.5);
  assert.equal(parseFloatSafe('1.234,56', 2.5), 2.5);
  assert.equal(parseFloatSafe('12,5', 1, Number.NaN, Number.POSITIVE_INFINITY), 12.5);
});

test('rotuloSituacaoAlocacao retorna rótulos consistentes nos modos curto e completo', () => {
  assert.equal(rotuloSituacaoAlocacao('ok'), 'OK');
  assert.equal(rotuloSituacaoAlocacao('sem_caixa'), 'Sem caixa');
  assert.equal(rotuloSituacaoAlocacao('sem_qtde_cx'), 'Sem un./cx');
  assert.equal(rotuloSituacaoAlocacao('sem_qtde_cx', 'completo'), 'Sem qtde/cx');
  assert.equal(rotuloSituacaoAlocacao('sem_endereco'), 'Sem endereço');
  assert.equal(rotuloSituacaoAlocacao('alocado_outra_estrutura'), 'Outra estante');
  assert.equal(rotuloSituacaoAlocacao('linha_sem_estrutura'), 'Linha s/ estante');
  assert.equal(rotuloSituacaoAlocacao('estoque_acima_capacidade'), 'Acima cap.');
  assert.equal(
    rotuloSituacaoAlocacao('estoque_acima_capacidade', 'completo'),
    'Estoque > capacidade',
  );
  assert.equal(rotuloSituacaoAlocacao('estouro_vao'), 'Estouro vão');
  assert.equal(rotuloSituacaoAlocacao('estouro_vao', 'completo'), 'Estouro de vão');
  assert.equal(rotuloSituacaoAlocacao('outro_codigo'), 'outro_codigo');
});

test('numFinito retorna número finito ou fallback seguro para evitar NaN/Infinity', () => {
  assert.equal(numFinito(12.345), 12.345);
  assert.equal(numFinito(0), 0);
  assert.equal(numFinito(-4.5), -4.5);
  assert.equal(numFinito(Number.NaN), 0);
  assert.equal(numFinito(Number.POSITIVE_INFINITY), 0);
  assert.equal(numFinito(Number.NEGATIVE_INFINITY), 0);
  assert.equal(numFinito(null), 0);
  assert.equal(numFinito(undefined), 0);
  assert.equal(numFinito(Number.NaN, 10), 10);
  assert.equal(numFinito(undefined, 5.5), 5.5);
  assert.equal(numFinito(Number.NaN, Number.NaN), 0);
  assert.equal(numFinito(null, Number.POSITIVE_INFINITY), 0);
});

test('ehVaoForaMedicaoReal detecta observação case-insensitive e sem acento', () => {
  assert.equal(
    ehVaoForaMedicaoReal({
      observacoes: 'ATENÇÃO: fora da medição real — realocar itens antes de desativar.',
    }),
    true,
  );
  assert.equal(ehVaoForaMedicaoReal({ observacoes: 'FORA DA MEDIÇÃO REAL' }), true);
  assert.equal(ehVaoForaMedicaoReal({ observacoes: 'Fora da medicao real' }), true);
  assert.equal(ehVaoForaMedicaoReal({ observacoes: 'Vão padrão ativo' }), false);
  assert.equal(ehVaoForaMedicaoReal({ observacoes: '' }), false);
  assert.equal(ehVaoForaMedicaoReal({ observacoes: null }), false);
  assert.equal(ehVaoForaMedicaoReal(null), false);
  assert.equal(ehVaoForaMedicaoReal(undefined), false);
});

test('resumirMotivoAplicacao normaliza motivos técnicos de amarração e rebaixamento', () => {
  assert.equal(
    resumirMotivoAplicacao(
      'Solicitado amarracao, mas caixa não permite giro (podeGirar=false); aplicado alinhado (normal)',
    ),
    'Caixa não permite giro',
  );
  assert.equal(
    resumirMotivoAplicacao('Camada única (< 2 camadas): amarração não aplicável; aplicado normal'),
    'Camada única',
  );
  assert.equal(
    resumirMotivoAplicacao('Caixa quadrada sem defasagem segura para cruzar juntas; aplicado normal'),
    'Quadrada sem defasagem',
  );
  assert.equal(
    resumirMotivoAplicacao('Faixa de 1 fileira sem trava cruzada segura; aplicado normal'),
    'Faixa de 1 fileira',
  );
  assert.equal(
    resumirMotivoAplicacao('Amarração sem apoio ≥ 80% ou trava cruzada real neste vão; aplicado normal'),
    'Apoio < 80%',
  );
  assert.equal(
    resumirMotivoAplicacao('Sem amarração segura (apoio ≥ 80% / trava cruzada): limitado a 1 camada plana'),
    'Apoio < 80%',
  );
  assert.equal(resumirMotivoAplicacao(''), '');
  assert.equal(resumirMotivoAplicacao(null), '');
});

test('foiRebaixadoParaNormal identifica rebaixamento de amarração ou auto para normal', () => {
  assert.equal(foiRebaixadoParaNormal('amarracao', 'normal'), true);
  assert.equal(foiRebaixadoParaNormal('auto', 'normal'), true);
  assert.equal(foiRebaixadoParaNormal('amarracao', 'amarracao'), false);
  assert.equal(foiRebaixadoParaNormal('normal', 'normal'), false);
  assert.equal(foiRebaixadoParaNormal('auto', 'rotacionado'), false);
});
