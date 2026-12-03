import React, { useCallback, useEffect, useState } from 'react';
import { PackageCheck, RefreshCw, Search, Truck } from 'lucide-react';
import { apiJson } from '../geral/lib/http';
import { useAviso } from '../geral/components/ui/Aviso';
import Drawer from '../geral/components/ui/Drawer';
import { StatusBadge } from '../geral/components/ui/ReportKit';
import SeletorColaborador from '../geral/components/ui/SeletorColaborador';
import { usePreviaServidor } from '../producao/lib/usePreviaServidor';
import {
  formatSalesDate,
  origemPedidoLabel,
  salesOrderStatusLabel,
  salesOrderStatusVariante,
} from '../vendas/vendas_geral/lib/salesStatusUi';

export interface OrdemSeparacaoItem {
  codigo: string;
  descricao: string;
  solicitado: number;
  faturado: number;
  residual: number;
  estoque: number;
  lote: string | null;
}

export interface OrdemSeparacao {
  id: number;
  nPedido: number;
  dPedido: string;
  origem: string;
  statusNexus: string;
  clienteNome: string;
  clienteCodigo: string | null;
  notaFiscal: number;
  previsao: string | null;
  observacoes: string | null;
  transportadora: string | null;
  codigoRastreio: string | null;
  volumes: number | null;
  separadoPor: string | null;
  despachadoEm: string | null;
  despachadoPor: string | null;
  residualTotal: number;
  itens: OrdemSeparacaoItem[];
}

interface TransportadoraOpt {
  id: string;
  nome: string;
  ativa: boolean;
}

