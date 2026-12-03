/**
 * Expedição E-commerce integrada ao Tiny (via Vendas Online) + pedidos avulsos + Ordens de Vendas.
 *
 * Permissões:
 * - `expedicao_ecommerce` (ou `expedicao`): acesso completo (fila, despacho, novo avulso, cadastros).
 * - `expedicao_separacao`: separação e despacho (fila e-commerce e ordens de vendas).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Settings,
  Truck,
  Upload,
} from 'lucide-react';
import AppLayout, { type SidebarItem } from '../geral/components/layout/AppLayout';
import { useAviso } from '../geral/components/ui/Aviso';
import {
  BotaoAcao,
  FilterBar,
  FiltroSelect,
  ReportHeader,
  ReportTabs,
  StatusBadge,
  TabelaPainel,
} from '../geral/components/ui/ReportKit';
import SeletorColaborador from '../geral/components/ui/SeletorColaborador';
import { getAuthUser } from '../geral/lib/auth';
import { apiFetch, apiJson } from '../geral/lib/http';
import { syncCurrentPageForView } from '../geral/lib/viewLabels';
import { pedirMotivoExclusao } from '../producao/lib/useMotivoExclusao';
import { usePreviaServidor } from '../producao/lib/usePreviaServidor';
import { OrdensSeparacaoPanel } from './OrdensSeparacaoPanel';
import { CadastrosEcomTab, type LookupKind } from './ecommerce/CadastrosEcomTab';
import { type AvulsoDraft, EcomAvulsoDrawer } from './ecommerce/EcomAvulsoDrawer';
import {
  EcomDespachoDrawer,
  expStatusVariante,
  formatDateBr,
} from './ecommerce/EcomDespachoDrawer';
import type {
  FilaEcommercePedido,
  FilaEcommerceResumo,
  LookupItem,
} from './ecommerce/types';

type SideTab = 'fila' | 'separacao' | 'cadastros';
type FilaSubTab = 'a_separar' | 'em_separacao' | 'despachado' | 'todos';

function useExpedicaoPermissions() {
  return useMemo(() => {
    const modules = getAuthUser()?.modules ?? [];
    const canFull = modules.some((m) => ['expedicao_ecommerce', 'expedicao'].includes(m));
    const canSeparacao = canFull || modules.includes('expedicao_separacao');
    return { canFull, canSeparacao };
  }, []);
}

export default function ExpedicaoView({ onBackToHub }: { onBackToHub: () => void }) {
  const { canFull, canSeparacao } = useExpedicaoPermissions();
  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  const [tab, setTab] = useState<SideTab>('fila');
  const [filaStatus, setFilaStatus] = useState<FilaSubTab>('a_separar');
  const [canalFiltro, setCanalFiltro] = useState('todos');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [separadorPadrao, setSeparadorPadrao] = useState('');

  const [pedidos, setPedidos] = useState<FilaEcommercePedido[]>([]);
  const [resumo, setResumo] = useState<FilaEcommerceResumo | null>(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [savingAvulso, setSavingAvulso] = useState(false);

  const [platforms, setPlatforms] = useState<LookupItem[]>([]);
  const [shipping, setShipping] = useState<LookupItem[]>([]);
  const [clients, setClients] = useState<LookupItem[]>([]);

  const [tinyDrawerPedido, setTinyDrawerPedido] = useState<FilaEcommercePedido | null>(null);
  const [avulsoOpen, setAvulsoOpen] = useState(false);
  const [avulsoEditing, setAvulsoEditing] = useState<FilaEcommercePedido | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const labels: Record<SideTab, string> = {
      fila: 'E-commerce',
      separacao: 'Ordens Vendas',
      cadastros: 'Cadastros',
    };
    syncCurrentPageForView('expedicao_ecommerce', labels[tab]);
  }, [tab]);

  const loadLookups = useCallback(async () => {
    try {
      const [p, s, c] = await Promise.all([
        apiJson<LookupItem[]>('/expedicao/lookups/platforms'),
        apiJson<LookupItem[]>('/expedicao/lookups/shipping'),
        apiJson<LookupItem[]>('/expedicao/lookups/clients'),
      ]);
      setPlatforms(Array.isArray(p) ? p : []);
      setShipping(Array.isArray(s) ? s : []);
      setClients(Array.isArray(c) ? c : []);
    } catch {
      // silencioso
    }
  }, []);

  const loadFila = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        status: filaStatus,
        canal: canalFiltro,
        search: debouncedSearch,
      });
      const res = await apiFetch(`/expedicao/ecommerce/fila?${qs.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setPedidos(Array.isArray(data?.pedidos) ? data.pedidos : []);
        setResumo(data?.resumo ?? null);
      }
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao carregar fila do e-commerce.', 'erro');
    } finally {
      setLoading(false);
    }
  }, [avisar, canalFiltro, debouncedSearch, filaStatus]);

  useEffect(() => {
    void loadLookups();
  }, [loadLookups]);

  useEffect(() => {
    if (tab === 'fila') void loadFila();
  }, [tab, loadFila]);

  const despacharTiny = (payload: {
    tinyPedidoId: number;
    status: 'Pendente' | 'Em Separação' | 'Despachado';
    quemSeparou: string | null;
    transportadora: string | null;
    codigoRastreio: string | null;
    volumes: number | null;
    observacoes: string | null;
  }) => {
    void pedirPrevia({
      url: `/expedicao/ecommerce/tiny/${payload.tinyPedidoId}/despachar`,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      titulo: `${payload.status} · Pedido Tiny #${payload.tinyPedidoId}`,
      confirmarRotulo: 'Confirmar atualização',
      linhas: (d) => {
        const r = d?.resultado ?? d ?? {};
        return [
          {
            titulo: 'Pedido / Canal',
            detalhe: `#${r.numero ?? payload.tinyPedidoId} · ${r.canal ?? ''} · ${r.cliente ?? ''}`,
          },
          {
            titulo: 'Separação',
            detalhe: `${r.statusAntes ?? '—'} → ${r.statusDepois ?? payload.status}${r.quemSeparou ? ` · Separou: ${r.quemSeparou}` : ''}`,
          },
          {
            titulo: 'Tiny e Estoque',
            detalhe: r.aviso || 'Controle interno da Expedição (sem alterar Tiny nem estoque).',
          },
        ];
      },
      erroPadrao: 'Não foi possível atualizar a separação do pedido.',
      aoConcluir: () => {
        setTinyDrawerPedido(null);
        void loadFila();
      },
    });
  };

  const abrirPedido = (p: FilaEcommercePedido) => {
    if (p.origem === 'tiny') {
      setTinyDrawerPedido(p);
    } else if (canFull) {
      setAvulsoEditing(p);
      setAvulsoOpen(true);
    }
  };

  const marcarDespachadoRapido = async (p: FilaEcommercePedido) => {
    if (p.origem === 'tiny' && p.tinyPedidoId) {
      despacharTiny({
        tinyPedidoId: p.tinyPedidoId,
        status: 'Despachado',
        quemSeparou: separadorPadrao.trim() || p.quemSeparou || null,
        transportadora: p.transportadora || null,
        codigoRastreio: p.codigoRastreio || null,
        volumes: p.volumes || 1,
        observacoes: p.observacoes || null,
      });
      return;
    }
    try {
      await apiJson(`/expedicao/ecommerce/${p.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'Enviado',
          quemSeparou: separadorPadrao.trim() || p.quemSeparou || null,
        }),
      });
      avisar('Pedido avulso marcado como despachado.', 'sucesso');
      await loadFila();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Falha ao atualizar pedido avulso.', 'erro');
    }
  };

  const salvarAvulso = async (id: string | null, draft: AvulsoDraft) => {
    setSavingAvulso(true);
    try {
      const body = {
        dataEmissao: new Date(`${draft.dataEmissao}T12:00:00.000Z`).toISOString(),
        numeroNf: draft.numeroNf.trim(),
        nomeCliente: draft.nomeCliente.trim(),
        observacoes: draft.observacoes.trim() || null,
        plataforma: draft.plataforma.trim() || 'Ecommerce',
        plataformaEnvio: draft.plataformaEnvio.trim() || 'Total Express',
        status: draft.status,
        quemSeparou: draft.quemSeparou.trim() || null,
        pagamentoOk: true,
        freteOk: true,
      };
      await apiJson(id ? `/expedicao/ecommerce/${id}` : '/expedicao/ecommerce', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setAvulsoOpen(false);
      avisar(id ? 'Pedido avulso atualizado.' : 'Pedido avulso registrado.', 'sucesso');
      await loadFila();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Falha ao salvar pedido avulso.', 'erro');
    } finally {
      setSavingAvulso(false);
    }
  };

  const excluirAvulso = (id: string) => {
    pedirMotivoExclusao({
      titulo: 'Excluir pedido avulso',
      alvo: 'Pedido manual de e-commerce',
      confirmarRotulo: 'OK, excluir',
      executar: async (motivo) => {
        await apiJson(`/expedicao/ecommerce/${id}?motivo=${encodeURIComponent(motivo)}`, {
          method: 'DELETE',
        });
        setAvulsoOpen(false);
        avisar('Pedido avulso removido.', 'sucesso');
        await loadFila();
      },
    });
  };

  const importarExcel = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiJson<{ imported: number; updated: number }>('/expedicao/ecommerce/import', {
        method: 'POST',
        body: fd,
      });
      avisar(
        `Planilha importada: ${res.imported ?? 0} novo(s), ${res.updated ?? 0} atualizado(s).`,
        'sucesso',
      );
      await loadFila();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Falha ao importar planilha.', 'erro');
    } finally {
      setImporting(false);
    }
  };

  const lookupPath = (kind: LookupKind) => `/expedicao/lookups/${kind}`;

  const addLookup = async (kind: LookupKind, nome: string) => {
    try {
      await apiJson(lookupPath(kind), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome }),
      });
      await loadLookups();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Falha ao cadastrar.', 'erro');
    }
  };

  const toggleLookup = async (kind: LookupKind, item: LookupItem) => {
    try {
      await apiJson(`${lookupPath(kind)}/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ativo: !item.ativo }),
      });
      await loadLookups();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Falha ao atualizar cadastro.', 'erro');
    }
  };

  const removeLookup = (kind: LookupKind, id: string) => {
    pedirMotivoExclusao({
      titulo: 'Remover cadastro',
      alvo: 'Cadastro de apoio da expedição',
      confirmarRotulo: 'OK, remover',
      executar: async (motivo) => {
        await apiJson(`${lookupPath(kind)}/${id}?motivo=${encodeURIComponent(motivo)}`, {
          method: 'DELETE',
        });
        await loadLookups();
      },
    });
  };

  const sidebarItems = useMemo<SidebarItem[]>(() => {
    return [
      ...(canSeparacao ? [{ id: 'fila', label: 'E-commerce', icon: Truck }] : []),
      ...(canSeparacao ? [{ id: 'separacao', label: 'Ordens Vendas', icon: Package }] : []),
      ...(canFull ? [{ id: 'cadastros', label: 'Cadastros', icon: Settings }] : []),
    ];
  }, [canFull, canSeparacao]);

  const opcoesCanal = useMemo(
    () => [
      { valor: 'todos', rotulo: 'Todos os canais' },
      ...(resumo?.canais ?? []).map((c) => ({ valor: c, rotulo: c })),
    ],
    [resumo],
  );

  const resumoItensTexto = (p: FilaEcommercePedido) => {
    if (!p.itens || p.itens.length === 0) return 'Sem itens detalhados';
    const first = p.itens[0];
    const cod = first.codigoNexus || first.skuTiny || '';
    const extra = p.itens.length > 1 ? ` +${p.itens.length - 1}` : '';
    return `${cod ? `${cod} · ` : ''}${first.quantidade} un${extra}`;
  };

  const primeiroEndereco = (p: FilaEcommercePedido) => {
    for (const it of p.itens) {
      if (it.enderecoGalpao) return it.enderecoGalpao;
      for (const c of it.kitComponentes) {
        if (c.enderecoGalpao) return c.enderecoGalpao;
      }
    }
    return null;
  };

  return (
    <AppLayout
      moduleTitle="Expedição · E-commerce"
      onBackToHub={onBackToHub}
      sidebarItems={sidebarItems}
      activeTab={tab}
      onTabChange={(id) => setTab(id as SideTab)}
    >
      <div className="text-left">
        <ReportHeader
          titulo={
            tab === 'fila'
              ? 'Expedição · Separação E-commerce'
              : tab === 'separacao'
                ? 'Expedição · Ordens de Separação (Vendas)'
                : 'Expedição · Cadastros de Apoio'
          }
          subtitulo={
            tab === 'fila'
              ? 'Pedidos automáticos do Tiny (Realce) + pedidos avulsos · Controle operacional sem alterar estoque'
              : undefined
          }
          acoes={
            tab === 'fila' ? (
              <div className="flex flex-wrap gap-2">
                {canFull && (
                  <label className="tab-btn max-sm:min-h-[44px] flex items-center gap-1.5 px-2.5 py-1.5 text-xs cursor-pointer">
                    <Upload size={13} />
                    <span>{importing ? 'Importando…' : 'Excel'}</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls"
                      className="hidden"
                      disabled={importing}
                      onChange={(e) => void importarExcel(e.target.files?.[0] ?? null)}
                    />
                  </label>
                )}
                <BotaoAcao
                  className="max-sm:min-h-[44px]"
                  onClick={() => void loadFila()}
                  disabled={loading}
                >
                  <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Atualizar
                </BotaoAcao>
                {canFull && (
                  <BotaoAcao
                    primario
                    className="max-sm:min-h-[44px]"
                    onClick={() => {
                      setAvulsoEditing(null);
                      setAvulsoOpen(true);
                    }}
                  >
                    <Plus size={13} /> Novo avulso
                  </BotaoAcao>
                )}
              </div>
            ) : undefined
          }
        />

        {tab === 'fila' && canSeparacao && (
          <div className="space-y-3">
            <ReportTabs
              ativa={filaStatus}
              onChange={(id) => setFilaStatus(id as FilaSubTab)}
              abas={[
                { id: 'a_separar', label: 'A Separar', contagem: resumo?.aSeparar },
                { id: 'em_separacao', label: 'Em Separação', contagem: resumo?.emSeparacao },
                { id: 'despachado', label: 'Despachados', contagem: resumo?.despachados },
                { id: 'todos', label: 'Todos', contagem: resumo?.todos },
              ]}
            />

            <FilterBar
              busca={search}
              onBusca={setSearch}
              placeholder="Buscar pedido Tiny, loja, NF, cliente, rastreio ou SKU…"
            >
              <FiltroSelect value={canalFiltro} onChange={setCanalFiltro} opcoes={opcoesCanal} />
              <div className="w-full sm:w-48">
                <SeletorColaborador
                  setor="exp"
                  value={separadorPadrao}
                  onChange={setSeparadorPadrao}
                  placeholder="Separador ativo…"
                  className="select-filter w-full text-base md:text-xs py-1.5"
                />
              </div>
            </FilterBar>

            <div className="hidden md:block">
              <TabelaPainel>
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Pedido / NF</th>
                    <th>Canal</th>
                    <th>Cliente</th>
                    <th>Itens / Endereço</th>
                    <th>Envio / Rastreio</th>
                    <th>Expedição</th>
                    <th style={{ textAlign: 'right' }}>Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && pedidos.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-8 text-zinc-500">
                        Carregando fila do e-commerce…
                      </td>
                    </tr>
                  ) : pedidos.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-8 text-zinc-500">
                        Nenhum pedido neste filtro.
                      </td>
                    </tr>
                  ) : (
                    pedidos.map((p) => {
                      const end = primeiroEndereco(p);
                      return (
                        <tr
                          key={`${p.origem}:${p.id}`}
                          className="cursor-pointer"
                          onClick={() => abrirPedido(p)}
                        >
                          <td>{formatDateBr(p.dataPedido)}</td>
                          <td>
                            <div className="codigo-cell text-zinc-900">
                              {p.origem === 'tiny'
                                ? `#${p.numeroPedido ?? p.tinyPedidoId}`
                                : `Avulso`}
                              {p.nfNumero ? ` · NF ${p.nfNumero}` : ''}
                            </div>
                            {p.numeroLoja && (
                              <div className="text-[11px] text-zinc-500">{p.numeroLoja}</div>
                            )}
                          </td>
                          <td>
                            <div className="font-semibold text-zinc-900">{p.canal}</div>
                            {p.origem === 'manual' && (
                              <StatusBadge variante="descontinuado">Avulso</StatusBadge>
                            )}
                          </td>
                          <td className="max-w-[180px] truncate" title={p.clienteNome}>
                            {p.clienteNome}
                          </td>
                          <td>
                            <div className="text-xs text-zinc-800">{resumoItensTexto(p)}</div>
                            {end && (
                              <div className="text-[11px] text-zinc-500 inline-flex items-center gap-1">
                                <MapPin size={10} /> {end}
                              </div>
                            )}
                          </td>
                          <td className="text-[11px] text-zinc-600">
                            <div>{p.transportadora || '—'}</div>
                            {p.codigoRastreio && (
                              <div className="font-mono text-zinc-800">{p.codigoRastreio}</div>
                            )}
                          </td>
                          <td>
                            <StatusBadge variante={expStatusVariante(p.statusExpedicao)}>
                              {p.statusExpedicao}
                            </StatusBadge>
                            {p.quemSeparou && (
                              <div className="text-[11px] text-zinc-500 mt-0.5">
                                {p.quemSeparou}
                              </div>
                            )}
                          </td>
                          <td
                            style={{ textAlign: 'right' }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {p.statusExpedicao !== 'Despachado' &&
                              p.statusExpedicao !== 'Cancelado' && (
                                <div className="inline-flex justify-end">
                                  <BotaoAcao
                                    primario
                                    title="Marcar como despachado"
                                    onClick={() => void marcarDespachadoRapido(p)}
                                  >
                                    <Check size={13} /> Despachar
                                  </BotaoAcao>
                                </div>
                              )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </TabelaPainel>
            </div>

            <div className="md:hidden space-y-2">
              {pedidos.length === 0 ? (
                <div className="panel-card p-6 text-center text-xs text-zinc-500">
                  {loading ? 'Carregando fila…' : 'Nenhum pedido neste filtro.'}
                </div>
              ) : (
                pedidos.map((p) => {
                  const end = primeiroEndereco(p);
                  return (
                    <div
                      key={`${p.origem}:${p.id}`}
                      className="panel-card p-3 text-xs space-y-2"
                    >
                      <button
                        type="button"
                        onClick={() => abrirPedido(p)}
                        className="w-full text-left space-y-1 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold font-mono text-zinc-900">
                            {p.origem === 'tiny' ? `#${p.numeroPedido ?? p.tinyPedidoId}` : 'Avulso'} ·{' '}
                            {p.canal}
                          </span>
                          <StatusBadge variante={expStatusVariante(p.statusExpedicao)}>
                            {p.statusExpedicao}
                          </StatusBadge>
                        </div>
                        <div className="font-semibold text-zinc-800 truncate">{p.clienteNome}</div>
                        <div className="text-[11px] text-zinc-600 flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>{formatDateBr(p.dataPedido)}</span>
                          {p.nfNumero && <span>· NF {p.nfNumero}</span>}
                          <span>· {resumoItensTexto(p)}</span>
                        </div>
                        {end && (
                          <div className="text-[11px] text-zinc-700 inline-flex items-center gap-1">
                            <MapPin size={11} /> {end}
                          </div>
                        )}
                      </button>

                      {p.statusExpedicao !== 'Despachado' &&
                        p.statusExpedicao !== 'Cancelado' && (
                          <div className="pt-1 border-t border-zinc-100 flex gap-2">
                            <BotaoAcao
                              className="flex-1 justify-center min-h-[44px]"
                              onClick={() => abrirPedido(p)}
                            >
                              Conferir
                            </BotaoAcao>
                            <BotaoAcao
                              primario
                              className="flex-1 justify-center min-h-[44px]"
                              onClick={() => void marcarDespachadoRapido(p)}
                            >
                              <Check size={13} /> Despachar
                            </BotaoAcao>
                          </div>
                        )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {tab === 'separacao' && canSeparacao && <OrdensSeparacaoPanel />}

        {tab === 'cadastros' && canFull && (
          <CadastrosEcomTab
            platforms={platforms}
            shipping={shipping}
            clients={clients}
            onAdd={addLookup}
            onToggle={toggleLookup}
            onRemove={removeLookup}
          />
        )}
      </div>

      <EcomDespachoDrawer
        pedido={tinyDrawerPedido}
        transportadoras={shipping}
        separadorPadrao={separadorPadrao}
        onClose={() => setTinyDrawerPedido(null)}
        onSalvar={despacharTiny}
      />

      <EcomAvulsoDrawer
        isOpen={avulsoOpen}
        editingPedido={avulsoEditing}
        platforms={platforms}
        shipping={shipping}
        clients={clients}
        saving={savingAvulso}
        onClose={() => setAvulsoOpen(false)}
        onSave={salvarAvulso}
        onDelete={excluirAvulso}
      />

      {elementoPrevia}
      {aviso}
    </AppLayout>
  );
}
