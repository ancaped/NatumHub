import React, { useState } from 'react';
import Drawer from '../../../geral/components/ui/Drawer';
import { apiJson } from '../../../geral/lib/http';
import { cn } from '../../../geral/lib/utils';
import { CheckCircle2, PauseCircle, Clock, CircleDashed, Save } from 'lucide-react';
import type { ConferenciaItem, ConferenciaStatus } from '../lib/tipos';

export interface ConferenciaItemDrawerProps {
  item: ConferenciaItem;
  initialStatus?: ConferenciaStatus;
  onClose: () => void;
  onSaved: () => Promise<void>;
  showToast: (text: string, type?: 'success' | 'error') => void;
}

const MOTIVOS_RAPIDOS = [
  'Falta de frasco',
  'Falta de tampa/válvula',
  'Falta de rótulo',
  'Falta de caixa',
  'Falta de embalagem',
  'Aguardando laudo/CQ',
];

const OPCOES_STATUS: {
  id: ConferenciaStatus;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  activeClass: string;
}[] = [
  {
    id: 'ok',
    label: 'Embalagem OK',
    desc: 'Embalagem conferida e disponível',
    icon: CheckCircle2,
    activeClass: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    id: 'parado',
    label: 'Parado',
    desc: 'Impedido por falta de embalagem ou outro motivo',
    icon: PauseCircle,
    activeClass: 'bg-red-600 text-white border-red-600',
  },
  {
    id: 'parcial',
    label: 'Parcial',
    desc: 'Envasado parcialmente (vai para Ordens Parciais)',
    icon: Clock,
    activeClass: 'bg-amber-600 text-white border-amber-600',
  },
  {
    id: 'pendente',
    label: 'Pendente',
    desc: 'Ainda não conferido',
    icon: CircleDashed,
    activeClass: 'bg-zinc-900 text-white border-zinc-900',
  },
];

export default function ConferenciaItemDrawer({
  item,
  initialStatus,
  onClose,
  onSaved,
  showToast,
}: ConferenciaItemDrawerProps) {
  const [status, setStatus] = useState<ConferenciaStatus>(initialStatus ?? item.statusConferencia);
  const [motivo, setMotivo] = useState(item.motivo || '');
  const [qtdParcial, setQtdParcial] = useState(
    item.quantidadeParcial !== null && item.quantidadeParcial !== undefined
      ? String(item.quantidadeParcial)
      : ''
  );
  const [salvando, setSalvando] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const motivoLimpo = motivo.trim();
    if (status === 'parado' && !motivoLimpo) {
      showToast('Informe o motivo da parada.', 'error');
      return;
    }

    let quantidadeParcial: number | null = null;
    if (status === 'parcial' && qtdParcial.trim() !== '') {
      const n = Number(qtdParcial.replace(',', '.'));
      if (Number.isNaN(n) || n < 0) {
        showToast('Informe uma quantidade parcial válida.', 'error');
        return;
      }
      quantidadeParcial = n;
    }

    setSalvando(true);
    try {
      await apiJson(`/api/administrativo/conferencia-lotes/itens/${item.id}?confirmar=true`, {
        method: 'POST',
        body: JSON.stringify({
          statusConferencia: status,
          motivo: status === 'ok' && !motivoLimpo ? null : motivoLimpo || null,
          quantidadeParcial,
        }),
      });
      await onSaved();
      showToast(`Lote #${item.loteNumber} (${item.productCode || 'item'}) atualizado.`);
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Não foi possível salvar a conferência.', 'error');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Drawer
      size="md"
      onClose={onClose}
      title={`Lote #${item.loteNumber}`}
      subtitle={`${item.productCode} — ${item.productDescription || 'Sem descrição'}`}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 text-xs font-bold text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-100 rounded-xl transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="form-conferencia-item"
            disabled={salvando}
            className="min-h-[44px] px-4 py-2 text-xs font-bold text-white bg-zinc-900 hover:bg-black disabled:opacity-50 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{salvando ? 'Salvando...' : 'Salvar conferência'}</span>
          </button>
        </div>
      }
    >
      <form id="form-conferencia-item" onSubmit={handleSave} className="space-y-5">
        <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="font-mono font-bold text-zinc-900">{item.productCode}</span>
            <p className="text-zinc-600 mt-0.5">{item.productDescription || 'Sem descrição'}</p>
          </div>
          <div className="font-mono text-zinc-700 font-semibold">
            {item.pesoDesconhecido ? '—' : `${Math.round(item.quantityUn || 0).toLocaleString('pt-BR')} un`} •{' '}
            {Number(item.quantityKg || 0).toLocaleString('pt-BR')} kg
          </div>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-bold text-zinc-700">Situação da embalagem / lote</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {OPCOES_STATUS.map((op) => {
              const Icon = op.icon;
              const ativo = status === op.id;
              return (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => setStatus(op.id)}
                  className={cn(
                    'min-h-[52px] p-3 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2.5',
                    ativo
                      ? op.activeClass
                      : 'bg-white border-zinc-200 text-zinc-800 hover:border-zinc-400'
                  )}
                >
                  <Icon className={cn('h-4 w-4 mt-0.5 shrink-0', ativo ? 'text-white' : 'text-zinc-500')} />
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold leading-tight">{op.label}</div>
                    <div className={cn('text-[11px] mt-0.5 leading-snug', ativo ? 'text-white/90' : 'text-zinc-500')}>
                      {op.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {status === 'parcial' && (
          <div className="space-y-1.5">
            <label htmlFor="conf-qtd-parcial" className="block text-xs font-bold text-zinc-700">
              Quantidade já envasada (un) <span className="font-normal text-zinc-400">(opcional)</span>
            </label>
            <input
              id="conf-qtd-parcial"
              type="number"
              min="0"
              step="1"
              value={qtdParcial}
              onChange={(e) => setQtdParcial(e.target.value)}
              placeholder={
                !item.pesoDesconhecido && item.quantityUn > 0
                  ? `De ${Math.round(item.quantityUn).toLocaleString('pt-BR')} un`
                  : 'Quantidade em unidades'
              }
              className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl px-3 py-2 text-sm font-mono text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="conf-motivo" className="block text-xs font-bold text-zinc-700">
            Motivo / falta de embalagem{' '}
            {status === 'parado' ? (
              <span className="text-red-600">*</span>
            ) : (
              <span className="font-normal text-zinc-400">(opcional)</span>
            )}
          </label>

          <div className="flex flex-wrap gap-1.5">
            {MOTIVOS_RAPIDOS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMotivo(m)}
                className={cn(
                  'min-h-[36px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer',
                  motivo === m
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                )}
              >
                {m}
              </button>
            ))}
          </div>

          <textarea
            id="conf-motivo"
            rows={3}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ex.: Falta frasco âmbar 250 ml ou aguardando tampa..."
            className="w-full bg-white border border-zinc-300 rounded-xl p-3 text-xs text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900 placeholder:text-zinc-400"
          />
        </div>
      </form>
    </Drawer>
  );
}
