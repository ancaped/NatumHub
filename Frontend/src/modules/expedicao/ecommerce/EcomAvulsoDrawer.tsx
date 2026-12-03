import React, { useEffect, useState } from 'react';
import Drawer from '../../geral/components/ui/Drawer';
import { BotaoAcao } from '../../geral/components/ui/ReportKit';
import SeletorColaborador from '../../geral/components/ui/SeletorColaborador';
import type { FilaEcommercePedido, LookupItem } from './types';

export interface AvulsoDraft {
  dataEmissao: string;
  numeroNf: string;
  nomeCliente: string;
  observacoes: string;
  plataforma: string;
  plataformaEnvio: string;
  status: string;
  quemSeparou: string;
}

interface Props {
  isOpen: boolean;
  editingPedido: FilaEcommercePedido | null;
  platforms: LookupItem[];
  shipping: LookupItem[];
  clients: LookupItem[];
  saving: boolean;
  onClose: () => void;
  onSave: (id: string | null, draft: AvulsoDraft) => void;
  onDelete: (id: string) => void;
}

export function EcomAvulsoDrawer({
  isOpen,
  editingPedido,
  platforms,
  shipping,
  clients,
  saving,
  onClose,
  onSave,
  onDelete,
}: Props) {
  const activePlatforms = platforms.filter((p) => p.ativo);
  const activeShipping = shipping.filter((s) => s.ativo);
  const activeClients = clients.filter((c) => c.ativo);

  const [draft, setDraft] = useState<AvulsoDraft>({
    dataEmissao: new Date().toISOString().slice(0, 10),
    numeroNf: '',
    nomeCliente: '',
    observacoes: '',
    plataforma: '',
    plataformaEnvio: '',
    status: 'Pendente',
    quemSeparou: '',
  });

  useEffect(() => {
    if (!isOpen) return;
    if (editingPedido) {
      setDraft({
        dataEmissao: (editingPedido.dataPedido || new Date().toISOString()).slice(0, 10),
        numeroNf: editingPedido.nfNumero || '',
        nomeCliente: editingPedido.clienteNome || '',
        observacoes: editingPedido.observacoes || '',
        plataforma: editingPedido.canal || activePlatforms[0]?.nome || '',
        plataformaEnvio: editingPedido.transportadora || activeShipping[0]?.nome || '',
        status:
          editingPedido.statusExpedicao === 'Despachado'
            ? 'Enviado'
            : editingPedido.statusExpedicao === 'Cancelado'
              ? 'Cancelado'
              : 'Pendente',
        quemSeparou: editingPedido.quemSeparou || '',
      });
    } else {
      setDraft({
        dataEmissao: new Date().toISOString().slice(0, 10),
        numeroNf: '',
        nomeCliente: activeClients[0]?.nome || '',
        observacoes: '',
        plataforma: activePlatforms[0]?.nome || 'Ecommerce',
        plataformaEnvio: activeShipping[0]?.nome || 'Total Express',
        status: 'Pendente',
        quemSeparou: '',
      });
    }
  }, [isOpen, editingPedido, platforms, shipping, clients]);

  const idEdicao = editingPedido?.origem === 'manual' ? editingPedido.id : null;

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={idEdicao ? 'Editar pedido avulso' : 'Novo pedido avulso'}
      subtitle="Registro manual de exceção / envio fora do Tiny"
      size="md"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {idEdicao && (
              <button
                type="button"
                onClick={() => onDelete(idEdicao)}
                className="px-3 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-bold cursor-pointer"
              >
                Excluir
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <BotaoAcao className="max-sm:min-h-[44px]" onClick={onClose}>
              Cancelar
            </BotaoAcao>
            <BotaoAcao
              primario
              className="max-sm:min-h-[44px]"
              disabled={saving || !draft.numeroNf.trim() || !draft.nomeCliente.trim()}
              onClick={() => onSave(idEdicao, draft)}
            >
              {saving ? 'Salvando…' : 'Salvar pedido'}
            </BotaoAcao>
          </div>
        </div>
      }
    >
      <div className="space-y-3 text-xs text-left">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Data emissão</span>
            <input
              type="date"
              value={draft.dataEmissao}
              onChange={(e) => setDraft((d) => ({ ...d, dataEmissao: e.target.value }))}
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 text-zinc-900"
            />
          </label>
          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Número NF *</span>
            <input
              value={draft.numeroNf}
              onChange={(e) => setDraft((d) => ({ ...d, numeroNf: e.target.value }))}
              className="w-full text-base md:text-xs font-mono border border-zinc-200 rounded-lg px-3 py-2 text-zinc-900"
            />
          </label>
        </div>

        <label className="block font-semibold text-zinc-700 space-y-1">
          <span>Cliente *</span>
          <input
            list="ecom-clientes-avulso"
            value={draft.nomeCliente}
            onChange={(e) => setDraft((d) => ({ ...d, nomeCliente: e.target.value }))}
            placeholder="Nome do cliente"
            className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 text-zinc-900"
          />
          <datalist id="ecom-clientes-avulso">
            {activeClients.map((c) => (
              <option key={c.id} value={c.nome} />
            ))}
          </datalist>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Plataforma / Canal</span>
            <select
              value={draft.plataforma}
              onChange={(e) => setDraft((d) => ({ ...d, plataforma: e.target.value }))}
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white"
            >
              <option value="">Selecione…</option>
              {activePlatforms.map((p) => (
                <option key={p.id} value={p.nome}>
                  {p.nome}
                </option>
              ))}
            </select>
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Envio / Transportadora</span>
            <select
              value={draft.plataformaEnvio}
              onChange={(e) => setDraft((d) => ({ ...d, plataformaEnvio: e.target.value }))}
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white"
            >
              <option value="">Selecione…</option>
              {activeShipping.map((s) => (
                <option key={s.id} value={s.nome}>
                  {s.nome}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Status</span>
            <select
              value={draft.status}
              onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))}
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white"
            >
              <option value="Pendente">Pendente</option>
              <option value="Enviado">Enviado</option>
              <option value="Cancelado">Cancelado</option>
            </select>
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Quem separou</span>
            <SeletorColaborador
              setor="exp"
              value={draft.quemSeparou}
              onChange={(v) => setDraft((d) => ({ ...d, quemSeparou: v }))}
              placeholder="Selecionar…"
              className="block w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white"
            />
          </label>
        </div>

        <label className="block font-semibold text-zinc-700 space-y-1">
          <span>Observações</span>
          <textarea
            value={draft.observacoes}
            onChange={(e) => setDraft((d) => ({ ...d, observacoes: e.target.value }))}
            className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 min-h-[75px]"
          />
        </label>
      </div>
    </Drawer>
  );
}
