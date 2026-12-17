import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Camera,
  Check,
  ClipboardCheck,
  Edit2,
  Maximize2,
  Minus,
  Package,
  PackagePlus,
  Plus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button, EmptyState, FilterToolbar, LoadingState, StatusBadge } from '../../../geral/components/ui';
import { formatarDataBR } from '../../../geral/lib/format';
import type { AlmoxFamilia, AlmoxOpsItem } from '../../ops/types';

export interface CountEntry {
  mode: 'pack' | 'direct';
  packFactor: number;
  packName: string;
  packs: number;
  loose: number;
  directQty: string;
  totalQty: number;
}

interface CountStatus {
  lastCountedAt?: string | null;
  nextCountedAt: string;
  due: boolean;
}

interface WeeklyCountTabProps {
  items: AlmoxOpsItem[];
  familias: AlmoxFamilia[];
  loading: boolean;
  q: string;
  onQ: (v: string) => void;
  countDate: string;
  onDate: (v: string) => void;
  countEntries: Record<string, CountEntry>;
  touchedCodes: Record<string, boolean>;
  onUpdateEntry: (code: string, updater: (prev: CountEntry) => CountEntry) => void;
  status: CountStatus | null;
  onAddNewItem: () => void;
  onOpenPhoto: (it: AlmoxOpsItem) => void;
  familyLabelMap: Record<string, string>;
  formatPhotoAge: (photoDate?: string | null) => { text: string; isOld: boolean; fullDate: string };
}

