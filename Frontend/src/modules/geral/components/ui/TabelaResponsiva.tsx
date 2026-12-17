import React from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '../../lib/utils';

export function PageHeader({
  title,
  subtitle,
  actions,
  className,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 mb-3', className)}>
      <div className="min-w-0">
        <h2 className="text-base sm:text-lg font-bold tracking-tight text-zinc-900 truncate">{title}</h2>
        {subtitle && <p className="text-xs text-zinc-600 mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/** Barra de busca + filtros responsiva (`text-base` no celular para evitar zoom automático no iOS). */
export function FilterToolbar({
  search,
  onSearchChange,
  placeholder = 'Buscar…',
  children,
  className,
}: {
  search: string;
  onSearchChange: (valor: string) => void;
  placeholder?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('bg-white border border-zinc-200 rounded-xl p-2.5 sm:p-3 flex flex-wrap items-center gap-2 mb-3', className)}>
      <div className="relative flex-1 min-w-[min(220px,100%)]">
        <Search className="h-4 w-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={placeholder}
          className="w-full pl-9 pr-9 py-2 max-md:min-h-11 text-base md:text-xs bg-zinc-50 border border-zinc-300 rounded-lg text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-zinc-400"
        />
        {search && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            aria-label="Limpar busca"
            title="Limpar busca"
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/70 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** Container responsivo de tabela: rola horizontalmente no desktop/tablet ou exibe cartões no celular. */
export function TabelaResponsiva({
  children,
  mobileCards,
  className,
}: {
  children: React.ReactNode;
  mobileCards?: React.ReactNode;
  className?: string;
}) {
  return (
    <>
      {mobileCards && <div className="md:hidden space-y-2">{mobileCards}</div>}
      <div
        className={cn(
          'bg-white border border-zinc-200 rounded-xl shadow-2xs overflow-x-auto',
          mobileCards && 'hidden md:block',
          className,
        )}
      >
        <table className="w-full text-xs text-left border-collapse">{children}</table>
      </div>
    </>
  );
}
