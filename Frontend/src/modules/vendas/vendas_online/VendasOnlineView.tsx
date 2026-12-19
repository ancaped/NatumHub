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
import { BotaoAcao, ReportHeader, StatusBadge } from '../../geral/components/ui/ReportKit';
import { useAviso } from '../../geral/components/ui/Aviso';
import { getAuthUser, isSupervisor } from '../../geral/lib/auth';
import { apiFetch } from '../../geral/lib/http';
import { syncCurrentPageForView } from '../../geral/lib/viewLabels';
import { usePreviaServidor } from '../../producao/lib/usePreviaServidor';
import { ImpactoPreviaTab } from './components/ImpactoPreviaTab';
import { MapearSkuDrawer, type SkuParaMapear } from './components/MapearSkuDrawer';
import { PedidosEcommerceTab } from './components/PedidosEcommerceTab';
import { PedidoTinyDrawer } from './components/PedidoTinyDrawer';
import { ResumoCanaisTab } from './components/ResumoCanaisTab';
import { SkusKitsTab } from './components/SkusKitsTab';
import { TokenTinyDrawer } from './components/TokenTinyDrawer';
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
  { id: 'impacto', label: 'Impacto Produção', icon: TrendingUp },
];

const TITLES: Record<VendasOnlineTab, string> = {
  resumo: 'E-commerce · Vendas por Canal e Produto',
  pedidos: 'E-commerce · Pedidos Abertos e NF (Tiny)',
  skus: 'E-commerce · De/para de SKUs e Kits',
  impacto: 'E-commerce · Impacto no Estoque Futuro e Médias',
};

const TAB_LABELS: Record<VendasOnlineTab, string> = {
  resumo: 'Vendas & Canais',
  pedidos: 'Pedidos & Abertos',
  skus: 'SKUs & Kits',
  impacto: 'Impacto Produção',
};

