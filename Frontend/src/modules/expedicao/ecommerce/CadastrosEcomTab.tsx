import React, { useState } from 'react';
import { BotaoAcao, ReportTabs, StatusBadge } from '../../geral/components/ui/ReportKit';
import type { LookupItem } from './types';

export type LookupKind = 'platforms' | 'shipping' | 'clients';

interface Props {
  platforms: LookupItem[];
  shipping: LookupItem[];
  clients: LookupItem[];
  onAdd: (kind: LookupKind, nome: string) => Promise<void>;
  onToggle: (kind: LookupKind, item: LookupItem) => Promise<void>;
  onRemove: (kind: LookupKind, id: string) => void;
}

export function CadastrosEcomTab({
  platforms,
  shipping,
  clients,
  onAdd,
  onToggle,
  onRemove,
}: Props) {
  const [kind, setKind] = useState<LookupKind>('platforms');
  const [draft, setDraft] = useState('');

  const list = kind === 'platforms' ? platforms : kind === 'shipping' ? shipping : clients;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nome = draft.trim();
    if (!nome) return;
    await onAdd(kind, nome);
    setDraft('');
  };

  return (
    <div className="space-y-3">
      <ReportTabs
        ativa={kind}
        onChange={(id) => setKind(id as LookupKind)}
        abas={[
          { id: 'platforms', label: 'Plataformas', contagem: platforms.length },
          { id: 'shipping', label: 'Transportadoras', contagem: shipping.length },
          { id: 'clients', label: 'Clientes E-commerce', contagem: clients.length },
        ]}
      />

      <div className="panel-card p-3 space-y-3">
        <form onSubmit={submit} className="flex flex-wrap gap-2 max-w-md">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Novo cadastro…"
            className="flex-1 min-w-[180px] text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            Adicionar
          </button>
        </form>

        <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
          {list.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-zinc-500">
              Nenhum cadastro encontrado.
            </div>
          ) : (
            list.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`font-medium truncate ${
                      item.ativo ? 'text-zinc-900' : 'text-zinc-400 line-through'
                    }`}
                  >
                    {item.nome}
                  </span>
                  <StatusBadge variante={item.ativo ? 'saudavel' : 'descontinuado'}>
                    {item.ativo ? 'Ativo' : 'Inativo'}
                  </StatusBadge>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <BotaoAcao className="max-sm:min-h-[44px]" onClick={() => onToggle(kind, item)}>
                    {item.ativo ? 'Desativar' : 'Ativar'}
                  </BotaoAcao>
                  <button
                    type="button"
                    onClick={() => onRemove(kind, item.id)}
                    className="px-2.5 py-1.5 min-h-[44px] sm:min-h-[30px] text-xs font-bold text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                  >
                    Remover
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
