import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Key,
  Layers,
  Link2,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import AppLayout, { type SidebarItem } from '../../geral/components/layout/AppLayout';
import Drawer from '../../geral/components/ui/Drawer';
import {
  BotaoAcao,
  FilterBar,
  FiltroSelect,
  ReportHeader,
  ReportTabs,
  StatusBadge,
  TabelaPainel,
} from '../../geral/components/ui/ReportKit';
import { useAviso } from '../../geral/components/ui/Aviso';
import { getAuthUser, isSupervisor } from '../../geral/lib/auth';
import { apiFetch } from '../../geral/lib/http';
import { usePreviaServidor } from '../../producao/lib/usePreviaServidor';
import { MapearSkuDrawer, type SkuParaMapear } from './components/MapearSkuDrawer';
import {
  formatCurrencyBr,
  formatDateBr,
  PedidoTinyDrawer,
  situacaoVariante,
} from './components/PedidoTinyDrawer';
import type {
  ImpactoProduto,
  PedidoAbertoProduto,
  PedidoTiny,
  ResumoEcommerce,
  SkuDuplicadoAlerta,
  SkuMapaRow,
  SkuSemMapaItem,
  VendaProdutoEcommerce,
  VendasOnlineTab,
} from './types';

interface Props {
  onBackToHub: () => void;
}

const NAV: SidebarItem[] = [
  { id: 'resumo', label: 'Vendas & Canais', icon: BarChart3 },
  { id: 'pedidos', label: 'Pedidos & Abertos', icon: Layers },
  { id: 'skus', label: 'SKUs & Kits', icon: Link2 },
  { id: 'impacto', label: 'Prévia de Impacto', icon: TrendingUp },
];

const TITLES: Record<VendasOnlineTab, string> = {
  resumo: 'E-commerce · Vendas por Canal e Produto',
  pedidos: 'E-commerce · Pedidos Abertos e NF (Tiny)',
  skus: 'E-commerce · De/para de SKUs e Kits',
  impacto: 'E-commerce · Prévia de Estoque Futuro e Médias',
};

const JANELA_OPCOES = [
  { valor: '30', rotulo: 'Últimos 30 dias' },
  { valor: '60', rotulo: 'Últimos 60 dias' },
  { valor: '90', rotulo: 'Últimos 90 dias' },
  { valor: '180', rotulo: 'Últimos 180 dias' },
];

