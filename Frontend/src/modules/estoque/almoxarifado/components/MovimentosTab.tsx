import React, { useMemo, useState } from 'react';
import { EmptyState, FilterToolbar, StatusBadge, TabelaResponsiva } from '../../../geral/components/ui';
import { formatarDataBR, formatarMoedaBR } from '../../../geral/lib/format';
import type { AlmoxMovement } from '../../ops/types';

const TIPO_MOVIMENTO: Record<string, string> = {
  entrada: 'Entrada',
  saida: 'Saída',
  ajuste: 'Ajuste',
};

export interface MaintInfo {
  equipamento?: string;
  tipo?: string;
}

interface MovimentosTabProps {
  moves: AlmoxMovement[];
  search: string;
  onSearchChange: (v: string) => void;
  maintMap?: Record<string, MaintInfo>;
}

export function MovimentosTab({ moves, search, onSearchChange, maintMap }: MovimentosTabProps) {
  const [tipoFiltro, setTipoFiltro] = useState<'todos' | 'entrada' | 'saida' | 'ajuste'>('todos');
  const [periodoDias, setPeriodoDias] = useState<'tudo' | '1' | '7' | '30'>('30');
  const [setorFiltro, setSetorFiltro] = useState('todos');

  const setores = useMemo(() => {
    const set = new Set<string>();
    for (const m of moves) {
      if (m.sector?.trim()) set.add(m.sector.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [moves]);

  const filtrados = useMemo(() => {
    const termo = search.trim().toLowerCase();
    const limiteMs =
      periodoDias === 'tudo' ? null : Date.now() - Number(periodoDias) * 24 * 60 * 60 * 1000;

    return moves.filter((m) => {
      const t = (m.movementType || '').toLowerCase();
      if (tipoFiltro !== 'todos' && t !== tipoFiltro) return false;
      if (setorFiltro !== 'todos' && (m.sector || '').trim() !== setorFiltro) return false;
      if (limiteMs !== null && m.occurredAt) {
        const dt = new Date(m.occurredAt).getTime();
        if (!Number.isNaN(dt) && dt < limiteMs) return false;
      }
      if (!termo) return true;
      return (
        (m.itemCode || '').toLowerCase().includes(termo) ||
        (m.itemDescription || '').toLowerCase().includes(termo) ||
        (m.sector || '').toLowerCase().includes(termo) ||
        (m.reason || '').toLowerCase().includes(termo)
      );
    });
  }, [moves, search, tipoFiltro, setorFiltro, periodoDias]);

  const motivoLegivel = (m: AlmoxMovement) => {
    if (m.documentRef && maintMap?.[m.documentRef]) {
      const info = maintMap[m.documentRef];
      const base = info.tipo ? `Manutenção (${info.tipo})` : 'Manutenção';
      return info.equipamento ? `${base} · ${info.equipamento}` : base;
    }
    return m.reason || '';
  };

  const badgeVariante = (tipo: string) => {
    if (tipo === 'entrada') return 'sucesso' as const;
    if (tipo === 'saida') return 'erro' as const;
    return 'alerta' as const;
  };

  const selectClass =
    'px-2.5 py-1.5 max-md:min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs font-medium text-zinc-700 focus:outline-none focus:ring-1 focus:ring-zinc-400 cursor-pointer';

  return (
    <div className="space-y-3">
      <FilterToolbar
        search={search}
        onSearchChange={onSearchChange}
        placeholder="Buscar por item, código, setor ou observação..."
        className="mb-0"
      >
        <select
          aria-label="Filtrar por tipo de movimento"
          value={tipoFiltro}
          onChange={(e) => setTipoFiltro(e.target.value as typeof tipoFiltro)}
          className={selectClass}
        >
          <option value="todos">Tipo: Todos</option>
          <option value="entrada">Entrada</option>
          <option value="saida">Saída</option>
          <option value="ajuste">Ajuste</option>
        </select>

        <select
          aria-label="Filtrar por período"
          value={periodoDias}
          onChange={(e) => setPeriodoDias(e.target.value as typeof periodoDias)}
          className={selectClass}
        >
          <option value="1">Hoje / 24h</option>
          <option value="7">Últimos 7 dias</option>
          <option value="30">Últimos 30 dias</option>
          <option value="tudo">Todo histórico</option>
        </select>

        {setores.length > 0 && (
          <select
            aria-label="Filtrar por setor"
            value={setorFiltro}
            onChange={(e) => setSetorFiltro(e.target.value)}
            className={selectClass}
          >
            <option value="todos">Setor: Todos</option>
            {setores.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
      </FilterToolbar>

      {filtrados.length === 0 ? (
        <EmptyState
          titulo="Nenhuma movimentação encontrada"
          descricao="Ajuste o período, o tipo ou os filtros de busca para ver mais registros."
        />
      ) : (
        <TabelaResponsiva
          mobileCards={filtrados.slice(0, 120).map((m) => {
            const tipo = (m.movementType || '').toLowerCase();
            const motivo = motivoLegivel(m);
            return (
              <div key={m.id} className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-zinc-900 leading-snug">{m.itemDescription || m.itemCode}</p>
                    <p className="font-mono text-[11px] text-zinc-500">{m.itemCode}</p>
                  </div>
                  <StatusBadge variante={badgeVariante(tipo)}>
                    {TIPO_MOVIMENTO[tipo] || m.movementType}
                  </StatusBadge>
                </div>
                <div className="flex items-center justify-between text-xs pt-1.5 border-t border-zinc-100">
                  <span className="font-bold text-zinc-900">Quantidade: {m.quantity}</span>
                  <span className="text-zinc-500 font-mono">{formatarDataBR(m.occurredAt)}</span>
                </div>
                {(m.sector || m.variantLabel || m.totalPaid != null || motivo) && (
                  <div className="text-[11px] text-zinc-600 bg-zinc-50 rounded-lg px-2.5 py-1.5 flex flex-wrap gap-x-3 gap-y-1">
                    {m.sector && <span>Setor: <strong>{m.sector}</strong></span>}
                    {motivo && <span>{motivo}</span>}
                    {m.variantLabel && <span>Var: {m.variantLabel}</span>}
                    {m.totalPaid != null && <span>Total: {formatarMoedaBR(m.totalPaid)}</span>}
                  </div>
                )}
              </div>
            );
          })}
        >
          <thead>
            <tr className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 border-b border-zinc-200 bg-zinc-50">
              <th className="px-4 py-3">Data</th>
              <th className="px-4 py-3">Item / Código</th>
              <th className="px-4 py-3">Tipo</th>
              <th className="px-4 py-3 text-right">Quantidade</th>
              <th className="px-4 py-3">Setor / Destino</th>
              <th className="px-4 py-3">Detalhes / Valores</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {filtrados.slice(0, 150).map((m) => {
              const tipo = (m.movementType || '').toLowerCase();
              const detalhe = [
                m.variantLabel,
                m.packLabel,
                m.packCount ? `${m.packCount} pacotes` : null,
                m.totalPaid != null ? formatarMoedaBR(m.totalPaid) : null,
                motivoLegivel(m) || null,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <tr key={m.id} className="hover:bg-zinc-50/70">
                  <td className="px-4 py-3 text-zinc-600 font-mono whitespace-nowrap">{formatarDataBR(m.occurredAt)}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-zinc-900">{m.itemDescription || m.itemCode}</div>
                    <div className="font-mono text-[11px] text-zinc-500">{m.itemCode}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge variante={badgeVariante(tipo)}>
                      {TIPO_MOVIMENTO[tipo] || m.movementType}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-zinc-900 tabular-nums">{m.quantity}</td>
                  <td className="px-4 py-3 text-zinc-600">{m.sector || '—'}</td>
                  <td className="px-4 py-3 text-zinc-600">{detalhe || '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </TabelaResponsiva>
      )}
    </div>
  );
}
