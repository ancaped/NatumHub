import React from 'react';
import { cn } from '../../lib/utils';

export type BadgeVariante = 'neutro' | 'sucesso' | 'alerta' | 'erro' | 'manual';

const ESTILOS: Record<BadgeVariante, string> = {
  neutro: 'bg-zinc-100 text-zinc-800 border-zinc-200',
  sucesso: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  alerta: 'bg-amber-50 text-amber-800 border-amber-200',
  erro: 'bg-red-50 text-red-800 border-red-200',
  manual: 'bg-zinc-900 text-white border-zinc-900',
};

/** Tag compacta de status seguindo a paleta HSL Zinc (mínimo 11px e contraste AA). */
export function StatusBadge({
  variante = 'neutro',
  children,
  title,
  className,
}: {
  variante?: BadgeVariante;
  children: React.ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold leading-tight whitespace-nowrap',
        ESTILOS[variante],
        className,
      )}
    >
      {children}
    </span>
  );
}
