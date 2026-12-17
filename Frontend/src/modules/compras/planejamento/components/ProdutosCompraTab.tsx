import { apiFetch } from '../../../geral/lib/http';
import React, { useState, useEffect, useMemo } from 'react';
import { 
  Search, Calendar, TrendingUp, Info, 
  FileText, Clock, RefreshCw, BarChart3, ChevronRight, X, ShoppingCart, Tag,
  ArrowUpDown, ArrowUp, ArrowDown, PlusCircle, CheckCircle2, AlertCircle, Package, Settings
} from 'lucide-react';
import { cn } from '../../../geral/lib/utils';
import { api } from '../../../geral/lib/api';
import type { DemandResult, ActiveRequestedItemSummary } from '../../../geral/lib/types';
import { getAuthUser, isSupervisor } from '../../../geral/lib/auth';
import Drawer from '../../../geral/components/ui/Drawer';
import { useAviso, ConfirmDialog } from '../../../geral/components/ui';
import { useListaCompra } from '../useListaCompra';
import { HistoricoPedidosTable, type PedidoCompraHistorico } from './HistoricoPedidosTable';
import { ultimoRecebimento } from '../ultimoRecebimento';
import { useLinhas, opcoesComSublinhas, prefixosDoFiltro, rotuloSeSublinha } from '../useLinhas';
import { MarcaCalibrado } from './EstoqueCalibrado';
import { FiltroFornecedor, LinhaGrupoFornecedor, compararFornecedor, nomeFornecedor, opcoesFornecedor, passaFornecedor } from './FornecedorGrupo';
import { GraficoMensalBarras, anosDoHistorico } from './GraficoMensalBarras';

interface ProductRow {
  codigo: string;
  descricao: string;
  linha_prefix: string;
  nome_linha: string;
  estoque: number;
  media_vendas: number;
  status: string;
  status_label: string;
  estoque_ideal_qtd?: number;
  faltas_ativas?: number;
  pedidos_compra_aberto?: number;
  sugestao_compra?: number;
  estoque_ideal_manual?: number;
  pedidos_manual?: number;
  media_manual?: number;
  is_lancamento_manual?: number;
  visivel?: number;
  observacao?: string;
  linha_prefix_manual?: string;
  status_produto?: string;
  categoria_produto?: string;
  produzir_apenas_kit?: number;
}

interface ProductDetalhes {
  code: string;
  description: string;
  unit: string;
  currentStock: number;
  formulation: {
    productCode: string;
    ingredientCode: string;
    description: string;
    quantity: number;
    currentStock: number;
  }[];
  salesYoy: {
    year: number;
    totalQty: number;
    monthlyAvg: number;
  }[];
  monthlySales: {
    month: string; // YYYY-MM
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
}

interface PendingOrdersData {
  pending_sales_orders: {
    n_pedido: number;
    d_pedido: string;
    c_nome: string;
    c_status: string;
    n_qtde: number;
    n_qtde_fat: number;
    falta: number;
    d_previsao: string | null;
  }[];
  in_transit_purchase_orders: {
    n_pedido: number;
    c_nome_f: string | null;
    d_previsao: string | null;
    n_qtde: number;
    n_chegou: number;
    n_pendente: number;
  }[];
}

interface ProdutosCompraTabProps {
  statusFilter: 'coloracao' | 'apoio';
  title: string;
  active?: boolean;
  initialCategoryFilter?: string | null;
  /** Lista de Compra a que os botões de adicionar/remover falam; sem ela, a do próprio `statusFilter`. */
  moduloLista?: string;
}

export function ProdutosCompraTab({ statusFilter, title, active = false, initialCategoryFilter = null, moduloLista }: ProdutosCompraTabProps) {
  const canConfig = isSupervisor(getAuthUser());
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [triggerDaysInput, setTriggerDaysInput] = useState<number>(30);
  const [targetDaysInput, setTargetDaysInput] = useState<number>(90);
  const [tempTriggerDays, setTempTriggerDays] = useState<string>('30');
  const [tempTargetDays, setTempTargetDays] = useState<string>('90');
  const [customConfigs, setCustomConfigs] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [itemConfig, setItemConfig] = useState<any | null>(null);
  const [globalAvgPeriod, setGlobalAvgPeriod] = useState<number>(12);
  const [demandsByCode, setDemandsByCode] = useState<Record<string, DemandResult>>({});

  const activeCategoryId = initialCategoryFilter || 
    (statusFilter === 'coloracao' ? 'cat_coloracao' : 'cat_apoio');

  const [selectedLine, setSelectedLine] = useState<string>('ALL');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('');
  const [fornecedorFiltro, setFornecedorFiltro] = useState('');
  const [agruparFornecedor, setAgruparFornecedor] = useState(false);
  const [criterioDemanda, setCriterioDemanda] = useState<'sazonal' | 'venda_base' | 'venda_12m' | 'ultimos_3m' | 'media_consumo'>('sazonal');

  // Selected product details & pending orders
  const [selectedProductCode, setSelectedProductCode] = useState<string | null>(null);
  const [details, setDetails] = useState<ProductDetalhes | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  
  const [pendingOrders, setPendingOrders] = useState<PendingOrdersData | null>(null);
  const [pendingOrdersLoading, setPendingOrdersLoading] = useState(false);
  const [historicoPedidos, setHistoricoPedidos] = useState<PedidoCompraHistorico[] | null>(null);
  const [historicoLoading, setHistoricoLoading] = useState(false);
  const [historicoErro, setHistoricoErro] = useState<string | null>(null);

  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [drawerTab, setDrawerTab] = useState<'visao_geral' | 'vendas_mensais' | 'pedidos_venda' | 'pedidos_compra' | 'historico_pedidos' | 'configuracoes'>('visao_geral');
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [tempNotes, setTempNotes] = useState('');

  // Local pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 30;

  // Sorting state
  const [sortKey, setSortKey] = useState<string>('sugestao_compra');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedForQuote, setSelectedForQuote] = useState<Set<string>>(new Set());

