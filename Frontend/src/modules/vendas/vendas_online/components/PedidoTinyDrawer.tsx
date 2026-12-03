import React from 'react';
import { FileText, Package } from 'lucide-react';
import Drawer from '../../../geral/components/ui/Drawer';
import { StatusBadge } from '../../../geral/components/ui/ReportKit';
import type { PedidoTiny } from '../types';

interface Props {
  pedido: PedidoTiny | null;
  onClose: () => void;
}

export function formatCurrencyBr(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDateBr(iso: string | null | undefined) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function situacaoVariante(grupo: string) {
  if (grupo === 'faturado') return 'saudavel' as const;
  if (grupo === 'cancelado') return 'descontinuado' as const;
  return 'ordem' as const;
}

export function PedidoTinyDrawer({ pedido, onClose }: Props) {
  if (!pedido) return null;

  return (
    <Drawer
      isOpen={Boolean(pedido)}
      onClose={onClose}
      title={`Pedido Tiny #${pedido.numero ?? pedido.tinyPedidoId}`}
      subtitle={`Canal: ${pedido.canal} · Data: ${formatDateBr(pedido.dataPedido)}`}
      badge={
        <StatusBadge variante={situacaoVariante(pedido.situacaoGrupo)}>
          {pedido.situacao}
        </StatusBadge>
      }
      size="lg"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 space-y-1">
            <div className="text-zinc-500 font-medium">Cliente</div>
            <div className="font-semibold text-zinc-900">{pedido.clienteNome || '—'}</div>
            <div className="text-zinc-500">
              Pedido loja: {pedido.numeroEcommerce || '—'}
              {pedido.formaEnvio ? ` · Envio: ${pedido.formaEnvio}` : ''}
            </div>
            {pedido.codigoRastreio && (
              <div className="text-zinc-600 font-mono text-[11px]">
                Rastreio: {pedido.codigoRastreio}
              </div>
            )}
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 space-y-1">
            <div className="flex items-center gap-1.5 text-zinc-500 font-medium">
              <FileText size={13} /> Nota Fiscal (somente conferência)
            </div>
            <div className="font-semibold text-zinc-900">
              {pedido.nfNumero
                ? `NF ${pedido.nfNumero}${pedido.nfSerie ? ` (Série ${pedido.nfSerie})` : ''}`
                : 'Sem NF vinculada'}
            </div>
            <div className="text-zinc-500">
              Emissão: {formatDateBr(pedido.nfDataEmissao)} · Situação: {pedido.nfSituacao || '—'}
            </div>
            {pedido.dedupDgiNf && (
              <div className="text-amber-700 font-medium pt-1">
                NF já consta no DGI — deduplicada na prévia para não contar em dobro.
              </div>
            )}
          </div>
        </div>

        {pedido.nfChaveAcesso && (
          <div className="rounded-lg border border-zinc-200 p-2.5 text-[11px] text-zinc-600 break-all">
            <span className="font-semibold text-zinc-800">Chave de acesso: </span>
            {pedido.nfChaveAcesso}
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Package size={13} /> Itens ({pedido.itens.length})
            </h4>
            <span className="text-xs font-semibold text-zinc-900">
              Total pedido: {formatCurrencyBr(pedido.valorTotal)}
            </span>
          </div>

          <div className="space-y-2">
            {pedido.itens.map((it) => (
              <div
                key={it.seqItem}
                className="rounded-lg border border-zinc-200 p-2.5 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-zinc-900 truncate">
                    {it.descricaoTiny || it.skuTiny}
                  </div>
                  <div className="text-zinc-500 flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                    <span>SKU Tiny: <code>{it.skuTiny}</code></span>
                    <span>Nexus: <code>{it.codigoNexus ?? (it.ehKit ? 'Kit explodido' : 'Sem mapa')}</code></span>
                    {it.gtin && <span>GTIN: {it.gtin}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <StatusBadge
                    variante={
                      it.statusMapeamento === 'sem_mapa'
                        ? 'critico'
                        : it.statusMapeamento === 'duplicado'
                          ? 'ordem'
                          : 'saudavel'
                    }
                  >
                    {it.statusMapeamento === 'kit_mapeado'
                      ? 'Kit'
                      : it.statusMapeamento === 'sem_mapa'
                        ? 'Sem de/para'
                        : it.statusMapeamento === 'duplicado'
                          ? 'Duplicado'
                          : 'Mapeado'}
                  </StatusBadge>
                  <div className="text-right">
                    <div className="font-semibold text-zinc-900">{it.quantidade} un</div>
                    <div className="text-[11px] text-zinc-500">{formatCurrencyBr(it.valorTotal)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Drawer>
  );
}
