import React, { useState, useRef } from 'react';
import Drawer from '../../../geral/components/ui/Drawer';
import { apiJson } from '../../../geral/lib/http';
import { formatDateOnly } from '../lib/datas';
import { cn } from '../../../geral/lib/utils';
import { Search, Plus, CheckCircle2, AlertTriangle, Package, X } from 'lucide-react';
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
  const [numero, setNumero] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [lookup, setLookup] = useState<LoteLookupConferencia | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const buscarLote = async () => {
    const clean = numero.trim();
    if (!clean) {
      setErro('Informe o número do lote.');
      return;
    }
    setBuscando(true);
    setErro(null);
    setSucesso(null);
    try {
      const data = await apiJson<LoteLookupConferencia>(
        `/api/administrativo/conferencia-lotes/lookup/${encodeURIComponent(clean)}`
      );
      setLookup(data);
    } catch (e: any) {
      setLookup(null);
      setErro(e?.message || 'Lote não encontrado no ERP nem no planejamento.');
    } finally {
      setBuscando(false);
    }
  };

  const adicionarLote = async () => {
    if (!lookup || lookup.jaNoQuadro) return;
    setSalvando(true);
    setErro(null);
    try {
      await apiJson('/api/administrativo/conferencia-lotes?confirmar=true', {
        method: 'POST',
        body: JSON.stringify({ loteNumber: lookup.loteNumber }),
      });
      await onAdded();
      const msg = `Lote #${lookup.loteNumber} incluído na conferência.`;
      setSucesso(msg);
      showToast(msg);
      setNumero('');
      setLookup(null);
      setTimeout(() => inputRef.current?.focus(), 50);
    } catch (e: any) {
      const msg = e?.message || 'Não foi possível incluir o lote.';
      setErro(msg);
      showToast(msg, 'error');
    } finally {
      setSalvando(false);
    }
  };

  const atrasoLabel = textoAtraso(lookup?.diasAtraso);

  return (
    <Drawer
      size="md"
      onClose={onClose}
      title="Coletar Lote para Conferência"
      subtitle="Digite o número do lote para puxar produtos e data do ERP"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-500">
            Você pode coletar vários lotes em sequência.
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
            buscarLote();
          }}
          className="rounded-xl p-3 bg-zinc-50 border border-zinc-200 space-y-2.5"
        >
          <label className="block text-xs font-bold text-zinc-700" htmlFor="conferencia-lote-input">
            Número do lote
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                id="conferencia-lote-input"
                ref={inputRef}
                type="text"
                autoFocus
                value={numero}
                onChange={(e) => {
                  setNumero(e.target.value);
                  setErro(null);
                }}
                placeholder="Ex.: 15938"
                className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl pl-9 pr-8 py-2 text-sm font-mono font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 placeholder:text-zinc-400"
              />
              {numero && (
                <button
                  type="button"
                  onClick={() => {
                    setNumero('');
                    setLookup(null);
                    setErro(null);
                    inputRef.current?.focus();
                  }}
                  aria-label="Limpar número"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={buscando || !numero.trim()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{buscando ? 'Buscando...' : 'Buscar lote'}</span>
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

        {lookup && (
          <div className="rounded-xl border border-zinc-200 bg-white overflow-hidden shadow-2xs">
            <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-extrabold text-sm px-2.5 py-0.5 rounded-lg bg-zinc-900 text-white">
                  #{lookup.loteNumber}
                </span>
                {lookup.dataLote ? (
                  <span className="text-xs font-mono font-semibold text-zinc-700">
                    Data: {formatDateOnly(lookup.dataLote)}
                  </span>
                ) : (
                  <span className="text-xs text-zinc-400">Sem data no ERP</span>
                )}
                {atrasoLabel && (
                  <span
                    className={cn(
                      'text-[11px] font-bold px-2 py-0.5 rounded-md border',
                      (lookup.diasAtraso ?? 0) >= 7
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : (lookup.diasAtraso ?? 0) >= 3
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-zinc-100 text-zinc-700 border-zinc-200'
                    )}
                  >
                    {atrasoLabel}
                  </span>
                )}
                {lookup.erpStatus && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                    {lookup.erpStatus}
                  </span>
                )}
              </div>

              {lookup.produtos.length > 1 && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-zinc-900/5 text-zinc-800 border border-zinc-200">
                  {lookup.produtos.length} produtos no lote
                </span>
              )}
            </div>

            <div className="divide-y divide-zinc-100">
              {lookup.produtos.map((p) => (
                <div key={p.productCode} className="px-4 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Package className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                      <span className="font-mono text-xs font-bold text-zinc-900">{p.productCode}</span>
                      {p.jaNoQuadro && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Já no quadro
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-700 font-medium mt-0.5 break-words">
                      {p.productDescription || 'Sem descrição'}
                    </p>
                    <div className="text-[11px] font-mono text-zinc-500 mt-1 flex items-center gap-2 flex-wrap">
                      <span>{Math.round(p.quantityUn || 0).toLocaleString('pt-BR')} un</span>
                      <span>•</span>
                      <span>{Number(p.quantityKg || 0).toLocaleString('pt-BR')} kg</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="px-4 py-3 bg-zinc-50 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-2">
              {lookup.jaNoQuadro ? (
                <span className="text-xs font-semibold text-amber-800">
                  Todos os produtos deste lote já estão na conferência.
                </span>
              ) : (
                <span className="text-xs text-zinc-600">
                  {lookup.produtos.filter((p) => !p.jaNoQuadro).length} item(ns) pronto(s) para incluir.
                </span>
              )}
              <button
                type="button"
                disabled={salvando || lookup.jaNoQuadro}
                onClick={adicionarLote}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Plus className="h-4 w-4" />
                <span>{salvando ? 'Adicionando...' : 'Adicionar lote'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
