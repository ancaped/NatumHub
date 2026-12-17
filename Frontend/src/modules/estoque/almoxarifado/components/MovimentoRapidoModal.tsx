import React, { useState } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Button, Modal } from '../../../geral/components/ui';
import type { TipoAviso } from '../../../geral/components/ui';
import { usePreviaServidor } from '../../../producao/lib/usePreviaServidor';
import type { AlmoxOpsItem } from '../../ops/types';

const SETORES_RAPIDOS = [
  'Produção',
  'Envase',
  'Rotulagem',
  'Qualidade',
  'Manutenção',
  'Expedição',
  'Limpeza',
  'Administrativo',
];

interface MovimentoRapidoModalProps {
  item: AlmoxOpsItem;
  tipoInicial?: 'saida' | 'entrada';
  setorInicial?: string;
  motivoInicial?: string;
  onClose: () => void;
  onConcluido: (mensagem: string) => Promise<void> | void;
}

export function MovimentoRapidoModal({
  item,
  tipoInicial = 'saida',
  setorInicial = '',
  motivoInicial = '',
  onClose,
  onConcluido,
}: MovimentoRapidoModalProps) {
  const [tipo, setTipo] = useState<'saida' | 'entrada'>(tipoInicial);
  const [quantidade, setQuantidade] = useState('1');
  const [setor, setSetor] = useState(setorInicial);
  const [motivo, setMotivo] = useState(motivoInicial);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { pedir: pedirPrevia, elemento: previaElemento } = usePreviaServidor(
    (msg, t: TipoAviso = 'erro') => {
      if (t === 'erro') setErro(msg);
    },
  );

  const qtyNum = Number(quantidade.replace(',', '.'));
  const saldoPrevisto =
    Number.isFinite(qtyNum) && qtyNum > 0
      ? Number((tipo === 'entrada' ? item.qtyOnHand + qtyNum : item.qtyOnHand - qtyNum).toFixed(3))
      : item.qtyOnHand;

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setErro('Informe uma quantidade maior que zero.');
      return;
    }
    if (tipo === 'saida' && !setor.trim()) {
      setErro('Informe o setor ou destino da retirada.');
      return;
    }

    setErro(null);
    setBusy(true);
    try {
      await pedirPrevia({
        url: '/almox/movements',
        init: {
          method: 'POST',
          body: JSON.stringify({
            itemCode: item.code,
            movementType: tipo,
            quantity: qtyNum,
            sector: setor.trim() || undefined,
            reason: motivo.trim() || (tipo === 'saida' ? 'Retirada rápida' : 'Entrada rápida'),
          }),
        },
        titulo: tipo === 'saida' ? 'Confirmar retirada do almoxarifado' : 'Confirmar entrada no almoxarifado',
        confirmarRotulo: tipo === 'saida' ? 'Confirmar retirada' : 'Confirmar entrada',
        linhas: () => [
          { titulo: 'Item', detalhe: `${item.description} (${item.code})` },
          { titulo: 'Movimento', detalhe: `${tipo === 'saida' ? 'Saída' : 'Entrada'} de ${qtyNum} ${item.unit}` },
          { titulo: 'Saldo', detalhe: `${item.qtyOnHand} → ${saldoPrevisto} ${item.unit}` },
          ...(setor.trim() ? [{ titulo: 'Setor / Destino', detalhe: setor.trim() }] : []),
        ],
        avisos: () =>
          tipo === 'saida' && item.minQty > 0 && saldoPrevisto < item.minQty
            ? [`Após esta retirada o saldo ficará abaixo do mínimo (${item.minQty} ${item.unit}).`]
            : [],
        erroPadrao: 'Não foi possível registrar o movimento.',
        aoConcluir: async () => {
          const rotulo = tipo === 'saida' ? 'Retirada' : 'Entrada';
          await onConcluido(`${rotulo} de ${qtyNum} ${item.unit} registrada para "${item.description}".`);
          onClose();
        },
      });
    } catch (err: unknown) {
      setErro(err instanceof Error ? err.message : 'Não foi possível registrar o movimento.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title={tipo === 'saida' ? 'Registrar retirada' : 'Registrar entrada'}
        subtitle={`${item.description} · Saldo atual: ${item.qtyOnHand} ${item.unit}`}
        size="md"
      >
        <form onSubmit={(e) => void enviar(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTipo('saida')}
              className={`min-h-11 px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                tipo === 'saida'
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <ArrowUpRight className="h-4 w-4" />
              Retirada (Saída)
            </button>
            <button
              type="button"
              onClick={() => setTipo('entrada')}
              className={`min-h-11 px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                tipo === 'entrada'
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <ArrowDownRight className="h-4 w-4" />
              Entrada (Reposição)
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-zinc-700">Quantidade ({item.unit})</span>
              <input
                type="number"
                step="any"
                min="0.001"
                autoFocus
                value={quantidade}
                onChange={(e) => setQuantidade(e.target.value)}
                className="w-full px-3 py-2 min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-sm font-bold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
              />
            </label>
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 flex flex-col justify-center">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Saldo após movimento</span>
              <span className={`text-base font-extrabold tabular-nums ${saldoPrevisto < 0 ? 'text-red-700' : 'text-zinc-900'}`}>
                {saldoPrevisto} {item.unit}
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700">
              {tipo === 'saida' ? 'Setor / Destino *' : 'Setor / Origem (opcional)'}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {SETORES_RAPIDOS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSetor(s)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                    setor === s
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={setor}
              onChange={(e) => setSetor(e.target.value)}
              placeholder="Ou digite outro setor / equipamento..."
              className="w-full px-3 py-2 min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-zinc-700">Observação (opcional)</span>
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder={tipo === 'saida' ? 'Ex: Troca na linha de envase' : 'Ex: Compra direta / devolução'}
              className="w-full px-3 py-2 min-h-11 rounded-lg border border-zinc-300 bg-white text-base md:text-xs text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </label>

          {erro && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {erro}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-zinc-200">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={busy}>
              Continuar
            </Button>
          </div>
        </form>
      </Modal>
      {previaElemento}
    </>
  );
}
