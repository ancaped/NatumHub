import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  Layers,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import AppLayout from '../../geral/components/layout/AppLayout';
import Modal from '../../geral/components/ui/Modal';
import {
  BannerAviso,
  Button,
  ConfirmDialog,
  EmptyState,
  FilterToolbar,
  LoadingState,
  StatusBadge,
  TabelaResponsiva,
} from '../../geral/components/ui';
import { apiJson } from '../../geral/lib/http';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import { usePreviaServidor } from '../../producao/lib/usePreviaServidor';
import { useMotivoExclusao } from '../../producao/lib/useMotivoExclusao';
import { printBlankSheets, printErpLaunchList, printSingleOrder } from './printHelpers';
import type { ManualOrderPrefill } from './types';

type Kind = 'entrada' | 'saida';
type TabId = 'saidas' | 'entradas' | 'registro' | 'tipos';
type StatusFilter = 'ALL' | 'OPEN' | 'POSTED';
type SheetStatusFilter = 'ALL' | 'retirada' | 'conferida';

type OrderItem = {
  id?: number;
  itemCode: string;
  description: string;
  unit: string;
  qty: number;
  notes?: string | null;
};

type ManualOrder = {
  id: number;
  orderNumber: string;
  kind: Kind;
  recordType: string;
  partnerName: string;
  orderDate: string;
  status: 'OPEN' | 'POSTED';
  notes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  postedBy?: string | null;
  postedAt?: string | null;
  items: OrderItem[];
};

type RecordType = { id: number; name: string; createdAt: string };
type ItemHit = { code: string; description: string; unit: string; stock?: number | null };
type DraftLine = { itemCode: string; description: string; unit: string; qty: string };

type SheetRegister = {
  id: number;
  registerNumber: string;
  kind: Kind;
  status: 'retirada' | 'conferida';
  createdBy?: string | null;
  createdAt: string;
  conferredBy?: string | null;
  conferredAt?: string | null;
};

const TYPE_SUGGESTIONS = [
  'Uso Interno',
  'Venda',
  'Doação',
  'Descarte',
  'Transferência',
  'Amostra',
  'Manutenção',
  'Devolução',
  'Ajuste de Inventário',
  'Consumo Fábrica',
];

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function emptyDraft(): DraftLine {
  return { itemCode: '', description: '', unit: 'UN', qty: '' };
}

function formatDate(isoString?: string | null) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString.includes('T') ? isoString : `${isoString}T12:00:00`);
    if (isNaN(d.getTime())) return isoString;
    return new Intl.DateTimeFormat('pt-BR').format(d);
  } catch {
    return isoString;
  }
}

function partnerLabel(o: { recordType?: string; partnerName?: string }) {
  const t = (o.recordType || '').trim();
  const p = (o.partnerName || '').trim();
  if (t && p) return `${t.toUpperCase()} — ${p}`;
  return t || p || '—';
}

function fmtNum(val: number) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '0';
  return val.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

