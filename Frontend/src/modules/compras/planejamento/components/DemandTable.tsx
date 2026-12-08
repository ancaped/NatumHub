import { apiFetch } from '../../../geral/lib/http';
import { pedirMotivoExclusao } from '../../../producao/lib/useMotivoExclusao';
import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../../../geral/lib/api';
import { DemandResult, Category, Item, ActiveRequestedItemSummary } from '../../../geral/lib/types';
import { AlertCircle, ArrowDownToLine, Package, Filter, CheckCircle2, ShoppingCart, Search, ArrowUpDown, ArrowUp, ArrowDown, Clock, TrendingUp, BarChart3, FileText, ChevronRight, X, Info, RefreshCw, Database, Factory, Printer, PlusCircle, Settings, Layers, Calculator } from 'lucide-react';
import { cn } from '../../../geral/lib/utils';
import { getAuthUser, isSupervisor } from '../../../geral/lib/auth';
import { LoteDetailsDrawer } from '../../../producao/gerenciamento/components/LoteDetailsDrawer';
import Drawer from '../../../geral/components/ui/Drawer';
import { useListaCompra } from '../useListaCompra';
import { HistoricoPedidosTable } from './HistoricoPedidosTable';
import { MarcaCalibrado, NotaCalibracao } from './EstoqueCalibrado';
import { FiltroFornecedor, LinhaGrupoFornecedor, compararFornecedor, nomeFornecedor, opcoesFornecedor, passaFornecedor } from './FornecedorGrupo';
import { ItensSemelhantesTab } from './ItensSemelhantesTab';
import { GraficoMensalBarras, anosDoHistorico } from './GraficoMensalBarras';

interface InsumoDetalhes {
  code: string;
  description: string;
  unit: string;
  notes: string | null;
  categoryId: string | null;
  categoryName: string | null;
  isIgnored: boolean;
  currentStock: number;
  calibracao?: import('../../../geral/lib/types').Calibracao;
  reservedQty?: number;
  inProduction?: number;
  inOrders?: number;
  availableQty?: number;
  consumptionYoy: {
    year: number;
    totalQty: number;
    monthlyAvg: number;
  }[];
  monthlyPurchases: {
    month: string;
    qty: number;
  }[];
  monthlyConsumption: {
    month: string;
    qty: number;
  }[];
  recentInvoices: {
    invoiceNumber: string;
    quantity: number;
    unitPrice: number;
    totalValue: number;
    supplierName: string;
    invoiceDate: string;
  }[];
  lastUsedDate: string | null;
  lastUsedLote: string | null;
  lastReceivedDate: string | null;
  lastReceivedDoc: string | null;
  productsUsedIn: {
    productCode: string;
    description: string;
    quantity: number;
    mediaVendas?: number;
    estoquePronto?: number;
  }[];
  pendingOrders: {
    nPedido: number;
    dPedido: string | null;
    cNomeF: string | null;
    nQtde: number;
    nChegou: number;
    nPreco: number;
  }[];
  allOrders?: {
    nPedido: number;
    dPedido: string | null;
    cNomeF: string | null;
    nQtde: number;
    nChegou: number;
    nPreco: number;
  }[];
  quotations: {
    id: string;
    title: string;
    status: string;
    recommendedQty: number;
    approvedQty: number | null;
    finalQty: number | null;
    createdAt: string;
  }[];
  openProductionOrders: {
    productCode: string;
    productDescription: string;
    productionDate: string;
    quantityProduced: number;
    insumoQtyPerUnit: number;
    insumoQtyNeeded: number;
    observations: string | null;
    loteNumber: string;
    status: string;
    statusLabel: string;
    insumoQtyWeighed: number;
    pesagemCompleted: boolean;
  }[];
  consumedSinceLastReceived: number | null;
  daysSinceLastReceived: number | null;
  avgMonthlySinceLastReceived: number | null;
  simulation?: {
    totalInsumoQty: number;
    productCount: number;
    totalOrdemQty?: number;
    totalFilaManualQty?: number;
    totalSugestaoQty?: number;
    products: {
      productCode: string;
      description: string;
      status: string;
      statusLabel: string;
      productionQty: number;
      qtyPerUnit: number;
      insumoQty: number;
      camada?: string;
      firme?: boolean;
      dia?: string | null;
      unidadeProducao?: string;
    }[];
    trocas?: { insumoPara: string; descricaoPara: string; quantidade: number }[];
  };
}

type SortKey = 'itemCode' | 'description' | 'currentStock' | 'overallAvg' | 'futureStockForecast' | 'estimatedDurationDays' | 'recommendedQty';
type SortDir = 'asc' | 'desc';

interface DemandTableProps {
  mode?: 'materia_prima' | 'embalagens' | 'all';
  initialCategoryFilter?: string | null;
  active?: boolean;
  /** Lista de Compra a que os botões falam; sem ela, a do próprio `mode`. */
  moduloLista?: string;
}