function formatDateTimeBr(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export default function VendasOnlineView({ onBackToHub }: Props) {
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
    syncCurrentPageForView('vendas_online', TAB_LABELS[activeTab]);
  }, [activeTab]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const carregarDados = useCallback(async () => {
    setLoading(true);
    try {
      const resResumo = await apiFetch(`/vendas/online/resumo?dias=${dias}`);
      if (resResumo.ok) setResumo(await resResumo.json());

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
          if (resAb.ok) setAbertosProduto((await resAb.json())?.itens ?? []);
        } else {
          const qs = new URLSearchParams({
            canal: canalFiltro,
            situacaoGrupo,
            search: debouncedSearch,
            limit: '60',
          });
          const resPed = await apiFetch(`/vendas/online/pedidos?${qs.toString()}`);
          if (resPed.ok) setPedidos((await resPed.json())?.pedidos ?? []);
        }
      } else if (activeTab === 'skus') {
        const qs = new URLSearchParams({ filtro: skuFiltro, search: debouncedSearch });
        const resSkus = await apiFetch(`/vendas/online/skus?${qs.toString()}`);
        if (resSkus.ok) {
          const data = await resSkus.json();
          setSkusSemMapa(data?.semMapa ?? []);
          setSkusDuplicados(data?.duplicados ?? []);
          setSkusMapeamentos(data?.mapeamentos ?? []);
        }
      } else if (activeTab === 'impacto') {
        const qs = new URLSearchParams({ dias: String(dias), top: '30' });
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
          detalhe:
            'Se não houver pedidos importados ainda, iniciará a leitura de 90 dias em segundo plano.',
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

  const dispararSync = (janelaDias?: number) => {
    const diasReq = janelaDias ?? ((resumo?.totais?.pedidos ?? 0) > 0 ? 2 : 90);
    void pedirPrevia({
      url: '/vendas/online/sync',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dias: diasReq, modoPrevia: false, forcarDetalhe: false }),
      },
      titulo:
        diasReq <= 7
          ? 'Sincronizar alterações recentes do Tiny ERP'
          : `Sincronizar pedidos dos últimos ${diasReq} dias (Tiny ERP)`,
      confirmarRotulo: 'Sincronizar agora',
      linhas: (d) => [
        {
          titulo: 'Token TINY_API_TOKEN no servidor',
          detalhe: d?.resultado?.tokenConfigurado ? 'Configurado' : 'Não configurado',
        },
        {
          titulo: 'Escopo da execução (somente leitura no Tiny)',
          detalhe:
            diasReq <= 7
              ? 'Busca incremental das últimas 48h em segundo plano.'
              : `Janela completa de ${d?.resultado?.dias ?? diasReq} dias em segundo plano.`,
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

  const ultima = resumo?.ultimaSync;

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
          subtitulo="Realce Cosméticos (Hair Extrattus) · Leitura Tiny ERP v2 integrada ao Estoque Futuro"
          acoes={
            <div className="flex flex-wrap gap-2">
              {ehSupervisor && (
                <BotaoAcao
                  className="max-sm:min-h-[44px]"
                  onClick={() => setTokenDrawerOpen(true)}
                >
                  <Key size={13} /> Token Tiny
                </BotaoAcao>
              )}
              <BotaoAcao
                className="max-sm:min-h-[44px]"
                onClick={() => setRefreshToken((n) => n + 1)}
                disabled={loading}
              >
                <RefreshCw size={13} className={loading || syncEmAndamento ? 'animate-spin' : ''} />{' '}
                Atualizar
              </BotaoAcao>
              <BotaoAcao
                primario
                className="max-sm:min-h-[44px]"
                onClick={() => dispararSync()}
                disabled={loading || syncEmAndamento}
              >
                <ShoppingBag size={13} /> {syncEmAndamento ? 'Sincronizando…' : 'Sincronizar'}
              </BotaoAcao>
            </div>
          }
        />

        {resumo?.totais && resumo?.skusResumo && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-zinc-200 text-xs text-zinc-600">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge variante={resumo.tokenConfigurado ? 'saudavel' : 'critico'}>
                {resumo.tokenConfigurado ? 'Tiny ativo' : 'Token ausente'}
              </StatusBadge>
              <span>
                {resumo.totais.pedidos} ped. ({resumo.totais.abertos} abertos ·{' '}
                {resumo.totais.faturados} fat.) · {resumo.skusResumo.pctMapeados}% SKUs mapeados
              </span>
              {resumo.skusResumo.semMapa > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('skus')}
                  className="cursor-pointer"
                >
                  <StatusBadge variante="critico">
                    {resumo.skusResumo.semMapa} sem de/para
                  </StatusBadge>
                </button>
              )}
              {resumo.skusResumo.duplicadosCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('skus')}
                  className="cursor-pointer"
                >
                  <StatusBadge variante="ordem">
                    {resumo.skusResumo.duplicadosCount} duplicado(s)
                  </StatusBadge>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
              <Clock size={12} />
              {ultima?.status === 'em_andamento' ? (
                <strong className="text-zinc-900">
                  Sincronizando: {ultima.pedidosGravados} / {ultima.pedidosLidos || '?'}
                </strong>
              ) : (
                <span>
                  {ultima
                    ? `Sync ${formatDateTimeBr(ultima.finalizadoEm ?? ultima.iniciadoEm)}`
                    : 'Sem sync'}
                </span>
              )}
              {!syncEmAndamento && (
                <button
                  type="button"
                  onClick={() => dispararSync(90)}
                  className="underline hover:text-zinc-900 cursor-pointer"
                >
                  Reprocessar 90d
                </button>
              )}
            </div>

            {ultima?.ultimoErro && (
              <div className="w-full flex items-center gap-1.5 text-[11px] text-red-700 pt-1">
                <AlertTriangle size={12} className="shrink-0" />
                <span className="truncate">{ultima.ultimoErro}</span>
              </div>
            )}
          </div>
        )}

        {activeTab === 'resumo' && (
          <ResumoCanaisTab
            resumo={resumo}
            vendasProdutos={vendasProdutos}
            mesesFechadosConsiderados={mesesFechadosConsiderados}
            dias={dias}
            onDias={setDias}
            canalFiltro={canalFiltro}
            onCanalFiltro={setCanalFiltro}
            opcoesCanal={opcoesCanal}
            somenteFechados={somenteFechados}
            onSomenteFechados={setSomenteFechados}
            search={search}
            onSearch={setSearch}
          />
        )}

        {activeTab === 'pedidos' && (
          <PedidosEcommerceTab
            pedidosSubTab={pedidosSubTab}
            onSubTab={setPedidosSubTab}
            abertosProduto={abertosProduto}
            pedidos={pedidos}
            search={search}
            onSearch={setSearch}
            canalFiltro={canalFiltro}
            onCanalFiltro={setCanalFiltro}
            opcoesCanal={opcoesCanal}
            situacaoGrupo={situacaoGrupo}
            onSituacaoGrupo={setSituacaoGrupo}
            onOpenPedido={setPedidoDrawer}
          />
        )}

        {activeTab === 'skus' && (
          <SkusKitsTab
            skusDuplicados={skusDuplicados}
            skusSemMapa={skusSemMapa}
            skusMapeamentos={skusMapeamentos}
            skuFiltro={skuFiltro}
            onSkuFiltro={setSkuFiltro}
            search={search}
            onSearch={setSearch}
            onOpenSku={setSkuDrawer}
          />
        )}

        {activeTab === 'impacto' && (
          <ImpactoPreviaTab
            impactoItens={impactoItens}
            mesesFechadosConsiderados={mesesFechadosConsiderados}
            dias={dias}
            onDias={setDias}
          />
        )}
      </div>

      <PedidoTinyDrawer pedido={pedidoDrawer} onClose={() => setPedidoDrawer(null)} />
      <MapearSkuDrawer
        sku={skuDrawer}
        onClose={() => setSkuDrawer(null)}
        onSalvar={salvarMapeamento}
      />
      <TokenTinyDrawer
        isOpen={tokenDrawerOpen}
        onClose={() => setTokenDrawerOpen(false)}
        tokenInput={tokenInput}
        onChangeToken={setTokenInput}
        onSalvar={salvarToken}
      />
      {elementoPrevia}
      {aviso}
    </AppLayout>
  );
}
