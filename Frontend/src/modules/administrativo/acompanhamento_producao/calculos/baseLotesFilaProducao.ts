import React from 'react';
import { isLoteConcluido, isLoteOcultoNoQuadro, getLoteEsperaDetails, getLoteEtapaStatus, isLoteParcial, getEffectiveStatus, consolidateLotesForBatch, deduplicateLotesByNumber } from '../lib/lotes';
import type { AcompanhamentoLote, ProgramacaoEnvaseItem, ProgramacaoRotulagemItem } from '../lib/tipos';

export interface calcularBaseLotesFilaProducaoCtx {
  isLoteTerceirizado: (l: AcompanhamentoLote) => boolean;
  lotes: AcompanhamentoLote[];
  lotesProducao: AcompanhamentoLote[];
  manualFilasAdicionados: Record<'pesagem' | 'producao' | 'rotulagem', string[]>;
  programacaoEnvase: ProgramacaoEnvaseItem[];
  programacaoRotulagem: ProgramacaoRotulagemItem[];
  selectedInsumoFaltanteFilter: string;
}

export function calcularBaseLotesFilaProducao({ isLoteTerceirizado, lotes, lotesProducao, manualFilasAdicionados, programacaoEnvase, programacaoRotulagem, selectedInsumoFaltanteFilter }: calcularBaseLotesFilaProducaoCtx) {
    const raw = lotes
      .filter(l => {
        // REGRA GERAL: Se a ordem estiver concluída, NUNCA aparece em filas ativas
        if (isLoteConcluido(l)) return false;

        if (isLoteTerceirizado(l)) return false;
        if (isLoteOcultoNoQuadro(l, 'producao')) return false;

        // Inclui na Fila apenas ordens paradas/em espera desta etapa, explícitas em fila, parciais ou manuais
        const esperaDetails = getLoteEsperaDetails(l, programacaoEnvase, programacaoRotulagem);
        const etapaStatus = getLoteEtapaStatus(l, 'producao');
        const isParadaEmEspera =
          etapaStatus.isEspera ||
          (esperaDetails.isEmEspera && esperaDetails.etapa === 'producao') ||
          (!esperaDetails.etapa &&
            (l.customStatus === 'Em Espera' || Boolean(l.motivoEspera) || l.erpStatus === 'ES') &&
            !l.dataLiberadoEnvase &&
            !l.dataEnvase &&
            !l.dataRotulagem);

        const isFilaExplicit = etapaStatus.status === 'fila' || l.customStatus === 'Fila Produção';
        const isOrdemParada = isFilaExplicit || isParadaEmEspera;
        const isManual = (manualFilasAdicionados.producao || []).includes(l.loteNumber);
        const isParcial = isLoteParcial(l);

        const isPlanned = Boolean(l.details?.includes('Planejamento Semanal'));
        if (isPlanned && !isOrdemParada && !isManual && !isParcial) {
          return false;
        }

        const isNaProducaoAtiva = !isParadaEmEspera && lotesProducao.some(p => p.loteNumber === l.loteNumber);
        if (isNaProducaoAtiva) return false;

        // Fila de produção serve para identificar ordens paradas (e motivo), parciais ou manuais
        if (!isOrdemParada && !isParcial && !isManual) {
          return false;
        }

        const eff = getEffectiveStatus(l);
        const isFila = (
          !isNaProducaoAtiva || isOrdemParada
        ) &&
          eff !== 'Liberado para Envase' &&
          eff !== 'Envase' &&
          eff !== 'Ordem Finalizada' &&
          eff !== 'Finalizada' &&
          l.customStatus !== 'Liberado para Envase' &&
          l.customStatus !== 'Envase';

        if (!isFila) return false;
        if (selectedInsumoFaltanteFilter !== 'TODOS') {
          if ((l.insumoFaltanteCodigo || (l as any).insumo_faltante_codigo) !== selectedInsumoFaltanteFilter) return false;
        }
        return true;
      });
    return consolidateLotesForBatch(deduplicateLotesByNumber(raw));
  }
