import React from 'react';
import { isLoteConcluido, isLoteOcultoNoQuadro, getLoteEtapaStatus, getLoteEsperaDetails, consolidateLotesForBatch, deduplicateLotesByNumber } from '../lib/lotes';
import type { AcompanhamentoLote, ProgramacaoEnvaseItem, ProgramacaoRotulagemItem } from '../lib/tipos';

export interface calcularBaseLotesFilaPesagemCtx {
  isLoteTerceirizado: (l: AcompanhamentoLote) => boolean;
  lotes: AcompanhamentoLote[];
  manualFilasAdicionados: Record<'pesagem' | 'producao' | 'rotulagem', string[]>;
  pesagemConcluidosLotes: string[];
  programacaoEnvase: ProgramacaoEnvaseItem[];
  programacaoRotulagem: ProgramacaoRotulagemItem[];
  selectedInsumoFaltanteFilter: string;
  sortedLotesPesando: AcompanhamentoLote[];
}

export function calcularBaseLotesFilaPesagem({ isLoteTerceirizado, lotes, manualFilasAdicionados, pesagemConcluidosLotes, programacaoEnvase, programacaoRotulagem, selectedInsumoFaltanteFilter, sortedLotesPesando }: calcularBaseLotesFilaPesagemCtx) {
    const raw = lotes
      .filter(l => {
        // REGRA GERAL: Ordem concluída NUNCA aparece em filas ativas
        if (isLoteConcluido(l)) return false;

        if (isLoteTerceirizado(l)) return false;
        if (isLoteOcultoNoQuadro(l, 'pesagem')) return false;

        // REGRA DE PESAGEM: Se a pesagem já foi concluída, o lote NUNCA deve aparecer na Fila de Pesagem (exceto se adicionado manualmente)
        const etapaStatus = getLoteEtapaStatus(l, 'pesagem');
        const isConcluidoPesagem = etapaStatus.isConcluido || pesagemConcluidosLotes.includes(l.loteNumber);
        const isManual = (manualFilasAdicionados.pesagem || []).includes(l.loteNumber);
        if (isConcluidoPesagem && !isManual) return false;

        // Inclui na Fila apenas ordens paradas/em espera desta etapa, explícitas em fila ou manuais
        const esperaDetails = getLoteEsperaDetails(l, programacaoEnvase, programacaoRotulagem);
        const isParadaEmEspera =
          etapaStatus.isEspera ||
          (esperaDetails.isEmEspera && esperaDetails.etapa === 'pesagem') ||
          (!esperaDetails.etapa &&
            (l.customStatus === 'Em Espera' || Boolean(l.motivoEspera) || l.erpStatus === 'ES') &&
            !l.dataProducao &&
            !l.dataLiberadoEnvase &&
            !l.dataEnvase &&
            !l.dataRotulagem);

        const isFilaExplicit = etapaStatus.status === 'fila' || l.customStatus === 'Fila Pesagem';
        const isOrdemParada = isFilaExplicit || isParadaEmEspera;

        // Lote do Planejamento Semanal só entra na fila se estiver parado/em espera ou em fila explícita/manual
        const isPlanned = Boolean(l.details?.includes('Planejamento Semanal'));
        if (isPlanned && !isOrdemParada && !isManual) {
          return false;
        }

        // Se o lote já estiver ativo na balança (sem estar parado), não duplica na fila
        const isNaBalanca = !isParadaEmEspera && sortedLotesPesando.some(p => p.loteNumber === l.loteNumber);
        if (isNaBalanca) return false;

        // Fila de pesagem serve para identificar ordens paradas (e motivo), em fila ou manuais
        if (!isOrdemParada && !isManual) {
          return false;
        }

        if (selectedInsumoFaltanteFilter !== 'TODOS') {
          if ((l.insumoFaltanteCodigo || (l as any).insumo_faltante_codigo) !== selectedInsumoFaltanteFilter) return false;
        }
        return true;
      });
    return consolidateLotesForBatch(deduplicateLotesByNumber(raw));
  }
