import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Edit3, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../../../geral/lib/http';
import { cn } from '../../../geral/lib/utils';
import Drawer from '../../../geral/components/ui/Drawer';
import { BotaoAcao, FilterBar, FiltroSelect, StatusBadge, TabelaPainel } from '../../../geral/components/ui/ReportKit';
import { useAviso } from '../../../geral/components/ui/Aviso';
import { usePreviaServidor } from '../../../producao/lib/usePreviaServidor';
import { pedirMotivoExclusao } from '../../../producao/lib/useMotivoExclusao';
import type { ClientePerfil, SalesCliente, SalesOrder } from '../lib/types';
import {
  STATUS_FILTER_CHIPS,
  formatSalesCurrency,
  formatSalesDate,
  salesOrderKey,
  salesOrderStatusLabel,
  salesOrderStatusVariante,
} from '../lib/salesStatusUi';
import { JanelaSelect } from './JanelaSelect';

interface ClientesTabProps {
  daysLimit: number;
  onDaysLimitChange: (days: number) => void;
  onOpenOrder: (nPedido: number, dPedido: string) => void;
  refreshToken: number;
}

const PERFIL_LABEL: Record<ClientePerfil, string> = {
  padrao: 'Padrão',
  atacadista: 'Atacadista',
  distribuidor: 'Distribuidor',
  ecommerce: 'E-commerce',
};

const PERFIL_VARIANTE: Record<ClientePerfil, 'descontinuado' | 'apoio' | 'montar' | 'saudavel'> = {
  padrao: 'descontinuado',
  atacadista: 'apoio',
  distribuidor: 'montar',
  ecommerce: 'saudavel',
};

interface ClienteFormState {
  isNew: boolean;
  origem: 'erp' | 'nexus';
  codigo: string;
  nome: string;
  nomeFantasia: string;
  cpfCnpj: string;
  parentId: string;
  perfil: ClientePerfil;
  cidade: string;
  uf: string;
  contato: string;
  ativo: boolean;
}

