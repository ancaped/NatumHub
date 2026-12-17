import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '../../lib/utils';

export type BannerVariante = 'info' | 'alerta' | 'erro' | 'sucesso';

const ESTILOS: Record<BannerVariante, string> = {
  info: 'bg-zinc-50 border-zinc-200 text-zinc-800',
  alerta: 'bg-amber-50 border-amber-200 text-amber-900',
  erro: 'bg-red-50 border-red-200 text-red-900',
  sucesso: 'bg-emerald-50 border-emerald-200 text-emerald-900',
};

const BADGE_ESTILOS: Record<BannerVariante, string> = {
  info: 'bg-zinc-200 text-zinc-900',
  alerta: 'bg-amber-100 text-amber-900 border border-amber-300',
  erro: 'bg-red-100 text-red-900 border border-red-300',
  sucesso: 'bg-emerald-100 text-emerald-900 border border-emerald-300',
};

const ICONES: Record<BannerVariante, React.ComponentType<{ className?: string }>> = {
  info: Info,
  alerta: AlertTriangle,
  erro: XCircle,
  sucesso: CheckCircle2,
};

interface BannerAvisoProps {
  variante?: BannerVariante;
  mensagem: React.ReactNode;
  contador?: number;
  acaoLabel?: string;
  onAcao?: () => void;
  title?: string;
  className?: string;
}

/**
 * Faixa discreta e padronizada para avisos operacionais, alertas de dados e contadores
 * (ex.: "227 produtos sem peso na descrição" com ação "Ver lista").
 */
export function BannerAviso({
  variante = 'info',
  mensagem,
  contador,
  acaoLabel,
  onAcao,
  title,
  className,
}: BannerAvisoProps) {
  const Icone = ICONES[variante];

  return (
    <div
      role={variante === 'erro' || variante === 'alerta' ? 'alert' : 'status'}
      title={title}
      className={cn(
        'rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs',
        ESTILOS[variante],
        className,
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Icone className="h-4 w-4 shrink-0" />
        {typeof contador === 'number' && (
          <span className={cn('px-1.5 py-0.5 rounded font-mono text-[11px] font-bold shrink-0', BADGE_ESTILOS[variante])}>
            {contador.toLocaleString('pt-BR')}
          </span>
        )}
        <span className="font-medium leading-snug">{mensagem}</span>
      </div>

      {acaoLabel && onAcao && (
        <button
          type="button"
          onClick={onAcao}
          className="text-xs font-bold underline underline-offset-2 hover:opacity-80 cursor-pointer shrink-0 max-md:min-h-10 max-md:px-1 inline-flex items-center"
        >
          {acaoLabel}
        </button>
      )}
    </div>
  );
}
