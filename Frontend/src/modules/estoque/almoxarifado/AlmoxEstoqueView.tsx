import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Layers,
  Maximize2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShoppingCart,
  Store,
  Tag,
  Warehouse,
} from 'lucide-react';
import { apiJson } from '../../geral/lib/http';
import {
  BannerAviso,
  Button,
  EmptyState,
  FilterToolbar,
  LoadingState,
  StatusBadge,
  TabelaResponsiva,
  useAviso,
} from '../../geral/components/ui';
import type { TipoAviso } from '../../geral/components/ui';
import AppLayout from '../../geral/components/layout/AppLayout';
import { usePreviaServidor } from '../../producao/lib/usePreviaServidor';
import { formatarMoedaBR } from '../../geral/lib/format';
import ItemDrawer, { type ItemConfigPayload } from '../ops/components/ItemDrawer';
import type { AlmoxFamilia, AlmoxMovement, AlmoxOpsItem, Equipment } from '../ops/types';
import { AddItemModal, GerenciarFamiliasModal, PhotoLightboxModal, compressImageFile, formatPhotoAge } from './components/AlmoxModals';
import { MovimentoRapidoModal } from './components/MovimentoRapidoModal';
import { MovimentosTab } from './components/MovimentosTab';
import { ReposicaoDrawer } from './components/ReposicaoDrawer';
import { WeeklyCountTab, type CountEntry } from './components/WeeklyCountTab';

export { compressImageFile, formatPhotoAge };

export const DEFAULT_FAMILIES: AlmoxFamilia[] = [
  { id: 'supermercado', label: 'Supermercado', icon: 'Store', color: 'emerald', sortOrder: 1 },
  { id: 'escritorio', label: 'Escritório', icon: 'Warehouse', color: 'blue', sortOrder: 2 },
  { id: 'limpeza', label: 'Limpeza', icon: 'Warehouse', color: 'amber', sortOrder: 3 },
  { id: 'pecas', label: 'Peças & Manutenção', icon: 'Warehouse', color: 'purple', sortOrder: 4 },
  { id: 'outros', label: 'Outros Consumíveis', icon: 'Warehouse', color: 'zinc', sortOrder: 5 },
];

interface CountStatus {
  lastCountedAt?: string | null;
  nextCountedAt: string;
  due: boolean;
}

interface Props {
  onBackToHub: () => void;
  initialFamily?: string;
}

