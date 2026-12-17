import React from 'react';
import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './Button';
import { cn } from '../../lib/utils';

export function LoadingState({
  mensagem = 'Carregando dados…',
  className,
}: {
  mensagem?: string;
  className?: string;
}) {
  return (
    <div className={cn('bg-white border border-zinc-200 rounded-xl p-8 flex flex-col items-center justify-center gap-2 text-zinc-600', className)}>
      <Loader2 className="h-5 w-5 animate-spin text-zinc-500" />
      <span className="text-xs sm:text-sm font-medium">{mensagem}</span>
    </div>
  );
}

export function EmptyState({
  titulo = 'Nenhum item encontrado',
  descricao,
  acao,
  className,
}: {
  titulo?: string;
  descricao?: string;
  acao?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('bg-white border border-zinc-200 rounded-xl p-8 flex flex-col items-center justify-center text-center gap-2', className)}>
      <Inbox className="h-6 w-6 text-zinc-400" />
      <div className="text-sm font-semibold text-zinc-900">{titulo}</div>
      {descricao && <p className="text-xs text-zinc-600 max-w-md">{descricao}</p>}
      {acao && <div className="mt-2">{acao}</div>}
    </div>
  );
}

export function ErrorState({
  titulo = 'Não foi possível carregar os dados',
  mensagem,
  onTentarNovamente,
  className,
}: {
  titulo?: string;
  mensagem: string;
  onTentarNovamente?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cn('bg-red-50 border border-red-200 rounded-xl p-6 flex flex-col items-center justify-center text-center gap-2 text-red-900', className)}>
      <AlertTriangle className="h-6 w-6 text-red-700" />
      <div className="text-sm font-bold">{titulo}</div>
      <p className="text-xs text-red-800 max-w-lg">{mensagem}</p>
      {onTentarNovamente && (
        <Button
          variant="secondary"
          size="sm"
          onClick={onTentarNovamente}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          className="mt-2"
        >
          Tentar novamente
        </Button>
      )}
    </div>
  );
}
