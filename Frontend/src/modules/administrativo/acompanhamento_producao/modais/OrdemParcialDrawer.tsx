import React from 'react';
import Drawer from '../../../geral/components/ui/Drawer';
import { Trash2, Plus, CheckCircle2 } from 'lucide-react';
import type { AcompanhamentoLote } from '../lib/tipos';

export interface OrdemParcialDrawerProps {
  lote: AcompanhamentoLote;
  novoApontamento: { data: string; quantidade: string; observacao: string };
  setNovoApontamento: React.Dispatch<React.SetStateAction<{ data: string; quantidade: string; observacao: string }>>;
  savingParcial: boolean;
  onAddApontamento: () => Promise<void>;
  onRemoveApontamento: (apId: string) => Promise<void>;
  onFinalizarOrdem: () => Promise<void>;
  onClose: () => void;
}

export default function OrdemParcialDrawer({
  lote,
  novoApontamento,
  setNovoApontamento,
  savingParcial,
  onAddApontamento,
  onRemoveApontamento,
  onFinalizarOrdem,
  onClose,
}: OrdemParcialDrawerProps) {
  const apontamentos = Array.isArray(lote.ficha_ordem?.apontamentosParciais)
    ? lote.ficha_ordem.apontamentosParciais
    : Array.isArray(lote.fichaOrdem?.apontamentosParciais)
    ? lote.fichaOrdem.apontamentosParciais
    : [];

  const totalEnvasado = Number(lote.quantidadeEnvasadaParcial ?? (lote as any).quantidade_envasada_parcial ?? 0);

  return (
    <Drawer
      size="md"
      onClose={onClose}
      title={`Apontamento Parcial — #${lote.loteNumber}`}
      subtitle={`${lote.productCode} — ${lote.productDescription}`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={savingParcial}
            onClick={onFinalizarOrdem}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>Finalizar Ordem</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white border border-zinc-200 hover:bg-zinc-100 text-zinc-700 text-xs font-bold transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 flex items-center justify-between text-xs font-mono">
          <span className="text-zinc-600">Total envasado:</span>
          <span className="font-bold text-zinc-900">
            {totalEnvasado.toLocaleString('pt-BR')} / {Number(lote.quantity || 0).toLocaleString('pt-BR')} un
          </span>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-3.5 space-y-3">
          <h4 className="text-xs font-extrabold text-zinc-900">Novo apontamento</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-zinc-600 mb-1">Data</label>
              <input
                type="date"
                value={novoApontamento.data}
                onChange={(e) => setNovoApontamento((p) => ({ ...p, data: e.target.value }))}
                className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl px-3 py-2 text-xs text-zinc-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-zinc-600 mb-1">Quantidade (un)</label>
              <input
                type="number"
                min="1"
                value={novoApontamento.quantidade}
                onChange={(e) => setNovoApontamento((p) => ({ ...p, quantidade: e.target.value }))}
                placeholder="Ex.: 120"
                className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl px-3 py-2 text-xs font-mono text-zinc-900"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-zinc-600 mb-1">Observação</label>
            <input
              type="text"
              value={novoApontamento.observacao}
              onChange={(e) => setNovoApontamento((p) => ({ ...p, observacao: e.target.value }))}
              placeholder="Ex.: Falta de embalagem para o restante"
              className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl px-3 py-2 text-xs text-zinc-900"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingParcial}
              onClick={onAddApontamento}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{savingParcial ? 'Salvando...' : 'Adicionar apontamento'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-extrabold text-zinc-700">Histórico de apontamentos</h4>
          {apontamentos.length === 0 ? (
            <p className="text-xs text-zinc-400 py-4 text-center border border-dashed border-zinc-200 rounded-xl">
              Nenhum apontamento registrado.
            </p>
          ) : (
            apontamentos.map((ap: any) => (
              <div
                key={ap.id}
                className="rounded-xl border border-zinc-200 bg-white p-3 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono font-bold text-zinc-900">
                    {Number(ap.quantidade || 0).toLocaleString('pt-BR')} un • {ap.data}
                  </div>
                  {ap.observacao && <p className="text-zinc-600 mt-0.5 break-words">{ap.observacao}</p>}
                  {ap.operador && <span className="text-[11px] text-zinc-400">Por {ap.operador}</span>}
                </div>
                <button
                  type="button"
                  disabled={savingParcial}
                  onClick={() => onRemoveApontamento(ap.id)}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-zinc-400 hover:text-red-600 rounded-xl hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                  title="Remover apontamento"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </Drawer>
  );
}