function formatDateTimeBr(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export default function VendasOnlineView({ onBackToHub }: Props) {
  useEffect(() => {
    (window as any).__current_page__ = 'Módulo Vendas Online (E-commerce Tiny)';
  }, []);

  const [activeTab, setActiveTab] = useState<VendasOnlineTab>('resumo');
  const [dias, setDias] = useState<number>(90);
  const [canalFiltro, setCanalFiltro] = useState<string>('todos');
  const [somenteFechados, setSomenteFechados] = useState<boolean>(true);
  const [search, setSearch] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [refreshToken, setRefreshToken] = useState<number>(0);

  const [pedidosSubTab, setPedidosSubTab] = useState<'abertos_produto' | 'lista_pedidos'>(
    'abertos_produto',
  );
  const [situacaoGrupo, setSituacaoGrupo] = useState<string>('todos');
  const [skuFiltro, setSkuFiltro] = useState<string>('todos');

  const [resumo, setResumo] = useState<ResumoEcommerce | null>(null);
  const [vendasProdutos, setVendasProdutos] = useState<VendaProdutoEcommerce[]>([]);
  const [mesesFechadosConsiderados, setMesesFechadosConsiderados] = useState<number>(3);
  const [pedidos, setPedidos] = useState<PedidoTiny[]>([]);
  const [abertosProduto, setAbertosProduto] = useState<PedidoAbertoProduto[]>([]);
  const [skusSemMapa, setSkusSemMapa] = useState<SkuSemMapaItem[]>([]);
  const [skusDuplicados, setSkusDuplicados] = useState<SkuDuplicadoAlerta[]>([]);
  const [skusMapeamentos, setSkusMapeamentos] = useState<SkuMapaRow[]>([]);
  const [impactoItens, setImpactoItens] = useState<ImpactoProduto[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const [pedidoDrawer, setPedidoDrawer] = useState<PedidoTiny | null>(null);
  const [skuDrawer, setSkuDrawer] = useState<SkuParaMapear | null>(null);
  const [tokenDrawerOpen, setTokenDrawerOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const ehSupervisor = isSupervisor(getAuthUser());

  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const carregarDados = useCallback(async () => {
    setLoading(true);
    try {
      const resResumo = await apiFetch(`/vendas/online/resumo?dias=${dias}`);
      if (resResumo.ok) {
        setResumo(await resResumo.json());
      }

      if (activeTab === 'resumo') {
        const qs = new URLSearchParams({
          dias: String(dias),
          canal: canalFiltro,
          somenteMesesFechados: String(somenteFechados),
          search: debouncedSearch,
          limit: '100',
        });
        const resVp = await apiFetch(`/vendas/online/vendas-produtos?${qs.toString()}`);
        if (resVp.ok) {
          const data = await resVp.json();
          setVendasProdutos(data?.itens ?? []);
          setMesesFechadosConsiderados(data?.mesesFechadosConsiderados ?? 3);
        }
      } else if (activeTab === 'pedidos') {
        if (pedidosSubTab === 'abertos_produto') {
          const qs = new URLSearchParams({ search: debouncedSearch });
          const resAb = await apiFetch(`/vendas/online/pedidos-abertos-produto?${qs.toString()}`);
          if (resAb.ok) {
            const data = await resAb.json();
            setAbertosProduto(data?.itens ?? []);
          }
        } else {
          const qs = new URLSearchParams({
            canal: canalFiltro,
            situacaoGrupo,
            search: debouncedSearch,
            limit: '60',
          });
          const resPed = await apiFetch(`/vendas/online/pedidos?${qs.toString()}`);
          if (resPed.ok) {
            const data = await resPed.json();
            setPedidos(data?.pedidos ?? []);
          }
        }
      } else if (activeTab === 'skus') {
        const qs = new URLSearchParams({
          filtro: skuFiltro,
          search: debouncedSearch,
        });
        const resSkus = await apiFetch(`/vendas/online/skus?${qs.toString()}`);
        if (resSkus.ok) {
          const data = await resSkus.json();
          setSkusSemMapa(data?.semMapa ?? []);
          setSkusDuplicados(data?.duplicados ?? []);
          setSkusMapeamentos(data?.mapeamentos ?? []);
        }
      } else if (activeTab === 'impacto') {
        const qs = new URLSearchParams({
          dias: String(dias),
          top: '30',
        });
        const resImp = await apiFetch(`/vendas/online/impacto-previa?${qs.toString()}`);
        if (resImp.ok) {
          const data = await resImp.json();
          setImpactoItens(data?.itens ?? []);
          setMesesFechadosConsiderados(data?.mesesFechadosConsiderados ?? 3);
        }
      }
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao carregar dados de e-commerce.', 'erro');
    } finally {
      setLoading(false);
    }
  }, [
    activeTab,
    avisar,
    canalFiltro,
    debouncedSearch,
    dias,
    pedidosSubTab,
    situacaoGrupo,
    skuFiltro,
    somenteFechados,
  ]);

  useEffect(() => {
    void carregarDados();
  }, [carregarDados, refreshToken]);

  const syncEmAndamento = resumo?.ultimaSync?.status === 'em_andamento';

  useEffect(() => {
    if (!syncEmAndamento) return;
    const id = setInterval(async () => {
      try {
        const res = await apiFetch(`/vendas/online/resumo?dias=${dias}`);
        if (res.ok) {
          const data: ResumoEcommerce = await res.json();
          setResumo(data);
          if (data?.ultimaSync?.status !== 'em_andamento') {
            setRefreshToken((n) => n + 1);
          }
        }
      } catch {
        // silencioso no polling
      }
    }, 4000);
    return () => clearInterval(id);
  }, [syncEmAndamento, dias]);

  const salvarToken = () => {
    const val = tokenInput.trim();
    if (val.length < 12) return;
    void pedirPrevia({
      url: '/vendas/online/token',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: val }),
      },
      titulo: 'Configurar token da API Tiny (E-commerce)',
      confirmarRotulo: 'Salvar token',
      linhas: (d) => [
        {
          titulo: 'Armazenamento protegido no servidor',
          detalhe: `${d?.resultado?.tamanhoToken ?? val.length} caracteres · Nunca exibido no front.`,
        },
        {
          titulo: 'Carga inicial automática',
          detalhe: 'Se não houver pedidos importados ainda, iniciará a leitura de 90 dias em segundo plano.',
        },
      ],
      erroPadrao: 'Não foi possível salvar o token do Tiny.',
      aoConcluir: () => {
        setTokenInput('');
        setTokenDrawerOpen(false);
        setRefreshToken((n) => n + 1);
      },
    });
  };

  const dispararSync = (modoPrevia: boolean) => {
    void pedirPrevia({
      url: '/vendas/online/sync',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dias: 90, modoPrevia, forcarDetalhe: false }),
      },
      titulo: modoPrevia
        ? 'Executar carga de prévia (90 dias · somente leitura)'
        : 'Sincronizar pedidos do Tiny ERP (somente leitura)',
      confirmarRotulo: modoPrevia ? 'Rodar prévia 90d' : 'Sincronizar agora',
      linhas: (d) => [
        {
          titulo: 'Token TINY_API_TOKEN no servidor',
          detalhe: d?.resultado?.tokenConfigurado ? 'Configurado' : 'Não configurado',
        },
        {
          titulo: 'Escopo da execução',
          detalhe: `Janela de ${d?.resultado?.dias ?? 90} dias · Nada é gravado no Tiny nem ligado à Produção.`,
        },
      ],
      erroPadrao: 'Não foi possível sincronizar com o Tiny ERP.',
      aoConcluir: () => setRefreshToken((n) => n + 1),
    });
  };

  const salvarMapeamento = (payload: {
    skuTiny: string;
    idProdutoTiny: number | null;
    ehKit: boolean;
    codigoNexus: string | null;
    componentes: Array<{ codigoNexus: string; quantidade: number }>;
    observacao: string | null;
  }) => {
    void pedirPrevia({
      url: '/vendas/online/skus/mapear',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      titulo: `Vincular SKU ${payload.skuTiny}`,
      confirmarRotulo: 'Salvar vínculo',
      linhas: (d) => [
        {
          titulo: payload.ehKit ? 'Tipo: Kit manual' : 'Tipo: Produto simples',
          detalhe: payload.ehKit
            ? `${payload.componentes.length} componente(s) Nexus`
            : `Código Nexus: ${payload.codigoNexus}`,
        },
        {
          titulo: 'Itens de pedidos recalculados',
          detalhe: `${d?.resultado?.itensPedidoAfetados ?? 0} item(ns) atualizado(s)`,
        },
      ],
      erroPadrao: 'Não foi possível salvar o vínculo de SKU.',
      aoConcluir: () => {
        setSkuDrawer(null);
        setRefreshToken((n) => n + 1);
      },
    });
  };

  const opcoesCanal = [
    { valor: 'todos', rotulo: 'Todos os canais' },
    ...(resumo?.porCanal ?? []).map((c) => ({ valor: c.canal, rotulo: c.canal })),
  ];

  const renderStatusSincronizacao = () => {
    if (!resumo) return null;
    const u = resumo.ultimaSync;
    return (
      <div className="panel-card mb-3 p-3 text-xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge variante={resumo.tokenConfigurado ? 'saudavel' : 'critico'}>
              {resumo.tokenConfigurado
                ? `Token Tiny ativo${resumo.tokenOrigem ? ` (${resumo.tokenOrigem})` : ''}`
                : 'Token Tiny ausente'}
            </StatusBadge>
            <StatusBadge variante={resumo.ativadoNaProducao ? 'saudavel' : 'ordem'}>
              {resumo.ativadoNaProducao
                ? 'Integrado ao Estoque Futuro e Previsão · Somente leitura no Tiny'
                : 'Modo prévia · Somente leitura no Tiny (não ligado à Produção)'}
            </StatusBadge>
            {resumo.skusResumo.semMapa > 0 && (
              <StatusBadge variante="critico">
                {resumo.skusResumo.semMapa} SKU(s) sem de/para
              </StatusBadge>
            )}
            {resumo.skusResumo.duplicadosCount > 0 && (
              <StatusBadge variante="ordem">
                {resumo.skusResumo.duplicadosCount} SKU(s) duplicado(s) no Tiny
              </StatusBadge>
            )}
          </div>
          <div className="text-zinc-500 flex items-center gap-1.5">
            <Clock size={13} />
            {u?.status === 'em_andamento' ? (
              <strong className="text-zinc-900">
                Sincronizando em segundo plano: {u.pedidosGravados} / {u.pedidosLidos || '?'} pedidos...
              </strong>
            ) : (
              <>
                Última sync:{' '}
                <strong className="text-zinc-800">
                  {u ? `${formatDateTimeBr(u.finalizadoEm ?? u.iniciadoEm)} (${u.status})` : 'Ainda não executada'}
                </strong>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600 pt-1 border-t border-zinc-100">
          <span>
            {resumo.totais.pedidos} pedidos ({resumo.totais.abertos} abertos ·{' '}
            {resumo.totais.faturados} faturados · {resumo.totais.cancelados} cancelados) ·{' '}
            {resumo.skusResumo.pctMapeados}% dos SKUs mapeados
          </span>
          <span>{resumo.diagnosticoNfDgi.recomendacao}</span>
        </div>

        {u?.ultimoErro && (
          <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900 flex items-center gap-1.5">
            <AlertTriangle size={13} className="shrink-0" />
            <span>Último aviso/erro: {u.ultimoErro}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <AppLayout
      moduleTitle="Vendas Online"
      onBackToHub={onBackToHub}
      sidebarItems={NAV}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as VendasOnlineTab)}
    >
      <div className="text-left">
        <ReportHeader
          titulo={TITLES[activeTab]}
          subtitulo="Realce Cosméticos (Hair Extrattus) · Integração somente leitura Tiny API v2"
          acoes={
            <div className="flex flex-wrap gap-2">
              {ehSupervisor && (
                <BotaoAcao onClick={() => setTokenDrawerOpen(true)}>
                  <Key size={13} /> Token Tiny
                </BotaoAcao>
              )}
              <BotaoAcao onClick={() => setRefreshToken((n) => n + 1)} disabled={loading}>
                <RefreshCw size={13} className={loading || syncEmAndamento ? 'animate-spin' : ''} /> Atualizar
              </BotaoAcao>
              <BotaoAcao
                primario
                onClick={() => dispararSync(false)}
                disabled={loading || syncEmAndamento}
              >
                <ShoppingBag size={13} /> {syncEmAndamento ? 'Sincronizando...' : 'Sincronizar 90d'}
              </BotaoAcao>
            </div>
          }
        />

        {renderStatusSincronizacao()}

        {activeTab === 'resumo' && (
          <div className="space-y-3">
            <FilterBar
              busca={search}
              onBusca={setSearch}
              placeholder="Buscar produto Nexus por código ou descrição..."
            >
              <FiltroSelect
                value={String(dias)}
                onChange={(v) => setDias(Number(v))}
                opcoes={JANELA_OPCOES}
              />
              <FiltroSelect
                value={canalFiltro}
                onChange={setCanalFiltro}
                opcoes={opcoesCanal}
              />
              <label className="flex items-center gap-1.5 text-xs text-zinc-700 cursor-pointer min-h-[36px] px-1">
                <input
                  type="checkbox"
                  checked={somenteFechados}
                  onChange={(e) => setSomenteFechados(e.target.checked)}
                />
                <span>Só meses fechados (corte {formatDateBr(resumo?.corteMesAtual)})</span>
              </label>
            </FilterBar>

            {/* Canais e Meses fechados */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="panel-card p-3 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Pedidos por canal ({dias}d)
                </div>
                {(resumo?.porCanal ?? []).length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">
                    Sem pedidos sincronizados neste período.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100 text-xs">
                    {(resumo?.porCanal ?? []).map((c) => (
                      <div key={c.canal} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-zinc-900">{c.canal}</div>
                          <div className="text-[11px] text-zinc-500">
                            {c.pedidosAbertos} abertos · {c.pedidosFaturados} faturados ·{' '}
                            {c.pedidosCancelados} cancelados
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-semibold text-zinc-900">{c.totalPedidos} ped.</div>
                          <div className="text-[11px] text-zinc-500">
                            {formatCurrencyBr(c.valorTotal)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="panel-card p-3 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Vendas faturadas por mês ({mesesFechadosConsiderados} mês(es) fechado(s) na média)
                </div>
                {(resumo?.porMes ?? []).length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">
                    Sem faturamento sincronizado neste período.
                  </div>
                ) : (
                  <div className="divide-y divide-zinc-100 text-xs">
                    {(resumo?.porMes ?? []).map((m) => (
                      <div key={m.mes} className="py-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-zinc-900">{m.mes}</span>
                          <StatusBadge variante={m.mesFechado ? 'saudavel' : 'apoio'}>
                            {m.mesFechado ? 'Mês fechado' : 'Mês corrente (fora da média)'}
                          </StatusBadge>
                        </div>
                        <div className="text-right">
                          <span className="font-semibold text-zinc-900">{m.pedidos} ped.</span>{' '}
                          <span className="text-zinc-500">· {formatCurrencyBr(m.valorTotal)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Ranking Desktop */}
            <div className="hidden md:block">
              <TabelaPainel>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Produto</th>
                    <th className="text-right">E-com (un)</th>
                    <th className="text-right">Fábrica (un)</th>
                    <th className="text-right">% E-com</th>
                    <th className="text-right">Média Fábrica</th>
                    <th className="text-right">Média E-com</th>
                    <th className="text-right">Combinada (prévia)</th>
                    <th>Canais</th>
                  </tr>
                </thead>
                <tbody>
                  {vendasProdutos.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-6 text-zinc-500">
                        Nenhum item mapeado com venda faturada no filtro atual.
                      </td>
                    </tr>
                  ) : (
                    vendasProdutos.map((v) => (
                      <tr key={v.codigoNexus}>
                        <td>{v.ranking}</td>
                        <td>
                          <div className="font-semibold text-zinc-900">{v.codigoNexus}</div>
                          <div className="text-[11px] text-zinc-500">{v.descricao}</div>
                        </td>
                        <td className="text-right font-semibold">{v.unidadesEcommerce}</td>
                        <td className="text-right">{v.unidadesFabrica}</td>
                        <td className="text-right">{v.participacaoEcommercePct}%</td>
                        <td className="text-right">{v.mediaMensalFabrica}</td>
                        <td className="text-right">{v.mediaMensalEcommerceFechados}</td>
                        <td className="text-right font-semibold">{v.mediaMensalCombinadaPrevia}</td>
                        <td className="text-[11px] text-zinc-600">
                          {Object.entries(v.porCanal)
                            .map(([k, q]) => `${k}: ${q}`)
                            .join(' · ') || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </TabelaPainel>
            </div>

            {/* Ranking Mobile */}
            <div className="md:hidden space-y-2">
              {vendasProdutos.map((v) => (
                <div key={v.codigoNexus} className="panel-card p-3 text-xs space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-zinc-900">
                        #{v.ranking} · {v.codigoNexus}
                      </div>
                      <div className="text-zinc-600 truncate">{v.descricao}</div>
                    </div>
                    <StatusBadge variante="saudavel">{v.participacaoEcommercePct}% e-com</StatusBadge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-zinc-600">
                    <div>E-com: <strong>{v.unidadesEcommerce} un</strong></div>
                    <div>Fábrica: <strong>{v.unidadesFabrica} un</strong></div>
                    <div>Média E-com: <strong>{v.mediaMensalEcommerceFechados}/mês</strong></div>
                    <div>Combinada: <strong>{v.mediaMensalCombinadaPrevia}/mês</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'pedidos' && (
          <div className="space-y-3">
            <ReportTabs
              ativa={pedidosSubTab}
              onChange={(id) => setPedidosSubTab(id as 'abertos_produto' | 'lista_pedidos')}
              abas={[
                { id: 'abertos_produto', label: 'Abertos por produto (c/ kits)', contagem: abertosProduto.length },
                { id: 'lista_pedidos', label: 'Pedidos & NFs Tiny', contagem: pedidos.length },
              ]}
            />

            <FilterBar
              busca={search}
              onBusca={setSearch}
              placeholder={
                pedidosSubTab === 'abertos_produto'
                  ? 'Buscar código ou descrição Nexus...'
                  : 'Buscar nº pedido, loja, NF, cliente ou SKU...'
              }
            >
              {pedidosSubTab === 'lista_pedidos' && (
                <>
                  <FiltroSelect value={canalFiltro} onChange={setCanalFiltro} opcoes={opcoesCanal} />
                  <FiltroSelect
                    value={situacaoGrupo}
                    onChange={setSituacaoGrupo}
                    opcoes={[
                      { valor: 'todos', rotulo: 'Todas situações' },
                      { valor: 'aberto', rotulo: 'Em aberto' },
                      { valor: 'faturado', rotulo: 'Faturado / Entregue' },
                      { valor: 'cancelado', rotulo: 'Cancelado' },
                    ]}
                  />
                </>
              )}
            </FilterBar>

            {pedidosSubTab === 'abertos_produto' ? (
              <>
                <div className="hidden md:block">
                  <TabelaPainel>
                    <thead>
                      <tr>
                        <th>Produto Nexus</th>
                        <th className="text-right">Qtd aberta e-com</th>
                        <th className="text-right">Pedidos</th>
                        <th className="text-right">Estoque atual</th>
                        <th>Origem</th>
                        <th>Canais</th>
                      </tr>
                    </thead>
                    <tbody>
                      {abertosProduto.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="text-center py-6 text-zinc-500">
                            Nenhum pedido em aberto mapeado no e-commerce.
                          </td>
                        </tr>
                      ) : (
                        abertosProduto.map((item) => (
                          <tr key={item.codigoNexus}>
                            <td>
                              <div className="font-semibold text-zinc-900">{item.codigoNexus}</div>
                              <div className="text-[11px] text-zinc-500">{item.descricao}</div>
                            </td>
                            <td className="text-right font-semibold">{item.quantidadeAberta}</td>
                            <td className="text-right">{item.qtdPedidos}</td>
                            <td className="text-right">{item.estoqueAtual}</td>
                            <td>
                              {item.incluiKit ? (
                                <StatusBadge variante="montar">Inclui kits</StatusBadge>
                              ) : (
                                <StatusBadge variante="descontinuado">Direto</StatusBadge>
                              )}
                            </td>
                            <td className="text-[11px] text-zinc-600">
                              {item.canais.join(' · ')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </TabelaPainel>
                </div>

                <div className="md:hidden space-y-2">
                  {abertosProduto.map((item) => (
                    <div key={item.codigoNexus} className="panel-card p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-zinc-900">{item.codigoNexus}</strong>
                        <StatusBadge variante="ordem">{item.quantidadeAberta} un abertas</StatusBadge>
                      </div>
                      <div className="text-zinc-600 truncate">{item.descricao}</div>
                      <div className="text-[11px] text-zinc-500">
                        {item.qtdPedidos} pedidos · Estoque: {item.estoqueAtual} · {item.canais.join(', ')}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="hidden md:block">
                  <TabelaPainel>
                    <thead>
                      <tr>
                        <th>Data</th>
                        <th>Pedido Tiny / Loja</th>
                        <th>Canal</th>
                        <th>Cliente</th>
                        <th>Situação</th>
                        <th>NF (Série 2)</th>
                        <th className="text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pedidos.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="text-center py-6 text-zinc-500">
                            Nenhum pedido encontrado.
                          </td>
                        </tr>
                      ) : (
                        pedidos.map((p) => (
                          <tr
                            key={p.tinyPedidoId}
                            className="cursor-pointer hover:bg-zinc-50"
                            onClick={() => setPedidoDrawer(p)}
                          >
                            <td>{formatDateBr(p.dataPedido)}</td>
                            <td>
                              <div className="font-semibold text-zinc-900">
                                #{p.numero ?? p.tinyPedidoId}
                              </div>
                              {p.numeroEcommerce && (
                                <div className="text-[11px] text-zinc-500">{p.numeroEcommerce}</div>
                              )}
                            </td>
                            <td>{p.canal}</td>
                            <td>{p.clienteNome || '—'}</td>
                            <td>
                              <StatusBadge variante={situacaoVariante(p.situacaoGrupo)}>
                                {p.situacao}
                              </StatusBadge>
                            </td>
                            <td>
                              {p.nfNumero ? (
                                <span>
                                  NF {p.nfNumero}
                                  {p.nfSerie ? ` / S${p.nfSerie}` : ''}
                                  {p.dedupDgiNf ? ' (DGI)' : ''}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="text-right font-semibold">
                              {formatCurrencyBr(p.valorTotal)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </TabelaPainel>
                </div>

                <div className="md:hidden space-y-2">
                  {pedidos.map((p) => (
                    <button
                      key={p.tinyPedidoId}
                      type="button"
                      onClick={() => setPedidoDrawer(p)}
                      className="panel-card w-full text-left p-3 text-xs space-y-1.5 min-h-[44px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-zinc-900">
                          #{p.numero ?? p.tinyPedidoId} · {p.canal}
                        </span>
                        <StatusBadge variante={situacaoVariante(p.situacaoGrupo)}>
                          {p.situacao}
                        </StatusBadge>
                      </div>
                      <div className="text-zinc-600 truncate">{p.clienteNome || 'Cliente sem nome'}</div>
                      <div className="flex items-center justify-between text-[11px] text-zinc-500">
                        <span>
                          {formatDateBr(p.dataPedido)} ·{' '}
                          {p.nfNumero ? `NF ${p.nfNumero}` : 'Sem NF'}
                        </span>
                        <strong className="text-zinc-900">{formatCurrencyBr(p.valorTotal)}</strong>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'skus' && (
          <div className="space-y-3">
            {skusDuplicados.length > 0 && (
              <div className="panel-card border-amber-300 bg-amber-50/70 p-3 text-xs space-y-1.5">
                <div className="font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle size={14} /> Alertas de SKU duplicado no Tiny ({skusDuplicados.length})
                </div>
                {skusDuplicados.map((d) => (
                  <div key={d.chave} className="text-amber-900">
                    • {d.motivo} → Nexus: <code>{d.codigoNexus ?? 'pendente'}</code> (IDs Tiny:{' '}
                    {d.idsTiny.join(', ')})
                  </div>
                ))}
              </div>
            )}

            {skusSemMapa.length > 0 && (
              <div className="panel-card p-3 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Fila "SKU sem de/para" ({skusSemMapa.length}) — não entram na previsão até mapear
                </div>
                <div className="space-y-2">
                  {skusSemMapa.map((s) => (
                    <div
                      key={s.skuTiny}
                      className="rounded-lg border border-zinc-200 p-2.5 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-bold text-zinc-900">{s.skuTiny}</code>
                          {s.ehKitSuspeito && <StatusBadge variante="montar">Suspeito de kit</StatusBadge>}
                          <span className="text-zinc-500">
                            {s.ocorrenciasPedidos} ped. · {s.quantidadeTotal} un
                          </span>
                        </div>
                        <div className="text-zinc-600 truncate mt-0.5">
                          {s.descricaoTiny || 'Sem descrição'}
                          {s.gtinTiny ? ` · GTIN ${s.gtinTiny}` : ''}
                        </div>
                      </div>
                      <BotaoAcao
                        primario
                        onClick={() =>
                          setSkuDrawer({
                            skuTiny: s.skuTiny,
                            idProdutoTiny: s.idProdutoTiny,
                            descricaoTiny: s.descricaoTiny,
                            ehKit: s.ehKitSuspeito,
                            codigoNexus: null,
                            componentes: [],
                          })
                        }
                      >
                        Mapear SKU
                      </BotaoAcao>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <FilterBar
              busca={search}
              onBusca={setSearch}
              placeholder="Buscar SKU Tiny, código Nexus ou descrição..."
            >
              <FiltroSelect
                value={skuFiltro}
                onChange={setSkuFiltro}
                opcoes={[
                  { valor: 'todos', rotulo: 'Todos os vínculos' },
                  { valor: 'sem_mapa', rotulo: 'Sem de/para' },
                  { valor: 'duplicados', rotulo: 'Duplicados Tiny' },
                  { valor: 'kits', rotulo: 'Kits' },
                ]}
              />
            </FilterBar>

            <div className="hidden md:block">
              <TabelaPainel>
                <thead>
                  <tr>
                    <th>SKU Tiny</th>
                    <th>ID Tiny</th>
                    <th>Descrição Tiny</th>
                    <th>Destino Nexus</th>
                    <th>Origem / GTIN</th>
                    <th className="text-right">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {skusMapeamentos.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-6 text-zinc-500">
                        Nenhum registro de SKU encontrado.
                      </td>
                    </tr>
                  ) : (
                    skusMapeamentos.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <code className="font-semibold text-zinc-900">{m.skuTiny}</code>
                          {m.duplicadoTiny && (
                            <span className="ml-1.5">
                              <StatusBadge variante="ordem">Duplicado</StatusBadge>
                            </span>
                          )}
                        </td>
                        <td>{m.idProdutoTiny ?? '—'}</td>
                        <td className="max-w-[260px] truncate">{m.descricaoTiny || '—'}</td>
                        <td>
                          {m.ehKit ? (
                            <span className="text-[11px]">
                              <StatusBadge variante="montar">Kit</StatusBadge>{' '}
                              {m.componentes.length > 0
                                ? m.componentes
                                    .map((c) => `${c.codigoNexus}×${c.quantidade}`)
                                    .join(', ')
                                : 'Sem componentes'}
                            </span>
                          ) : m.codigoNexus ? (
                            <code className="font-semibold text-zinc-900">{m.codigoNexus}</code>
                          ) : (
                            <StatusBadge variante="critico">Sem de/para</StatusBadge>
                          )}
                        </td>
                        <td className="text-[11px] text-zinc-600">
                          {m.origem}
                          {m.validadoGtin === true && ' · GTIN OK'}
                          {m.validadoGtin === false && ' · GTIN diverge'}
                        </td>
                        <td className="text-right">
                          <BotaoAcao
                            onClick={() =>
                              setSkuDrawer({
                                skuTiny: m.skuTiny,
                                idProdutoTiny: m.idProdutoTiny,
                                descricaoTiny: m.descricaoTiny,
                                ehKit: m.ehKit,
                                codigoNexus: m.codigoNexus,
                                componentes: m.componentes,
                                observacao: m.observacao,
                              })
                            }
                          >
                            Editar
                          </BotaoAcao>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </TabelaPainel>
            </div>

            <div className="md:hidden space-y-2">
              {skusMapeamentos.map((m) => (
                <div key={m.id} className="panel-card p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <code className="font-bold text-zinc-900">{m.skuTiny}</code>
                    <div className="flex items-center gap-1.5">
                      {m.duplicadoTiny && <StatusBadge variante="ordem">Duplicado</StatusBadge>}
                      <StatusBadge variante={m.ehKit ? 'montar' : m.codigoNexus ? 'saudavel' : 'critico'}>
                        {m.ehKit ? 'Kit' : m.codigoNexus ?? 'Sem mapa'}
                      </StatusBadge>
                    </div>
                  </div>
                  <div className="text-zinc-600 truncate">{m.descricaoTiny || '—'}</div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-zinc-500">
                      ID {m.idProdutoTiny ?? '—'} · {m.origem}
                    </span>
                    <BotaoAcao
                      onClick={() =>
                        setSkuDrawer({
                          skuTiny: m.skuTiny,
                          idProdutoTiny: m.idProdutoTiny,
                          descricaoTiny: m.descricaoTiny,
                          ehKit: m.ehKit,
                          codigoNexus: m.codigoNexus,
                          componentes: m.componentes,
                          observacao: m.observacao,
                        })
                      }
                    >
                      Editar
                    </BotaoAcao>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'impacto' && (
          <div className="space-y-3">
            <div className="panel-card p-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Impacto Fábrica × E-commerce:</strong> pedidos abertos do Tiny (c/ kits
                explodidos) entram como demanda comprometida no <strong>Estoque Futuro</strong>, e
                as vendas em <strong>{mesesFechadosConsiderados} mês(es) fechado(s)</strong> somam
                na <strong>Média Mensal</strong> da Produção.
              </div>
              <FiltroSelect
                value={String(dias)}
                onChange={(v) => setDias(Number(v))}
                opcoes={JANELA_OPCOES}
              />
            </div>

            <div className="hidden md:block">
              <TabelaPainel>
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th className="text-right">Físico</th>
                    <th className="text-right">Prod.</th>
                    <th className="text-right">Ped. Fábrica</th>
                    <th className="text-right">Ped. E-com</th>
                    <th className="text-right">Est. Futuro Atual</th>
                    <th className="text-right">Est. Futuro c/ E-com</th>
                    <th className="text-right">Média Fábrica</th>
                    <th className="text-right">Média Combinada</th>
                  </tr>
                </thead>
                <tbody>
                  {impactoItens.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-6 text-zinc-500">
                        Execute a carga de prévia (90 dias) para calcular o impacto nos produtos.
                      </td>
                    </tr>
                  ) : (
                    impactoItens.map((it) => (
                      <tr key={it.codigoNexus}>
                        <td>
                          <div className="font-semibold text-zinc-900">
                            {it.codigoNexus}
                            {it.incluiViaKit && (
                              <span className="ml-1.5">
                                <StatusBadge variante="montar">Kit</StatusBadge>
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500">{it.descricao}</div>
                        </td>
                        <td className="text-right">{it.estoqueFisico}</td>
                        <td className="text-right">{it.emProducao}</td>
                        <td className="text-right">{it.pedidosFabricaAbertos}</td>
                        <td className="text-right font-semibold text-amber-800">
                          {it.pedidosEcommerceAbertos}
                        </td>
                        <td className="text-right">{it.estoqueFuturoAtual}</td>
                        <td
                          className={`text-right font-bold ${
                            it.estoqueFuturoComEcommerce < 0 ? 'text-red-600' : 'text-zinc-900'
                          }`}
                        >
                          {it.estoqueFuturoComEcommerce}
                        </td>
                        <td className="text-right">{it.mediaMensalFabrica}</td>
                        <td className="text-right font-semibold">{it.mediaMensalCombinada}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </TabelaPainel>
            </div>

            <div className="md:hidden space-y-2">
              {impactoItens.map((it) => (
                <div key={it.codigoNexus} className="panel-card p-3 text-xs space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-zinc-900">{it.codigoNexus}</div>
                      <div className="text-zinc-600 truncate">{it.descricao}</div>
                    </div>
                    <StatusBadge
                      variante={it.estoqueFuturoComEcommerce < 0 ? 'critico' : 'saudavel'}
                    >
                      EF: {it.estoqueFuturoComEcommerce}
                    </StatusBadge>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] text-zinc-600">
                    <div>EF Atual: <strong>{it.estoqueFuturoAtual}</strong></div>
                    <div>E-com aberto: <strong>{it.pedidosEcommerceAbertos}</strong></div>
                    <div>Média Fábrica: <strong>{it.mediaMensalFabrica}</strong></div>
                    <div>Combinada: <strong>{it.mediaMensalCombinada}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <PedidoTinyDrawer pedido={pedidoDrawer} onClose={() => setPedidoDrawer(null)} />
      <MapearSkuDrawer
        sku={skuDrawer}
        onClose={() => setSkuDrawer(null)}
        onSalvar={salvarMapeamento}
      />
      <Drawer
        isOpen={tokenDrawerOpen}
        onClose={() => setTokenDrawerOpen(false)}
        title="Token da API Tiny (Realce E-commerce)"
        subtitle="Configuração exclusiva do supervisor · Nunca exibido após salvo"
        size="md"
        footer={
          <div className="flex items-center justify-end gap-2">
            <BotaoAcao onClick={() => setTokenDrawerOpen(false)}>Cancelar</BotaoAcao>
            <BotaoAcao primario disabled={tokenInput.trim().length < 12} onClick={salvarToken}>
              Pré-visualizar gravação
            </BotaoAcao>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-zinc-600">
            Cole o token da conta Tiny da <strong>Realce Cosméticos</strong>. Se a variável de
            ambiente <code>TINY_API_TOKEN</code> ou o arquivo <code>Saves/tiny_ecommerce.env</code>{' '}
            já estiverem definidos no servidor, eles têm prioridade.
          </p>
          <div className="space-y-1.5">
            <label className="block font-semibold text-zinc-700">Novo token Tiny API v2</label>
            <input
              type="password"
              className="search-input w-full"
              style={{ paddingLeft: 10 }}
              placeholder="Cole aqui o token da API Tiny..."
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
            />
          </div>
        </div>
      </Drawer>
      {elementoPrevia}
      {aviso}
    </AppLayout>
  );
}