export function DemandTable({ mode = 'all', initialCategoryFilter = null, active = true, moduloLista }: DemandTableProps) {
  const canConfig = isSupervisor(getAuthUser());
  const defaultTab = mode === 'materia_prima' ? 'cat_mp' : mode === 'embalagens' ? 'cat_emb' : 'ALL';
  const [demands, setDemands] = useState<DemandResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [triggerDaysInput, setTriggerDaysInput] = useState<number>(30);
  const [targetDaysInput, setTargetDaysInput] = useState<number>(90);
  const [tempTriggerDays, setTempTriggerDays] = useState<string>('30');
  const [tempTargetDays, setTempTargetDays] = useState<string>('90');
  const [customConfigs, setCustomConfigs] = useState<any[]>([]);
  const [activeMainTab, setActiveMainTab] = useState<'ALL' | 'cat_mp' | 'cat_emb'>(defaultTab);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(initialCategoryFilter);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('estimatedDurationDays');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('');
  const [fornecedorFiltro, setFornecedorFiltro] = useState('');
  const [agruparFornecedor, setAgruparFornecedor] = useState(false);

  const [selectedItemCode, setSelectedItemCode] = useState<string | null>(null);
  const selectedDemand = useMemo(
    () => demands.find(d => d.itemCode === selectedItemCode) ?? null,
    [demands, selectedItemCode]
  );
  const [details, setDetails] = useState<InsumoDetalhes | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [syncingDrawerStock, setSyncingDrawerStock] = useState(false);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [drawerTab, setDrawerTab] = useState<'visao_geral' | 'consumo' | 'pedidos' | 'historico_pedidos' | 'producao' | 'simulacao' | 'configuracoes' | 'semelhantes'>('visao_geral');
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [tempNotes, setTempNotes] = useState('');
  
  // Similar items state
  const [similarItems, setSimilarItems] = useState<Item[]>([]);
  const [similarLoading, setSimilarLoading] = useState(false);
  const [allItems, setAllItems] = useState<Item[]>([]);
  const [similarSearch, setSimilarSearch] = useState('');
  const [itemConfig, setItemConfig] = useState<any | null>(null);
  const [globalAvgPeriod, setGlobalAvgPeriod] = useState<number>(12);

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 30;

  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printFilterType, setPrintFilterType] = useState<'needed' | 'all'>('needed');

  const lista = useListaCompra(moduloLista ?? mode);
  const [activeRequests, setActiveRequests] = useState<Record<string, ActiveRequestedItemSummary>>({});
  const [loteDetailsNumber, setLoteDetailsNumber] = useState<string | null>(null);

  const activeCategoryId = selectedCategory || 
    (activeMainTab !== 'ALL' ? activeMainTab : (mode === 'materia_prima' ? 'cat_mp' : mode === 'embalagens' ? 'cat_emb' : 'cat_mp'));

  const loadCustomConfigs = async () => {
    try {
      const list = await api.getCustomPurchaseConfigs();
      setCustomConfigs(list);
    } catch (e) {
      console.error(e);
    }
  };

  const handleSaveTriggerDays = async (val: number) => {
    if (!canConfig) return;
    setTriggerDaysInput(val);
    try {
      const existing = customConfigs.find(c => c.level === 'subcategoria' && c.targetId === activeCategoryId);
      await api.saveCustomPurchaseConfig({
        level: 'subcategoria',
        targetId: activeCategoryId,
        diasStart: val,
        diasTarget: targetDaysInput,
        useLeadTime: existing?.useLeadTime ?? 0,
        safetyDays: existing?.safetyDays ?? 0,
        objetivoTipo: existing?.objetivoTipo ?? 'padrao',
        objetivoValor: existing?.objetivoValor ?? 0,
        periodoMedia: existing?.periodoMedia ?? null
      });
      await loadCustomConfigs();
      window.dispatchEvent(new CustomEvent('compras_config_updated'));
    } catch (e) {
      console.error(e);
    }
  };

  const handleSaveTargetDays = async (val: number) => {
    if (!canConfig) return;
    setTargetDaysInput(val);
    try {
      const existing = customConfigs.find(c => c.level === 'subcategoria' && c.targetId === activeCategoryId);
      await api.saveCustomPurchaseConfig({
        level: 'subcategoria',
        targetId: activeCategoryId,
        diasStart: triggerDaysInput,
        diasTarget: val,
        useLeadTime: existing?.useLeadTime ?? 0,
        safetyDays: existing?.safetyDays ?? 0,
        objetivoTipo: existing?.objetivoTipo ?? 'padrao',
        objetivoValor: existing?.objetivoValor ?? 0,
        periodoMedia: existing?.periodoMedia ?? null
      });
      await loadCustomConfigs();
      window.dispatchEvent(new CustomEvent('compras_config_updated'));
    } catch (e) {
      console.error(e);
    }
  };

  const loadItemConfig = async (code: string) => {
    try {
      const list = await api.getCustomPurchaseConfigs();
      const cfg = list.find(c => c.level === 'item' && c.targetId === code);
      if (cfg) {
        setItemConfig(cfg);
      } else {
        setItemConfig({
          level: 'item',
          targetId: code,
          diasStart: null,
          diasTarget: null,
          useLeadTime: 0,
          safetyDays: 0,
          objetivoTipo: 'padrao',
          objetivoValor: 0,
          periodoMedia: null
        });
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSaveItemConfig = async (updated: any) => {
    if (!canConfig) return;
    setItemConfig(updated);
    try {
      await api.saveCustomPurchaseConfig(updated);
      await loadCustomConfigs();
      window.dispatchEvent(new CustomEvent('compras_config_updated'));
    } catch (e) {
      console.error(e);
    }
  };

  const loadCategories = async () => {
    try {
      const cats = await api.getCategories();
      setCategories(cats);
    } catch (e) {
      console.error(e);
    }
  };

  const loadActiveRequests = async () => {
    try {
      const list = await api.getActiveRequestedItems();
      const map: Record<string, ActiveRequestedItemSummary> = {};
      for (const item of list) {
        const clean = (item.itemCode || '').replace(/\./g, '');
        map[clean] = item;
        map[item.itemCode] = item;
      }
      setActiveRequests(map);
    } catch (e) {
      console.error('Erro ao carregar solicitações ativas:', e);
    }
  };

  useEffect(() => {
    loadActiveRequests();
    const handleUpdate = () => loadActiveRequests();
    window.addEventListener('compras_solicitacoes_updated', handleUpdate);
    return () => window.removeEventListener('compras_solicitacoes_updated', handleUpdate);
  }, []);

  const isInPrintList = (code: string) => lista.temItem(code);

  const handleTogglePrintList = (code: string) => {
    const clean = (code || '').replace(/\./g, '');
    if (lista.temItem(code)) {
      lista.remover([code]);
    } else {
      const activeReq = activeRequests[clean] || activeRequests[code];
      if (activeReq && activeReq.status !== 'entregue') {
        const dateStr = activeReq.createdAt ? new Date(activeReq.createdAt).toLocaleDateString('pt-BR') : '';
        const msg = `⚠️ Atenção: O item "${code}" já foi solicitado no ${activeReq.loteNumero} em ${dateStr} (Qtd: ${activeReq.quantityRequested}).\n\nDeseja adicionar à nova lista mesmo assim?`;
        if (!window.confirm(msg)) {
          return;
        }
      }
      lista.adicionar([code]);
    }
  };

  // Solicitar = colocar na aba Lista de Compra, em 2 passos: prévia dos recomendados e confirmação.
  const [listaPrevia, setListaPrevia] = useState<DemandResult[] | null>(null);
  const [semelhantesAberto, setSemelhantesAberto] = useState(false);
  const [listaSel, setListaSel] = useState<Set<string>>(new Set());
  const abrirPreviaLista = () => {
    const cand = filteredDemands.filter((d) => d.recommendedQty > 0 && !d.semControle);
    setListaPrevia(cand);
    setListaSel(new Set(cand.filter((d) => !isInPrintList(d.itemCode)).map((d) => d.itemCode)));
  };
  const confirmarPreviaLista = () => {
    const novos = Array.from(listaSel).filter((c) => !lista.temItem(c));
    lista.adicionar(novos);
    setListaPrevia(null);
  };

  const handleAddSelectedToPrintList = () => {
    if (selectedItems.size === 0) return;
    const toAdd = Array.from(selectedItems);
    const newItems = toAdd.filter(code => !lista.temItem(code));
    lista.adicionar(newItems);
    setSelectedItems(new Set());
  };

  useEffect(() => {
    setActiveMainTab(defaultTab);
    setSelectedCategory(initialCategoryFilter);
  }, [mode, defaultTab, initialCategoryFilter]);

  useEffect(() => {
    if (!active) return;
    loadCustomConfigs();
    loadCategories();
    
    const loadGlobalConfig = async () => {
      try {
        const cfgKey = 'compras_main';
        const cfg = await api.getComprasConfig(cfgKey);
        if (cfg?.averagePeriodMonths) {
          setGlobalAvgPeriod(cfg.averagePeriodMonths);
        }
      } catch (e) {
        console.error(e);
      }
    };
    loadGlobalConfig();

    const handleConfigUpdate = () => {
      loadCustomConfigs();
      loadCategories();
    };
    window.addEventListener('compras_config_updated', handleConfigUpdate);
    return () => window.removeEventListener('compras_config_updated', handleConfigUpdate);
  }, [active, mode]);

  useEffect(() => {
    const cfg = customConfigs.find(c => c.level === 'subcategoria' && c.targetId === activeCategoryId);
    if (cfg) {
      setTriggerDaysInput(cfg.diasStart ?? cfg.diasTarget ?? 90);
      setTargetDaysInput(cfg.diasTarget ?? 90);
    } else {
      const cat = categories.find(c => c.id === activeCategoryId);
      const parentCfg = cat?.parentId ? customConfigs.find(c => c.level === 'subcategoria' && c.targetId === cat.parentId) : null;
      if (parentCfg) {
        setTriggerDaysInput(parentCfg.diasStart ?? parentCfg.diasTarget ?? 90);
        setTargetDaysInput(parentCfg.diasTarget ?? 90);
      } else {
        setTriggerDaysInput(90);
        setTargetDaysInput(90);
      }
    }
  }, [activeCategoryId, customConfigs, categories]);

  useEffect(() => {
    setTempTriggerDays(triggerDaysInput.toString());
  }, [triggerDaysInput]);

  useEffect(() => {
    setTempTargetDays(targetDaysInput.toString());
  }, [targetDaysInput]);

  useEffect(() => {
    if (!active) return;
    loadCategories();
    loadDemands();
  }, [triggerDaysInput, targetDaysInput, active, selectedCategory, mode]);

  const loadDemands = async () => {
    setLoading(true);
    try {
      const categoryId = (selectedCategory && selectedCategory !== 'unassigned')
        ? selectedCategory
        : (mode === 'all' && activeMainTab !== 'ALL' ? activeMainTab : undefined);
      const results = await api.getDemands(categoryId, targetDaysInput);
      setDemands(results);
    } catch (e) {
      console.error(e);
      alert('Erro ao carregar demandas');
    } finally {
      setLoading(false);
    }
  };

  
  const loadDetails = async (code: string) => {
    setDetailsLoading(true);
    setDetails(null);
    try {
      const res = await apiFetch(`/compras/insumos/${code}/detalhes`);
      if (res.ok) {
        const data = await res.json();
        setDetails(data);
        const anos = anosDoHistorico(data.consumptionYoy, data.monthlyConsumption, data.monthlyPurchases);
        setSelectedYear(anos[0]);
      }
    } catch (e) {
      console.error("Erro ao carregar detalhes do insumo:", e);
    } finally {
      setDetailsLoading(false);
    }
  };

  const handleSyncDrawerStockLive = async (code: string) => {
    if (syncingDrawerStock) return;
    setSyncingDrawerStock(true);
    try {
      await api.refreshItemStockLive(code);
      await loadDetails(code);
      loadDemands();
    } catch (e) {
      console.error("Erro ao sincronizar estoque do ERP:", e);
    } finally {
      setSyncingDrawerStock(false);
    }
  };

  const loadSimilarItems = async () => {

    if (!selectedItemCode) return;
    setSimilarLoading(true);
    try {
      const data = await api.getSimilarItems(selectedItemCode);
      setSimilarItems(data);
      if (allItems.length === 0) {
        const items = await api.getItems();
        setAllItems(items.filter(i => !i.isIgnored && i.code !== selectedItemCode));
      }
    } catch (e) {
      console.error("Erro ao carregar itens semelhantes:", e);
    } finally {
      setSimilarLoading(false);
    }
  };

  useEffect(() => {
    if (selectedItemCode) {
      loadDetails(selectedItemCode);
      setIsEditingNotes(false);
    } else {
      setDetails(null);
    }
  }, [selectedItemCode]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, selectedCategory, urgencyFilter, activeMainTab, fornecedorFiltro, agruparFornecedor]);

  const filteredSubcategories = useMemo(() => {
    if (mode === 'embalagens') {
      return categories.filter(c => c.parentId === 'cat_emb' || c.parentId === 'cat_mat');
    }
    if (mode === 'materia_prima') {
      return categories.filter(c => c.parentId === 'cat_mp');
    }
    if (activeMainTab === 'ALL') {
      return categories.filter(c => c.parentId !== null);
    }
    return categories.filter(c => c.parentId === activeMainTab);
  }, [categories, activeMainTab, mode]);

  const resolveRootCategory = (catId: string | null) => {
    if (!catId) return null;
    let current = catId;
    let visited = new Set<string>();
    while (current && !visited.has(current)) {
      visited.add(current);
      const cat = categories.find(c => c.id === current);
      if (!cat || !cat.parentId) break;
      current = cat.parentId;
    }
    return current;
  };

  const isPackagingItem = (d: DemandResult) => {
    const root = resolveRootCategory(d.categoryId);
    if (root === 'cat_emb' || root === 'cat_mat') return true;
    const code = d.itemCode || '';
    if (code.startsWith('08.')) return true;
    if (code.startsWith('9.') && !code.startsWith('9.15.')) return true;
    return false;
  };

  const isMateriaPrimaItem = (d: DemandResult) => {
    const root = resolveRootCategory(d.categoryId);
    if (root === 'cat_mp') return true;
    const code = d.itemCode || '';
    if (code.startsWith('9.15.')) return true;
    return false;
  };

  const counts = useMemo(() => {
    let mp = 0;
    let emb = 0;
    demands.forEach(d => {
      if (isMateriaPrimaItem(d)) mp++;
      if (isPackagingItem(d)) emb++;
    });
    return { all: demands.length, mp, emb };
  }, [demands, categories]);

  const mainFilteredDemands = useMemo(() => {
    if (mode === 'materia_prima') {
      return demands.filter(isMateriaPrimaItem);
    }
    if (mode === 'embalagens') {
      return demands.filter(isPackagingItem);
    }
    if (activeMainTab === 'ALL') return demands;
    const allowedId = selectedCategory || activeMainTab;
    return demands.filter(d => d.categoryId === allowedId || resolveRootCategory(d.categoryId) === allowedId);
  }, [demands, activeMainTab, selectedCategory, mode, categories]);

  const filteredDemands = useMemo(() => {
    let result = demands;
    if (mode === 'materia_prima') {
      result = result.filter(isMateriaPrimaItem);
    } else if (mode === 'embalagens') {
      result = result.filter(isPackagingItem);
    } else if (activeMainTab !== 'ALL') {
      const allowedId = selectedCategory || activeMainTab;
      result = result.filter(d => d.categoryId === allowedId || resolveRootCategory(d.categoryId) === allowedId);
    }

    if (selectedCategory === 'unassigned') {
      if (mode === 'embalagens') {
        result = result.filter(d => !d.categoryId || d.categoryId === 'cat_emb' || d.categoryId === 'cat_mat');
      } else if (mode === 'materia_prima') {
        result = result.filter(d => !d.categoryId || d.categoryId === 'cat_mp');
      } else {
        result = result.filter(d => !d.categoryId || d.categoryId === 'cat_mp' || d.categoryId === 'cat_emb' || d.categoryId === 'cat_mat');
      }
    } else if (selectedCategory) {
      result = result.filter(d => d.categoryId === selectedCategory);
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(d => (d.itemCode || '').toLowerCase().includes(q) || (d.description || '').toLowerCase().includes(q));
    }
    if (urgencyFilter) result = result.filter(d => d.urgency === urgencyFilter);
    if (fornecedorFiltro) result = result.filter(d => passaFornecedor(fornecedorFiltro, d.fornecedor));
    result = [...result].sort((a, b) => {
      if (agruparFornecedor) {
        const g = compararFornecedor(a.fornecedor, b.fornecedor);
        if (g !== 0) return g;
      }
      const aVal = a[sortKey];
      const bVal = b[sortKey];
      if (typeof aVal === 'string' && typeof bVal === 'string') return sortDir === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      return sortDir === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });
    return result;
  }, [demands, activeMainTab, selectedCategory, search, urgencyFilter, fornecedorFiltro, agruparFornecedor, sortKey, sortDir, mode, categories]);

  const opcoesForn = useMemo(() => {
    let r = demands;
    if (mode === 'materia_prima') r = r.filter(isMateriaPrimaItem);
    else if (mode === 'embalagens') r = r.filter(isPackagingItem);
    return opcoesFornecedor(r.map(d => d.fornecedor));
  }, [demands, mode]);

  const paginatedDemands = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredDemands.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredDemands, currentPage]);

  const totalPages = Math.ceil(filteredDemands.length / itemsPerPage);

  const formatCurrency = (val: number) => val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const formatDate = (d: string | null | undefined) => {
    if (!d) return '-';
    try { const date = new Date(d); return date.toLocaleDateString('pt-BR'); } catch { return d; }
  };

  const availableYears = useMemo(() => {
    if (!details) return [new Date().getFullYear()];
    return anosDoHistorico(details.consumptionYoy, details.monthlyConsumption, details.monthlyPurchases);
  }, [details]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) return <ArrowUpDown className="h-3 w-3 text-zinc-300" />;
    return sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-zinc-700" /> : <ArrowDown className="h-3 w-3 text-zinc-700" />;
  };

  const toggleSelection = (itemCode: string) => {
    const newSel = new Set(selectedItems);
    if (newSel.has(itemCode)) newSel.delete(itemCode);
    else newSel.add(itemCode);
    setSelectedItems(newSel);
  };

  const selectAll = () => {
    if (selectedItems.size === filteredDemands.length) setSelectedItems(new Set());
    else setSelectedItems(new Set(filteredDemands.map(d => d.itemCode)));
  };

  const handlePrint = () => {
    setShowPrintModal(false);
    
    // Get the items to print
    const itemsToPrint = printFilterType === 'needed' 
      ? filteredDemands.filter(d => d.recommendedQty > 0)
      : filteredDemands;
      
    if (itemsToPrint.length === 0) {
      alert("Não há itens para imprimir com o filtro selecionado.");
      return;
    }
    
    // Create hidden iframe
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '0';
    iframe.style.top = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.setAttribute('data-natum-print', '1');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = 'about:blank';
    if (!document.body) {
      alert("Não foi possível iniciar a impressão.");
      return;
    }
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      alert("Não foi possível iniciar a impressão.");
      try { iframe.remove(); } catch { /* ignore */ }
      return;
    }
    
    // Format Date
    const today = new Date().toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
    
    // Generate HTML table rows
    const reportTitle = mode === 'materia_prima'
      ? 'Relatório de Compras — Matéria-Prima'
      : mode === 'embalagens'
        ? 'Relatório de Compras — Embalagens'
        : 'Relatório de Necessidade de Compras';

    const rowsHtml = itemsToPrint.map(item => {
      return `
        <tr>
          <td style="font-family: monospace; font-size: 10px;">${item.itemCode || '-'}</td>
          <td style="text-align: left; font-weight: 500; font-size: 10px;">${item.description || '-'}</td>
          <td style="text-align: right;">${item.currentStock.toLocaleString('pt-BR')} ${item.unit || ''}</td>
          <td style="text-align: right;">${item.overallAvg.toLocaleString('pt-BR')} ${item.unit || ''}</td>
          <td style="text-align: center; font-size: 9px;">${item.triggerDays !== undefined ? `${item.triggerDays}d` : '-'}</td>
          <td style="text-align: center; font-size: 9px;">${item.targetDays !== undefined ? `${item.targetDays}d` : '-'}</td>
          <td style="text-align: right;">${(item.simProducao ?? 0) > 0 ? (item.simProducao ?? 0).toLocaleString('pt-BR') : '-'}</td>
          <td style="text-align: right;">${item.futureStockForecast.toLocaleString('pt-BR')} ${item.unit || ''}</td>
          <td style="text-align: right; font-weight: ${item.estimatedDurationDays < 60 ? 'bold' : 'normal'};">
            ${item.estimatedDurationDays === 9999 ? '9999+' : `${item.estimatedDurationDays} dias`}
          </td>
          <td style="text-align: right; font-weight: bold; background-color: ${item.recommendedQty > 0 ? '#f4f4f5' : 'transparent'};">
            ${item.recommendedQty > 0 ? `${item.recommendedQty.toLocaleString('pt-BR')} ${item.unit || ''}` : '-'}
          </td>
        </tr>
      `;
    }).join('');
    
    // Build print layout HTML
    const printHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Relatório de Necessidade de Compras — Nexus</title>
        <meta charset="utf-8">
        <style>
          @page {
            size: A4 portrait;
            margin: 15mm 10mm 15mm 10mm;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            color: #1f2937;
            background-color: #ffffff;
            margin: 0;
            padding: 0;
            font-size: 10px;
            line-height: 1.4;
          }
          header {
            margin-bottom: 20px;
            border-bottom: 2px solid #111827;
            padding-bottom: 10px;
          }
          .header-title {
            font-size: 18px;
            font-weight: 800;
            color: #111827;
            margin: 0 0 5px 0;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          .header-meta {
            display: flex;
            justify-content: space-between;
            color: #4b5563;
            font-size: 9px;
          }
          .meta-group {
            display: flex;
            gap: 15px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 30px;
            page-break-inside: auto;
          }
          tr {
            page-break-inside: avoid;
            page-break-after: auto;
          }
          thead {
            display: table-header-group;
          }
          th {
            background-color: #f9fafb;
            border-bottom: 2px solid #d1d5db;
            color: #374151;
            font-weight: 700;
            padding: 6px 4px;
            text-align: center;
            font-size: 9px;
            text-transform: uppercase;
          }
          td {
            border-bottom: 1px solid #e5e7eb;
            padding: 6px 4px;
            text-align: center;
            vertical-align: middle;
          }
          .signatures {
            margin-top: 50px;
            display: flex;
            justify-content: space-between;
            page-break-inside: avoid;
          }
          .signature-box {
            width: 45%;
            text-align: center;
          }
          .signature-line {
            border-top: 1px solid #9ca3af;
            margin-top: 35px;
            margin-bottom: 5px;
          }
          .signature-title {
            font-size: 9px;
            color: #6b7280;
            font-weight: 600;
            text-transform: uppercase;
          }
          footer {
            position: fixed;
            bottom: 0;
            left: 0;
            right: 0;
            display: flex;
            justify-content: space-between;
            font-size: 8px;
            color: #9ca3af;
            border-top: 1px solid #f3f4f6;
            padding-top: 5px;
          }
          @media print {
            body {
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
          }
        </style>
      </head>
      <body>
        <header>
          <h1 class="header-title">${reportTitle}</h1>
          <div class="header-meta">
            <div>Gerado em: <strong>${today}</strong></div>
            <div class="meta-group">
              <div>Itens: <strong>${itemsToPrint.length}</strong></div>
              <div>Filtro: <strong>${printFilterType === 'needed' ? 'Necessidades de Compra' : 'Lista Geral'}</strong></div>
            </div>
          </div>
        </header>

        <table>
          <thead>
            <tr>
              <th style="width: 80px;">Código</th>
              <th>Descrição</th>
              <th style="width: 70px; text-align: right;">Estoque</th>
              <th style="width: 70px; text-align: right;">Consumo Mês</th>
              <th style="width: 55px; text-align: center;">Disparo</th>
              <th style="width: 55px; text-align: center;">Objetivo</th>
              <th style="width: 70px; text-align: right;">Sim. Prod.</th>
              <th style="width: 70px; text-align: right;">Prev. Futura</th>
              <th style="width: 70px; text-align: right;">Duração Est.</th>
              <th style="width: 85px; text-align: right; background-color: #f4f4f5; border-bottom: 2px solid #27272a;">Recomendado</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        <div style="margin-top: 25px; padding: 10px; background-color: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; font-size: 8px; color: #4b5563; page-break-inside: avoid;">
          <strong style="color: #111827; display: block; margin-bottom: 4px; font-size: 9px; text-transform: uppercase;">Nota Explicativa (Metodologia de Cálculo):</strong>
          <ul style="margin: 0; padding-left: 12px; line-height: 1.4;">
            <li style="margin-bottom: 3px;"><strong>Consumo Mês (Média):</strong> Média mensal calculada com o período configurado por item (Tempo de Cálculo da Média), usando saídas reais de estoque ou faturamento. Na ausência de movimentação, usa mediana anual ajustada.</li>
            <li style="margin-bottom: 3px;"><strong>Disparo / Objetivo:</strong> Dias de cobertura por item conforme regras personalizadas (item → subcategoria → padrão do módulo).</li>
            <li style="margin-bottom: 3px;"><strong>Sim. Produção:</strong> Consumo de insumos se produzir produtos em Produzir Urgente / Abrir Ordem (qtd recomendada × formulação).</li>
            <li style="margin-bottom: 3px;"><strong>Prev. Futura:</strong> <code style="font-family: monospace;">estoque + pedidos abertos − sim. produção</code> (mais entradas/saídas manuais OPEN).</li>
            <li style="margin-bottom: 3px;"><strong>Duração de Estoque:</strong> Calculada como <code style="font-family: monospace;">Estoque Projetado Futuro / Consumo Diário</code>.</li>
            <li><strong>Recomendado:</strong> Quantidade sugerida para atingir o objetivo de cobertura do item quando a duração estimada está abaixo do objetivo.</li>
          </ul>
        </div>

        <div class="signatures">
          <div class="signature-box">
            <div class="signature-line"></div>
            <div class="signature-title">Responsável pelo Planejamento (PCP)</div>
          </div>
          <div class="signature-box">
            <div class="signature-line"></div>
            <div class="signature-title">Autorização para Realização de Cotação</div>
          </div>
        </div>

        <footer>
          <div>Nexus — Sistema de Gestão Unificado</div>
          <div>Impressão Direta</div>
        </footer>
      </body>
      </html>
    `;
    
    doc.open();
    doc.write(printHtml);
    doc.close();
    
    // Trigger print in the iframe
    setTimeout(() => {
      try {
        const win = iframe.contentWindow;
        if (!win) {
          iframe.remove();
          return;
        }
        const cleanup = () => {
          try {
            if (document.activeElement === iframe) iframe.blur();
            window.focus();
            iframe.src = 'about:blank';
            iframe.remove();
          } catch {
            try { iframe.remove(); } catch { /* ignore */ }
          }
        };
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
        setTimeout(cleanup, 60_000);
      } catch {
        try { iframe.remove(); } catch { /* ignore */ }
      }
    }, 500);
  };


  return (
    <div className={cn(
      "flex flex-col gap-3 w-full min-h-0",
      (mode === 'materia_prima' || mode === 'embalagens')
        ? "h-[calc(100dvh-9.5rem)] md:h-[calc(100vh-5.25rem)]"
        : "h-[calc(100dvh-14.5rem)] md:h-[calc(100vh-11.5rem)]"
    )}>
      {mode !== 'materia_prima' && mode !== 'embalagens' && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 shrink-0">
          <div className="bg-white p-4 rounded-xl border border-zinc-200 shadow-sm text-left flex items-center justify-between">
            <div>
              <span className="text-[10px] text-zinc-400 font-bold uppercase block tracking-wider">Itens com Demanda</span>
              <p className="text-2xl font-extrabold text-zinc-900 mt-1">{mainFilteredDemands.filter(d => d.recommendedQty > 0).length} <span className="text-xs font-semibold text-zinc-500">de {mainFilteredDemands.length}</span></p>
            </div>
            <div className="p-2.5 bg-zinc-50 border border-zinc-100 rounded-lg text-zinc-650"><Package size={20} /></div>
          </div>
          <div className="bg-red-50/40 border border-red-100 p-4 rounded-xl shadow-sm text-left flex items-center justify-between">
            <div>
              <span className="text-[10px] text-red-500 font-bold uppercase block tracking-wider">Demanda Crítica</span>
              <p className="text-2xl font-extrabold text-red-700 mt-1">{mainFilteredDemands.filter(d => d.urgency === 'critical').length} <span className="text-xs font-semibold text-zinc-500">itens</span></p>
            </div>
            <div className="p-2.5 bg-red-100/50 border border-red-200/50 rounded-lg text-red-650"><AlertCircle size={20} /></div>
          </div>
          <div className="bg-amber-50/40 border border-amber-100 p-4 rounded-xl shadow-sm text-left flex items-center justify-between">
            <div>
              <span className="text-[10px] text-amber-600 font-bold uppercase block tracking-wider">Demanda em Atenção</span>
              <p className="text-2xl font-extrabold text-amber-700 mt-1">{mainFilteredDemands.filter(d => d.urgency === 'warning').length} <span className="text-xs font-semibold text-zinc-500">itens</span></p>
            </div>
            <div className="p-2.5 bg-amber-100/50 border border-amber-200/50 rounded-lg text-zinc-650"><AlertCircle size={20} /></div>
          </div>
          <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl shadow-sm text-left flex items-center justify-between">
            <div>
              <span className="text-[10px] text-zinc-400 font-bold uppercase block tracking-wider">Cobertura Alvo</span>
              <p className="text-2xl font-extrabold text-zinc-900 mt-1">{targetDaysInput} <span className="text-xs font-semibold text-zinc-500">dias</span></p>
            </div>
            <div className="p-2.5 bg-white border border-zinc-200 rounded-lg text-zinc-650"><ArrowDownToLine size={20} /></div>
          </div>
        </div>
      )}

      <div className="flex-1 flex gap-4 overflow-hidden relative min-h-0 min-w-0">
        <div className="bg-white rounded-xl shadow-sm border border-zinc-200 overflow-hidden flex flex-col w-full min-h-0 min-w-0">
          {mode === 'all' && !initialCategoryFilter && (
            <div className="flex border-b border-zinc-200 bg-zinc-50/50 px-4 pt-2 shrink-0 gap-2 overflow-x-auto">
              {([
                { id: 'ALL', name: 'Todos', count: counts.all },
                { id: 'cat_mp', name: 'Matéria-prima', count: counts.mp },
                { id: 'cat_emb', name: 'Embalagens', count: counts.emb }
              ] as const).map(tab => (
                <button key={tab.id} onClick={() => { setActiveMainTab(tab.id); setSelectedCategory(null); }} className={cn("px-4 py-2 text-xs font-bold border-b-2 -mb-px transition-colors cursor-pointer flex items-center gap-2", activeMainTab === tab.id ? "border-zinc-900 text-zinc-900 font-extrabold" : "border-transparent text-zinc-500 hover:text-zinc-800")}>
                  {tab.name}
                  <span className={cn("px-1.5 py-0.5 rounded-full text-[9px] font-bold font-mono", activeMainTab === tab.id ? "bg-zinc-900 text-white" : "bg-zinc-200 text-zinc-650")}>{tab.count}</span>
                </button>
              ))}
            </div>
          )}

          <div className="px-3 py-1.5 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between shrink-0 gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full w-full xl:w-auto">
              <div className="flex items-center gap-1.5 bg-white border border-zinc-300 rounded-md px-2.5 py-1 w-full sm:w-auto min-w-0 max-w-full">
                <Search className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                <input type="text" placeholder="Buscar código ou descrição..." value={search} onChange={e => setSearch(e.target.value)} className="text-xs bg-transparent border-none focus:outline-none min-w-0 w-full sm:w-40 2xl:w-48" />
              </div>
              {!initialCategoryFilter && (
                <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                  <Filter className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                  <select value={selectedCategory || ''} onChange={e => setSelectedCategory(e.target.value || null)} className="text-xs border border-zinc-300 rounded-md px-2 py-1 bg-white focus:ring-1 focus:ring-zinc-900 focus:outline-none min-w-0 max-w-[165px] 2xl:max-w-none">
                    <option value="">{mode === 'embalagens' ? 'Todas as Embalagens' : mode === 'materia_prima' ? 'Todas as Matérias-Primas' : (activeMainTab === 'ALL' ? 'Todas as Categorias' : 'Todas deste grupo')}</option>
                    <option value="unassigned">Somente sem subcategoria</option>
                    {filteredSubcategories.map(c => (<option key={c.id} value={c.id}>{c.name}</option>))}
                  </select>
                </div>
              )}
              <FiltroFornecedor valor={fornecedorFiltro} onValor={setFornecedorFiltro} opcoes={opcoesForn} agrupar={agruparFornecedor} onAgrupar={setAgruparFornecedor} />
              <select value={urgencyFilter} onChange={e => setUrgencyFilter(e.target.value)} className="text-xs border border-zinc-300 rounded-md px-2 py-1 bg-white focus:ring-1 focus:ring-zinc-900 focus:outline-none min-w-0 max-w-full">
                <option value="">Todos os Status</option>
                <option value="critical">🔴 Crítico (&lt; disparo)</option>
                <option value="warning">🟡 Atenção (disparo–meta)</option>
                <option value="ok">🟢 OK (≥ meta)</option>
              </select>
              <div className="flex items-center gap-1 sm:border-l border-zinc-300 sm:pl-2.5">
                <span className="text-xs text-zinc-500 font-semibold shrink-0">Disp./Obj.:</span>
                <input
                  type="number"
                  value={tempTriggerDays}
                  disabled={!canConfig}
                  onChange={e => setTempTriggerDays(e.target.value)}
                  onBlur={() => handleSaveTriggerDays(Number(tempTriggerDays) || 0)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      handleSaveTriggerDays(Number(tempTriggerDays) || 0);
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder="Disp"
                  title={canConfig ? 'Ponto de Disparo (dias)' : 'Apenas supervisor pode alterar Disp./Obj.'}
                  className="w-12 text-xs border border-zinc-300 rounded-md px-1 py-0.5 focus:ring-1 focus:ring-zinc-900 focus:outline-none text-center tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:bg-zinc-100 disabled:text-zinc-500 disabled:cursor-not-allowed"
                />
                <span className="text-zinc-400 text-xs">/</span>
                <input
                  type="number"
                  value={tempTargetDays}
                  disabled={!canConfig}
                  onChange={e => setTempTargetDays(e.target.value)}
                  onBlur={() => handleSaveTargetDays(Number(tempTargetDays) || 0)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      handleSaveTargetDays(Number(tempTargetDays) || 0);
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  placeholder="Obj"
                  title={canConfig ? 'Objetivo (dias)' : 'Apenas supervisor pode alterar Disp./Obj.'}
                  className="w-12 text-xs border border-zinc-300 rounded-md px-1 py-0.5 focus:ring-1 focus:ring-zinc-900 focus:outline-none text-center tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:bg-zinc-100 disabled:text-zinc-500 disabled:cursor-not-allowed"
                />
                <span className="text-[10px] text-zinc-400">d</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <span className="text-xs text-zinc-500">{filteredDemands.length} itens</span>
              {selectedItems.size > 0 && (
                <button 
                  onClick={handleAddSelectedToPrintList}
                  className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-md font-medium flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                  title="Adicionar itens selecionados à aba Lista de Compra"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  <span>Adicionar à Lista ({selectedItems.size})</span>
                </button>
              )}
              {mode === 'materia_prima' && (
                <button
                  onClick={() => setSemelhantesAberto(true)}
                  className="text-xs bg-white hover:bg-zinc-50 text-zinc-700 border border-zinc-200 px-2.5 py-1 rounded-md font-medium flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                  title="Grupos de insumos que se substituem: somam estoque, consumo e pedidos"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Itens semelhantes</span>
                </button>
              )}
              <button
                onClick={abrirPreviaLista}
                className="text-xs bg-zinc-900 hover:bg-zinc-800 text-white px-2.5 py-1 rounded-md font-medium flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                title="Revise os itens recomendados e confirme para colocá-los na aba Lista de Compra"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                <span>Recomendados → Lista</span>
              </button>
              <button 
                onClick={() => {
                  const neededCount = filteredDemands.filter(d => d.recommendedQty > 0).length;
                  setPrintFilterType(neededCount > 0 ? 'needed' : 'all');
                  setShowPrintModal(true);
                }} 
                className="text-xs bg-zinc-900 hover:bg-zinc-800 text-white px-2.5 py-1 rounded-md font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="xl:hidden">Imprimir</span>
                <span className="hidden xl:inline">Imprimir Relatório</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto min-h-0">
            {loading ? (
              <div className="flex items-center justify-center h-full text-zinc-500">Carregando...</div>
            ) : filteredDemands.length === 0 ? (
              <div className="flex items-center justify-center h-full text-zinc-500 flex-col gap-2">
                <Package className="h-8 w-8 text-zinc-300" />
                <p>Nenhuma demanda encontrada.</p>
              </div>
            ) : (
              <table className="w-full text-left text-xs 2xl:text-sm whitespace-nowrap">
                <thead className="bg-zinc-100 sticky top-0 z-10 shadow-sm">
                  <tr>
                    {mode !== 'materia_prima' && mode !== 'embalagens' && (
                      <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 border-b border-zinc-200 w-9">
                        <input type="checkbox" checked={selectedItems.size === filteredDemands.length && filteredDemands.length > 0} onChange={selectAll} className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900" />
                      </th>
                    )}
                    <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('description')}><span className="flex items-center gap-1">Ref / Item <SortIcon col="description" /></span></th>
                    <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('currentStock')}><span className="flex items-center justify-end gap-1">Estoque <SortIcon col="currentStock" /></span></th>
                    <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('overallAvg')}><span className="flex items-center justify-end gap-1">Média Mês <SortIcon col="overallAvg" /></span></th>
                    <th className="hidden 2xl:table-cell px-4 py-3 font-semibold text-zinc-500 border-b border-zinc-200 text-center text-[10px] uppercase tracking-wider">Médias (24 | 25 | 26)</th>
                    <th
                      className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 text-right"
                      title="Consumo previsto pela Produção Prevista (ordens do quadro sem lote, fila manual e sugestão automática)"
                    >
                      Sim. Produção
                    </th>
                    <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('futureStockForecast')}><span className="flex items-center justify-end gap-1">Prev. Futura <SortIcon col="futureStockForecast" /></span></th>
                    <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 text-center cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('estimatedDurationDays')}><span className="flex items-center justify-center gap-1">Duração Est. <SortIcon col="estimatedDurationDays" /></span></th>
                    <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-900 border-b border-zinc-200 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('recommendedQty')}><span className="flex items-center justify-end gap-1">Qtd Recom. <SortIcon col="recommendedQty" /></span></th>
                    <th className="px-2 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 border-b border-zinc-200 text-center w-10">Lista</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {paginatedDemands.map((demand, idx) => (
                    <React.Fragment key={demand.itemCode}>
                    {agruparFornecedor && (idx === 0 || nomeFornecedor(paginatedDemands[idx - 1].fornecedor) !== nomeFornecedor(demand.fornecedor)) && (
                      <LinhaGrupoFornecedor nome={nomeFornecedor(demand.fornecedor)} colSpan={20} />
                    )}
                    <tr onClick={() => setSelectedItemCode(demand.itemCode)} className={cn("hover:bg-zinc-50 transition-colors cursor-pointer", selectedItemCode === demand.itemCode && "bg-zinc-100", selectedItems.has(demand.itemCode) && "bg-blue-50/50")}>
                      {mode !== 'materia_prima' && mode !== 'embalagens' && (
                        <td className="px-2.5 py-2 2xl:px-4 2xl:py-3" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selectedItems.has(demand.itemCode)} onChange={() => toggleSelection(demand.itemCode)} className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900" />
                        </td>
                      )}
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 max-w-[200px] xl:max-w-[240px] 2xl:max-w-[340px]">
                        <div className="font-mono text-[11px] text-zinc-500">{demand.itemCode}</div>
                        <div className="font-medium text-zinc-900 truncate" title={demand.description}>{demand.description}</div>
                        {demand.fornecedor && <div className="text-[11px] text-zinc-500 truncate" title={`Fornecedor do último pedido: ${demand.fornecedor}`}>{demand.fornecedor}</div>}
                        {demand.classificacao && (
                          <span
                            className="inline-flex mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-zinc-100 text-zinc-600 border border-zinc-200"
                            title={
                              demand.classificacao === 'trocado'
                                ? 'Classificado pelo Edson como trocado: o consumo vai para o substituto'
                                : 'Classificado pelo Edson: não entra na recomendação de compra'
                            }
                          >
                            {demand.classificacao === 'sem_controle' ? 'Sem controle' : demand.classificacao === 'nao_usado' ? 'Não usado mais' : `Trocado → ${demand.classificacaoDetalhe ?? ''}`}
                          </span>
                        )}
                        {(() => {
                          const cleanCode = (demand.itemCode || '').replace(/\./g, '');
                          const activeReq = activeRequests[cleanCode] || activeRequests[demand.itemCode];
                          if (!activeReq) return null;
                          return (
                            <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                              {activeReq.erpPedidoNumero ? (
                                <span 
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200"
                                  title={`Pedido ERP #${activeReq.erpPedidoNumero} em ${activeReq.erpPedidoData || ''} (${activeReq.erpFornecedor || ''}) - Qtd: ${activeReq.erpPedidoQtd || ''}`}
                                >
                                  <Package className="h-3 w-3" /> Pedido ERP #{activeReq.erpPedidoNumero}
                                </span>
                              ) : (
                                <span 
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200"
                                  title={`Solicitado no ${activeReq.loteNumero} há ${activeReq.daysAgo} dias (Qtd: ${activeReq.quantityRequested})`}
                                >
                                  <Clock className="h-3 w-3" /> Solicitado ({activeReq.loteNumero} · {activeReq.daysAgo === 0 ? 'hoje' : `há ${activeReq.daysAgo}d`})
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        {demand.notes && <div className="text-[10px] text-zinc-400 italic mt-0.5 truncate max-w-xs">Obs: {demand.notes}</div>}
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right">
                        <div
                          className="font-medium"
                          title="Estoque = nQtdeEstoque da tela do ERP (último sync)"
                        >
                          <MarcaCalibrado calibracao={demand.calibracao} unit={demand.unit} />
                          {demand.currentStock.toLocaleString('pt-BR', {
                            maximumFractionDigits: 4,
                            minimumFractionDigits: 0,
                          })}{' '}
                          {demand.unit}
                        </div>
                        <div
                          className="text-[11px] 2xl:text-xs text-zinc-500"
                          title={
                            'R = reserva calculada pelos lotes abertos do ERP (D1 já desconta do estoque). P = pedidos de compra abertos no Hub. Prev. Futura = estoque + pedidos + manuais − sim. produção.'
                          }
                        >
                          −
                          {(demand.reservedQty ?? 0).toLocaleString('pt-BR', {
                            maximumFractionDigits: 3,
                          })}{' '}
                          R / +
                          {(demand.inOrders ?? 0).toLocaleString('pt-BR', {
                            maximumFractionDigits: 3,
                          })}{' '}
                          P
                        </div>
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right font-medium text-zinc-700">
                        <div>{demand.overallAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {demand.unit}</div>
                        {(demand.tendenciaAltaPct != null || demand.sazonalAltaPct != null) && (
                          <div className="mt-0.5 flex flex-wrap justify-end gap-1">
                            {demand.tendenciaAltaPct != null && (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
                                title={`Consumo médio nos últimos 3 meses: ${(demand.consumo3m ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${demand.unit}/mês`}
                              >
                                ↑ +{Math.round(demand.tendenciaAltaPct)}%
                              </span>
                            )}
                            {demand.sazonalAltaPct != null && (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-zinc-100 text-zinc-700 border border-zinc-200"
                                title={`Pico sazonal histórico nos próximos meses eleva a previsão em +${Math.round(demand.sazonalAltaPct)}%`}
                              >
                                Sazonal +{Math.round(demand.sazonalAltaPct)}%
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="hidden 2xl:table-cell px-4 py-3 text-center">
                        <div className="text-[10px] text-zinc-400 bg-zinc-50 py-1 rounded">{demand.avg2024.toFixed(0)} | {demand.avg2025.toFixed(0)} | {demand.avg2026.toFixed(0)}</div>
                      </td>
                      <td
                        className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right font-medium"
                        title="Consumo previsto pela Produção Prevista (ordens do quadro sem lote, fila manual e sugestão automática)"
                      >
                        {(demand.simProducao ?? 0) > 0 ? (
                          <span className="text-violet-700">
                            −{(demand.simProducao ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {demand.unit}
                          </span>
                        ) : (
                          <span className="text-zinc-300">-</span>
                        )}
                      </td>
                      <td
                        className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right font-medium text-zinc-900"
                        title={
                          demand.origemDemanda === 'vendas_produtos'
                            ? `Simulação atual: ${Math.round(demand.simProducao ?? 0).toLocaleString('pt-BR')} · Adicional até ${demand.targetDays ?? targetDaysInput} dias: ${Math.round(demand.adicionalAlemSim ?? 0).toLocaleString('pt-BR')} · Estoque já pronto nos produtos: ${Math.round(demand.estoqueProntoProdutos ?? 0).toLocaleString('pt-BR')} ${demand.unit}`
                            : undefined
                        }
                      >
                        {demand.futureStockForecast.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {demand.unit}
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-center">
                        <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11px] 2xl:text-xs font-medium", demand.urgency === 'critical' && "bg-red-100 text-red-800", demand.urgency === 'warning' && "bg-amber-100 text-amber-800", demand.urgency === 'ok' && "bg-emerald-100 text-emerald-800")}>
                          {demand.estimatedDurationDays === 9999 ? '∞' : `${demand.estimatedDurationDays} dias`}
                        </span>
                      </td>
                      <td
                        className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right"
                        title={
                          demand.origemDemanda === 'vendas_produtos'
                            ? `Simulação atual: ${Math.round(demand.simProducao ?? 0).toLocaleString('pt-BR')} · Adicional até ${demand.targetDays ?? targetDaysInput} dias: ${Math.round(demand.adicionalAlemSim ?? 0).toLocaleString('pt-BR')} · Estoque já pronto nos produtos: ${Math.round(demand.estoqueProntoProdutos ?? 0).toLocaleString('pt-BR')} ${demand.unit}`
                            : undefined
                        }
                      >
                        {demand.semControle ? (
                          <span className="text-zinc-300" title="Sem controle de estoque: não recomendado para compra">-</span>
                        ) : demand.recommendedQty <= 0 ? (
                          (demand.qtdAteObjetivo ?? 0) > 0 ? (
                            <span title={
                              demand.origemDemanda === 'vendas_produtos'
                                ? `Fora do gatilho (não entra em Recomendados) · Simulação atual: ${Math.round(demand.simProducao ?? 0).toLocaleString('pt-BR')} · Adicional até ${demand.targetDays ?? targetDaysInput} dias: ${Math.round(demand.adicionalAlemSim ?? 0).toLocaleString('pt-BR')} · Estoque já pronto nos produtos: ${Math.round(demand.estoqueProntoProdutos ?? 0).toLocaleString('pt-BR')} ${demand.unit}`
                                : 'Fora do gatilho: quanto falta para chegar ao objetivo (não entra em Recomendados)'
                            }>
                              <span className="font-medium text-zinc-400">{(demand.qtdAteObjetivo ?? 0).toLocaleString('pt-BR')}</span>
                              <span className="text-[11px] text-zinc-400 ml-1">{demand.unit}</span>
                            </span>
                          ) : (
                            <span className="text-zinc-300">—</span>
                          )
                        ) : (
                          <>
                            <span className="font-bold text-zinc-900 text-sm 2xl:text-base">{demand.recommendedQty.toLocaleString('pt-BR')}</span>
                            <span className="text-[11px] text-zinc-500 ml-1">{demand.unit}</span>
                          </>
                        )}
                      </td>
                      <td className="px-2 py-2 2xl:px-4 2xl:py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => handleTogglePrintList(demand.itemCode)}
                          className={cn(
                            "p-1.5 rounded-lg transition-colors cursor-pointer",
                            isInPrintList(demand.itemCode) 
                              ? "text-emerald-600 hover:bg-emerald-50" 
                              : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-650"
                          )}
                          title={isInPrintList(demand.itemCode) ? "Remover da Lista de Compra" : "Adicionar à Lista de Compra"}
                        >
                          {isInPrintList(demand.itemCode) ? (
                            <CheckCircle2 className="h-4.5 w-4.5" />
                          ) : (
                            <PlusCircle className="h-4.5 w-4.5" />
                          )}
                        </button>
                      </td>
                    </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {totalPages > 1 && (
            <div className="px-3 sm:px-4 py-2 border-t border-zinc-200 bg-zinc-50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 shrink-0">
              <span className="text-[10px] sm:text-xs text-zinc-500">Mostrando {Math.min(filteredDemands.length, (currentPage - 1) * itemsPerPage + 1)} a {Math.min(filteredDemands.length, currentPage * itemsPerPage)} de {filteredDemands.length} itens</span>
              <div className="flex items-center gap-2">
                <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="px-3 py-1.5 rounded-lg border border-zinc-200 text-xs font-bold bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed">Anterior</button>
                <span className="text-xs text-zinc-500">Pág {currentPage} de {totalPages}</span>
                <button disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="px-3 py-1.5 rounded-lg border border-zinc-200 text-xs font-bold bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed">Próximo</button>
              </div>
            </div>
          )}
        </div>

        <Drawer
          isOpen={Boolean(selectedItemCode)}
          onClose={() => setSelectedItemCode(null)}
          title={details?.description || 'Carregando...'}
          subtitle={`Código: ${selectedItemCode}`}
          badge="Detalhes do Insumo"
          tabs={[
            { id: 'visao_geral', label: 'Visão Geral', icon: Info },
            { id: 'consumo', label: 'Consumo', icon: BarChart3 },
            { id: 'pedidos', label: 'Pedidos Abertos', icon: Clock },
            { id: 'historico_pedidos', label: 'Histórico de Pedidos', icon: FileText },
            { id: 'producao', label: 'Produção', icon: Factory },
            { id: 'simulacao', label: 'Simulação', icon: Calculator },
            { id: 'semelhantes', label: 'Semelhantes', icon: Layers, show: similarItems.length > 0 },
            { id: 'configuracoes', label: 'Configurações', icon: Settings },
          ]}
          activeTab={drawerTab}
          onTabChange={(tabId) => setDrawerTab(tabId as any)}
          loading={detailsLoading}
          loadingText="Carregando análises detalhadas..."
          size="xl"
        >
          {details ? (
            <>

                {/* ===== TAB: Visão Geral ===== */}
                {drawerTab === 'visao_geral' && (
                  <>
                    {/* Info Stats Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                      <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm text-left relative group">
                        <div className="flex items-center justify-between">
                          <span className="text-[9px] text-zinc-400 font-bold uppercase block tracking-wider">Estoque Atual</span>
                          <button
                            onClick={() => handleSyncDrawerStockLive(details.code)}
                            disabled={syncingDrawerStock}
                            title="Reconsultar saldo do ERP em tempo real"
                            className="p-1 text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200 rounded transition-all cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={cn("h-3 w-3", syncingDrawerStock && "animate-spin text-zinc-700")} />
                          </button>
                        </div>
                        <p className="text-lg font-extrabold text-zinc-900 mt-1">
                          {details.currentStock.toLocaleString('pt-BR')} <span className="text-xs font-semibold text-zinc-500">{details.unit}</span>
                        </p>
                        <NotaCalibracao
                          calibracao={details.calibracao}
                          unit={details.unit}
                          onRemover={async () => {
                            await api.removeStockCalibration(details.code);
                            await loadDetails(details.code);
                            loadDemands();
                          }}
                        />
                      </div>

                      <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm text-left">
                        <span className="text-[9px] text-zinc-400 font-bold uppercase block tracking-wider">Último Recebimento</span>
                        <p className="text-xs font-bold text-zinc-805 mt-2 truncate" title={details.lastReceivedDoc ? `NF #${details.lastReceivedDoc}` : undefined}>
                          {formatDate(details.lastReceivedDate)}
                        </p>
                        <span className="text-[9px] text-zinc-400 block mt-0.5">
                          {details.lastReceivedDoc ? `NF #${details.lastReceivedDoc}` : '-'}
                        </span>
                      </div>
                      <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm text-left">
                        <span className="text-[9px] text-zinc-400 font-bold uppercase block tracking-wider">Último Uso Produção</span>
                        <p className="text-xs font-bold text-zinc-805 mt-2 truncate" title={details.lastUsedLote ? `Lote #${details.lastUsedLote}` : undefined}>
                          {formatDate(details.lastUsedDate)}
                        </p>
                        <span className="text-[9px] text-zinc-400 block mt-0.5">
                          {details.lastUsedLote ? `Lote: ${details.lastUsedLote}` : '-'}
                        </span>
                      </div>
                    </div>

                    {selectedDemand && selectedDemand.origemDemanda === 'vendas_produtos' ? (
                      <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl text-left space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] text-zinc-500 font-bold uppercase tracking-wider">
                            Demanda pelos produtos
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {selectedDemand.tendenciaAltaPct != null && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                ↑ +{Math.round(selectedDemand.tendenciaAltaPct)}%
                              </span>
                            )}
                            {selectedDemand.sazonalAltaPct != null && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-zinc-100 text-zinc-700 border border-zinc-200">
                                Sazonal +{Math.round(selectedDemand.sazonalAltaPct)}%
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          <div className="bg-white border border-zinc-200 rounded-lg px-3 py-2">
                            <span className="text-[10px] text-zinc-400 font-semibold block">Venda dos produtos</span>
                            <span className="font-bold text-zinc-900 tabular-nums">
                              {selectedDemand.overallAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {details.unit}/mês
                            </span>
                          </div>
                          <div className="bg-white border border-zinc-200 rounded-lg px-3 py-2">
                            <span className="text-[10px] text-zinc-400 font-semibold block">Baixa no estoque (12m)</span>
                            <span className="font-bold text-zinc-800 tabular-nums">
                              {(selectedDemand.mediaBaixaHistorica ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {details.unit}/mês
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-zinc-600 tabular-nums">
                          Necessidade em {selectedDemand.targetDays ?? targetDaysInput} dias: Simulação ({(selectedDemand.simProducao ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}) + Adicional p/ fechar {selectedDemand.targetDays ?? targetDaysInput} dias ({(selectedDemand.adicionalAlemSim ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}) = <strong>{((selectedDemand.simProducao ?? 0) + (selectedDemand.adicionalAlemSim ?? 0)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {details.unit}</strong>
                          {(selectedDemand.estoqueProntoProdutos ?? 0) > 0 && (
                            <span className="text-zinc-500"> · Estoque já pronto nos produtos: {Math.round(selectedDemand.estoqueProntoProdutos ?? 0).toLocaleString('pt-BR')} {details.unit}</span>
                          )}
                        </p>
                        {selectedDemand.desvioPerdaPct != null && (
                          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-medium">
                            {selectedDemand.desvioPerdaPct > 999
                              ? 'Baixa física muito acima das vendas dos produtos — verificar perda na linha ou fórmula.'
                              : `Baixa física ${Math.round(selectedDemand.desvioPerdaPct)}% acima das vendas dos produtos — verificar perda na linha ou fórmula.`}
                          </p>
                        )}
                      </div>
                    ) : (
                      selectedDemand && (selectedDemand.consumo3m != null || selectedDemand.tendenciaAltaPct != null) && (
                        <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl text-left space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] text-zinc-500 font-bold uppercase tracking-wider">
                              Consumo recente
                            </span>
                            {selectedDemand.tendenciaAltaPct != null && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                ↑ +{Math.round(selectedDemand.tendenciaAltaPct)}%
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-3 text-xs">
                            <div className="bg-white border border-zinc-200 rounded-lg px-3 py-2">
                              <span className="text-[10px] text-zinc-400 font-semibold block">Média Geral</span>
                              <span className="font-bold text-zinc-800 tabular-nums">
                                {selectedDemand.overallAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {details.unit}/m
                              </span>
                            </div>
                            <div className="bg-white border border-zinc-200 rounded-lg px-3 py-2">
                              <span className="text-[10px] text-zinc-400 font-semibold block">Últimos 3 Meses</span>
                              <span className="font-bold text-zinc-900 tabular-nums">
                                {(selectedDemand.consumo3m ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {details.unit}/m
                              </span>
                            </div>
                          </div>
                          {selectedDemand.tendenciaAltaPct != null && (
                            <p className="text-[11px] text-zinc-600">
                              O consumo subiu nos últimos 3 meses — a cobertura e a sugestão de compra já consideram esse ritmo maior.
                            </p>
                          )}
                        </div>
                      )
                    )}

                    {details.lastReceivedDate && (
                      <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm space-y-2.5 text-left">
                        <span className="text-[10px] text-zinc-500 font-extrabold uppercase tracking-wider block">
                          Uso Desde o Último Recebimento ({formatDate(details.lastReceivedDate)})
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 pt-1">
                          <div>
                            <span className="text-[9px] text-zinc-400 font-bold block">Consumo Total</span>
                            <span className="text-sm font-bold text-zinc-800">
                              {details.consumedSinceLastReceived?.toLocaleString('pt-BR') || 0} {details.unit}
                            </span>
                          </div>
                          <div>
                            <span className="text-[9px] text-zinc-400 font-bold block">Tempo Decorrido</span>
                            <span className="text-sm font-bold text-zinc-800">
                              {details.daysSinceLastReceived || 0} dias
                            </span>
                          </div>
                          <div>
                            <span className="text-[9px] text-zinc-400 font-bold block">Média Projetada</span>
                            <span className="text-sm font-bold text-emerald-700">
                              {details.avgMonthlySinceLastReceived?.toLocaleString('pt-BR') || 0} {details.unit}/mês
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Notes Panel (Editable) */}
                    <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2 text-left">
                      <div className="flex items-center justify-between">
                        <h5 className="text-xs font-bold text-zinc-700 flex items-center gap-1.5">
                          <Info className="h-4 w-4 text-zinc-400 shrink-0" /> Observações do Insumo
                        </h5>
                        {isEditingNotes ? (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={async () => {
                                try {
                                  await api.updateItemDetails(details.code, tempNotes.trim() || null, false);
                                  setIsEditingNotes(false);
                                  loadDetails(details.code);
                                } catch (e) {
                                  console.error(e);
                                  alert("Erro ao salvar observações");
                                }
                              }}
                              className="text-[10px] font-bold text-emerald-600 hover:text-emerald-800 transition-colors cursor-pointer"
                            >
                              Salvar
                            </button>
                            <button
                              onClick={() => {
                                setTempNotes(details.notes || '');
                                setIsEditingNotes(false);
                              }}
                              className="text-[10px] font-bold text-zinc-400 hover:text-zinc-650 transition-colors cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setTempNotes(details.notes || '');
                              setIsEditingNotes(true);
                            }}
                            className="text-[10px] font-bold text-zinc-500 hover:text-zinc-800 transition-colors cursor-pointer"
                          >
                            Editar
                          </button>
                        )}
                      </div>
                      {isEditingNotes ? (
                        <textarea
                          value={tempNotes}
                          onChange={(e) => setTempNotes(e.target.value)}
                          className="w-full text-xs border border-zinc-300 rounded-md p-2 focus:ring-1 focus:ring-zinc-900 focus:outline-none bg-white"
                          rows={3}
                          placeholder="Digite observações sobre este insumo..."
                        />
                      ) : (
                        <p className={cn("text-xs mt-0.5 whitespace-pre-wrap", details.notes ? "text-zinc-750" : "text-zinc-400 italic")}>
                          {details.notes || "Nenhuma observação registrada."}
                        </p>
                      )}
                    </div>

                    {/* Products Used In */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-105 pb-2">
                        <Database className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Produtos que Utilizam este Insumo</h4>
                      </div>
                      {!details.productsUsedIn || details.productsUsedIn.length === 0 ? (
                        <p className="text-xs text-zinc-400 py-2">Este insumo não está cadastrado em nenhuma fórmula de produto ativo.</p>
                      ) : (
                        <div className="bg-white border border-zinc-200 rounded-xl overflow-x-auto shadow-sm max-h-56 overflow-y-auto">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-200 sticky top-0">
                              <tr>
                                <th className="px-2.5 py-2">Código</th>
                                <th className="px-2.5 py-2">Produto</th>
                                <th className="px-2.5 py-2 text-right" title="Quantidade do insumo por unidade na fórmula">Qtd/un</th>
                                <th className="px-2.5 py-2 text-right">Venda/mês</th>
                                <th className="px-2.5 py-2 text-right" title="Estoque acabado líquido já pronto no produto">Pronto</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100">
                              {details.productsUsedIn.map((p) => (
                                <tr key={p.productCode} className="hover:bg-zinc-50/50 transition-colors">
                                  <td className="px-2.5 py-2 font-bold text-zinc-500 font-mono">{p.productCode}</td>
                                  <td className="px-2.5 py-2 font-semibold text-zinc-800 max-w-[170px] sm:max-w-[205px] truncate" title={p.description}>{p.description}</td>
                                  <td className="px-2.5 py-2 text-right font-medium text-zinc-900 tabular-nums">
                                    {p.quantity.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}
                                  </td>
                                  <td className="px-2.5 py-2 text-right font-medium text-zinc-700 tabular-nums">
                                    {(p.mediaVendas ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}
                                  </td>
                                  <td className="px-2.5 py-2 text-right font-semibold text-zinc-900 tabular-nums">
                                    {(p.estoquePronto ?? 0).toLocaleString('pt-BR')}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Recent Invoices / NF */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-105 pb-2">
                        <FileText className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Histórico Recente de NF</h4>
                      </div>
                      {details.recentInvoices.length === 0 ? (
                        <p className="text-xs text-zinc-400 py-3">Sem registros de notas fiscais de compra para este insumo.</p>
                      ) : (
                        <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                              <tr>
                                <th className="px-4 py-3">NF</th>
                                <th className="px-4 py-3">Data</th>
                                <th className="px-4 py-3">Fornecedor</th>
                                <th className="px-4 py-3 text-right">Qtd</th>
                                <th className="px-4 py-3 text-right">Preço Unit</th>
                                <th className="px-4 py-3 text-right">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 text-[11px]">
                              {details.recentInvoices.map((inv, idx) => (
                                <tr key={`${inv.invoiceNumber}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                  <td className="px-4 py-2.5 font-bold text-zinc-700">#{inv.invoiceNumber}</td>
                                  <td className="px-4 py-2.5 text-zinc-550">{formatDate(inv.invoiceDate)}</td>
                                  <td className="px-4 py-2.5 font-semibold text-zinc-850 max-w-[150px] truncate" title={inv.supplierName}>
                                    {inv.supplierName}
                                  </td>
                                  <td className="px-4 py-2.5 text-right text-zinc-800">
                                    {inv.quantity.toLocaleString('pt-BR')}
                                  </td>
                                  <td className="px-4 py-2.5 text-right text-zinc-550">
                                    {formatCurrency(inv.unitPrice)}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-bold text-zinc-900">
                                    {formatCurrency(inv.totalValue)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                )}

                {/* ===== TAB: Consumo ===== */}
                {drawerTab === 'consumo' && (
                  <>
                    {/* YoY Consumption */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-105 pb-2">
                        <TrendingUp className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Médias de Consumo Ano a Ano</h4>
                      </div>
                      {details.consumptionYoy.length === 0 ? (
                        <p className="text-xs text-zinc-400 py-3">Sem histórico de consumo registrado.</p>
                      ) : (
                        <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                              <tr>
                                <th className="px-4 py-3">Ano</th>
                                <th className="px-4 py-3 text-right">Consumo Total ({details.unit})</th>
                                <th className="px-4 py-3 text-right">Média Mensal</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100">
                              {details.consumptionYoy.map((c) => (
                                <tr key={c.year} className="hover:bg-zinc-50/50 transition-colors">
                                  <td className="px-4 py-2.5 font-bold text-zinc-805">{c.year}</td>
                                  <td className="px-4 py-2.5 text-right font-semibold text-zinc-950">
                                    {c.totalQty.toLocaleString('pt-BR')}
                                  </td>
                                  <td className="px-4 py-2.5 text-right text-zinc-550">
                                    {c.monthlyAvg.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Monthly Consumption Detailed (Bar chart) */}
                    <div className="space-y-3">
                      <div className="flex justify-between items-center border-b border-zinc-105 pb-2">
                        <div className="flex items-center gap-2">
                          <BarChart3 className="h-4 w-4 text-zinc-650" />
                          <h4 className="font-extrabold text-sm text-zinc-900">Consumo Mensal Detalhado</h4>
                        </div>
                        <select
                          value={selectedYear}
                          onChange={(e) => setSelectedYear(Number(e.target.value))}
                          className="px-2.5 py-1 bg-white border border-zinc-200 rounded-lg text-xs font-bold font-sans cursor-pointer focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                        >
                          {availableYears.map(year => (
                            <option key={year} value={year}>{year}</option>
                          ))}
                        </select>
                      </div>

                      <GraficoMensalBarras
                        series={details.monthlyConsumption}
                        year={selectedYear}
                        unit={details.unit}
                        emptyText="Nenhum consumo mensal registrado neste ano."
                      />
                    </div>
                  </>
                )}

                {/* ===== TAB: Pedidos em Aberto ===== */}
                {drawerTab === 'pedidos' && (
                  <>
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-105 pb-2">
                        <Clock className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Pedidos de Compra em Aberto</h4>
                      </div>
                      {!details.pendingOrders || details.pendingOrders.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 text-zinc-400">
                          <Clock className="h-8 w-8 text-zinc-300 mb-2" />
                          <p className="text-sm font-medium">Nenhum pedido de compra em aberto</p>
                          <p className="text-xs mt-0.5">Este insumo não possui pedidos pendentes.</p>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-3 mb-4">
                            <div className="bg-blue-50/50 border border-blue-100 p-3 rounded-xl text-left">
                              <span className="text-[9px] text-blue-500 font-bold uppercase tracking-wider">Pedidos Abertos</span>
                              <p className="text-xl font-extrabold text-blue-700 mt-0.5">{details.pendingOrders.length}</p>
                            </div>
                            <div className="bg-amber-50/50 border border-amber-100 p-3 rounded-xl text-left">
                              <span className="text-[9px] text-amber-600 font-bold uppercase tracking-wider">Qtd Total Pendente</span>
                              <p className="text-xl font-extrabold text-amber-700 mt-0.5">
                                {details.pendingOrders.reduce((sum, po) => sum + (po.nQtde - po.nChegou), 0).toLocaleString('pt-BR')}
                                <span className="text-xs font-semibold text-zinc-500 ml-1">{details.unit}</span>
                              </p>
                            </div>
                          </div>
                          <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                            <table className="w-full text-left text-xs whitespace-nowrap">
                              <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                                <tr>
                                  <th className="px-4 py-3">Pedido</th>
                                  <th className="px-4 py-3">Data</th>
                                  <th className="px-4 py-3">Fornecedor</th>
                                  <th className="px-4 py-3 text-right">Qtd Pedida</th>
                                  <th className="px-4 py-3 text-right">Qtd Falta</th>
                                  <th className="px-4 py-3 text-right">Preço</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100 text-[11px]">
                                {details.pendingOrders.map((po, idx) => (
                                  <tr key={`${po.nPedido}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                    <td className="px-4 py-2.5 font-bold text-zinc-700">#{po.nPedido}</td>
                                    <td className="px-4 py-2.5 text-zinc-500">{formatDate(po.dPedido)}</td>
                                    <td className="px-4 py-2.5 font-semibold text-zinc-800 max-w-[150px] truncate" title={po.cNomeF || ''}>
                                      {po.cNomeF || '-'}
                                    </td>
                                    <td className="px-4 py-2.5 text-right text-zinc-800">
                                      {po.nQtde.toLocaleString('pt-BR')}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-bold text-amber-600">
                                      {(po.nQtde - po.nChegou).toLocaleString('pt-BR')}
                                    </td>
                                    <td className="px-4 py-2.5 text-right text-zinc-900 font-bold">
                                      {formatCurrency(po.nPreco)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}

                {/* ===== TAB: Histórico de Pedidos ===== */}
                {drawerTab === 'historico_pedidos' && (
                  <>
                    <HistoricoPedidosTable pedidos={details.allOrders} rotuloItem="insumo" />
                  </>
                )}

                {/* ===== TAB: Produção ===== */}
                {drawerTab === 'producao' && (
                  <>
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-105 pb-2">
                        <Factory className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Ordens de Produção em Aberto / Pendentes</h4>
                      </div>
                      {!details.openProductionOrders || details.openProductionOrders.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 text-zinc-400">
                          <Factory className="h-8 w-8 text-zinc-300 mb-2" />
                          <p className="text-sm font-medium">Nenhuma ordem de produção em aberto</p>
                          <p className="text-xs mt-0.5">Todas as OPs deste insumo estão concluídas ou pesadas.</p>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-2.5 mb-3">
                            <div className="bg-indigo-50/40 border border-indigo-100 p-2.5 rounded-xl text-left">
                              <span className="text-[9px] text-indigo-500 font-bold uppercase tracking-wider block">Ordens</span>
                              <p className="text-lg font-extrabold text-indigo-700 mt-0.5">{details.openProductionOrders.length}</p>
                            </div>
                            <div className="bg-amber-50/40 border border-amber-100 p-2.5 rounded-xl text-left">
                              <span className="text-[9px] text-amber-600 font-bold uppercase tracking-wider block">Total Esperado</span>
                              <p className="text-lg font-extrabold text-amber-700 mt-0.5">
                                {details.openProductionOrders.reduce((sum, op) => sum + op.insumoQtyNeeded, 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}
                                <span className="text-[10px] font-semibold text-zinc-500 ml-1">{details.unit}</span>
                              </p>
                            </div>
                          </div>
                          <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                            <table className="w-full text-left text-xs whitespace-nowrap">
                              <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                                <tr>
                                  <th className="px-3 py-2.5">Lote</th>
                                  <th className="px-3 py-2.5">Produto</th>
                                  <th className="px-3 py-2.5">Data</th>
                                  <th className="px-3 py-2.5 text-center">Status</th>
                                  <th className="px-3 py-2.5 text-right">Qtd Lote</th>
                                  <th className="px-3 py-2.5 text-right">Esperado</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100 text-[11px]">
                                {details.openProductionOrders.map((op, idx) => {
                                  const getStatusBadge = (status, label) => {
                                    const s = (status || '').toUpperCase();
                                    if (s === 'EA') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-zinc-100 text-zinc-650 uppercase">EA</span>;
                                    if (s === 'CF') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-emerald-100 text-emerald-800 uppercase">CF</span>;
                                    if (s === 'PG') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-amber-100 text-amber-800 uppercase">PG</span>;
                                    if (s === 'PP') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-blue-100 text-blue-800 uppercase">PP</span>;
                                    if (s === 'PR') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-indigo-100 text-indigo-800 uppercase">PR</span>;
                                    if (s === 'EN') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-purple-100 text-purple-800 uppercase">EN</span>;
                                    if (s === 'CA') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-red-100 text-red-800 uppercase">CA</span>;
                                    if (s === 'FP') return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-zinc-200 text-zinc-800 uppercase">FP</span>;
                                    return <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-zinc-100 text-zinc-600 uppercase">{label || status}</span>;
                                  };

                                  return (
                                    <tr
                                      key={`${op.productCode}-${op.loteNumber}-${idx}`}
                                      className={cn(
                                        'hover:bg-zinc-50/50 transition-colors',
                                        op.loteNumber && 'cursor-pointer'
                                      )}
                                      onClick={() => op.loteNumber && setLoteDetailsNumber(op.loteNumber)}
                                      title={op.loteNumber ? 'Clique para ver análise detalhada do lote' : undefined}
                                    >
                                      <td className="px-3 py-2 font-bold text-indigo-700 font-mono text-[10px] hover:underline">
                                        {op.loteNumber || 'S/L'}
                                      </td>
                                      <td className="px-3 py-2">
                                        <div className="font-mono text-[9px] text-zinc-400">{op.productCode}</div>
                                        <div className="font-semibold text-zinc-850 truncate max-w-[150px]" title={op.productDescription}>
                                          {op.productDescription}
                                        </div>
                                      </td>
                                      <td className="px-3 py-2 text-zinc-500">{formatDate(op.productionDate)}</td>
                                      <td className="px-3 py-2 text-center">
                                        {getStatusBadge(op.status, op.statusLabel)}
                                      </td>
                                      <td className="px-3 py-2 text-right font-medium text-zinc-700">
                                        {op.quantityProduced.toLocaleString('pt-BR')}
                                      </td>
                                      <td className="px-3 py-2 text-right font-bold text-indigo-700">
                                        {op.insumoQtyNeeded.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
                {/* ===== TAB: Simulação ===== */}
                {drawerTab === 'simulacao' && (
                  <>
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-150 pb-2">
                        <Calculator className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Produção Prevista (Ordens, Fila e Sugestão)</h4>
                      </div>
                      {(details.simulation?.trocas ?? []).map((t) => (
                        <p
                          key={t.insumoPara}
                          className="mb-2 text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5"
                          title="Troca decidida em Produção > Insumos da Semana. Não altera o ERP nem a fórmula."
                        >
                          {t.quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {details.unit} trocados para{' '}
                          {t.descricaoPara || t.insumoPara}
                        </p>
                      ))}
                      {!details.simulation || details.simulation.products.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 text-zinc-400">
                          <Calculator className="h-8 w-8 text-zinc-300 mb-2" />
                          <p className="text-sm font-medium text-center px-4">
                            Nenhuma ordem planejada, item na fila ou sugestão de produção usa este insumo.
                          </p>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-3">
                            <div className="bg-amber-50/40 border border-amber-100 p-2.5 rounded-xl text-left">
                              <span className="text-[9px] text-amber-600 font-bold uppercase tracking-wider block">Total Insumo</span>
                              <p className="text-base font-extrabold text-amber-700 mt-0.5">
                                {details.simulation.totalInsumoQty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                                <span className="text-[10px] font-semibold text-zinc-500 ml-1">{details.unit}</span>
                              </p>
                            </div>
                            <div className="bg-zinc-50 border border-zinc-150 p-2.5 rounded-xl text-left">
                              <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider block">Ordens Quadro</span>
                              <p className="text-base font-extrabold text-zinc-800 mt-0.5">
                                {(details.simulation.totalOrdemQty ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                                <span className="text-[10px] font-semibold text-zinc-500 ml-1">{details.unit}</span>
                              </p>
                            </div>
                            <div className="bg-zinc-50 border border-zinc-150 p-2.5 rounded-xl text-left">
                              <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider block">Fila Manual</span>
                              <p className="text-base font-extrabold text-zinc-800 mt-0.5">
                                {(details.simulation.totalFilaManualQty ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                                <span className="text-[10px] font-semibold text-zinc-500 ml-1">{details.unit}</span>
                              </p>
                            </div>
                            <div className="bg-zinc-50 border border-zinc-150 p-2.5 rounded-xl text-left">
                              <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider block">Sugestão ({details.simulation.productCount} itens)</span>
                              <p className="text-base font-extrabold text-zinc-800 mt-0.5">
                                {(details.simulation.totalSugestaoQty ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                                <span className="text-[10px] font-semibold text-zinc-500 ml-1">{details.unit}</span>
                              </p>
                            </div>
                          </div>
                          {/* Cartões compactos no celular */}
                          <div className="md:hidden space-y-2">
                            {details.simulation.products.map((p) => {
                              const unProd = p.unidadeProducao || 'un';
                              const diaFmt = p.dia && p.dia.length >= 10
                                ? `${p.dia.slice(8, 10)}/${p.dia.slice(5, 7)}`
                                : null;
                              return (
                                <div key={`m-${p.camada || 'auto'}-${p.status}-${p.productCode}`} className="bg-white border border-zinc-150 rounded-xl p-3 space-y-1.5 shadow-2xs">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-mono font-bold text-xs text-zinc-800">{p.productCode}</span>
                                        <span className={cn(
                                          "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide",
                                          p.status === 'ordem_aprovada' && "bg-emerald-50 text-emerald-700",
                                          p.status === 'ordem_planejada' && "bg-sky-50 text-sky-700",
                                          p.status === 'fila_manual' && "bg-violet-50 text-violet-700",
                                          p.status === 'critico' && "bg-red-50 text-red-700",
                                          p.status === 'ordem' && "bg-amber-50 text-amber-700",
                                          p.status === 'saindo_de_linha' && "bg-orange-50 text-orange-700",
                                          !['ordem_aprovada', 'ordem_planejada', 'fila_manual', 'critico', 'ordem', 'saindo_de_linha'].includes(p.status) && "bg-zinc-100 text-zinc-600",
                                        )}>
                                          {p.statusLabel || p.status}{diaFmt ? ` · ${diaFmt}` : ''}
                                        </span>
                                      </div>
                                      <p className="text-xs font-semibold text-zinc-800 truncate mt-0.5">{p.description || '-'}</p>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <span className="text-[9px] text-zinc-400 font-bold uppercase block">Total</span>
                                      <span className="text-xs font-extrabold text-zinc-900">
                                        {p.insumoQty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {details.unit}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-between text-[11px] text-zinc-500 pt-1 border-t border-zinc-100">
                                    <span>Produzir: <strong className="text-zinc-700">{p.productionQty.toLocaleString('pt-BR', { maximumFractionDigits: unProd === 'kg' ? 1 : 0 })} {unProd}</strong></span>
                                    <span>Uso: <span className="font-mono text-zinc-700">{p.qtyPerUnit.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</span></span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* Tabela enxuta no desktop */}
                          <div className="hidden md:block bg-white border border-zinc-150 rounded-xl overflow-x-auto shadow-sm">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150 whitespace-nowrap">
                                <tr>
                                  <th className="px-2.5 py-2.5">Produto / componente</th>
                                  <th className="px-2 py-2.5 text-center">Camada / Origem</th>
                                  <th className="px-2 py-2.5 text-right">Qtd produzir</th>
                                  <th className="px-2 py-2.5 text-right">Uso/base</th>
                                  <th className="px-2.5 py-2.5 text-right">Total insumo</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100 text-[11px]">
                                {details.simulation.products.map((p) => {
                                  const unProd = p.unidadeProducao || 'un';
                                  const diaFmt = p.dia && p.dia.length >= 10
                                    ? `${p.dia.slice(8, 10)}/${p.dia.slice(5, 7)}`
                                    : null;
                                  return (
                                  <tr key={`${p.camada || 'auto'}-${p.status}-${p.productCode}`} className="hover:bg-zinc-50/50 transition-colors">
                                    <td className="px-2.5 py-2 max-w-[175px]" title={`${p.productCode} — ${p.description}`}>
                                      <span className="font-mono font-bold text-zinc-700 block leading-tight">{p.productCode}</span>
                                      <span className="font-semibold text-zinc-800 truncate block">{p.description || '-'}</span>
                                    </td>
                                    <td className="px-2 py-2 text-center whitespace-nowrap">
                                      <span className={cn(
                                        "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide",
                                        p.status === 'ordem_aprovada' && "bg-emerald-50 text-emerald-700",
                                        p.status === 'ordem_planejada' && "bg-sky-50 text-sky-700",
                                        p.status === 'fila_manual' && "bg-violet-50 text-violet-700",
                                        p.status === 'critico' && "bg-red-50 text-red-700",
                                        p.status === 'ordem' && "bg-amber-50 text-amber-700",
                                        p.status === 'saindo_de_linha' && "bg-orange-50 text-orange-700",
                                        !['ordem_aprovada', 'ordem_planejada', 'fila_manual', 'critico', 'ordem', 'saindo_de_linha'].includes(p.status) && "bg-zinc-100 text-zinc-600",
                                      )}>
                                        {p.statusLabel || p.status}{diaFmt ? ` · ${diaFmt}` : ''}
                                      </span>
                                    </td>
                                    <td className="px-2 py-2 text-right text-zinc-800 whitespace-nowrap">
                                      {p.productionQty.toLocaleString('pt-BR', { maximumFractionDigits: unProd === 'kg' ? 1 : 0 })} {unProd}
                                    </td>
                                    <td className="px-2 py-2 text-right text-zinc-600 whitespace-nowrap">
                                      <span className="font-mono">{p.qtyPerUnit.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</span>
                                      {p.qtyPerUnit > 0 && p.qtyPerUnit < 0.999 && unProd !== 'kg' && (() => {
                                        const inv = 1 / p.qtyPerUnit;
                                        const r = Math.round(inv);
                                        if (Math.abs(r - inv) < 0.05 && r >= 2) {
                                          return (
                                            <span className="text-[9px] text-zinc-400 block leading-none mt-0.5" title={`1 ${details.unit || 'un'} a cada ${r} unidades do produto`}>
                                              1 {details.unit || 'cx'} / {r} un
                                            </span>
                                          );
                                        }
                                        return null;
                                      })()}
                                    </td>
                                    <td className="px-2.5 py-2 text-right font-bold text-zinc-900 whitespace-nowrap">
                                      {p.insumoQty.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {details.unit}
                                    </td>
                                  </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}

                {/* ===== TAB: Semelhantes ===== */}
                {drawerTab === 'semelhantes' && (
                  <div className="space-y-6">
                    <div className="flex items-center gap-2 border-b border-zinc-200 pb-2">
                      <Layers className="h-4 w-4 text-zinc-650" />
                      <h4 className="font-extrabold text-sm text-zinc-900">Insumos Semelhantes Combinados</h4>
                    </div>

                    <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4">
                      <p className="text-xs text-zinc-505 leading-relaxed">
                        Exibindo a projeção consolidada (estoque, consumo e pedidos) do item atual somado aos semelhantes cadastrados.
                      </p>
                    </div>

                    {(() => {
                      const currentDemand = demands.find(d => d.itemCode === selectedItemCode);
                      const similarDemands = similarItems
                        .map(sim => demands.find(d => d.itemCode === sim.code))
                        .filter((d): d is DemandResult => !!d);

                      if (!currentDemand) {
                        return <div className="text-sm text-zinc-400 text-center">Nenhum dado de demanda disponível para o item.</div>;
                      }

                      const totalEstoque = currentDemand.currentStock + similarDemands.reduce((acc, s) => acc + s.currentStock, 0);
                      const totalMedia = currentDemand.overallAvg + similarDemands.reduce((acc, s) => acc + s.overallAvg, 0);
                      const totalPedidos = currentDemand.inOrders + similarDemands.reduce((acc, s) => acc + s.inOrders, 0);
                      const totalSim = (currentDemand.simProducao ?? 0) + similarDemands.reduce((acc, s) => acc + (s.simProducao ?? 0), 0);
                      const totalFuturo = currentDemand.futureStockForecast + similarDemands.reduce((acc, s) => acc + s.futureStockForecast, 0);
                      const totalReservado = (currentDemand.reservedQty || 0) + similarDemands.reduce((acc, s) => acc + (s.reservedQty || 0), 0);
                      
                      const mediaDiariaCombinada = totalMedia / 30.0;
                      const duracaoCombinada = mediaDiariaCombinada <= 0 ? 9999 : Math.round(totalFuturo / mediaDiariaCombinada);

                      return (
                        <div className="space-y-4">
                          <div className="bg-white border border-zinc-200 rounded-xl shadow-sm overflow-hidden">
                            <table className="w-full text-left text-xs whitespace-nowrap">
                              <thead className="bg-zinc-50 border-b border-zinc-200 font-semibold text-zinc-600">
                                <tr>
                                  <th className="px-4 py-3">Código / Descrição</th>
                                  <th className="px-4 py-3 text-right">Estoque</th>
                                  <th className="px-4 py-3 text-right">Média Mês</th>
                                  <th className="px-4 py-3 text-right">Pedidos</th>
                                  <th className="px-4 py-3 text-right">Sim. Prod.</th>
                                  <th className="px-4 py-3 text-right">Prev. Futura</th>
                                  <th className="px-4 py-3 text-center">Duração</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-150">
                                {/* Item Principal */}
                                <tr className="bg-zinc-50/50">
                                  <td className="px-4 py-3">
                                    <div className="font-mono text-zinc-500">{currentDemand.itemCode}</div>
                                    <div className="font-bold text-zinc-800 truncate max-w-[220px]" title={currentDemand.description}>{currentDemand.description}</div>
                                    <span className="px-1.5 py-0.2 bg-zinc-900 text-white rounded text-[8px] font-bold uppercase mt-1 inline-block">Principal</span>
                                  </td>
                                  <td className="px-4 py-3 text-right font-medium">{currentDemand.currentStock.toLocaleString('pt-BR')} {currentDemand.unit}</td>
                                  <td className="px-4 py-3 text-right font-medium">{currentDemand.overallAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {currentDemand.unit}</td>
                                  <td className="px-4 py-3 text-right text-zinc-500">+{currentDemand.inOrders.toLocaleString('pt-BR')}</td>
                                  <td className="px-4 py-3 text-right text-violet-700">{(currentDemand.simProducao ?? 0) > 0 ? `−${(currentDemand.simProducao ?? 0).toLocaleString('pt-BR')}` : '-'}</td>
                                  <td className="px-4 py-3 text-right font-bold text-zinc-900">{currentDemand.futureStockForecast.toLocaleString('pt-BR')}</td>
                                  <td className="px-4 py-3 text-center">
                                    <span className={cn(
                                      "px-2 py-0.5 rounded text-[10px] font-bold",
                                      currentDemand.urgency === 'critical' ? "bg-red-100 text-red-800" :
                                      currentDemand.urgency === 'warning' ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
                                    )}>
                                      {currentDemand.estimatedDurationDays === 9999 ? '∞' : `${currentDemand.estimatedDurationDays}d`}
                                    </span>
                                  </td>
                                </tr>

                                {/* Semelhantes */}
                                {similarDemands.map(sim => (
                                  <tr key={sim.itemCode} className="hover:bg-zinc-50/30">
                                    <td className="px-4 py-3">
                                      <div className="font-mono text-zinc-400">{sim.itemCode}</div>
                                      <div className="font-semibold text-zinc-700 truncate max-w-[220px]" title={sim.description}>{sim.description}</div>
                                    </td>
                                    <td className="px-4 py-3 text-right text-zinc-650">{sim.currentStock.toLocaleString('pt-BR')} {sim.unit}</td>
                                    <td className="px-4 py-3 text-right text-zinc-650">{sim.overallAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {sim.unit}</td>
                                    <td className="px-4 py-3 text-right text-zinc-500">+{sim.inOrders.toLocaleString('pt-BR')}</td>
                                    <td className="px-4 py-3 text-right text-violet-700">{(sim.simProducao ?? 0) > 0 ? `−${(sim.simProducao ?? 0).toLocaleString('pt-BR')}` : '-'}</td>
                                    <td className="px-4 py-3 text-right font-semibold text-zinc-800">{sim.futureStockForecast.toLocaleString('pt-BR')}</td>
                                    <td className="px-4 py-3 text-center">
                                      <span className={cn(
                                        "px-2 py-0.5 rounded text-[10px] font-bold",
                                        sim.urgency === 'critical' ? "bg-red-100/60 text-red-800/80" :
                                        sim.urgency === 'warning' ? "bg-amber-100/60 text-amber-800/80" : "bg-emerald-100/60 text-emerald-800/80"
                                      )}>
                                        {sim.estimatedDurationDays === 9999 ? '∞' : `${sim.estimatedDurationDays}d`}
                                      </span>
                                    </td>
                                  </tr>
                                ))}

                                {/* Total Combinado */}
                                <tr className="bg-zinc-900 text-white font-bold border-t border-zinc-800 text-sm">
                                  <td className="px-4 py-4 uppercase tracking-wider text-[10px]">Total Combinado</td>
                                  <td className="px-4 py-4 text-right">{totalEstoque.toLocaleString('pt-BR')} {currentDemand.unit}</td>
                                  <td className="px-4 py-4 text-right">{totalMedia.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {currentDemand.unit}</td>
                                  <td className="px-4 py-4 text-right text-zinc-400">+{totalPedidos.toLocaleString('pt-BR')}</td>
                                  <td className="px-4 py-4 text-right text-violet-300">{totalSim > 0 ? `−${totalSim.toLocaleString('pt-BR')}` : '-'}</td>
                                  <td className="px-4 py-4 text-right text-emerald-400">{totalFuturo.toLocaleString('pt-BR')}</td>
                                  <td className="px-4 py-4 text-center">
                                    <span className={cn(
                                      "px-2 py-1 rounded text-xs font-bold text-white shadow-sm",
                                      duracaoCombinada < 45 ? "bg-red-600" : duracaoCombinada < 75 ? "bg-amber-600" : "bg-emerald-600"
                                    )}>
                                      {duracaoCombinada === 9999 ? '∞' : `${duracaoCombinada} dias`}
                                    </span>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>

                          {/* Info Card de Resumo Combinado */}
                          <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-5 space-y-4 shadow-sm text-xs">
                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-1">
                                <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider block">Estoque Físico Conjunto</span>
                                <p className="text-base font-extrabold text-zinc-900">{totalEstoque.toLocaleString('pt-BR')} {currentDemand.unit}</p>
                                <p className="text-[10px] text-zinc-450">({totalReservado} reservado para ordens de produção)</p>
                              </div>
                              <div className="space-y-1">
                                <span className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider block">Média de Consumo Conjunta</span>
                                <p className="text-base font-extrabold text-zinc-900">{(mediaDiariaCombinada * 30.0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} {currentDemand.unit} / mês</p>
                                <p className="text-[10px] text-zinc-450">({mediaDiariaCombinada.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} diários)</p>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}



                {/* ===== TAB: Configurações ===== */}
                {drawerTab === 'configuracoes' && (
                  <div className="space-y-6 text-left">
                    <div className="flex items-center gap-2 border-b border-zinc-200 pb-2">
                      <Settings className="h-4 w-4 text-zinc-650" />
                      <h4 className="font-extrabold text-sm text-zinc-900">Configurações Específicas do Item</h4>
                    </div>

                    {/* Suspensão Rápida */}
                    <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-zinc-700 block">Suspensão de Compra</span>
                        <span className="text-[10px] text-zinc-500 block">Suspende sugestões de compra automáticas para este item</span>
                      </div>
                      <button
                        onClick={async () => {
                          try {
                            await api.updateItemDetails(details.code, details.notes, !details.isIgnored);
                            await loadDetails(details.code);
                            loadDemands();
                          } catch (e) {
                            console.error(e);
                          }
                        }}
                        className={cn(
                          "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border",
                          details.isIgnored 
                            ? "bg-red-50 text-red-705 border-red-200 hover:bg-red-100" 
                            : "bg-zinc-100 text-zinc-700 border-zinc-200 hover:bg-zinc-150"
                        )}
                      >
                        {details.isIgnored ? "Item Suspenso (Reativar)" : "Item Ativo (Suspender)"}
                      </button>
                    </div>

                    {/* Subcategoria */}
                    <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-2">
                      <div>
                        <span className="text-xs font-bold text-zinc-700 block">Subcategoria / Grupo</span>
                        <span className="text-[10px] text-zinc-500 block">Altere a subcategoria associada a este insumo</span>
                      </div>
                      <select
                        value={details.categoryId || ''}
                        disabled={!canConfig}
                        title={canConfig ? undefined : 'Apenas supervisor pode alterar categoria'}
                        onChange={async (e) => {
                          if (!canConfig) return;
                          try {
                            await api.updateItemsCategory([details.code], e.target.value || null);
                            await loadDetails(details.code);
                            loadDemands();
                          } catch (ex) {
                            console.error(ex);
                          }
                        }}
                        className="text-xs border border-zinc-300 rounded-md px-2 py-1.5 bg-white w-full focus:ring-1 focus:ring-zinc-900 focus:outline-none disabled:bg-zinc-100 disabled:text-zinc-500 disabled:cursor-not-allowed"
                      >
                        <option value="">Sem Categoria</option>
                        {categories
                          .filter(c => c.id === 'cat_mp' || c.id === 'cat_emb' || c.parentId === 'cat_mp' || c.parentId === 'cat_emb')
                          .map(cat => (
                            <option key={cat.id} value={cat.id}>
                              {cat.parentId ? `${cat.parentId === 'cat_mp' ? 'MP' : 'Emb'} > ${cat.name}` : cat.name}
                            </option>
                          ))
                        }
                      </select>
                    </div>

                    {/* Reordenação Customizada */}
                    {itemConfig && (
                      <div className={cn("bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-4", !canConfig && "opacity-70 pointer-events-none")}>
                        <h5 className="text-xs font-bold text-zinc-800">Regras de Reposição Personalizadas</h5>
                        {!canConfig && (
                          <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-2 py-1">
                            Apenas supervisor pode alterar Disp./Obj. e regras do item.
                          </p>
                        )}
                        {/* Ponto de Disparo (Start Compra) */}
                        <div className="space-y-2">
                          <span className="text-xs font-semibold text-zinc-700 block">Gatilho / Ponto de Disparo:</span>
                          <div className="grid grid-cols-3 gap-2">
                            {[
                              { value: 'default', label: 'Padrão (Geral)' },
                              { value: 'manual', label: 'Manual (Dias)' },
                              { value: 'lead_time', label: 'Lead Time Forn.' }
                            ].map(opt => {
                              const isSelected = opt.value === 'default' 
                                ? (itemConfig.diasStart === null && itemConfig.useLeadTime === 0)
                                : opt.value === 'lead_time'
                                  ? itemConfig.useLeadTime === 1
                                  : (itemConfig.diasStart !== null && itemConfig.useLeadTime === 0);
                              return (
                                <button
                                  key={opt.value}
                                  onClick={() => {
                                    const next = { ...itemConfig };
                                    if (opt.value === 'default') {
                                      next.diasStart = null;
                                      next.useLeadTime = 0;
                                    } else if (opt.value === 'lead_time') {
                                      next.useLeadTime = 1;
                                      next.diasStart = null;
                                    } else {
                                      next.diasStart = 30;
                                      next.useLeadTime = 0;
                                    }
                                    handleSaveItemConfig(next);
                                  }}
                                  className={cn(
                                    "py-1.5 px-2 rounded text-[10px] font-bold border transition-all cursor-pointer text-center",
                                    isSelected 
                                      ? "bg-zinc-900 border-zinc-900 text-white"
                                      : "bg-white border-zinc-200 text-zinc-650 hover:bg-zinc-50"
                                  )}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          {/* Conditional inputs */}
                          {itemConfig.diasStart !== null && itemConfig.useLeadTime === 0 && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[10px] text-zinc-500">Dias de Cobertura:</span>
                              <input
                                type="number"
                                value={itemConfig.diasStart}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, diasStart: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-900"
                              />
                            </div>
                          )}

                          {itemConfig.useLeadTime === 1 && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[10px] text-zinc-500">Segurança (dias):</span>
                              <input
                                type="number"
                                value={itemConfig.safetyDays}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, safetyDays: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-900"
                              />
                            </div>
                          )}
                        </div>

                        <hr className="border-zinc-200" />

                        {/* Objetivo Final (Meta) */}
                        <div className="space-y-2">
                          <span className="text-xs font-semibold text-zinc-700 block">Objetivo de Estoque (Meta Alvo):</span>
                          <div className="grid grid-cols-2 gap-2">
                            {[
                              { value: 'padrao', label: 'Padrão (Geral)' },
                              { value: 'manual', label: 'Manual (Dias)' },
                              { value: 'porcentagem', label: 'Porcentagem (+%)' },
                              { value: 'multiplicador', label: 'Fator Sigma (+Z*StdDev)' }
                            ].map(opt => {
                              const isSelected = itemConfig.objetivoTipo === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  onClick={() => {
                                    const next = { ...itemConfig, objetivoTipo: opt.value };
                                    if (opt.value === 'padrao') {
                                      next.diasTarget = null;
                                      next.objetivoValor = 0;
                                    } else if (opt.value === 'manual') {
                                      next.diasTarget = 90;
                                    } else if (opt.value === 'porcentagem') {
                                      next.diasTarget = null;
                                      next.objetivoValor = 20; // +20% default
                                    } else if (opt.value === 'multiplicador') {
                                      next.diasTarget = null;
                                      next.objetivoValor = 1.65; // 1.65 sigma default
                                    }
                                    handleSaveItemConfig(next);
                                  }}
                                  className={cn(
                                    "py-1.5 px-2 rounded text-[10px] font-bold border transition-all cursor-pointer text-center",
                                    isSelected 
                                      ? "bg-zinc-900 border-zinc-900 text-white"
                                      : "bg-white border-zinc-200 text-zinc-650 hover:bg-zinc-50"
                                  )}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          {/* Conditional inputs */}
                          {itemConfig.objetivoTipo === 'manual' && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[10px] text-zinc-500">Dias Alvo (Meta):</span>
                              <input
                                type="number"
                                value={itemConfig.diasTarget || 90}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, diasTarget: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-900"
                              />
                            </div>
                          )}

                          {itemConfig.objetivoTipo === 'porcentagem' && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[10px] text-zinc-500">Fator de Aumento (%):</span>
                              <input
                                type="number"
                                value={itemConfig.objetivoValor}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, objetivoValor: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-900"
                              />
                            </div>
                          )}

                          {itemConfig.objetivoTipo === 'multiplicador' && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[10px] text-zinc-500">Z * Desvio Padrão:</span>
                              <input
                                type="number"
                                step="0.05"
                                value={itemConfig.objetivoValor}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, objetivoValor: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-900"
                              />
                            </div>
                          )}
                        </div>

                        <hr className="border-zinc-200" />

                        {/* Tempo de Cálculo da Média */}
                        <div className="space-y-2">
                          <span className="text-xs font-semibold text-zinc-700 block">Tempo de Cálculo da Média:</span>
                          <select
                            value={itemConfig.periodoMedia !== undefined && itemConfig.periodoMedia !== null ? itemConfig.periodoMedia : ''}
                            onChange={(e) => {
                              const val = e.target.value === '' ? null : Number(e.target.value);
                              handleSaveItemConfig({ ...itemConfig, periodoMedia: val });
                            }}
                            className="text-xs border border-zinc-300 rounded-md px-2 py-1.5 bg-white w-full focus:ring-1 focus:ring-zinc-900 focus:outline-none"
                          >
                            <option value="">Padrão Geral ({globalAvgPeriod} meses)</option>
                            <option value={3}>3 meses</option>
                            <option value={6}>6 meses</option>
                            <option value={12}>12 meses</option>
                            <option value={24}>24 meses</option>
                          </select>
                          <span className="text-[9px] text-zinc-400 block mt-0.5">
                            Substitui o período de cálculo de média geral para este item individual.
                          </span>
                        </div>
                      </div>
                    )}

                    <hr className="border-zinc-200 my-4" />

                    {/* Insumos Semelhantes / Contratipos */}
                    <div className="space-y-4">
                      <div className="flex items-center gap-2 border-b border-zinc-200 pb-2">
                        <Database className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-xs text-zinc-850 uppercase tracking-wider">Insumos Semelhantes / Contratipos</h4>
                      </div>

                      {/* Add Similar Item Section */}
                      <div className="bg-zinc-100/50 border border-zinc-200 rounded-xl p-3.5 space-y-3">
                        <h5 className="text-[11px] font-bold text-zinc-700">Associar Novo Insumo Semelhante</h5>
                        <div className="flex gap-2">
                          <div className="relative flex-1">
                            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-400" />
                            <input
                              type="text"
                              placeholder="Buscar insumo por código ou descrição..."
                              value={similarSearch}
                              onChange={(e) => setSimilarSearch(e.target.value)}
                              className="w-full text-xs border border-zinc-300 rounded-md pl-8 pr-3 py-2 focus:ring-1 focus:ring-zinc-900 focus:outline-none bg-white"
                            />
                          </div>
                        </div>
                        
                        {/* Search Results */}
                        {similarSearch.trim().length >= 2 && (
                          <div className="bg-white border border-zinc-200 rounded-lg max-h-40 overflow-y-auto divide-y divide-zinc-100 shadow-sm">
                            {allItems
                              .filter(i => 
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
                                        await api.addSimilarItem(details.code, item.code);
                                        setSimilarSearch('');
                                        loadSimilarItems();
                                      } catch (e) {
                                        console.error(e);
                                        alert("Erro ao associar insumo");
                                      }
                                    }}
                                    className="text-[10px] font-bold bg-zinc-900 text-white px-2 py-1 rounded hover:bg-zinc-800 transition-colors cursor-pointer"
                                  >
                                    Adicionar
                                  </button>
                                </div>
                              ))}
                            {allItems.filter(i => 
                              (i.code.toLowerCase().includes(similarSearch.toLowerCase()) || 
                               i.description.toLowerCase().includes(similarSearch.toLowerCase())) &&
                              !similarItems.some(s => s.code === i.code)
                            ).length === 0 && (
                              <p className="text-xs text-zinc-450 p-3 text-center">Nenhum insumo disponível encontrado.</p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Associated Items List */}
                      {similarLoading ? (
                        <div className="flex items-center justify-center py-6 text-zinc-400 text-xs gap-1.5">
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Carregando semelhantes...
                        </div>
                      ) : similarItems.length === 0 ? (
                        <div className="text-center py-8 border border-dashed border-zinc-200 rounded-xl text-zinc-400">
                          <Database className="h-6 w-6 text-zinc-300 mx-auto mb-1" />
                          <p className="text-xs font-semibold text-zinc-500">Nenhum insumo contratipo/semelhante associado.</p>
                        </div>
                      ) : (
                        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm">
                          <div className="divide-y divide-zinc-150">
                            {similarItems.map(item => (
                              <div key={item.code} className="p-2.5 flex items-center justify-between hover:bg-zinc-50/50 transition-colors">
                                <div className="flex-1 min-w-0 pr-4">
                                  <div className="flex items-center gap-2">
                                    <span className="text-[9px] font-bold font-mono text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded">
                                      {item.code}
                                    </span>
                                    <span className="text-xs font-semibold text-zinc-800 truncate" title={item.description}>
                                      {item.description}
                                    </span>
                                  </div>
                                </div>
                                <button
                                  onClick={() => {
                                    pedirMotivoExclusao({
                                      titulo: 'Remover item semelhante',
                                      alvo: `Semelhança com "${item.description}"`,
                                      confirmarRotulo: 'OK, remover',
                                      executar: async (motivo) => {
                                        await api.removeSimilarItem(details.code, item.code, motivo);
                                        loadSimilarItems();
                                      },
                                    });
                                  }}
                                  className="text-zinc-400 hover:text-red-650 p-1 rounded hover:bg-red-50 transition-colors cursor-pointer"
                                  title="Remover associação"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

            </>
          ) : null}
        </Drawer>
      {showPrintModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl border border-zinc-200 w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-6 py-4 border-b border-zinc-100 flex justify-between items-center bg-zinc-50">
              <h3 className="font-bold text-zinc-900 text-sm flex items-center gap-2">
                <FileText className="h-4 w-4 text-zinc-700" />
                Imprimir Relatório de Necessidade de Compras
              </h3>
              <button onClick={() => setShowPrintModal(false)} className="text-zinc-400 hover:text-zinc-650 rounded-lg p-1 hover:bg-zinc-100 transition-colors cursor-pointer">
                <X className="h-4.5 w-4.5" />
              </button>
            </div>
            <div className="p-6 flex flex-col gap-4">
              <p className="text-xs text-zinc-500 leading-relaxed">
                Selecione quais itens deseja incluir no relatório. Ele será gerado em um layout limpo e otimizado para impressão (A4) ou salvamento em PDF.
              </p>
              
              <div className="flex flex-col gap-2">
                <label className="flex items-center gap-3 p-3 rounded-lg border border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50/50 transition-colors cursor-pointer">
                  <input 
                    type="radio" 
                    name="printFilter" 
                    checked={printFilterType === 'needed'} 
                    onChange={() => setPrintFilterType('needed')}
                    className="h-4 w-4 text-zinc-900 focus:ring-zinc-900" 
                  />
                  <div>
                    <span className="text-xs font-bold text-zinc-800 block">Itens com recomendação de compra</span>
                    <span className="text-[10px] text-zinc-500">Insumos com quantidade recomendada &gt; 0 ({filteredDemands.filter(d => d.recommendedQty > 0).length} itens)</span>
                  </div>
                </label>
                <label className="flex items-center gap-3 p-3 rounded-lg border border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50/50 transition-colors cursor-pointer">
                  <input 
                    type="radio" 
                    name="printFilter" 
                    checked={printFilterType === 'all'} 
                    onChange={() => setPrintFilterType('all')}
                    className="h-4 w-4 text-zinc-900 focus:ring-zinc-900" 
                  />
                  <div>
                    <span className="text-xs font-bold text-zinc-800 block">Todos os itens filtrados</span>
                    <span className="text-[10px] text-zinc-500">Exibe todos os itens da tabela atual ({filteredDemands.length} itens)</span>
                  </div>
                </label>
              </div>

              <div className="bg-zinc-50 border border-zinc-150 rounded-lg p-3 flex flex-col gap-1 text-[11px] text-zinc-600">
                <div className="flex justify-between">
                  <span>Meta de Estoque:</span>
                  <span className="font-bold text-zinc-850">{targetDaysInput} dias</span>
                </div>
                {activeMainTab !== 'ALL' && (
                  <div className="flex justify-between">
                    <span>Módulo/Tipo:</span>
                    <span className="font-bold text-zinc-850">{activeMainTab === 'cat_mp' ? 'Matéria-prima' : 'Embalagens'}</span>
                  </div>
                )}
                {selectedCategory && (
                  <div className="flex justify-between">
                    <span>Subcategoria:</span>
                    <span className="font-bold text-zinc-850">
                      {categories.find(c => c.id === selectedCategory)?.name || 'Selecionada'}
                    </span>
                  </div>
                )}
              </div>
            </div>
            
            <div className="px-6 py-3.5 border-t border-zinc-100 bg-zinc-50 flex justify-end gap-2 shrink-0">
              <button 
                onClick={() => setShowPrintModal(false)}
                className="px-3.5 py-1.5 border border-zinc-200 bg-white rounded-lg text-xs text-zinc-650 hover:bg-zinc-100 font-bold transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button 
                onClick={handlePrint}
                className="px-3.5 py-1.5 bg-zinc-900 text-white rounded-lg text-xs hover:bg-zinc-800 font-bold transition-colors cursor-pointer flex items-center gap-1.5 shadow-sm"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimir / PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {semelhantesAberto && (
        <Drawer
          onClose={() => setSemelhantesAberto(false)}
          title="Itens semelhantes"
          subtitle="Grupos de insumos que se substituem"
          size="xl"
        >
          <div className="p-4">
            <ItensSemelhantesTab active />
          </div>
        </Drawer>
      )}
      {listaPrevia && (
        <Drawer
          onClose={() => setListaPrevia(null)}
          title="Recomendados para a Lista"
          subtitle="Prévia: nada entra na Lista até você confirmar"
          size="xl"
          footer={
            <div className="flex items-center justify-end gap-2 p-3">
              <button onClick={() => setListaPrevia(null)} className="px-3 py-1.5 border border-zinc-200 bg-white rounded-lg text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer">
                Cancelar
              </button>
              <button
                onClick={confirmarPreviaLista}
                disabled={listaSel.size === 0}
                className="px-3 py-1.5 bg-zinc-900 text-white rounded-lg text-xs font-bold hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
              >
                OK, adicionar {listaSel.size} à Lista
              </button>
            </div>
          }
        >
          <div className="p-4 space-y-2">
            <p className="text-[11px] text-zinc-500">
              Só itens com quantidade recomendada. Insumos "sem controle" ficam de fora. A Lista é a aba que você já usa para pedir.
            </p>
            <div className="border border-zinc-200 rounded-xl overflow-hidden bg-white">
              <table className="w-full text-xs">
                <thead className="bg-zinc-50 text-zinc-500">
                  <tr>
                    <th className="px-3 py-2 w-8"></th>
                    <th className="px-3 py-2 text-left">Insumo</th>
                    <th className="px-3 py-2 text-right">Recomendado</th>
                    <th className="px-3 py-2 text-left">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {listaPrevia.length === 0 && (
                    <tr><td colSpan={4} className="px-3 py-6 text-center text-zinc-400">Nenhum item com quantidade recomendada neste filtro.</td></tr>
                  )}
                  {listaPrevia.map((d) => {
                    const clean = (d.itemCode || '').replace(/\./g, '');
                    const ativo = activeRequests[clean] || activeRequests[d.itemCode];
                    const jaNaLista = isInPrintList(d.itemCode);
                    return (
                      <tr key={d.itemCode}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            disabled={jaNaLista}
                            checked={listaSel.has(d.itemCode)}
                            onChange={() => {
                              const n = new Set(listaSel);
                              if (n.has(d.itemCode)) n.delete(d.itemCode); else n.add(d.itemCode);
                              setListaSel(n);
                            }}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-zinc-900">{d.description}</div>
                          <div className="font-mono text-[10px] text-zinc-500">{d.itemCode}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-bold">{d.recommendedQty.toLocaleString('pt-BR')} {d.unit}</td>
                        <td className="px-3 py-2">
                          {jaNaLista && <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Já na Lista</span>}
                          {!jaNaLista && ativo && ativo.status !== 'entregue' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200" title={`Solicitado no ${ativo.loteNumero}`}>Já solicitado</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </Drawer>
      )}

      <LoteDetailsDrawer
        open={!!loteDetailsNumber}
        loteNumber={loteDetailsNumber}
        onClose={() => setLoteDetailsNumber(null)}
        readOnly
        highlightInsumoCode={selectedItemCode}
      />
      </div>
    </div>
  );
}
