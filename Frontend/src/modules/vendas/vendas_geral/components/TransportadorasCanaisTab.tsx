import React, { useEffect, useState } from 'react';
import { Edit3, Globe, Plus, Trash2, Truck } from 'lucide-react';
import { apiFetch } from '../../../geral/lib/http';
import Drawer from '../../../geral/components/ui/Drawer';
import { BotaoAcao, StatusBadge, TabelaPainel } from '../../../geral/components/ui/ReportKit';
import { useAviso } from '../../../geral/components/ui/Aviso';
import { usePreviaServidor } from '../../../producao/lib/usePreviaServidor';
import { pedirMotivoExclusao } from '../../../producao/lib/useMotivoExclusao';
import type { CanalVenda, Transportadora } from '../lib/types';

interface Props {
  refreshToken: number;
}

export function TransportadorasCanaisTab({ refreshToken }: Props) {
  const [subTab, setSubTab] = useState<'transportadoras' | 'canais'>('transportadoras');
  const [transportadoras, setTransportadoras] = useState<Transportadora[]>([]);
  const [canais, setCanais] = useState<CanalVenda[]>([]);
  const [loading, setLoading] = useState(false);
  const [localReload, setLocalReload] = useState(0);

  const [editTransp, setEditTransp] = useState<{
    id?: string;
    nome: string;
    cnpj: string;
    contato: string;
    ativo: boolean;
  } | null>(null);

  const [editCanal, setEditCanal] = useState<{
    id?: string;
    nome: string;
    url: string;
    notes: string;
    ativo: boolean;
  } | null>(null);

  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const [rT, rC] = await Promise.all([
          apiFetch('/vendas/transportadoras'),
          apiFetch('/vendas/canais'),
        ]);
        if (!cancelled) {
          if (rT.ok) setTransportadoras((await rT.json()) || []);
          if (rC.ok) setCanais((await rC.json()) || []);
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [refreshToken, localReload]);

  const saveTransportadora = () => {
    if (!editTransp || !editTransp.nome.trim()) {
      avisar('Informe o nome da transportadora.', 'erro');
      return;
    }
    const isNew = !editTransp.id;
    const nome = editTransp.nome.trim();
    void pedirPrevia({
      url: isNew ? '/vendas/transportadoras' : `/vendas/transportadoras/${editTransp.id}`,
      init: {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome,
          cnpj: editTransp.cnpj.trim() || undefined,
          contato: editTransp.contato.trim() || undefined,
          ativo: editTransp.ativo,
        }),
      },
      titulo: isNew ? `Cadastrar transportadora "${nome}"` : `Atualizar "${nome}"`,
      confirmarRotulo: isNew ? 'Cadastrar' : 'Salvar',
      linhas: () => [
        {
          titulo: nome,
          detalhe: 'Cadastro compartilhado entre Vendas e Expedição',
        },
      ],
      erroPadrao: 'Não foi possível salvar a transportadora.',
      aoConcluir: () => {
        setEditTransp(null);
        setLocalReload((n) => n + 1);
      },
    });
  };

  const removeTransportadora = (t: Transportadora) => {
    pedirMotivoExclusao({
      titulo: `Excluir transportadora "${t.nome}"`,
      alvo: t.nome,
      detalhe: 'Exclusão compartilhada com cópia salva na auditoria.',
      executar: async (motivo) => {
        const res = await apiFetch(
          `/vendas/transportadoras/${t.id}?confirmar=true&motivo=${encodeURIComponent(motivo)}`,
          { method: 'DELETE' },
        );
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          throw new Error(err?.error || err?.erro?.mensagem || 'Não foi possível excluir a transportadora.');
        }
        avisar('Transportadora excluída.', 'sucesso');
        setEditTransp(null);
        setLocalReload((n) => n + 1);
      },
    });
  };

  const saveCanal = () => {
    if (!editCanal || !editCanal.nome.trim()) {
      avisar('Informe o nome do canal de venda.', 'erro');
      return;
    }
    const isNew = !editCanal.id;
    const nome = editCanal.nome.trim();
    void pedirPrevia({
      url: isNew ? '/vendas/canais' : `/vendas/canais/${editCanal.id}`,
      init: {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome,
          url: editCanal.url.trim() || undefined,
          notes: editCanal.notes.trim() || undefined,
          ativo: editCanal.ativo,
        }),
      },
      titulo: isNew ? `Cadastrar canal "${nome}"` : `Atualizar canal "${nome}"`,
      confirmarRotulo: isNew ? 'Cadastrar' : 'Salvar',
      linhas: () => [
        {
          titulo: nome,
          detalhe: 'Canais unificados (ecommerce_platforms / lojas online)',
        },
      ],
      erroPadrao: 'Não foi possível salvar o canal.',
      aoConcluir: () => {
        setEditCanal(null);
        setLocalReload((n) => n + 1);
      },
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setSubTab('transportadoras')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
              subTab === 'transportadoras' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'
            }`}
          >
            <Truck className="h-3.5 w-3.5" />
            Transportadoras ({transportadoras.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('canais')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${
              subTab === 'canais' ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Canais de Venda ({canais.length})
          </button>
        </div>

        {subTab === 'transportadoras' ? (
          <BotaoAcao
            primario
            onClick={() => setEditTransp({ nome: '', cnpj: '', contato: '', ativo: true })}
          >
            <Plus size={14} /> Nova Transportadora
          </BotaoAcao>
        ) : (
          <BotaoAcao
            primario
            onClick={() => setEditCanal({ nome: '', url: '', notes: '', ativo: true })}
          >
            <Plus size={14} /> Novo Canal
          </BotaoAcao>
        )}
      </div>

      {subTab === 'transportadoras' ? (
        <div className="panel-card" style={{ padding: 0 }}>
          {loading && transportadoras.length === 0 ? (
            <p className="p-8 text-center text-sm text-zinc-400">Carregando transportadoras…</p>
          ) : (
            <TabelaPainel>
              <thead>
                <tr>
                  <th>Transportadora</th>
                  <th>CNPJ</th>
                  <th>Contato</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {transportadoras.map((t) => (
                  <tr key={t.id}>
                    <td className="font-bold text-zinc-900">{t.nome}</td>
                    <td className="font-mono text-xs text-zinc-600">{t.cnpj || '—'}</td>
                    <td className="text-xs text-zinc-600">{t.contato || '—'}</td>
                    <td>
                      <StatusBadge variante={t.ativo ? 'saudavel' : 'descontinuado'}>
                        {t.ativo ? 'Ativa' : 'Inativa'}
                      </StatusBadge>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <BotaoAcao
                        onClick={() =>
                          setEditTransp({
                            id: t.id,
                            nome: t.nome,
                            cnpj: t.cnpj || '',
                            contato: t.contato || '',
                            ativo: t.ativo,
                          })
                        }
                      >
                        <Edit3 size={12} /> Editar
                      </BotaoAcao>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TabelaPainel>
          )}
        </div>
      ) : (
        <div className="panel-card" style={{ padding: 0 }}>
          <TabelaPainel>
            <thead>
              <tr>
                <th>Canal / Plataforma</th>
                <th>URL</th>
                <th>Observações</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {canais.map((c) => (
                <tr key={c.id}>
                  <td className="font-bold text-zinc-900">{c.nome}</td>
                  <td className="text-xs text-zinc-600 max-w-[220px] truncate">{c.url || '—'}</td>
                  <td className="text-xs text-zinc-500 max-w-[260px] truncate">{c.notes || '—'}</td>
                  <td>
                    <StatusBadge variante={c.ativo ? 'saudavel' : 'descontinuado'}>
                      {c.ativo ? 'Ativo' : 'Inativo'}
                    </StatusBadge>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <BotaoAcao
                      onClick={() =>
                        setEditCanal({
                          id: c.id,
                          nome: c.nome,
                          url: c.url || '',
                          notes: c.notes || '',
                          ativo: c.ativo,
                        })
                      }
                    >
                      <Edit3 size={12} /> Editar
                    </BotaoAcao>
                  </td>
                </tr>
              ))}
            </tbody>
          </TabelaPainel>
        </div>
      )}

      {editTransp && (
        <Drawer
          isOpen={true}
          onClose={() => setEditTransp(null)}
          title={editTransp.id ? editTransp.nome : 'Nova Transportadora'}
          subtitle="Compartilhada entre Vendas e Expedição"
          size="sm"
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              {editTransp.id ? (
                <button
                  type="button"
                  onClick={() => {
                    const row = transportadoras.find((x) => x.id === editTransp.id);
                    if (row) removeTransportadora(row);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Excluir
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <BotaoAcao onClick={() => setEditTransp(null)}>Cancelar</BotaoAcao>
                <BotaoAcao primario onClick={saveTransportadora}>
                  Salvar (Prévia)
                </BotaoAcao>
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">Nome</label>
              <input
                type="text"
                value={editTransp.nome}
                onChange={(e) => setEditTransp({ ...editTransp, nome: e.target.value })}
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">CNPJ</label>
              <input
                type="text"
                value={editTransp.cnpj}
                onChange={(e) => setEditTransp({ ...editTransp, cnpj: e.target.value })}
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">Contato</label>
              <input
                type="text"
                value={editTransp.contato}
                onChange={(e) => setEditTransp({ ...editTransp, contato: e.target.value })}
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-zinc-200 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={editTransp.ativo}
                onChange={(e) => setEditTransp({ ...editTransp, ativo: e.target.checked })}
                className="h-4 w-4 accent-zinc-900"
              />
              <span className="text-sm font-medium text-zinc-800">Ativa</span>
            </label>
          </div>
        </Drawer>
      )}

      {editCanal && (
        <Drawer
          isOpen={true}
          onClose={() => setEditCanal(null)}
          title={editCanal.id ? editCanal.nome : 'Novo Canal de Venda'}
          subtitle="Unifica canais de marketplace e lojas online"
          size="sm"
          footer={
            <div className="flex w-full items-center justify-end gap-2">
              <BotaoAcao onClick={() => setEditCanal(null)}>Cancelar</BotaoAcao>
              <BotaoAcao primario onClick={saveCanal}>
                Salvar (Prévia)
              </BotaoAcao>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">Nome</label>
              <input
                type="text"
                value={editCanal.nome}
                onChange={(e) => setEditCanal({ ...editCanal, nome: e.target.value })}
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">URL</label>
              <input
                type="text"
                value={editCanal.url}
                onChange={(e) => setEditCanal({ ...editCanal, url: e.target.value })}
                placeholder="https://..."
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">Observações</label>
              <textarea
                rows={3}
                value={editCanal.notes}
                onChange={(e) => setEditCanal({ ...editCanal, notes: e.target.value })}
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
            </div>
            <label className="flex items-center gap-2 rounded-lg border border-zinc-200 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={editCanal.ativo}
                onChange={(e) => setEditCanal({ ...editCanal, ativo: e.target.checked })}
                className="h-4 w-4 accent-zinc-900"
              />
              <span className="text-sm font-medium text-zinc-800">Canal ativo</span>
            </label>
          </div>
        </Drawer>
      )}

      {elementoPrevia}
      {aviso}
    </div>
  );
}