export default function OrdensManuaisView({
  onBackToHub,
  initialPrefill,
  prefillTicket = 0,
  onPrefillConsumed,
}: {
  onBackToHub: () => void;
  initialPrefill?: ManualOrderPrefill | null;
  prefillTicket?: number;
  onPrefillConsumed?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<TabId>('saidas');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [orders, setOrders] = useState<ManualOrder[]>([]);
  const [sheets, setSheets] = useState<SheetRegister[]>([]);
  const [types, setTypes] = useState<RecordType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [search, setSearch] = useState('');
  const [typeSearch, setTypeSearch] = useState('');
  const [sheetStatusFilter, setSheetStatusFilter] = useState<SheetStatusFilter>('ALL');
  const [sheetKindFilter, setSheetKindFilter] = useState<'ALL' | Kind>('ALL');

  // Modal para criar/editar ordem
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>('saida');
  const [recordType, setRecordType] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [orderDate, setOrderDate] = useState(todayIso());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([emptyDraft()]);
  const [saving, setSaving] = useState(false);

  // Modal de visualização de detalhes
  const [viewingOrder, setViewingOrder] = useState<ManualOrder | null>(null);
  const [sheetsToPrintConfirm, setSheetsToPrintConfirm] = useState<SheetRegister[] | null>(null);

  // Autocomplete de itens
  const [itemQuery, setItemQuery] = useState('');
  const [itemHits, setItemHits] = useState<ItemHit[]>([]);
  const [itemHitsLoading, setItemHitsLoading] = useState(false);
  const [activeLineIdx, setActiveLineIdx] = useState<number | null>(null);

  // Gestão de Tipos
  const [newTypeName, setNewTypeName] = useState('');
  const [typeBusy, setTypeBusy] = useState(false);

  // Modal de Geração de Bloco
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockKind, setBlockKind] = useState<Kind>('saida');
  const [blockQty, setBlockQty] = useState('10');
  const [blockBusy, setBlockBusy] = useState(false);

  // Impressão da fila ERP
  const [erpPrintBusy, setErpPrintBusy] = useState(false);

  const tabKind: Kind | null =
    activeTab === 'entradas' ? 'entrada' : activeTab === 'saidas' ? 'saida' : null;

  // Carrega todas as ordens do movimento (Saída ou Entrada) sem restringir status na requisição,
  // garantindo que os contadores de KPI e a lista mostrem 100% dos dados reais
  const loadOrders = useCallback(async () => {
    if (!tabKind) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ kind: tabKind });
      const data = await apiJson<ManualOrder[]>(`/estoque/ordens-manuais?${params}`);
      setOrders(Array.isArray(data) ? data : []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar ordens');
    } finally {
      setLoading(false);
    }
  }, [tabKind]);

  // Carrega todas as folhas físicas (Registro)
  const loadSheets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiJson<SheetRegister[]>('/estoque/ordens-manuais/registros');
      setSheets(Array.isArray(data) ? data : []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar registros');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTypes = useCallback(async () => {
    try {
      const data = await apiJson<RecordType[]>('/estoque/ordens-manuais/tipos');
      setTypes(Array.isArray(data) ? data : []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'tipos') {
      setLoading(false);
      void loadTypes();
    } else if (activeTab === 'registro') {
      void loadSheets();
    } else {
      void loadOrders();
    }
  }, [activeTab, loadOrders, loadSheets, loadTypes]);

  useEffect(() => {
    void loadTypes();
  }, [loadTypes]);

  useEffect(() => {
    const labels: Record<TabId, string> = {
      entradas: 'Entradas Manuais (CEI)',
      saidas: 'Saídas Manuais (CSI)',
      registro: 'Registro (Folhas Físicas)',
      tipos: 'Tipos de Registro',
    };
    (window as unknown as { __current_page__?: string }).__current_page__ = labels[activeTab];
  }, [activeTab]);

  useEffect(() => {
    if (!itemQuery.trim() || activeLineIdx == null) {
      setItemHits([]);
      setItemHitsLoading(false);
      return;
    }
    setItemHitsLoading(true);
    const t = setTimeout(async () => {
      try {
        const hits = await apiJson<ItemHit[]>(
          `/estoque/ordens-manuais/itens/busca?q=${encodeURIComponent(itemQuery.trim())}`,
        );
        setItemHits(Array.isArray(hits) ? hits : []);
      } catch {
        setItemHits([]);
      } finally {
        setItemHitsLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [itemQuery, activeLineIdx]);

  const showToast = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4000);
  };

  // Escritas em 2 passos: a prévia vem do servidor (sem `confirmar`) e só grava no OK.
  const avisarPrevia = useCallback((msg: string, tipo?: TipoAviso) => {
    if (tipo === 'erro') setError(msg);
    else {
      setSuccessMsg(msg);
      setTimeout(() => setSuccessMsg(''), 4000);
    }
  }, []);
  const { pedir: pedirPrevia, elemento: previaElemento } = usePreviaServidor(avisarPrevia);
  const { pedirMotivo, elemento: motivoElemento } = useMotivoExclusao();

  const retiradaCount = useMemo(
    () => (activeTab === 'registro' ? sheets.filter((s) => s.status === 'retirada').length : undefined),
    [activeTab, sheets],
  );

  const sidebarItems = [
    { id: 'saidas', label: 'Saídas (CSI)', icon: ArrowUpFromLine },
    { id: 'entradas', label: 'Entradas (CEI)', icon: ArrowDownToLine },
    { id: 'registro', label: 'Registro (Folhas Físicas)', icon: ClipboardList, badge: retiradaCount },
    { id: 'tipos', label: 'Tipos de Registro', icon: Layers },
  ];

  // Métricas calculadas em cima de TODAS as ordens carregadas
  const statsOrders = useMemo(() => {
    const total = orders.length;
    const open = orders.filter((o) => o.status === 'OPEN').length;
    const posted = orders.filter((o) => o.status === 'POSTED').length;
    const totalItems = orders.reduce((sum, o) => sum + (o.items?.length || 0), 0);
    const totalQty = orders.reduce(
      (sum, o) => sum + (o.items?.reduce((s, it) => s + (Number(it.qty) || 0), 0) || 0),
      0,
    );
    return { total, open, posted, totalItems, totalQty };
  }, [orders]);

  // Ordens filtradas por status e busca textual
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      // Filtro de status
      if (statusFilter === 'OPEN' && o.status !== 'OPEN') return false;
      if (statusFilter === 'POSTED' && o.status !== 'POSTED') return false;

      // Filtro de busca textual
      const q = search.trim().toLowerCase();
      if (!q) return true;

      const num = (o.orderNumber || '').toLowerCase();
      const partner = (o.partnerName || '').toLowerCase();
      const rtype = (o.recordType || '').toLowerCase();
      const nts = (o.notes || '').toLowerCase();
      const hasItem = (o.items || []).some(
        (it) =>
          (it.itemCode || '').toLowerCase().includes(q) ||
          (it.description || '').toLowerCase().includes(q),
      );

      return (
        num.includes(q) ||
        partner.includes(q) ||
        rtype.includes(q) ||
        nts.includes(q) ||
        hasItem
      );
    });
  }, [orders, statusFilter, search]);

  // Métricas de folhas
  const statsSheets = useMemo(() => {
    const total = sheets.length;
    const retiradas = sheets.filter((s) => s.status === 'retirada').length;
    const conferidas = sheets.filter((s) => s.status === 'conferida').length;
    const saidas = sheets.filter((s) => s.kind === 'saida').length;
    const entradas = sheets.filter((s) => s.kind === 'entrada').length;
    return { total, retiradas, conferidas, saidas, entradas };
  }, [sheets]);

  // Folhas filtradas por status, tipo e busca
  const filteredSheets = useMemo(() => {
    return sheets.filter((s) => {
      if (sheetStatusFilter !== 'ALL' && s.status !== sheetStatusFilter) return false;
      if (sheetKindFilter !== 'ALL' && s.kind !== sheetKindFilter) return false;

      const q = search.trim().toLowerCase();
      if (!q) return true;

      const num = (s.registerNumber || '').toLowerCase();
      const createdBy = (s.createdBy || '').toLowerCase();
      return num.includes(q) || createdBy.includes(q);
    });
  }, [sheets, sheetStatusFilter, sheetKindFilter, search]);

  const filteredTypes = useMemo(() => {
    const q = typeSearch.trim().toLowerCase();
    if (!q) return types;
    return types.filter((t) => (t.name || '').toLowerCase().includes(q));
  }, [types, typeSearch]);

  const openCreate = useCallback(
    (k: Kind, prefill?: Partial<ManualOrderPrefill>) => {
      setEditingId(null);
      setKind(k);
      setRecordType(prefill?.recordType || types[0]?.name || 'Uso Interno');
      setPartnerName(prefill?.partnerName || '');
      setOrderDate(todayIso());
      setNotes(prefill?.notes || '');
      setLines(
        prefill?.items && prefill.items.length > 0
          ? prefill.items.map((it) => ({
              itemCode: it.itemCode,
              description: it.description,
              unit: it.unit || 'UN',
              qty: it.qty != null && it.qty > 0 ? String(it.qty) : '',
            }))
          : [emptyDraft()],
      );
      setEditorOpen(true);
    },
    [types],
  );

  useEffect(() => {
    if (!initialPrefill) return;
    setActiveTab(initialPrefill.kind === 'entrada' ? 'entradas' : 'saidas');
    openCreate(initialPrefill.kind, initialPrefill);
    onPrefillConsumed?.();
  }, [prefillTicket, initialPrefill]);

  const openEdit = (o: ManualOrder) => {
    if (o.status !== 'OPEN') return;
    setEditingId(o.id);
    setKind(o.kind);
    setRecordType(o.recordType || '');
    setPartnerName(o.partnerName || '');
    setOrderDate(o.orderDate);
    setNotes(o.notes || '');
    setLines(
      o.items.length > 0
        ? o.items.map((it) => ({
            itemCode: it.itemCode,
            description: it.description,
            unit: it.unit || 'UN',
            qty: String(it.qty),
          }))
        : [emptyDraft()],
    );
    setEditorOpen(true);
  };

  const pickItem = (idx: number, hit: ItemHit) => {
    setLines((prev) =>
      prev.map((l, i) =>
        i === idx
          ? { ...l, itemCode: hit.code, description: hit.description, unit: hit.unit || 'UN' }
          : l,
      ),
    );
    setItemHits([]);
    setItemQuery('');
    setActiveLineIdx(null);
  };

  const draftTotals = useMemo(() => {
    const validLines = lines.filter((l) => l.itemCode.trim() && Number(l.qty) > 0);
    const sumQty = validLines.reduce((acc, l) => acc + (Number(l.qty) || 0), 0);
    return { count: validLines.length, sumQty };
  }, [lines]);

  const saveOrder = async () => {
    const items = lines
      .filter((l) => l.itemCode.trim() && Number(l.qty) > 0)
      .map((l) => ({
        itemCode: l.itemCode.trim(),
        description: l.description.trim(),
        unit: l.unit || 'UN',
        qty: Number(l.qty),
      }));
    if (!recordType.trim()) {
      setError('Informe o tipo de registro (ex.: Venda, Uso Interno).');
      return;
    }
    if (!partnerName.trim()) {
      setError('Informe a pessoa, setor ou empresa parceira.');
      return;
    }
    if (items.length === 0) {
      setError('Informe ao menos um item válido com código e quantidade.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const body = {
        kind,
        recordType: recordType.trim(),
        partnerName: partnerName.trim(),
        orderDate,
        notes: notes.trim() || null,
        items,
      };
      if (editingId) {
        await apiJson(`/estoque/ordens-manuais/${editingId}?confirmar=true`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        showToast('Ordem manual atualizada com sucesso!');
      } else {
        await apiJson('/estoque/ordens-manuais?confirmar=true', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        showToast('Ordem manual registrada com sucesso!');
      }
      setEditorOpen(false);
      await loadOrders();
      void loadTypes();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar');
    } finally {
      setSaving(false);
    }
  };

  const resumoOrdem = (o: ManualOrder) =>
    `${o.kind === 'entrada' ? 'Entrada' : 'Saída'} · ${o.partnerName} · ${o.items.length} ${o.items.length === 1 ? 'item' : 'itens'}`;

  const markPosted = (o: ManualOrder) => {
    void pedirPrevia({
      url: `/estoque/ordens-manuais/${o.id}/postar`,
      init: { method: 'POST' },
      titulo: `Lançar ordem ${o.orderNumber} no estoque`,
      confirmarRotulo: 'OK, efetivar no estoque',
      linhas: (d) => [
        { titulo: `Ordem ${o.orderNumber}`, detalhe: `${o.status === 'OPEN' ? 'Aberta' : 'Efetivada'} → ${d?.status === 'POSTED' ? 'Efetivada no Estoque' : 'Efetivada'}` },
        { titulo: resumoOrdem(o) },
      ],
      avisos: () => ['Os saldos são ajustados na hora em `stock_movements` (Nexus-first) e a ordem sai dos pendentes no MRP.'],
      erroPadrao: 'Falha ao efetivar ordem no estoque',
      aoConcluir: async () => {
        showToast(`Ordem ${o.orderNumber} efetivada e saldo atualizado!`);
        if (viewingOrder?.id === o.id) {
          setViewingOrder((prev) => (prev ? { ...prev, status: 'POSTED' } : null));
        }
        await loadOrders();
      },
    });
  };

  const reopen = (o: ManualOrder) => {
    void pedirPrevia({
      url: `/estoque/ordens-manuais/${o.id}/reabrir`,
      init: { method: 'POST' },
      titulo: `Reabrir ordem ${o.orderNumber}`,
      confirmarRotulo: 'OK, reabrir',
      linhas: (d) => [
        { titulo: `Ordem ${o.orderNumber}`, detalhe: `Lançada → ${d?.status === 'OPEN' ? 'Aberta' : 'Reaberta'}` },
        { titulo: resumoOrdem(o) },
      ],
      avisos: () => ['Ela volta para a fila de pendências a lançar e conta de novo no planejamento de compras.'],
      erroPadrao: 'Falha ao reabrir ordem',
      aoConcluir: async () => {
        showToast(`Ordem ${o.orderNumber} reaberta com sucesso.`);
        if (viewingOrder?.id === o.id) {
          setViewingOrder((prev) => (prev ? { ...prev, status: 'OPEN' } : null));
        }
        await loadOrders();
      },
    });
  };

  const remove = (o: ManualOrder) => {
    pedirMotivo({
      titulo: 'Excluir ordem manual',
      alvo: `Ordem ${o.orderNumber}`,
      detalhe: 'Exclusão definitiva',
      executar: async (motivo) => {
        await apiJson(`/estoque/ordens-manuais/${o.id}?confirmar=true&motivo=${encodeURIComponent(motivo)}`, { method: 'DELETE' });
        showToast(`Ordem ${o.orderNumber} excluída.`);
        if (viewingOrder?.id === o.id) {
          setViewingOrder(null);
        }
        await loadOrders();
      },
    });
  };

  const saveType = async (typeName?: string) => {
    const val = (typeName || newTypeName).trim();
    if (!val) return;
    setTypeBusy(true);
    setError('');
    try {
      await apiJson('/estoque/ordens-manuais/tipos?confirmar=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: val }),
      });
      setNewTypeName('');
      showToast(`Tipo "${val}" cadastrado com sucesso!`);
      await loadTypes();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar tipo');
    } finally {
      setTypeBusy(false);
    }
  };

  const deleteType = (t: RecordType) => {
    pedirMotivo({
      titulo: 'Remover tipo de registro',
      alvo: `Tipo "${t.name}"`,
      avisos: ['As ordens já existentes continuarão com a descrição preservada.'],
      confirmarRotulo: 'OK, remover',
      executar: async (motivo) => {
        await apiJson(`/estoque/ordens-manuais/tipos/${t.id}?confirmar=true&motivo=${encodeURIComponent(motivo)}`, { method: 'DELETE' });
        showToast(`Tipo "${t.name}" removido.`);
        await loadTypes();
      },
    });
  };

  const printSheets = (list: SheetRegister[]) => {
    printBlankSheets(list.map((s) => ({ registerNumber: s.registerNumber, kind: s.kind })));
  };

  const printOrder = (o: ManualOrder) => {
    printSingleOrder(o);
  };

  const printErpQueue = async () => {
    if (!tabKind) return;
    setErpPrintBusy(true);
    setError('');
    try {
      const openOrders = orders.filter((o) => o.status === 'OPEN');
      if (openOrders.length === 0) {
        setError('Nenhuma ordem aberta pendente de lançamento no ERP neste movimento.');
        return;
      }
      printErpLaunchList(openOrders, tabKind);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao preparar impressão da fila ERP');
    } finally {
      setErpPrintBusy(false);
    }
  };

  const generateBlock = async () => {
    const quantity = Math.floor(Number(blockQty));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 100) {
      setError('Quantidade deve ser entre 1 e 100 folhas.');
      return;
    }
    setBlockBusy(true);
    setError('');
    try {
      const resp = await apiJson<SheetRegister[] | { registros?: SheetRegister[] }>('/estoque/ordens-manuais/registros/bloco?confirmar=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: blockKind, quantity }),
      });
      const created: SheetRegister[] = Array.isArray(resp) ? resp : (resp?.registros ?? []);
      setBlockOpen(false);
      await loadSheets();
      if (Array.isArray(created) && created.length > 0) {
        showToast(`${created.length} folha(s) física(s) gerada(s) com sucesso!`);
        setSheetsToPrintConfirm(created);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao gerar bloco de folhas');
    } finally {
      setBlockBusy(false);
    }
  };

  const conferirSheet = async (s: SheetRegister) => {
    try {
      await apiJson(`/estoque/ordens-manuais/registros/${s.id}/conferir?confirmar=true`, { method: 'POST' });
      showToast(`Folha ${s.registerNumber} marcada como conferida!`);
      await loadSheets();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao conferir');
    }
  };

  const reabrirSheet = async (s: SheetRegister) => {
    try {
      await apiJson(`/estoque/ordens-manuais/registros/${s.id}/reabrir?confirmar=true`, { method: 'POST' });
      showToast(`Folha ${s.registerNumber} reaberta (Retirada).`);
      await loadSheets();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Falha ao reabrir folha');
    }
  };

  // Header Actions
  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        loading={loading}
        onClick={() => {
          if (activeTab === 'tipos') void loadTypes();
          else if (activeTab === 'registro') void loadSheets();
          else void loadOrders();
        }}
        icon={<RefreshCw className="h-3.5 w-3.5" />}
        title="Atualizar dados"
      >
        Atualizar
      </Button>

      {(activeTab === 'entradas' || activeTab === 'saidas') && (
        <>
          <Button
            variant="secondary"
            size="sm"
            loading={erpPrintBusy}
            onClick={() => void printErpQueue()}
            icon={<Printer className="h-3.5 w-3.5" />}
            title="Imprimir relatório executivo com todas as ordens abertas para lançamento no ERP"
          >
            {erpPrintBusy ? 'Preparando…' : 'A lançar no ERP'}
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={() => openCreate(activeTab === 'entradas' ? 'entrada' : 'saida')}
            icon={<Plus className="h-3.5 w-3.5" />}
          >
            {activeTab === 'entradas' ? 'Nova Entrada (CEI)' : 'Nova Saída (CSI)'}
          </Button>
        </>
      )}

      {activeTab === 'registro' && (
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            setBlockKind('saida');
            setBlockQty('10');
            setBlockOpen(true);
          }}
          icon={<Plus className="h-3.5 w-3.5" />}
        >
          Gerar Bloco de Folhas
        </Button>
      )}
    </div>
  );

  return (
    <>
      {previaElemento}
      {motivoElemento}
      <AppLayout
        moduleTitle="Ordens Manuais"
        moduleSubtitle="Controle Operacional de Entradas (CEI), Saídas (CSI) e Folhas Físicas"
        onBackToHub={onBackToHub}
        sidebarItems={sidebarItems}
        activeTab={activeTab}
        onTabChange={(id) => {
          setActiveTab(id as TabId);
          setSearch('');
          setError('');
          setStatusFilter('ALL');
          setSheetStatusFilter('ALL');
        }}
        headerActions={headerActions}
      >
        <div className="no-print flex flex-col gap-4 h-full min-h-0">
          {/* Feedback Banners */}
          {error && (
            <BannerAviso
              variante="erro"
              mensagem={error}
              acaoLabel="Fechar"
              onAcao={() => setError('')}
            />
          )}

          {successMsg && (
            <BannerAviso
              variante="sucesso"
              mensagem={successMsg}
              acaoLabel="Fechar"
              onAcao={() => setSuccessMsg('')}
            />
          )}

          {/* Ações principais no celular (AppLayout oculta headerActions no mobile com nav global) */}
          {activeTab !== 'tipos' && (
            <div className="flex md:hidden flex-wrap items-center gap-2">
              {(activeTab === 'entradas' || activeTab === 'saidas') && (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => openCreate(activeTab === 'entradas' ? 'entrada' : 'saida')}
                    icon={<Plus className="h-3.5 w-3.5" />}
                  >
                    {activeTab === 'entradas' ? 'Nova Entrada (CEI)' : 'Nova Saída (CSI)'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={erpPrintBusy}
                    onClick={() => void printErpQueue()}
                    icon={<Printer className="h-3.5 w-3.5" />}
                  >
                    A lançar no ERP
                  </Button>
                </>
              )}
              {activeTab === 'registro' && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setBlockKind('saida');
                    setBlockQty('10');
                    setBlockOpen(true);
                  }}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  Gerar Bloco de Folhas
                </Button>
              )}
              <Button
                variant="secondary"
                size="sm"
                loading={loading}
                onClick={() => {
                  if (activeTab === 'registro') void loadSheets();
                  else void loadOrders();
                }}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Atualizar
              </Button>
            </div>
          )}

          {/* ========================================================================= */}
          {/* ABA: SAÍDAS / ENTRADAS                                                    */}
          {/* ========================================================================= */}
          {(activeTab === 'entradas' || activeTab === 'saidas') && (
            <div className="flex flex-col flex-1 min-h-0 gap-3">
              <FilterToolbar
                search={search}
                onSearchChange={setSearch}
                placeholder="Buscar por Nº ordem, solicitante, insumo…"
                className="mb-0 shrink-0"
              >
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: 'ALL' as const, label: 'Todas', contagem: statsOrders.total },
                    { id: 'OPEN' as const, label: 'Abertas', contagem: statsOrders.open },
                    { id: 'POSTED' as const, label: 'Lançadas', contagem: statsOrders.posted },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`px-2.5 py-1.5 max-md:min-h-10 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        statusFilter === f.id
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                      }`}
                    >
                      {f.label} ({f.contagem})
                    </button>
                  ))}
                </div>
              </FilterToolbar>

              {/* Tabela de Ordens */}
              {loading ? (
                <LoadingState mensagem="Carregando ordens manuais…" />
              ) : filteredOrders.length === 0 ? (
                <EmptyState
                  titulo="Nenhuma ordem encontrada"
                  descricao={
                    search.trim()
                      ? `Nenhum resultado corresponde à busca "${search}".`
                      : statusFilter === 'OPEN'
                        ? `Não há ordens abertas no momento (${statsOrders.posted} ordem(ns) já lançadas).`
                        : `Não há ordens de ${activeTab === 'entradas' ? 'entrada' : 'saída'} registradas.`
                  }
                  acao={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {statusFilter !== 'ALL' && statsOrders.total > 0 && (
                        <Button variant="secondary" size="sm" onClick={() => setStatusFilter('ALL')}>
                          Ver todas ({statsOrders.total})
                        </Button>
                      )}
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => openCreate(activeTab === 'entradas' ? 'entrada' : 'saida')}
                        icon={<Plus className="h-3.5 w-3.5" />}
                      >
                        Criar {activeTab === 'entradas' ? 'Entrada' : 'Saída'}
                      </Button>
                    </div>
                  }
                />
              ) : (
                <TabelaResponsiva
                  mobileCards={filteredOrders.map((o) => {
                    const isPosted = o.status === 'POSTED';
                    const totalQtyOrder = (o.items || []).reduce((acc, it) => acc + (Number(it.qty) || 0), 0);
                    return (
                      <div
                        key={o.id}
                        onClick={() => setViewingOrder(o)}
                        className="bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-2.5 cursor-pointer active:bg-zinc-50"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border font-mono text-xs font-bold ${
                                  o.kind === 'saida'
                                    ? 'bg-amber-50 text-amber-900 border-amber-200'
                                    : 'bg-emerald-50 text-emerald-900 border-emerald-200'
                                }`}
                              >
                                {o.orderNumber}
                              </span>
                              {o.recordType && (
                                <StatusBadge variante="neutro">{o.recordType}</StatusBadge>
                              )}
                            </div>
                            <p className="font-bold text-sm text-zinc-900 mt-1 truncate">
                              {o.partnerName || '—'}
                            </p>
                          </div>
                          <StatusBadge variante={isPosted ? 'sucesso' : 'alerta'}>
                            {isPosted ? 'Movimentada' : 'Aberta'}
                          </StatusBadge>
                        </div>

                        <div className="flex items-center justify-between text-xs text-zinc-600">
                          <span>{formatDate(o.orderDate)}</span>
                          <span className="font-mono font-semibold text-zinc-900">
                            {o.items?.length || 0} itens ({fmtNum(totalQtyOrder)} un)
                          </span>
                        </div>

                        {o.notes && (
                          <p className="text-[11px] text-zinc-500 line-clamp-2 border-t border-zinc-100 pt-1.5">
                            {o.notes}
                          </p>
                        )}

                        <div
                          className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-zinc-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button variant="secondary" size="sm" onClick={() => printOrder(o)} icon={<Printer className="h-3.5 w-3.5" />}>
                            Imprimir
                          </Button>
                          {!isPosted ? (
                            <>
                              <Button variant="secondary" size="sm" onClick={() => openEdit(o)} icon={<Pencil className="h-3.5 w-3.5" />}>
                                Editar
                              </Button>
                              <Button variant="primary" size="sm" onClick={() => void markPosted(o)} icon={<CheckCircle2 className="h-3.5 w-3.5" />}>
                                Efetivar
                              </Button>
                              <Button variant="danger" size="sm" onClick={() => void remove(o)} aria-label="Excluir ordem" icon={<Trash2 className="h-3.5 w-3.5" />} />
                            </>
                          ) : (
                            <Button variant="secondary" size="sm" onClick={() => void reopen(o)} icon={<RotateCcw className="h-3.5 w-3.5" />}>
                              Reabrir
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                >
                  <thead className="bg-zinc-50/80 text-zinc-500 uppercase tracking-wider text-[11px] sticky top-0 border-b border-zinc-200 backdrop-blur-xs z-10">
                    <tr>
                      <th className="text-left px-4 py-3 font-bold">Nº Ordem</th>
                      <th className="text-left px-4 py-3 font-bold">Registro / Destinatário</th>
                      <th className="text-left px-4 py-3 font-bold">Data Emissão</th>
                      <th className="text-center px-4 py-3 font-bold">Itens</th>
                      <th className="text-center px-4 py-3 font-bold">Status ERP</th>
                      <th className="text-right px-4 py-3 font-bold">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredOrders.map((o) => {
                      const isPosted = o.status === 'POSTED';
                      const totalQtyOrder = (o.items || []).reduce(
                        (acc, it) => acc + (Number(it.qty) || 0),
                        0,
                      );

                      return (
                        <tr
                          key={o.id}
                          onClick={() => setViewingOrder(o)}
                          className="hover:bg-zinc-50/90 transition-colors cursor-pointer group"
                        >
                          <td className="px-4 py-3 font-mono font-bold text-zinc-900">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono text-[11px] ${
                                o.kind === 'saida'
                                  ? 'bg-amber-50/80 text-amber-900 border-amber-200/80'
                                  : 'bg-emerald-50/80 text-emerald-900 border-emerald-200/80'
                              }`}
                            >
                              {o.orderNumber}
                            </span>
                          </td>

                          <td className="px-4 py-3">
                            <div className="flex flex-col gap-0.5">
                              <div className="flex items-center gap-2">
                                {o.recordType && (
                                  <StatusBadge variante="neutro">{o.recordType}</StatusBadge>
                                )}
                                <span className="font-bold text-zinc-900 truncate max-w-[280px]">
                                  {o.partnerName || '—'}
                                </span>
                              </div>
                              {o.notes && (
                                <p className="text-[11px] text-zinc-400 truncate max-w-sm">
                                  {o.notes}
                                </p>
                              )}
                            </div>
                          </td>

                          <td className="px-4 py-3 text-zinc-600 font-medium">
                            {formatDate(o.orderDate)}
                          </td>

                          <td className="px-4 py-3 text-center">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-700 font-bold text-[11px] border border-zinc-200/60">
                              <Boxes size={12} className="text-zinc-500" />
                              {o.items?.length || 0} ({fmtNum(totalQtyOrder)} un)
                            </span>
                          </td>

                          <td className="px-4 py-3 text-center">
                            <StatusBadge variante={isPosted ? 'sucesso' : 'alerta'}>
                              {isPosted ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                              {isPosted ? 'Movimentada' : 'Aberta (Pendente)'}
                            </StatusBadge>
                          </td>

                          <td
                            className="px-4 py-3 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                title="Visualizar detalhes"
                                className="p-1.5 rounded-lg border border-transparent hover:border-zinc-200 hover:bg-zinc-100 text-zinc-600 hover:text-zinc-900 cursor-pointer transition-all"
                                onClick={() => setViewingOrder(o)}
                              >
                                <Eye size={14} />
                              </button>

                              <button
                                type="button"
                                title="Imprimir ordem em A4"
                                className="p-1.5 rounded-lg border border-transparent hover:border-zinc-200 hover:bg-zinc-100 text-zinc-600 hover:text-zinc-900 cursor-pointer transition-all"
                                onClick={() => printOrder(o)}
                              >
                                <Printer size={14} />
                              </button>

                              {!isPosted ? (
                                <>
                                  <button
                                    type="button"
                                    title="Editar ordem"
                                    className="p-1.5 rounded-lg border border-transparent hover:border-zinc-200 hover:bg-zinc-100 text-zinc-600 hover:text-zinc-900 cursor-pointer transition-all"
                                    onClick={() => openEdit(o)}
                                  >
                                    <Pencil size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    title="Marcar como lançada no ERP"
                                    className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer transition-all"
                                    onClick={() => void markPosted(o)}
                                  >
                                    <CheckCircle2 size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    title="Excluir ordem"
                                    className="p-1.5 rounded-lg border border-transparent hover:border-red-200 hover:bg-red-50 text-zinc-400 hover:text-red-600 cursor-pointer transition-all"
                                    onClick={() => void remove(o)}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  title="Reabrir ordem (retornar para pendente)"
                                  className="p-1.5 rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer transition-all"
                                  onClick={() => void reopen(o)}
                                >
                                  <RotateCcw size={14} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TabelaResponsiva>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* ABA: FOLHAS FÍSICAS (REGISTRO CEI/CSI)                                    */}
          {/* ========================================================================= */}
          {activeTab === 'registro' && (
            <div className="flex flex-col flex-1 min-h-0 gap-3">
              <FilterToolbar
                search={search}
                onSearchChange={setSearch}
                placeholder="Buscar por Nº de registro (ex: CSI-0001)…"
                className="mb-0 shrink-0"
              >
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { id: 'ALL' as const, label: 'Todas', contagem: statsSheets.total },
                    { id: 'retirada' as const, label: 'Retiradas', contagem: statsSheets.retiradas },
                    { id: 'conferida' as const, label: 'Conferidas', contagem: statsSheets.conferidas },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSheetStatusFilter(f.id)}
                      className={`px-2.5 py-1.5 max-md:min-h-10 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        sheetStatusFilter === f.id
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                      }`}
                    >
                      {f.label} ({f.contagem})
                    </button>
                  ))}
                </div>
                <select
                  aria-label="Filtrar por tipo de folha"
                  className="px-2.5 py-1.5 max-md:min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs font-medium text-zinc-700 cursor-pointer"
                  value={sheetKindFilter}
                  onChange={(e) => setSheetKindFilter(e.target.value as 'ALL' | Kind)}
                >
                  <option value="ALL">Entrada e Saída (Todos)</option>
                  <option value="saida">Apenas Saída (CSI)</option>
                  <option value="entrada">Apenas Entrada (CEI)</option>
                </select>
              </FilterToolbar>

              {/* Tabela de Folhas */}
              {loading ? (
                <LoadingState mensagem="Carregando folhas físicas…" />
              ) : filteredSheets.length === 0 ? (
                <EmptyState
                  titulo="Nenhuma folha física encontrada"
                  descricao="Use «Gerar Bloco de Folhas» para criar talões sequenciais numerados com layout A4 para prancheta física."
                  acao={
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setBlockKind('saida');
                        setBlockQty('10');
                        setBlockOpen(true);
                      }}
                      icon={<Plus className="h-3.5 w-3.5" />}
                    >
                      Gerar Bloco de Folhas
                    </Button>
                  }
                />
              ) : (
                <TabelaResponsiva
                  mobileCards={filteredSheets.map((s) => (
                    <div key={s.id} className="bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1">
                          <span className="inline-flex px-2.5 py-0.5 rounded-md border border-zinc-200 bg-zinc-50 font-mono text-xs font-bold text-zinc-900">
                            {s.registerNumber}
                          </span>
                          <p className="text-[11px] text-zinc-500">Emitida em {formatDate(s.createdAt)}</p>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <StatusBadge variante={s.kind === 'saida' ? 'alerta' : 'sucesso'}>
                            {s.kind === 'saida' ? 'Saída (CSI)' : 'Entrada (CEI)'}
                          </StatusBadge>
                          <StatusBadge variante={s.status === 'conferida' ? 'sucesso' : 'neutro'}>
                            {s.status === 'conferida' ? 'Conferida' : 'Retirada'}
                          </StatusBadge>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-zinc-100">
                        <Button variant="secondary" size="sm" onClick={() => printSheets([s])} icon={<Printer className="h-3.5 w-3.5" />}>
                          Imprimir
                        </Button>
                        {s.status === 'retirada' && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => openCreate(s.kind, { notes: `Ref. folha física ${s.registerNumber}` })}
                            icon={<Plus className="h-3.5 w-3.5" />}
                          >
                            Digitar ordem
                          </Button>
                        )}
                        {s.status === 'retirada' ? (
                          <Button variant="secondary" size="sm" onClick={() => void conferirSheet(s)} icon={<Archive className="h-3.5 w-3.5" />}>
                            Conferir
                          </Button>
                        ) : (
                          <Button variant="secondary" size="sm" onClick={() => void reabrirSheet(s)} icon={<RotateCcw className="h-3.5 w-3.5" />}>
                            Reabrir
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                >
                  <thead className="bg-zinc-50/80 text-zinc-500 uppercase tracking-wider text-[11px] sticky top-0 border-b border-zinc-200 backdrop-blur-xs z-10">
                    <tr>
                      <th className="text-left px-4 py-3 font-bold">Nº Registro</th>
                      <th className="text-left px-4 py-3 font-bold">Movimento</th>
                      <th className="text-left px-4 py-3 font-bold">Situação da Folha</th>
                      <th className="text-left px-4 py-3 font-bold">Data Emissão</th>
                      <th className="text-right px-4 py-3 font-bold">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredSheets.map((s) => (
                      <tr key={s.id} className="hover:bg-zinc-50/90 transition-colors">
                        <td className="px-4 py-3 font-mono font-bold text-zinc-900">
                          <span className="inline-flex px-2.5 py-1 rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-[11px]">
                            {s.registerNumber}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge variante={s.kind === 'saida' ? 'alerta' : 'sucesso'}>
                            {s.kind === 'saida' ? 'Saída (CSI)' : 'Entrada (CEI)'}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge variante={s.status === 'conferida' ? 'sucesso' : 'alerta'}>
                            {s.status === 'conferida' ? <Check size={11} /> : <Clock size={11} />}
                            {s.status === 'conferida' ? 'Conferida no Estoque' : 'Retirada (Em uso)'}
                          </StatusBadge>
                        </td>
                        <td className="px-4 py-3 text-zinc-500 font-medium">
                          {formatDate(s.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {s.status === 'retirada' && (
                              <Button
                                variant="secondary"
                                size="sm"
                                title="Abrir ordem já preenchida com referência a esta folha"
                                onClick={() => openCreate(s.kind, { notes: `Ref. folha física ${s.registerNumber}` })}
                                icon={<Plus className="h-3.5 w-3.5" />}
                              >
                                Digitar ordem
                              </Button>
                            )}
                            <button
                              type="button"
                              title="Imprimir folha em branco A4"
                              className="p-1.5 rounded-lg border border-transparent hover:border-zinc-200 hover:bg-zinc-100 text-zinc-600 hover:text-zinc-900 cursor-pointer transition-all"
                              onClick={() => printSheets([s])}
                            >
                              <Printer size={14} />
                            </button>
                            {s.status === 'retirada' ? (
                              <button
                                type="button"
                                title="Marcar folha como conferida"
                                className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer transition-all"
                                onClick={() => void conferirSheet(s)}
                              >
                                <Archive size={14} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title="Reabrir folha (voltar para retirada)"
                                className="p-1.5 rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer transition-all"
                                onClick={() => void reabrirSheet(s)}
                              >
                                <RotateCcw size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TabelaResponsiva>
              )}
            </div>
          )}

          {/* ========================================================================= */}
          {/* ABA: TIPOS DE REGISTRO                                                    */}
          {/* ========================================================================= */}
          {activeTab === 'tipos' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 flex-1 min-h-0">
              {/* Card de Cadastro e Sugestões */}
              <div className="md:col-span-1 bg-white border border-zinc-200 rounded-2xl shadow-xs p-5 flex flex-col gap-4">
                <div>
                  <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight flex items-center gap-2">
                    <Layers size={16} className="text-zinc-600" />
                    Novo Tipo de Registro
                  </h3>
                  <p className="text-xs text-zinc-500 mt-1">
                    Classifique as ordens por finalidade (ex.: Venda, Uso Interno, Doação, Manutenção).
                  </p>
                </div>

                <div className="space-y-2">
                  <input
                    className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-xs font-medium focus:border-zinc-400 focus:outline-none transition-all placeholder:text-zinc-400"
                    placeholder="Nome do tipo (ex.: Consumo Interno)"
                    value={newTypeName}
                    onChange={(e) => setNewTypeName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void saveType();
                    }}
                  />
                  <button
                    type="button"
                    disabled={typeBusy || !newTypeName.trim()}
                    onClick={() => void saveType()}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-zinc-900 text-white text-xs font-bold disabled:opacity-50 hover:bg-zinc-800 transition-all shadow-xs cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>{typeBusy ? 'Salvando…' : 'Adicionar Tipo'}</span>
                  </button>
                </div>

                {/* Sugestões Rápidas */}
                <div className="pt-3 border-t border-zinc-100">
                  <span className="text-[11px] font-bold uppercase text-zinc-400 tracking-wider block mb-2">
                    Sugestões Rápidas (1 clique)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {TYPE_SUGGESTIONS.map((sug) => {
                      const alreadyExists = types.some(
                        (t) => (t.name || '').toLowerCase() === sug.toLowerCase(),
                      );
                      return (
                        <button
                          key={sug}
                          type="button"
                          disabled={alreadyExists || typeBusy}
                          onClick={() => void saveType(sug)}
                          className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
                            alreadyExists
                              ? 'bg-zinc-50 text-zinc-300 border-zinc-200 cursor-not-allowed'
                              : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100 hover:border-zinc-300 active:scale-95'
                          }`}
                        >
                          + {sug}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Lista de Tipos Cadastrados */}
              <div className="md:col-span-2 bg-white border border-zinc-200 rounded-2xl shadow-xs p-5 flex flex-col gap-3 min-h-0">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-extrabold text-sm text-zinc-900 tracking-tight">
                      Tipos Cadastrados ({types.length})
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Utilizados para agrupar e categorizar movimentações manuais.
                    </p>
                  </div>
                  <div className="relative w-48">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                    <input
                      className="w-full pl-7 pr-3 py-1.5 text-xs border border-zinc-200 rounded-xl bg-zinc-50/50 hover:bg-white focus:bg-white focus:outline-none"
                      placeholder="Filtrar tipos…"
                      value={typeSearch}
                      onChange={(e) => setTypeSearch(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-auto border border-zinc-100 rounded-xl">
                  {filteredTypes.length === 0 ? (
                    <div className="py-12 text-center text-xs text-zinc-400">
                      Nenhum tipo de registro cadastrado ou encontrado.
                    </div>
                  ) : (
                    <ul className="divide-y divide-zinc-100">
                      {filteredTypes.map((t) => (
                        <li
                          key={t.id}
                          className="flex items-center justify-between px-4 py-3 text-xs hover:bg-zinc-50 transition-colors"
                        >
                          <div className="flex items-center gap-2.5">
                            <Tag size={14} className="text-zinc-400" />
                            <span className="font-bold text-zinc-900 text-sm">{t.name}</span>
                            <span className="text-[11px] text-zinc-400">
                              Cadastrado em {formatDate(t.createdAt)}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                            title="Remover tipo"
                            onClick={() => void deleteType(t)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </AppLayout>

      {/* ========================================================================= */}
      {/* MODAL: VISUALIZAR DETALHES DA ORDEM                                       */}
      {/* ========================================================================= */}
      <Modal
        isOpen={!!viewingOrder}
        onClose={() => setViewingOrder(null)}
        title={viewingOrder ? `Ordem ${viewingOrder.orderNumber}` : 'Detalhes da Ordem'}
        subtitle={
          viewingOrder
            ? `${viewingOrder.kind === 'saida' ? 'Controle de Saída (CSI)' : 'Controle de Entrada (CEI)'} · Emitida em ${formatDate(viewingOrder.orderDate)}`
            : ''
        }
        size="2xl"
      >
        {viewingOrder && (
          <div className="space-y-5">
            {/* Metadados e Responsáveis */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-zinc-50 p-4 rounded-2xl border border-zinc-200/80">
              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-400 tracking-wider block">
                  Tipo & Destinatário
                </span>
                <p className="font-extrabold text-sm text-zinc-900 mt-0.5">
                  {partnerLabel(viewingOrder)}
                </p>
              </div>

              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-400 tracking-wider block">
                  Situação ERP
                </span>
                <div className="mt-1">
                  {viewingOrder.status === 'POSTED' ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[11px] uppercase">
                      <CheckCircle2 size={12} /> Lançada no ERP
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[11px] uppercase">
                      <Clock size={12} /> Aberta (Pendente)
                    </span>
                  )}
                </div>
              </div>

              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-400 tracking-wider block">
                  Data & Registro
                </span>
                <p className="text-xs font-semibold text-zinc-700 mt-0.5">
                  {formatDate(viewingOrder.orderDate)}
                </p>
              </div>
            </div>

            {viewingOrder.notes && (
              <div className="bg-amber-50/60 border border-amber-200/70 p-3 rounded-xl text-xs text-amber-900">
                <strong>Observações:</strong> {viewingOrder.notes}
              </div>
            )}

            {/* Tabela de Itens */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-extrabold text-zinc-900 uppercase tracking-wider">
                  Itens da Ordem ({viewingOrder.items?.length || 0})
                </span>
              </div>
              <div className="border border-zinc-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-zinc-50 text-zinc-500 uppercase tracking-wider text-[11px] border-b border-zinc-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-bold">#</th>
                      <th className="text-left px-3 py-2 font-bold">Código</th>
                      <th className="text-left px-3 py-2 font-bold">Descrição do Material</th>
                      <th className="text-right px-3 py-2 font-bold">Quantidade</th>
                      <th className="text-center px-3 py-2 font-bold">Un</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {(viewingOrder.items || []).map((it, idx) => (
                      <tr key={idx} className="hover:bg-zinc-50">
                        <td className="px-3 py-2 text-zinc-400 font-mono text-center w-8">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 font-mono font-bold text-zinc-800">
                          {it.itemCode}
                        </td>
                        <td className="px-3 py-2 text-zinc-800 font-medium">{it.description}</td>
                        <td className="px-3 py-2 text-right font-extrabold text-zinc-900">
                          {fmtNum(it.qty)}
                        </td>
                        <td className="px-3 py-2 text-center text-zinc-500">{it.unit || 'UN'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-zinc-50/80 font-bold border-t border-zinc-200">
                    <tr>
                      <td colSpan={3} className="px-3 py-2 text-right text-zinc-600">
                        TOTAL DE UNIDADES:
                      </td>
                      <td className="px-3 py-2 text-right text-zinc-900 font-black">
                        {fmtNum(
                          (viewingOrder.items || []).reduce(
                            (acc, it) => acc + (Number(it.qty) || 0),
                            0,
                          ),
                        )}
                      </td>
                      <td className="px-3 py-2 text-center text-zinc-400">—</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Ações do Rodapé do Modal */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-200">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printOrder(viewingOrder)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-bold hover:bg-zinc-50 cursor-pointer shadow-xs"
                >
                  <Printer size={14} /> Imprimir A4
                </button>

                {viewingOrder.status === 'OPEN' && (
                  <button
                    type="button"
                    onClick={() => {
                      const ord = viewingOrder;
                      setViewingOrder(null);
                      openEdit(ord);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-bold hover:bg-zinc-50 cursor-pointer shadow-xs"
                  >
                    <Pencil size={14} /> Editar
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {viewingOrder.status === 'OPEN' ? (
                  <button
                    type="button"
                    onClick={() => void markPosted(viewingOrder)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition-all cursor-pointer shadow-xs"
                  >
                    <CheckCircle2 size={15} /> Efetivar no Estoque
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void reopen(viewingOrder)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer shadow-xs"
                  >
                    <RotateCcw size={14} /> Reabrir Ordem
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setViewingOrder(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* ========================================================================= */}
      {/* MODAL: CRIAR / EDITAR ORDEM MANUAL                                        */}
      {/* ========================================================================= */}
      <Modal
        isOpen={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? 'Editar Ordem Manual' : 'Nova Ordem Manual'}
        subtitle={`${kind === 'saida' ? 'Controle de Saída de Insumo (CSI)' : 'Controle de Entrada de Insumo (CEI)'} · Preenchimento de Itens`}
        size="2xl"
      >
        <div className="space-y-4 text-xs">
          {/* Seletor de Movimento (se for criação nova) */}
          {!editingId && (
            <div className="flex gap-2 p-1 bg-zinc-100 rounded-xl border border-zinc-200/80">
              <button
                type="button"
                className={`flex-1 py-2 rounded-lg font-extrabold text-xs transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  kind === 'saida'
                    ? 'bg-white text-zinc-900 shadow-xs border border-zinc-200/60'
                    : 'text-zinc-500 hover:text-zinc-900'
                }`}
                onClick={() => setKind('saida')}
              >
                <ArrowUpFromLine size={14} className={kind === 'saida' ? 'text-amber-600' : ''} />
                Saída de Insumo (CSI)
              </button>
              <button
                type="button"
                className={`flex-1 py-2 rounded-lg font-extrabold text-xs transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  kind === 'entrada'
                    ? 'bg-white text-zinc-900 shadow-xs border border-zinc-200/60'
                    : 'text-zinc-500 hover:text-zinc-900'
                }`}
                onClick={() => setKind('entrada')}
              >
                <ArrowDownToLine size={14} className={kind === 'entrada' ? 'text-emerald-600' : ''} />
                Entrada de Insumo (CEI)
              </button>
            </div>
          )}

          {/* Dados Gerais da Ordem */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-zinc-50/70 p-4 rounded-2xl border border-zinc-200">
            <label className="space-y-1">
              <span className="text-[11px] font-bold uppercase text-zinc-500 tracking-wider block">
                Tipo de Registro
              </span>
              <input
                list="om-modal-types"
                className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-xs font-semibold bg-white focus:outline-none focus:border-zinc-400"
                value={recordType}
                onChange={(e) => setRecordType(e.target.value)}
                placeholder="Venda, Uso Interno…"
              />
              <datalist id="om-modal-types">
                {types.map((t) => (
                  <option key={t.id} value={t.name} />
                ))}
              </datalist>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-bold uppercase text-zinc-500 tracking-wider block">
                Pessoa / Setor / Fornecedor
              </span>
              <input
                className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-xs font-semibold bg-white focus:outline-none focus:border-zinc-400"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                placeholder="Ex.: Manutenção, Edson Ferrari…"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-bold uppercase text-zinc-500 tracking-wider block">
                Data do Movimento
              </span>
              <input
                type="date"
                className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-xs font-semibold bg-white focus:outline-none focus:border-zinc-400"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
              />
            </label>

            <div className="sm:col-span-3">
              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase text-zinc-500 tracking-wider block">
                  Observações Internas (Opcional)
                </span>
                <input
                  className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-xs font-medium bg-white focus:outline-none focus:border-zinc-400 placeholder:text-zinc-400"
                  placeholder="Justificativa ou nota adicional para o lançamento ERP…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
            </div>
          </div>

          {/* Grade Dinâmica de Itens */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase text-zinc-500 tracking-wider">
                Insumos & Quantidades ({lines.length})
              </span>
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs font-bold text-zinc-900 bg-zinc-100 hover:bg-zinc-200 px-3 py-1.5 rounded-lg transition-all cursor-pointer"
                onClick={() => setLines((p) => [...p, emptyDraft()])}
              >
                <Plus size={13} /> Adicionar Linha
              </button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {lines.map((line, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white p-2.5 sm:p-2 rounded-xl border border-zinc-200 shadow-2xs relative"
                >
                  {/* Código com Autocomplete */}
                  <div className="sm:col-span-3">
                    <input
                      className="w-full border border-zinc-200 rounded-lg px-2.5 py-2 sm:py-1.5 font-mono text-xs font-bold bg-zinc-50 focus:bg-white focus:border-zinc-400 focus:outline-none"
                      placeholder="Código item"
                      value={line.itemCode}
                      onChange={(e) => {
                        const v = e.target.value;
                        setLines((p) => p.map((l, i) => (i === idx ? { ...l, itemCode: v } : l)));
                        setActiveLineIdx(idx);
                        setItemQuery(v);
                      }}
                      onFocus={() => {
                        setActiveLineIdx(idx);
                        setItemQuery(line.itemCode || line.description);
                      }}
                    />
                  </div>

                  {/* Descrição (também dispara autocomplete) */}
                  <div className="sm:col-span-5">
                    <input
                      className="w-full border border-zinc-200 rounded-lg px-2.5 py-2 sm:py-1.5 text-xs bg-white focus:border-zinc-400 focus:outline-none"
                      placeholder="Descrição do insumo (ou busque pelo nome)…"
                      value={line.description}
                      onChange={(e) => {
                        const v = e.target.value;
                        setLines((p) => p.map((l, i) => (i === idx ? { ...l, description: v } : l)));
                        setActiveLineIdx(idx);
                        setItemQuery(v);
                      }}
                      onFocus={() => {
                        setActiveLineIdx(idx);
                        setItemQuery(line.description || line.itemCode);
                      }}
                    />
                  </div>

                  {/* Quantidade, Unidade e Remover */}
                  <div className="sm:col-span-4 grid grid-cols-12 gap-2 items-center">
                    <div className="col-span-6">
                      <input
                        type="number"
                        step="any"
                        className="w-full border border-zinc-200 rounded-lg px-2 py-2 sm:py-1.5 text-xs text-right font-bold bg-white focus:border-zinc-400 focus:outline-none"
                        placeholder="Qtd"
                        value={line.qty}
                        onChange={(e) =>
                          setLines((p) => p.map((l, i) => (i === idx ? { ...l, qty: e.target.value } : l)))
                        }
                      />
                    </div>
                    <div className="col-span-4">
                      <input
                        className="w-full border border-zinc-200 rounded-lg px-1.5 py-2 sm:py-1.5 text-xs text-center font-bold uppercase bg-zinc-50 focus:bg-white focus:border-zinc-400 focus:outline-none"
                        value={line.unit}
                        onChange={(e) =>
                          setLines((p) => p.map((l, i) => (i === idx ? { ...l, unit: e.target.value } : l)))
                        }
                      />
                    </div>
                    <div className="col-span-2 text-center">
                      <button
                        type="button"
                        className="p-2 sm:p-1.5 text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer transition-colors"
                        title="Excluir item"
                        onClick={() => setLines((p) => (p.length <= 1 ? [emptyDraft()] : p.filter((_, i) => i !== idx)))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Popover de Resultados do Autocomplete (código ou descrição + saldo atual) */}
                  {activeLineIdx === idx && (itemHits.length > 0 || itemHitsLoading) && (
                    <div className="sm:col-span-12 bg-white border border-zinc-200 rounded-xl shadow-lg max-h-48 overflow-y-auto divide-y divide-zinc-100 mt-1">
                      {itemHitsLoading ? (
                        <div className="p-3 text-center text-zinc-400 text-[11px]">Buscando insumos…</div>
                      ) : (
                        itemHits.map((h) => (
                          <button
                            key={h.code}
                            type="button"
                            className="w-full text-left px-3 py-2 text-xs hover:bg-zinc-50 cursor-pointer flex items-center justify-between gap-2"
                            onClick={() => pickItem(idx, h)}
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-extrabold text-zinc-900 mr-2">{h.code}</span>
                              <span className="text-zinc-700 truncate">{h.description}</span>
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-zinc-500 shrink-0">
                              {h.stock != null ? `Saldo: ${fmtNum(h.stock)} ` : ''}{h.unit}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Resumo de Linhas e Quantidades */}
            <div className="flex items-center justify-between bg-zinc-50 p-3 rounded-xl border border-zinc-200/80 text-xs">
              <span className="font-semibold text-zinc-600">
                Total de Linhas Válidas: <strong className="text-zinc-900">{draftTotals.count}</strong>
              </span>
              <span className="font-semibold text-zinc-600">
                Soma das Quantidades: <strong className="text-zinc-900 font-mono text-sm">{fmtNum(draftTotals.sumQty)}</strong>
              </span>
            </div>
          </div>

          {/* Botões de Ação */}
          <div className="pt-3 border-t border-zinc-200 flex justify-end gap-2">
            <button
              type="button"
              className="px-4 py-2 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              onClick={() => setEditorOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold disabled:opacity-50 hover:bg-zinc-800 transition-all cursor-pointer shadow-xs"
              onClick={() => void saveOrder()}
            >
              {saving ? 'Salvando…' : editingId ? 'Salvar Alterações' : 'Criar Ordem Manual'}
            </button>
          </div>
        </div>
      </Modal>

      {/* ========================================================================= */}
      {/* MODAL: GERAR BLOCO DE FOLHAS                                              */}
      {/* ========================================================================= */}
      <Modal
        isOpen={blockOpen}
        onClose={() => setBlockOpen(false)}
        title="Gerar Bloco de Folhas Físicas"
        subtitle="Criação sequencial de folhas impressas CEI/CSI para prancheta de controle manual"
        size="md"
      >
        <div className="space-y-4 text-xs">
          {/* Seletor do Tipo de Folha */}
          <div>
            <span className="text-[11px] font-bold uppercase text-zinc-500 tracking-wider block mb-1.5">
              Tipo de Folha Física
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setBlockKind('saida')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  blockKind === 'saida'
                    ? 'border-amber-400 bg-amber-50/50 shadow-2xs'
                    : 'border-zinc-200 hover:border-zinc-300'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold text-zinc-900">
                  <ArrowUpFromLine size={14} className="text-amber-600" />
                  <span>Saída (CSI)</span>
                </div>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Controle de Saída de Insumo para produção ou uso.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setBlockKind('entrada')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  blockKind === 'entrada'
                    ? 'border-emerald-400 bg-emerald-50/50 shadow-2xs'
                    : 'border-zinc-200 hover:border-zinc-300'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold text-zinc-900">
                  <ArrowDownToLine size={14} className="text-emerald-600" />
                  <span>Entrada (CEI)</span>
                </div>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Controle de Entrada de Insumo no almoxarifado.
                </p>
              </button>
            </div>
          </div>

          {/* Quantidade de Folhas */}
          <div>
            <span className="text-[11px] font-bold uppercase text-zinc-500 tracking-wider block mb-1.5">
              Quantidade de Folhas a Gerar
            </span>
            <div className="flex items-center gap-2 mb-2">
              {['5', '10', '20', '50'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setBlockQty(preset)}
                  className={`flex-1 py-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                    blockQty === preset
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                  }`}
                >
                  {preset} folhas
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={100}
              className="w-full border border-zinc-200 rounded-xl px-3 py-2 text-xs font-semibold bg-white focus:outline-none focus:border-zinc-400"
              value={blockQty}
              onChange={(e) => setBlockQty(e.target.value)}
              placeholder="Ou digite a quantidade…"
            />
          </div>

          <div className="bg-zinc-50 p-3 rounded-xl border border-zinc-200/80 text-[11px] text-zinc-500 leading-relaxed">
            As folhas serão criadas com números sequenciais únicos (ex.: CSI-0001, CSI-0002) no status <strong>Retirada</strong> e prontas para impressão A4 oficial.
          </div>

          {/* Ações */}
          <div className="pt-3 border-t border-zinc-200 flex justify-end gap-2">
            <button
              type="button"
              className="px-4 py-2 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              onClick={() => setBlockOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={blockBusy}
              className="px-5 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold disabled:opacity-50 hover:bg-zinc-800 transition-all cursor-pointer shadow-xs"
              onClick={() => void generateBlock()}
            >
              {blockBusy ? 'Gerando…' : 'Gerar e Imprimir'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        aberto={sheetsToPrintConfirm !== null}
        titulo="Imprimir folhas geradas"
        mensagem={
          sheetsToPrintConfirm
            ? `${sheetsToPrintConfirm.length} folha(s) gerada(s) sequencialmente. Deseja imprimir agora em formato A4?`
            : ''
        }
        confirmarTexto="Imprimir agora"
        cancelarTexto="Agora não"
        onConfirmar={() => {
          const list = sheetsToPrintConfirm;
          setSheetsToPrintConfirm(null);
          if (list) printSheets(list);
        }}
        onFechar={() => setSheetsToPrintConfirm(null)}
      />
    </>
  );
}
