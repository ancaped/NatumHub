import React from 'react';
import { cn } from '../../lib/utils';

export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('bg-white border border-zinc-200 rounded-xl shadow-2xs overflow-hidden', className)}>
      {children}
    </div>
  );
}

export function CardHeader({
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
    <div className={cn('px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2', className)}>
      <div className="min-w-0">
        <div className="text-xs sm:text-sm font-bold text-zinc-900 truncate">{title}</div>
        {subtitle && <div className="text-[11px] text-zinc-600 mt-0.5">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5 shrink-0">{actions}</div>}
    </div>
  );
}

export function CardBody({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn('p-3 sm:p-4', className)}>{children}</div>;
}

export function CardFooter({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('px-3.5 py-2.5 bg-zinc-50 border-t border-zinc-200 flex flex-wrap items-center justify-end gap-2', className)}>
      {children}
    </div>
  );
}
