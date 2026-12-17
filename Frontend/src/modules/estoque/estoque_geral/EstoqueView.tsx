import { apiFetch } from '../../geral/lib/http';
import { pedirMotivoExclusao } from '../../producao/lib/useMotivoExclusao';
import { salesOrderStatusLabel } from '../../geral/lib/salesOrderStatus';
import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../../geral/lib/api';
import {
  Search, Database, Layers, Boxes, Calculator,
  RefreshCw, ArrowUpRight, ArrowDownRight, ArrowUpDown, ArrowDownToLine, ArrowUpFromLine,
  Info, Package, FileSpreadsheet,
  Truck, Receipt, Link, Palette, Tag, Calendar
} from 'lucide-react';
import { cn } from '../../geral/lib/utils';
import { StockMovement, FormulationLine } from '../../geral/lib/types';
import AppLayout from '../../geral/components/layout/AppLayout';
import Drawer from '../../geral/components/ui/Drawer';
import {
  BannerAviso,
  Button,
  EmptyState,
  ErrorState,
  FilterToolbar,
  LoadingState,
  Modal,
  StatusBadge,
  TabelaResponsiva,
  useAviso,
} from '../../geral/components/ui';
import { MovimentacaoInsumoTab } from '../components/MovimentacaoInsumoTab';
import { ListaContagem, type CatalogoContagem } from './components/ListaContagem';
import type { ManualOrderPrefill } from '../ordens_manuais/types';

type EstoqueMode = 'materia_prima' | 'embalagens' | 'coloracao' | 'apoio' | 'insumos' | 'produtos';
type DataKind = 'insumos' | 'produtos';
type SituacaoFiltro = 'todos' | 'negativos' | 'criticos' | 'atencao' | 'com_pedido' | 'pend_manual';
type SortKey = 'codigo' | 'descricao' | 'saldo' | 'disponivel' | 'situacao';
type PendingManualMap = Record<string, { entrada: number; saida: number; net: number }>;

interface EstoqueViewProps {
  mode: EstoqueMode;
  onBackToHub: () => void;
  initialInsumosSubTab?: 'todas' | 'mp' | 'emb' | 'mat';
  onOpenManualOrder?: (prefill: ManualOrderPrefill) => void;
}

function activeTabForMode(mode: EstoqueMode): DataKind {
  if (mode === 'coloracao' || mode === 'apoio' || mode === 'produtos') return 'produtos';
  return 'insumos';
}

function lockedInsumosSubTab(mode: EstoqueMode): 'mp' | 'emb' | null {
  if (mode === 'materia_prima') return 'mp';
  if (mode === 'embalagens') return 'emb';
  return null;
}

interface ProductCalculationResult {
  codigo: string;
  descricao: string;
  linha_prefix: string;
  nome_linha: string;
  base: string | null;
  base_codigo?: string | null;
  categoria_produto?: string | null;
  fase: string | null;
  estoque: number;
  producao: number;
  pedidos_aberto: number;
  estoque_futuro: number;
  estoque_futuro_com_producao: number;
  status: string;
  status_label: string;
  producao_recomendada: number;
  media_vendas: number;
}

interface DemandResultWithIgnored {
  itemCode: string;
  description: string;
  unit: string;
  categoryId: string | null;
  categoryName: string;
  currentStock: number;
  reservedQty: number;
  reservedQtyOrdens?: number;
  inProduction: number;
  inOrders: number;
  overallAvg: number;
  urgency: string;
  notes: string | null;
}

// Extra info from /api/estoque/item-info/:code
interface InvoiceInfo {
  id: number;
  invoiceNumber: string;
  itemCode: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalValue: number;
  supplierName: string;
  supplierId: string;
  invoiceDate: string;
}

interface PendingOrderInfo {
  nPedido: number;
  dPedido: string | null;
  cNomeF: string | null;
  nQtde: number;
  nChegou: number;
  nPreco: number;
}

interface ProductLoteInfo {
  id: string;
  quantity: number;
  date: string;
  documentNumber: string | null;
  details: string | null;
}

interface ItemExtraInfo {
  invoices: InvoiceInfo[];
  pendingOrders: PendingOrderInfo[];
  formulation: FormulationLine[];
  lotes: ProductLoteInfo[];
}

const MODE_CONFIGS: Record<EstoqueMode, { title: string; subtitle: string; icon: typeof Layers; pageName: string }> = {
  materia_prima: {
    title: 'Matéria-Prima',
    subtitle: 'Estoque de insumos químicos e matérias-primas — consulta, movimentações e contagens.',
    icon: Database,
    pageName: 'Módulo de Estoque > Matéria-Prima',
  },
  embalagens: {
    title: 'Embalagens',
    subtitle: 'Frascos, rótulos, tampas e demais embalagens — movimentação e saldo por item.',
    icon: Boxes,
    pageName: 'Módulo de Estoque > Embalagens',
  },
  coloracao: {
    title: 'Coloração',
    subtitle: 'Produtos de coloração — estoque, lotes produzidos e movimentações.',
    icon: Palette,
    pageName: 'Módulo de Estoque > Coloração',
  },
  apoio: {
    title: 'Material de Apoio',
    subtitle: 'Materiais de apoio à produção — consulta de saldo e histórico de movimentações.',
    icon: Tag,
    pageName: 'Módulo de Estoque > Material de Apoio',
  },
  insumos: {
    title: 'Insumos',
    subtitle: 'Níveis de estoque de matérias-primas químicas, essências, embalagens e materiais de consumo com histórico de movimentações.',
    icon: Layers,
    pageName: 'Módulo de Estoque > Insumos',
  },
  produtos: {
    title: 'Produtos acabados',
    subtitle: 'Consulta de saldo, produção e pedidos em aberto.',
    icon: Package,
    pageName: 'Módulo de Estoque > Produtos',
  },
};

