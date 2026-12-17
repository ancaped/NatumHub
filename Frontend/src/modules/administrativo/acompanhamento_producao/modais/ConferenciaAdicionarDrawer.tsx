import React, { useCallback, useEffect, useRef, useState } from 'react';
import Drawer from '../../../geral/components/ui/Drawer';
import { apiJson } from '../../../geral/lib/http';
import { formatDateOnly } from '../lib/datas';
import { cn } from '../../../geral/lib/utils';
import { Search, Plus, CheckCircle2, AlertTriangle, Package, X, RefreshCw } from 'lucide-react';
import type { LoteLookupConferencia } from '../lib/tipos';

export interface ConferenciaAdicionarDrawerProps {
  onClose: () => void;
  onAdded: () => Promise<void>;
  showToast: (text: string, type?: 'success' | 'error') => void;
}

function textoAtraso(dias: number | null | undefined): string | null {
  if (dias === null || dias === undefined) return null;
  if (dias === 0) return 'Hoje';
  if (dias === 1) return 'Ontem (1 dia)';
  return `há ${dias} dias`;
}

export default function ConferenciaAdicionarDrawer({
  onClose,
  onAdded,
  showToast,
}: ConferenciaAdicionarDrawerProps) {
  const [busca, setBusca] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [adicionandoLote, setAdicionandoLote] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [resultados, setResultados] = useState<LoteLookupConferencia[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqSeqRef = useRef(0);

  const carregarLotes = useCallback(async (termo: string) => {
    const seq = ++reqSeqRef.current;
    setBuscando(true);
    setErro(null);
    try {
      const q = termo.trim();
      const params = new URLSearchParams({ limit: '40' });
      if (q) params.set('q', q);
      const data = await apiJson<LoteLookupConferencia[]>(
        `/api/administrativo/conferencia-lotes/buscar?${params.toString()}`
      );
      if (seq === reqSeqRef.current) {
        setResultados(Array.isArray(data) ? data : []);
      }
    } catch (e: any) {
      if (seq === reqSeqRef.current) {
        setErro(e?.message || 'Não foi possível buscar os lotes em aberto.');
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setBuscando(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      carregarLotes(busca);
    }, busca.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [busca, carregarLotes]);

  const adicionarLote = async (lote: LoteLookupConferencia) => {
    if (lote.jaNoQuadro) return;
    setAdicionandoLote(lote.loteNumber);
    setErro(null);
    try {
      await apiJson('/api/administrativo/conferencia-lotes?confirmar=true', {
        method: 'POST',
        body: JSON.stringify({ loteNumber: lote.loteNumber }),
      });
      await onAdded();
      setResultados((prev) =>
        prev.map((item) =>
          item.loteNumber === lote.loteNumber
            ? {
                ...item,
                jaNoQuadro: true,
                produtos: item.produtos.map((p) => ({ ...p, jaNoQuadro: true })),
              }
            : item
        )
      );
      const msg = `Lote #${lote.loteNumber} incluído na conferência.`;
      setSucesso(msg);
      showToast(msg);
      setTimeout(() => inputRef.current?.focus(), 50);
    } catch (e: any) {
      const msg = e?.message || 'Não foi possível incluir o lote.';
      setErro(msg);
      showToast(msg, 'error');
    } finally {
      setAdicionandoLote(null);
    }
  };

  return (
    <Drawer
      size="md"
      onClose={onClose}
      title="Coletar Lote para Conferência"
      subtitle="Busque pelo número do lote, código ou nome do produto (somente em aberto)"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-500">
            Apenas lotes em aberto são exibidos.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 text-xs font-bold text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            carregarLotes(busca);
          }}
          className="rounded-xl p-3 bg-zinc-50 border border-zinc-200 space-y-2"
        >
          <label className="block text-xs font-bold text-zinc-700" htmlFor="conferencia-lote-input">
            Pesquisar lote em aberto
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                id="conferencia-lote-input"
                ref={inputRef}
                type="text"
                autoFocus
                value={busca}
                onChange={(e) => {
                  setBusca(e.target.value);
                  setErro(null);
                }}
                placeholder="Número do lote, código ou nome do produto..."
                className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl pl-9 pr-8 py-2 text-xs font-medium text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 placeholder:text-zinc-400"
              />
              {busca && (
                <button
                  type="button"
                  onClick={() => {
                    setBusca('');
                    setErro(null);
                    inputRef.current?.focus();
                  }}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={buscando}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5"
            >
              {buscando ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>{buscando ? 'Buscando...' : 'Buscar'}</span>
            </button>
          </div>
        </form>

        {sucesso && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{sucesso}</span>
          </div>
        )}

        {erro && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
            <span>{erro}</span>
          </div>
        )}

        <div className="space-y-3">
          {buscando && resultados.length === 0 ? (
            <div className="py-12 text-center text-zinc-400 text-xs flex flex-col items-center gap-2">
              <RefreshCw className="h-5 w-5 animate-spin text-zinc-500" />
              <span>Buscando lotes em aberto...</span>
            </div>
          ) : resultados.length === 0 ? (
            <div className="py-12 text-center text-zinc-400 border border-dashed border-zinc-200 rounded-xl p-4 bg-white space-y-1">
              <Package className="h-7 w-7 mx-auto text-zinc-300" />
              <p className="text-xs font-bold text-zinc-700">Nenhum lote em aberto encontrado</p>
              <p className="text-[11px] text-zinc-400">
                {busca.trim()
                  ? `Nenhum lote em aberto corresponde a "${busca.trim()}". Lotes já finalizados não são listados.`
                  : 'Não há lotes em aberto no ERP ou planejamento.'}
              </p>
            </div>
          ) : (
            resultados.map((lote) => {
              const atrasoLabel = textoAtraso(lote.diasAtraso);
              const adicionando = adicionandoLote === lote.loteNumber;
              return (
                <div
                  key={lote.loteNumber}
                  className="rounded-xl border border-zinc-200 bg-white overflow-hidden shadow-2xs"
                >
                  <div className="px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="font-mono font-extrabold text-xs px-2.5 py-0.5 rounded-lg bg-zinc-900 text-white">
                        #{lote.loteNumber}
                      </span>
                      <span className="text-xs font-mono font-semibold text-zinc-700">
                        {lote.dataLote ? formatDateOnly(lote.dataLote) : 'Sem data'}
                      </span>
                      {atrasoLabel && (
                        <span
                          className={cn(
                            'text-[11px] font-bold px-2 py-0.5 rounded-md border',
                            (lote.diasAtraso ?? 0) >= 7
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : (lote.diasAtraso ?? 0) >= 3
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-zinc-100 text-zinc-700 border-zinc-200'
                          )}
                        >
                          {atrasoLabel}
                        </span>
                      )}
                      {lote.erpStatus && (
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                          {lote.erpStatus}
                        </span>
                      )}
                      {lote.produtos.length > 1 && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-zinc-900/5 text-zinc-800 border border-zinc-200 font-mono">
                          {lote.produtos.length} produtos
                        </span>
                      )}
                    </div>

                    {lote.jaNoQuadro ? (
                      <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1 shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Já no quadro</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={adicionando}
                        onClick={() => adicionarLote(lote)}
                        className="min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-black disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1 shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{adicionando ? 'Adicionando...' : 'Adicionar'}</span>
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-zinc-100">
                    {lote.produtos.map((p, idx) => (
                      <div key={`${p.productCode}-${idx}`} className="px-3.5 py-2 flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Package className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                            <span className="font-mono text-xs font-bold text-zinc-900">
                              {p.productCode || 'SEM-COD'}
                            </span>
                            {p.jaNoQuadro && !lote.jaNoQuadro && (
                              <span className="text-[11px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                Já no quadro
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-700 font-medium mt-0.5 break-words">
                            {p.productDescription || 'Sem descrição'}
                          </p>
                          <div className="text-[11px] font-mono text-zinc-500 mt-0.5 flex items-center gap-2 flex-wrap">
                            {p.pesoDesconhecido ? (
                              <span title="Produto sem peso unitário cadastrado">—</span>
                            ) : (
                              <span>{Math.round(p.quantityUn || 0).toLocaleString('pt-BR')} un</span>
                            )}
                            <span>•</span>
                            <span>{Number(p.quantityKg || 0).toLocaleString('pt-BR')} kg</span>
                          </div>
                          {Array.isArray(p.etiquetasQuadro) && p.etiquetasQuadro.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {p.etiquetasQuadro.map((tag, tidx) => (
                                <span
                                  key={`${tag.etapa}-${tidx}`}
                                  className={cn(
                                    'text-[11px] font-bold px-1.5 py-0.5 rounded border',
                                    tag.status === 'concluido' || tag.status === 'liberado'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : tag.status === 'parado'
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : tag.status === 'em_andamento'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-zinc-50 text-zinc-900 border-zinc-200'
                                  )}
                                >
                                  {tag.texto}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Drawer>
  );
}
