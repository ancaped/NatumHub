import type { LoteProductLine } from '../../geral/lib/types';
import { ApiError } from '../../geral/lib/http';

/** Rótulo legível incluindo gramatura estimada da descrição. */
export function loteProductLabel(p: LoteProductLine): string {
  const grams =
    p.unitWeightKg > 0 && p.unitWeightKg < 10
      ? ` · ${Math.round(p.unitWeightKg * 1000)}g`
      : p.unitWeightKg >= 10
        ? ` · ${p.unitWeightKg.toFixed(2)}kg`
        : '';
  return `${p.productDescription} (${p.productCode})${grams}`;
}

export interface BuscaLoteToken {
  lote: string;
  seq: number;
}

/**
 * Garante que apenas a consulta do último lote digitado possa atualizar o formulário.
 * Sem isso, digitar `15938` dispara `1593` e `15938` em paralelo e a resposta mais lenta
 * de `1593` pode chegar depois e sobrescrever o produto do lote `15938`.
 */
export function criarGuardaBuscaLote() {
  let seq = 0;
  let loteAtual = '';

  return {
    definirLote(lote: string): number {
      loteAtual = lote.trim();
      seq += 1;
      return seq;
    },
    iniciar(lote: string): BuscaLoteToken {
      const limpo = lote.trim();
      loteAtual = limpo;
      seq += 1;
      return { lote: limpo, seq };
    },
    aindaValida(token: BuscaLoteToken, loteVisivel?: string): boolean {
      const visivel = loteVisivel !== undefined ? loteVisivel.trim() : loteAtual;
      return token.seq === seq && token.lote === loteAtual && token.lote === visivel;
    },
  };
}

export function loteLookupErrorMessage(err: unknown, loteNumber: string): string {
  if (err instanceof ApiError) {
    if (err.status === 404) {
      return `Lote "${loteNumber}" não encontrado. Confira o número ou rode o Sync ERP.`;
    }
    if (err.status === 401) {
      return 'Sessão expirada. Faça login novamente.';
    }
    if (err.status === 403) {
      return 'Sem permissão para consultar lotes de produção.';
    }
    if (err.status === 0) {
      return err.message || 'Servidor inacessível. Verifique se o Nexus está aberto.';
    }
    return err.message || `Erro ao consultar lote (HTTP ${err.status}).`;
  }
  return 'Erro ao consultar lote.';
}