export default function EstoqueView({
  mode = 'materia_prima',
  onBackToHub,
  initialInsumosSubTab,
  onOpenManualOrder,
}: EstoqueViewProps) {
  const activeTab = activeTabForMode(mode);
  const lockedSub = lockedInsumosSubTab(mode);
  const [insumosSubTab, setInsumosSubTab] = useState<'todas' | 'mp' | 'emb' | 'mat'>(
    initialInsumosSubTab ?? lockedSub ?? 'todas'
  );
  const [painel, setPainel] = useState<'consulta' | 'contagem'>('consulta');
  const [focusContagemCode, setFocusContagemCode] = useState<string | null>(null);

  useEffect(() => {
    if (initialInsumosSubTab) {
      setInsumosSubTab(initialInsumosSubTab);
      return;
    }
    if (lockedSub) setInsumosSubTab(lockedSub);
  }, [lockedSub, initialInsumosSubTab]);

  const config = MODE_CONFIGS[mode];
  
  // Data States
  const [demands, setDemands] = useState<DemandResultWithIgnored[]>([]);
  const [products, setProducts] = useState<ProductCalculationResult[]>([]);
  const [comprasPendentes, setComprasPendentes] = useState<Record<string, number>>({});
  const [pendingManualByItem, setPendingManualByItem] = useState<PendingManualMap>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [situacaoFiltro, setSituacaoFiltro] = useState<SituacaoFiltro>('todos');
  const [sortKey, setSortKey] = useState<SortKey>('descricao');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Side Drawer States
  const [selectedItem, setSelectedItem] = useState<{
    code: string;
    description: string;
    unit: string;
    type: 'insumo' | 'produto' | 'material';
    stock: number;
  } | null>(null);
  const [drawerTab, setDrawerTab] = useState<'movimentacoes' | 'movimento_erp' | 'formulacao' | 'notas' | 'pedidos' | 'lotes' | 'similar'>('movimentacoes');
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [formulation, setFormulation] = useState<FormulationLine[]>([]);
  const [extraInfo, setExtraInfo] = useState<ItemExtraInfo | null>(null);
  const [productPendingOrders, setProductPendingOrders] = useState<any>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [similarItems, setSimilarItems] = useState<any[]>([]);
  const [similarSearch, setSimilarSearch] = useState('');
  const [allItems, setAllItems] = useState<any[]>([]);
  const { avisar, aviso } = useAviso();

  const reloadSimilarItems = async (code: string) => {
    try {
      const data = await api.getSimilarItems(code);
      setSimilarItems(data || []);
    } catch (e) {
      console.error("Erro ao carregar insumos semelhantes:", e);
    }
  };

  // Invoice detail modal state
  const [selectedInvoice, setSelectedInvoice] = useState<any | null>(null);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);

  const handleOpenInvoiceDetail = async (invoiceNumber: string, supplierId: string | null) => {
    setInvoiceLoading(true);
    setSelectedInvoice(null);
    setInvoiceError(null);
    try {
      const params = new URLSearchParams();
      if (supplierId) params.set('supplier_id', supplierId);
      const res = await apiFetch(`/compras/notas/${invoiceNumber}?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Erro HTTP ${res.status} ao carregar a nota fiscal.`);
      }
      setSelectedInvoice(await res.json());
    } catch (e: unknown) {
      setInvoiceError(e instanceof Error ? e.message : 'Não foi possível carregar os detalhes da nota fiscal.');
    } finally {
      setInvoiceLoading(false);
    }
  };

  // Load Main Data
  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const pendingManualPromise = apiFetch('/estoque/ordens-manuais/pendencias/por-item')
        .then(async (r) => {
          if (!r.ok) return {} as PendingManualMap;
          const rows: { itemCode: string; entrada: number; saida: number; net: number }[] = await r.json();
          const map: PendingManualMap = {};
          for (const row of rows || []) {
            map[row.itemCode.trim()] = {
              entrada: Number(row.entrada) || 0,
              saida: Number(row.saida) || 0,
              net: Number(row.net) || 0,
            };
          }
          return map;
        })
        .catch(() => ({} as PendingManualMap));

      if (activeTab === 'produtos') {
        const params = new URLSearchParams({ limit: '5000' });
        if (mode === 'coloracao') params.set('categoria', 'cat_coloracao');
        if (mode === 'apoio') params.set('categoria', 'cat_apoio');
        const [res, comprasRes, pendingMap] = await Promise.all([
          apiFetch(`/products?${params.toString()}`),
          apiFetch('/estoque/compras-pendentes'),
          pendingManualPromise,
        ]);
        if (!res.ok) {
          throw new Error(`Não foi possível carregar o estoque de produtos (HTTP ${res.status}).`);
        }
        const data = await res.json();
        setProducts(data.items || []);
        if (comprasRes.ok) {
          const rows: { code: string; pendente: number }[] = await comprasRes.json();
          const mapa: Record<string, number> = {};
          for (const row of rows) mapa[row.code.trim()] = Number(row.pendente) || 0;
          setComprasPendentes(mapa);
        }
        setPendingManualByItem(pendingMap);
      } else {
        const categoryId =
          mode === 'materia_prima' ? 'cat_mp'
          : mode === 'embalagens' ? 'cat_emb'
          : mode === 'insumos' ? undefined
          : undefined;
        const [demandsData, pendingMap] = await Promise.all([
          api.getDemands(categoryId),
          pendingManualPromise,
        ]);
        setDemands(demandsData as any);
        setPendingManualByItem(pendingMap);
      }
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : 'Não foi possível carregar os dados de estoque.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData(false);
    (window as any).__current_page__ = config.pageName;
  }, [mode]);

  // Click handler to open detail drawer
  const handleOpenDrawer = async (
    code: string,
    description: string,
    unit: string,
    type: 'insumo' | 'produto' | 'material',
    stock: number
  ) => {
    setSelectedItem({ code, description, unit, type, stock });
    setDrawerLoading(true);
    setDrawerError(null);
    setMovements([]);
    setFormulation([]);
    setExtraInfo(null);
    setProductPendingOrders(null);
    
    // Choose default drawer tab based on type
    if (type === 'produto') {
      setDrawerTab('formulacao');
    } else {
      setDrawerTab('movimentacoes');
    }

    try {
      // Fetch movements
      const movRes = await apiFetch(`/estoque/movimentacoes/${code}`);
      if (movRes.ok) {
        setMovements(await movRes.json());
      }

      // Fetch pending sales/purchase orders if product
      if (type === 'produto') {
        const pedRes = await apiFetch(`/produtos/${code}/pedidos-pendentes`);
        if (pedRes.ok) {
          setProductPendingOrders(await pedRes.json());
        }
      }

      // Fetch extra info (invoices, pending orders, formulation, lotes)
      const extraRes = await apiFetch(`/estoque/item-info/${code}`);
      if (extraRes.ok) {
        const extra: ItemExtraInfo = await extraRes.json();
        setExtraInfo(extra);
        if (extra.formulation.length > 0) {
          setFormulation(extra.formulation);
        }
      }

      // Fallback: If finished product and formulation not from item-info, fetch directly
      if (type === 'produto') {
        const formRes = await apiFetch(`/produtos/formulacao/${code}`);
        if (formRes.ok) {
          const formData = await formRes.json();
          if (formData.length > 0) {
            setFormulation(formData);
          }
        }
      }

      if (type !== 'produto') {
        try {
          const simData = await api.getSimilarItems(code);
          setSimilarItems(simData || []);
          const allData = await api.getItems();
          setAllItems(allData || []);
        } catch (e) {
          console.error("Erro ao carregar dados de semelhantes:", e);
        }
      }
    } catch (e) {
      console.error("Erro ao carregar detalhes do item:", e);
      setDrawerError("Erro ao carregar os dados de rastreabilidade.");
    } finally {
      setDrawerLoading(false);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'saldo' || key === 'disponivel' ? 'asc' : 'asc');
    }
  };

  const baseDemands = useMemo(() => {
    if (activeTab !== 'insumos') return [];
    let list = demands;
    const sub = lockedSub ?? insumosSubTab;
    if (sub === 'mp') {
      list = list.filter((d) => d.itemCode.startsWith('9.15.'));
    } else if (sub === 'emb') {
      list = list.filter((d) => d.itemCode.startsWith('9.') && !d.itemCode.startsWith('9.15.'));
    } else if (sub === 'mat') {
      list = list.filter((d) => d.itemCode.startsWith('08.'));
    }
    return list;
  }, [demands, activeTab, insumosSubTab, lockedSub]);

  // Filter demands based on activeTab, insumosSubTab, situation and search
  const filteredDemands = useMemo(() => {
    if (activeTab !== 'insumos') return [];
    let list = baseDemands;

    if (situacaoFiltro === 'negativos') list = list.filter((d) => d.currentStock < 0);
    else if (situacaoFiltro === 'criticos') list = list.filter((d) => d.urgency === 'critical');
    else if (situacaoFiltro === 'atencao') list = list.filter((d) => d.urgency === 'warning');
    else if (situacaoFiltro === 'com_pedido') list = list.filter((d) => d.inOrders > 0);
    else if (situacaoFiltro === 'pend_manual') {
      list = list.filter((d) => Boolean(pendingManualByItem[d.itemCode.trim()]));
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (d) =>
          d.itemCode.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q),
      );
    }

    const rankUrgency: Record<string, number> = { critical: 0, warning: 1, ok: 2 };
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'codigo') cmp = a.itemCode.localeCompare(b.itemCode);
      else if (sortKey === 'descricao') cmp = a.description.localeCompare(b.description, 'pt-BR');
      else if (sortKey === 'saldo' || sortKey === 'disponivel') cmp = a.currentStock - b.currentStock;
      else cmp = (rankUrgency[a.urgency] ?? 9) - (rankUrgency[b.urgency] ?? 9);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [baseDemands, activeTab, situacaoFiltro, pendingManualByItem, search, sortKey, sortDir]);

  const filteredProducts = useMemo(() => {
    if (activeTab !== 'produtos') return [];
    let list = products;

    if (situacaoFiltro === 'negativos') list = list.filter((p) => p.estoque < 0);
    else if (situacaoFiltro === 'criticos') list = list.filter((p) => p.status === 'critico');
    else if (situacaoFiltro === 'atencao') list = list.filter((p) => p.status === 'ordem');
    else if (situacaoFiltro === 'com_pedido') {
      list = list.filter((p) => (Number(p.pedidos_aberto) || 0) > 0 || (comprasPendentes[p.codigo.trim()] || 0) > 0);
    } else if (situacaoFiltro === 'pend_manual') {
      list = list.filter((p) => Boolean(pendingManualByItem[p.codigo.trim()]));
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.codigo.toLowerCase().includes(q) ||
          p.descricao.toLowerCase().includes(q),
      );
    }

    const rankStatus: Record<string, number> = { critico: 0, ordem: 1, saudavel: 2, abundante: 3 };
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'codigo') cmp = a.codigo.localeCompare(b.codigo);
      else if (sortKey === 'descricao') cmp = a.descricao.localeCompare(b.descricao, 'pt-BR');
      else if (sortKey === 'saldo') cmp = a.estoque - b.estoque;
      else if (sortKey === 'disponivel') {
        const da = a.estoque - (Number(a.pedidos_aberto) || 0);
        const db = b.estoque - (Number(b.pedidos_aberto) || 0);
        cmp = da - db;
      } else {
        cmp = (rankStatus[a.status] ?? 9) - (rankStatus[b.status] ?? 9);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [products, activeTab, situacaoFiltro, comprasPendentes, pendingManualByItem, search, sortKey, sortDir]);

  const resumoSituacao = useMemo(() => {
    if (activeTab === 'produtos') {
      let negativos = 0;
      let criticos = 0;
      let atencao = 0;
      let comPedido = 0;
      let pendManual = 0;
      for (const p of products) {
        if (p.estoque < 0) negativos++;
        if (p.status === 'critico') criticos++;
        if (p.status === 'ordem') atencao++;
        if ((Number(p.pedidos_aberto) || 0) > 0 || (comprasPendentes[p.codigo.trim()] || 0) > 0) comPedido++;
        if (pendingManualByItem[p.codigo.trim()]) pendManual++;
      }
      return { total: products.length, negativos, criticos, atencao, comPedido, pendManual };
    }
    let negativos = 0;
    let criticos = 0;
    let atencao = 0;
    let comPedido = 0;
    let pendManual = 0;
    for (const d of baseDemands) {
      if (d.currentStock < 0) negativos++;
      if (d.urgency === 'critical') criticos++;
      if (d.urgency === 'warning') atencao++;
      if (d.inOrders > 0) comPedido++;
      if (pendingManualByItem[d.itemCode.trim()]) pendManual++;
    }
    return { total: baseDemands.length, negativos, criticos, atencao, comPedido, pendManual };
  }, [activeTab, products, baseDemands, comprasPendentes, pendingManualByItem]);

  const formatCurrency = (val: number) =>
    val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const formatDate = (d: string | null) => {
    if (!d) return '-';
    try {
      const date = new Date(d);
      return date.toLocaleDateString('pt-BR');
    } catch {
      return d;
    }
  };

  // Drawer tab list depends on item type
  const drawerTabs = useMemo(() => {
    if (!selectedItem) return [];
    const tabs: { id: typeof drawerTab; label: string; icon: any }[] = [];
    
    if (selectedItem.type === 'produto') {
      tabs.push({ id: 'formulacao', label: 'Formulação', icon: FileSpreadsheet });
      tabs.push({ id: 'lotes', label: 'Lotes Produzidos', icon: Package });
      tabs.push({ id: 'movimentacoes', label: 'Movimentações', icon: ArrowUpRight });
      tabs.push({ id: 'pedidos', label: 'Pedidos em Aberto', icon: Truck });
    } else {
      tabs.push({ id: 'formulacao', label: 'Usado em Produtos', icon: Layers });
      tabs.push({ id: 'movimentacoes', label: 'Movimentações', icon: ArrowUpRight });
      tabs.push({ id: 'movimento_erp', label: 'Movimentação ERP', icon: ArrowUpRight });
      tabs.push({ id: 'notas', label: 'Notas Fiscais', icon: Receipt });
      tabs.push({ id: 'pedidos', label: 'Pedidos Pendentes', icon: Truck });
      tabs.push({ id: 'similar', label: 'Semelhantes', icon: Link });
    }
    return tabs;
  }, [selectedItem]);

  const catalogoContagem = useMemo((): CatalogoContagem[] => {
    if (activeTab === 'produtos') {
      return products.map((p) => ({
        code: p.codigo,
        description: p.descricao,
        unit: 'UN',
        saldo: Number(p.estoque) || 0,
        reservado: Number(p.pedidos_aberto) || 0,
        emPedido: comprasPendentes[p.codigo.trim()] || 0,
      }));
    }
    const sub = lockedSub ?? insumosSubTab;
    let list = demands;
    if (sub === 'mp') list = list.filter((d) => d.itemCode.startsWith('9.15.'));
    else if (sub === 'emb') list = list.filter((d) => d.itemCode.startsWith('9.') && !d.itemCode.startsWith('9.15.'));
    else if (sub === 'mat') list = list.filter((d) => d.itemCode.startsWith('08.'));
    return list.map((d) => ({
      code: d.itemCode,
      description: d.description,
      unit: d.unit || 'UN',
      saldo: Number(d.currentStock) || 0,
      reservado: Number(d.reservedQtyOrdens) || 0,
      emPedido: Number(d.inOrders) || 0,
    }));
  }, [activeTab, products, demands, lockedSub, insumosSubTab, comprasPendentes]);

  const sidebarItems = mode === 'insumos'
    ? [
        { id: 'todas', label: 'Todas', icon: Layers },
        { id: 'mp', label: 'Matéria-prima', icon: Database },
        { id: 'emb', label: 'Embalagens', icon: Boxes },
        { id: 'mat', label: 'Materiais', icon: Tag },
        { id: 'contagem', label: 'Contagem', icon: Calculator },
      ]
    : [
        { id: 'consulta', label: 'Consulta', icon: config.icon },
        { id: 'contagem', label: 'Contagem', icon: Calculator },
      ];

  return (
    <AppLayout
      moduleTitle={config.title}
      onBackToHub={onBackToHub}
      sidebarItems={sidebarItems}
      activeTab={painel === 'consulta' ? (mode === 'insumos' ? (lockedSub ?? insumosSubTab) : 'consulta') : painel}
      onTabChange={(id) => {
        if (id === 'contagem') {
          setPainel('contagem');
          return;
        }
        setPainel('consulta');
        if (id === 'todas' || id === 'mp' || id === 'emb' || id === 'mat') setInsumosSubTab(id);
      }}
      headerActions={
        <Button
          variant="secondary"
          size="sm"
          loading={loading}
          onClick={() => void loadData(false)}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Atualizar
        </Button>
      }
    >
      {painel === 'contagem' ? (
        <ListaContagem
          escopo={mode}
          catalogo={catalogoContagem}
          tipo={activeTab === 'produtos' ? 'produto' : 'insumo'}
          focusCode={focusContagemCode}
          onSaldosAtualizados={() => void loadData(true)}
          onGerarOrdemManual={onOpenManualOrder}
        />
      ) : (
        <div className="space-y-3">
          <FilterToolbar
            search={search}
            onSearchChange={setSearch}
            placeholder="Buscar por código ou descrição..."
          >
            {(
              [
                { id: 'todos', label: `Todos (${resumoSituacao.total})` },
                { id: 'negativos', label: `Negativos (${resumoSituacao.negativos})` },
                { id: 'criticos', label: `Críticos (${resumoSituacao.criticos})` },
                { id: 'atencao', label: `Atenção (${resumoSituacao.atencao})` },
                { id: 'com_pedido', label: `Com pedido (${resumoSituacao.comPedido})` },
                ...(resumoSituacao.pendManual > 0
                  ? [{ id: 'pend_manual' as const, label: `Pend. manual (${resumoSituacao.pendManual})` }]
                  : []),
              ] as { id: SituacaoFiltro; label: string }[]
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setSituacaoFiltro(pill.id)}
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer max-md:min-h-10',
                  situacaoFiltro === pill.id
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50',
                )}
              >
                {pill.label}
              </button>
            ))}

            <div className="md:hidden flex items-center gap-1.5">
              <ArrowUpDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              <select
                aria-label="Ordenar por"
                value={`${sortKey}:${sortDir}`}
                onChange={(e) => {
                  const [k, d] = e.target.value.split(':') as [SortKey, 'asc' | 'desc'];
                  setSortKey(k);
                  setSortDir(d);
                }}
                className="text-xs border border-zinc-200 rounded-lg px-2 py-1.5 bg-white text-zinc-700 min-h-10"
              >
                <option value="descricao:asc">Descrição (A-Z)</option>
                <option value="codigo:asc">Código (A-Z)</option>
                <option value="saldo:asc">Menor saldo</option>
                <option value="saldo:desc">Maior saldo</option>
                {activeTab === 'produtos' && <option value="disponivel:asc">Menor disponível</option>}
                <option value="situacao:asc">Mais urgentes</option>
              </select>
            </div>
          </FilterToolbar>

          {loadError ? (
            <ErrorState
              mensagem={loadError}
              onTentarNovamente={() => void loadData(false)}
            />
          ) : loading ? (
            <LoadingState mensagem="Carregando estoque…" />
          ) : activeTab === 'produtos' ? (
            filteredProducts.length === 0 ? (
              <EmptyState
                titulo="Nenhum produto encontrado"
                descricao={search || situacaoFiltro !== 'todos' ? 'Nenhum item corresponde aos filtros aplicados.' : undefined}
                acao={
                  (search || situacaoFiltro !== 'todos') ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSearch('');
                        setSituacaoFiltro('todos');
                      }}
                    >
                      Limpar filtros
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <TabelaResponsiva
                mobileCards={filteredProducts.map((p) => {
                  const pedidoVenda = Number(p.pedidos_aberto) || 0;
                  const pedidoCompra = comprasPendentes[p.codigo.trim()] || 0;
                  const disponivel = p.estoque - pedidoVenda;
                  const pendManual = pendingManualByItem[p.codigo.trim()];
                  const badgeVar =
                    p.status === 'critico' ? 'erro' : p.status === 'ordem' ? 'alerta' : p.status === 'saudavel' ? 'sucesso' : 'neutro';
                  return (
                    <button
                      key={p.codigo}
                      type="button"
                      onClick={() => handleOpenDrawer(p.codigo, p.descricao, 'UN', 'produto', p.estoque)}
                      className="w-full text-left bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-2.5 active:bg-zinc-50 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-zinc-900 leading-snug">{p.descricao}</p>
                          <p className="font-mono text-xs text-zinc-500">{p.codigo}</p>
                        </div>
                        <StatusBadge variante={badgeVar}>{p.status_label}</StatusBadge>
                      </div>
                      <div className="grid grid-cols-3 gap-2 bg-zinc-50 rounded-lg p-2.5 text-xs">
                        <div>
                          <span className="text-[11px] font-bold uppercase text-zinc-500 block">Saldo</span>
                          <span className={cn('font-mono font-bold tabular-nums', p.estoque < 0 ? 'text-rose-700' : 'text-zinc-900')}>
                            {p.estoque.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} UN
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] font-bold uppercase text-zinc-500 block">Disponível</span>
                          <span className={cn('font-mono font-bold tabular-nums', disponivel < 0 ? 'text-rose-700' : 'text-zinc-900')}>
                            {disponivel.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] font-bold uppercase text-zinc-500 block">Produção</span>
                          <span className="font-mono text-zinc-700 tabular-nums">
                            {p.producao > 0 ? p.producao.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}
                          </span>
                        </div>
                      </div>
                      {(pedidoVenda > 0 || pedidoCompra > 0 || pendManual) && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-600">
                          {pedidoVenda > 0 && <span>Venda: <b className="text-zinc-900">{pedidoVenda.toLocaleString('pt-BR')}</b></span>}
                          {pedidoCompra > 0 && <span>Compra: <b className="text-zinc-900">{pedidoCompra.toLocaleString('pt-BR')}</b></span>}
                          {pendManual && (
                            <StatusBadge variante={pendManual.net >= 0 ? 'sucesso' : 'alerta'}>
                              Manual {pendManual.net >= 0 ? '+' : ''}{pendManual.net.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                            </StatusBadge>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              >
                <thead className="bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold uppercase tracking-wide text-zinc-500 sticky top-0">
                  <tr>
                    <th className="px-4 py-3">
                      <button type="button" onClick={() => toggleSort('descricao')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer">
                        Item <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => toggleSort('saldo')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer ml-auto">
                        Saldo <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">Em produção</th>
                    <th className="px-4 py-3 text-right">Pedido de venda</th>
                    <th className="px-4 py-3 text-right">Pedido de compra</th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => toggleSort('disponivel')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer ml-auto">
                        Disponível <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => toggleSort('situacao')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer ml-auto">
                        Situação <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {filteredProducts.map((p) => {
                    const pedidoVenda = Number(p.pedidos_aberto) || 0;
                    const pedidoCompra = comprasPendentes[p.codigo.trim()] || 0;
                    const disponivel = p.estoque - pedidoVenda;
                    const pendManual = pendingManualByItem[p.codigo.trim()];
                    const badgeVar =
                      p.status === 'critico' ? 'erro' : p.status === 'ordem' ? 'alerta' : p.status === 'saudavel' ? 'sucesso' : 'neutro';
                    return (
                      <tr
                        key={p.codigo}
                        onClick={() => handleOpenDrawer(p.codigo, p.descricao, 'UN', 'produto', p.estoque)}
                        className="hover:bg-zinc-50 cursor-pointer"
                      >
                        <td className="px-4 py-3 max-w-[28rem]">
                          <div className="flex items-center gap-2">
                            <div className="min-w-0">
                              <p className="font-medium text-zinc-900 truncate">{p.descricao}</p>
                              <p className="font-mono text-[11px] text-zinc-400">{p.codigo}</p>
                            </div>
                            {pendManual && (
                              <StatusBadge variante={pendManual.net >= 0 ? 'sucesso' : 'alerta'} title="Ordens manuais em aberto">
                                {pendManual.net >= 0 ? '+' : ''}{pendManual.net.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} manual
                              </StatusBadge>
                            )}
                          </div>
                        </td>
                        <td className={cn('px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold', p.estoque < 0 ? 'text-rose-700' : 'text-zinc-900')}>
                          {p.estoque.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} <span className="font-sans text-zinc-400">UN</span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-zinc-500">{p.producao > 0 ? p.producao.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-zinc-500">{pedidoVenda > 0 ? pedidoVenda.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}</td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-zinc-500">{pedidoCompra > 0 ? pedidoCompra.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}</td>
                        <td className={cn('px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold', disponivel < 0 ? 'text-rose-700' : 'text-zinc-900')}>
                          {disponivel.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <StatusBadge variante={badgeVar}>{p.status_label}</StatusBadge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TabelaResponsiva>
            )
          ) : filteredDemands.length === 0 ? (
            <EmptyState
              titulo="Nenhum item encontrado"
              descricao={search || situacaoFiltro !== 'todos' ? 'Nenhum insumo corresponde aos filtros aplicados.' : undefined}
              acao={
                (search || situacaoFiltro !== 'todos') ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setSituacaoFiltro('todos');
                    }}
                  >
                    Limpar filtros
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <TabelaResponsiva
              mobileCards={filteredDemands.map((d) => {
                const pendManual = pendingManualByItem[d.itemCode.trim()];
                const badgeVar = d.urgency === 'critical' ? 'erro' : d.urgency === 'warning' ? 'alerta' : 'sucesso';
                const badgeLabel = d.urgency === 'critical' ? 'Crítico' : d.urgency === 'warning' ? 'Atenção' : 'Ok';
                return (
                  <button
                    key={d.itemCode}
                    type="button"
                    onClick={() =>
                      handleOpenDrawer(
                        d.itemCode,
                        d.description,
                        d.unit,
                        d.itemCode.startsWith('08.') ? 'material' : 'insumo',
                        d.currentStock,
                      )
                    }
                    className="w-full text-left bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-2.5 active:bg-zinc-50 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-zinc-900 leading-snug">{d.description}</p>
                        <p className="font-mono text-xs text-zinc-500">{d.itemCode}</p>
                      </div>
                      <StatusBadge variante={badgeVar}>{badgeLabel}</StatusBadge>
                    </div>
                    <div className="grid grid-cols-3 gap-2 bg-zinc-50 rounded-lg p-2.5 text-xs">
                      <div>
                        <span className="text-[11px] font-bold uppercase text-zinc-500 block">Saldo</span>
                        <span className={cn('font-mono font-bold tabular-nums', d.currentStock < 0 ? 'text-rose-700' : 'text-zinc-900')}>
                          {d.currentStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {d.unit}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] font-bold uppercase text-zinc-500 block">Reserva</span>
                        <span className="font-mono text-zinc-700 tabular-nums">
                          {(d.reservedQtyOrdens ?? 0) > 0 ? (d.reservedQtyOrdens ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] font-bold uppercase text-zinc-500 block">Compra</span>
                        <span className="font-mono text-zinc-700 tabular-nums">
                          {d.inOrders > 0 ? d.inOrders.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}
                        </span>
                      </div>
                    </div>
                    {pendManual && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        {pendManual.entrada > 0 && (
                          <StatusBadge variante="sucesso">+{pendManual.entrada.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} CEI aberta</StatusBadge>
                        )}
                        {pendManual.saida > 0 && (
                          <StatusBadge variante="alerta">-{pendManual.saida.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} CSI aberta</StatusBadge>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            >
              <thead className="bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold uppercase tracking-wide text-zinc-500 sticky top-0">
                <tr>
                  <th className="px-4 py-3">
                    <button type="button" onClick={() => toggleSort('descricao')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer">
                      Item <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 text-right">
                    <button type="button" onClick={() => toggleSort('saldo')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer ml-auto">
                      Saldo <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 text-right">Reserva de produção</th>
                  <th className="px-4 py-3 text-right">Pedido de compra</th>
                  <th className="px-4 py-3 text-right">Pend. manual</th>
                  <th className="px-4 py-3 text-right">
                    <button type="button" onClick={() => toggleSort('situacao')} className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer ml-auto">
                      Situação <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {filteredDemands.map((d) => {
                  const pendManual = pendingManualByItem[d.itemCode.trim()];
                  const badgeVar = d.urgency === 'critical' ? 'erro' : d.urgency === 'warning' ? 'alerta' : 'sucesso';
                  const badgeLabel = d.urgency === 'critical' ? 'Crítico' : d.urgency === 'warning' ? 'Atenção' : 'Ok';
                  return (
                    <tr
                      key={d.itemCode}
                      onClick={() =>
                        handleOpenDrawer(
                          d.itemCode,
                          d.description,
                          d.unit,
                          d.itemCode.startsWith('08.') ? 'material' : 'insumo',
                          d.currentStock,
                        )
                      }
                      className="hover:bg-zinc-50 cursor-pointer"
                    >
                      <td className="px-4 py-3 max-w-[32rem]">
                        <p className="font-medium text-zinc-900 truncate">{d.description}</p>
                        <p className="font-mono text-[11px] text-zinc-400">{d.itemCode}</p>
                      </td>
                      <td className={cn('px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold', d.currentStock < 0 ? 'text-rose-700' : 'text-zinc-900')}>
                        {d.currentStock.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} <span className="font-sans text-zinc-400">{d.unit}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-zinc-500">
                        {(d.reservedQtyOrdens ?? 0) > 0 ? (d.reservedQtyOrdens ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-zinc-500">
                        {d.inOrders > 0 ? d.inOrders.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {pendManual ? (
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {pendManual.entrada > 0 && (
                              <StatusBadge variante="sucesso">+{pendManual.entrada.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</StatusBadge>
                            )}
                            {pendManual.saida > 0 && (
                              <StatusBadge variante="alerta">-{pendManual.saida.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</StatusBadge>
                            )}
                          </div>
                        ) : (
                          <span className="text-zinc-400 font-mono text-xs">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <StatusBadge variante={badgeVar}>{badgeLabel}</StatusBadge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TabelaResponsiva>
          )}
        </div>
      )}

      {/* Side Detail Drawer (Movimentações, Fórmula, Notas, Pedidos, Lotes) */}
      <Drawer
        isOpen={Boolean(selectedItem)}
        onClose={() => setSelectedItem(null)}
        badge={selectedItem?.type === 'insumo' ? 'Insumo' : selectedItem?.type === 'material' ? 'Material' : 'Produto Acabado'}
        title={selectedItem?.description || ''}
        subtitle={selectedItem ? `${selectedItem.code} | Estoque Atual: ${selectedItem.stock.toLocaleString('pt-BR')} ${selectedItem.unit}` : undefined}
        tabs={drawerTabs.map(tab => ({ id: tab.id, label: tab.label, icon: tab.icon }))}
        activeTab={drawerTab}
        onTabChange={(tabId) => setDrawerTab(tabId as any)}
        size="xl"
        loading={drawerLoading}
        loadingText="Carregando informações..."
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex flex-wrap items-center gap-2">
              {selectedItem && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Calculator className="h-3.5 w-3.5" />}
                  onClick={() => {
                    const code = selectedItem.code;
                    setSelectedItem(null);
                    setFocusContagemCode(code);
                    setPainel('contagem');
                  }}
                >
                  Contar item
                </Button>
              )}
              {selectedItem && selectedItem.type !== 'produto' && onOpenManualOrder && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<ArrowUpFromLine className="h-3.5 w-3.5 text-amber-700" />}
                    onClick={() => {
                      const item = selectedItem;
                      setSelectedItem(null);
                      onOpenManualOrder({
                        kind: 'saida',
                        items: [{ itemCode: item.code, description: item.description, unit: item.unit || 'UN' }],
                      });
                    }}
                  >
                    Nova Saída (CSI)
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<ArrowDownToLine className="h-3.5 w-3.5 text-emerald-700" />}
                    onClick={() => {
                      const item = selectedItem;
                      setSelectedItem(null);
                      onOpenManualOrder({
                        kind: 'entrada',
                        items: [{ itemCode: item.code, description: item.description, unit: item.unit || 'UN' }],
                      });
                    }}
                  >
                    Nova Entrada (CEI)
                  </Button>
                </>
              )}
            </div>
            <Button variant="primary" size="md" onClick={() => setSelectedItem(null)}>
              Fechar Painel
            </Button>
          </div>
        }
      >
        <div className="space-y-6">
              {selectedItem && pendingManualByItem[selectedItem.code.trim()] && (
                <BannerAviso
                  variante="info"
                  mensagem={
                    <>
                      Ordens manuais em aberto (não lançadas no ERP):
                      {pendingManualByItem[selectedItem.code.trim()].entrada > 0 && (
                        <> <b>+{pendingManualByItem[selectedItem.code.trim()].entrada.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</b> entrada (CEI)</>
                      )}
                      {pendingManualByItem[selectedItem.code.trim()].saida > 0 && (
                        <> <b>-{pendingManualByItem[selectedItem.code.trim()].saida.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</b> saída (CSI)</>
                      )}
                    </>
                  }
                />
              )}
              {!selectedItem ? null : drawerLoading ? (
                <LoadingState mensagem="Carregando informações…" />
              ) : drawerError ? (
                <BannerAviso variante="erro" mensagem={drawerError} />
              ) : drawerTab === 'formulacao' ? (
                /* Product Recipe Formulation Table OR Insumo Usage */
                <div className="space-y-4">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
                    <Info className="h-3.5 w-3.5 text-zinc-400" />
                    {selectedItem.type === 'produto' 
                      ? 'Ingredientes necessários para fabricar um lote deste produto.'
                      : 'Produtos que utilizam este insumo em suas formulações.'}
                  </div>
                  {formulation.length === 0 ? (
                    <div className="text-center py-12 text-zinc-400">
                      {selectedItem.type === 'produto'
                        ? 'Nenhuma fórmula registrada para este produto.'
                        : 'Este item não faz parte da fórmula de nenhum produto registrado.'}
                    </div>
                  ) : selectedItem.type === 'produto' ? (
                    // Separate ingredients into Matérias-Primas and Embalagens
                    (() => {
                      const rawMaterials = formulation.filter(line => line.ingredientCode.startsWith('9.15.'));
                      const packaging = formulation.filter(line => !line.ingredientCode.startsWith('9.15.'));
                      return (
                        <div className="space-y-6">
                          {rawMaterials.length > 0 && (
                            <div className="space-y-2">
                              <h4 className="text-xs font-bold text-zinc-700 uppercase tracking-wider px-1">
                                Matérias-Primas ({rawMaterials.length})
                              </h4>
                              <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm">
                                <table className="w-full text-left text-xs whitespace-nowrap">
                                  <thead className="bg-zinc-50 text-zinc-500 font-semibold border-b border-zinc-200">
                                    <tr>
                                      <th className="px-4 py-3">Código</th>
                                      <th className="px-4 py-3">Descrição Ingrediente</th>
                                      <th className="px-4 py-3 text-right">Qtd</th>
                                      <th className="px-4 py-3 text-right">Percentual</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-zinc-100">
                                    {rawMaterials.map((line, idx) => (
                                      <tr key={`raw-${line.ingredientCode}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">{line.ingredientCode}</td>
                                        <td className="px-4 py-3 font-bold text-zinc-800">{line.description || 'Não especificado'}</td>
                                        <td className="px-4 py-3 text-right font-semibold">{line.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</td>
                                        <td className="px-4 py-3 text-right font-medium text-zinc-650">
                                          {line.percentage ? `${line.percentage.toFixed(2)}%` : '-'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}

                          {packaging.length > 0 && (
                            <div className="space-y-2">
                              <h4 className="text-xs font-bold text-zinc-700 uppercase tracking-wider px-1">
                                Embalagens ({packaging.length})
                              </h4>
                              <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm">
                                <table className="w-full text-left text-xs whitespace-nowrap">
                                  <thead className="bg-zinc-50 text-zinc-500 font-semibold border-b border-zinc-200">
                                    <tr>
                                      <th className="px-4 py-3">Código</th>
                                      <th className="px-4 py-3">Descrição Ingrediente</th>
                                      <th className="px-4 py-3 text-right">Qtd</th>
                                      <th className="px-4 py-3 text-right">Percentual</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-zinc-100">
                                    {packaging.map((line, idx) => (
                                      <tr key={`pack-${line.ingredientCode}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                        <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">{line.ingredientCode}</td>
                                        <td className="px-4 py-3 font-bold text-zinc-800">{line.description || 'Não especificado'}</td>
                                        <td className="px-4 py-3 text-right font-semibold">{line.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</td>
                                        <td className="px-4 py-3 text-right font-medium text-zinc-650">
                                          {line.percentage ? `${line.percentage.toFixed(2)}%` : '-'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm">
                      <table className="w-full text-left text-xs whitespace-nowrap">
                        <thead className="bg-zinc-50 text-zinc-500 font-semibold border-b border-zinc-200">
                          <tr>
                            <th className="px-4 py-3">Código</th>
                            <th className="px-4 py-3">Nome do Produto</th>
                            <th className="px-4 py-3 text-right">Qtd</th>
                            <th className="px-4 py-3 text-right">Percentual</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {formulation.map((line, idx) => (
                            <tr key={`${line.productCode}-${line.ingredientCode}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                              <td className="px-4 py-3 font-mono text-[11px] text-zinc-500">{line.productCode}</td>
                              <td className="px-4 py-3 font-bold text-zinc-800">{line.description || 'Não especificado'}</td>
                              <td className="px-4 py-3 text-right font-semibold">{line.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</td>
                              <td className="px-4 py-3 text-right font-medium text-zinc-650">
                                {line.percentage ? `${line.percentage.toFixed(2)}%` : '-'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : drawerTab === 'lotes' ? (
                /* Product Batch History */
                <div className="space-y-4">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
                    <Package className="h-3.5 w-3.5 text-zinc-400" />
                    Últimos lotes produzidos registrados no sistema.
                  </div>
                  {(!extraInfo || extraInfo.lotes.length === 0) ? (
                    <div className="text-center py-12 text-zinc-400">Nenhum lote registrado recentemente.</div>
                  ) : (
                    <div className="space-y-3">
                      {extraInfo.lotes.map((lote) => (
                        <div key={lote.id} className="bg-white border border-zinc-150 p-4 rounded-xl shadow-sm space-y-2 hover:border-zinc-300 transition-colors">
                          <div className="flex items-center justify-between">
                            <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 border border-emerald-200 text-[11px] font-bold uppercase rounded">
                              Lote Produzido
                            </span>
                            <span className="text-[11px] text-zinc-400 font-medium flex items-center gap-1">
                              <Calendar size={10} />
                              {formatDate(lote.date)}
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between pt-1">
                            <strong className="text-zinc-900 text-base font-extrabold">
                              +{lote.quantity.toLocaleString('pt-BR')} UN
                            </strong>
                            {lote.documentNumber && (
                              <span className="text-xs font-mono font-bold text-zinc-500">
                                Doc: #{lote.documentNumber}
                              </span>
                            )}
                          </div>
                          {lote.details && (
                            <p className="text-xs text-zinc-500 font-medium pt-1 border-t border-zinc-100 mt-1">
                              {lote.details}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : drawerTab === 'notas' ? (
                /* Recent Invoices for Insumos/Materiais */
                <div className="space-y-4">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
                    <Receipt className="h-3.5 w-3.5 text-zinc-400" />
                    Últimas notas fiscais de compra registradas para este item.
                  </div>
                  {(!extraInfo || extraInfo.invoices.length === 0) ? (
                    <div className="text-center py-12 text-zinc-400">Nenhuma nota fiscal encontrada para este item.</div>
                  ) : (
                    <div className="space-y-3">
                      {extraInfo.invoices.map((inv) => (
                        <button
                          key={inv.id}
                          onClick={() => handleOpenInvoiceDetail(inv.invoiceNumber, inv.supplierId)}
                          className="w-full text-left bg-white border border-zinc-150 p-4 rounded-xl shadow-sm space-y-2 hover:border-zinc-300 hover:shadow-md transition-all cursor-pointer block focus:outline-none"
                          title="Clique para ver detalhes desta nota fiscal"
                        >
                          <div className="flex items-center justify-between">
                            <span className="px-2 py-0.5 bg-zinc-50 text-zinc-700 border border-zinc-200 text-[11px] font-bold uppercase rounded">
                              NF #{inv.invoiceNumber}
                            </span>
                            <span className="text-[11px] text-zinc-400 font-medium flex items-center gap-1">
                              <Calendar size={10} />
                              {formatDate(inv.invoiceDate)}
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between pt-1">
                            <strong className="text-zinc-900 text-base font-extrabold">
                              {inv.quantity.toLocaleString('pt-BR')} {inv.unit}
                            </strong>
                            <span className="text-sm font-bold text-zinc-700">
                              {formatCurrency(inv.totalValue)}
                            </span>
                          </div>
                          <div className="flex justify-between text-xs text-zinc-500 pt-1 border-t border-zinc-100">
                            <span className="font-medium">{inv.supplierName || 'Fornecedor não informado'}</span>
                            <span className="font-semibold">P.U. {formatCurrency(inv.unitPrice)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : drawerTab === 'pedidos' ? (
                selectedItem.type === 'produto' ? (
                  /* Pending Sales Orders (Faltas) for Products */
                  <div className="space-y-4">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
                      <Truck className="h-3.5 w-3.5 text-zinc-400" />
                      Pedidos de venda abertos (PP/LB/EX/CF/AL) — faltas a faturar.
                    </div>
                    {(!productPendingOrders || !productPendingOrders.pending_sales_orders || productPendingOrders.pending_sales_orders.length === 0) ? (
                      <div className="text-center py-12 text-zinc-400">Nenhum pedido de venda pendente para este produto.</div>
                    ) : (
                      <div className="space-y-3">
                        {productPendingOrders.pending_sales_orders.map((so: any, index: number) => {
                          const percent = so.n_qtde > 0 ? (so.n_qtde_fat / so.n_qtde) * 100 : 0;
                          return (
                            <div key={`${so.n_pedido}-${index}`} className="bg-white border border-zinc-150 p-4 rounded-xl shadow-sm space-y-3 hover:border-zinc-300 transition-colors">
                              <div className="flex items-center justify-between gap-2">
                                <span className="px-2 py-0.5 bg-zinc-50 text-zinc-700 border border-zinc-200 text-[11px] font-bold uppercase rounded">
                                  Pedido #{so.n_pedido}
                                  {so.n_codigo != null ? ` · Cli ${so.n_codigo}` : ''}
                                </span>
                                <span className="text-[11px] text-zinc-500 font-semibold">
                                  {salesOrderStatusLabel(so.c_status)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-zinc-400 font-medium">
                                <span className="flex items-center gap-1">
                                  <Calendar size={10} />
                                  {formatDate(so.d_pedido)}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-3 text-xs text-left">
                                <div>
                                  <span className="text-zinc-400 font-medium">Qtd. Pedida</span>
                                  <p className="font-bold text-zinc-900">{so.n_qtde.toLocaleString('pt-BR')}</p>
                                </div>
                                <div>
                                  <span className="text-zinc-400 font-medium">Qtd. Faturada</span>
                                  <p className="font-bold text-emerald-600">{so.n_qtde_fat.toLocaleString('pt-BR')}</p>
                                </div>
                                <div className="text-right">
                                  <span className="text-zinc-400 font-medium">Qtd. Pendente</span>
                                  <p className="font-bold text-amber-600">{so.falta.toLocaleString('pt-BR')}</p>
                                </div>
                              </div>
                              {/* Progress bar */}
                              <div className="space-y-1">
                                <div className="h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                                    style={{ width: `${Math.min(percent, 100)}%` }}
                                  />
                                </div>
                              </div>
                              <div className="flex justify-between text-xs text-zinc-550 pt-2 border-t border-zinc-100 items-center">
                                <span className="font-bold text-zinc-700 truncate max-w-[170px]" title={so.c_nome}>{so.c_nome || 'Cliente não informado'}</span>
                                <span className="font-semibold text-zinc-400">Previsão: {so.d_previsao ? formatDate(so.d_previsao) : 'Não informado'}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  /* Pending Purchase Orders for Insumos/Materiais */
                  <div className="space-y-4">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
                      <Truck className="h-3.5 w-3.5 text-zinc-400" />
                      Pedidos de compra com quantidade pendente de recebimento.
                    </div>
                    {(!extraInfo || extraInfo.pendingOrders.length === 0) ? (
                      <div className="text-center py-12 text-zinc-400">Nenhum pedido pendente para este item.</div>
                    ) : (
                      <div className="space-y-3">
                        {extraInfo.pendingOrders.map((po, index) => {
                          const remaining = po.nQtde - po.nChegou;
                          const percent = po.nQtde > 0 ? (po.nChegou / po.nQtde) * 100 : 0;
                          return (
                            <div key={`${po.nPedido}-${index}`} className="bg-white border border-zinc-150 p-4 rounded-xl shadow-sm space-y-3 hover:border-zinc-300 transition-colors">
                              <div className="flex items-center justify-between">
                                <span className="px-2 py-0.5 bg-amber-50 text-amber-600 border border-amber-200 text-[11px] font-bold uppercase rounded">
                                  Pedido #{po.nPedido}
                                </span>
                                <span className="text-[11px] text-zinc-400 font-medium flex items-center gap-1">
                                  <Calendar size={10} />
                                  {formatDate(po.dPedido)}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-3 text-xs text-left">
                                <div>
                                  <span className="text-zinc-400 font-medium">Solicitado</span>
                                  <p className="font-bold text-zinc-900">{po.nQtde.toLocaleString('pt-BR')}</p>
                                </div>
                                <div>
                                  <span className="text-zinc-400 font-medium">Recebido</span>
                                  <p className="font-bold text-emerald-600">{po.nChegou.toLocaleString('pt-BR')}</p>
                                </div>
                                <div className="text-right">
                                  <span className="text-zinc-400 font-medium">Faltante</span>
                                  <p className="font-bold text-amber-600">{remaining.toLocaleString('pt-BR')}</p>
                                </div>
                              </div>
                              {/* Progress bar */}
                              <div className="space-y-1">
                                <div className="h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-amber-500 rounded-full transition-all duration-500"
                                    style={{ width: `${Math.min(percent, 100)}%` }}
                                  />
                                </div>
                              </div>
                              <div className="flex justify-between text-xs text-zinc-500 pt-1 border-t border-zinc-100">
                                <span className="font-medium">{po.cNomeF || 'Fornecedor não informado'}</span>
                                <span className="font-semibold">P.U. {formatCurrency(po.nPreco)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )
              ) : drawerTab === 'movimento_erp' ? (
                <MovimentacaoInsumoTab codigo={selectedItem.code} />
              ) : drawerTab === 'similar' ? (
                /* Similar Items management for Insumos */
                <div className="space-y-4 text-left">
                  <div className="flex items-center gap-1.5 text-xs text-zinc-500 font-medium">
                    <Info className="h-3.5 w-3.5 text-zinc-400" />
                    Gerencie insumos semelhantes que podem ser usados como substitutos em lotes de produção.
                  </div>

                  {/* Search and associate similar items */}
                  <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-3">
                    <h5 className="text-xs font-bold text-zinc-700">Associar Novo Insumo Semelhante</h5>
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-400" />
                      <input
                        type="text"
                        placeholder="Buscar insumo por código ou descrição..."
                        value={similarSearch}
                        onChange={(e) => setSimilarSearch(e.target.value)}
                        className="w-full text-xs border border-zinc-300 rounded-md pl-8 pr-3 py-2 focus:ring-1 focus:ring-zinc-900 focus:outline-none bg-white"
                      />
                    </div>

                    {/* Results list */}
                    {similarSearch.trim().length >= 2 && (
                      <div className="bg-white border border-zinc-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-zinc-100 shadow-sm">
                        {allItems
                          .filter(i => 
                            i.code !== selectedItem.code &&
                            (i.code.toLowerCase().includes(similarSearch.toLowerCase()) || 
                             i.description.toLowerCase().includes(similarSearch.toLowerCase())) &&
                            !similarItems.some(s => s.code === i.code)
                          )
                          .slice(0, 10)
                          .map(item => (
                            <div key={item.code} className="p-2 flex items-center justify-between text-xs hover:bg-zinc-50 transition-colors">
                              <div className="truncate pr-2">
                                <span className="font-mono font-bold text-zinc-500 mr-2">{item.code}</span>
                                <span className="font-medium text-zinc-800">{item.description}</span>
                              </div>
                              <button
                                onClick={async () => {
                                  try {
                                    await api.addSimilarItem(selectedItem.code, item.code);
                                    setSimilarSearch('');
                                    reloadSimilarItems(selectedItem.code);
                                  } catch (e) {
                                    console.error(e);
                                    avisar('Erro ao associar insumo.', 'erro');
                                  }
                                }}
                                className="px-2 py-1 bg-zinc-900 hover:bg-zinc-800 text-white rounded text-[11px] font-bold cursor-pointer transition-colors"
                              >
                                Associar
                              </button>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>

                  {/* List of associated similar items */}
                  <div className="space-y-2">
                    <h5 className="text-xs font-bold text-zinc-700">Insumos Semelhantes Cadastrados ({similarItems.length})</h5>
                    {similarItems.length === 0 ? (
                      <div className="text-center py-8 text-zinc-400 bg-zinc-50/50 rounded-xl border border-dashed border-zinc-200">
                        Nenhum insumo semelhante associado a este item.
                      </div>
                    ) : (
                      <div className="divide-y divide-zinc-100 border border-zinc-150 rounded-xl bg-white overflow-hidden font-medium">
                        {similarItems.map(item => (
                          <div key={item.code} className="p-3 flex items-center justify-between text-xs hover:bg-zinc-50/30 transition-colors">
                            <div>
                              <div className="font-semibold text-zinc-900">{item.description}</div>
                              <div className="text-[11px] text-zinc-450 font-mono mt-0.5 font-bold">REF: {item.code}</div>
                            </div>
                            <button
                              onClick={() => {
                                pedirMotivoExclusao({
                                  titulo: 'Remover item semelhante',
                                  alvo: `Similaridade com o insumo "${item.description}"`,
                                  confirmarRotulo: 'OK, remover',
                                  executar: async (motivo) => {
                                    await api.removeSimilarItem(selectedItem.code, item.code, motivo);
                                    reloadSimilarItems(selectedItem.code);
                                  },
                                });
                              }}
                              className="text-xs text-rose-650 hover:text-rose-700 font-bold hover:underline cursor-pointer"
                            >
                              Remover
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                /* Timeline Movements List */
                <div className="space-y-6">
                  {movements.length === 0 ? (
                    <div className="text-center py-12 text-zinc-400">Nenhuma movimentação registrada nos últimos 12 meses.</div>
                  ) : (
                    <div className="relative pl-6 border-l-2 border-zinc-200 space-y-6 text-left">
                      {movements.map((mov) => {
                        const isEntrada = mov.movementType === 'entrada';
                        return (
                          <div key={mov.id} className="relative">
                            {/* Dot indicator */}
                            <div className={cn(
                              "absolute -left-[31px] top-1 h-4 w-4 rounded-full border-2 bg-white flex items-center justify-center shadow-sm",
                              isEntrada ? "border-emerald-500 text-emerald-500" : "border-rose-500 text-rose-500"
                            )}>
                              {isEntrada ? <ArrowUpRight size={8} /> : <ArrowDownRight size={8} />}
                            </div>

                            {/* Details card */}
                            <div className="bg-white border border-zinc-150 p-4 rounded-xl shadow-sm space-y-2">
                              <div className="flex items-center justify-between">
                                <span className={cn(
                                  "px-2 py-0.5 text-[11px] font-bold uppercase rounded",
                                  isEntrada ? "bg-emerald-50 text-emerald-600 border border-emerald-200" : "bg-rose-50 text-rose-600 border border-rose-200"
                                )}>
                                  {isEntrada ? 'Entrada' : 'Saída'}
                                </span>
                                <span className="text-[11px] text-zinc-400 font-medium flex items-center gap-1">
                                  <Calendar size={10} />
                                  {mov.date}
                                </span>
                              </div>

                              <div className="flex items-baseline justify-between pt-1">
                                <strong className="text-zinc-900 text-base font-extrabold">
                                  {isEntrada ? '+' : '-'}{mov.quantity.toLocaleString('pt-BR')} {selectedItem.unit}
                                </strong>
                                {mov.documentNumber && (
                                  <span className="text-xs font-mono font-bold text-zinc-500">
                                    Doc: #{mov.documentNumber}
                                  </span>
                                )}
                              </div>

                              {mov.details && (
                                <p className="text-xs text-zinc-500 font-medium pt-1 border-t border-zinc-100 mt-1">
                                  {mov.details}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
        </div>
      </Drawer>

      {/* Invoice Detail Modal inside EstoqueView */}
      <Modal
        isOpen={Boolean(selectedInvoice || invoiceLoading || invoiceError)}
        onClose={() => {
          setSelectedInvoice(null);
          setInvoiceError(null);
        }}
        title={selectedInvoice ? `NF #${selectedInvoice.invoiceNumber}` : 'Nota Fiscal de Compra'}
        subtitle={
          selectedInvoice
            ? `${selectedInvoice.supplierName || 'Fornecedor não informado'} · ${formatDate(selectedInvoice.invoiceDate)}`
            : undefined
        }
        size="md"
      >
        {invoiceLoading ? (
          <LoadingState mensagem="Carregando detalhes da nota fiscal…" />
        ) : invoiceError ? (
          <div className="space-y-4">
            <BannerAviso variante="erro" mensagem={invoiceError} />
            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={() => setInvoiceError(null)}>
                Fechar
              </Button>
            </div>
          </div>
        ) : selectedInvoice ? (
          <div className="space-y-4">
            <div className="flex justify-between text-xs border-b border-zinc-100 pb-3">
              <div>
                <span className="text-[11px] text-zinc-400 font-bold uppercase">Cód. Fornecedor</span>
                <p className="font-semibold text-zinc-800">{selectedInvoice.supplierId || '-'}</p>
              </div>
              <div className="text-right">
                <span className="text-[11px] text-zinc-400 font-bold uppercase">Valor Total</span>
                <p className="font-bold text-zinc-900">{formatCurrency(selectedInvoice.totalValue)}</p>
              </div>
            </div>

            <div className="space-y-2 max-h-[55dvh] overflow-y-auto pr-1">
              <h4 className="text-xs font-bold text-zinc-400 uppercase tracking-wider mb-2">Itens Faturados nesta Nota</h4>
              {selectedInvoice.items.map((item: any, idx: number) => (
                <div key={item.id || idx} className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 shadow-2xs space-y-1 hover:border-zinc-300 transition-colors">
                  <div className="flex justify-between items-start">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-zinc-800 text-xs truncate">{item.description || item.itemCode}</p>
                      <p className="text-[11px] font-mono text-zinc-400">Cód: {item.itemCode}</p>
                    </div>
                  </div>
                  <div className="flex justify-between items-baseline text-xs pt-1">
                    <span className="font-semibold text-zinc-800">{item.quantity.toLocaleString('pt-BR')} {item.unit || 'UN'}</span>
                    <span className="text-zinc-500 text-[11px]">P.U. {formatCurrency(item.unitPrice)}</span>
                    <span className="font-extrabold text-zinc-900">{formatCurrency(item.totalValue)}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-zinc-200 flex justify-end">
              <Button variant="primary" size="md" onClick={() => setSelectedInvoice(null)}>
                Fechar
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
      {aviso}
    </AppLayout>
  );
}
