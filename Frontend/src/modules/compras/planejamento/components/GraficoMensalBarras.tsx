import React, { useMemo } from 'react';

export interface PontoMensal {
  month: string;
  qty: number;
}

const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/** Extrai e ordena (desc) os anos disponíveis a partir do histórico anual e das séries mensais. */
export function anosDoHistorico(
  yoy?: { year: number }[] | null,
  ...seriesList: Array<PontoMensal[] | null | undefined>
): number[] {
  const years = new Set<number>();
  yoy?.forEach((c) => {
    if (Number.isFinite(c.year) && c.year > 1900) years.add(c.year);
  });
  for (const serie of seriesList) {
    serie?.forEach((p) => {
      const yr = parseInt((p.month || '').split('-')[0], 10);
      if (Number.isFinite(yr) && yr > 1900) years.add(yr);
    });
  }
  if (years.size === 0) years.add(new Date().getFullYear());
  return Array.from(years).sort((a, b) => b - a);
}

/** Gráfico de barras mensais (12 meses) compartilhado entre os detalhes de Compras. */
export function GraficoMensalBarras({
  series,
  year,
  unit,
  emptyText = 'Nenhum registro mensal neste ano.',
  secondarySeries,
  secondaryUnit,
}: {
  series: PontoMensal[] | null | undefined;
  year: number;
  unit: string;
  emptyText?: string;
  secondarySeries?: PontoMensal[] | null;
  secondaryUnit?: string;
}) {
  const meses = useMemo(() => {
    const lista = MESES_CURTOS.map((label, i) => ({
      monthKey: `${year}-${String(i + 1).padStart(2, '0')}`,
      label,
      qty: 0,
      secondaryQty: 0,
    }));
    series?.forEach((p) => {
      const m = lista.find((x) => x.monthKey === p.month);
      if (m) m.qty += Number(p.qty) || 0;
    });
    secondarySeries?.forEach((p) => {
      const m = lista.find((x) => x.monthKey === p.month);
      if (m) m.secondaryQty += Number(p.qty) || 0;
    });
    const maxQty = Math.max(...lista.map((m) => m.qty), 0);
    return {
      maxQty,
      items: lista.map((m) => ({
        ...m,
        percent: maxQty > 0 ? (m.qty / maxQty) * 100 : 0,
      })),
    };
  }, [series, secondarySeries, year]);

  if (!series || series.length === 0) {
    return <p className="text-xs text-zinc-400 italic py-3">{emptyText}</p>;
  }

  return (
    <div className="p-3 sm:p-4 bg-zinc-50/70 border border-zinc-200 rounded-xl space-y-2">
      <div className="grid grid-cols-12 gap-1 sm:gap-1.5 h-28 px-1 sm:px-2 items-end border-b border-zinc-200 pb-1">
        {meses.items.map((m) => {
          const valorTexto = `${m.qty.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${unit}`.trim();
          const secTexto = secondarySeries && secondaryUnit
            ? ` · ${m.secondaryQty.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${secondaryUnit}`.trim()
            : '';
          const tooltipTexto = `${valorTexto}${secTexto}`;
          const temConsumo = m.qty > 0;
          return (
            <div
              key={m.monthKey}
              tabIndex={0}
              title={`${m.label}/${year}: ${tooltipTexto}`}
              className="group relative flex flex-col justify-end h-full focus:outline-none"
            >
              <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 bg-zinc-900 text-white text-[11px] font-bold py-1 px-1.5 rounded opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition-opacity whitespace-nowrap z-10 pointer-events-none shadow-md">
                {tooltipTexto}
              </div>
              <div
                style={{
                  height: temConsumo ? `${m.percent}%` : '2px',
                  minHeight: temConsumo ? '4px' : undefined,
                }}
                className={
                  temConsumo
                    ? 'w-full bg-zinc-800 rounded-t-sm group-hover:bg-zinc-950 transition-colors cursor-pointer'
                    : 'w-full bg-zinc-200 rounded-t-sm'
                }
              />
            </div>
          );
        })}
      </div>
      <div className="grid grid-cols-12 gap-1 sm:gap-1.5 px-1 sm:px-2">
        {meses.items.map((m) => (
          <div key={m.monthKey} className="text-center">
            <span className="text-[11px] sm:text-[11px] text-zinc-500 font-bold uppercase block">
              {m.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
