import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Search,
  X,
  Plus,
  CheckCircle2,
  PauseCircle,
  Clock,
  Pencil,
  Trash2,
  RefreshCw,
  Eye,
  History,
  Check,
  AlertTriangle,
  Package,
} from 'lucide-react';
import { apiJson } from '../../../geral/lib/http';
import { cn } from '../../../geral/lib/utils';
import Drawer from '../../../geral/components/ui/Drawer';
import { formatDateOnly } from '../lib/datas';
import { loteRowKey, rotuloLote } from '../lib/lotes';
import ConferenciaAdicionarDrawer from '../modais/ConferenciaAdicionarDrawer';
import ConferenciaItemDrawer from '../modais/ConferenciaItemDrawer';
import type {
  AcompanhamentoLote,
  ConferenciaItem,
  ConferenciaListaResponse,
  ConferenciaLoteGrupo,
  ConferenciaStatus,
  ProgramacaoEnvaseItem,
  ProgramacaoRotulagemItem,
} from '../lib/tipos';

export interface QuadroOrdensProps {
  executeStatusUpdate: (
    loteNumber: string,
    newStatus: string,
    motivoEspera: string | null,
    resetConfirmado?: boolean,
    motivoReset?: string
  ) => Promise<void>;
  fetchLotes: () => Promise<void>;
  filteredOrdensParciais: AcompanhamentoLote[];
  handleOpenHistory: (lote: AcompanhamentoLote) => Promise<void>;
  loading: boolean;
  multiProductLoteNumbers: Set<string>;
  ordensParciais: AcompanhamentoLote[];
  ordensSearch: string;
  setOrdensSearch: React.Dispatch<React.SetStateAction<string>>;
  setParcialModalLote: (lote: AcompanhamentoLote) => void;
  setSelectedLoteDetails: React.Dispatch<
    React.SetStateAction<{
      lote: AcompanhamentoLote | ProgramacaoEnvaseItem | ProgramacaoRotulagemItem;
      etapa: 'pesagem' | 'producao' | 'rotulagem' | 'envase' | 'ordens';
    } | null>
  >;
  showToast: (text: string, type?: 'success' | 'error') => void;
  onConferenciaChanged?: () => void;
}

type FiltroConferencia = 'todos' | ConferenciaStatus;

interface RemocaoPreviaState {
  tipo: 'lote' | 'item';
  itemId?: number;
  loteNumber: string;
  removidos: number;
  produtos: { productCode: string; productDescription: string; statusConferencia: string }[];
  motivo: string;
}

function textoUnidadesConf(item: { quantityUn?: number; pesoDesconhecido?: boolean }): string {
  if (item.pesoDesconhecido) return '—';
  return `${Math.round(item.quantityUn || 0).toLocaleString('pt-BR')} un`;
}

function getEtiquetaQuadroClass(status: string): string {
  switch (status) {
    case 'concluido':
    case 'liberado':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'parado':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'em_andamento':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-zinc-50 text-zinc-900 border-zinc-200';
  }
}

function getAtrasoStyle(dias: number | null | undefined) {
  if (dias === null || dias === undefined) {
    return {
      label: 'Sem data',
      badgeClass: 'bg-zinc-100 text-zinc-600 border-zinc-200',
      borderClass: 'border-l-4 border-l-zinc-300',
    };
  }
  if (dias >= 7) {
    return {
      label: `há ${dias} dias`,
      badgeClass: 'bg-red-50 text-red-700 border-red-200',
      borderClass: 'border-l-4 border-l-red-500',
    };
  }
  if (dias >= 3) {
    return {
      label: `há ${dias} dias`,
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      borderClass: 'border-l-4 border-l-amber-400',
    };
  }
  if (dias === 0) {
    return {
      label: 'Hoje',
      badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
      borderClass: 'border-l-4 border-l-zinc-300',
    };
  }
  if (dias === 1) {
    return {
      label: 'Ontem',
      badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
      borderClass: 'border-l-4 border-l-zinc-300',
    };
  }
  return {
    label: `há ${dias} dias`,
    badgeClass: 'bg-zinc-100 text-zinc-700 border-zinc-200',
    borderClass: 'border-l-4 border-l-zinc-300',
  };
}