  // Print list & report options
  const lista = useListaCompra(moduloLista ?? statusFilter);
  const [activeRequests, setActiveRequests] = useState<Record<string, ActiveRequestedItemSummary>>({});
  const [confirmDuplicateCode, setConfirmDuplicateCode] = useState<{ code: string; msg: string } | null>(null);
  const [confirmSuspenderProd, setConfirmSuspenderProd] = useState<{ newVisivel: number; descricao: string } | null>(null);
  const { avisar, aviso } = useAviso();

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
    const cleanCode = code.replace(/\./g, '');
    if (lista.temItem(code)) {
      lista.remover([code]);
    } else {
      const activeReq = activeRequests[cleanCode] || activeRequests[code];
      if (activeReq && activeReq.status !== 'entregue') {
        const dateStr = activeReq.createdAt ? new Date(activeReq.createdAt).toLocaleDateString('pt-BR') : '';
        const msg = `O item "${code}" já foi solicitado no ${activeReq.loteNumero} em ${dateStr} (Qtd: ${activeReq.quantityRequested}). Deseja adicionar à nova lista mesmo assim?`;
        setConfirmDuplicateCode({ code, msg });
        return;
      }
      lista.adicionar([code]);
    }
  };

  const handleAddSelectedToPrintList = () => {
    if (selectedForQuote.size === 0) return;
    const newItems = Array.from(selectedForQuote).filter(code => !lista.temItem(code));
    lista.adicionar(newItems);
    setSelectedForQuote(new Set());
  };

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
      await loadDemands();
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
      await loadDemands();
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
      await loadDemands();
    } catch (e) {
      console.error(e);
    }
  };

  const loadDemands = async () => {
    try {
      const results = await api.getDemands(undefined, targetDaysInput, criterioDemanda);
      const map: Record<string, DemandResult> = {};
      for (const d of results) {
        map[d.itemCode] = d;
        map[d.itemCode.replace(/\./g, '')] = d;
      }
      setDemandsByCode(map);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    if (active) {
      loadProducts();
      loadDemands();
      setSelectedItemCodeNull();
      loadCustomConfigs();
      api.getCategories().then(setCategories).catch(console.error);

      // Load global average period config
      const loadGlobalConfig = async () => {
        try {
          const cfgKey = statusFilter === 'coloracao' ? 'compras_coloracao' : statusFilter === 'apoio' ? 'compras_apoio' : 'compras_main';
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
        api.getCategories().then(setCategories).catch(console.error);
        loadDemands();
      };
      window.addEventListener('compras_config_updated', handleConfigUpdate);
      return () => window.removeEventListener('compras_config_updated', handleConfigUpdate);
    }
  }, [statusFilter, active, targetDaysInput, criterioDemanda]);

  useEffect(() => {
    if (active) loadDemands();
  }, [customConfigs, active, targetDaysInput, criterioDemanda]);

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

  const setSelectedItemCodeNull = () => {
    setSelectedProductCode(null);
    setDetails(null);
    setPendingOrders(null);
  };

  const loadProducts = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/products?limit=5000&status=${statusFilter}`);
      if (res.ok) {
        const data = await res.json();
        setProducts(data.items || []);
      }
    } catch (e) {
      console.error(`Erro ao carregar produtos do tipo ${statusFilter}:`, e);
    } finally {
      setLoading(false);
    }
  };

  const loadDetails = async (code: string) => {
    setDetailsLoading(true);
    setDetails(null);
    try {
      const res = await apiFetch(`/produtos/${code}/detalhes`);
      if (res.ok) {
        const data = await res.json();
        setDetails(data);
        const anos = anosDoHistorico(data.salesYoy, data.monthlySales);
        setSelectedYear(anos[0]);
      }
    } catch (e) {
      console.error("Erro ao carregar detalhes do produto:", e);
    } finally {
      setDetailsLoading(false);
    }
  };

  const loadPendingOrders = async (code: string) => {
    setPendingOrdersLoading(true);
    setPendingOrders(null);
    try {
      const res = await apiFetch(`/produtos/${code}/pedidos-pendentes`);
      if (res.ok) {
        setPendingOrders(await res.json());
      }
    } catch (e) {
      console.error("Erro ao carregar pedidos pendentes do produto:", e);
    } finally {
      setPendingOrdersLoading(false);
    }
  };

  const loadHistoricoPedidos = async (code: string) => {
    setHistoricoLoading(true);
    setHistoricoPedidos(null);
    setHistoricoErro(null);
    try {
      const res = await apiFetch(`/compras/produtos/${encodeURIComponent(code)}/historico-pedidos`);
      if (res.ok) {
        const data = await res.json();
        setHistoricoPedidos(data.pedidos ?? []);
      } else {
        setHistoricoErro('Não foi possível carregar o histórico de pedidos.');
      }
    } catch (e) {
      console.error("Erro ao carregar histórico de pedidos do produto:", e);
      setHistoricoErro('Não foi possível carregar o histórico de pedidos.');
    } finally {
      setHistoricoLoading(false);
    }
  };

  useEffect(() => {
    if (selectedProductCode) {
      loadDetails(selectedProductCode);
      loadPendingOrders(selectedProductCode);
      loadHistoricoPedidos(selectedProductCode);
      loadItemConfig(selectedProductCode);
      setDrawerTab('visao_geral');
      setIsEditingNotes(false);
      setTempNotes('');
    } else {
      setDetails(null);
      setPendingOrders(null);
      setHistoricoPedidos(null);
      setHistoricoErro(null);
      setItemConfig(null);
    }
  }, [selectedProductCode]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedLine, urgencyFilter, fornecedorFiltro, agruparFornecedor, criterioDemanda]);

  const linhasCfg = useLinhas();

  // Extract lines dynamically for filters
  const availableLines = useMemo(() => {
    const linesMap = new Map<string, string>();
    products.forEach(p => {
      if (p.linha_prefix && p.nome_linha) {
        linesMap.set(p.linha_prefix, p.nome_linha);
      }
    });
    return Array.from(linesMap.entries()).map(([prefix, name]) => ({ prefix, name }));
  }, [products]);

  // Compute products metrics in real time based on targetDays
  const computedProducts = useMemo(() => {
    return products.map(p => {
      const demandRow = demandsByCode[p.codigo] || demandsByCode[p.codigo.replace(/\./g, '')];
      // Estoque calibrado manualmente (diferença sobre o ERP) vem da demanda; sem calibração vale o do ERP.
      const estoqueEfetivo = demandRow?.calibracao ? demandRow.currentStock : (p.estoque || 0);
      const stock = estoqueEfetivo;
      const mediaVendas = demandRow !== undefined
        ? (demandRow.overallAvg > 0 || criterioDemanda !== 'sazonal' ? demandRow.overallAvg : (p.media_vendas || 0))
        : (p.media_vendas || 0);
      const activeFaltas = p.faltas_ativas || 0;
      const transit = p.pedidos_compra_aberto || 0;

      // Resolve configuration based on precedence
      let activeCfg = null;
      let configLvl = "default";

      if (customConfigs && customConfigs.length > 0) {
        const itemCfg = customConfigs.find(c => c.level === 'item' && c.targetId === p.codigo);
        if (itemCfg) {
          activeCfg = itemCfg;
          configLvl = "item";
        } else if (p.categoria_produto) {
          const subcatCfg = customConfigs.find(c => c.level === 'subcategoria' && c.targetId === p.categoria_produto);
          if (subcatCfg) {
            activeCfg = subcatCfg;
            configLvl = "subcategoria";
          } else {
            const cat = categories.find(c => c.id === p.categoria_produto);
            const parentCfg = cat?.parentId ? customConfigs.find(c => c.level === 'subcategoria' && c.targetId === cat.parentId) : null;
            if (parentCfg) {
              activeCfg = parentCfg;
              configLvl = "subcategoria";
            }
          }
        }
      }

      // Calculate target days
      const targetDaysVal = activeCfg?.diasTarget !== null && activeCfg?.diasTarget !== undefined
        ? activeCfg.diasTarget
        : targetDaysInput;

      // Calculate trigger days
      let triggerDays = targetDaysVal;
      if (activeCfg) {
        if (activeCfg.useLeadTime === 1) {
          triggerDays = 15 + activeCfg.safetyDays; // fallback lead time is 15
        } else if (activeCfg.diasStart !== null && activeCfg.diasStart !== undefined) {
          triggerDays = activeCfg.diasStart;
        }
      } else {
        triggerDays = triggerDaysInput;
      }

      const targetStockBase = (targetDaysVal / 30) * mediaVendas;
      let targetStock = targetStockBase;

      if (activeCfg) {
        if (activeCfg.objetivoTipo === 'porcentagem') {
          targetStock = targetStockBase * (1.0 + activeCfg.objetivoValor / 100.0);
        } else if (activeCfg.objetivoTipo === 'desvio_padrao') {
          const stdDev = 0.3 * mediaVendas; // fallback volatility 30%
          targetStock = targetStockBase + stdDev;
        } else if (activeCfg.objetivoTipo === 'multiplicador') {
          const stdDev = 0.3 * mediaVendas;
          targetStock = targetStockBase + activeCfg.objetivoValor * stdDev;
        }
      }

      const rawIdeal = targetStock;
      const estoqueIdealQtd = p.estoque_ideal_manual !== undefined && p.estoque_ideal_manual !== null
        ? p.estoque_ideal_manual 
        : rawIdeal;

      const futureStock = stock + transit - activeFaltas;

      // Cobertura (Dias)
      const coverageDays = mediaVendas > 0 
        ? Math.max(0, Math.round((futureStock / mediaVendas) * 30))
        : 9999;

      // Sugestão: quantidade para atingir a meta quando cobertura < objetivo (disparo só afeta urgência)
      let suggestion = 0;
      if (mediaVendas > 0 && coverageDays < targetDaysVal) {
        suggestion = Math.max(0, Math.round(estoqueIdealQtd - futureStock));
      }

      const urgency = coverageDays < triggerDays
        ? 'critical'
        : coverageDays < targetDaysVal
          ? 'warning'
          : 'ok';

      return {
        ...p,
        estoque: estoqueEfetivo,
        calibracao: demandRow?.calibracao,
        media_vendas: mediaVendas,
        consumo3m: demandRow?.consumo3m ?? null,
        tendenciaAltaPct: demandRow?.tendenciaAltaPct ?? null,
        sazonalAltaPct: demandRow?.sazonalAltaPct ?? null,
        estoque_ideal_qtd_computed: estoqueIdealQtd,
        sugestao_compra_computed: suggestion,
        cobertura_dias_computed: coverageDays,
        urgency_computed: urgency,
        future_stock_computed: futureStock,
        trigger_days_computed: demandRow?.triggerDays ?? triggerDays,
        target_days_computed: demandRow?.targetDays ?? targetDaysVal,
      };
    });
  }, [products, triggerDaysInput, targetDaysInput, customConfigs, categories, demandsByCode, criterioDemanda]);

  const fornecedorDe = React.useCallback(
    (codigo: string) => (demandsByCode[codigo] || demandsByCode[(codigo || '').replace(/\./g, '')])?.fornecedor,
    [demandsByCode],
  );

  const filteredProducts = useMemo(() => {
    let result = computedProducts;

    if (initialCategoryFilter) {
      result = result.filter(p => p.categoria_produto === initialCategoryFilter);
    } else {
      const parentCatId = statusFilter === 'coloracao' ? 'cat_coloracao' : 'cat_apoio';
      const childCategoryIds = new Set(
        categories
          .filter(c => c.parentId === parentCatId)
          .map(c => c.id)
      );
      if (childCategoryIds.size > 0) {
        result = result.filter(p => !p.categoria_produto || !childCategoryIds.has(p.categoria_produto));
      }
    }

    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      result = result.filter(p => 
        (p.descricao || '').toLowerCase().includes(q) || 
        (p.codigo || '').toLowerCase().includes(q)
      );
    }

    if (selectedLine && selectedLine !== 'ALL') {
      {
      const aceitos = prefixosDoFiltro(linhasCfg, selectedLine);
      result = result.filter(p => aceitos.includes(p.linha_prefix));
    }
    }

    if (urgencyFilter) {
      result = result.filter(p => p.urgency_computed === urgencyFilter);
    }

    if (fornecedorFiltro) {
      result = result.filter(p => passaFornecedor(fornecedorFiltro, fornecedorDe(p.codigo)));
    }

    result = [...result].sort((a, b) => {
      if (agruparFornecedor) {
        const g = compararFornecedor(fornecedorDe(a.codigo), fornecedorDe(b.codigo));
        if (g !== 0) return g;
      }
      let aVal = a[sortKey as keyof typeof a];
      let bVal = b[sortKey as keyof typeof b];

      // Map special keys to computed fields if needed
      if (sortKey === 'sugestao_compra') {
        aVal = a.sugestao_compra_computed;
        bVal = b.sugestao_compra_computed;
      } else if (sortKey === 'cobertura_dias') {
        aVal = a.cobertura_dias_computed;
        bVal = b.cobertura_dias_computed;
      } else if (sortKey === 'media_vendas') {
        aVal = a.media_vendas;
        bVal = b.media_vendas;
      } else if (sortKey === 'future_stock') {
        aVal = a.future_stock_computed;
        bVal = b.future_stock_computed;
      } else if (sortKey === 'estoque') {
        aVal = a.estoque;
        bVal = b.estoque;
      }

      if (aVal === undefined || aVal === null) aVal = typeof bVal === 'number' ? 0 : '';
      if (bVal === undefined || bVal === null) bVal = typeof aVal === 'number' ? 0 : '';

      if (typeof aVal === 'string' && typeof bVal === 'string') {
        const res = aVal.toLowerCase().localeCompare(bVal.toLowerCase());
        return sortDir === 'asc' ? res : -res;
      }

      return sortDir === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });

    return result;
  }, [computedProducts, linhasCfg, searchTerm, selectedLine, urgencyFilter, fornecedorFiltro, agruparFornecedor, fornecedorDe, sortKey, sortDir, initialCategoryFilter, categories, statusFilter]);

  const opcoesForn = useMemo(() => opcoesFornecedor(computedProducts.map(p => fornecedorDe(p.codigo))), [computedProducts, fornecedorDe]);

  const paginatedProducts = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredProducts.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredProducts, currentPage]);

  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage);

  const selectedProduct = useMemo(() => {
    return computedProducts.find(p => p.codigo === selectedProductCode);
  }, [computedProducts, selectedProductCode]);

  // Compute available years dynamically from sales historical data
  const availableYears = useMemo(() => {
    if (!details) return [new Date().getFullYear()];
    return anosDoHistorico(details.salesYoy, details.monthlySales);
  }, [details]);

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

  const ultimaNota = useMemo(() => ultimoRecebimento(details?.recentInvoices), [details]);

  const handleSaveNotes = async (notesText: string) => {
    if (!selectedProduct) return;
    try {
      const res = await apiFetch(`/overrides`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          codigo: selectedProduct.codigo,
          estoque_ideal_manual: selectedProduct.estoque_ideal_manual ?? null,
          pedidos_manual: selectedProduct.pedidos_manual ?? null,
          media_manual: selectedProduct.media_manual ?? null,
          is_lancamento_manual: selectedProduct.is_lancamento_manual ?? null,
          visivel: selectedProduct.visivel ?? null,
          observacao: notesText.trim() || null,
          linha_prefix_manual: selectedProduct.linha_prefix_manual ?? null,
          status_produto: selectedProduct.status_produto ?? null,
          categoria_produto: selectedProduct.categoria_produto ?? null
        })
      });
      if (res.ok) {
        setIsEditingNotes(false);
        await loadProducts();
        await loadDetails(selectedProduct.codigo);
      } else {
        avisar('Erro ao salvar observações.', 'erro');
      }
    } catch (e) {
      console.error("Erro ao salvar observações:", e);
      avisar('Erro ao conectar com o servidor.', 'erro');
    }
  };

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const SortIcon = ({ col }: { col: string }) => {
    if (sortKey !== col) return <ArrowUpDown className="h-3 w-3 text-zinc-300" />;
    return sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-zinc-700" /> : <ArrowDown className="h-3 w-3 text-zinc-700" />;
  };

  return (
    <div className="flex flex-col gap-3 w-full min-h-0 h-[calc(100dvh-9rem)] md:h-[calc(100vh-5.25rem)]">
      {aviso}
      {/* Filters & Actions Bar */}
      <div className="bg-white rounded-xl shadow-sm border border-zinc-200 overflow-hidden flex flex-col w-full flex-1 min-h-0 min-w-0">
        <div className="px-3 py-1.5 2xl:px-4 2xl:py-2.5 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between shrink-0 gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full w-full xl:w-auto">
            {/* Search Input */}
            <div className="flex items-center gap-1.5 bg-white border border-zinc-350 rounded-md px-2.5 py-1 shadow-sm w-full sm:w-auto min-w-0 max-w-full">
              <Search className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              <input 
                type="text" 
                placeholder={`Buscar em ${title.toLowerCase()}...`} 
                value={searchTerm} 
                onChange={e => setSearchTerm(e.target.value)} 
                className="text-xs bg-transparent border-none focus:outline-none min-w-0 w-full sm:w-36 xl:w-44 2xl:w-48" 
              />
            </div>

            {/* Product Line Filter */}
            <div className="flex items-center gap-1.5 min-w-0 max-w-full">
              <Tag className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
              <select 
                value={selectedLine} 
                onChange={e => setSelectedLine(e.target.value)} 
                className="text-xs border border-zinc-300 rounded-md px-2 py-1 bg-white focus:ring-1 focus:ring-zinc-900 focus:outline-none shadow-sm min-w-0 max-w-[155px] 2xl:max-w-none"
              >
                <option value="ALL">Todas as Linhas</option>
                {opcoesComSublinhas(linhasCfg, availableLines, l => l.prefix).map(({ item: line, nivel }) => (
                  <option key={line.prefix} value={line.prefix}>{nivel === 1 ? `\u00A0\u00A0\u21B3 ${line.name}` : line.name}</option>
                ))}
              </select>
            </div>

            <FiltroFornecedor valor={fornecedorFiltro} onValor={setFornecedorFiltro} opcoes={opcoesForn} agrupar={agruparFornecedor} onAgrupar={setAgruparFornecedor} />

            {/* Urgency Filter */}
            <select 
              value={urgencyFilter} 
              onChange={e => setUrgencyFilter(e.target.value)} 
              className="text-xs border border-zinc-300 rounded-md px-2 py-1 bg-white focus:ring-1 focus:ring-zinc-900 focus:outline-none shadow-sm min-w-0 max-w-full"
            >
              <option value="">Todos os Status</option>
              <option value="critical">🔴 Crítico (&lt; disparo)</option>
              <option value="warning">🟡 Atenção (disparo–meta)</option>
              <option value="ok">🟢 OK (≥ meta)</option>
            </select>

            <div className="flex items-center gap-1.5 min-w-0 max-w-full" title="Escolha a base usada para calcular Média Mês, Duração Est. e Qtd Recom.">
              <TrendingUp className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
              <select
                value={criterioDemanda}
                onChange={e => setCriterioDemanda(e.target.value as any)}
                className="text-xs border border-zinc-300 rounded-md px-2 py-1 bg-white focus:ring-1 focus:ring-zinc-900 focus:outline-none shadow-sm min-w-0 max-w-[185px] 2xl:max-w-[230px]"
                aria-label="Critério de cálculo de demanda"
              >
                <option value="sazonal">Média + Sazonalidade</option>
                <option value="venda_base">Média Efetiva (Base)</option>
                <option value="venda_12m">Média 12 Meses</option>
                <option value="ultimos_3m">Últimos 3 Meses</option>
                <option value="media_consumo">Média do Período (Baixa)</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 sm:border-l border-zinc-300 sm:pl-2 2xl:pl-3">
              <span className="text-xs text-zinc-650 font-semibold">Disparo:</span>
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
                title={canConfig ? undefined : 'Apenas supervisor pode alterar Disp./Obj.'}
                className="w-12 text-xs border border-zinc-300 rounded-md px-1 py-1 focus:ring-1 focus:ring-zinc-900 focus:outline-none shadow-sm text-center font-bold tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:bg-zinc-100 disabled:text-zinc-500 disabled:cursor-not-allowed" 
              />
              <span className="text-[11px] text-zinc-400 font-bold uppercase">d</span>
            </div>
            <div className="flex items-center gap-1.5 pl-1">
              <span className="text-xs text-zinc-650 font-semibold">Objetivo:</span>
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
                title={canConfig ? undefined : 'Apenas supervisor pode alterar Disp./Obj.'}
                className="w-12 text-xs border border-zinc-300 rounded-md px-1 py-1 focus:ring-1 focus:ring-zinc-900 focus:outline-none shadow-sm text-center font-bold tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none disabled:bg-zinc-100 disabled:text-zinc-500 disabled:cursor-not-allowed" 
              />
              <span className="text-[11px] text-zinc-400 font-bold uppercase">d</span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-zinc-500 font-semibold">{filteredProducts.length} itens</span>
            {selectedForQuote.size > 0 && (
              <button
                onClick={handleAddSelectedToPrintList}
                className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 2xl:px-3.5 2xl:py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
                title="Adicionar produtos selecionados à aba Lista de Compra"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                Adicionar à Lista ({selectedForQuote.size})
              </button>
            )}
            <button 
              onClick={loadProducts}
              className="p-1.5 bg-white border border-zinc-200 hover:bg-zinc-50 rounded-lg text-zinc-600 hover:text-zinc-900 transition-colors shadow-sm"
              title="Atualizar dados"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Product Table List */}
        <div className="flex-1 overflow-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center h-full text-zinc-400 gap-2">
              <RefreshCw className="h-6 w-6 animate-spin text-zinc-550" />
              <span className="font-semibold text-xs">Carregando lista de produtos...</span>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-zinc-400 gap-2">
              <Package className="h-8 w-8 text-zinc-300" />
              <p className="text-sm">Nenhum produto encontrado nesta categoria.</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-zinc-100 sticky top-0 z-10 shadow-sm border-b border-zinc-250">
                <tr>
                  <th className="px-2 py-2 2xl:py-3 w-9 text-center">
                    <input
                      type="checkbox"
                      className="rounded border-zinc-300"
                      checked={
                        paginatedProducts.length > 0 &&
                        paginatedProducts.every((p) => selectedForQuote.has(p.codigo))
                      }
                      onChange={() => {
                        const next = new Set(selectedForQuote);
                        const allOnPage = paginatedProducts.every((p) => next.has(p.codigo));
                        if (allOnPage) {
                          paginatedProducts.forEach((p) => next.delete(p.codigo));
                        } else {
                          paginatedProducts.forEach((p) => next.add(p.codigo));
                        }
                        setSelectedForQuote(next);
                      }}
                      title="Selecionar página para cotação"
                    />
                  </th>
                  <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('descricao')}>
                    <span className="flex items-center gap-1">Ref / Item <SortIcon col="descricao" /></span>
                  </th>
                  <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('estoque')}>
                    <span className="flex items-center justify-end gap-1">Estoque <SortIcon col="estoque" /></span>
                  </th>
                  <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('media_vendas')}>
                    <span className="flex items-center justify-end gap-1">Média Mês <SortIcon col="media_vendas" /></span>
                  </th>
                  <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('future_stock')}>
                    <span className="flex items-center justify-end gap-1">Prev. Futura <SortIcon col="future_stock" /></span>
                  </th>
                  <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-700 text-center cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('cobertura_dias')}>
                    <span className="flex items-center justify-center gap-1">Cobertura <SortIcon col="cobertura_dias" /></span>
                  </th>
                  <th className="px-2.5 py-2 2xl:px-4 2xl:py-3 font-semibold text-zinc-900 text-right cursor-pointer hover:text-zinc-900" onClick={() => toggleSort('sugestao_compra')}>
                    <span className="flex items-center justify-end gap-1">Sugestão <SortIcon col="sugestao_compra" /></span>
                  </th>
                  <th className="px-2 py-2 2xl:py-3 font-semibold text-zinc-700 text-center w-11">Lista</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {paginatedProducts.map((p, idx) => {
                  const hasSugestao = p.sugestao_compra_computed > 0;
                  const isSelected = selectedProductCode === p.codigo;
                  return (
                    <React.Fragment key={p.codigo}>
                    {agruparFornecedor && (idx === 0 || nomeFornecedor(fornecedorDe(paginatedProducts[idx - 1].codigo)) !== nomeFornecedor(fornecedorDe(p.codigo))) && (
                      <LinhaGrupoFornecedor nome={nomeFornecedor(fornecedorDe(p.codigo))} colSpan={20} />
                    )}
                    <tr 
                      onClick={() => setSelectedProductCode(p.codigo)} 
                      className={cn(
                        "hover:bg-zinc-50/70 transition-colors cursor-pointer text-xs 2xl:text-[13px] font-medium text-zinc-700",
                        isSelected && "bg-zinc-100/90",
                        hasSugestao && "bg-amber-50/40 hover:bg-amber-50/60"
                      )}
                    >
                      <td className="px-2 py-2 2xl:py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="rounded border-zinc-300"
                          checked={selectedForQuote.has(p.codigo)}
                          onChange={() => {
                            const next = new Set(selectedForQuote);
                            if (next.has(p.codigo)) next.delete(p.codigo);
                            else next.add(p.codigo);
                            setSelectedForQuote(next);
                          }}
                        />
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 max-w-[210px] xl:max-w-[260px] 2xl:max-w-sm truncate">
                        <div className="font-mono text-[11px] font-bold text-zinc-400">{p.codigo}</div>
                        <div className="font-bold text-zinc-900 truncate" title={p.descricao}>{p.descricao}</div>
                        {fornecedorDe(p.codigo) && <div className="text-[11px] text-zinc-500 truncate" title="Fornecedor do último pedido">{fornecedorDe(p.codigo)}</div>}
                        {(() => {
                          const cleanCode = (p.codigo || '').replace(/\./g, '');
                          const activeReq = activeRequests[cleanCode] || activeRequests[p.codigo];
                          if (!activeReq) return null;
                          return (
                            <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                              {activeReq.erpPedidoNumero ? (
                                <span 
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200"
                                  title={`Pedido ERP #${activeReq.erpPedidoNumero} em ${activeReq.erpPedidoData || ''} (${activeReq.erpFornecedor || ''}) - Qtd: ${activeReq.erpPedidoQtd || ''}`}
                                >
                                  <Package className="h-3 w-3" /> Pedido ERP #{activeReq.erpPedidoNumero}
                                </span>
                              ) : (
                                <span 
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200"
                                  title={`Solicitado no ${activeReq.loteNumero} há ${activeReq.daysAgo} dias (Qtd: ${activeReq.quantityRequested})`}
                                >
                                  <Clock className="h-3 w-3" /> Solicitado ({activeReq.loteNumero} · {activeReq.daysAgo === 0 ? 'hoje' : `há ${activeReq.daysAgo}d`})
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        {p.nome_linha && (
                          <span className="inline-block px-1.5 py-0.5 bg-zinc-100 text-zinc-600 rounded text-[11px] font-extrabold uppercase mt-0.5">
                            {rotuloSeSublinha(linhasCfg, p.linha_prefix, p.nome_linha)}
                          </span>
                        )}
                        {p.observacao && (
                          <div className="text-[11px] text-zinc-400 italic mt-0.5 truncate max-w-xs">Obs: {p.observacao}</div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right">
                        <div className="font-semibold text-zinc-800"><MarcaCalibrado calibracao={p.calibracao} unit="un" />{p.estoque.toLocaleString('pt-BR')} un</div>
                        <div className="text-[11px] text-zinc-450 font-bold">
                          -{p.faltas_ativas || 0} F / +{p.pedidos_compra_aberto || 0} T
                        </div>
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right text-zinc-650">
                        <div>{p.media_vendas ? Math.round(p.media_vendas).toLocaleString('pt-BR') : '0'} un</div>
                        {(p.tendenciaAltaPct != null || p.sazonalAltaPct != null) && (
                          <div className="mt-0.5 flex flex-wrap justify-end gap-1">
                            {p.tendenciaAltaPct != null && (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
                                title={`Saídas médias nos últimos 3 meses: ${(p.consumo3m ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} un/mês`}
                              >
                                ↑ +{Math.round(p.tendenciaAltaPct)}%
                              </span>
                            )}
                            {p.sazonalAltaPct != null && (
                              <span
                                className={cn(
                                  "inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold border",
                                  criterioDemanda === 'sazonal'
                                    ? "bg-zinc-100 text-zinc-700 border-zinc-200"
                                    : "bg-white text-zinc-400 border-zinc-200"
                                )}
                                title={
                                  criterioDemanda === 'sazonal'
                                    ? `Pico sazonal nos próximos meses eleva a previsão em +${Math.round(p.sazonalAltaPct)}%`
                                    : `No critério "Média + Sazonalidade", o pico eleva em +${Math.round(p.sazonalAltaPct)}%`
                                }
                              >
                                {criterioDemanda === 'sazonal'
                                  ? `Sazonal +${Math.round(p.sazonalAltaPct)}%`
                                  : `Saz. +${Math.round(p.sazonalAltaPct)}%`}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right text-zinc-800 font-semibold">
                        {p.future_stock_computed.toLocaleString('pt-BR')} un
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-center">
                        <span className={cn(
                          "inline-flex items-center px-2 py-0.5 rounded-full text-[11px] 2xl:text-xs font-extrabold",
                          p.urgency_computed === 'critical' && "bg-red-100 text-red-800 border border-red-200",
                          p.urgency_computed === 'warning' && "bg-amber-100 text-amber-800 border border-amber-200",
                          p.urgency_computed === 'ok' && "bg-emerald-100 text-emerald-800 border border-emerald-250"
                        )}>
                          {p.cobertura_dias_computed === 9999 ? '∞' : `${p.cobertura_dias_computed} dias`}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 2xl:px-4 2xl:py-3 text-right font-extrabold">
                        {hasSugestao ? (
                          <span className="text-amber-800 bg-amber-100 border border-amber-250/50 px-1.5 py-0.5 2xl:px-2 2xl:py-1 rounded-lg text-xs 2xl:text-sm shadow-sm animate-pulse">
                            {p.sugestao_compra_computed.toLocaleString('pt-BR')} un
                          </span>
                        ) : (
                          <span className="text-zinc-400 font-medium">-</span>
                        )}
                      </td>
                      <td className="px-2 py-2 2xl:py-3 text-center" onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => handleTogglePrintList(p.codigo)}
                          className={cn(
                            "p-1.5 rounded-lg transition-colors cursor-pointer",
                            isInPrintList(p.codigo) 
                              ? "text-emerald-600 hover:bg-emerald-50" 
                              : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-650"
                          )}
                          title={isInPrintList(p.codigo) ? "Remover da Lista de Compra" : "Adicionar à Lista de Compra"}
                        >
                          {isInPrintList(p.codigo) ? (
                            <CheckCircle2 className="h-4.5 w-4.5" />
                          ) : (
                            <PlusCircle className="h-4.5 w-4.5" />
                          )}
                        </button>
                      </td>
                    </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Local Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-3 sm:px-4 2xl:px-6 py-2 2xl:py-3 border-t border-zinc-200 bg-zinc-50/50 flex items-center justify-between shrink-0 flex-wrap gap-2">
            <span className="text-xs text-zinc-500 font-semibold">
              Mostrando {Math.min(filteredProducts.length, (currentPage - 1) * itemsPerPage + 1)} a {Math.min(filteredProducts.length, currentPage * itemsPerPage)} de {filteredProducts.length} itens
            </span>
            <div className="flex items-center gap-2">
              <button 
                disabled={currentPage === 1} 
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))} 
                className="px-3 py-1.5 rounded-lg border border-zinc-255 text-xs font-bold bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
              >
                Anterior
              </button>
              <span className="text-xs text-zinc-550 font-bold">Pág {currentPage} de {totalPages}</span>
              <button 
                disabled={currentPage === totalPages} 
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} 
                className="px-3 py-1.5 rounded-lg border border-zinc-255 text-xs font-bold bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
              >
                Próximo
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Slide-over Product Details Drawer */}
      <Drawer
        isOpen={Boolean(selectedProductCode)}
        onClose={setSelectedItemCodeNull}
        title={details?.description || 'Carregando...'}
        subtitle={`Código do Produto: ${selectedProductCode}`}
        badge={
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 bg-zinc-900 text-white rounded text-[11px] font-bold uppercase tracking-wider">
              Detalhes do Produto
            </span>
            {selectedProduct?.visivel === 0 && (
              <span className="px-2 py-0.5 bg-red-100 text-red-800 rounded-full text-[11px] font-extrabold uppercase tracking-wider">
                Suspenso
              </span>
            )}
          </div>
        }
        headerActions={
          selectedProduct ? (
            <button
              onClick={() => {
                const newVisivel = selectedProduct.visivel === 0 ? 1 : 0;
                setConfirmSuspenderProd({ newVisivel, descricao: selectedProduct.descricao });
              }}
              className={cn(
                "text-xs px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1.5 cursor-pointer border mr-1",
                selectedProduct.visivel === 0
                  ? "bg-emerald-50 text-emerald-700 border-emerald-250/30 hover:bg-emerald-100/70"
                  : "bg-rose-50 text-rose-700 border-rose-250/30 hover:bg-rose-100/70"
              )}
              title={selectedProduct.visivel === 0 ? "Reativar Produto" : "Suspender Produto das Demandas"}
            >
              {selectedProduct.visivel === 0 ? "Reativar Produto" : "Suspender Produto"}
            </button>
          ) : null
        }
        tabs={[
          { id: 'visao_geral', label: 'Visão Geral', icon: Info },
          { id: 'vendas_mensais', label: 'Consumo/Vendas', icon: BarChart3 },
          { id: 'pedidos_venda', label: 'Pedidos de Venda', icon: Clock },
          { id: 'pedidos_compra', label: 'Pedidos Abertos', icon: ShoppingCart },
          { id: 'historico_pedidos', label: 'Histórico de Pedidos', icon: FileText },
          { id: 'configuracoes', label: 'Configurações', icon: Settings },
        ]}
        activeTab={drawerTab}
        onTabChange={(tabId) => setDrawerTab(tabId as any)}
        loading={detailsLoading}
        loadingText="Carregando dados detalhados..."
        size="xl"
      >
        {details ? (
          <>

                {/* ===== TAB: Visão Geral ===== */}
                {drawerTab === 'visao_geral' && (
                  <div className="space-y-6">
                    {/* Math breakdown for compra suggestion */}
                    {selectedProduct && (
                      <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-5 space-y-4 shadow-sm text-left">
                        <div className="flex items-center gap-2 border-b border-zinc-200 pb-2">
                          <ShoppingCart className="h-4.5 w-4.5 text-amber-600 animate-pulse" />
                          <h4 className="font-extrabold text-sm text-zinc-900">Análise de Recomendação de Compra</h4>
                        </div>
                        
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-left">
                          <div className="bg-white border border-zinc-150 p-3 rounded-lg shadow-sm">
                            <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Estoque Ideal</span>
                            <p className="text-sm font-extrabold text-zinc-850 mt-1">
                              {Math.round(selectedProduct.estoque_ideal_qtd_computed).toLocaleString('pt-BR')} un
                            </p>
                          </div>
                          <div className="bg-white border border-zinc-150 p-3 rounded-lg shadow-sm">
                            <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Faltas Ativas</span>
                            <p className="text-sm font-extrabold text-rose-700 mt-1">
                              +{(selectedProduct.faltas_ativas || 0).toLocaleString('pt-BR')} un
                            </p>
                          </div>
                          <div className="bg-white border border-zinc-155 p-3 rounded-lg shadow-sm">
                            <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Estoque Físico</span>
                            <p className="text-sm font-extrabold text-zinc-850 mt-1">
                              -{(selectedProduct.estoque || 0).toLocaleString('pt-BR')} un
                            </p>
                          </div>
                          <div className="bg-white border border-zinc-155 p-3 rounded-lg shadow-sm">
                            <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Em Trânsito</span>
                            <p className="text-sm font-extrabold text-zinc-900 mt-1">
                              -{(selectedProduct.pedidos_compra_aberto || 0).toLocaleString('pt-BR')} un
                            </p>
                          </div>
                        </div>

                        {/* Math Formula breakdown */}
                        <div className="bg-zinc-100/70 p-3 rounded-lg border border-zinc-200/50 space-y-2">
                          <span className="text-[11px] text-zinc-550 font-extrabold uppercase block">Fórmula de Sugestão</span>
                          <div className="text-xs font-mono text-zinc-700 bg-white p-2.5 rounded border border-zinc-200 overflow-x-auto shadow-inner">
                            Sugestão = Estoque Ideal ({Math.round(selectedProduct.estoque_ideal_qtd_computed)}) 
                            + Faltas ({(selectedProduct.faltas_ativas || 0)}) 
                            - Estoque ({(selectedProduct.estoque || 0)}) 
                            - Trânsito ({(selectedProduct.pedidos_compra_aberto || 0)})
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-xs text-zinc-650 font-bold">Resultado da Sugestão:</span>
                            <span className={cn(
                              "text-xs font-extrabold px-3 py-1 rounded-full shadow-sm border",
                              selectedProduct.sugestao_compra_computed > 0 
                                ? "bg-amber-100 text-amber-850 border-amber-200" 
                                : "bg-zinc-200 text-zinc-600 border-zinc-300"
                            )}>
                              {selectedProduct.sugestao_compra_computed > 0 
                                ? `${selectedProduct.sugestao_compra_computed.toLocaleString('pt-BR')} un` 
                                : "Sem necessidade de compra"}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Stats summary */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl shadow-sm text-left">
                        <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Estoque Atual</span>
                        <p className="text-lg font-extrabold text-zinc-900 mt-1">
                          {details.currentStock.toLocaleString('pt-BR')} <span className="text-xs font-bold text-zinc-500">{details.unit || 'un'}</span>
                        </p>
                      </div>
                      <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl shadow-sm text-left">
                        <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Média Mensal (lista)</span>
                        <p className="text-lg font-extrabold text-zinc-900 mt-1">
                          {(selectedProduct?.media_vendas ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}{' '}
                          <span className="text-xs font-bold text-zinc-500">{details.unit || 'un'}/mês</span>
                        </p>
                        <p className="text-[11px] text-zinc-500 mt-1 font-medium">
                          Período: últimos {itemConfig?.periodoMedia ?? globalAvgPeriod ?? 12} meses (config. do item)
                        </p>
                      </div>
                      <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl shadow-sm text-left">
                        <span className="text-[11px] text-zinc-400 font-extrabold uppercase block tracking-wider">Último recebimento</span>
                        <p className="text-xs font-bold text-zinc-805 mt-2 truncate">
                          {ultimaNota ? formatDate(ultimaNota.invoiceDate) : '—'}
                        </p>
                        <span className="text-[11px] text-zinc-400 block mt-0.5">
                          {ultimaNota ? `NF #${ultimaNota.invoiceNumber}` : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Observations Panel */}
                    <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2 text-left">
                      <div className="flex items-center justify-between">
                        <h5 className="text-xs font-bold text-zinc-700 flex items-center gap-1.5">
                          <Info className="h-4 w-4 text-zinc-400 shrink-0" /> Observações do Produto
                        </h5>
                        {isEditingNotes ? (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleSaveNotes(tempNotes)}
                              className="text-[11px] font-extrabold text-emerald-600 hover:text-emerald-800 transition-colors cursor-pointer"
                            >
                              Salvar
                            </button>
                            <button
                              onClick={() => {
                                setTempNotes(selectedProduct?.observacao || '');
                                setIsEditingNotes(false);
                              }}
                              className="text-[11px] font-extrabold text-zinc-400 hover:text-zinc-650 transition-colors cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setTempNotes(selectedProduct?.observacao || '');
                              setIsEditingNotes(true);
                            }}
                            className="text-[11px] font-extrabold text-zinc-500 hover:text-zinc-800 transition-colors cursor-pointer"
                          >
                            Editar
                          </button>
                        )}
                      </div>
                      {isEditingNotes ? (
                        <textarea
                          value={tempNotes}
                          onChange={(e) => setTempNotes(e.target.value)}
                          className="w-full text-xs border border-zinc-300 rounded-md p-2.5 focus:ring-1 focus:ring-zinc-900 focus:outline-none bg-white font-medium"
                          rows={3}
                          placeholder="Digite observações de compra, lote mínimo, prazo de fornecedor..."
                        />
                      ) : (
                        <p className={cn("text-xs mt-0.5 whitespace-pre-wrap font-medium", selectedProduct?.observacao ? "text-zinc-750" : "text-zinc-400 italic")}>
                          {selectedProduct?.observacao || "Nenhuma observação registrada. Clique em Editar para adicionar notas integradas com o módulo de cadastro."}
                        </p>
                      )}
                    </div>

                    {/* Recent Invoices List */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-105 pb-2">
                        <FileText className="h-4 w-4 text-zinc-650" />
                        <h4 className="font-extrabold text-sm text-zinc-900">Histórico Recente de NF</h4>
                      </div>
                      {!details.recentInvoices || details.recentInvoices.length === 0 ? (
                        <p className="text-xs text-zinc-450 italic py-2">Sem faturas de recebimento recentes no sistema.</p>
                      ) : (
                        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm max-h-48 overflow-y-auto">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead className="bg-zinc-50 font-bold text-zinc-550 border-b border-zinc-200 sticky top-0">
                              <tr>
                                <th className="px-4 py-2.5">Nota Fiscal</th>
                                <th className="px-4 py-2.5">Data</th>
                                <th className="px-4 py-2.5">Fornecedor</th>
                                <th className="px-4 py-2.5 text-right">Qtd</th>
                                <th className="px-4 py-2.5 text-right">Preço</th>
                                <th className="px-4 py-2.5 text-right">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 text-[11px] font-medium text-zinc-650">
                              {details.recentInvoices.map((inv, idx) => (
                                <tr key={`${inv.invoiceNumber}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                  <td className="px-4 py-2.5 font-bold text-zinc-700">#{inv.invoiceNumber}</td>
                                  <td className="px-4 py-2.5">{formatDate(inv.invoiceDate)}</td>
                                  <td className="px-4 py-2.5 truncate max-w-[140px]" title={inv.supplierName}>{inv.supplierName}</td>
                                  <td className="px-4 py-2.5 text-right font-bold text-zinc-700">{inv.quantity.toLocaleString('pt-BR')}</td>
                                  <td className="px-4 py-2.5 text-right">{formatCurrency(inv.unitPrice)}</td>
                                  <td className="px-4 py-2.5 text-right font-extrabold text-zinc-900">{formatCurrency(inv.totalValue)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* ===== TAB: Vendas Mensais ===== */}
                {drawerTab === 'vendas_mensais' && (() => {
                  const totalSaidasAno = (details.monthlySales || [])
                    .filter((m) => m.month.startsWith(`${selectedYear}-`))
                    .reduce((acc, m) => acc + (Number(m.qty) || 0), 0);
                  return (
                  <div className="space-y-6">
                    {/* YoY sales */}
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 border-b border-zinc-150 pb-2">
                        <TrendingUp className="h-4.5 w-4.5 text-zinc-600" />
                        <h4 className="font-extrabold text-xs text-zinc-800 uppercase tracking-wider">Histórico de Saídas e Vendas (Ano a Ano)</h4>
                      </div>
                      <p className="text-[11px] text-zinc-500 font-medium">
                        A coluna <strong>Média Mês</strong> da lista usa o critério selecionado ({itemConfig?.periodoMedia ?? globalAvgPeriod ?? 12} meses na média configurada), não a média anual ÷ 12 abaixo.
                      </p>
                      {!details.salesYoy || details.salesYoy.length === 0 ? (
                        <p className="text-xs text-zinc-450 italic py-2">Sem histórico de faturamento registrado.</p>
                      ) : (
                        <div className="bg-white border border-zinc-200 rounded-xl overflow-x-auto shadow-sm">
                          <table className="w-full text-left text-xs whitespace-nowrap">
                            <thead className="bg-zinc-50 font-bold text-zinc-550 border-b border-zinc-200">
                              <tr>
                                <th className="px-3 py-2.5">Ano</th>
                                <th className="px-3 py-2.5 text-right">Volume Total (un)</th>
                                <th className="px-3 py-2.5 text-right">Média Mensal</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 font-medium text-zinc-700">
                              {details.salesYoy.map(s => (
                                <tr
                                  key={s.year}
                                  onClick={() => setSelectedYear(s.year)}
                                  className={cn(
                                    "hover:bg-zinc-50/70 transition-colors cursor-pointer",
                                    selectedYear === s.year && "bg-zinc-50/90"
                                  )}
                                >
                                  <td className="px-3 py-2.5 font-bold">{s.year}</td>
                                  <td className="px-3 py-2.5 text-right font-semibold text-zinc-900 tabular-nums">{s.totalQty.toLocaleString('pt-BR')} un</td>
                                  <td className="px-3 py-2.5 text-right text-zinc-550 tabular-nums">{s.monthlyAvg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} un/mês</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Monthly chart */}
                    <div className="space-y-3">
                      <div className="flex justify-between items-center border-b border-zinc-150 pb-2 gap-2 flex-wrap">
                        <div>
                          <div className="flex items-center gap-2">
                            <BarChart3 className="h-4.5 w-4.5 text-zinc-600" />
                            <h4 className="font-extrabold text-xs text-zinc-800 uppercase tracking-wider">Faturamento e Saídas Mensais ({selectedYear})</h4>
                          </div>
                          {totalSaidasAno > 0 && (
                            <p className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                              Total em {selectedYear}: <strong>{totalSaidasAno.toLocaleString('pt-BR')} un</strong> saídas
                            </p>
                          )}
                        </div>
                        <select
                          value={selectedYear}
                          onChange={(e) => setSelectedYear(Number(e.target.value))}
                          className="px-2.5 py-1 bg-white border border-zinc-355 rounded-lg text-xs font-bold shadow-sm"
                        >
                          {availableYears.map(year => (
                            <option key={year} value={year}>{year}</option>
                          ))}
                        </select>
                      </div>

                      <GraficoMensalBarras
                        series={details.monthlySales}
                        year={selectedYear}
                        unit="un"
                        emptyText={`Nenhum faturamento mensal registrado para ${selectedYear}.`}
                      />
                    </div>
                  </div>
                  );
                })()}

                {/* ===== TAB: Pedidos de Venda Pendentes (Faltas) ===== */}
                {drawerTab === 'pedidos_venda' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-zinc-150 pb-2">
                      <h4 className="font-extrabold text-xs text-zinc-850 uppercase tracking-wider">Pedidos de Venda Pendentes (Faltas Ativas)</h4>
                      <span className="text-xs font-bold text-zinc-500 bg-zinc-100 px-2 py-0.5 rounded">
                        {pendingOrders?.pending_sales_orders.length || 0} pedidos
                      </span>
                    </div>

                    {pendingOrdersLoading ? (
                      <div className="flex items-center justify-center py-12 text-zinc-450 gap-2 text-xs">
                        <RefreshCw className="h-4 w-4 animate-spin text-zinc-500" />
                        Carregando pedidos pendentes...
                      </div>
                    ) : !pendingOrders || pendingOrders.pending_sales_orders.length === 0 ? (
                      <p className="text-xs text-zinc-450 italic py-6 text-center">Este produto não possui pedidos de venda pendentes/em falta.</p>
                    ) : (
                      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm">
                        <table className="w-full text-left text-xs whitespace-nowrap">
                          <thead className="bg-zinc-50 font-bold text-zinc-550 border-b border-zinc-200">
                            <tr>
                              <th className="px-4 py-2.5">Pedido</th>
                              <th className="px-4 py-2.5">Data</th>
                              <th className="px-4 py-2.5">Cliente</th>
                              <th className="px-4 py-2.5 text-center">Status</th>
                              <th className="px-4 py-2.5 text-right">Qtd Pedida</th>
                              <th className="px-4 py-2.5 text-right">Qtd Fat</th>
                              <th className="px-4 py-2.5 text-right text-rose-700 bg-rose-50/50">Falta Real</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 font-medium text-zinc-650">
                            {pendingOrders.pending_sales_orders.map((so, idx) => (
                              <tr key={`${so.n_pedido}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                <td className="px-4 py-2.5 font-bold text-zinc-700">#{so.n_pedido}</td>
                                <td className="px-4 py-2.5">{formatDate(so.d_pedido)}</td>
                                <td className="px-4 py-2.5 max-w-[130px] truncate" title={so.c_nome}>{so.c_nome}</td>
                                <td className="px-4 py-2.5 text-center">
                                  <span className="px-1.5 py-0.5 bg-zinc-100 text-zinc-600 rounded text-[11px] font-bold uppercase">
                                    {so.c_status}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-right">{so.n_qtde.toLocaleString('pt-BR')}</td>
                                <td className="px-4 py-2.5 text-right">{so.n_qtde_fat.toLocaleString('pt-BR')}</td>
                                <td className="px-4 py-2.5 text-right font-extrabold text-rose-700 bg-rose-50/30">
                                  {so.falta.toLocaleString('pt-BR')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB: Pedidos Abertos ===== */}
                {drawerTab === 'pedidos_compra' && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-zinc-150 pb-2">
                      <h4 className="font-extrabold text-sm text-zinc-900">Pedidos de Compra em Aberto</h4>
                      <span className="text-xs font-bold text-zinc-500 bg-zinc-100 px-2 py-0.5 rounded">
                        {pendingOrders?.in_transit_purchase_orders.length || 0} ordens
                      </span>
                    </div>

                    {pendingOrdersLoading ? (
                      <div className="flex items-center justify-center py-12 text-zinc-450 gap-2 text-xs">
                        <RefreshCw className="h-4 w-4 animate-spin text-zinc-500" />
                        Carregando ordens de compra em trânsito...
                      </div>
                    ) : !pendingOrders || pendingOrders.in_transit_purchase_orders.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-12 text-zinc-400">
                        <ShoppingCart className="h-8 w-8 text-zinc-300 mb-2" />
                        <p className="text-sm font-medium">Nenhum pedido de compra em aberto</p>
                        <p className="text-xs mt-0.5">Este produto não possui pedidos pendentes.</p>
                      </div>
                    ) : (
                      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden shadow-sm">
                        <table className="w-full text-left text-xs whitespace-nowrap">
                          <thead className="bg-zinc-50 font-bold text-zinc-550 border-b border-zinc-200">
                            <tr>
                              <th className="px-4 py-2.5">Pedido Compra</th>
                              <th className="px-4 py-2.5">Fornecedor</th>
                              <th className="px-4 py-2.5 text-right">Qtd Pedida</th>
                              <th className="px-4 py-2.5 text-right">Qtd Entregue</th>
                              <th className="px-4 py-2.5 text-right text-zinc-900 bg-zinc-50/50">Saldo Pendente</th>
                              <th className="px-4 py-2.5">Previsão Entrega</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100 font-medium text-zinc-650">
                            {pendingOrders.in_transit_purchase_orders.map((po, idx) => (
                              <tr key={`${po.n_pedido}-${idx}`} className="hover:bg-zinc-50/50 transition-colors">
                                <td className="px-4 py-2.5 font-bold text-zinc-700">#{po.n_pedido}</td>
                                <td className="px-4 py-2.5 max-w-[150px] truncate" title={po.c_nome_f || undefined}>
                                  {po.c_nome_f || 'Não informado'}
                                </td>
                                <td className="px-4 py-2.5 text-right">{po.n_qtde.toLocaleString('pt-BR')}</td>
                                <td className="px-4 py-2.5 text-right">{po.n_chegou.toLocaleString('pt-BR')}</td>
                                <td className="px-4 py-2.5 text-right font-extrabold text-zinc-900 bg-zinc-50/30">
                                  {po.n_pendente.toLocaleString('pt-BR')}
                                </td>
                                <td className="px-4 py-2.5 text-xs text-zinc-500">
                                  {formatDate(po.d_previsao)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB: Histórico de Pedidos ===== */}
                {drawerTab === 'historico_pedidos' && (
                  historicoLoading ? (
                    <div className="flex items-center justify-center py-12 text-zinc-450 gap-2 text-xs">
                      <RefreshCw className="h-4 w-4 animate-spin text-zinc-500" />
                      Carregando histórico de pedidos...
                    </div>
                  ) : historicoErro ? (
                    <p className="text-xs text-rose-600 font-medium py-6 text-center">{historicoErro}</p>
                  ) : (
                    <HistoricoPedidosTable pedidos={historicoPedidos} rotuloItem="produto" />
                  )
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
                        <span className="text-[11px] text-zinc-500 block">Suspende sugestões de compra automáticas para este item</span>
                      </div>
                      <button
                        onClick={async () => {
                          const newVisivel = selectedProduct.visivel === 0 ? 1 : 0;
                          try {
                            const res = await apiFetch(`/overrides`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                codigo: selectedProduct.codigo,
                                estoque_ideal_manual: selectedProduct.estoque_ideal_manual ?? null,
                                pedidos_manual: selectedProduct.pedidos_manual ?? null,
                                media_manual: selectedProduct.media_manual ?? null,
                                is_lancamento_manual: selectedProduct.is_lancamento_manual ?? null,
                                visivel: newVisivel,
                                observacao: selectedProduct.observacao ?? null,
                                linha_prefix_manual: selectedProduct.linha_prefix_manual ?? null,
                                status_produto: selectedProduct.status_produto ?? null,
                                categoria_produto: selectedProduct.categoria_produto ?? null,
                                produzir_apenas_kit: selectedProduct.produzir_apenas_kit ?? null
                              })
                            });
                            if (res.ok) {
                              await loadProducts();
                              await loadDetails(selectedProduct.codigo);
                            }
                          } catch (e) {
                            console.error(e);
                          }
                        }}
                        className={cn(
                          "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border",
                          selectedProduct.visivel === 0
                            ? "bg-red-50 text-red-705 border-red-200 hover:bg-red-100" 
                            : "bg-zinc-100 text-zinc-700 border-zinc-200 hover:bg-zinc-150"
                        )}
                      >
                        {selectedProduct.visivel === 0 ? "Item Suspenso (Reativar)" : "Item Ativo (Suspender)"}
                      </button>
                    </div>

                    {/* Subcategoria */}
                    <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-2">
                      <div>
                        <span className="text-xs font-bold text-zinc-700 block">Subcategoria / Linha de Produto</span>
                        <span className="text-[11px] text-zinc-500 block">Altere a categoria associada a este produto</span>
                      </div>
                      <select
                        value={selectedProduct.categoria_produto || ''}
                        disabled={!canConfig}
                        title={canConfig ? undefined : 'Apenas supervisor pode alterar categoria'}
                        onChange={async (e) => {
                          if (!canConfig) return;
                          const newCatId = e.target.value;
                          try {
                            const res = await apiFetch(`/overrides`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                codigo: selectedProduct.codigo,
                                estoque_ideal_manual: selectedProduct.estoque_ideal_manual ?? null,
                                pedidos_manual: selectedProduct.pedidos_manual ?? null,
                                media_manual: selectedProduct.media_manual ?? null,
                                is_lancamento_manual: selectedProduct.is_lancamento_manual ?? null,
                                visivel: selectedProduct.visivel ?? null,
                                observacao: selectedProduct.observacao ?? null,
                                linha_prefix_manual: selectedProduct.linha_prefix_manual ?? null,
                                status_produto: selectedProduct.status_produto ?? null,
                                categoria_produto: newCatId || null,
                                produzir_apenas_kit: selectedProduct.produzir_apenas_kit ?? null
                              })
                            });
                            if (res.ok) {
                              await loadProducts();
                              await loadDetails(selectedProduct.codigo);
                            }
                          } catch (ex) {
                            console.error(ex);
                          }
                        }}
                        className="text-xs border border-zinc-300 rounded-md px-2 py-1.5 bg-white w-full focus:ring-1 focus:ring-zinc-900 focus:outline-none disabled:bg-zinc-100 disabled:text-zinc-500 disabled:cursor-not-allowed"
                      >
                        <option value="">Sem Categoria</option>
                        {categories
                          .filter(c => c.parentId === (statusFilter === 'coloracao' ? 'cat_coloracao' : 'cat_apoio'))
                          .map(cat => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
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
                          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-100 rounded-md px-2 py-1">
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
                                    "py-1.5 px-2 rounded text-[11px] font-bold border transition-all cursor-pointer text-center",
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
                              <span className="text-[11px] text-zinc-500">Dias de Cobertura:</span>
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
                              <span className="text-[11px] text-zinc-500">Segurança (dias):</span>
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
                                    "py-1.5 px-2 rounded text-[11px] font-bold border transition-all cursor-pointer text-center",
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
                              <span className="text-[11px] text-zinc-500">Dias Alvo (Meta):</span>
                              <input
                                type="number"
                                value={itemConfig.diasTarget || 90}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, diasTarget: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-955"
                              />
                            </div>
                          )}

                          {itemConfig.objetivoTipo === 'porcentagem' && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[11px] text-zinc-500">Fator de Aumento (%):</span>
                              <input
                                type="number"
                                value={itemConfig.objetivoValor}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, objetivoValor: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-955"
                              />
                            </div>
                          )}

                          {itemConfig.objetivoTipo === 'multiplicador' && (
                            <div className="flex items-center gap-2 mt-2">
                              <span className="text-[11px] text-zinc-500">Z * Desvio Padrão:</span>
                              <input
                                type="number"
                                step="0.05"
                                value={itemConfig.objetivoValor}
                                onChange={(e) => {
                                  handleSaveItemConfig({ ...itemConfig, objetivoValor: Number(e.target.value) });
                                }}
                                className="w-16 text-xs border border-zinc-300 rounded px-2 py-1 focus:ring-1 focus:ring-zinc-955"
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
                          <span className="text-[11px] text-zinc-400 block mt-0.5">
                            Substitui o período de cálculo de média geral para este produto individual.
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-zinc-400 py-12">
            Selecione um produto para visualizar o detalhamento de compras.
          </div>
        )}
      </Drawer>
      <ConfirmDialog
        aberto={confirmDuplicateCode !== null}
        titulo="Item já solicitado"
        mensagem={confirmDuplicateCode?.msg || ''}
        confirmarTexto="Adicionar mesmo assim"
        onConfirmar={() => {
          const item = confirmDuplicateCode;
          setConfirmDuplicateCode(null);
          if (item) lista.adicionar([item.code]);
        }}
        onFechar={() => setConfirmDuplicateCode(null)}
      />
      <ConfirmDialog
        aberto={confirmSuspenderProd !== null}
        titulo={confirmSuspenderProd?.newVisivel === 0 ? 'Suspender produto' : 'Reativar produto'}
        mensagem={
          confirmSuspenderProd
            ? confirmSuspenderProd.newVisivel === 0
              ? `Tem certeza que deseja suspender o produto "${confirmSuspenderProd.descricao}"? Ele será ocultado das demandas e sugestões de compra.`
              : `Deseja reativar o produto "${confirmSuspenderProd.descricao}"?`
            : ''
        }
        confirmarTexto={confirmSuspenderProd?.newVisivel === 0 ? 'Suspender' : 'Reativar'}
        variante={confirmSuspenderProd?.newVisivel === 0 ? 'perigo' : 'padrao'}
        onConfirmar={async () => {
          const alvo = confirmSuspenderProd;
          setConfirmSuspenderProd(null);
          if (!alvo || !selectedProduct) return;
          try {
            const res = await apiFetch(`/overrides`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                codigo: selectedProduct.codigo,
                estoque_ideal_manual: selectedProduct.estoque_ideal_manual ?? null,
                pedidos_manual: selectedProduct.pedidos_manual ?? null,
                media_manual: selectedProduct.media_manual ?? null,
                is_lancamento_manual: selectedProduct.is_lancamento_manual ?? null,
                visivel: alvo.newVisivel,
                observacao: selectedProduct.observacao ?? null,
                linha_prefix_manual: selectedProduct.linha_prefix_manual ?? null,
                status_produto: selectedProduct.status_produto ?? null,
                categoria_produto: selectedProduct.categoria_produto ?? null,
                produzir_apenas_kit: selectedProduct.produzir_apenas_kit ?? null
              })
            });
            if (res.ok) {
              await loadProducts();
              if (alvo.newVisivel === 0) setSelectedItemCodeNull();
              else await loadDetails(selectedProduct.codigo);
            } else {
              avisar('Erro ao salvar alteração.', 'erro');
            }
          } catch (e) {
            console.error(e);
            avisar('Erro de conexão com o servidor.', 'erro');
          }
        }}
        onFechar={() => setConfirmSuspenderProd(null)}
      />
    </div>
  );
}