export function OrdensSeparacaoPanel() {
  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  const [ordens, setOrdens] = useState<OrdemSeparacao[]>([]);
  const [transportadoras, setTransportadoras] = useState<TransportadoraOpt[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFiltro, setStatusFiltro] = useState('pendentes');
  const [search, setSearch] = useState('');

  const [selecionada, setSelecionada] = useState<OrdemSeparacao | null>(null);
  const [transp, setTransp] = useState('');
  const [rastreio, setRastreio] = useState('');
  const [volumes, setVolumes] = useState('1');
  const [separador, setSeparador] = useState('');
  const [nfInput, setNfInput] = useState('');

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFiltro) qs.set('status', statusFiltro);
      if (search.trim()) qs.set('search', search.trim());
      const [lista, transpList] = await Promise.all([
        apiJson<OrdemSeparacao[]>(`/expedicao/ordens-separacao?${qs.toString()}`),
        apiJson<TransportadoraOpt[]>('/vendas/transportadoras').catch(() => []),
      ]);
      setOrdens(Array.isArray(lista) ? lista : []);
      setTransportadoras(Array.isArray(transpList) ? transpList.filter((t) => t.ativa !== false) : []);
    } catch (e) {
      console.error(e);
      setOrdens([]);
    } finally {
      setLoading(false);
    }
  }, [statusFiltro, search]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const abrirDespacho = (ordem: OrdemSeparacao) => {
    setSelecionada(ordem);
    setTransp(ordem.transportadora || transportadoras[0]?.nome || '');
    setRastreio(ordem.codigoRastreio || '');
    setVolumes(String(ordem.volumes && ordem.volumes > 0 ? ordem.volumes : 1));
    setSeparador(ordem.separadoPor || '');
    setNfInput(ordem.notaFiscal > 0 ? String(ordem.notaFiscal) : '');
  };

  const confirmarDespacho = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selecionada) return;
    const nfNum = Number(nfInput.trim());
    const volNum = Number(volumes.trim());

    void pedirPrevia({
      url: `/expedicao/ordens-separacao/${selecionada.id}/despachar`,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transportadora: transp.trim() || null,
          codigoRastreio: rastreio.trim() || null,
          volumes: Number.isFinite(volNum) && volNum > 0 ? Math.round(volNum) : 1,
          separadoPor: separador.trim() || null,
          notaFiscal: Number.isFinite(nfNum) && nfNum > 0 ? Math.round(nfNum) : null,
        }),
      },
      titulo: `Despachar pedido #${selecionada.nPedido}`,
      confirmarRotulo: 'Confirmar despacho e baixar estoque',
      linhas: (d) => {
        const res = d?.resultado ?? d ?? {};
        const baixas = Array.isArray(res.baixasEstoque) ? res.baixasEstoque : [];
        const rows = [
          {
            titulo: 'Pedido e rastreio',
            detalhe: `${res.cliente ?? selecionada.clienteNome} · ${res.transportadora || 'Sem transportadora'}${res.codigoRastreio ? ` · Rastreio ${res.codigoRastreio}` : ''}`,
          },
        ];
        for (const b of baixas) {
          rows.push({
            titulo: `Baixa produto ${b.codigo}`,
            detalhe: `-${b.quantidade} un em estoque_atual (movimento Nexus imediato)`,
          });
        }
        return rows;
      },
      erroPadrao: 'Não foi possível despachar o pedido.',
      aoConcluir: () => {
        avisar(`Pedido #${selecionada.nPedido} despachado e estoque baixado.`, 'sucesso');
        setSelecionada(null);
        carregar();
      },
    });
  };

  return (
    <div className="space-y-4 text-left">
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center justify-between bg-white border border-zinc-200 rounded-2xl p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar pedido, cliente ou rastreio…"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-zinc-200 text-sm bg-white"
            />
          </div>
          <select
            value={statusFiltro}
            onChange={(e) => setStatusFiltro(e.target.value)}
            className="text-sm border border-zinc-200 rounded-xl px-3 py-2 bg-white font-semibold text-zinc-700"
          >
            <option value="pendentes">Pendentes de despacho</option>
            <option value="em_separacao">Em Separação</option>
            <option value="aberto">Abertos</option>
            <option value="faturado">Faturados</option>
            <option value="despachado">Despachados</option>
            <option value="todos">Todos</option>
          </select>
        </div>
        <button
          type="button"
          onClick={carregar}
          className="inline-flex items-center justify-center gap-1.5 text-xs font-bold border border-zinc-200 rounded-xl px-3 py-2 bg-white hover:bg-zinc-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Atualizar fila
        </button>
      </div>

      {ordens.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-2xl py-14 text-center text-sm text-zinc-500">
          {loading ? 'Carregando ordens de separação…' : 'Nenhuma ordem de venda neste filtro.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {ordens.map((o) => (
            <div
              key={o.id}
              className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-zinc-900">
                    #{o.nPedido}
                  </span>
                  <StatusBadge variante={salesOrderStatusVariante(o.statusNexus)}>
                    {salesOrderStatusLabel(o.statusNexus)}
                  </StatusBadge>
                  <StatusBadge variante={o.origem === 'nexus' ? 'abundante' : 'descontinuado'}>
                    {origemPedidoLabel(o.origem)}
                  </StatusBadge>
                  <span className="text-xs text-zinc-500">
                    Emissão {formatSalesDate(o.dPedido)}
                    {o.previsao ? ` · Prev. ${formatSalesDate(o.previsao)}` : ''}
                  </span>
                </div>

                <div className="text-sm font-bold text-zinc-900 truncate">{o.clienteNome}</div>

                <div className="flex flex-wrap gap-2 text-xs text-zinc-600">
                  <span>
                    <strong>{o.itens.length}</strong> SKU(s) ·{' '}
                    <strong>{o.residualTotal}</strong> un
                  </span>
                  {o.notaFiscal > 0 && <span>· NF {o.notaFiscal}</span>}
                  {o.transportadora && <span>· {o.transportadora}</span>}
                  {o.codigoRastreio && (
                    <span className="font-mono text-zinc-800">· Rastreio {o.codigoRastreio}</span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {o.statusNexus !== 'despachado' ? (
                  <button
                    type="button"
                    onClick={() => abrirDespacho(o)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 cursor-pointer w-full sm:w-auto"
                  >
                    <Truck className="h-3.5 w-3.5" /> Separar e Despachar
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200">
                    <PackageCheck className="h-3.5 w-3.5" /> Despachado
                    {o.separadoPor ? ` (${o.separadoPor})` : ''}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Drawer
        isOpen={!!selecionada}
        onClose={() => setSelecionada(null)}
        title={selecionada ? `Despacho pedido #${selecionada.nPedido}` : ''}
        subtitle={selecionada?.clienteNome}
        badge={selecionada ? salesOrderStatusLabel(selecionada.statusNexus) : undefined}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSelecionada(null)}
              className="px-3.5 py-2 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="submit"
              form="form-despacho-ordem"
              className="px-4 py-2 rounded-lg bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 cursor-pointer"
            >
              Conferir baixa e despachar
            </button>
          </div>
        }
      >
        {selecionada && (
          <form id="form-despacho-ordem" onSubmit={confirmarDespacho} className="space-y-4 text-left">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-zinc-700 space-y-1">
                <span>Transportadora</span>
                <select
                  value={transp}
                  onChange={(e) => setTransp(e.target.value)}
                  className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">Selecionar…</option>
                  {transportadoras.map((t) => (
                    <option key={t.id} value={t.nome}>
                      {t.nome}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-semibold text-zinc-700 space-y-1">
                <span>Código de rastreio</span>
                <input
                  value={rastreio}
                  onChange={(e) => setRastreio(e.target.value)}
                  placeholder="Ex.: BR123456789"
                  className="w-full text-sm font-mono border border-zinc-200 rounded-lg px-3 py-2"
                />
              </label>

              <label className="block text-xs font-semibold text-zinc-700 space-y-1">
                <span>Volumes</span>
                <input
                  type="number"
                  min={1}
                  value={volumes}
                  onChange={(e) => setVolumes(e.target.value)}
                  className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2"
                />
              </label>

              <label className="block text-xs font-semibold text-zinc-700 space-y-1">
                <span>Nota Fiscal (opcional)</span>
                <input
                  type="number"
                  min={0}
                  value={nfInput}
                  onChange={(e) => setNfInput(e.target.value)}
                  className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2"
                />
              </label>

              <label className="block text-xs font-semibold text-zinc-700 space-y-1 sm:col-span-2">
                <span>Quem separou</span>
                <SeletorColaborador
                  setor="exp"
                  value={separador}
                  onChange={setSeparador}
                  placeholder="Selecionar separador…"
                  className="block w-full text-sm border border-zinc-200 rounded-lg px-3 py-2 bg-white"
                />
              </label>
            </div>

            <div className="border border-zinc-200 rounded-xl overflow-hidden">
              <div className="bg-zinc-50 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Itens a separar e baixar do estoque acabado
              </div>
              <div className="divide-y divide-zinc-100">
                {selecionada.itens.map((it) => (
                  <div key={it.codigo} className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-zinc-900">{it.codigo}</div>
                      <div className="text-zinc-500 truncate">{it.descricao}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-extrabold text-zinc-900">{it.residual} un</div>
                      <div className="text-[11px] text-zinc-500">Est: {Math.round(it.estoque)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </form>
        )}
      </Drawer>
      {elementoPrevia}
      {aviso}
    </div>
  );
}
