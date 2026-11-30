import React from 'react';
import { CheckCircle2, FileText, Truck, XCircle } from 'lucide-react';
import { useAviso } from '../../../geral/components/ui/Aviso';
import { usePreviaServidor } from '../../../producao/lib/usePreviaServidor';
import type { SalesOrder } from '../lib/types';

interface PedidoStatusActionsProps {
  order: SalesOrder;
  onChanged: () => void;
}

export function PedidoStatusActions({ order, onChanged }: PedidoStatusActionsProps) {
  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  const id = order.id;
  const st = order.status_nexus || 'aberto';
  if (!id || st === 'despachado' || st === 'cancelado') {
    return null;
  }

  const enviarSeparacao = () => {
    void pedirPrevia({
      url: `/vendas/pedidos/${id}/enviar-separacao`,
      init: { method: 'POST' },
      titulo: `Enviar pedido #${order.n_pedido} para Separação`,
      confirmarRotulo: 'Enviar para Separação',
      linhas: (d) => {
        const res = d?.resultado ?? d ?? {};
        return [
          {
            titulo: 'Fluxo Vendas → Expedição',
            detalhe: `${res.statusAntes ?? st} → ${res.statusDepois ?? 'em_separacao'} (${res.residualUnidades ?? order.residual_un ?? 0} un)`,
          },
        ];
      },
      erroPadrao: 'Não foi possível enviar para separação.',
      aoConcluir: () => {
        avisar(`Pedido #${order.n_pedido} enviado para a fila de separação.`, 'sucesso');
        onChanged();
      },
    });
  };

  const faturar = () => {
    const nfStr = window.prompt('Número da Nota Fiscal (opcional):', order.n_nota_fiscal > 0 ? String(order.n_nota_fiscal) : '');
    if (nfStr === null) return;
    const nfNum = Number(nfStr.trim());
    void pedirPrevia({
      url: `/vendas/pedidos/${id}/faturar`,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notaFiscal: Number.isFinite(nfNum) && nfNum > 0 ? Math.round(nfNum) : null }),
      },
      titulo: `Faturar pedido #${order.n_pedido}`,
      confirmarRotulo: 'Confirmar faturamento',
      linhas: (d) => {
        const res = d?.resultado ?? d ?? {};
        return [
          {
            titulo: 'Status do pedido',
            detalhe: `${res.statusAntes ?? st} → faturado${res.notaFiscal ? ` · NF ${res.notaFiscal}` : ''}`,
          },
        ];
      },
      erroPadrao: 'Não foi possível faturar o pedido.',
      aoConcluir: () => {
        avisar(`Pedido #${order.n_pedido} marcado como faturado.`, 'sucesso');
        onChanged();
      },
    });
  };

  const cancelar = () => {
    const motivo = window.prompt(`Motivo do cancelamento do pedido #${order.n_pedido}:`);
    if (!motivo || !motivo.trim()) return;
    void pedirPrevia({
      url: `/vendas/pedidos/${id}/cancelar`,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivo: motivo.trim() }),
      },
      titulo: `Cancelar pedido #${order.n_pedido}`,
      confirmarRotulo: 'Confirmar cancelamento',
      linhas: (d) => {
        const res = d?.resultado ?? d ?? {};
        return [
          {
            titulo: 'Cancelamento auditado',
            detalhe: `Motivo: ${res.motivo ?? motivo.trim()}`,
          },
        ];
      },
      erroPadrao: 'Não foi possível cancelar o pedido.',
      aoConcluir: () => {
        avisar(`Pedido #${order.n_pedido} cancelado.`, 'sucesso');
        onChanged();
      },
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200">
        {st === 'aberto' && (
          <button
            type="button"
            onClick={enviarSeparacao}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 cursor-pointer"
          >
            <Truck className="h-3.5 w-3.5" /> Enviar para Separação
          </button>
        )}
        {(st === 'aberto' || st === 'em_separacao') && (
          <button
            type="button"
            onClick={faturar}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 bg-white text-zinc-800 text-xs font-bold hover:bg-zinc-50 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5" /> Faturar
          </button>
        )}
        {st === 'faturado' && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" /> Aguardando despacho na Expedição
          </span>
        )}
        <button
          type="button"
          onClick={cancelar}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-700 text-xs font-bold hover:bg-rose-100 cursor-pointer ml-auto"
        >
          <XCircle className="h-3.5 w-3.5" /> Cancelar pedido
        </button>
      </div>
      {elementoPrevia}
      {aviso}
    </>
  );
}