export function ClientesTab({
  daysLimit,
  onDaysLimitChange,
  onOpenOrder,
  refreshToken,
}: ClientesTabProps) {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [perfilFilter, setPerfilFilter] = useState('todos');
  const [clientes, setClientes] = useState<SalesCliente[]>([]);
  const [loading, setLoading] = useState(false);
  const [localReload, setLocalReload] = useState(0);
  const [selected, setSelected] = useState<SalesCliente | null>(null);
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [editing, setEditing] = useState<ClienteFormState | null>(null);

  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          search: debouncedSearch,
          days: String(daysLimit),
          perfil: perfilFilter,
        });
        const res = await apiFetch(`/vendas/clientes?${qs.toString()}`);
        if (res.ok && !cancelled) {
          const lista: SalesCliente[] = (await res.json()) || [];
          setClientes(lista);
          setSelected((prev) =>
            prev ? lista.find((item) => item.codigo === prev.codigo) ?? null : null,
          );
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
  }, [debouncedSearch, perfilFilter, daysLimit, refreshToken, localReload]);

  useEffect(() => {
    if (!selected) {
      setOrders([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setOrdersLoading(true);
      try {
        const res = await apiFetch(
          `/vendas/clientes/${encodeURIComponent(selected.codigo)}/pedidos?status=${statusFilter}&days=${daysLimit}`,
        );
        if (res.ok && !cancelled) {
          setOrders((await res.json()) || []);
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (!cancelled) setOrdersLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [selected, statusFilter, daysLimit, refreshToken]);

  const matrizOptions = useMemo(
    () => clientes.filter((c) => !editing || c.codigo !== editing.codigo),
    [clientes, editing],
  );

  const openNewCliente = () => {
    setEditing({
      isNew: true,
      origem: 'nexus',
      codigo: '',
      nome: '',
      nomeFantasia: '',
      cpfCnpj: '',
      parentId: '',
      perfil: 'padrao',
      cidade: '',
      uf: '',
      contato: '',
      ativo: true,
    });
  };

  const openEditCliente = (c: SalesCliente) => {
    setEditing({
      isNew: false,
      origem: c.origem ?? 'erp',
      codigo: c.codigo,
      nome: c.nome ?? c.c_nome ?? '',
      nomeFantasia: c.nomeFantasia ?? '',
      cpfCnpj: c.cpfCnpj ?? '',
      parentId: c.parentId ?? '',
      perfil: c.perfil ?? 'padrao',
      cidade: c.cidade ?? '',
      uf: c.uf ?? '',
      contato: c.contato ?? '',
      ativo: c.ativo ?? true,
    });
  };

  const handleSaveCliente = () => {
    if (!editing) return;
    if (!editing.nome.trim()) {
      avisar('Informe o nome / razão social do cliente.', 'erro');
      return;
    }

    if (editing.isNew) {
      void pedirPrevia({
        url: '/vendas/clientes',
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            codigo: editing.codigo.trim() || undefined,
            nome: editing.nome.trim(),
            nomeFantasia: editing.nomeFantasia.trim() || undefined,
            cpfCnpj: editing.cpfCnpj.trim() || undefined,
            parentId: editing.parentId.trim() || undefined,
            perfil: editing.perfil,
            cidade: editing.cidade.trim() || undefined,
            uf: editing.uf.trim() || undefined,
            contato: editing.contato.trim() || undefined,
          }),
        },
        titulo: `Cadastrar cliente "${editing.nome.trim()}" no Nexus`,
        confirmarRotulo: 'Cadastrar cliente',
        linhas: (d) => [
          {
            titulo: 'Novo cliente (origem: nexus)',
            detalhe: `${d?.resultado?.depois?.nome || editing.nome} — perfil ${PERFIL_LABEL[editing.perfil]}`,
          },
        ],
        erroPadrao: 'Não foi possível cadastrar o cliente.',
        aoConcluir: () => {
          setEditing(null);
          setLocalReload((n) => n + 1);
        },
      });
      return;
    }

    const payload: Record<string, unknown> = {
      nomeFantasia: editing.nomeFantasia.trim(),
      cpfCnpj: editing.cpfCnpj.trim(),
      parentId: editing.parentId.trim(),
      perfil: editing.perfil,
      cidade: editing.cidade.trim(),
      uf: editing.uf.trim(),
      contato: editing.contato.trim(),
      ativo: editing.ativo,
    };
    if (editing.origem === 'nexus') {
      payload.nome = editing.nome.trim();
    }

    void pedirPrevia({
      url: `/vendas/clientes/${encodeURIComponent(editing.codigo)}`,
      init: {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      titulo: `Atualizar cliente ${editing.codigo}`,
      confirmarRotulo: 'Salvar alterações',
      linhas: (d) => [
        {
          titulo: editing.nome,
          detalhe: `Perfil: ${PERFIL_LABEL[(d?.resultado?.antes?.perfil as ClientePerfil) || 'padrao']} → ${PERFIL_LABEL[editing.perfil]}`,
        },
      ],
      erroPadrao: 'Não foi possível atualizar o cliente.',
      aoConcluir: () => {
        setEditing(null);
        setLocalReload((n) => n + 1);
      },
    });
  };

  const handleDeleteCliente = () => {
    if (!editing || editing.isNew || editing.origem !== 'nexus') return;
    pedirMotivoExclusao({
      titulo: `Excluir cliente Nexus "${editing.nome}"`,
      alvo: `${editing.codigo} — ${editing.nome}`,
      detalhe: 'Exclusão permanente com cópia salva na auditoria.',
      executar: async (motivo) => {
        const res = await apiFetch(
          `/vendas/clientes/${encodeURIComponent(editing.codigo)}?confirmar=true&motivo=${encodeURIComponent(motivo)}`,
          { method: 'DELETE' },
        );
        if (!res.ok) {
          const err = await res.json().catch(() => null);
          throw new Error(err?.error || err?.erro?.mensagem || 'Não foi possível excluir o cliente.');
        }
        avisar('Cliente Nexus excluído.', 'sucesso');
        setEditing(null);
        setSelected(null);
        setLocalReload((n) => n + 1);
      },
    });
  };

  return (
    <div>
      <FilterBar busca={search} onBusca={setSearch} placeholder="Nome, código ou CPF/CNPJ…">
        <FiltroSelect
          value={perfilFilter}
          onChange={setPerfilFilter}
          opcoes={[
            { valor: 'todos', rotulo: 'Todos os perfis' },
            { valor: 'padrao', rotulo: 'Padrão' },
            { valor: 'atacadista', rotulo: 'Atacadista' },
            { valor: 'distribuidor', rotulo: 'Distribuidor' },
            { valor: 'ecommerce', rotulo: 'E-commerce' },
          ]}
        />
        <JanelaSelect dias={daysLimit} onChange={onDaysLimitChange} />
        <BotaoAcao primario onClick={openNewCliente}>
          <Plus size={14} /> Novo Cliente
        </BotaoAcao>
      </FilterBar>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-3 min-h-[480px]">
        <div className="lg:col-span-2 panel-card flex flex-col overflow-hidden" style={{ padding: 0 }}>
          <div className="flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-16">
                <RefreshCw className="h-6 w-6 animate-spin text-zinc-400" />
              </div>
            ) : clientes.length === 0 ? (
              <div className="text-center py-16 text-sm text-zinc-400">
                <Users className="h-8 w-8 mx-auto mb-2 opacity-40" />
                Nenhum cliente encontrado.
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100">
                {clientes.map((c) => {
                  const perfil = (c.perfil || 'padrao') as ClientePerfil;
                  return (
                    <li key={c.codigo}>
                      <button
                        type="button"
                        onClick={() => setSelected(c)}
                        className={cn(
                          'w-full text-left px-4 py-3 hover:bg-zinc-50 cursor-pointer transition-colors',
                          selected?.codigo === c.codigo && 'bg-zinc-100',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-bold text-sm text-zinc-900 line-clamp-1">
                            {c.nome || c.c_nome || `Cliente ${c.codigo}`}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {c.origem === 'nexus' && (
                              <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[11px] font-bold uppercase text-white">
                                Nexus
                              </span>
                            )}
                            {perfil !== 'padrao' && (
                              <StatusBadge variante={PERFIL_VARIANTE[perfil]}>
                                {PERFIL_LABEL[perfil]}
                              </StatusBadge>
                            )}
                          </div>
                        </div>
                        <span className="flex flex-wrap justify-between gap-2 mt-1 text-[11px] text-zinc-500">
                          <span className="font-mono">
                            {c.codigo}
                            {c.cidade ? ` · ${c.cidade}${c.uf ? `/${c.uf}` : ''}` : ''}
                          </span>
                          <span>
                            <strong>{c.pedidos_abertos}</strong> abertos · {c.pedidos_total} total
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="lg:col-span-3 panel-card flex flex-col overflow-hidden" style={{ padding: 0 }}>
          {!selected ? (
            <div className="flex-1 flex items-center justify-center text-sm text-zinc-400 p-8 text-center">
              Selecione um cliente para ver cadastro, pedidos e histórico.
            </div>
          ) : (
            <>
              <div className="p-4 border-b border-zinc-100 flex items-start justify-between gap-3 flex-wrap">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-extrabold text-zinc-900 text-sm">
                      {selected.nome || selected.c_nome}
                    </h3>
                    <StatusBadge variante={PERFIL_VARIANTE[(selected.perfil || 'padrao') as ClientePerfil]}>
                      {PERFIL_LABEL[(selected.perfil || 'padrao') as ClientePerfil]}
                    </StatusBadge>
                    {selected.origem === 'nexus' && (
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[11px] font-bold uppercase text-white">
                        Nexus
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-mono">
                    Código {selected.codigo}
                    {selected.cpfCnpj ? ` · ${selected.cpfCnpj}` : ''}
                    {selected.cidade ? ` · ${selected.cidade}${selected.uf ? `/${selected.uf}` : ''}` : ''}
                    {` · abertos ${formatSalesCurrency(selected.valor_abertos)}`}
                  </p>
                  {selected.parentNome && (
                    <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                      <Building2 className="h-3 w-3" /> Matriz: {selected.parentNome}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <BotaoAcao onClick={() => openEditCliente(selected)}>
                    <Edit3 size={13} /> Editar cadastro
                  </BotaoAcao>
                  <FiltroSelect
                    value={statusFilter}
                    onChange={setStatusFilter}
                    opcoes={STATUS_FILTER_CHIPS.map((c) => ({ valor: c.id, rotulo: c.label }))}
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto">
                {ordersLoading ? (
                  <div className="flex justify-center py-16">
                    <RefreshCw className="h-6 w-6 animate-spin text-zinc-400" />
                  </div>
                ) : orders.length === 0 ? (
                  <p className="text-center text-sm text-zinc-400 py-16">Nenhum pedido neste filtro.</p>
                ) : (
                  <TabelaPainel>
                    <thead>
                      <tr>
                        <th>Pedido</th>
                        <th>Status</th>
                        <th style={{ textAlign: 'right' }}>Valor</th>
                        <th style={{ textAlign: 'right' }}>Residual</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map((o) => (
                        <tr
                          key={salesOrderKey(o.n_pedido, o.d_pedido)}
                          onClick={() => onOpenOrder(o.n_pedido, o.d_pedido)}
                          style={{ cursor: 'pointer' }}
                        >
                          <td>
                            <strong>#{o.n_pedido}</strong>
                            <span className="block text-[11px] text-zinc-400">{formatSalesDate(o.d_pedido)}</span>
                          </td>
                          <td>
                            <StatusBadge variante={salesOrderStatusVariante(o.c_status)}>
                              {salesOrderStatusLabel(o.c_status)}
                            </StatusBadge>
                          </td>
                          <td style={{ textAlign: 'right' }}>{formatSalesCurrency(o.n_valor_tot)}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>
                            {(o.residual_un ?? 0).toLocaleString('pt-BR')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </TabelaPainel>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {editing && (
        <Drawer
          isOpen={true}
          onClose={() => setEditing(null)}
          title={editing.isNew ? 'Novo Cliente (Nexus)' : editing.nome || editing.codigo}
          subtitle={editing.isNew ? 'Cadastro próprio independente do DGI' : `Código: ${editing.codigo}`}
          badge={
            <span
              className={cn(
                'rounded px-2 py-0.5 text-[11px] font-bold uppercase',
                editing.origem === 'nexus' ? 'bg-zinc-900 text-white' : 'bg-zinc-200 text-zinc-700',
              )}
            >
              {editing.origem === 'nexus' ? 'Cadastro Nexus' : 'Origem ERP'}
            </span>
          }
          size="md"
          footer={
            <div className="flex w-full items-center justify-between gap-2">
              {!editing.isNew && editing.origem === 'nexus' ? (
                <button
                  type="button"
                  onClick={handleDeleteCliente}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Excluir
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <BotaoAcao onClick={() => setEditing(null)}>Cancelar</BotaoAcao>
                <BotaoAcao primario onClick={handleSaveCliente}>
                  {editing.isNew ? 'Cadastrar (Prévia)' : 'Salvar (Prévia)'}
                </BotaoAcao>
              </div>
            </div>
          }
        >
          <div className="space-y-4">
            {editing.isNew && (
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Código (opcional — em branco gera NX-…)
                </label>
                <input
                  type="text"
                  value={editing.codigo}
                  onChange={(e) => setEditing({ ...editing, codigo: e.target.value })}
                  placeholder="Ex: NX-100001"
                  className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-500 focus:bg-white"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                Razão Social / Nome
              </label>
              <input
                type="text"
                value={editing.nome}
                disabled={editing.origem !== 'nexus'}
                onChange={(e) => setEditing({ ...editing, nome: e.target.value })}
                className={cn(
                  'w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none',
                  editing.origem !== 'nexus' ? 'bg-zinc-100 text-zinc-500 cursor-not-allowed' : 'bg-white focus:border-zinc-500',
                )}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Nome Fantasia
                </label>
                <input
                  type="text"
                  value={editing.nomeFantasia}
                  onChange={(e) => setEditing({ ...editing, nomeFantasia: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  CPF / CNPJ
                </label>
                <input
                  type="text"
                  value={editing.cpfCnpj}
                  onChange={(e) => setEditing({ ...editing, cpfCnpj: e.target.value })}
                  placeholder="00.000.000/0001-00"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Perfil Comercial
                </label>
                <select
                  value={editing.perfil}
                  onChange={(e) => setEditing({ ...editing, perfil: e.target.value as ClientePerfil })}
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500"
                >
                  <option value="padrao">Padrão</option>
                  <option value="atacadista">Atacadista</option>
                  <option value="distribuidor">Distribuidor</option>
                  <option value="ecommerce">E-commerce</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Cliente Matriz (opcional)
                </label>
                <select
                  value={editing.parentId}
                  onChange={(e) => setEditing({ ...editing, parentId: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-500"
                >
                  <option value="">Sem vínculo de matriz</option>
                  {matrizOptions.map((m) => (
                    <option key={m.codigo} value={m.codigo}>
                      {m.nome || m.c_nome} ({m.codigo})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  Cidade
                </label>
                <input
                  type="text"
                  value={editing.cidade}
                  onChange={(e) => setEditing({ ...editing, cidade: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                  UF
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={editing.uf}
                  onChange={(e) => setEditing({ ...editing, uf: e.target.value.toUpperCase() })}
                  placeholder="BA"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm uppercase font-mono outline-none focus:border-zinc-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-zinc-500 mb-1">
                Contato (telefone / e-mail)
              </label>
              <input
                type="text"
                value={editing.contato}
                onChange={(e) => setEditing({ ...editing, contato: e.target.value })}
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-500"
              />
            </div>

            {!editing.isNew && (
              <label className="flex items-center gap-2 rounded-lg border border-zinc-200 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.ativo}
                  onChange={(e) => setEditing({ ...editing, ativo: e.target.checked })}
                  className="h-4 w-4 rounded accent-zinc-900"
                />
                <span className="text-sm font-medium text-zinc-800">Cadastro ativo</span>
              </label>
            )}
          </div>
        </Drawer>
      )}
      {elementoPrevia}
      {aviso}
    </div>
  );
}