function getStatusBadge(status: ConferenciaStatus) {
  switch (status) {
    case 'ok':
      return { label: 'OK', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    case 'parado':
      return { label: 'Parado', className: 'bg-red-50 text-red-700 border-red-200' };
    case 'parcial':
      return { label: 'Parcial', className: 'bg-amber-50 text-amber-800 border-amber-200' };
    default:
      return { label: 'Pendente', className: 'bg-zinc-100 text-zinc-700 border-zinc-200' };
  }
}

export default function QuadroOrdens({
  executeStatusUpdate,
  fetchLotes,
  filteredOrdensParciais,
  handleOpenHistory,
  loading,
  multiProductLoteNumbers,
  ordensParciais,
  ordensSearch,
  setOrdensSearch,
  setParcialModalLote,
  setSelectedLoteDetails,
  showToast,
  onConferenciaChanged,
}: QuadroOrdensProps) {
  const [conferenciaData, setConferenciaData] = useState<ConferenciaListaResponse>({
    lotes: [],
    resumo: { totalLotes: 0, totalItens: 0, pendentes: 0, ok: 0, parados: 0, parciais: 0 },
  });
  const [loadingConf, setLoadingConf] = useState(false);
  const [statusFiltro, setStatusFiltro] = useState<FiltroConferencia>('todos');
  const [mobileTab, setMobileTab] = useState<'conferencia' | 'parciais'>('conferencia');
  const [showAddDrawer, setShowAddDrawer] = useState(false);
  const [editItem, setEditItem] = useState<{ item: ConferenciaItem; initialStatus?: ConferenciaStatus } | null>(null);
  const [savingItemId, setSavingItemId] = useState<number | null>(null);
  const [remocaoPrevia, setRemocaoPrevia] = useState<RemocaoPreviaState | null>(null);
  const [removendo, setRemovendo] = useState(false);

  const carregarConferencia = useCallback(async () => {
    setLoadingConf(true);
    try {
      const data = await apiJson<ConferenciaListaResponse>('/api/administrativo/conferencia-lotes');
      if (data && Array.isArray(data.lotes)) {
        setConferenciaData(data);
        onConferenciaChanged?.();
      }
    } catch (e: any) {
      showToast(e?.message || 'Erro ao carregar conferência de lotes.', 'error');
    } finally {
      setLoadingConf(false);
    }
  }, [showToast]);

  useEffect(() => {
    carregarConferencia();
  }, [carregarConferencia]);

  const atualizarTudo = async () => {
    await Promise.all([carregarConferencia(), fetchLotes()]);
  };

  const marcarStatusRapido = async (item: ConferenciaItem, status: ConferenciaStatus) => {
    setSavingItemId(item.id);
    try {
      await apiJson(`/api/administrativo/conferencia-lotes/itens/${item.id}?confirmar=true`, {
        method: 'POST',
        body: JSON.stringify({
          statusConferencia: status,
          motivo: status === 'ok' ? null : item.motivo || null,
          quantidadeParcial: status === 'parcial' ? item.quantidadeParcial ?? null : null,
        }),
      });
      await carregarConferencia();
      showToast(`Lote #${item.loteNumber} (${item.productCode || 'item'}) marcado como ${status.toUpperCase()}.`);
    } catch (e: any) {
      showToast(e?.message || 'Não foi possível atualizar o status.', 'error');
    } finally {
      setSavingItemId(null);
    }
  };

  const pedirRemocaoLote = async (loteNumber: string) => {
    try {
      const previa = await apiJson<any>(
        `/api/administrativo/conferencia-lotes/${encodeURIComponent(loteNumber)}`,
        { method: 'DELETE' }
      );
      const res = previa?.resultado || previa;
      setRemocaoPrevia({
        tipo: 'lote',
        loteNumber: res?.loteNumber || loteNumber,
        removidos: Number(res?.removidos || 0),
        produtos: Array.isArray(res?.produtos) ? res.produtos : [],
        motivo: 'Removido do quadro',
      });
    } catch (e: any) {
      showToast(e?.message || 'Não foi possível carregar prévia de remoção.', 'error');
    }
  };

  const pedirRemocaoItem = async (item: ConferenciaItem) => {
    try {
      const previa = await apiJson<any>(
        `/api/administrativo/conferencia-lotes/itens/${item.id}`,
        { method: 'DELETE' }
      );
      const res = previa?.resultado || previa;
      setRemocaoPrevia({
        tipo: 'item',
        itemId: item.id,
        loteNumber: res?.loteNumber || item.loteNumber,
        removidos: 1,
        produtos: [
          {
            productCode: res?.productCode || item.productCode,
            productDescription: res?.productDescription || item.productDescription,
            statusConferencia: res?.statusConferencia || item.statusConferencia,
          },
        ],
        motivo: 'Produto removido deste lote',
      });
    } catch (e: any) {
      showToast(e?.message || 'Não foi possível carregar prévia de remoção do item.', 'error');
    }
  };

  const confirmarRemocaoLote = async () => {
    if (!remocaoPrevia) return;
    const motivo = remocaoPrevia.motivo.trim() || 'Removido do quadro';
    setRemovendo(true);
    try {
      const url =
        remocaoPrevia.tipo === 'item' && remocaoPrevia.itemId
          ? `/api/administrativo/conferencia-lotes/itens/${remocaoPrevia.itemId}?confirmar=true&motivo=${encodeURIComponent(motivo)}`
          : `/api/administrativo/conferencia-lotes/${encodeURIComponent(remocaoPrevia.loteNumber)}?confirmar=true&motivo=${encodeURIComponent(motivo)}`;
      await apiJson(url, { method: 'DELETE' });
      await carregarConferencia();
      showToast(
        remocaoPrevia.tipo === 'item'
          ? `Produto removido do lote #${remocaoPrevia.loteNumber}.`
          : `Lote #${remocaoPrevia.loteNumber} removido da conferência.`
      );
      setRemocaoPrevia(null);
    } catch (e: any) {
      showToast(e?.message || 'Erro ao remover.', 'error');
    } finally {
      setRemovendo(false);
    }
  };

  // Filtragem local dos grupos de conferência (mantém produtos do mesmo lote juntos)
  const gruposFiltrados = useMemo(() => {
    const q = ordensSearch.trim().toLowerCase();
    return conferenciaData.lotes.filter((g) => {
      const bateBusca =
        !q ||
        g.loteNumber.toLowerCase().includes(q) ||
        g.itens.some(
          (i) =>
            i.productCode.toLowerCase().includes(q) ||
            i.productDescription.toLowerCase().includes(q) ||
            (i.motivo || '').toLowerCase().includes(q) ||
            (i.etiquetasQuadro || []).some((t) => t.texto.toLowerCase().includes(q))
        );
      const bateStatus =
        statusFiltro === 'todos' || g.itens.some((i) => i.statusConferencia === statusFiltro);
      return bateBusca && bateStatus;
    });
  }, [conferenciaData.lotes, ordensSearch, statusFiltro]);

  // Itens marcados como Parcial na Conferência (para exibir no quadro de Ordens Parciais)
  const parciaisDaConferencia = useMemo(() => {
    const q = ordensSearch.trim().toLowerCase();
    const lista: { grupo: ConferenciaLoteGrupo; item: ConferenciaItem }[] = [];
    for (const g of conferenciaData.lotes) {
      for (const item of g.itens) {
        if (item.statusConferencia !== 'parcial') continue;
        if (q) {
          const bate =
            g.loteNumber.toLowerCase().includes(q) ||
            item.productCode.toLowerCase().includes(q) ||
            item.productDescription.toLowerCase().includes(q) ||
            (item.motivo || '').toLowerCase().includes(q);
          if (!bate) continue;
        }
        lista.push({ grupo: g, item });
      }
    }
    return lista;
  }, [conferenciaData.lotes, ordensSearch]);

  // Ordens parciais legadas sem duplicar o mesmo (lote, produto) já exibido pela conferência
  const parciaisLegadasSemDuplicar = useMemo(() => {
    const chavesConf = new Set(
      parciaisDaConferencia.map(
        ({ item }) =>
          `${item.loteNumber.trim().toLowerCase()}__${item.productCode.trim().toLowerCase()}`
      )
    );
    return filteredOrdensParciais.filter((l) => {
      const k = `${(l.loteNumber || '').trim().toLowerCase()}__${(l.productCode || '').trim().toLowerCase()}`;
      return !chavesConf.has(k);
    });
  }, [parciaisDaConferencia, filteredOrdensParciais]);

  const totalParciaisVisiveis = parciaisDaConferencia.length + parciaisLegadasSemDuplicar.length;
  const totalParciaisBase = conferenciaData.resumo.parciais + ordensParciais.length;

  return (
    <div className="space-y-4 min-w-0">
      {/* Cabeçalho enxuto HSL Zinc (sem cards de KPI) */}
      <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-zinc-200 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2.5 bg-zinc-900 text-white rounded-xl shrink-0">
              <CheckSquare className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-extrabold text-zinc-900 tracking-tight">
                  Conferência de Lotes e Embalagens
                </h2>
                <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-zinc-100 text-zinc-900 border border-zinc-200">
                  {conferenciaData.resumo.totalLotes} lotes
                </span>
                {conferenciaData.resumo.parados > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-red-50 text-red-700 border border-red-200">
                    {conferenciaData.resumo.parados} parado(s)
                  </span>
                )}
                {totalParciaisBase > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-50 text-amber-800 border border-amber-200">
                    {totalParciaisBase} parcial(is)
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-500 mt-0.5">
                Colete lotes pelo número, confira embalagens por produto (ordenados pelos mais atrasados) e acompanhe ordens parciais.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative basis-full sm:basis-auto sm:w-64 min-w-0">
              <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={ordensSearch}
                onChange={(e) => setOrdensSearch(e.target.value)}
                placeholder="Buscar lote, produto ou motivo..."
                className="w-full min-h-[44px] sm:min-h-[38px] bg-zinc-50 border border-zinc-200 rounded-xl pl-8 pr-8 py-1.5 text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900 placeholder:text-zinc-400"
              />
              {ordensSearch && (
                <button
                  type="button"
                  onClick={() => setOrdensSearch('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={atualizarTudo}
              className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] inline-flex items-center justify-center border border-zinc-200 hover:bg-zinc-50 text-zinc-700 rounded-xl transition-colors cursor-pointer"
              title="Atualizar lista"
              aria-label="Atualizar lista"
            >
              <RefreshCw className={cn('h-4 w-4', (loading || loadingConf) && 'animate-spin')} />
            </button>

            <button
              type="button"
              onClick={() => setShowAddDrawer(true)}
              className="min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 shadow-2xs"
            >
              <Plus className="h-4 w-4" />
              <span>Adicionar lote</span>
            </button>
          </div>
        </div>

        {/* Pílulas de filtro por status */}
        <div className="pt-2.5 border-t border-zinc-100 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'todos', label: 'Todos', count: conferenciaData.resumo.totalLotes },
              { id: 'pendente', label: 'Pendentes', count: conferenciaData.resumo.pendentes },
              { id: 'parado', label: 'Parados', count: conferenciaData.resumo.parados },
              { id: 'parcial', label: 'Parciais', count: conferenciaData.resumo.parciais },
              { id: 'ok', label: 'OK', count: conferenciaData.resumo.ok },
            ] as { id: FiltroConferencia; label: string; count: number }[]
          ).map((f) => {
            const ativo = statusFiltro === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFiltro(f.id)}
                className={cn(
                  'min-h-[36px] max-md:min-h-[44px] px-3 py-1 rounded-full text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1.5',
                  ativo
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                )}
              >
                <span>{f.label}</span>
                <span
                  className={cn(
                    'text-[11px] font-mono px-1.5 py-0.2 rounded-full',
                    ativo ? 'bg-white/20 text-white' : 'bg-zinc-200/80 text-zinc-700'
                  )}
                >
                  {f.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Seletor de visualização no celular (< lg) */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 bg-zinc-200/70 p-1 rounded-xl">
        <button
          type="button"
          onClick={() => setMobileTab('conferencia')}
          className={cn(
            'min-h-[44px] px-3 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5',
            mobileTab === 'conferencia' ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-600'
          )}
        >
          <span>Conferência</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-800">
            {gruposFiltrados.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('parciais')}
          className={cn(
            'min-h-[44px] px-3 py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center gap-1.5',
            mobileTab === 'parciais' ? 'bg-white text-zinc-900 shadow-2xs' : 'text-zinc-600'
          )}
        >
          <span>Ordens Parciais</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
            {totalParciaisVisiveis}
          </span>
        </button>
      </div>

      {/* GRID PRINCIPAL: 2 COLUNAS (CONFERÊNCIA DE LOTES/EMBALAGENS | ORDENS PARCIAIS) */}
      <div className="grid grid-cols-12 gap-4 items-start">
        {/* COLUNA 1: CONFERÊNCIA DE LOTES E EMBALAGENS */}
        <section
          className={cn(
            'col-span-12 lg:col-span-7 xl:col-span-8 bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden flex flex-col min-w-0',
            mobileTab !== 'conferencia' && 'hidden lg:flex'
          )}
        >
          <div className="bg-zinc-900 px-4 py-3 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Package className="h-4 w-4 text-zinc-300 shrink-0" />
              <span className="text-sm font-extrabold tracking-tight truncate">
                Lotes Coletados para Conferência
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-white/15 text-white shrink-0">
                {gruposFiltrados.length}
              </span>
            </div>
            <span className="text-[11px] text-zinc-300 hidden sm:inline shrink-0">
              Mais atrasados no topo
            </span>
          </div>

          <div className="p-3 bg-zinc-50/50 lg:max-h-[760px] lg:overflow-y-auto space-y-3">
            {gruposFiltrados.length === 0 ? (
              <div className="py-14 text-center text-zinc-500 border border-dashed border-zinc-200 rounded-xl p-4 bg-white space-y-3">
                <Package className="h-8 w-8 mx-auto text-zinc-300" />
                <div>
                  <p className="text-xs font-bold text-zinc-700">
                    {ordensSearch || statusFiltro !== 'todos'
                      ? 'Nenhum lote encontrado com os filtros atuais'
                      : 'Nenhum lote coletado na conferência'}
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    {ordensSearch || statusFiltro !== 'todos'
                      ? 'Limpe a busca ou troque o filtro para visualizar os demais lotes.'
                      : 'Clique em "+ Adicionar lote" para puxar lotes do ERP e conferir as embalagens.'}
                  </p>
                </div>
                {!ordensSearch && statusFiltro === 'todos' && (
                  <button
                    type="button"
                    onClick={() => setShowAddDrawer(true)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Adicionar lote</span>
                  </button>
                )}
              </div>
            ) : (
              gruposFiltrados.map((grupo) => {
                const atraso = getAtrasoStyle(grupo.diasAtraso);
                return (
                  <article
                    key={grupo.loteNumber}
                    className={cn(
                      'bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-3 min-w-0',
                      atraso.borderClass
                    )}
                  >
                    {/* Cabeçalho do Lote */}
                    <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-zinc-100">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className="font-mono font-extrabold text-xs px-2.5 py-0.5 rounded-lg bg-zinc-900 text-white">
                          #{grupo.loteNumber}
                        </span>
                        <span className="text-xs font-mono font-semibold text-zinc-700">
                          {grupo.dataLote ? formatDateOnly(grupo.dataLote) : 'Sem data'}
                        </span>
                        <span
                          className={cn(
                            'text-[11px] font-bold px-2 py-0.5 rounded-md border',
                            atraso.badgeClass
                          )}
                        >
                          {atraso.label}
                        </span>
                        {grupo.multiProduto && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-800 border border-zinc-200 font-mono">
                            {grupo.itens.length} produtos
                          </span>
                        )}
                        {grupo.erpStatus && (
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-50 text-zinc-600 border border-zinc-200">
                            {grupo.erpStatus}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => pedirRemocaoLote(grupo.loteNumber)}
                        className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center text-zinc-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer shrink-0"
                        title="Remover lote da conferência"
                        aria-label={`Remover lote ${grupo.loteNumber}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Lista de produtos do lote (independentes para status e motivo) */}
                    <div className="space-y-2.5">
                      {grupo.itens.map((item) => {
                        const badge = getStatusBadge(item.statusConferencia);
                        const busy = savingItemId === item.id;
                        return (
                          <div
                            key={item.id}
                            className={cn(
                              'rounded-xl border p-3 space-y-2.5 min-w-0',
                              item.statusConferencia === 'parado'
                                ? 'bg-red-50/40 border-red-200'
                                : item.statusConferencia === 'parcial'
                                ? 'bg-amber-50/40 border-amber-200'
                                : item.statusConferencia === 'ok'
                                ? 'bg-emerald-50/30 border-emerald-200'
                                : 'bg-zinc-50/60 border-zinc-200'
                            )}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-xs font-extrabold text-zinc-900">
                                    {item.productCode || 'SEM-COD'}
                                  </span>
                                  <span
                                    className={cn(
                                      'text-[11px] font-bold px-2 py-0.5 rounded-md border',
                                      badge.className
                                    )}
                                  >
                                    {badge.label}
                                  </span>
                                </div>
                                <p className="text-xs font-semibold text-zinc-800 mt-0.5 break-words">
                                  {item.productDescription || 'Sem descrição'}
                                </p>
                                <div className="text-[11px] font-mono text-zinc-500 mt-1 flex items-center gap-2 flex-wrap">
                                  <span title={item.pesoDesconhecido ? 'Produto sem peso unitário cadastrado' : undefined}>
                                    {textoUnidadesConf(item)}
                                  </span>
                                  <span>•</span>
                                  <span>{Number(item.quantityKg || 0).toLocaleString('pt-BR')} kg</span>
                                  {item.statusConferencia === 'parcial' &&
                                    item.quantidadeParcial !== null &&
                                    item.quantidadeParcial !== undefined && (
                                      <>
                                        <span>•</span>
                                        <span className="font-bold text-amber-800">
                                          Parcial: {Number(item.quantidadeParcial).toLocaleString('pt-BR')} un
                                        </span>
                                      </>
                                    )}
                                </div>
                                {Array.isArray(item.etiquetasQuadro) && item.etiquetasQuadro.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 mt-2">
                                    {item.etiquetasQuadro.map((tag, tidx) => (
                                      <span
                                        key={`${tag.etapa}-${tidx}`}
                                        className={cn(
                                          'text-[11px] font-bold px-2 py-0.5 rounded-md border',
                                          getEtiquetaQuadroClass(tag.status)
                                        )}
                                      >
                                        {tag.texto}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>

                              {/* Ações individuais por produto */}
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => marcarStatusRapido(item, 'ok')}
                                  className={cn(
                                    'min-h-[44px] sm:min-h-[34px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1',
                                    item.statusConferencia === 'ok'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-zinc-700 border-zinc-200 hover:border-emerald-400 hover:text-emerald-700'
                                  )}
                                  title="Marcar embalagem OK"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>OK</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setEditItem({ item, initialStatus: 'parado' })}
                                  className={cn(
                                    'min-h-[44px] sm:min-h-[34px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1',
                                    item.statusConferencia === 'parado'
                                      ? 'bg-red-600 text-white border-red-600'
                                      : 'bg-white text-zinc-700 border-zinc-200 hover:border-red-400 hover:text-red-700'
                                  )}
                                  title="Marcar como parado com motivo"
                                >
                                  <PauseCircle className="h-3.5 w-3.5" />
                                  <span>Parado</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setEditItem({ item, initialStatus: 'parcial' })}
                                  className={cn(
                                    'min-h-[44px] sm:min-h-[34px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer inline-flex items-center gap-1',
                                    item.statusConferencia === 'parcial'
                                      ? 'bg-amber-600 text-white border-amber-600'
                                      : 'bg-white text-zinc-700 border-zinc-200 hover:border-amber-400 hover:text-amber-800'
                                  )}
                                  title="Marcar como parcial e enviar para Ordens Parciais"
                                >
                                  <Clock className="h-3.5 w-3.5" />
                                  <span>Parcial</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setEditItem({ item })}
                                  className="min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center rounded-lg bg-white border border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer"
                                  title="Editar status e motivo"
                                  aria-label="Editar conferência do produto"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>

                                {grupo.multiProduto && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => pedirRemocaoItem(item)}
                                    className="min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] inline-flex items-center justify-center rounded-lg bg-white border border-zinc-200 text-zinc-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                    title="Remover apenas este produto do lote"
                                    aria-label={`Remover produto ${item.productCode}`}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {item.motivo && (
                              <div className="rounded-lg bg-white/90 border border-zinc-200 px-3 py-2 flex items-start justify-between gap-2 text-xs">
                                <div className="flex items-start gap-2 min-w-0">
                                  <AlertTriangle
                                    className={cn(
                                      'h-3.5 w-3.5 mt-0.5 shrink-0',
                                      item.statusConferencia === 'parado'
                                        ? 'text-red-600'
                                        : 'text-amber-600'
                                    )}
                                  />
                                  <span className="text-zinc-800 font-medium break-words">
                                    {item.motivo}
                                  </span>
                                </div>
                                {item.atualizadoPor && (
                                  <span className="text-[11px] text-zinc-400 shrink-0">
                                    {item.atualizadoPor}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>

        {/* COLUNA 2: ORDENS PARCIAIS (MANTIDA) */}
        <section
          className={cn(
            'col-span-12 lg:col-span-5 xl:col-span-4 bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden flex flex-col min-w-0',
            mobileTab !== 'parciais' && 'hidden lg:flex'
          )}
        >
          <div className="bg-zinc-900 px-4 py-3 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="h-4 w-4 text-zinc-300 shrink-0" />
              <span className="text-sm font-extrabold tracking-tight truncate">Ordens Parciais</span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-white/15 text-white shrink-0">
                {totalParciaisVisiveis}
              </span>
            </div>
          </div>

          <div className="p-2.5 bg-zinc-50 border-b border-zinc-200">
            <p className="text-[11px] text-zinc-600 font-medium">
              Lotes marcados como parciais na conferência ou com envase parcial em fábrica.
            </p>
          </div>

          <div className="p-3 bg-zinc-50/50 lg:max-h-[710px] lg:overflow-y-auto space-y-2.5">
            {totalParciaisVisiveis === 0 ? (
              <div className="py-14 text-center text-zinc-400 border border-dashed border-zinc-200 rounded-xl p-4 bg-white">
                <Clock className="h-8 w-8 mx-auto mb-2 text-zinc-300" />
                <p className="text-xs font-bold text-zinc-700">Nenhuma ordem parcial ativa</p>
                <p className="text-[11px] text-zinc-400 mt-1">
                  {ordensSearch
                    ? `Nenhuma ordem parcial correspondente à busca "${ordensSearch}".`
                    : 'Marque um lote/produto como Parcial na conferência ao lado para exibi-lo aqui.'}
                </p>
              </div>
            ) : (
              <>
                {parciaisDaConferencia.map(({ grupo, item }) => {
                  const atraso = getAtrasoStyle(grupo.diasAtraso);
                  const totalQty = Number(item.quantityUn) || 0;
                  const parcialQty = Number(item.quantidadeParcial) || 0;
                  const pct =
                    totalQty > 0 && parcialQty > 0
                      ? Math.min(100, Math.round((parcialQty / totalQty) * 100))
                      : null;

                  return (
                    <div
                      key={`conf-parcial-${item.id}`}
                      className={cn(
                        'bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-2.5 min-w-0',
                        atraso.borderClass
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-100">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-extrabold text-xs px-2.5 py-0.5 rounded-lg bg-zinc-900 text-white">
                            #{item.loteNumber}
                          </span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                            Parcial{pct !== null ? ` (${pct}%)` : ''}
                          </span>
                          {grupo.dataLote && (
                            <span className={cn('text-[11px] font-bold px-1.5 py-0.5 rounded border', atraso.badgeClass)}>
                              {formatDateOnly(grupo.dataLote)} • {atraso.label}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-xs font-bold text-zinc-900 break-words">
                          {item.productCode} — {item.productDescription}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                          {textoUnidadesConf(item)} • {Number(item.quantityKg || 0).toLocaleString('pt-BR')} kg
                        </div>
                        {Array.isArray(item.etiquetasQuadro) && item.etiquetasQuadro.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {item.etiquetasQuadro.map((tag, tidx) => (
                              <span
                                key={`${tag.etapa}-${tidx}`}
                                className={cn(
                                  'text-[11px] font-bold px-1.5 py-0.5 rounded border',
                                  getEtiquetaQuadroClass(tag.status)
                                )}
                              >
                                {tag.texto}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {parcialQty > 0 && (
                        <div className="space-y-1 bg-zinc-50 p-2 rounded-lg border border-zinc-100">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="font-bold text-zinc-900">
                              {parcialQty.toLocaleString('pt-BR')}{' '}
                              {totalQty > 0 && (
                                <span className="font-normal text-zinc-500">
                                  de {Math.round(totalQty).toLocaleString('pt-BR')} un
                                </span>
                              )}
                            </span>
                            {pct !== null && <span className="font-bold text-zinc-700">{pct}%</span>}
                          </div>
                          {pct !== null && (
                            <div className="w-full bg-zinc-200 h-2 rounded-full overflow-hidden">
                              <div
                                className="bg-zinc-900 h-full rounded-full transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {item.motivo && (
                        <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-950 break-words">
                          {item.motivo}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-zinc-100">
                        <button
                          type="button"
                          onClick={() => setEditItem({ item })}
                          className="min-h-[44px] sm:min-h-[34px] px-3 py-1.5 bg-zinc-50 hover:bg-zinc-100 text-zinc-900 border border-zinc-300 rounded-lg text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                          title="Editar parcial / motivo"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingItemId === item.id}
                          onClick={() => marcarStatusRapido(item, 'ok')}
                          className="min-h-[44px] sm:min-h-[34px] px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                          title="Marcar conferência como OK"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Concluir OK</span>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {parciaisLegadasSemDuplicar.map((lote) => {
                  const totalQty = Number(lote.quantity) || 0;
                  const parcialQty =
                    Number(lote.quantidadeEnvasadaParcial || (lote as any).quantidade_envasada_parcial) || 0;
                  const pct = totalQty > 0 ? Math.min(100, Math.round((parcialQty / totalQty) * 100)) : 0;
                  const isMulti = multiProductLoteNumbers.has(lote.loteNumber);

                  return (
                    <div
                      key={loteRowKey(lote)}
                      className="bg-white border border-zinc-200 rounded-xl p-3.5 shadow-2xs space-y-2.5 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-1 pb-2 border-b border-zinc-100">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-extrabold text-xs px-2.5 py-0.5 rounded-lg bg-zinc-900 text-white">
                            {rotuloLote(lote.loteNumber)}
                          </span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-zinc-50 text-zinc-900 border border-zinc-200">
                            Parcial ({pct}%)
                          </span>
                          {isMulti && (
                            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200 font-mono">
                              Multi-Produto
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedLoteDetails({ lote, etapa: 'ordens' })}
                            className="min-h-[44px] min-w-[44px] sm:min-h-[30px] sm:min-w-[30px] inline-flex items-center justify-center text-zinc-400 hover:text-zinc-700 rounded-lg hover:bg-zinc-100 transition-colors cursor-pointer"
                            title="Ver detalhes do lote"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenHistory(lote)}
                            className="min-h-[44px] min-w-[44px] sm:min-h-[30px] sm:min-w-[30px] inline-flex items-center justify-center text-zinc-400 hover:text-zinc-700 rounded-lg hover:bg-zinc-100 transition-colors cursor-pointer"
                            title="Ver histórico do lote"
                          >
                            <History className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="text-xs font-bold text-zinc-900 break-words">
                        {lote.productCode} - {lote.productDescription}
                      </div>

                      <div className="space-y-1 bg-zinc-50 p-2 rounded-lg border border-zinc-100">
                        <div className="flex items-center justify-between text-[11px] font-mono">
                          <span className="font-bold text-zinc-900">
                            {parcialQty.toLocaleString('pt-BR')}{' '}
                            <span className="font-normal text-zinc-500">
                              de {totalQty.toLocaleString('pt-BR')} un
                            </span>
                          </span>
                          <span className="font-bold text-zinc-700">{pct}%</span>
                        </div>
                        <div className="w-full bg-zinc-200 h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-zinc-900 h-full rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-zinc-100">
                        <button
                          type="button"
                          onClick={() => setParcialModalLote(lote)}
                          className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] p-1.5 bg-zinc-50 hover:bg-zinc-100 text-zinc-900 border border-zinc-300 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center"
                          title="Editar apontamento parcial"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => executeStatusUpdate(lote.loteNumber, 'Ordem Finalizada', null)}
                          className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] p-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center"
                          title="Concluir ordem parcial"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </section>
      </div>

      {/* Drawer: Adicionar / Coletar Lote */}
      {showAddDrawer && (
        <ConferenciaAdicionarDrawer
          onClose={() => setShowAddDrawer(false)}
          onAdded={carregarConferencia}
          showToast={showToast}
        />
      )}

      {/* Drawer: Editar Status / Motivo / Parcial de um Produto do Lote */}
      {editItem && (
        <ConferenciaItemDrawer
          item={editItem.item}
          initialStatus={editItem.initialStatus}
          onClose={() => setEditItem(null)}
          onSaved={carregarConferencia}
          showToast={showToast}
        />
      )}

      {/* Drawer: Confirmação em 2 passos para remover lote da conferência */}
      {remocaoPrevia && (
        <Drawer
          size="sm"
          onClose={() => setRemocaoPrevia(null)}
          title={
            remocaoPrevia.tipo === 'item'
              ? `Remover produto do Lote #${remocaoPrevia.loteNumber}`
              : `Remover Lote #${remocaoPrevia.loteNumber}`
          }
          subtitle="Prévia de remoção do quadro de conferência"
          footer={
            <div className="flex w-full items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemocaoPrevia(null)}
                className="min-h-[44px] px-4 py-2 text-xs font-bold text-zinc-700 bg-white border border-zinc-200 hover:bg-zinc-100 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={removendo}
                onClick={confirmarRemocaoLote}
                className="min-h-[44px] px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-xl cursor-pointer"
              >
                {removendo ? 'Removendo...' : 'Confirmar remoção'}
              </button>
            </div>
          }
        >
          <div className="space-y-4 text-xs">
            <p className="text-zinc-700">
              Serão removidos <span className="font-bold">{remocaoPrevia.removidos}</span> item(ns) do lote{' '}
              <span className="font-mono font-bold">#{remocaoPrevia.loteNumber}</span> do quadro:
            </p>
            <div className="rounded-xl border border-zinc-200 divide-y divide-zinc-100">
              {remocaoPrevia.produtos.map((p, i) => (
                <div key={`${p.productCode}-${i}`} className="p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-zinc-900">{p.productCode}</div>
                    <div className="text-zinc-600 truncate">{p.productDescription}</div>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500 uppercase shrink-0">
                    {p.statusConferencia}
                  </span>
                </div>
              ))}
            </div>
            <div>
              <label htmlFor="motivo-remocao-conf" className="block text-xs font-bold text-zinc-700 mb-1">
                Motivo da remoção
              </label>
              <input
                id="motivo-remocao-conf"
                type="text"
                value={remocaoPrevia.motivo}
                onChange={(e) =>
                  setRemocaoPrevia((prev) => (prev ? { ...prev, motivo: e.target.value } : null))
                }
                className="w-full min-h-[44px] bg-white border border-zinc-300 rounded-xl px-3 py-2 text-xs text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
            </div>
          </div>
        </Drawer>
      )}
    </div>
  );
}
