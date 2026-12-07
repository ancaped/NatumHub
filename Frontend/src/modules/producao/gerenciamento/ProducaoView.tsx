import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { 
  AlertTriangle, CheckCircle2, X, RefreshCw, Database, Check, Play,
  ArrowUpDown, ArrowUp, ArrowDown, LayoutDashboard, Table, Layers, History,
  Settings, ArrowLeft, ClipboardList, User, TrendingUp, BarChart3,
  Scale, Package, FileText, EyeOff, HelpCircle, Info, Search, ClipboardCheck, Calendar, Boxes,
  Target, FlaskConical, Tag
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import AppLayout from '../../geral/components/layout/AppLayout';
import { apiFetch, apiJson } from '../../geral/lib/http';
import { canEdit, getAuthUser } from '../../geral/lib/auth';
import { usePreviaServidor } from '../lib/usePreviaServidor';
import { DIAS_COMERCIAIS_PADRAO, LIMITE_POR_PAGINA_PADRAO, resolverSettingNumerica } from '../../geral/lib/regrasProduto';
import { salesOrderStatusLabel } from '../../geral/lib/salesOrderStatus';


// Import subcomponents
import { InventoryTab } from './components/InventoryTab';
import { PrevisaoRotulagemTab } from './components/PrevisaoRotulagemTab';
import { ProgramadasTab } from './components/ProgramadasTab';
import { ProducoesFixasTab } from './components/ProducoesFixasTab';
import { KitsTab } from './components/KitsTab';
import { BasesTab } from './components/BasesTab';
import ItemRegistry from '../../compras/planejamento/components/ItemRegistry';
import { HistoryTab } from './components/HistoryTab';
import { SettingsTab } from './components/SettingsTab';
import { LotesTab } from './components/LotesTab';
import { LotesCalendarTab } from './components/LotesCalendarTab';
import { LoteDetailsDrawer } from './components/LoteDetailsDrawer';
import { CicloVidaTendenciaCard } from './components/ProductDetailsDrawer';
import { VerificacaoPcpDrawer, BotaoVerificacaoPcp, useVerificacaoPcp } from '../components/VerificacaoPcpDrawer';
import KitCompositionDrawer from '../components/KitCompositionDrawer';
import Drawer from '../../geral/components/ui/Drawer';
import {
  MesmaFormulaPanel,
  carregarMesmaFormula,
  enviarProdutoMesmaFormulaParaFila,
  type ProdutoMesmaFormula,
} from './components/MesmaFormulaPanel';
import { prefixosDaLinha, rotuloLinha } from '../../geral/lib/linhas';
import { sublinhasSobPrincipal } from '../lib/linhasProducao';

type ProducaoLockedView = 'bases' | 'lotes';

export default function ProducaoView({
  onBackToHub,
  lockedView = null,
  buscaInicial,
  onAbrirKits,
}: {
  onBackToHub: () => void;
  /** Abre Produção > Kits (ordens de montagem). */
  onAbrirKits?: () => void;
  lockedView?: ProducaoLockedView | null;
  /** Preenche a busca da tela de Demandas uma vez, ao abrir. */
  buscaInicial?: string;
}) {
  // Navigation State
  const [currentView, setCurrentView] = useState(lockedView || 'inventory');

  useEffect(() => {
    const viewLabels = {
      inventory: 'Demandas de Produção',
      previsao_rotulagem: 'Previsão / Rotulagem',
      kits: 'Central de Kits',
      bases: 'Bases (Granel)',
      history: 'Histórico de Lotes',
      ignored_items: 'Produtos Suspensos',
      programadas: 'Produções Programadas',
      lancamentos: 'Produções Fixas',
      settings: 'Configurações'
    };
    window.__current_page__ = viewLabels[currentView] || currentView;
  }, [currentView]);

  // Data State
  const [products, setProducts] = useState([]);
  const [stats, setStats] = useState({ critico: 0, ordem: 0, saudavel: 0, abundante: 0, lancamentos: 0 });
  const [bases, setBases] = useState([]);
  const [configs, setConfigs] = useState([]);
  
  // Filtering & Pagination State
  const [activeTab, setActiveTab] = useState('ALL');
  const [search, setSearch] = useState(buscaInicial ?? '');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [selectedBase, setSelectedBase] = useState('ALL');
  const [selectedTendencia, setSelectedTendencia] = useState('ALL');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [inventorySegment, setInventorySegment] = useState<'needed' | 'normal' | 'kit_mixed' | 'kit_only' | 'programadas' | 'fixas'>('needed');
  const [inventorySegmentCounts, setInventorySegmentCounts] = useState<{ [key: string]: number }>({});
  
  // Configurações globais: um valor só, guardado no servidor (settings dias_comerciais / limit_per_page)
  const [diasComerciais, setDiasComerciais] = useState<number>(DIAS_COMERCIAIS_PADRAO);
  const [limitPerPage, setLimitPerPage] = useState<number>(LIMITE_POR_PAGINA_PADRAO);

  // Temp settings state for inputs
  const [tempDiasComerciais, setTempDiasComerciais] = useState<number | string>(diasComerciais);
  const [tempLimitPerPage, setTempLimitPerPage] = useState<number | string>(limitPerPage);

  // Loading & Action State
  const [loading, setLoading] = useState(false);
  const [uploadingFat, setUploadingFat] = useState(false);
  const [uploadingLev, setUploadingLev] = useState(false);
  const [syncingDb, setSyncingDb] = useState(false);
  const [toast, setToast] = useState(null);
  
  // Modal Overrides State
  const [editingProduct, setEditingProduct] = useState(null);
  const [overrideIdeal, setOverrideIdeal] = useState('');
  const [overridePedidos, setOverridePedidos] = useState('');
  const [overrideMedia, setOverrideMedia] = useState('');
  const [overrideLaunch, setOverrideLaunch] = useState('AUTO'); // 'AUTO', 'LAUNCH', 'REGULAR'
  const [overrideVisible, setOverrideVisible] = useState('VISIBLE'); // 'VISIBLE', 'HIDDEN'
  const [overrideLine, setOverrideLine] = useState('AUTO'); // 'AUTO' ou prefixo da linha
  const [overrideObs, setOverrideObs] = useState('');
  const [overrideApenasKit, setOverrideApenasKit] = useState(0);
  const [overrideIsProgramada, setOverrideIsProgramada] = useState(0);
  const [overrideLancamentoGatilho, setOverrideLancamentoGatilho] = useState('');
  const [overrideDataFixo, setOverrideDataFixo] = useState('');
  const [overrideFamilia, setOverrideFamilia] = useState('');
  const [overrideProcessoTermico, setOverrideProcessoTermico] = useState('');
  const [overridePermiteBombona, setOverridePermiteBombona] = useState('');
  const [overrideExclusivoNoDia, setOverrideExclusivoNoDia] = useState('');
  const [overrideDiasEnvase, setOverrideDiasEnvase] = useState('');
  const [overrideProducaoMinimaKg, setOverrideProducaoMinimaKg] = useState('');
  const [overrideRotulagem, setOverrideRotulagem] = useState<'' | 'manual' | 'maquina'>('');
  const [overrideLancamentoMaximo, setOverrideLancamentoMaximo] = useState('');
  const [lancamentosTick, setLancamentosTick] = useState(0);
  const [overrideProgramadaDisparo, setOverrideProgramadaDisparo] = useState('');
  const [overrideProgramadaObjetivo, setOverrideProgramadaObjetivo] = useState('');
  const [showHidden, setShowHidden] = useState(false);

  // Programadas Module States
  const [programadasProducts, setProgramadasProducts] = useState([]);
  const [programadasPage, setProgramadasPage] = useState(1);
  const [programadasTotalPages, setProgramadasTotalPages] = useState(1);
  const [programadasTotalItems, setProgramadasTotalItems] = useState(0);
  const [programadasSearch, setProgramadasSearch] = useState('');
  const [programadasSelectedStatus, setProgramadasSelectedStatus] = useState('ALL');
  const [programadasActiveTab, setProgramadasActiveTab] = useState('ALL');
  const [programadasSortField, setProgramadasSortField] = useState('codigo');
  const [programadasSortDir, setProgramadasSortDir] = useState<'asc' | 'desc'>('asc');
  const [programadasLoading, setProgramadasLoading] = useState(false);

  // Bulk Edit States
  const [allProducts, setAllProducts] = useState([]);
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkSelected, setBulkSelected] = useState([]);
  const [bulkAction, setBulkAction] = useState('hide');
  const [bulkValueStr, setBulkValueStr] = useState('');
  const [bulkFilterLine, setBulkFilterLine] = useState('ALL');
  const [bulkFilterStatus, setBulkFilterStatus] = useState('ALL');
  const [bulkFilterVisibility, setBulkFilterVisibility] = useState('ALL');
  const [bulkFilterLaunch, setBulkFilterLaunch] = useState('ALL');

  // Kits Module States
  const [kits, setKits] = useState([]);
  const [kitsStats, setKitsStats] = useState({ total: 0, montar: 0, critico: 0, aguardando: 0, ordem: 0, saudavel: 0, abundante: 0 });
  const [coloracoes, setColoracoes] = useState([]);
  const [kitsPage, setKitsPage] = useState(1);
  const [kitsTotalPages, setKitsTotalPages] = useState(1);
  const [kitsTotalItems, setKitsTotalItems] = useState(0);
  const [kitsSearch, setKitsSearch] = useState('');
  const [kitsSelectedStatus, setKitsSelectedStatus] = useState('ALL');
  const [kitsActiveTab, setKitsActiveTab] = useState('ALL');
  const [uploadingKits, setUploadingKits] = useState(false);

  // Production History States
  const [historyRecords, setHistoryRecords] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [historyActiveTab, setHistoryActiveTab] = useState('ALL');
  const [historyDateFilter, setHistoryDateFilter] = useState('');
  const [expandedHistoryId, setExpandedHistoryId] = useState(null);
  
  // Quick Launch Modal State
  const [launchingProduct, setLaunchingProduct] = useState(null);
  const [launchDate, setLaunchDate] = useState(() => {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  });
  const [launchQty, setLaunchQty] = useState<number | string>(100);
  const [launchObs, setLaunchObs] = useState('');

  // Base control & Similar items states
  const [consumeBase, setConsumeBase] = useState(false);
  const [baseProduct, setBaseProduct] = useState(null);
  const [similarProducts, setSimilarProducts] = useState([]);
  const [selectedSims, setSelectedSims] = useState<Record<string, { checked: boolean; qty: number | string }>>({});
  const [similarLoading, setSimilarLoading] = useState(false);

  // Lotes State
  const [lotes, setLotes] = useState([]);
  const [lotesLoading, setLotesLoading] = useState(false);
  const [selectedLoteStatus, setSelectedLoteStatus] = useState('ALL');
  const [loteViewMode, setLoteViewMode] = useState<'table' | 'calendar'>('table');

  // Product Details Drawer State
  const [selectedProductDetails, setSelectedProductDetails] = useState(null);
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState(false);
  const [detailsDrawerLoading, setDetailsDrawerLoading] = useState(false);
  const [detailsDrawerActiveTab, setDetailsDrawerActiveTab] = useState('geral');
  const [productPendingOrders, setProductPendingOrders] = useState(null);
  const [sameFormulaList, setSameFormulaList] = useState<ProdutoMesmaFormula[]>([]);
  const [sameFormulaLoading, setSameFormulaLoading] = useState(false);
  const [enviandoMesmaFormulaCodigo, setEnviandoMesmaFormulaCodigo] = useState<string | null>(null);
  const [simulatedBatchQty, setSimulatedBatchQty] = useState<number>(100);
  const [salvandoRotulagemDetalhe, setSalvandoRotulagemDetalhe] = useState<boolean>(false);
  const [rotulagemVersion, setRotulagemVersion] = useState<number>(0);

  // Suspended Products States
  const [suspendedProducts, setSuspendedProducts] = useState([]);
  const [suspendedLoading, setSuspendedLoading] = useState(false);
  const [suspendedSearch, setSuspendedSearch] = useState('');

  // Lote Details Drawer State
  const [loteDetailsDrawerOpen, setLoteDetailsDrawerOpen] = useState(false);
  const [loteDetailsNumber, setLoteDetailsNumber] = useState<string | null>(null);

  // Kit Composition Drawer State
  const [compositionDrawerOpen, setCompositionDrawerOpen] = useState(false);
  const [selectedKitForComposition, setSelectedKitForComposition] = useState<{ codigo: string; descricao?: string } | null>(null);

  const handleOpenKitComposition = (kitCode: string, kitDesc?: string) => {
    setSelectedKitForComposition({ codigo: kitCode, descricao: kitDesc });
    setCompositionDrawerOpen(true);
  };

  const handleToggleComponentApenasKit = async (compCode: string, currentValue: number) => {
    const newValue = currentValue === 1 ? 0 : 1;
    try {
      const res = await apiFetch(`/overrides`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigo: compCode,
          produzir_apenas_kit: newValue,
        }),
      });
      if (res.ok) {
        showToast(
          `Item ${compCode} alterado para: ${newValue === 1 ? 'Apenas Kit (Demanda via Kits)' : 'Vendido Avulso (Demanda Direta + Kits)'}`,
          'success'
        );
        fetchProducts();
        fetchKits();
      } else {
        showToast('Erro ao atualizar política do componente', 'error');
      }
    } catch (e) {
      console.error(e);
      showToast('Falha de conexão', 'error');
    }
  };

  useEffect(() => {
    if (!launchingProduct) {
      setConsumeBase(false);
      setBaseProduct(null);
      setSimilarProducts([]);
      setSelectedSims({});
      return;
    }

    // 1. Find the base product in the current products list
    const productBase = launchingProduct.base || 
      products.find(p => p.codigo === launchingProduct.codigo)?.base || 
      allProducts.find(p => p.codigo === launchingProduct.codigo)?.base;

    if (productBase) {
      const baseNameUpper = productBase.trim().toUpperCase();
      const baseExpanded = baseNameUpper
        .replace("SH ", "SHAMPOO ")
        .replace("COND ", "CONDICIONADOR ")
        .replace("MASC ", "MASCARA ");
      
      // Find matching product in local products array
      const match = products.find(p => {
        const descUpper = p.descricao.trim().toUpperCase();
        return descUpper === baseNameUpper ||
               descUpper === baseExpanded ||
               descUpper.startsWith(baseNameUpper) ||
               descUpper.startsWith(baseExpanded);
      });
      setBaseProduct(match || null);
    } else {
      setBaseProduct(null);
    }

    // 2. Fetch similar products
    setSimilarLoading(true);
    apiFetch(`/produtos/semelhantes/${launchingProduct.codigo}`)
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) {
          setSimilarProducts(data);
          // Initialize selectedSims quantities
          const initialSims = {};
          data.forEach(item => {
            initialSims[item.product.codigo] = {
              checked: false,
              qty: item.product.producao_recomendada > 0 ? item.product.producao_recomendada : 100
            };
          });
          setSelectedSims(initialSims);
        }
      })
      .catch(err => console.error("Error fetching similar products:", err))
      .finally(() => setSimilarLoading(false));

  }, [launchingProduct, products, allProducts]);

  // New Line Creation States
  const [showAddLineForm, setShowAddLineForm] = useState(false);
  const [newLinePrefix, setNewLinePrefix] = useState('');
  const [newLineName, setNewLineName] = useState('');
  const [newLineIdeal, setNewLineIdeal] = useState('3.2');
  const [newLineOrdem, setNewLineOrdem] = useState('1.6');
  const [newLineProd, setNewLineProd] = useState('1.2');
  const [newLineZ, setNewLineZ] = useState('0.0');

  // Retrospective Packaging Consumption Recalculation States
  const [recalcProd, setRecalcProd] = useState('');
  const [recalcIng, setRecalcIng] = useState('');
  const [recalcIngredients, setRecalcIngredients] = useState([]);
  const [recalcPreview, setRecalcPreview] = useState(null);
  const [recalcLoading, setRecalcLoading] = useState(false);

  useEffect(() => {
    if (!recalcProd) {
      setRecalcIngredients([]);
      return;
    }
    // Fetch product formulation lines
    apiFetch(`/produtos/formulacao/${recalcProd}`)
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) {
          setRecalcIngredients(data);
        }
      })
      .catch(err => console.error("Error loading formulation for recalc:", err));
  }, [recalcProd]);

  const handlePreviewRecalc = async () => {
    if (!recalcProd || !recalcIng) return;
    setRecalcLoading(true);
    try {
      const res = await apiFetch(`/producao/recalcular/preview?product_code=${recalcProd}&ingredient_code=${recalcIng}`);
      if (res.ok) {
        const data = await res.json();
        setRecalcPreview(data);
      } else {
        showToast("Erro ao carregar pré-visualização de recálculo", "error");
      }
    } catch (err) {
      console.error(err);
    } finally {
      setRecalcLoading(false);
    }
  };

  // Ajuste de estoque em 2 passos: o servidor devolve estoque atual -> novo e só grava com confirmar=true.
  const handleApplyRecalc = async () => {
    if (!recalcPreview) return;
    await pedirPrevia({
      url: `/producao/recalcular/ajustar`,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ingredient_code: recalcPreview.ingredient_code,
          adjustment_qty: recalcPreview.total_consumption,
          reason: `Recálculo retrospectivo de embalagem baseado na produção de ${recalcPreview.total_produced} un de ${recalcPreview.product_code}`
        })
      },
      titulo: 'Ajustar estoque do insumo',
      confirmarRotulo: 'OK, ajustar o estoque',
      linhas: (d) => [{
        titulo: `${recalcPreview.ingredient_description || d.item?.ingredientCode || recalcPreview.ingredient_code}`,
        detalhe: `${d.item?.estoqueAtual} → ${d.item?.estoqueNovo}`,
      }],
      erroPadrao: 'Erro ao aplicar ajuste de estoque',
      aoConcluir: (data) => {
        showToast(data.message || "Ajuste aplicado com sucesso!", "success");
        setRecalcPreview(null);
        setRecalcProd('');
        setRecalcIng('');
        fetchProducts(); // Refresh stocks list
      },
    });
  };

  // === SORTING STATE ===
  const [sortField, setSortField] = useState(null); // estoque view
  const [sortDir, setSortDir] = useState('asc');
  const [kitSortField, setKitSortField] = useState(null);
  const [kitSortDir, setKitSortDir] = useState('asc');
  const [historySortField, setHistorySortField] = useState(null);
  const [historySortDir, setHistorySortDir] = useState('asc');

  // === IMPORT STATUS / HISTORY / WATCH CONFIG ===
  const [importStatus, setImportStatus] = useState([]);
  const [importHistory, setImportHistory] = useState([]);
  const [watchConfig, setWatchConfig] = useState({ pasta: 'PlanilhasBase', threshold_levantamento_dias: 7, threshold_faturamento_dias: 30, ativo: true });

  // === KIT COMPOSICAO (for settings view) ===
  const [kitComposicao, setKitComposicao] = useState([]);
  const [kitCompNewKit, setKitCompNewKit] = useState('');
  const [kitCompNewComp, setKitCompNewComp] = useState('');
  const [kitCompSearch, setKitCompSearch] = useState('');
  const [uploadingKitsConfig, setUploadingKitsConfig] = useState(false);

  // Show Toast Helper
  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 5000);
  };

  // Escritas com prévia: o servidor (2 passos) ou a própria tela mostram o que muda e só gravam no OK.
  const { pedir: pedirPrevia, abrir: abrirPrevia, elemento: previaElemento } = usePreviaServidor((mensagem, tipo) =>
    showToast(mensagem, tipo === 'erro' ? 'error' : 'success')
  );

  // === SORTING HELPERS ===
  const toggleSort = (field, currentField, setField, currentDir, setDir) => {
    if (currentField === field) {
      if (currentDir === 'asc') setDir('desc');
      else { setField(null); setDir('asc'); }
    } else {
      setField(field);
      setDir('asc');
    }
  };

  const SortIcon = ({ field, activeField, activeDir }) => {
    if (activeField !== field) return <ArrowUpDown size={12} style={{ opacity: 0.3, marginLeft: 4 }} />;
    if (activeDir === 'asc') return <ArrowUp size={12} style={{ opacity: 0.7, marginLeft: 4 }} />;
    return <ArrowDown size={12} style={{ opacity: 0.7, marginLeft: 4 }} />;
  };

  // === FETCH FUNCTIONS ===
  const fetchImportStatus = async () => {
    try {
      const res = await apiFetch(`/import/status`);
      if (res.ok) setImportStatus(await res.json());
    } catch (e) { console.error(e); }
  };

  const fetchImportHistory = async () => {
    try {
      const res = await apiFetch(`/import/history`);
      if (res.ok) setImportHistory(await res.json());
    } catch (e) { console.error(e); }
  };

  const fetchWatchConfig = async () => {
    try {
      const res = await apiFetch(`/import/watch-config`);
      if (res.ok) setWatchConfig(await res.json());
    } catch (e) { console.error(e); }
  };

  const saveWatchConfig = async (cfg) => {
    try {
      const res = await apiFetch(`/import/watch-config`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      if (res.ok) { showToast('Configurações de monitoramento salvas!'); setWatchConfig(cfg); }
    } catch (e) { showToast('Erro ao salvar configurações', 'error'); }
  };

  const fetchKitComposicao = async () => {
    try {
      const res = await apiFetch(`/kits/composicao`);
      if (res.ok) setKitComposicao(await res.json());
    } catch (e) { console.error(e); }
  };

  const handleAddKitComposicao = async () => {
    if (!kitCompNewKit.trim() || !kitCompNewComp.trim()) return;
    try {
      const res = await apiFetch(`/kits/composicao`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kit_codigo: kitCompNewKit.trim(), componente_codigo: kitCompNewComp.trim() })
      });
      if (res.ok) { showToast('Relação adicionada!'); fetchKitComposicao(); setKitCompNewKit(''); setKitCompNewComp(''); }
      else { const e = await res.json(); showToast(e.error || 'Erro', 'error'); }
    } catch (e) { showToast('Erro de conexão', 'error'); }
  };

  const handleDeleteKitComposicao = (kit, comp) => {
    abrirPrevia({
      titulo: 'Remover componente do kit',
      linhas: [{ titulo: `Componente ${comp}`, detalhe: `Kit ${kit}` }],
      confirmarRotulo: 'OK, remover',
      pedirMotivo: true,
      executar: async (motivo) => {
        try {
          const res = await apiFetch(`/kits/composicao/${kit}/${comp}?motivo=${encodeURIComponent(motivo ?? '')}`, { method: 'DELETE' });
          if (res.ok) { showToast('Relação removida!'); fetchKitComposicao(); }
        } catch (e) { showToast('Erro', 'error'); }
      },
    });
  };

  const handleUploadKitsConfig = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploadingKitsConfig(true);
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await apiFetch(`/kits/composicao/upload`, { method: 'POST', body: formData });
      const data = await res.json();
      if (res.ok) { showToast(data.message || 'Kits importados!'); fetchKitComposicao(); fetchKits(); }
      else showToast(data.error || 'Erro ao importar', 'error');
    } catch (e) { showToast('Erro de conexão', 'error'); }
    setUploadingKitsConfig(false);
    e.target.value = '';
  };

  // Compute import alert for sidebar badge
  const importAlertCount = useMemo(() => {
    if (!importStatus.length) return 0;
    return importStatus.filter(s => {
      if (!s.importado_em) return true; // never imported
      if (s.tipo === 'levantamento' && (s.dias_sem_importar ?? 999) > watchConfig.threshold_levantamento_dias) return true;
      if (s.tipo === 'faturamento' && (s.dias_sem_importar ?? 999) > watchConfig.threshold_faturamento_dias) return true;
      return false;
    }).length;
  }, [importStatus, watchConfig]);

  // Fetch configs from API
  const fetchConfigs = async () => {
    try {
      const res = await apiFetch(`/configs`);
      if (res.ok) {
        const data = await res.json();
        setConfigs(data);
      }
    } catch (e) {
      console.error("Error fetching configs:", e);
    }
  };

  // Fetch products from API
  const fetchProducts = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.append('search', search.trim());
      if (activeTab !== 'ALL') params.append('linha', prefixosDaLinha(configs, activeTab).join(','));
      if (selectedStatus !== 'ALL') params.append('status', selectedStatus);
      if (selectedBase !== 'ALL') params.append('base', selectedBase);
      if (selectedTendencia !== 'ALL') params.append('tendencia', selectedTendencia);
      if (showHidden) params.append('show_hidden', 'true');
      params.append('page', page.toString());
      params.append('limit', limitPerPage.toString());
      params.append('include_all_regimes', 'true');
      params.append('segment', inventorySegment);
      if (sortField) {
        params.append('sort', sortField);
        params.append('order', sortDir);
      }

      const res = await apiFetch(`/products?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setProducts(data.items || []);
        setTotalItems(data.total || 0);
        setTotalPages(data.total_pages || 1);
        if (data.stats) setStats(data.stats);
        if (data.bases) setBases(data.bases);
        if (data.segment_counts) setInventorySegmentCounts(data.segment_counts);
      } else {
        let detail = '';
        try {
          const err = await res.json();
          detail = err?.error ? `: ${err.error}` : '';
        } catch {
          /* ignore */
        }
        showToast(`Erro ao buscar produtos da API${detail}`, "error");
      }
    } catch (e) {
      console.error("Error fetching products:", e);
      showToast("Falha de conexão com a API", "error");
    } finally {
      setLoading(false);
    }
  }, [configs, search, activeTab, selectedStatus, selectedBase, selectedTendencia, page, limitPerPage, showHidden, sortField, sortDir, inventorySegment]);

  // Fetch kits from API
  const fetchKits = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (kitsSearch.trim()) params.append('search', kitsSearch.trim());
      if (kitsActiveTab !== 'ALL') params.append('linha', prefixosDaLinha(configs, kitsActiveTab).join(','));
      if (kitsSelectedStatus !== 'ALL') params.append('status', kitsSelectedStatus);
      if (showHidden) params.append('show_hidden', 'true');
      params.append('page', kitsPage.toString());
      params.append('limit', limitPerPage.toString());
      if (kitSortField) {
        params.append('sort', kitSortField);
        params.append('order', kitSortDir);
      }

      const res = await apiFetch(`/kits?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setKits(data.items || []);
        setKitsTotalItems(data.total || 0);
        setKitsTotalPages(data.total_pages || 1);
        if (data.stats) setKitsStats(data.stats);
      } else {
        showToast("Erro ao buscar kits da API", "error");
      }
    } catch (e) {
      console.error("Error fetching kits:", e);
      showToast("Falha de conexão ao carregar kits", "error");
    } finally {
      setLoading(false);
    }
  }, [configs, kitsSearch, kitsActiveTab, kitsSelectedStatus, kitsPage, limitPerPage, showHidden, kitSortField, kitSortDir]);

  useEffect(() => {
    if (currentView === 'kits') {
      fetchKits();
    }
  }, [currentView, fetchKits]);

  // Fetch programadas from API
  const fetchProgramadas = useCallback(async () => {
    setProgramadasLoading(true);
    try {
      const params = new URLSearchParams();
      params.append('programadas_only', 'true');
      if (programadasSearch.trim()) params.append('search', programadasSearch.trim());
      if (programadasActiveTab !== 'ALL') params.append('linha', prefixosDaLinha(configs, programadasActiveTab).join(','));
      if (programadasSelectedStatus !== 'ALL') params.append('status', programadasSelectedStatus);
      params.append('page', programadasPage.toString());
      params.append('limit', limitPerPage.toString());
      if (programadasSortField) {
        params.append('sort', programadasSortField);
        params.append('order', programadasSortDir);
      }

      const res = await apiFetch(`/products?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setProgramadasProducts(data.items || []);
        setProgramadasTotalItems(data.total || 0);
        setProgramadasTotalPages(data.total_pages || 1);
      } else {
        showToast("Erro ao buscar produções programadas da API", "error");
      }
    } catch (e) {
      console.error("Error fetching programadas:", e);
      showToast("Falha de conexão ao carregar produções programadas", "error");
    } finally {
      setProgramadasLoading(false);
    }
  }, [configs, programadasSearch, programadasActiveTab, programadasSelectedStatus, programadasPage, limitPerPage, programadasSortField, programadasSortDir]);

  useEffect(() => {
    if (currentView === 'programadas') {
      fetchProgramadas();
    }
  }, [currentView, fetchProgramadas]);

  // Fetch production history from API
  const fetchHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (historySearch.trim()) params.append('search', historySearch.trim());
      if (historyActiveTab !== 'ALL') params.append('linha', prefixosDaLinha(configs, historyActiveTab).join(','));
      if (historyDateFilter) params.append('data', historyDateFilter);
      if (historySortField) {
        params.append('sort', historySortField);
        params.append('order', historySortDir);
      }

      const res = await apiFetch(`/historico?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setHistoryRecords(data || []);
      } else {
        showToast("Erro ao buscar histórico de produção", "error");
      }
    } catch (e) {
      console.error("Error fetching history:", e);
      showToast("Falha de conexão com a API", "error");
    } finally {
      setLoading(false);
    }
  }, [configs, historySearch, historyActiveTab, historyDateFilter, historySortField, historySortDir]);

  useEffect(() => {
    if (currentView === 'history') {
      fetchHistory();
    }
  }, [currentView, fetchHistory]);

  // Fetch industrial production lots (ERP) from API
  const fetchLotes = useCallback(async () => {
    setLotesLoading(true);
    try {
      const res = await apiFetch(`/producao/lotes`);
      if (res.ok) {
        const data = await res.json();
        setLotes(data || []);
      } else {
        showToast("Erro ao buscar lotes de produção (ERP)", "error");
      }
    } catch (e) {
      console.error("Error fetching lotes:", e);
      showToast("Falha de conexão com a API", "error");
    } finally {
      setLotesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentView === 'lotes' || currentView === 'calendar' || currentView === 'erros' || currentView === 'history' || lockedView === 'lotes') {
      fetchLotes();
    }
  }, [currentView, lockedView, fetchLotes]);

  const fetchSuspendedProducts = useCallback(async () => {
    setSuspendedLoading(true);
    try {
      const params = new URLSearchParams();
      params.append('suspended_only', 'true');
      if (suspendedSearch.trim()) {
        params.append('search', suspendedSearch.trim());
      }
      params.append('limit', '10000');
      
      const res = await apiFetch(`/products?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setSuspendedProducts(data.items || []);
      } else {
        showToast("Erro ao buscar produtos suspensos", "error");
      }
    } catch (e) {
      console.error("Error fetching suspended products:", e);
    } finally {
      setSuspendedLoading(false);
    }
  }, [suspendedSearch]);

  const handleUnsuspendProduct = (code) => {
    abrirPrevia({
      titulo: 'Reativar produto',
      linhas: [{ titulo: `Produto ${code}`, detalhe: 'Volta a ativo e sai da suspensão' }],
      confirmarRotulo: 'OK, reativar',
      executar: () => executarUnsuspendProduct(code),
    });
  };

  const executarUnsuspendProduct = async (code) => {
    try {
      const res = await apiFetch(`/overrides`);
      if (res.ok) {
        const overrides = await res.json();
        const existing = overrides.find(o => o.codigo === code);
        
        const updated = {
          codigo: code,
          estoque_ideal_manual: existing ? existing.estoque_ideal_manual : null,
          pedidos_manual: existing ? existing.pedidos_manual : null,
          media_manual: existing ? existing.media_manual : null,
          is_lancamento_manual: existing ? existing.is_lancamento_manual : null,
          visivel: 1, 
          observacao: existing ? existing.observacao : null,
          linha_prefix_manual: existing ? existing.linha_prefix_manual : null,
          status_produto: 'ativo', 
          categoria_produto: existing ? existing.categoria_produto : null,
          produzir_apenas_kit: existing ? existing.produzir_apenas_kit : null,
          lancamento_meta_meses: existing ? existing.lancamento_meta_meses : null,
          lancamento_data_inicio: existing ? existing.lancamento_data_inicio : null,
        };

        const saveRes = await apiFetch(`/overrides`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });

        if (saveRes.ok) {
          showToast("Produto reativado com sucesso!", "success");
          fetchSuspendedProducts();
          fetchProducts();
        } else {
          showToast("Erro ao reativar o produto.", "error");
        }
      } else {
        showToast("Erro ao ler overrides do banco.", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Erro de conexão.", "error");
    }
  };

  useEffect(() => {
    if (currentView === 'ignored_items') {
      fetchSuspendedProducts();
    }
  }, [currentView, fetchSuspendedProducts]);

  const fetchProductDetails = async (code) => {
    setDetailsDrawerActiveTab('geral');
    setDetailsDrawerLoading(true);
    setSameFormulaLoading(true);
    setSelectedProductDetails(null);
    setProductPendingOrders(null);
    setSameFormulaList([]);
    setDetailsDrawerOpen(true);
    try {
      const [detRes, pedRes, mfList] = await Promise.all([
        apiFetch(`/produtos/${encodeURIComponent(code)}/detalhes`),
        apiFetch(`/produtos/${encodeURIComponent(code)}/pedidos-pendentes`),
        carregarMesmaFormula(code),
      ]);
      if (detRes.ok) {
        const data = await detRes.json();
        setSelectedProductDetails(data);
        const defaultQty = data.producao_recomendada > 0 ? data.producao_recomendada : 100;
        setSimulatedBatchQty(defaultQty);
      } else {
        showToast("Erro ao buscar detalhes do produto", "error");
      }
      if (pedRes.ok) {
        setProductPendingOrders(await pedRes.json());
      }
      setSameFormulaList(mfList);
    } catch (e) {
      console.error("Error fetching product details:", e);
      showToast("Falha ao carregar detalhes", "error");
    } finally {
      setDetailsDrawerLoading(false);
      setSameFormulaLoading(false);
    }
  };

  const handleEnviarMesmaFormulaFila = async (item: ProdutoMesmaFormula) => {
    setEnviandoMesmaFormulaCodigo(item.codigo);
    try {
      await enviarProdutoMesmaFormulaParaFila(item);
      setSameFormulaList((prev) => prev.map((x) => (x.codigo === item.codigo ? { ...x, na_fila: true } : x)));
      showToast(`${item.descricao} adicionado à fila.`, 'success');
      fetchProducts();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Erro ao enviar à fila.', 'error');
    } finally {
      setEnviandoMesmaFormulaCodigo(null);
    }
  };

  const fetchLoteDetails = (loteNumber: string) => {
    setLoteDetailsNumber(loteNumber);
    setLoteDetailsDrawerOpen(true);
  };

  const handleLaunchProduction = async (e) => {
    if (e) e.preventDefault();
    if (!launchingProduct) return;

    const qty = parseInt(String(launchQty), 10);
    if (isNaN(qty) || qty <= 0) {
      showToast("Por favor, preencha uma quantidade válida maior que zero.", "error");
      return;
    }
    if (!launchDate) {
      showToast("Por favor, selecione uma data para a produção.", "error");
      return;
    }

    try {
      // Gather all selected similar products to produce in parallel
      const simLaunches = [];
      for (const [simCode, simInfo] of Object.entries(selectedSims)) {
        if (simInfo.checked) {
          const simProd = similarProducts.find(s => s.product.codigo === simCode);
          if (simProd) {
            simLaunches.push({
              data_producao: launchDate,
              codigo: simCode,
              quantidade: parseInt(String(simInfo.qty), 10),
              observacoes: `Lançado em conjunto com ${launchingProduct.codigo}. ${launchObs.trim() === '' ? '' : launchObs.trim()}`.trim(),
              snap_estoque: simProd.product.estoque ?? null,
              snap_producao: simProd.product.producao ?? null,
              snap_pedidos: simProd.product.pedidos_aberto ?? null,
              snap_efp: simProd.product.estoque_futuro_com_producao ?? null,
              snap_media_vendas: simProd.product.media_vendas ?? null,
              snap_duracao_meses: simProd.product.duracao_meses ?? null,
              snap_status: simProd.product.status ?? null,
              snap_status_label: simProd.product.status_label ?? null,
              snap_producao_recomendada: simProd.product.producao_recomendada ?? null,
              snap_estoque_ideal_qtd: simProd.product.estoque_ideal_qtd ?? null,
              snap_demanda_ajustada: simProd.product.demanda_ajustada ?? null,
              consume_base: false,
              base_code: null
            });
          }
        }
      }

      const res = await apiFetch(`/historico`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_producao: launchDate,
          codigo: launchingProduct.codigo,
          quantidade: qty,
          observacoes: launchObs.trim() === '' ? null : launchObs,
          snap_estoque: launchingProduct.estoque ?? null,
          snap_producao: launchingProduct.producao ?? null,
          snap_pedidos: launchingProduct.pedidos_aberto ?? null,
          snap_efp: launchingProduct.estoque_futuro_com_producao ?? null,
          snap_media_vendas: launchingProduct.media_vendas ?? null,
          snap_duracao_meses: launchingProduct.duracao_meses ?? null,
          snap_status: launchingProduct.status ?? null,
          snap_status_label: launchingProduct.status_label ?? null,
          snap_producao_recomendada: launchingProduct.producao_recomendada ?? null,
          snap_estoque_ideal_qtd: launchingProduct.estoque_ideal_qtd ?? null,
          snap_demanda_ajustada: launchingProduct.demanda_ajustada ?? null,
          consume_base: consumeBase,
          base_code: consumeBase && baseProduct ? baseProduct.codigo : null
        })
      });

      if (res.ok) {
        // Launch similar products in parallel
        let launchedSimCount = 0;
        for (const simPayload of simLaunches) {
          try {
            const simRes = await apiFetch(`/historico`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(simPayload)
            });
            if (simRes.ok) launchedSimCount++;
          } catch (err) {
            console.error(`Error launching similar product ${simPayload.codigo}:`, err);
          }
        }

        const successMsg = launchedSimCount > 0 
          ? `Produção de ${qty} un. para ${launchingProduct.codigo} e ${launchedSimCount} itens semelhantes lançados com sucesso!`
          : `Produção de ${qty} un. lançada com sucesso para ${launchingProduct.codigo}!`;

        showToast(successMsg, "success");
        setLaunchingProduct(null);
        setLaunchObs('');
        setConsumeBase(false);
        setBaseProduct(null);
        setSimilarProducts([]);
        setSelectedSims({});
        fetchProducts();
        fetchKits();
        if (currentView === 'history') {
          fetchHistory();
        }
      } else {
        const err = await res.json();
        showToast(err.error || "Erro ao lançar lote de produção", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Falha de conexão com o servidor", "error");
    }
  };

  // Estorno é escrita em 2 passos: o servidor devolve o que seria estornado e só grava com confirmar=true.
  const handleDeleteHistory = async (id) => {
    await pedirPrevia({
      url: `/historico/${id}`,
      init: { method: 'DELETE' },
      titulo: 'Estornar lote de produção',
      confirmarRotulo: 'OK, estornar',
      pedirMotivo: true,
      linhas: (d) => [{
        titulo: `${d.item?.codigo ?? 'Lote'} • ${d.item?.quantidade ?? ''} un`,
        detalhe: d.item?.baseDevolvidaKg != null ? `devolve ${d.item.baseDevolvidaKg} kg à base ${d.item.baseCode}` : undefined,
      }],
      avisos: (d) => [
        'A quantidade correspondente será subtraída do estoque em processo.',
        ...(d.item?.aviso ? [d.item.aviso] : []),
      ],
      erroPadrao: 'Erro ao excluir lote de produção',
      aoConcluir: () => {
        showToast("Lote de produção estornado com sucesso!", "success");
        fetchProducts();
        fetchKits();
        fetchHistory();
      },
    });
  };

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    setPage(1);
  };

  const gravarSettingGlobal = (chave: string, valor: number) =>
    apiFetch(`/settings/${chave}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: String(valor) }),
    });

  // Lê as settings do servidor; se ainda não existem, aproveita o valor antigo do navegador e grava no servidor.
  const carregarSettingsGlobais = async () => {
    const ler = async (chave: string): Promise<string | null> => {
      try {
        const res = await apiFetch(`/settings/${chave}`);
        if (!res.ok) return null;
        const data = await res.json();
        return typeof data?.value === 'string' ? data.value : null;
      } catch {
        return null;
      }
    };
    const guardado = (chave: string) => {
      try { return localStorage.getItem(chave); } catch { return null; }
    };
    const [dias, limite] = await Promise.all([
      (async () => resolverSettingNumerica(await ler('dias_comerciais'), guardado('diasComerciais'), DIAS_COMERCIAIS_PADRAO))(),
      (async () => resolverSettingNumerica(await ler('limit_per_page'), guardado('limitPerPage'), LIMITE_POR_PAGINA_PADRAO))(),
    ]);
    setDiasComerciais(dias.valor);
    setTempDiasComerciais(dias.valor);
    setLimitPerPage(limite.valor);
    setTempLimitPerPage(limite.valor);
    if (dias.migrar) gravarSettingGlobal('dias_comerciais', dias.valor).catch(() => {});
    if (limite.migrar) gravarSettingGlobal('limit_per_page', limite.valor).catch(() => {});
  };

  const handleSaveGlobalSettings = async (e) => {
    if (e) e.preventDefault();
    const days = parseInt(String(tempDiasComerciais), 10) || DIAS_COMERCIAIS_PADRAO;
    const limit = parseInt(String(tempLimitPerPage), 10) || LIMITE_POR_PAGINA_PADRAO;

    try {
      const respostas = await Promise.all([
        gravarSettingGlobal('dias_comerciais', days),
        gravarSettingGlobal('limit_per_page', limit),
      ]);
      if (!respostas.every(r => r.ok)) {
        showToast("Não foi possível salvar as configurações globais.", "error");
        return;
      }
    } catch {
      showToast("Falha de conexão ao salvar as configurações globais.", "error");
      return;
    }

    setDiasComerciais(days);
    setLimitPerPage(limit);
    setPage(1);
    showToast("Configurações globais salvas com sucesso!", "success");
  };

  const handleConfigChange = async (prefix, field, value) => {
    const updatedConfigs = configs.map(c => {
      if (c.linha_prefix === prefix) {
        return { ...c, [field]: parseFloat(value) || 0 };
      }
      return c;
    });
    setConfigs(updatedConfigs);

    const targetConfig = updatedConfigs.find(c => c.linha_prefix === prefix);
    if (targetConfig) {
      try {
        await apiFetch(`/configs`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(targetConfig),
        });
        fetchProducts();
      } catch (e) {
        console.error("Error saving config:", e);
      }
    }
  };

  const handleConfigToggleVisivel = async (prefix, currentVisivel) => {
    const nextVis = currentVisivel === 0 ? 1 : 0;
    const targetConfig = configs.find(c => c.linha_prefix === prefix);
    if (!targetConfig) return;

    const updatedConfig = { ...targetConfig, visivel: nextVis };
    setConfigs(prev => prev.map(c => c.linha_prefix === prefix ? updatedConfig : c));

    try {
      const res = await apiFetch(`/configs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedConfig),
      });
      if (res.ok) {
        showToast(`Linha "${targetConfig.nome_linha}" ${nextVis === 1 ? 'ativada' : 'desativada'} com sucesso!`, 'success');
        fetchProducts();
        fetchKits();
      } else {
        showToast("Erro ao atualizar status da linha", "error");
        fetchConfigs();
      }
    } catch (e) {
      console.error(e);
      showToast("Erro ao conectar com a API", "error");
      fetchConfigs();
    }
  };

  const handleConfigDelete = async (prefix) => {
    if (prefix === 'DEFAULT') {
      showToast("Não é possível excluir a linha padrão DEFAULT", "error");
      return;
    }
    abrirPrevia({
      titulo: 'Excluir linha',
      linhas: [{ titulo: `Linha "${prefix}"`, detalhe: 'Exclusão permanente' }],
      confirmarRotulo: 'OK, excluir',
      pedirMotivo: true,
      executar: async (motivo) => {
        try {
          const res = await apiFetch(`/configs/${prefix}?confirmar=true&motivo=${encodeURIComponent(motivo ?? '')}`, {
            method: 'DELETE',
          });
          if (res.ok) {
            showToast("Linha excluída com sucesso!", "success");
            fetchConfigs();
            fetchProducts();
            fetchKits();
          } else {
            const data = await res.json();
            showToast(data.error || "Erro ao excluir linha", "error");
          }
        } catch (e) {
          console.error(e);
          showToast("Erro de conexão ao excluir linha", "error");
        }
      },
    });
  };

  const handleConfigCreate = async (e) => {
    if (e) e.preventDefault();
    if (!newLinePrefix.trim() || !newLineName.trim()) {
      showToast("Por favor, preencha o prefixo e o nome da linha.", "error");
      return;
    }

    if (configs.some(c => c.linha_prefix === newLinePrefix.trim())) {
      showToast(`O prefixo "${newLinePrefix}" já está cadastrado.`, "error");
      return;
    }

    const newConfig = {
      linha_prefix: newLinePrefix.trim(),
      nome_linha: newLineName.trim(),
      estoque_ideal_mult: parseFloat(newLineIdeal) || 3.2,
      abrir_ordem_mult: parseFloat(newLineOrdem) || 1.6,
      abrir_prod_mult: parseFloat(newLineProd) || 1.2,
      fator_seguranca_z: parseFloat(newLineZ) || 0.0,
      visivel: 1,
    };

    try {
      const res = await apiFetch(`/configs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newConfig),
      });
      if (res.ok) {
        showToast("Nova linha cadastrada com sucesso!", "success");
        setShowAddLineForm(false);
        setNewLinePrefix('');
        setNewLineName('');
        setNewLineIdeal('3.2');
        setNewLineOrdem('1.6');
        setNewLineProd('1.2');
        setNewLineZ('0.0');
        fetchConfigs();
        fetchProducts();
        fetchKits();
      } else {
        const data = await res.json();
        showToast(data.error || "Erro ao cadastrar linha", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Erro de conexão ao cadastrar linha", "error");
    }
  };

  const handleSyncDatabase = async () => {
    setSyncingDb(true);
    try {
      const res = await apiFetch(`/import/sync?mode=incremental`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || "Sincronização realizada com sucesso!", "success");
        fetchProducts();
        fetchKits();
        fetchConfigs();
        fetchImportStatus();
        fetchImportHistory();
      } else {
        showToast(data.error || "Erro ao sincronizar com o banco de dados NATUM", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Erro ao conectar com a API de sincronização", "error");
    } finally {
      setSyncingDb(false);
    }
  };

  const handleFileUpload = async (event, type) => {
    const file = event.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    if (type === 'faturamento') {
      setUploadingFat(true);
    } else if (type === 'kits') {
      setUploadingKits(true);
    } else {
      setUploadingLev(true);
    }

    try {
      const endpoint = type === 'faturamento' ? 'faturamento' : type === 'kits' ? 'kits' : 'levantamento';
      const res = await apiFetch(`/import/${endpoint}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || "Importação concluída com sucesso!", "success");
        fetchProducts();
        fetchKits();
        fetchConfigs();
      } else {
        showToast(data.error || "Erro ao processar planilha ERP", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Erro ao conectar com a API de importação", "error");
    } finally {
      if (type === 'faturamento') {
        setUploadingFat(false);
      } else if (type === 'kits') {
        setUploadingKits(false);
      } else {
        setUploadingLev(false);
      }
    }
  };

  const openEditModal = (prod) => {
    setEditingProduct(prod);
    setOverrideIdeal(prod.estoque_ideal_manual !== null ? prod.estoque_ideal_manual.toString() : '');
    setOverridePedidos(prod.pedidos_manual !== null ? prod.pedidos_manual.toString() : '');
    setOverrideMedia(prod.media_manual !== null ? prod.media_manual.toString() : '');
    
    if (prod.is_lancamento_manual === 1) {
      setOverrideLaunch('LAUNCH');
    } else if (prod.is_lancamento_manual === 0) {
      setOverrideLaunch('REGULAR');
    } else {
      setOverrideLaunch('AUTO');
    }

    if (prod.visivel === 0) {
      setOverrideVisible('HIDDEN');
    } else {
      setOverrideVisible('VISIBLE');
    }

    setOverrideLine(prod.linha_prefix_manual !== null ? prod.linha_prefix_manual : 'AUTO');
    setOverrideObs(prod.observacao !== null ? prod.observacao : '');
    setOverrideApenasKit(prod.produzir_apenas_kit !== null ? prod.produzir_apenas_kit : 0);
    setOverrideIsProgramada(prod.is_producao_programada === 1 ? 1 : 0);
    setOverrideProgramadaDisparo(prod.producao_programada_disparo !== null && prod.producao_programada_disparo !== undefined ? prod.producao_programada_disparo.toString() : '');
    setOverrideProgramadaObjetivo(prod.producao_programada_objetivo !== null && prod.producao_programada_objetivo !== undefined ? prod.producao_programada_objetivo.toString() : '');
    setOverrideLancamentoGatilho(prod.lancamento_gatilho != null ? String(prod.lancamento_gatilho) : '');
    setOverrideLancamentoMaximo(prod.lancamento_estoque_maximo != null ? String(prod.lancamento_estoque_maximo) : '');
    setOverrideDataFixo(prod.lancamento_data_inicio ? String(prod.lancamento_data_inicio).slice(0, 10) : '');
    setOverrideFamilia(prod.familia_produto || '');
    setOverrideProcessoTermico(prod.processo_termico === 'quente' || prod.processo_termico === 'frio' ? prod.processo_termico : '');
    const triBool = (v: any) => (v === true ? 'sim' : v === false ? 'nao' : '');
    setOverridePermiteBombona(triBool(prod.permite_bombona));
    setOverrideExclusivoNoDia(triBool(prod.exclusivo_no_dia));
    setOverrideDiasEnvase(prod.dias_ate_envase != null ? String(prod.dias_ate_envase) : '');
    setOverrideProducaoMinimaKg(prod.producao_minima_kg != null ? String(prod.producao_minima_kg) : '');
    setOverrideRotulagem(prod.rotulagem_manual === true ? 'manual' : prod.rotulagem_manual === false ? 'maquina' : '');
  };

  const handleSaveOverrides = async () => {
    if (!editingProduct) return;

    const isProg = overrideIsProgramada === 1 || 
      (overrideProgramadaDisparo.trim() !== '' && parseInt(overrideProgramadaDisparo, 10) > 0) ||
      (overrideProgramadaObjetivo.trim() !== '' && parseInt(overrideProgramadaObjetivo, 10) > 0);

    const payload = {
      codigo: editingProduct.codigo,
      estoque_ideal_manual: overrideIdeal.trim() === '' ? null : parseInt(overrideIdeal, 10) || 0,
      pedidos_manual: overridePedidos.trim() === '' ? null : parseInt(overridePedidos, 10) || 0,
      media_manual: overrideMedia.trim() === '' ? null : parseFloat(overrideMedia) || 0.0,
      is_lancamento_manual: overrideLaunch === 'AUTO' ? null : overrideLaunch === 'LAUNCH' ? 1 : 0,
      visivel: overrideVisible === 'HIDDEN' ? 0 : 1,
      linha_prefix_manual: overrideLine === 'AUTO' ? null : overrideLine,
      observacao: overrideObs.trim() === '' ? null : overrideObs,
      produzir_apenas_kit: overrideApenasKit,
      is_producao_programada: isProg ? 1 : 0,
      producao_programada_disparo: isProg && overrideProgramadaDisparo.trim() !== '' ? parseInt(overrideProgramadaDisparo, 10) || 0 : null,
      producao_programada_objetivo: isProg && overrideProgramadaObjetivo.trim() !== '' ? parseInt(overrideProgramadaObjetivo, 10) || 0 : null,
      lancamento_gatilho: overrideLancamentoGatilho.trim() === '' ? null : parseInt(overrideLancamentoGatilho, 10) || 0,
      lancamento_estoque_maximo: overrideLancamentoMaximo.trim() === '' ? null : parseInt(overrideLancamentoMaximo, 10) || 0,
      lancamento_data_inicio: overrideDataFixo.trim() === '' ? null : overrideDataFixo.trim(),
      familia_produto: overrideFamilia.trim() === '' ? '-' : overrideFamilia.trim(),
      producao_minima_kg: overrideProducaoMinimaKg.trim() === '' ? null : Math.max(0, parseFloat(overrideProducaoMinimaKg.replace(',', '.')) || 0),
      rotulagem_manual: overrideRotulagem === '' ? null : overrideRotulagem === 'manual',
    };

    // Regras de reator: dono é a Produção, ação própria (2 passos; salvar na tela é a confirmação) com auditoria.
    const regrasReator = {
      codigo: editingProduct.codigo,
      processo_termico: overrideProcessoTermico === '' ? null : overrideProcessoTermico,
      permite_bombona: overridePermiteBombona === '' ? null : overridePermiteBombona === 'sim',
      exclusivo_no_dia: overrideExclusivoNoDia === '' ? null : overrideExclusivoNoDia === 'sim',
      dias_ate_envase: overrideDiasEnvase.trim() === '' ? null : Math.max(0, parseInt(overrideDiasEnvase, 10) || 0),
    };

    try {
      const resRegras = await apiFetch(`/producao/produtos/regras-reator?confirmar=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(regrasReator),
      });
      if (!resRegras.ok) {
        const err = await resRegras.json().catch(() => ({}));
        showToast(err?.error || 'Erro ao salvar as regras de reator', 'error');
        return;
      }
      const res = await apiFetch(`/overrides`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        showToast(
          isProg 
            ? `Produto ${editingProduct.codigo} configurado na Produção Programada!` 
            : `Overrides salvos para ${editingProduct.codigo}`, 
          "success"
        );
        setEditingProduct(null);
        setLancamentosTick((n) => n + 1);
        fetchProducts();
        fetchProgramadas();
        fetchSuspendedProducts();
      } else {
        showToast("Erro ao salvar overrides manuais", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Falha de conexão com a API", "error");
    }
  };

  const fetchAllProducts = async () => {
    try {
      const res = await apiFetch(`/products?limit=9999&show_hidden=true`);
      if (res.ok) {
        const data = await res.json();
        setAllProducts(data.items || []);
      }
    } catch (e) {
      console.error("Error fetching all products:", e);
    }
  };

  const fetchColoracoes = async () => {
    try {
      const res = await apiFetch(`/products?status=coloracao&limit=9999&show_hidden=true`);
      if (res.ok) {
        const data = await res.json();
        setColoracoes(data.items || []);
      }
    } catch (e) {
      console.error("Error fetching coloracoes:", e);
    }
  };

  const handleBulkApply = async (e) => {
    if (e) e.preventDefault();
    if (bulkSelected.length === 0) {
      showToast("Selecione pelo menos um produto na lista para aplicar a ação.", "error");
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch(`/overrides/bulk?confirmar=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigos: bulkSelected,
          action: bulkAction,
          value_str: bulkValueStr.trim() === '' ? null : bulkValueStr
        })
      });

      if (res.ok) {
        showToast(`Ação aplicada com sucesso a ${bulkSelected.length} produtos!`, "success");
        setBulkSelected([]);
        setBulkValueStr('');
        fetchProducts();
        fetchAllProducts();
      } else {
        const err = await res.json();
        showToast(err.error || "Erro ao aplicar ações em lote", "error");
      }
    } catch (e) {
      console.error("Error in bulk overrides:", e);
      showToast("Falha de conexão com a API", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchConfigs();
    fetchAllProducts();
    fetchColoracoes();
    fetchImportStatus();
    fetchImportHistory();
    fetchWatchConfig();
    fetchKitComposicao();
    carregarSettingsGlobais();
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // Ordem original das linhas; só as sublinhas saem do lugar e vão para logo abaixo da principal.
  const linhasVisiveisAgrupadas = sublinhasSobPrincipal(configs.filter(c => c.visivel !== 0));

  const tabOptions = [
    { id: 'ALL', name: 'Todos' },
    ...(configs.length > 0
      ? linhasVisiveisAgrupadas.map(c => {
          const sub = rotuloLinha(configs, c.linha_prefix).includes(' › ');
          // Dentro do agrupamento a sublinha mostra só o próprio nome, recuada sob a principal.
          return { id: c.linha_prefix, name: c.nome_linha, sub };
        })
      : [
          { id: '1', name: 'Natum' },
          { id: '2', name: 'Hair Extrattus' },
          { id: '10', name: 'Liss Shine' },
          { id: '14', name: 'Perfect Curls' },
          { id: '3', name: 'Pierre Capelli' },
          { id: '5', name: 'Bio Ozônio' },
          { id: '70', name: 'Vita Brasil' },
          { id: 'DEFAULT', name: 'Outros' },
        ])
  ];

  const gerenciamentoSidebarItems = [
    { id: 'inventory', label: 'Demandas de Produção', icon: Table },
    { id: 'previsao_rotulagem', label: 'Previsão / Rotulagem', icon: Tag },
    { id: 'kits', label: 'Central de Kits', icon: Package },
    { id: 'bases', label: 'Bases (Granel)', icon: Scale },
    { id: 'history', label: 'Histórico de Lotes', icon: History },
    { id: 'ignored_items', label: 'Produtos Suspensos', icon: EyeOff },
  ];

  const sidebarItems =
    lockedView === 'bases'
      ? [{ id: 'bases', label: 'Gestão de Bases', icon: Database }]
      : gerenciamentoSidebarItems;

  const layoutActiveTab = currentView;

  const handleLayoutTabChange = (tabId) => {
    if (tabId === 'inventory') {
      setCurrentView('inventory');
      setSelectedStatus('ALL');
      setPage(1);
    } else if (tabId === 'lancamentos') {
      setCurrentView('lancamentos');
    } else if (tabId === 'programadas') {
      setCurrentView('programadas');
      setProgramadasActiveTab('ALL');
      setProgramadasSearch('');
      setProgramadasSelectedStatus('ALL');
      setProgramadasPage(1);
      fetchProgramadas();
    } else if (tabId === 'acompanhamento') {
      setCurrentView('acompanhamento');
    } else if (tabId === 'calendar') {
      setCurrentView('calendar');
      fetchLotes();
    } else if (tabId === 'lotes') {
      setCurrentView('lotes');
      setSelectedLoteStatus('ALL');
      fetchLotes();
    } else if (tabId === 'erros') {
      setCurrentView('erros');
      setSelectedLoteStatus('ERR_ANY_ERROR');
      fetchLotes();
    } else if (tabId === 'kits') {
      setCurrentView('kits');
      setKitsActiveTab('ALL');
      setKitsSearch('');
      setKitsSelectedStatus('ALL');
      setKitsPage(1);
      fetchKits();
    } else if (tabId === 'history') {
      setCurrentView('history');
      fetchLotes();
      fetchHistory();
    } else if (tabId === 'ignored_items') {
      setCurrentView('ignored_items');
      fetchSuspendedProducts();
    } else if (tabId === 'settings') {
      setCurrentView('settings');
      fetchKitComposicao();
    } else {
      setCurrentView(tabId);
    }
  };

  const verificacaoPcp = useVerificacaoPcp();
  const [verificacaoPcpAberta, setVerificacaoPcpAberta] = useState(false);

  const headerActions = (
    <BotaoVerificacaoPcp
      total={verificacaoPcp.dados?.totalItensComPendencia ?? 0}
      onClick={() => setVerificacaoPcpAberta(true)}
    />
  );

  return (
    <AppLayout
      moduleTitle={
        lockedView === 'bases'
          ? 'Gestão de Bases'
          : lockedView === 'lotes'
            ? 'Lotes de Produção'
            : 'Natum Produção'
      }
      onBackToHub={onBackToHub}
      sidebarItems={sidebarItems}
      activeTab={layoutActiveTab}
      onTabChange={handleLayoutTabChange}
      headerActions={headerActions}
    >
          
          {/* VIEW: STOCK & ALERTS */}
          {currentView === 'inventory' && (
            <>
              <div className="md:hidden mb-2 flex justify-end">
                <BotaoVerificacaoPcp
                  total={verificacaoPcp.dados?.totalItensComPendencia ?? 0}
                  onClick={() => setVerificacaoPcpAberta(true)}
                />
              </div>
              <InventoryTab
              onShowDetails={fetchProductDetails}
              products={products}
              allProducts={allProducts}
              configs={configs}
              bases={bases}
              activeTab={activeTab}
              handleTabChange={handleTabChange}
              search={search}
              setSearch={setSearch}
              selectedStatus={selectedStatus}
              setSelectedStatus={setSelectedStatus}
              selectedBase={selectedBase}
              setSelectedBase={setSelectedBase}
              selectedTendencia={selectedTendencia}
              setSelectedTendencia={setSelectedTendencia}
              showHidden={showHidden}
              setShowHidden={setShowHidden}
              page={page}
              setPage={setPage}
              totalPages={totalPages}
              totalItems={totalItems}
              limitPerPage={limitPerPage}
              diasComerciais={diasComerciais}
              sortField={sortField}
              setSortField={setSortField}
              sortDir={sortDir}
              setSortDir={setSortDir}
              segment={inventorySegment}
              onSegmentChange={(seg: any) => {
                setInventorySegment(seg);
                setPage(1);
              }}
              segmentCounts={inventorySegmentCounts}
              onLaunchProduct={(p) => {
                setLaunchingProduct(p);
                setLaunchQty(p.producao_recomendada > 0 ? p.producao_recomendada : 100);
                const today = new Date();
                const yyyy = today.getFullYear();
                const mm = String(today.getMonth() + 1).padStart(2, '0');
                const dd = String(today.getDate()).padStart(2, '0');
                setLaunchDate(`${yyyy}-${mm}-${dd}`);
              }}
              onEditOverrides={openEditModal}
              onRefresh={fetchProducts}
              loading={loading}
              tabOptions={tabOptions}
              toggleSort={toggleSort}
              SortIcon={SortIcon}
              onToggleApenasKit={handleToggleComponentApenasKit}
            />
            </>
          )}

          {currentView === 'lancamentos' && (
            <ProducoesFixasTab
              tabOptions={tabOptions}
              configs={configs}
              reloadToken={lancamentosTick}
              onEditOverrides={openEditModal}
              onShowDetails={fetchProductDetails}
            />
          )}

          {/* VIEW: PRODUÇÕES PROGRAMADAS */}
          {currentView === 'programadas' && (
            <ProgramadasTab
              products={programadasProducts}
              configs={configs}
              bases={bases}
              activeTab={programadasActiveTab}
              handleTabChange={(t) => { setProgramadasActiveTab(t); setProgramadasPage(1); }}
              search={programadasSearch}
              setSearch={setProgramadasSearch}
              selectedStatus={programadasSelectedStatus}
              setSelectedStatus={setProgramadasSelectedStatus}
              page={programadasPage}
              setPage={setProgramadasPage}
              totalPages={programadasTotalPages}
              totalItems={programadasTotalItems}
              limitPerPage={limitPerPage}
              diasComerciais={diasComerciais}
              sortField={programadasSortField}
              setSortField={setProgramadasSortField}
              sortDir={programadasSortDir}
              setSortDir={setProgramadasSortDir}
              onEditOverrides={openEditModal}
              onRefresh={fetchProgramadas}
              loading={programadasLoading}
              tabOptions={tabOptions}
              toggleSort={toggleSort}
              SortIcon={SortIcon}
              onShowDetails={fetchProductDetails}
            />
          )}

          {/* VIEW: BASES MANAGEMENT */}
          {currentView === 'bases' && (
            <BasesTab
              configs={configs}
              tabOptions={tabOptions}
              onLaunchProduct={(p) => {
                setLaunchingProduct(p);
                setLaunchQty(p.producao_recomendada > 0 ? p.producao_recomendada : 100);
                const today = new Date();
                const yyyy = today.getFullYear();
                const mm = String(today.getMonth() + 1).padStart(2, '0');
                const dd = String(today.getDate()).padStart(2, '0');
                setLaunchDate(`${yyyy}-${mm}-${dd}`);
              }}
              onEditOverrides={openEditModal}
              onShowDetails={fetchProductDetails}
              onRefresh={fetchProducts}
            />
          )}

          {/* VIEW: PREVISÃO DE PRODUÇÃO E ROTULAGEM */}
          {currentView === 'previsao_rotulagem' && (
            <PrevisaoRotulagemTab
              configs={configs}
              tabOptions={tabOptions}
              bases={bases}
              SortIcon={SortIcon}
              reloadKey={rotulagemVersion}
              onShowDetails={fetchProductDetails}
              podeEditar={canEdit(getAuthUser(), 'producao') || canEdit(getAuthUser(), 'planejamento_producao')}
            />
          )}

          {/* VIEW: KITS MANAGEMENT */}
          {currentView === 'kits' && (
            <KitsTab
              onEditOverrides={openEditModal}
              onRefresh={fetchKits}
              loading={loading}
              tabOptions={tabOptions}
              onOpenComposition={handleOpenKitComposition}
              onToggleApenasKit={handleToggleComponentApenasKit}
              onShowDetails={fetchProductDetails}
              onAbrirKits={onAbrirKits}
            />
          )}

          {/* VIEW: PRODUCTION HISTORY (UNIFIED LOTES TAB) */}
          {currentView === 'history' && (
            <LotesTab
              lotes={lotes}
              onRefresh={fetchLotes}
              loading={lotesLoading}
              onOpenDetails={fetchLoteDetails}
              selectedStatus="ALL"
              setSelectedStatus={setSelectedLoteStatus}
            />
          )}

          {/* VIEW: CALENDÁRIO DE PRODUÇÃO */}
          {currentView === 'calendar' && (
            <LotesCalendarTab
              lotes={lotes}
              onRefresh={fetchLotes}
              loading={lotesLoading}
              onOpenDetails={fetchLoteDetails}
            />
          )}

          {/* VIEW: LOTES DE PRODUÇÃO (ERP) */}
          {currentView === 'lotes' && (
            <LotesTab 
              lotes={lotes} 
              onRefresh={fetchLotes} 
              loading={lotesLoading} 
              onOpenDetails={fetchLoteDetails}
              selectedStatus="ALL"
              setSelectedStatus={setSelectedLoteStatus}
            />
          )}

          {/* VIEW: ERROS DE ESTOQUE */}
          {currentView === 'erros' && (
            <LotesTab 
              lotes={lotes} 
              onRefresh={fetchLotes} 
              loading={lotesLoading} 
              onOpenDetails={fetchLoteDetails}
              selectedStatus="ERR_ANY_ERROR"
              setSelectedStatus={setSelectedLoteStatus}
            />
          )}

          {/* VIEW: IGNORED ITEMS (PRODUTOS SUSPENSOS) */}
          {currentView === 'ignored_items' && (
            <div className="view-container animate-in fade-in duration-200 space-y-4">
              {/* Top Summary & Search Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-100 p-2 rounded-xl border border-zinc-200">
                <div className="flex items-center gap-2 px-2">
                  <EyeOff size={15} className="text-zinc-600" />
                  <span className="text-xs font-extrabold text-zinc-900 uppercase tracking-wider">
                    Produtos Suspensos, Ocultos ou Descontinuados
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-zinc-900 text-white">
                    {suspendedProducts.length}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                    <input
                      type="text"
                      placeholder="Buscar por código ou descrição..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900 w-64"
                      value={suspendedSearch}
                      onChange={(e) => setSuspendedSearch(e.target.value)}
                    />
                  </div>
                  <button
                    className="p-1.5 rounded-lg bg-white hover:bg-zinc-50 border border-zinc-300 text-zinc-700 cursor-pointer"
                    onClick={fetchSuspendedProducts}
                    title="Recarregar produtos suspensos"
                  >
                    <RefreshCw size={14} className={suspendedLoading ? 'animate-spin' : ''} />
                  </button>
                </div>
              </div>

              {/* HSL Zinc Table Card */}
              <div className="bg-white rounded-xl border border-zinc-200 shadow-xs overflow-hidden flex flex-col w-full text-xs">
                {suspendedLoading ? (
                  <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
                    <RefreshCw className="animate-spin" size={28} />
                    <span className="font-medium">Carregando produtos suspensos...</span>
                  </div>
                ) : suspendedProducts.length === 0 ? (
                  <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
                    <HelpCircle size={40} className="opacity-40" />
                    <span className="font-medium">Nenhum produto suspenso ou oculto encontrado.</span>
                  </div>
                ) : (
                  <div className="overflow-x-auto w-full">
                    <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                      <thead className="bg-zinc-50 border-b border-zinc-200">
                        <tr>
                          <th className="px-4 py-3 font-bold text-zinc-700 uppercase tracking-wider text-[10px]" style={{ width: '12%' }}>REF</th>
                          <th className="px-4 py-3 font-bold text-zinc-700 uppercase tracking-wider text-[10px]" style={{ width: '42%' }}>Descrição</th>
                          <th className="px-4 py-3 font-bold text-zinc-700 uppercase tracking-wider text-[10px]" style={{ width: '16%' }}>Linha</th>
                          <th className="px-4 py-3 font-bold text-zinc-700 uppercase tracking-wider text-[10px] text-right" style={{ width: '10%' }}>Estoque</th>
                          <th className="px-4 py-3 font-bold text-zinc-700 uppercase tracking-wider text-[10px]" style={{ width: '10%' }}>Status</th>
                          <th className="px-4 py-3 font-bold text-zinc-700 uppercase tracking-wider text-[10px] text-center" style={{ width: '10%' }}>Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {suspendedProducts.map((p) => {
                          const statusStr = p.visivel === 0 && (!p.status_produto || p.status_produto === 'ativo')
                            ? 'oculto manual'
                            : (p.status_produto || 'suspenso');
                          return (
                            <tr
                              key={p.codigo}
                              className="hover:bg-zinc-50/70 transition-colors cursor-pointer"
                              onClick={() => fetchProductDetails(p.codigo)}
                            >
                              <td className="px-4 py-2.5 font-mono font-bold text-zinc-800 hover:underline">
                                {p.codigo}
                              </td>
                              <td className="px-4 py-2.5 font-semibold text-zinc-900 hover:underline">
                                {p.descricao}
                                {p.observacao && (
                                  <div className="text-[10px] text-zinc-500 font-normal mt-0.5">
                                    Obs: {p.observacao}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-zinc-600 font-medium">
                                <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[10px] font-semibold">
                                  {p.nome_linha}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono font-bold text-zinc-700">
                                {p.estoque ?? 0} un
                              </td>
                              <td className="px-4 py-2.5">
                                <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-full text-[10px] font-bold uppercase">
                                  {statusStr}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(p)}
                                    className="px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[10px] font-bold transition-colors cursor-pointer"
                                    title="Editar regras do produto"
                                  >
                                    Regras
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUnsuspendProduct(p.codigo)}
                                    className="px-2.5 py-1 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg text-[10px] font-bold shadow-2xs cursor-pointer transition-all"
                                  >
                                    Reativar
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW: SETTINGS */}
          {currentView === 'settings' && (
            <SettingsTab
              diasComerciais={diasComerciais}
              limitPerPage={limitPerPage}
              tempDiasComerciais={tempDiasComerciais}
              setTempDiasComerciais={setTempDiasComerciais}
              tempLimitPerPage={tempLimitPerPage}
              setTempLimitPerPage={setTempLimitPerPage}
              onSaveGlobalSettings={handleSaveGlobalSettings}
              allProducts={allProducts}
              recalcProd={recalcProd}
              setRecalcProd={setRecalcProd}
              recalcIng={recalcIng}
              setRecalcIng={setRecalcIng}
              recalcIngredients={recalcIngredients}
              recalcPreview={recalcPreview}
              setRecalcPreview={setRecalcPreview}
              recalcLoading={recalcLoading}
              onPreviewRecalc={handlePreviewRecalc}
              onApplyRecalc={handleApplyRecalc}
            />
          )}


      {/* Canonical Drawer for Manual Overrides & Regimes */}
      <Drawer
        isOpen={Boolean(editingProduct)}
        onClose={() => setEditingProduct(null)}
        badge="Regras & Parâmetros PCP"
        title={editingProduct ? editingProduct.descricao : ''}
        subtitle={editingProduct ? `REF: ${editingProduct.codigo} · Linha: ${editingProduct.nome_linha || '—'}` : ''}
        size="md"
        footer={
          <>
            <button
              type="button"
              className="px-4 py-2 rounded-lg bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-300 text-xs font-bold transition-colors cursor-pointer"
              onClick={() => setEditingProduct(null)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
              onClick={handleSaveOverrides}
            >
              Salvar Alterações
            </button>
          </>
        }
      >
        {editingProduct && (
          <div className="space-y-5 text-xs">
            {/* Resumo Rápido de Estoque */}
            <div className="grid grid-cols-3 gap-2.5 bg-zinc-50 p-3.5 rounded-xl border border-zinc-200">
              <div>
                <span className="text-[10px] font-bold uppercase text-zinc-400 block">Estoque Físico</span>
                <span className="font-mono font-extrabold text-sm text-zinc-900">{editingProduct.estoque} un</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-zinc-400 block">Em Produção</span>
                <span className="font-mono font-extrabold text-sm text-zinc-900">{editingProduct.producao} un</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-zinc-400 block">Pedidos Aberto</span>
                <span className="font-mono font-extrabold text-sm text-zinc-900">{editingProduct.pedidos_aberto} un</span>
              </div>
            </div>

            {/* Bloco 1: Sobrescritas Manuais de Cálculo */}
            <div className="space-y-3 bg-white p-4 rounded-xl border border-zinc-200">
              <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider border-b border-zinc-100 pb-2">
                1. Ajustes Manuais de Demanda e Estoque
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Pedidos Manual (un)
                  </label>
                  <input
                    type="number"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder={`ERP: ${editingProduct.pedidos_aberto}`}
                    value={overridePedidos}
                    onChange={(e) => setOverridePedidos(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Média Vendas/Mês
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder={`ERP: ${editingProduct.media_vendas?.toFixed(1) || 0}`}
                    value={overrideMedia}
                    onChange={(e) => setOverrideMedia(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Estoque Ideal Fixo
                  </label>
                  <input
                    type="number"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder={`Auto: ${editingProduct.estoque_ideal_qtd?.toFixed(0) || 0}`}
                    value={overrideIdeal}
                    onChange={(e) => setOverrideIdeal(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Bloco 2: Regime Fixo / Metas */}
            <div className="space-y-3 bg-white p-4 rounded-xl border border-zinc-200">
              <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
                <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider">
                  2. Regime de Produção Fixa / Metas
                </h4>
                <select
                  className="px-2 py-1 text-[11px] font-semibold border border-zinc-300 rounded-lg bg-zinc-50 text-zinc-900"
                  value={overrideLaunch}
                  onChange={(e) => setOverrideLaunch(e.target.value)}
                >
                  <option value="AUTO">Automático</option>
                  <option value="LAUNCH">Ativar Fixa / Meta</option>
                  <option value="REGULAR">Linha Regular</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Gatilho Mínimo (un)
                  </label>
                  <input
                    type="number"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder="Estoque mínimo p/ disparo"
                    value={overrideLancamentoGatilho}
                    onChange={(e) => setOverrideLancamentoGatilho(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Estoque Máximo / Teto (un)
                  </label>
                  <input
                    type="number"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder="Teto de recomposição"
                    value={overrideLancamentoMaximo}
                    onChange={(e) => setOverrideLancamentoMaximo(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Em Estoque Fixo Desde
                  </label>
                  <input
                    type="date"
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    value={overrideDataFixo}
                    onChange={(e) => setOverrideDataFixo(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Família Comercial
                  </label>
                  <input
                    type="text"
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder="Cachos, Mandioca, Cronograma…"
                    value={overrideFamilia}
                    onChange={(e) => setOverrideFamilia(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Bloco 3: Regime de Produção Programada */}
            <div className="space-y-3 bg-zinc-50 p-4 rounded-xl border border-zinc-200">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={overrideIsProgramada === 1}
                  onChange={(e) => setOverrideIsProgramada(e.target.checked ? 1 : 0)}
                  className="w-4 h-4 rounded border-zinc-300"
                />
                <span className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider">
                  3. Habilitar Produção Programada (Gatilho e Lote Objetivo)
                </span>
              </label>
              <p className="text-[11px] text-zinc-500">
                Quando habilitado, o item é acompanhado na pílula <strong>Programadas</strong> e dispara lote fixo quando EFP ≤ Gatilho.
              </p>

              {overrideIsProgramada === 1 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-200">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                      Estoque de Disparo (Gatilho)
                    </label>
                    <input
                      type="number"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                      placeholder="Ex: 500"
                      value={overrideProgramadaDisparo}
                      onChange={(e) => setOverrideProgramadaDisparo(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                      Quantidade Objetivo (Lote)
                    </label>
                    <input
                      type="number"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                      placeholder="Ex: 1000"
                      value={overrideProgramadaObjetivo}
                      onChange={(e) => setOverrideProgramadaObjetivo(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Processo e planejamento (regras por produto; vazio = automático) */}
            <div className="space-y-3 bg-white p-4 rounded-xl border border-zinc-200">
              <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider border-b border-zinc-100 pb-2">
                Processo e planejamento
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">Processo térmico</label>
                  <select
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg bg-white text-zinc-900"
                    value={overrideProcessoTermico}
                    onChange={(e) => setOverrideProcessoTermico(e.target.value)}
                  >
                    <option value="">Automático</option>
                    <option value="quente">Quente</option>
                    <option value="frio">Frio</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">Permite bombona</label>
                  <select
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg bg-white text-zinc-900"
                    value={overridePermiteBombona}
                    onChange={(e) => setOverridePermiteBombona(e.target.value)}
                  >
                    <option value="">Automático</option>
                    <option value="sim">Sim</option>
                    <option value="nao">Não</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">Exclusivo no dia</label>
                  <select
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg bg-white text-zinc-900"
                    value={overrideExclusivoNoDia}
                    onChange={(e) => setOverrideExclusivoNoDia(e.target.value)}
                  >
                    <option value="">Automático</option>
                    <option value="sim">Sim</option>
                    <option value="nao">Não</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">Dias até o envase</label>
                  <input
                    type="number"
                    min={0}
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder="Não definido"
                    value={overrideDiasEnvase}
                    onChange={(e) => setOverrideDiasEnvase(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">Produção mínima (kg)</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                    placeholder="Não definido"
                    value={overrideProducaoMinimaKg}
                    onChange={(e) => setOverrideProducaoMinimaKg(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Bloco 4: Linha, Visibilidade / Suspensão, Kit e Observações */}
            <div className="space-y-3 bg-white p-4 rounded-xl border border-zinc-200">
              <h4 className="font-extrabold text-xs text-zinc-900 uppercase tracking-wider border-b border-zinc-100 pb-2">
                4. Classificação, Kits e Visibilidade
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Linha de Produto (Prefixo)
                  </label>
                  <select
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg bg-white text-zinc-900"
                    value={overrideLine}
                    onChange={(e) => setOverrideLine(e.target.value)}
                  >
                    <option value="AUTO">Automático pelo código</option>
                    {configs.map((c) => (
                      <option key={c.linha_prefix} value={c.linha_prefix}>
                        {c.nome_linha} ({c.linha_prefix})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Visibilidade / Suspensão
                  </label>
                  <select
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg bg-white text-zinc-900"
                    value={overrideVisible}
                    onChange={(e) => setOverrideVisible(e.target.value)}
                  >
                    <option value="VISIBLE">Ativo / Visível nas Demandas</option>
                    <option value="HIDDEN">Suspenso / Oculto (Enviar p/ Suspensos)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                    Rotulagem
                  </label>
                  <select
                    className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg bg-white text-zinc-900"
                    value={overrideRotulagem}
                    onChange={(e) => setOverrideRotulagem(e.target.value as '' | 'manual' | 'maquina')}
                  >
                    <option value="">A definir</option>
                    <option value="manual">Manual</option>
                    <option value="maquina">Máquina</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={overrideApenasKit === 1}
                  onChange={(e) => setOverrideApenasKit(e.target.checked ? 1 : 0)}
                  className="w-4 h-4 rounded border-zinc-300"
                />
                <span className="text-xs font-semibold text-zinc-800">
                  Produzir somente quando houver demanda no Kit (Somente Kit)
                </span>
              </label>

              <div className="pt-1">
                <label className="block text-[10px] font-bold uppercase text-zinc-600 mb-1">
                  Observação Operacional do PCP
                </label>
                <textarea
                  className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded-lg text-zinc-900 focus:outline-none focus:border-zinc-900"
                  placeholder="Ex: produzir somente sob encomenda/pedido..."
                  value={overrideObs}
                  onChange={(e) => setOverrideObs(e.target.value)}
                  rows={2}
                />
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* Launch Production Modal */}
      {launchingProduct && (
        <div className="modal-backdrop">
          <div className="modal-content text-left" style={{ maxWidth: '580px' }}>
            <div className="modal-header">
              <h3>Registrar Lote de Produção</h3>
              <button className="action-btn cursor-pointer" onClick={() => setLaunchingProduct(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <p className="modal-subtitle">
                Defina a data, a quantidade e uma observação opcional para este lote de produção. A quantidade será adicionada automaticamente ao estoque em processo do produto.
              </p>
              
              <div className="modal-info-box">
                <div className="modal-info-title">
                  <strong>{launchingProduct.codigo}  {launchingProduct.descricao}</strong>
                  <div className="modal-info-sub">
                    Estoque atual: {launchingProduct.estoque} | Em Produção: {launchingProduct.producao} | Sugestão: {launchingProduct.producao_recomendada > 0 ? `${launchingProduct.producao_recomendada} un` : 'Nenhuma'}
                  </div>
                </div>
              </div>

              <div className="form-group">
                <label>Data da Produção</label>
                <input 
                  type="date" 
                  className="form-control text-zinc-900" 
                  value={launchDate}
                  onChange={(e) => setLaunchDate(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ marginTop: '0.75rem' }}>
                <label>Quantidade a Produzir (Unidades)</label>
                <input 
                  type="number" 
                  className="form-control text-zinc-900 font-bold" 
                  placeholder="Ex: 150"
                  value={launchQty}
                  onChange={(e) => setLaunchQty(e.target.value)}
                  min="1"
                />
              </div>

              {/* Base Control Section */}
              {launchingProduct.base && (
                <div className="form-group" style={{ marginTop: '0.75rem', padding: '0.75rem', backgroundColor: 'hsl(var(--muted-hsl) / 0.3)', borderRadius: '0.5rem', border: '1px solid hsl(var(--border-hsl))' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontWeight: '600' }}>
                    <input 
                      type="checkbox" 
                      checked={consumeBase} 
                      onChange={(e) => setConsumeBase(e.target.checked)} 
                      disabled={!baseProduct || baseProduct.estoque <= 0}
                    />
                    <span>Consumir base do estoque</span>
                  </label>
                  <div style={{ fontSize: '0.75rem', color: 'hsl(var(--text-secondary-hsl))', marginTop: '4px', marginLeft: '1.25rem' }}>
                    {baseProduct ? (
                      <>
                        Utiliza a base: <strong>{baseProduct.descricao} ({baseProduct.codigo})</strong><br />
                        Estoque atual da base: <strong style={{ color: baseProduct.estoque > 0 ? 'hsl(var(--success-hsl))' : 'hsl(var(--danger-hsl))' }}>{baseProduct.estoque} unidades</strong>
                        {baseProduct.estoque <= 0 && <span style={{ color: 'rgb(244 63 94)', display: 'block', marginTop: '2px' }}>⚠️ Estoque de base insuficiente para consumo.</span>}
                      </>
                    ) : (
                      <span style={{ color: 'rgb(245 158 11)' }}>
                        ⚠️ Base "{launchingProduct.base}" não encontrada no cadastro de produtos ativos.
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="form-group" style={{ marginTop: '0.75rem' }}>
                <label>Observações (Opcional)</label>
                <textarea 
                  className="form-control text-zinc-900" 
                  placeholder="Ex: Lote A1 - Produção sob encomenda, pedido #4521..."
                  value={launchObs}
                  onChange={(e) => setLaunchObs(e.target.value)}
                  rows={2}
                  style={{ resize: 'vertical', minHeight: '60px' }}
                />
              </div>

              {/* Similar Formulation Products Section */}
              {similarLoading ? (
                <div style={{ padding: '1rem', textAlign: 'center', fontSize: '0.75rem', color: 'hsl(var(--text-secondary-hsl))' }}>
                  <RefreshCw className="animate-spin inline-block mr-1" size={12} />
                  <span>Buscando produtos com formulação semelhante...</span>
                </div>
              ) : similarProducts.length > 0 ? (
                <div className="form-group" style={{ marginTop: '1rem' }}>
                  <label className="font-semibold" style={{ fontSize: '0.85rem' }}>Produtos com Formulação Semelhante (Setup Otimizado)</label>
                  <p style={{ fontSize: '0.7rem', color: 'hsl(var(--text-secondary-hsl))', marginBottom: '0.5rem' }}>
                    Estes produtos compartilham ingredientes e podem ser produzidos juntos. Selecione para abrir ordem em conjunto:
                  </p>
                  <div style={{ maxHeight: '150px', overflowY: 'auto', border: '1px solid hsl(var(--border-hsl))', borderRadius: '0.5rem', padding: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', backgroundColor: '#fff' }}>
                    {similarProducts.map(item => {
                      const code = item.product.codigo;
                      const desc = item.product.descricao;
                      const simPct = (item.similarity * 100).toFixed(0);
                      const isChecked = selectedSims[code]?.checked || false;
                      const qty = selectedSims[code]?.qty || 100;
                      
                      return (
                        <div key={code} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', padding: '0.35rem', borderRadius: '0.25rem', borderBottom: '1px solid hsl(var(--muted-hsl))', fontSize: '0.75rem' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flex: 1 }}>
                            <input 
                              type="checkbox" 
                              checked={isChecked}
                              onChange={(e) => setSelectedSims(prev => ({
                                ...prev,
                                [code]: { ...prev[code], checked: e.target.checked }
                              }))}
                            />
                            <div style={{ flex: 1 }}>
                              <div className="font-bold text-zinc-950" style={{ fontSize: '0.75rem' }}>{code} — {desc}</div>
                              <div style={{ color: 'hsl(var(--text-secondary-hsl))', fontSize: '0.65rem' }}>
                                Semelhança: {simPct}% | EFP: {item.product.estoque_futuro_com_producao} | Sugestão: {item.product.producao_recomendada > 0 ? `${item.product.producao_recomendada} un` : 'Nenhuma'}
                              </div>
                            </div>
                          </div>
                          {isChecked && (
                            <div style={{ width: '80px' }}>
                              <input 
                                type="number"
                                className="form-control text-zinc-900" 
                                style={{ fontSize: '0.7rem', padding: '0.25rem', textAlign: 'center' }}
                                value={qty}
                                onChange={(e) => setSelectedSims(prev => ({
                                  ...prev,
                                  [code]: { ...prev[code], qty: e.target.value }
                                }))}
                                min="1"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

            </div>
            <div className="modal-footer">
              <button className="btn-secondary cursor-pointer" onClick={() => setLaunchingProduct(null)}>Cancelar</button>
              <button className="btn-primary cursor-pointer" onClick={handleLaunchProduction} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Play size={14} />
                Lançar Produção
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Canonical Product Details Drawer */}
      <Drawer
        isOpen={detailsDrawerOpen}
        onClose={() => setDetailsDrawerOpen(false)}
        badge="Detalhes do Produto"
        title={detailsDrawerLoading ? 'Carregando...' : (selectedProductDetails?.description || 'Produto')}
        subtitle={detailsDrawerLoading ? '...' : `REF: ${selectedProductDetails?.code || ''}`}
        size="lg"
        loading={detailsDrawerLoading}
        loadingText="Carregando ficha e estatísticas..."
        tabs={[
          { id: 'geral', label: 'Geral', icon: TrendingUp },
          { id: 'formula', label: 'Fórmula & Ingredientes', icon: Layers },
          { id: 'mesma_formula', label: 'Mesma fórmula', icon: FlaskConical, badge: sameFormulaList.length },
          { id: 'lotes', label: 'Lotes de Produção', icon: ClipboardList, badge: selectedProductDetails?.lastLots?.length || 0 },
          { id: 'pedidos', label: 'Pedidos', icon: Package, badge: productPendingOrders?.pending_sales_orders?.length || 0 },
        ]}
        activeTab={detailsDrawerActiveTab}
        onTabChange={(id) => setDetailsDrawerActiveTab(id)}
      >
        {selectedProductDetails ? (
          <>
                    {/* TAB: GERAL */}
                    {detailsDrawerActiveTab === 'geral' && (
                      <div className="space-y-6 animate-in fade-in duration-150 text-left">
                        {/* Top Stats Cards */}
                        <div className="grid grid-cols-3 gap-4">
                          <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm text-left">
                            <span className="text-[10px] text-zinc-400 font-bold uppercase block">Estoque Atual</span>
                            <p className="text-lg font-extrabold text-zinc-900 mt-1.5">
                              {selectedProductDetails.currentStock.toLocaleString('pt-BR')}{' '}
                              <span className="text-xs font-semibold text-zinc-550">{selectedProductDetails.unit}</span>
                            </p>
                          </div>
                          <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm text-left flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] text-zinc-400 font-bold uppercase block">Última Produção</span>
                              <p className="text-xs font-extrabold text-zinc-900 mt-1">
                                {selectedProductDetails.lastProductionDate 
                                  ? new Date(selectedProductDetails.lastProductionDate).toLocaleDateString('pt-BR') 
                                  : 'Nunca produzido'}
                              </p>
                            </div>
                            {selectedProductDetails.lastProductionQty !== null && selectedProductDetails.lastProductionQty !== undefined && (
                              <div className="text-[10px] text-zinc-500 font-bold mt-1">
                                Qtd: {selectedProductDetails.lastProductionQty.toLocaleString('pt-BR')} {selectedProductDetails.unit}
                              </div>
                            )}
                          </div>
                          <div className="bg-zinc-50 border border-zinc-150 p-4 rounded-xl shadow-sm text-left">
                            <span className="text-[10px] text-zinc-400 font-bold uppercase block">Código ERP</span>
                            <p className="text-lg font-extrabold text-zinc-900 mt-1.5 font-mono">
                              {selectedProductDetails.code}
                            </p>
                          </div>
                        </div>

                        <CicloVidaTendenciaCard details={selectedProductDetails} />

                        {/* Registro de Rotulagem do Produto */}
                        <div className="bg-zinc-50 border border-zinc-200 p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Tag className="h-4 w-4 text-zinc-600" />
                            <div>
                              <span className="text-[10px] text-zinc-500 font-bold uppercase block">Rotulagem do Produto</span>
                              <span className="text-xs font-bold text-zinc-800">
                                {selectedProductDetails.rotulagemManual === true
                                  ? 'Manual'
                                  : selectedProductDetails.rotulagemManual === false
                                    ? 'Máquina'
                                    : 'A definir'}
                              </span>
                            </div>
                          </div>
                          <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5">
                            {(
                              [
                                { id: 'a_definir', rotulo: 'A definir', val: null },
                                { id: 'manual', rotulo: 'Manual', val: true },
                                { id: 'maquina', rotulo: 'Máquina', val: false },
                              ] as const
                            ).map((op) => {
                              const podeEditarRotulagem = canEdit(getAuthUser(), 'producao') || canEdit(getAuthUser(), 'planejamento_producao');
                              const ativo = (selectedProductDetails.rotulagemManual ?? null) === op.val;
                              const classeAtivo =
                                op.val === true
                                  ? 'bg-amber-600 text-white'
                                  : op.val === false
                                    ? 'bg-zinc-900 text-white'
                                    : 'bg-zinc-200 text-zinc-900';
                              return (
                                <button
                                  key={op.id}
                                  type="button"
                                  disabled={!podeEditarRotulagem || salvandoRotulagemDetalhe}
                                  onClick={async () => {
                                    if (!selectedProductDetails?.code || salvandoRotulagemDetalhe) return;
                                    if ((selectedProductDetails.rotulagemManual ?? null) === op.val) return;
                                    const anterior = selectedProductDetails.rotulagemManual ?? null;
                                    setSalvandoRotulagemDetalhe(true);
                                    setSelectedProductDetails((prev: any) => prev ? { ...prev, rotulagemManual: op.val } : prev);
                                    try {
                                      await apiJson('/producao/produtos/rotulagem-manual?confirmar=true', {
                                        method: 'POST',
                                        body: JSON.stringify({
                                          codigo: selectedProductDetails.code,
                                          rotulagemManual: op.val,
                                        }),
                                      });
                                      setRotulagemVersion((v) => v + 1);
                                      fetchProducts();
                                    } catch (e) {
                                      setSelectedProductDetails((prev: any) => prev ? { ...prev, rotulagemManual: anterior } : prev);
                                      showToast(e instanceof Error ? e.message : 'Erro ao salvar rotulagem.', 'error');
                                    } finally {
                                      setSalvandoRotulagemDetalhe(false);
                                    }
                                  }}
                                  className={`px-2.5 py-1 max-md:min-h-11 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                                    ativo ? classeAtivo : 'text-zinc-500 hover:text-zinc-900'
                                  }`}
                                >
                                  {op.rotulo}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Section: YoY Sales */}
                        <div className="space-y-3">
                          <div className="flex items-center gap-2 border-b border-zinc-100 pb-2">
                            <TrendingUp className="h-4 w-4 text-zinc-650" />
                            <h4 className="font-extrabold text-sm text-zinc-900">Histórico de Vendas Ano a Ano</h4>
                          </div>
                          {selectedProductDetails.salesYoy.length === 0 ? (
                            <p className="text-xs text-zinc-400 py-3">Sem histórico de vendas registrado.</p>
                          ) : (
                            <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                                  <tr>
                                    <th className="px-4 py-3">Ano</th>
                                    <th className="px-4 py-3 text-right">Total Vendido ({selectedProductDetails.unit})</th>
                                    <th className="px-4 py-3 text-right">Média Mensal</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100">
                                  {selectedProductDetails.salesYoy.map((s) => (
                                    <tr key={s.year} className="hover:bg-zinc-50/50 transition-colors">
                                      <td className="px-4 py-2.5 font-bold text-zinc-800">{s.year}</td>
                                      <td className="px-4 py-2.5 text-right font-semibold text-zinc-950">
                                        {s.totalQty.toLocaleString('pt-BR')}
                                      </td>
                                      <td className="px-4 py-2.5 text-right text-zinc-550">
                                        {s.monthlyAvg.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>

                        {/* Section: Monthly Sales Chart */}
                        <div className="space-y-3">
                          <div className="flex justify-between items-center border-b border-zinc-100 pb-2">
                            <div className="flex items-center gap-2">
                              <BarChart3 className="h-4 w-4 text-zinc-650" />
                              <h4 className="font-extrabold text-sm text-zinc-900">Vendas Mensais Detalhadas</h4>
                            </div>
                          </div>

                          {selectedProductDetails.monthlySales.length === 0 ? (
                            <p className="text-xs text-zinc-400 py-3">Nenhum registro de venda mensal.</p>
                          ) : (
                            <div className="p-4 bg-zinc-50/50 border border-zinc-150 rounded-xl space-y-3">
                              {/* Visual Bar chart representation of monthly sales */}
                              <div className="grid grid-cols-12 gap-1.5 h-36 items-end pt-4 px-2">
                                {(() => {
                                  const sortedMonthlySales = [...selectedProductDetails.monthlySales]
                                    .sort((a, b) => a.month.localeCompare(b.month))
                                    .slice(-12);

                                  const maxQty = Math.max(...sortedMonthlySales.map((m) => m.qty), 1);

                                  return sortedMonthlySales.map((m) => {
                                    const percent = (m.qty / maxQty) * 100;
                                    const [yr, mo] = m.month.split('-');
                                    const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
                                    const label = `${monthNames[parseInt(mo) - 1]} ${yr.slice(-2)}`;

                                    return (
                                      <div key={m.month} className="group relative flex flex-col items-center h-full justify-end">
                                        <div className="absolute bottom-full mb-1 bg-zinc-900 text-white text-[9px] font-bold py-1 px-1.5 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-10 pointer-events-none shadow-md">
                                          {m.qty.toLocaleString('pt-BR')} {selectedProductDetails.unit}
                                        </div>
                                        <div
                                          style={{ height: `${percent}%` }}
                                          className="w-full bg-zinc-800 rounded-t-sm group-hover:bg-zinc-900 transition-colors cursor-pointer"
                                        />
                                        <span className="text-[8px] text-zinc-400 font-bold uppercase mt-1.5 scale-90 md:scale-100 whitespace-nowrap">
                                          {label}
                                        </span>
                                      </div>
                                    );
                                  });
                                })()}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* TAB: FÓRMULA & INGREDIENTES & SIMULADOR DE PRODUÇÃO COMPLETA */}
                    {detailsDrawerActiveTab === 'formula' && (
                      <div className="space-y-4 animate-in fade-in duration-150 text-left">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-150 pb-3">
                          <div className="flex items-center gap-2">
                            <Layers className="h-4 w-4 text-zinc-650" />
                            <h4 className="font-extrabold text-sm text-zinc-900">Fórmula & Necessidade de Produção</h4>
                          </div>
                          {sameFormulaList.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setDetailsDrawerActiveTab('mesma_formula')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[11px] font-bold cursor-pointer transition-colors"
                            >
                              <FlaskConical size={12} />
                              {sameFormulaList.length} {sameFormulaList.length === 1 ? 'item com mesma fórmula' : 'itens com mesma fórmula'}
                            </button>
                          )}
                        </div>

                        {selectedProductDetails.formulation.length === 0 ? (
                          <p className="text-xs text-zinc-400 py-3">Nenhuma fórmula registrada para este produto.</p>
                        ) : (() => {
                          const formulation = selectedProductDetails.formulation || [];
                          const batchQty = Math.max(1, simulatedBatchQty || 1);

                          // Calculate bottlenecks and total requirements
                          let maxPossibleBatches = Infinity;
                          let bottleneckItem = null;
                          let missingItemsCount = 0;

                          const processedFormulation = formulation.map((line) => {
                            const unitQty = line.quantity || 0;
                            const totalNeeded = unitQty * batchQty;
                            const currentStock = line.currentStock ?? 0;
                            const missingQty = Math.max(0, totalNeeded - currentStock);
                            const maxThisItem = unitQty > 0 ? Math.floor(currentStock / unitQty) : Infinity;

                            if (maxThisItem < maxPossibleBatches) {
                              maxPossibleBatches = maxThisItem;
                              bottleneckItem = line;
                            }

                            if (missingQty > 0) {
                              missingItemsCount++;
                            }

                            return {
                              ...line,
                              unitQty,
                              totalNeeded,
                              currentStock,
                              missingQty,
                              isSufficient: currentStock >= totalNeeded,
                              maxThisItem
                            };
                          });

                          const rawMaterials = processedFormulation.filter(line => line.categoryId !== 'cat_emb');
                          const packaging = processedFormulation.filter(line => line.categoryId === 'cat_emb');
                          const isFullyAvailable = missingItemsCount === 0;

                          const renderTable = (list, title) => {
                            if (list.length === 0) return null;
                            return (
                              <div className="space-y-2">
                                <h5 className="font-extrabold text-[10px] text-zinc-450 uppercase tracking-wider">{title}</h5>
                                <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                                  <table className="w-full text-left text-xs">
                                    <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                                      <tr>
                                        <th className="px-3 py-2.5">Componente</th>
                                        <th className="px-3 py-2.5 text-right" title="Quantidade na fórmula unitária">Qtd Unit.</th>
                                        <th className="px-3 py-2.5 text-right font-bold text-zinc-800" title={`Total necessário para produzir ${batchQty} un`}>Necessidade ({batchQty} un)</th>
                                        <th className="px-3 py-2.5 text-right">Estoque Insumo</th>
                                        <th className="px-3 py-2.5 text-right">Falta p/ Lote</th>
                                        <th className="px-3 py-2.5 text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-zinc-100">
                                      {list.map((line) => {
                                        return (
                                          <tr key={line.ingredientCode} className="hover:bg-zinc-50/50 transition-colors">
                                            <td className="px-3 py-2">
                                              <div className="font-bold text-zinc-800">{line.description}</div>
                                              <div className="font-mono text-[9px] text-zinc-400">{line.ingredientCode}</div>
                                            </td>
                                            <td className="px-3 py-2 text-right font-medium text-zinc-600">
                                              {line.unitQty.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}
                                            </td>
                                            <td className="px-3 py-2 text-right font-bold text-zinc-900">
                                              {line.totalNeeded.toLocaleString('pt-BR', { maximumFractionDigits: 3 })}
                                            </td>
                                            <td className="px-3 py-2 text-right font-medium text-zinc-700">
                                              {line.currentStock.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
                                            </td>
                                            <td className="px-3 py-2 text-right font-bold">
                                              {line.missingQty > 0 ? (
                                                <span className="text-red-600">
                                                  -{line.missingQty.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}
                                                </span>
                                              ) : (
                                                <span className="text-green-600">0 (OK)</span>
                                              )}
                                            </td>
                                            <td className="px-3 py-2 text-center">
                                              <span
                                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-block ${
                                                  line.isSufficient
                                                    ? 'bg-green-100 text-green-700 border border-green-200'
                                                    : 'bg-red-100 text-red-700 border border-red-200'
                                                }`}
                                              >
                                                {line.isSufficient ? 'Disponível' : `Faltam ${line.missingQty.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`}
                                              </span>
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            );
                          };

                          return (
                            <div className="space-y-4">
                              {/* Production Batch Simulator Header */}
                              <div className="bg-zinc-50 border border-zinc-200 p-4 rounded-xl space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div>
                                    <span className="text-[10px] text-zinc-400 font-bold uppercase block">Simulação de Batelada</span>
                                    <h5 className="font-bold text-xs text-zinc-800">O que é preciso para a produção completa deste item:</h5>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <label className="text-xs font-bold text-zinc-600">Qtd a Produzir ({selectedProductDetails.unit || 'UN'}):</label>
                                    <input 
                                      type="number"
                                      min="1"
                                      value={simulatedBatchQty}
                                      onChange={(e) => setSimulatedBatchQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                      className="w-24 px-2 py-1 text-sm font-bold text-zinc-900 border border-zinc-300 rounded-lg text-right focus:outline-none focus:border-zinc-800 bg-white"
                                    />
                                  </div>
                                </div>

                                {/* Viability Overview Cards */}
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                                  <div className="bg-white p-2.5 rounded-lg border border-zinc-150 shadow-2xs">
                                    <span className="text-[9px] text-zinc-400 font-bold uppercase block">Capacidade Imediata</span>
                                    <p className="text-sm font-extrabold text-zinc-900 mt-0.5">
                                      {maxPossibleBatches === Infinity ? '0' : maxPossibleBatches.toLocaleString('pt-BR')} {selectedProductDetails.unit || 'UN'}
                                    </p>
                                    <span className="text-[9px] text-zinc-500 block truncate" title={bottleneckItem ? `Limitado por: ${bottleneckItem.description}` : ''}>
                                      Gargalo: {bottleneckItem ? bottleneckItem.description : 'Nenhum'}
                                    </span>
                                  </div>

                                  <div className="bg-white p-2.5 rounded-lg border border-zinc-150 shadow-2xs">
                                    <span className="text-[9px] text-zinc-400 font-bold uppercase block">Itens com Falta</span>
                                    <p className="text-sm font-extrabold text-zinc-900 mt-0.5">
                                      <span className={missingItemsCount > 0 ? 'text-red-600' : 'text-green-600'}>
                                        {missingItemsCount} {missingItemsCount === 1 ? 'componente' : 'componentes'}
                                      </span>
                                    </p>
                                    <span className="text-[9px] text-zinc-500 block">
                                      Para produzir {batchQty} {selectedProductDetails.unit || 'UN'}
                                    </span>
                                  </div>

                                  <div className="bg-white p-2.5 rounded-lg border border-zinc-150 shadow-2xs col-span-2 sm:col-span-1">
                                    <span className="text-[9px] text-zinc-400 font-bold uppercase block">Status da Produção</span>
                                    <div className="mt-1">
                                      {isFullyAvailable ? (
                                        <span className="inline-flex items-center gap-1 text-xs font-extrabold text-green-700 bg-green-50 px-2 py-0.5 rounded border border-green-200">
                                          <CheckCircle2 size={12} /> Pronto para Produzir
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-xs font-extrabold text-red-700 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                                          <AlertTriangle size={12} /> Insumos Insuficientes
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Tables for Raw materials and packaging */}
                              {renderTable(rawMaterials, "Matérias-Primas Necessárias")}
                              {renderTable(packaging, "Embalagens Necessárias")}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* TAB: MESMA FORMULAÇÃO */}
                    {detailsDrawerActiveTab === 'mesma_formula' && (
                      <MesmaFormulaPanel
                        itens={sameFormulaList}
                        loading={sameFormulaLoading}
                        podeEditar={canEdit(getAuthUser(), 'planejamento_producao')}
                        enviandoCodigo={enviandoMesmaFormulaCodigo}
                        onAbrirProduto={(codigo) => fetchProductDetails(codigo)}
                        onEnviarFila={handleEnviarMesmaFormulaFila}
                      />
                    )}

                    {/* TAB: LOTES DE PRODUÇÃO */}
                    {detailsDrawerActiveTab === 'lotes' && (
                      <div className="space-y-3 animate-in fade-in duration-150 text-left">
                        <div className="flex items-center gap-2 border-b border-zinc-100 pb-2">
                          <ClipboardList className="h-4 w-4 text-zinc-650" />
                          <h4 className="font-extrabold text-sm text-zinc-900">Lotes de Produção Recentes</h4>
                        </div>
                        {!selectedProductDetails.lastLots || selectedProductDetails.lastLots.length === 0 ? (
                          <p className="text-xs text-zinc-400 py-3">Nenhum lote de produção registrado para este produto.</p>
                        ) : (
                          <div className="bg-white border border-zinc-150 rounded-xl overflow-hidden shadow-sm">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-zinc-50 font-bold text-zinc-500 border-b border-zinc-150">
                                <tr>
                                  <th className="px-4 py-3">Lote</th>
                                  <th className="px-4 py-3">Data</th>
                                  <th className="px-4 py-3 text-right">Quantidade</th>
                                  <th className="px-4 py-3 text-center">Status</th>
                                  <th className="px-4 py-3 text-right">Inconformidades</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-zinc-100 font-medium">
                                {selectedProductDetails.lastLots.map((lote) => {
                                  const hasErrors = lote.yieldError || lote.pesagemError || lote.envaseError || lote.conferenciaError;
                                  
                                  return (
                                    <tr 
                                      key={lote.id} 
                                      className="hover:bg-zinc-50/50 transition-colors cursor-pointer"
                                      onClick={() => fetchLoteDetails(lote.loteNumber)}
                                    >
                                      <td className="px-4 py-2.5 font-mono font-bold text-zinc-800">{lote.loteNumber}</td>
                                      <td className="px-4 py-2.5 text-zinc-600">
                                        {new Date(lote.date).toLocaleDateString('pt-BR')}
                                      </td>
                                      <td className="px-4 py-2.5 text-right font-semibold text-zinc-950">
                                        {lote.quantity.toLocaleString('pt-BR')}
                                      </td>
                                      <td className="px-4 py-2.5 text-center">
                                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                          lote.status === 'FP' || lote.status === 'Finalizado' 
                                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' 
                                            : 'bg-blue-50 text-blue-700 border border-blue-100'
                                        }`}>
                                          {lote.status || 'Pendente'}
                                        </span>
                                      </td>
                                      <td className="px-4 py-2.5 text-right">
                                        {hasErrors ? (
                                          <div className="flex justify-end gap-1 flex-wrap">
                                            {lote.pesagemError && <span className="px-1.5 py-0.5 bg-red-50 text-red-650 border border-red-100 rounded text-[9px] font-bold">Pesagem</span>}
                                            {lote.envaseError && <span className="px-1.5 py-0.5 bg-red-50 text-red-650 border border-red-100 rounded text-[9px] font-bold">Envase</span>}
                                            {lote.yieldError && <span className="px-1.5 py-0.5 bg-amber-50 text-amber-700 border border-amber-100 rounded text-[9px] font-bold">Rendimento</span>}
                                            {lote.conferenciaError && <span className="px-1.5 py-0.5 bg-red-50 text-red-650 border border-red-100 rounded text-[9px] font-bold">Conf.</span>}
                                          </div>
                                        ) : (
                                          <span className="text-zinc-400 text-[10px] font-semibold">Nenhuma</span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB: PEDIDOS DE VENDA ABERTOS */}
                    {detailsDrawerActiveTab === 'pedidos' && (
                      <div className="space-y-3 animate-in fade-in duration-150 text-left">
                        <div className="flex items-center gap-2 border-b border-zinc-100 pb-2">
                          <Package className="h-4 w-4 text-zinc-650" />
                          <h4 className="font-extrabold text-sm text-zinc-900">Pedidos em aberto</h4>
                        </div>
                        <p className="text-xs text-zinc-500 font-medium">
                          Pedidos de venda PP/LB/EX/CF/AL — faltas a faturar (unidades).
                        </p>
                        {(!productPendingOrders?.pending_sales_orders ||
                          productPendingOrders.pending_sales_orders.length === 0) ? (
                          <p className="text-xs text-zinc-400 py-3">
                            Nenhum pedido de venda pendente para este produto.
                          </p>
                        ) : (
                          <div className="space-y-3">
                            {productPendingOrders.pending_sales_orders.map((so: any, index: number) => {
                              const percent = so.n_qtde > 0 ? (so.n_qtde_fat / so.n_qtde) * 100 : 0;
                              return (
                                <div
                                  key={`${so.n_pedido}-${index}`}
                                  className="bg-white border border-zinc-150 p-4 rounded-xl shadow-sm space-y-3"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="px-2 py-0.5 bg-blue-50 text-blue-600 border border-blue-200 text-[9px] font-bold uppercase rounded">
                                      Pedido #{so.n_pedido}
                                      {so.n_codigo != null ? ` · Cli ${so.n_codigo}` : ''}
                                    </span>
                                    <span className="text-[10px] text-zinc-500 font-semibold">
                                      {salesOrderStatusLabel(so.c_status)}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-zinc-400 font-medium">
                                    {so.d_pedido
                                      ? new Date(so.d_pedido).toLocaleDateString('pt-BR')
                                      : '—'}
                                  </div>
                                  <div className="grid grid-cols-3 gap-3 text-xs">
                                    <div>
                                      <span className="text-zinc-400 font-medium">Pedida</span>
                                      <p className="font-bold text-zinc-900">
                                        {(so.n_qtde ?? 0).toLocaleString('pt-BR')}
                                      </p>
                                    </div>
                                    <div>
                                      <span className="text-zinc-400 font-medium">Faturada</span>
                                      <p className="font-bold text-emerald-600">
                                        {(so.n_qtde_fat ?? 0).toLocaleString('pt-BR')}
                                      </p>
                                    </div>
                                    <div className="text-right">
                                      <span className="text-zinc-400 font-medium">Pendente</span>
                                      <p className="font-bold text-amber-600">
                                        {(so.falta ?? 0).toLocaleString('pt-BR')}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-blue-500 rounded-full"
                                      style={{ width: `${Math.min(percent, 100)}%` }}
                                    />
                                  </div>
                                  <div className="flex justify-between text-xs text-zinc-550 pt-2 border-t border-zinc-100 items-center">
                                    <span
                                      className="font-bold text-zinc-700 truncate max-w-[170px]"
                                      title={so.c_nome || ''}
                                    >
                                      {so.c_nome || 'Cliente não informado'}
                                    </span>
                                    <span className="font-semibold text-zinc-400">
                                      Previsão:{' '}
                                      {so.d_previsao
                                        ? new Date(so.d_previsao).toLocaleDateString('pt-BR')
                                        : 'Não informado'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-zinc-400">
            Ocorreu um erro ao carregar os dados.
          </div>
        )}
      </Drawer>

        <LoteDetailsDrawer
          open={loteDetailsDrawerOpen}
          loteNumber={loteDetailsNumber}
          onClose={() => setLoteDetailsDrawerOpen(false)}
          onToast={(message, type) => showToast(message, type || 'success')}
          onResolved={fetchLotes}
        />

        <KitCompositionDrawer
          isOpen={compositionDrawerOpen}
          onClose={() => {
            setCompositionDrawerOpen(false);
            setSelectedKitForComposition(null);
          }}
          kitCodigo={selectedKitForComposition?.codigo || ''}
          kitDescricao={selectedKitForComposition?.descricao || ''}
          onCompositionUpdated={() => {
            fetchProducts();
            fetchKits();
          }}
        />



        <VerificacaoPcpDrawer
          aberto={verificacaoPcpAberta}
          onClose={() => setVerificacaoPcpAberta(false)}
          dados={verificacaoPcp.dados}
          carregando={verificacaoPcp.carregando}
          onAtualizar={verificacaoPcp.carregar}
          onAbrirProduto={(codigo) => fetchProductDetails(codigo)}
        />

      {previaElemento}

      {/* Action status notification Toast */}
      {toast && (
        <div className={`toast ${toast.type}`}>
          {toast.type === 'success' ? (
            <CheckCircle2 size={18} color="hsl(var(--success-hsl))" />
          ) : (
            <AlertTriangle size={18} color="hsl(var(--danger-hsl))" />
          )}
          <span style={{ fontSize: '0.85rem', fontWeight: '600' }}>{toast.message}</span>
        </div>
      )}
    </AppLayout>
  );
}