export function WeeklyCountTab({
  items,
  familias,
  loading,
  q,
  onQ,
  countDate,
  onDate,
  countEntries,
  touchedCodes,
  onUpdateEntry,
  status,
  onAddNewItem,
  onOpenPhoto,
  familyLabelMap,
  formatPhotoAge,
}: WeeklyCountTabProps) {
  const [filterMode, setFilterMode] = useState<'todos' | 'pendentes' | 'conferidos' | 'com_saida' | 'abaixo_min'>('todos');
  const [filterFamily, setFilterFamily] = useState<string>('todas');
  const [sortBy, setSortBy] = useState<'localizacao' | 'descricao'>('localizacao');
  const [editingFactorItem, setEditingFactorItem] = useState<string | null>(null);
  const [customFactorVal, setCustomFactorVal] = useState<string>('12');

  const { totalItens, conferidos, itensComSaida, totalUnidadesSaidas, itensAbaixoMinimo } = useMemo(() => {
    let conf = 0;
    let comSaida = 0;
    let unSaidas = 0;
    let abaixo = 0;
    for (const it of items) {
      const entry = countEntries[it.code];
      const valFinal = entry ? entry.totalQty : it.qtyOnHand;
      if (touchedCodes[it.code]) conf += 1;
      const saidas = it.qtyOnHand - valFinal;
      if (saidas > 0.0001) {
        comSaida += 1;
        unSaidas += saidas;
      }
      if (it.minQty > 0 && valFinal < it.minQty) abaixo += 1;
    }
    return {
      totalItens: items.length,
      conferidos: conf,
      itensComSaida: comSaida,
      totalUnidadesSaidas: unSaidas,
      itensAbaixoMinimo: abaixo,
    };
  }, [items, countEntries, touchedCodes]);

  const progresso = totalItens > 0 ? Math.round((conferidos / totalItens) * 100) : 0;

  const lista = useMemo(() => {
    const termo = q.trim().toLowerCase();
    const filtrados = items.filter((it) => {
      if (filterFamily !== 'todas' && it.section !== filterFamily) return false;
      if (termo) {
        const match =
          it.code.toLowerCase().includes(termo) ||
          (it.description || '').toLowerCase().includes(termo) ||
          (it.location || '').toLowerCase().includes(termo);
        if (!match) return false;
      }
      const entry = countEntries[it.code];
      const valFinal = entry ? entry.totalQty : it.qtyOnHand;
      const saidas = it.qtyOnHand - valFinal;
      const conferido = Boolean(touchedCodes[it.code]);

      if (filterMode === 'pendentes') return !conferido;
      if (filterMode === 'conferidos') return conferido;
      if (filterMode === 'com_saida') return saidas > 0.0001;
      if (filterMode === 'abaixo_min') return it.minQty > 0 && valFinal < it.minQty;
      return true;
    });

    return filtrados.sort((a, b) => {
      if (sortBy === 'localizacao') {
        const locA = (a.location || '').trim();
        const locB = (b.location || '').trim();
        if (locA && !locB) return -1;
        if (!locA && locB) return 1;
        const cmpLoc = locA.localeCompare(locB, 'pt-BR');
        if (cmpLoc !== 0) return cmpLoc;
      }
      return (a.description || a.code).localeCompare(b.description || b.code, 'pt-BR');
    });
  }, [items, filterFamily, q, countEntries, touchedCodes, filterMode, sortBy]);

  const filtroChips: { id: typeof filterMode; label: string; contagem: number }[] = [
    { id: 'todos', label: 'Todos', contagem: totalItens },
    { id: 'pendentes', label: 'Pendentes', contagem: totalItens - conferidos },
    { id: 'conferidos', label: 'Conferidos', contagem: conferidos },
    { id: 'com_saida', label: 'Com saída', contagem: itensComSaida },
    { id: 'abaixo_min', label: 'Abaixo mín.', contagem: itensAbaixoMinimo },
  ];

  return (
    <div className="space-y-3">
      {/* Faixa compacta de status e progresso da contagem (sem cards KPI) */}
      <div
        className={`rounded-xl border px-3.5 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
          status?.due ? 'border-amber-200 bg-amber-50/70' : 'border-zinc-200 bg-white'
        }`}
      >
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ClipboardCheck className={`h-4 w-4 shrink-0 ${status?.due ? 'text-amber-700' : 'text-emerald-700'}`} />
            <span className="font-bold text-xs sm:text-sm text-zinc-900">Contagem Programada</span>
            <StatusBadge variante={status?.due ? 'alerta' : 'sucesso'}>
              {status?.due ? 'Pendente' : 'Em dia'}
            </StatusBadge>
            <span className="text-xs text-zinc-600">
              Conferidos: <strong>{conferidos}/{totalItens}</strong> ({progresso}%)
              {' · '}Saídas: <strong>{totalUnidadesSaidas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}</strong> un
              {itensAbaixoMinimo > 0 && ` · ${itensAbaixoMinimo} abaixo do mínimo`}
            </span>
          </div>
          <div className="w-full max-w-md bg-zinc-200/80 rounded-full h-1.5 overflow-hidden">
            <div className="bg-zinc-900 h-full rounded-full transition-all duration-300" style={{ width: `${progresso}%` }} />
          </div>
          {status?.lastCountedAt && (
            <p className="text-[11px] text-zinc-500">Última contagem: {formatarDataBR(status.lastCountedAt)}.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="text-xs font-semibold text-zinc-700 flex items-center gap-2">
            <span>Data:</span>
            <input
              type="date"
              value={countDate}
              onChange={(e) => onDate(e.target.value)}
              className="rounded-lg border border-zinc-300 px-2.5 py-1.5 max-md:min-h-11 text-base md:text-xs text-zinc-900 bg-white font-medium focus:outline-none focus:ring-1 focus:ring-zinc-400"
            />
          </label>
          <Button variant="secondary" size="sm" onClick={onAddNewItem} icon={<PackagePlus className="h-3.5 w-3.5" />}>
            Item não listado
          </Button>
        </div>
      </div>

      {/* Barra única de busca, filtros e ordenação */}
      <FilterToolbar
        search={q}
        onSearchChange={onQ}
        placeholder="Buscar item por código, descrição ou corredor..."
        className="mb-0"
      >
        <select
          aria-label="Filtrar família"
          value={filterFamily}
          onChange={(e) => setFilterFamily(e.target.value)}
          className="px-2.5 py-1.5 max-md:min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs font-medium text-zinc-700 cursor-pointer"
        >
          <option value="todas">Todas as famílias</option>
          {familias.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Ordenar contagem"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="px-2.5 py-1.5 max-md:min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs font-medium text-zinc-700 cursor-pointer"
        >
          <option value="localizacao">Ordem: Localização</option>
          <option value="descricao">Ordem: A–Z</option>
        </select>

        <div className="flex flex-wrap items-center gap-1">
          {filtroChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterMode(chip.id)}
              className={`px-2.5 py-1.5 max-md:min-h-10 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                filterMode === chip.id
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
              }`}
            >
              {chip.label} ({chip.contagem})
            </button>
          ))}
        </div>
      </FilterToolbar>

      {loading ? (
        <LoadingState mensagem="Carregando itens para contagem..." />
      ) : lista.length === 0 ? (
        <EmptyState
          titulo="Nenhum item para conferir"
          descricao="Altere os filtros de busca ou família para visualizar outros itens."
        />
      ) : (
        <div className="space-y-3">
          {/* Mobile View: Cards táteis */}
          <div className="block md:hidden space-y-2.5">
            {lista.map((it) => {
              const entry = countEntries[it.code] || {
                mode: 'direct' as const,
                packFactor: it.lastPackQty || it.defaultPackQty || 12,
                packName: it.lastPackName || it.defaultPackName || 'Embalagem',
                packs: 0,
                loose: it.qtyOnHand,
                directQty: String(it.qtyOnHand),
                totalQty: it.qtyOnHand,
              };

              const n = entry.totalQty;
              const saidas = it.qtyOnHand - n;
              const belowMin = it.minQty > 0 && n < it.minQty;
              const isZero = n <= 0;
              const faltaParaIdeal = Math.max(0, it.idealQty - n);
              const photoAge = formatPhotoAge(it.photoDate);
              const conferido = Boolean(touchedCodes[it.code]);

              const toggleMode = () => {
                onUpdateEntry(it.code, (cur) => {
                  const nextMode = cur.mode === 'pack' ? 'direct' : 'pack';
                  const factor = cur.packFactor > 1 ? cur.packFactor : 12;
                  if (nextMode === 'pack') {
                    const p = Math.floor(cur.totalQty / factor);
                    const l = Number((cur.totalQty % factor).toFixed(3));
                    return { ...cur, mode: 'pack', packFactor: factor, packs: p, loose: l };
                  }
                  return { ...cur, mode: 'direct', directQty: String(cur.totalQty) };
                });
              };

              const stepPacks = (delta: number) => {
                onUpdateEntry(it.code, (cur) => {
                  const nextP = Math.max(0, cur.packs + delta);
                  const total = nextP * cur.packFactor + cur.loose;
                  return { ...cur, packs: nextP, totalQty: total, directQty: String(total) };
                });
              };

              const stepLoose = (delta: number) => {
                onUpdateEntry(it.code, (cur) => {
                  const nextL = Math.max(0, Number((cur.loose + delta).toFixed(3)));
                  const total = cur.packs * cur.packFactor + nextL;
                  return { ...cur, loose: nextL, totalQty: total, directQty: String(total) };
                });
              };

              const stepDirect = (delta: number) => {
                onUpdateEntry(it.code, (cur) => {
                  const nextVal = Math.max(0, Number((cur.totalQty + delta).toFixed(3)));
                  return { ...cur, totalQty: nextVal, directQty: String(nextVal) };
                });
              };

              const applySemSaida = () => {
                onUpdateEntry(it.code, (cur) => {
                  const factor = cur.packFactor > 1 ? cur.packFactor : 12;
                  const p = Math.floor(it.qtyOnHand / factor);
                  const l = Number((it.qtyOnHand % factor).toFixed(3));
                  return {
                    ...cur,
                    packs: p,
                    loose: l,
                    totalQty: it.qtyOnHand,
                    directQty: String(it.qtyOnHand),
                  };
                });
              };

              return (
                <div
                  key={it.code}
                  className={`bg-white border rounded-xl p-3.5 space-y-3 ${
                    belowMin ? 'border-red-300' : conferido ? 'border-emerald-300' : 'border-zinc-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    {it.photoData ? (
                      <div
                        onClick={() => onOpenPhoto(it)}
                        className="w-12 h-12 rounded-xl border border-zinc-200 overflow-hidden bg-zinc-100 shrink-0 cursor-pointer relative"
                        title={photoAge.fullDate}
                      >
                        <img src={it.photoData} alt={it.description} className="w-full h-full object-cover" />
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenPhoto(it)}
                        className="w-12 h-12 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 flex flex-col items-center justify-center shrink-0 text-zinc-500 cursor-pointer"
                        title="Adicionar foto"
                      >
                        <Camera className="w-4 h-4" />
                      </button>
                    )}

                    <div className="flex-1 min-w-0">
                      <h4 className="font-bold text-sm text-zinc-900 leading-snug">{it.description}</h4>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-zinc-500">
                        <span className="font-mono">{it.code}</span>
                        <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-medium">
                          {familyLabelMap[it.section] || it.section}
                        </span>
                        {it.location && <span>Local: {it.location}</span>}
                      </div>
                    </div>

                    {saidas > 0 ? (
                      <StatusBadge variante="alerta">-{saidas} {it.unit}</StatusBadge>
                    ) : saidas < 0 ? (
                      <StatusBadge variante="sucesso">+{Math.abs(saidas)} {it.unit}</StatusBadge>
                    ) : conferido ? (
                      <StatusBadge variante="sucesso">Conferido</StatusBadge>
                    ) : (
                      <StatusBadge variante="neutro">Pendente</StatusBadge>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs bg-zinc-50 rounded-lg px-3 py-2 border border-zinc-200">
                    <span>Anterior: <strong>{it.qtyOnHand} {it.unit}</strong></span>
                    <span>Mín/Ideal: <strong>{it.minQty}/{it.idealQty}</strong></span>
                  </div>

                  {(isZero || belowMin) && (
                    <div className={`text-xs font-semibold px-3 py-1.5 rounded-lg border flex items-center justify-between ${
                      isZero ? 'bg-red-50 text-red-800 border-red-200' : 'bg-amber-50 text-amber-900 border-amber-200'
                    }`}>
                      <span className="flex items-center gap-1">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {isZero ? 'Zerado após saída' : `Abaixo do mínimo (${it.minQty})`}
                      </span>
                      <span>Repor {isZero ? it.idealQty : faltaParaIdeal} {it.unit}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={applySemSaida}
                      className="min-h-10 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                      Sem saída ({it.qtyOnHand})
                    </button>
                    <button
                      type="button"
                      onClick={toggleMode}
                      className="min-h-10 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 text-xs font-semibold text-zinc-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {entry.mode === 'pack' ? <Boxes className="h-3.5 w-3.5" /> : <Package className="h-3.5 w-3.5" />}
                      {entry.mode === 'pack' ? 'Embalagem' : 'Direto'}
                    </button>
                  </div>

                  {entry.mode === 'pack' ? (
                    <div className="space-y-2 bg-zinc-50 border border-zinc-200 rounded-lg p-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-800">{entry.packName}</span>
                        {editingFactorItem === it.code ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="1"
                              value={customFactorVal}
                              onChange={(e) => setCustomFactorVal(e.target.value)}
                              className="w-14 text-center text-xs font-bold border border-zinc-300 rounded px-1 py-1 bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const f = Math.max(1, Number(customFactorVal) || 12);
                                onUpdateEntry(it.code, (cur) => ({ ...cur, packFactor: f, totalQty: cur.packs * f + cur.loose }));
                                setEditingFactorItem(null);
                              }}
                              className="px-2 py-1 rounded bg-zinc-900 text-white text-xs font-bold"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setCustomFactorVal(String(entry.packFactor));
                              setEditingFactorItem(it.code);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 cursor-pointer"
                          >
                            c/ {entry.packFactor} {it.unit}
                            <Edit2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <span className="text-[11px] text-zinc-500">Fechados</span>
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => stepPacks(-1)} className="h-10 w-10 rounded-lg border border-zinc-300 bg-white flex items-center justify-center">
                              <Minus className="h-4 w-4" />
                            </button>
                            <input
                              type="number"
                              min="0"
                              value={entry.packs}
                              onChange={(e) => {
                                const p = Math.max(0, Number(e.target.value) || 0);
                                onUpdateEntry(it.code, (cur) => ({ ...cur, packs: p, totalQty: p * cur.packFactor + cur.loose }));
                              }}
                              className="w-full h-10 text-center font-bold text-base border border-zinc-300 rounded-lg bg-white"
                            />
                            <button type="button" onClick={() => stepPacks(1)} className="h-10 w-10 rounded-lg border border-zinc-300 bg-white flex items-center justify-center">
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <span className="text-[11px] text-zinc-500">Solto ({it.unit})</span>
                          <div className="flex items-center gap-1">
                            <button type="button" onClick={() => stepLoose(-1)} className="h-10 w-10 rounded-lg border border-zinc-300 bg-white flex items-center justify-center">
                              <Minus className="h-4 w-4" />
                            </button>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.loose}
                              onChange={(e) => {
                                const l = Math.max(0, Number(e.target.value) || 0);
                                onUpdateEntry(it.code, (cur) => ({ ...cur, loose: l, totalQty: cur.packs * cur.packFactor + l }));
                              }}
                              className="w-full h-10 text-center font-bold text-base border border-zinc-300 rounded-lg bg-white"
                            />
                            <button type="button" onClick={() => stepLoose(1)} className="h-10 w-10 rounded-lg border border-zinc-300 bg-white flex items-center justify-center">
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                      <div className="text-right text-xs font-bold text-zinc-900">
                        Total contado: {entry.totalQty} {it.unit}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => stepDirect(-1)}
                        className="h-11 w-11 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={entry.directQty}
                        onChange={(e) => {
                          const val = e.target.value;
                          const num = Math.max(0, Number(val) || 0);
                          onUpdateEntry(it.code, (cur) => ({ ...cur, directQty: val, totalQty: num }));
                        }}
                        className="flex-1 h-11 text-center font-bold text-base rounded-xl border border-zinc-300 bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => stepDirect(1)}
                        className="h-11 w-11 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop View: Tabela */}
          <div className="hidden md:block bg-white border border-zinc-200 rounded-xl shadow-2xs overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 border-b border-zinc-200 bg-zinc-50">
                  <th className="px-4 py-3">Item / Localização</th>
                  <th className="px-4 py-3">Família</th>
                  <th className="px-4 py-3 text-right">Saldo Anterior</th>
                  <th className="px-4 py-3 text-right">Mín / Ideal</th>
                  <th className="px-4 py-3 text-center w-72">Saldo Físico Atual</th>
                  <th className="px-4 py-3 text-right">Apuração</th>
                  <th className="px-4 py-3 text-right">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {lista.map((it) => {
                  const entry = countEntries[it.code] || {
                    mode: 'direct' as const,
                    packFactor: it.lastPackQty || it.defaultPackQty || 12,
                    packName: it.lastPackName || it.defaultPackName || 'Embalagem',
                    packs: 0,
                    loose: it.qtyOnHand,
                    directQty: String(it.qtyOnHand),
                    totalQty: it.qtyOnHand,
                  };
                  const n = entry.totalQty;
                  const saidas = it.qtyOnHand - n;
                  const belowMin = it.minQty > 0 && n < it.minQty;
                  const isZero = n <= 0;
                  const faltaParaIdeal = Math.max(0, it.idealQty - n);
                  const conferido = Boolean(touchedCodes[it.code]);

                  const toggleMode = () => {
                    onUpdateEntry(it.code, (cur) => {
                      const nextMode = cur.mode === 'pack' ? 'direct' : 'pack';
                      const factor = cur.packFactor > 1 ? cur.packFactor : 12;
                      if (nextMode === 'pack') {
                        const p = Math.floor(cur.totalQty / factor);
                        const l = Number((cur.totalQty % factor).toFixed(3));
                        return { ...cur, mode: 'pack', packFactor: factor, packs: p, loose: l };
                      }
                      return { ...cur, mode: 'direct', directQty: String(cur.totalQty) };
                    });
                  };

                  return (
                    <tr key={it.code} className={conferido ? 'bg-emerald-50/20 hover:bg-zinc-50' : 'hover:bg-zinc-50/70'}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          {it.photoData ? (
                            <div
                              onClick={() => onOpenPhoto(it)}
                              className="w-9 h-9 rounded-lg border border-zinc-200 overflow-hidden bg-zinc-100 shrink-0 cursor-pointer relative group"
                            >
                              <img src={it.photoData} alt={it.description} className="w-full h-full object-cover" />
                              <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <Maximize2 className="w-3 h-3 text-white" />
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenPhoto(it)}
                              className="w-9 h-9 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 flex items-center justify-center shrink-0 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                            >
                              <Camera className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <div>
                            <p className="font-bold text-zinc-900">{it.description}</p>
                            <p className="text-[11px] text-zinc-500">
                              <span className="font-mono">{it.code}</span>
                              {it.location ? ` · Local: ${it.location}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-zinc-600">{familyLabelMap[it.section] || it.section}</td>
                      <td className="px-4 py-3 text-right font-bold text-zinc-700 tabular-nums">
                        {it.qtyOnHand} <span className="font-normal text-zinc-400">{it.unit}</span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <span className="font-bold text-zinc-700">{it.minQty}</span>
                        <span className="text-zinc-400"> / </span>
                        <span className="font-bold text-zinc-900">{it.idealQty}</span>
                      </td>
                      <td className="px-4 py-2">
                        {entry.mode === 'pack' ? (
                          <div className="flex flex-col items-center gap-1.5 bg-zinc-50 p-2 rounded-lg border border-zinc-200">
                            <div className="flex items-center gap-1.5 text-xs">
                              <input
                                type="number"
                                min="0"
                                value={entry.packs}
                                onChange={(e) => {
                                  const p = Math.max(0, Number(e.target.value) || 0);
                                  onUpdateEntry(it.code, (cur) => ({ ...cur, packs: p, totalQty: p * cur.packFactor + cur.loose }));
                                }}
                                className="w-14 text-center font-bold text-xs rounded-md border border-zinc-300 px-1 py-1 bg-white"
                              />
                              <span className="text-[11px] font-bold text-zinc-800">× {entry.packFactor} +</span>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={entry.loose}
                                onChange={(e) => {
                                  const l = Math.max(0, Number(e.target.value) || 0);
                                  onUpdateEntry(it.code, (cur) => ({ ...cur, loose: l, totalQty: cur.packs * cur.packFactor + l }));
                                }}
                                className="w-14 text-center font-bold text-xs rounded-md border border-zinc-300 px-1 py-1 bg-white"
                              />
                              <span className="text-[11px] font-extrabold text-zinc-900">= {entry.totalQty}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const factor = entry.packFactor > 1 ? entry.packFactor : 12;
                                  const p = Math.floor(it.qtyOnHand / factor);
                                  const l = Number((it.qtyOnHand % factor).toFixed(3));
                                  onUpdateEntry(it.code, (cur) => ({
                                    ...cur,
                                    packs: p,
                                    loose: l,
                                    totalQty: it.qtyOnHand,
                                    directQty: String(it.qtyOnHand),
                                  }));
                                }}
                                className="text-[11px] font-semibold text-zinc-800 bg-white border border-zinc-200 px-2 py-0.5 rounded hover:bg-zinc-50 cursor-pointer"
                              >
                                Sem saída
                              </button>
                              <button
                                type="button"
                                onClick={toggleMode}
                                className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer"
                              >
                                Modo direto
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-1.5">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.directQty}
                              onChange={(e) => {
                                const val = e.target.value;
                                const num = Math.max(0, Number(val) || 0);
                                onUpdateEntry(it.code, (cur) => ({ ...cur, directQty: val, totalQty: num }));
                              }}
                              className="w-24 text-center font-bold text-xs rounded-lg border border-zinc-300 px-2.5 py-1.5 bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateEntry(it.code, (cur) => ({
                                  ...cur,
                                  directQty: String(it.qtyOnHand),
                                  totalQty: it.qtyOnHand,
                                }));
                              }}
                              className="px-2 py-1.5 rounded-lg border border-zinc-200 bg-white text-[11px] font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                              title="Confirmar sem saídas"
                            >
                              =
                            </button>
                            <button
                              type="button"
                              onClick={toggleMode}
                              className="p-1.5 rounded-lg border border-zinc-200 bg-white text-zinc-600 hover:text-zinc-900 cursor-pointer"
                              title="Contar por embalagem + solto"
                            >
                              <Boxes className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {saidas > 0 ? (
                          <StatusBadge variante="alerta">
                            <TrendingDown className="h-3 w-3 inline mr-1" />
                            -{saidas} {it.unit}
                          </StatusBadge>
                        ) : saidas < 0 ? (
                          <StatusBadge variante="sucesso">
                            <TrendingUp className="h-3 w-3 inline mr-1" />
                            +{Math.abs(saidas)} {it.unit}
                          </StatusBadge>
                        ) : conferido ? (
                          <StatusBadge variante="sucesso">Conferido</StatusBadge>
                        ) : (
                          <span className="text-zinc-400">Pendente</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isZero ? (
                          <StatusBadge variante="erro">Zerado · repor {it.idealQty}</StatusBadge>
                        ) : belowMin ? (
                          <StatusBadge variante="alerta">Abaixo mín. · repor {faltaParaIdeal}</StatusBadge>
                        ) : n >= it.idealQty ? (
                          <span className="text-[11px] font-semibold text-emerald-700">Abastecido</span>
                        ) : (
                          <span className="text-[11px] text-zinc-500">Estável</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