export default function AlmoxEstoqueView({ onBackToHub, initialFamily = 'todas' }: Props) {
  const start = initialFamily === 'movimentos' || initialFamily === 'movimentacoes' ? 'todas' : initialFamily || 'todas';
  const [tab, setTab] = useState(start);
  const [painel, setPainel] = useState<'itens' | 'movimentos'>(
    initialFamily === 'movimentos' || initialFamily === 'movimentacoes' ? 'movimentos' : 'itens',
  );
  const [filtroEstoque, setFiltroEstoque] = useState<'todos' | 'abaixo' | 'zerados' | 'ok'>('todos');
  const [filtroLocalizacao, setFiltroLocalizacao] = useState('todas');
  const [items, setItems] = useState<AlmoxOpsItem[]>([]);
  const [moves, setMoves] = useState<AlmoxMovement[]>([]);
  const [equipments, setEquipments] = useState<Equipment[]>([]);
  const [familias, setFamilias] = useState<AlmoxFamilia[]>(DEFAULT_FAMILIES);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { avisar: mostrar, aviso: avisoElemento } = useAviso();
  const avisarPrevia = useCallback(
    (m: string, tipo: TipoAviso = 'sucesso') => {
      if (tipo === 'erro') setError(m);
      else mostrar(m, tipo);
    },
    [mostrar],
  );
  const { pedir: pedirPrevia, elemento: previaElemento } = usePreviaServidor(avisarPrevia);

  const [addOpen, setAddOpen] = useState(false);
  const [familiasModalOpen, setFamiliasModalOpen] = useState(false);
  const [photoModalItem, setPhotoModalItem] = useState<AlmoxOpsItem | null>(null);
  const [selected, setSelected] = useState<AlmoxOpsItem | null>(null);
  const [quickMove, setQuickMove] = useState<{ item: AlmoxOpsItem; tipo: 'saida' | 'entrada' } | null>(null);
  const [reposicaoState, setReposicaoState] = useState<{ aberto: boolean; incluirZerados: boolean }>({
    aberto: false,
    incluirZerados: false,
  });
  const [menuMaisAberto, setMenuMaisAberto] = useState<'desktop' | 'mobile' | null>(null);
  const menuMaisRef = useRef<HTMLDivElement>(null);

  const [countStatus, setCountStatus] = useState<CountStatus | null>(null);
  const [countDate, setCountDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [countEntries, setCountEntries] = useState<Record<string, CountEntry>>({});
  const [touchedCodes, setTouchedCodes] = useState<Record<string, boolean>>({});

  const isCount = tab === 'contagem';
  const section = isCount || tab === 'todas' ? '' : tab;

  useEffect(() => {
    if (!menuMaisAberto) return;
    const fechar = (e: MouseEvent) => {
      if (menuMaisRef.current && !menuMaisRef.current.contains(e.target as Node)) {
        setMenuMaisAberto(null);
      }
    };
    document.addEventListener('mousedown', fechar);
    return () => document.removeEventListener('mousedown', fechar);
  }, [menuMaisAberto]);

  const loadFamilias = useCallback(async () => {
    try {
      const res = await apiJson<{ familias: AlmoxFamilia[] }>('/almox/familias');
      if (res.familias && res.familias.length > 0) setFamilias(res.familias);
    } catch {
      // Mantém famílias padrão em caso de falha pontual
    }
  }, []);

  const familyLabelMap = useMemo(() => {
    const map: Record<string, string> = { almoxarifado: 'Outros Consumíveis' };
    for (const f of familias) map[f.id] = f.label;
    return map;
  }, [familias]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = section ? `?section=${encodeURIComponent(section)}` : '';
      const [list, mov, eq, count] = await Promise.all([
        apiJson<{ items: AlmoxOpsItem[] }>(`/almox/items${query}`),
        apiJson<{ movements: AlmoxMovement[] }>('/almox/movements?limit=200'),
        section === 'pecas'
          ? apiJson<{ equipments: Equipment[] }>('/almox/equipments').catch(() => ({ equipments: [] as Equipment[] }))
          : Promise.resolve({ equipments: [] as Equipment[] }),
        apiJson<CountStatus>('/almox/counts/latest').catch(() => null),
      ]);
      setItems(list.items ?? []);
      setMoves(mov.movements ?? []);
      setEquipments(eq.equipments ?? []);
      if (count) setCountStatus(count);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar o estoque');
    } finally {
      setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    void loadFamilias();
  }, [loadFamilias]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isCount) return;
    setCountEntries((prev) => {
      const next = { ...prev };
      let updated = false;
      for (const it of items) {
        if (!next[it.code]) {
          const factor = it.lastPackQty || it.defaultPackQty || 12;
          const packName = it.lastPackName || it.defaultPackName || 'Embalagem';
          const isPackMode =
            (it.lastPackQty != null && it.lastPackQty > 1) || (it.defaultPackQty != null && it.defaultPackQty > 1);
          const packs = factor > 1 ? Math.floor(it.qtyOnHand / factor) : 0;
          const loose = factor > 1 ? Number((it.qtyOnHand % factor).toFixed(3)) : it.qtyOnHand;
          next[it.code] = {
            mode: isPackMode ? 'pack' : 'direct',
            packFactor: factor,
            packName,
            packs,
            loose,
            directQty: String(it.qtyOnHand),
            totalQty: it.qtyOnHand,
          };
          updated = true;
        }
      }
      return updated ? next : prev;
    });
  }, [isCount, items]);

  const localizacoes = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      if (it.location?.trim()) set.add(it.location.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [items]);

  const stats = useMemo(() => {
    const totalItens = items.length;
    const abaixoMin = items.filter((it) => it.belowMin).length;
    const zerados = items.filter((it) => it.qtyOnHand <= 0).length;
    const zeradosSemMin = items.filter((it) => it.qtyOnHand <= 0 && !it.belowMin).length;
    const ok = items.filter((it) => !it.belowMin && it.qtyOnHand > 0).length;
    return { totalItens, abaixoMin, zerados, zeradosSemMin, ok };
  }, [items]);

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return items.filter((it) => {
      if (filtroEstoque === 'abaixo' && !it.belowMin) return false;
      if (filtroEstoque === 'zerados' && it.qtyOnHand > 0) return false;
      if (filtroEstoque === 'ok' && (it.belowMin || it.qtyOnHand <= 0)) return false;
      if (filtroLocalizacao !== 'todas' && (it.location || '').trim() !== filtroLocalizacao) return false;
      if (!n) return true;
      return (
        it.code.toLowerCase().includes(n) ||
        (it.description || '').toLowerCase().includes(n) ||
        (it.location || '').toLowerCase().includes(n)
      );
    });
  }, [items, q, filtroEstoque, filtroLocalizacao]);

  const familyCodes = useMemo(() => new Set(items.map((it) => it.code)), [items]);
  const familyMoves = useMemo(
    () =>
      moves
        .filter((m) => familyCodes.has(m.itemCode))
        .sort((a, b) => (b.occurredAt || '').localeCompare(a.occurredAt || '')),
    [moves, familyCodes],
  );

  const ultimaEntrada = (code: string) =>
    familyMoves.find((m) => m.itemCode === code && (m.movementType || '').toLowerCase() === 'entrada');

  const ultimoSetor = (code: string) => familyMoves.find((m) => m.itemCode === code && m.sector)?.sector;

  const maquinasDaPeca = (code: string) =>
    equipments.filter((eq) => (eq.pecaCodes || []).includes(code)).map((eq) => eq.name);

  const saveConfig = async (payload: ItemConfigPayload) => {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await apiJson<{ item: AlmoxOpsItem }>(
        `/almox/items/${encodeURIComponent(selected.code)}/config?confirmar=true`,
        { method: 'PUT', body: JSON.stringify(payload) },
      );
      setSelected(res.item);
      await load();
      mostrar('Configurações do item atualizadas.', 'sucesso');
    } finally {
      setBusy(false);
    }
  };

  const askBuy = async (it: AlmoxOpsItem) => {
    const qty = Math.max(it.idealQty - it.qtyOnHand, 1);
    setBusy(true);
    setError(null);
    try {
      await pedirPrevia({
        url: '/almox/demands',
        init: {
          method: 'POST',
          body: JSON.stringify({
            title: it.description || it.code,
            origin: 'minimo',
            qty,
            items: [{ itemCode: it.code, qtyRequested: qty }],
          }),
        },
        titulo: 'Solicitar compra do item',
        confirmarRotulo: 'Gerar solicitação',
        linhas: () => [
          { titulo: 'Item', detalhe: `${it.description || it.code} (${it.code})` },
          { titulo: 'Saldo atual / Meta ideal', detalhe: `${it.qtyOnHand} / ${it.idealQty} ${it.unit}` },
          { titulo: 'Quantidade solicitada', detalhe: `${qty} ${it.unit}` },
        ],
        erroPadrao: 'Não foi possível solicitar a compra.',
        aoConcluir: async () => {
          mostrar(`Solicitação de compra gerada para "${it.description || it.code}".`, 'sucesso');
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItem = async (code: string, motivo: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/almox/items/${encodeURIComponent(code)}?confirmar=true&motivo=${encodeURIComponent(motivo)}`, {
        method: 'DELETE',
      });
      mostrar(`Item "${code}" excluído do almoxarifado.`, 'sucesso');
      setSelected(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Não foi possível excluir o item.');
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const handleMoveCategory = async (code: string, newSection: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiJson(`/almox/items/${encodeURIComponent(code)}/config?confirmar=true`, {
        method: 'PUT',
        body: JSON.stringify({ section: newSection }),
      });
      mostrar('Categoria do item atualizada.', 'sucesso');
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Não foi possível mover a categoria do item.');
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const saveCount = async () => {
    setBusy(true);
    setError(null);
    try {
      await pedirPrevia({
        url: '/almox/counts',
        init: {
          method: 'POST',
          body: JSON.stringify({
            countedAt: countDate,
            lines: items.map((it) => {
              const entry = countEntries[it.code];
              const countedQty = entry ? entry.totalQty : it.qtyOnHand;
              return {
                itemCode: it.code,
                countedQty: Number.isFinite(countedQty) ? countedQty : it.qtyOnHand,
                packQty: entry && entry.mode === 'pack' ? entry.packFactor : undefined,
                packName: entry && entry.mode === 'pack' ? entry.packName : undefined,
              };
            }),
          }),
        },
        titulo: 'Concluir contagem programada',
        confirmarRotulo: 'OK, aplicar contagem',
        linhas: (d) => [
          { titulo: 'Itens conferidos manualmente', detalhe: `${Object.keys(touchedCodes).length} de ${items.length}` },
          { titulo: 'Saídas apuradas (saldo menor que o do sistema)', detalhe: String(d?.saidas ?? 0) },
          { titulo: 'Entradas/devoluções (saldo maior que o do sistema)', detalhe: String(d?.entradas ?? 0) },
        ],
        avisos: () => ['O saldo físico do almoxarifado será ajustado para as quantidades contadas.'],
        erroPadrao: 'Não foi possível salvar a contagem programada.',
        aoConcluir: async (res) => {
          const saidas = Number(res?.saidas ?? 0);
          const entradas = Number(res?.entradas ?? 0);
          const partes: string[] = [];
          if (saidas > 0) partes.push(saidas === 1 ? '1 item com saída apurada' : `${saidas} itens com saídas apuradas`);
          if (entradas > 0) partes.push(entradas === 1 ? '1 item com entrada' : `${entradas} itens com entradas`);
          mostrar(
            partes.length
              ? `Contagem concluída: ${partes.join(' e ')}.`
              : 'Contagem concluída sem divergências de saldo.',
            'sucesso',
          );
          setCountEntries({});
          setTouchedCodes({});
          await load();
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const updateCountEntry = (code: string, updater: (prev: CountEntry) => CountEntry) => {
    setTouchedCodes((prev) => (prev[code] ? prev : { ...prev, [code]: true }));
    setCountEntries((prev) => {
      const cur = prev[code] || {
        mode: 'direct',
        packFactor: 12,
        packName: 'Embalagem',
        packs: 0,
        loose: 0,
        directQty: '0',
        totalQty: 0,
      };
      return { ...prev, [code]: updater(cur) };
    });
  };

  const filtrosSituacao: { id: typeof filtroEstoque; label: string; contagem: number }[] = [
    { id: 'todos', label: 'Todos', contagem: stats.totalItens },
    { id: 'abaixo', label: 'Abaixo mín.', contagem: stats.abaixoMin },
    { id: 'zerados', label: 'Zerados', contagem: stats.zerados },
    { id: 'ok', label: 'OK', contagem: stats.ok },
  ];

  const renderAcoesTopo = (origem: 'desktop' | 'mobile') => (
    <div className="flex flex-wrap items-center gap-2">
      {isCount ? (
        <>
          <Button variant="secondary" size="sm" onClick={() => setTab('todas')} icon={<ArrowLeft className="h-3.5 w-3.5" />}>
            Voltar
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void saveCount()}
            disabled={busy || loading}
            icon={<CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
          >
            Concluir Contagem
          </Button>
        </>
      ) : (
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setTab('contagem');
              setPainel('itens');
              setSelected(null);
            }}
            icon={<ClipboardCheck className="h-3.5 w-3.5" />}
          >
            <span>Contagem</span>
            {countStatus?.due && <span className="h-2 w-2 rounded-full bg-amber-500" title="Contagem pendente" />}
          </Button>

          <Button variant="primary" size="sm" onClick={() => setAddOpen(true)} icon={<Plus className="h-3.5 w-3.5" />}>
            Novo Item
          </Button>

          <div className="relative" ref={menuMaisAberto === origem ? menuMaisRef : undefined}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setMenuMaisAberto((v) => (v === origem ? null : origem))}
              aria-label="Mais ações do almoxarifado"
              title="Mais ações"
              icon={<MoreHorizontal className="h-4 w-4" />}
            >
              <span>Mais</span>
              {stats.abaixoMin > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">
                  {stats.abaixoMin}
                </span>
              )}
            </Button>

            {menuMaisAberto === origem && (
              <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-zinc-200 bg-white shadow-lg py-1 z-30">
                <button
                  type="button"
                  onClick={() => {
                    setMenuMaisAberto(null);
                    setReposicaoState({ aberto: true, incluirZerados: stats.abaixoMin === 0 });
                  }}
                  className="w-full px-3 py-2.5 text-left text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <ShoppingCart className="h-3.5 w-3.5 text-zinc-500" />
                    Revisar Reposição
                  </span>
                  {stats.abaixoMin > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-bold">
                      {stats.abaixoMin}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuMaisAberto(null);
                    setFamiliasModalOpen(true);
                  }}
                  className="w-full px-3 py-2.5 text-left text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center gap-2 cursor-pointer"
                >
                  <Tag className="h-3.5 w-3.5 text-zinc-500" />
                  Gerenciar Famílias
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuMaisAberto(null);
                    void load();
                  }}
                  className="w-full px-3 py-2.5 text-left text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center gap-2 cursor-pointer border-t border-zinc-100"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-zinc-500 ${loading ? 'animate-spin' : ''}`} />
                  Atualizar lista
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      {previaElemento}
      {avisoElemento}
      <AppLayout
        moduleTitle="Estoque e Almoxarifado"
        onBackToHub={onBackToHub}
        sidebarItems={[
          { id: 'todas', label: 'Todas as Famílias', icon: Layers },
          ...familias.map((f) => ({
            id: f.id,
            label: f.label,
            icon: f.id === 'supermercado' ? Store : Warehouse,
            badge: f.id === tab && stats.abaixoMin > 0 ? stats.abaixoMin : undefined,
          })),
          {
            id: 'contagem',
            label: 'Contagem Programada',
            icon: ClipboardCheck,
            badge: countStatus?.due ? 'Pendente' : undefined,
          },
        ]}
        activeTab={tab}
        onTabChange={(id) => {
          setTab(id);
          setPainel('itens');
          setFiltroEstoque('todos');
          setFiltroLocalizacao('todas');
          setSelected(null);
          setQ('');
        }}
        headerActions={renderAcoesTopo('desktop')}
      >
        <div className="space-y-3">
          <div className="md:hidden flex justify-end">{renderAcoesTopo('mobile')}</div>
          {error && <BannerAviso variante="erro" mensagem={error} />}

          {isCount ? (
            <WeeklyCountTab
              items={items}
              familias={familias}
              loading={loading}
              q={q}
              onQ={setQ}
              countDate={countDate}
              onDate={setCountDate}
              countEntries={countEntries}
              touchedCodes={touchedCodes}
              onUpdateEntry={updateCountEntry}
              status={countStatus}
              onAddNewItem={() => setAddOpen(true)}
              onOpenPhoto={(it) => setPhotoModalItem(it)}
              familyLabelMap={familyLabelMap}
              formatPhotoAge={formatPhotoAge}
            />
          ) : (
            <>
              {/* Navegação única de visão (sem dois menus empilhados) */}
              <div className="flex items-center gap-6 border-b border-zinc-200 px-1">
                <button
                  type="button"
                  onClick={() => setPainel('itens')}
                  className={`py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer -mb-px ${
                    painel === 'itens'
                      ? 'border-zinc-900 text-zinc-900'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  Itens e Saldos ({stats.totalItens})
                </button>
                <button
                  type="button"
                  onClick={() => setPainel('movimentos')}
                  className={`py-2.5 text-xs font-bold border-b-2 transition-colors cursor-pointer -mb-px ${
                    painel === 'movimentos'
                      ? 'border-zinc-900 text-zinc-900'
                      : 'border-transparent text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  Histórico de Movimentos ({familyMoves.length})
                </button>
              </div>

              {!loading && stats.abaixoMin > 0 && (
                <BannerAviso
                  variante="alerta"
                  contador={stats.abaixoMin}
                  mensagem={
                    stats.abaixoMin === 1
                      ? 'item está abaixo do estoque mínimo.'
                      : 'itens estão abaixo do estoque mínimo.'
                  }
                  acaoLabel="Revisar reposição"
                  onAcao={() => setReposicaoState({ aberto: true, incluirZerados: false })}
                />
              )}

              {!loading && stats.zeradosSemMin > 0 && painel === 'itens' && (
                <BannerAviso
                  variante="info"
                  contador={stats.zeradosSemMin}
                  mensagem={
                    stats.zeradosSemMin === 1
                      ? 'item zerado ainda não tem estoque mínimo definido.'
                      : 'itens zerados ainda não têm estoque mínimo definido.'
                  }
                  acaoLabel="Ver zerados"
                  onAcao={() => setFiltroEstoque('zerados')}
                />
              )}

              {loading ? (
                <LoadingState mensagem="Carregando itens do estoque..." />
              ) : painel === 'movimentos' ? (
                <MovimentosTab moves={familyMoves} search={q} onSearchChange={setQ} />
              ) : (
                <div className="space-y-3">
                  <FilterToolbar
                    search={q}
                    onSearchChange={setQ}
                    placeholder="Buscar código, descrição ou localização..."
                    className="mb-0"
                  >
                    {localizacoes.length > 0 && (
                      <select
                        aria-label="Filtrar por localização"
                        value={filtroLocalizacao}
                        onChange={(e) => setFiltroLocalizacao(e.target.value)}
                        className="px-2.5 py-1.5 max-md:min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs font-medium text-zinc-700 cursor-pointer"
                      >
                        <option value="todas">Local: Todos</option>
                        {localizacoes.map((loc) => (
                          <option key={loc} value={loc}>
                            {loc}
                          </option>
                        ))}
                      </select>
                    )}

                    <div className="flex flex-wrap items-center gap-1">
                      {filtrosSituacao.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setFiltroEstoque(f.id)}
                          className={`px-2.5 py-1.5 max-md:min-h-10 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                            filtroEstoque === f.id
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                          }`}
                        >
                          {f.label} ({f.contagem})
                        </button>
                      ))}
                    </div>
                  </FilterToolbar>

                  {filtered.length === 0 ? (
                    <EmptyState
                      titulo="Nenhum item encontrado"
                      descricao="Ajuste os filtros de busca, localização ou cadastre um novo item."
                    />
                  ) : (
                    <TabelaResponsiva
                      mobileCards={filtered.map((it) => {
                        const entrada = section === 'supermercado' ? ultimaEntrada(it.code) : null;
                        const pacote =
                          entrada?.packLabel || (entrada?.totalPaid != null ? formatarMoedaBR(entrada.totalPaid) : null);
                        const maquinas = section === 'pecas' ? maquinasDaPeca(it.code) : [];
                        const photoAge = formatPhotoAge(it.photoDate);

                        return (
                          <div
                            key={it.code}
                            onClick={() => setSelected(it)}
                            className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2.5 cursor-pointer hover:border-zinc-300"
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              {it.photoData ? (
                                <div
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPhotoModalItem(it);
                                  }}
                                  className="w-12 h-12 rounded-xl border border-zinc-200 overflow-hidden bg-zinc-100 shrink-0"
                                >
                                  <img src={it.photoData} alt={it.description} className="w-full h-full object-cover" />
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPhotoModalItem(it);
                                  }}
                                  className="w-12 h-12 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 flex items-center justify-center shrink-0 text-zinc-400"
                                  title="Adicionar foto"
                                >
                                  <Camera className="w-4 h-4" />
                                </button>
                              )}

                              <div className="flex-1 min-w-0">
                                <h4 className="font-bold text-sm text-zinc-900 leading-snug">{it.description}</h4>
                                <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-zinc-500">
                                  <span className="font-mono">{it.code}</span>
                                  <span>· {familyLabelMap[it.section] || it.section}</span>
                                  {it.location && <span>· {it.location}</span>}
                                </div>
                                {it.photoData && (
                                  <p className={`text-[11px] mt-0.5 ${photoAge.isOld ? 'text-amber-700 font-semibold' : 'text-zinc-500'}`}>
                                    {photoAge.text}
                                  </p>
                                )}
                              </div>

                              <div className="text-right shrink-0">
                                <span className={`font-extrabold text-lg tabular-nums ${it.qtyOnHand <= 0 ? 'text-red-700' : 'text-zinc-900'}`}>
                                  {it.qtyOnHand}
                                </span>
                                <span className="text-xs text-zinc-500 ml-1">{it.unit}</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-xs text-zinc-600 bg-zinc-50 rounded-lg px-2.5 py-1.5">
                              <span>
                                Mín/Ideal: <strong>{it.minQty}/{it.idealQty}</strong>
                              </span>
                              {it.belowMin ? (
                                <StatusBadge variante="alerta">Abaixo mín.</StatusBadge>
                              ) : it.qtyOnHand <= 0 ? (
                                <StatusBadge variante="erro">Zerado</StatusBadge>
                              ) : (
                                <StatusBadge variante="sucesso">OK</StatusBadge>
                              )}
                            </div>

                            {(pacote || maquinas.length > 0) && (
                              <div className="text-[11px] text-zinc-600 flex flex-wrap gap-2">
                                {pacote && <span>Última compra: {pacote}</span>}
                                {maquinas.length > 0 && <span>Máquinas: {maquinas.join(', ')}</span>}
                              </div>
                            )}

                            <div className="flex items-center gap-2 pt-1 border-t border-zinc-100" onClick={(e) => e.stopPropagation()}>
                              <Button
                                variant="primary"
                                size="sm"
                                className="flex-1"
                                onClick={() => setQuickMove({ item: it, tipo: 'saida' })}
                                icon={<ArrowUpRight className="h-3.5 w-3.5" />}
                              >
                                Retirar
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="flex-1"
                                onClick={() => setQuickMove({ item: it, tipo: 'entrada' })}
                                icon={<ArrowDownRight className="h-3.5 w-3.5 text-emerald-700" />}
                              >
                                Entrada
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void askBuy(it)}
                                disabled={busy}
                                title="Solicitar compra"
                                icon={<ShoppingCart className="h-3.5 w-3.5" />}
                              >
                                Pedir
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    >
                      <thead>
                        <tr className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 border-b border-zinc-200 bg-zinc-50">
                          <th className="px-4 py-3">Item / Família</th>
                          <th className="px-4 py-3">Localização</th>
                          <th className="px-4 py-3">Último Setor</th>
                          <th className="px-4 py-3 text-right">Saldo</th>
                          <th className="px-4 py-3 text-right">Mín / Ideal</th>
                          <th className="px-4 py-3 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {filtered.map((it) => {
                          const entrada = section === 'supermercado' ? ultimaEntrada(it.code) : null;
                          const pacote =
                            entrada?.packLabel || (entrada?.totalPaid != null ? formatarMoedaBR(entrada.totalPaid) : null);
                          const maquinas = section === 'pecas' ? maquinasDaPeca(it.code) : [];
                          const photoAge = formatPhotoAge(it.photoDate);

                          return (
                            <tr
                              key={it.code}
                              onClick={() => setSelected(it)}
                              className="hover:bg-zinc-50/70 transition-colors cursor-pointer"
                            >
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-3">
                                  {it.photoData ? (
                                    <div
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPhotoModalItem(it);
                                      }}
                                      className="w-10 h-10 rounded-lg border border-zinc-200 overflow-hidden bg-zinc-100 shrink-0 cursor-pointer relative group"
                                      title="Ver foto ampliada"
                                    >
                                      <img src={it.photoData} alt={it.description} className="w-full h-full object-cover" />
                                      <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                        <Maximize2 className="w-3.5 h-3.5 text-white" />
                                      </div>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPhotoModalItem(it);
                                      }}
                                      className="w-10 h-10 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 flex items-center justify-center shrink-0 text-zinc-400 hover:text-zinc-700 cursor-pointer"
                                      title="Adicionar foto"
                                    >
                                      <Camera className="w-3.5 h-3.5" />
                                    </button>
                                  )}

                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-bold text-zinc-900">{it.description}</span>
                                      {it.belowMin && <StatusBadge variante="alerta">Abaixo mín.</StatusBadge>}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-zinc-500">
                                      <span className="font-mono">{it.code}</span>
                                      <span>· {familyLabelMap[it.section] || it.section}</span>
                                      {it.photoData && (
                                        <span className={photoAge.isOld ? 'text-amber-700 font-semibold' : ''}>
                                          · {photoAge.text}
                                        </span>
                                      )}
                                    </div>
                                    {pacote && <p className="text-[11px] text-zinc-500 mt-0.5">Última compra: {pacote}</p>}
                                    {maquinas.length > 0 && <p className="text-[11px] text-zinc-500 mt-0.5">Máquinas: {maquinas.join(', ')}</p>}
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-zinc-600">{it.location || '—'}</td>
                              <td className="px-4 py-3 text-zinc-600">{ultimoSetor(it.code) || '—'}</td>
                              <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                                <span className={`font-extrabold text-sm ${it.qtyOnHand <= 0 ? 'text-red-700' : 'text-zinc-900'}`}>
                                  {it.qtyOnHand}
                                </span>{' '}
                                <span className="text-zinc-500">{it.unit}</span>
                              </td>
                              <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                                <span className="font-bold text-zinc-700">{it.minQty}</span>
                                <span className="text-zinc-400"> / </span>
                                <span className="font-bold text-zinc-900">{it.idealQty}</span>
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => setQuickMove({ item: it, tipo: 'saida' })}
                                    title="Registrar retirada"
                                    icon={<ArrowUpRight className="h-3.5 w-3.5" />}
                                  >
                                    Retirar
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => setQuickMove({ item: it, tipo: 'entrada' })}
                                    title="Registrar entrada"
                                    icon={<ArrowDownRight className="h-3.5 w-3.5 text-emerald-700" />}
                                  >
                                    Entrada
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => void askBuy(it)}
                                    title="Solicitar compra"
                                    icon={<ShoppingCart className="h-3.5 w-3.5" />}
                                  >
                                    Pedir
                                  </Button>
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
            </>
          )}

          {selected && (
            <ItemDrawer
              item={selected}
              movements={moves.filter((m) => m.itemCode === selected.code)}
              familias={familias}
              onClose={() => setSelected(null)}
              onSaveConfig={saveConfig}
              onDeleteItem={handleDeleteItem}
              onMoveCategory={handleMoveCategory}
              onQuickMove={(item, tipo) => setQuickMove({ item, tipo })}
              onCountSaved={async () => {
                await load();
              }}
              onRequestBuy={askBuy}
              busy={busy}
            />
          )}

          {quickMove && (
            <MovimentoRapidoModal
              item={quickMove.item}
              tipoInicial={quickMove.tipo}
              onClose={() => setQuickMove(null)}
              onConcluido={async (msg) => {
                mostrar(msg, 'sucesso');
                await load();
                if (selected?.code === quickMove.item.code) setSelected(null);
              }}
            />
          )}

          {reposicaoState.aberto && (
            <ReposicaoDrawer
              items={items}
              familyLabelMap={familyLabelMap}
              incluirZeradosInicial={reposicaoState.incluirZerados}
              onClose={() => setReposicaoState((s) => ({ ...s, aberto: false }))}
              onConcluido={async (msg) => {
                mostrar(msg, 'sucesso');
                await load();
              }}
            />
          )}

          {addOpen && (
            <AddItemModal
              familias={familias}
              defaultSection={section || (familias[0]?.id ?? 'supermercado')}
              onClose={() => setAddOpen(false)}
              onSaved={() => {
                setAddOpen(false);
                void load();
              }}
              onItemCreated={(newItem) => {
                setAddOpen(false);
                setItems((prev) => [newItem, ...prev]);
                if (isCount) {
                  setTouchedCodes((prev) => ({ ...prev, [newItem.code]: true }));
                  setCountEntries((prev) => ({
                    ...prev,
                    [newItem.code]: {
                      mode: newItem.defaultPackQty && newItem.defaultPackQty > 1 ? 'pack' : 'direct',
                      packFactor: newItem.defaultPackQty || 12,
                      packName: newItem.defaultPackName || 'Embalagem',
                      packs: 0,
                      loose: 0,
                      directQty: '0',
                      totalQty: 0,
                    },
                  }));
                } else {
                  setSelected(newItem);
                }
                void load();
              }}
            />
          )}

          {familiasModalOpen && (
            <GerenciarFamiliasModal
              familias={familias}
              onClose={() => setFamiliasModalOpen(false)}
              onUpdated={async () => {
                await loadFamilias();
                await load();
              }}
            />
          )}

          {photoModalItem && (
            <PhotoLightboxModal
              item={photoModalItem}
              onClose={() => setPhotoModalItem(null)}
              onPhotoUpdated={(updated) => {
                setItems((prev) => prev.map((it) => (it.code === updated.code ? updated : it)));
                setPhotoModalItem(updated);
              }}
            />
          )}
        </div>
      </AppLayout>
    </>
  );
}
