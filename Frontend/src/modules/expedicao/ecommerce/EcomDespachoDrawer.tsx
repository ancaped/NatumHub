import React, { useEffect, useState } from 'react';
import { MapPin, Package } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { BotaoAcao, StatusBadge } from '../../geral/components/ui/ReportKit';
import SeletorColaborador from '../../geral/components/ui/SeletorColaborador';
import type { FilaEcommercePedido, LookupItem } from './types';

interface Props {
  pedido: FilaEcommercePedido | null;
  transportadoras: LookupItem[];
  separadorPadrao: string;
  onClose: () => void;
  onSalvar: (payload: {
    tinyPedidoId: number;
    status: 'Pendente' | 'Em Separação' | 'Despachado';
    quemSeparou: string | null;
    transportadora: string | null;
    codigoRastreio: string | null;
    volumes: number | null;
    observacoes: string | null;
  }) => void;
}

export function formatDateBr(iso: string | null | undefined) {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function expStatusVariante(status: string) {
  if (status === 'Despachado') return 'saudavel' as const;
  if (status === 'Em Separação') return 'ordem' as const;
  if (status === 'Cancelado') return 'critico' as const;
  return 'aguardando' as const;
}

export function EcomDespachoDrawer({
  pedido,
  transportadoras,
  separadorPadrao,
  onClose,
  onSalvar,
}: Props) {
  const [status, setStatus] = useState<'Pendente' | 'Em Separação' | 'Despachado'>('Em Separação');
  const [quemSeparou, setQuemSeparou] = useState('');
  const [transportadora, setTransportadora] = useState('');
  const [codigoRastreio, setCodigoRastreio] = useState('');
  const [volumes, setVolumes] = useState('1');
  const [observacoes, setObservacoes] = useState('');

  useEffect(() => {
    if (!pedido) return;
    const prox =
      pedido.statusExpedicao === 'Despachado'
        ? 'Despachado'
        : pedido.statusExpedicao === 'Em Separação'
          ? 'Despachado'
          : 'Despachado';
    setStatus(prox);
    setQuemSeparou(pedido.quemSeparou || separadorPadrao || '');
    setTransportadora(pedido.transportadora || transportadoras.find((t) => t.ativo)?.nome || '');
    setCodigoRastreio(pedido.codigoRastreio || '');
    setVolumes(String(pedido.volumes && pedido.volumes > 0 ? pedido.volumes : 1));
    setObservacoes(pedido.observacoes || '');
  }, [pedido, separadorPadrao, transportadoras]);

  if (!pedido || !pedido.tinyPedidoId) return null;

  const tinyId = pedido.tinyPedidoId;
  const volNum = Number(volumes);

  const submeter = (e: React.FormEvent) => {
    e.preventDefault();
    onSalvar({
      tinyPedidoId: tinyId,
      status,
      quemSeparou: quemSeparou.trim() || null,
      transportadora: transportadora.trim() || null,
      codigoRastreio: codigoRastreio.trim() || null,
      volumes: Number.isFinite(volNum) && volNum > 0 ? Math.round(volNum) : 1,
      observacoes: observacoes.trim() || null,
    });
  };

  return (
    <Drawer
      isOpen={Boolean(pedido)}
      onClose={onClose}
      title={`Pedido #${pedido.numeroPedido ?? tinyId} · ${pedido.canal}`}
      subtitle={`${pedido.clienteNome} · Emissão ${formatDateBr(pedido.dataPedido)}`}
      badge={
        <StatusBadge variante={expStatusVariante(pedido.statusExpedicao)}>
          {pedido.statusExpedicao}
        </StatusBadge>
      }
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <BotaoAcao className="max-sm:min-h-[44px]" onClick={onClose}>
            Fechar
          </BotaoAcao>
          <button
            type="submit"
            form="form-ecom-tiny-despacho"
            className="px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 cursor-pointer"
          >
            Pré-visualizar conferência
          </button>
        </div>
      }
    >
      <form id="form-ecom-tiny-despacho" onSubmit={submeter} className="space-y-4 text-xs text-left">
        <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <div className="text-zinc-500">Loja / Canal</div>
            <div className="font-semibold text-zinc-900">
              {pedido.canal} {pedido.numeroLoja ? `· ${pedido.numeroLoja}` : ''}
            </div>
          </div>
          <div>
            <div className="text-zinc-500">Nota Fiscal</div>
            <div className="font-semibold text-zinc-900">
              {pedido.nfNumero
                ? `NF ${pedido.nfNumero}${pedido.nfSerie ? ` / S${pedido.nfSerie}` : ''}`
                : 'Sem NF vinculada'}
            </div>
          </div>
          <div>
            <div className="text-zinc-500">Situação Tiny</div>
            <div className="font-semibold text-zinc-900">{pedido.situacaoTiny || '—'}</div>
          </div>
        </div>

        <div className="border border-zinc-200 rounded-xl overflow-hidden">
          <div className="bg-zinc-50 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
            <Package size={13} /> Itens para separação ({pedido.itens.length})
          </div>
          <div className="divide-y divide-zinc-100">
            {pedido.itens.map((it, idx) => (
              <div key={`${it.skuTiny ?? it.codigoNexus}-${idx}`} className="p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900">{it.descricao}</div>
                    <div className="text-[11px] text-zinc-500 flex flex-wrap items-center gap-2 mt-0.5">
                      {it.codigoNexus && (
                        <span className="codigo-cell text-zinc-800">{it.codigoNexus}</span>
                      )}
                      {it.skuTiny && <span>SKU Tiny: {it.skuTiny}</span>}
                      {it.ehKit && <StatusBadge variante="montar">Kit explodido</StatusBadge>}
                      {it.statusMapeamento === 'sem_mapa' && (
                        <StatusBadge variante="critico">Sem de/para</StatusBadge>
                      )}
                      {it.enderecoGalpao && (
                        <span className="inline-flex items-center gap-1 text-zinc-700 font-medium">
                          <MapPin size={11} /> {it.enderecoGalpao}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="font-bold text-zinc-900 shrink-0 text-sm">{it.quantidade} un</div>
                </div>

                {it.ehKit && it.kitComponentes.length > 0 && (
                  <div className="pl-3 border-l-2 border-zinc-200 space-y-1">
                    {it.kitComponentes.map((comp) => (
                      <div
                        key={comp.codigoNexus}
                        className="flex items-center justify-between gap-2 text-[11px] text-zinc-700"
                      >
                        <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-zinc-900">
                            {comp.codigoNexus}
                          </span>
                          <span className="truncate">{comp.descricao}</span>
                          {comp.enderecoGalpao && (
                            <span className="inline-flex items-center gap-0.5 text-zinc-600 font-medium">
                              <MapPin size={10} /> {comp.enderecoGalpao}
                            </span>
                          )}
                        </div>
                        <span className="font-semibold text-zinc-900 shrink-0">
                          {comp.quantidade} un
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Status na Expedição</span>
            <select
              value={status}
              onChange={(e) =>
                setStatus(e.target.value as 'Pendente' | 'Em Separação' | 'Despachado')
              }
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white text-zinc-900"
            >
              <option value="Pendente">Pendente</option>
              <option value="Em Separação">Em Separação</option>
              <option value="Despachado">Despachado</option>
            </select>
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Quem separou</span>
            <SeletorColaborador
              setor="exp"
              value={quemSeparou}
              onChange={setQuemSeparou}
              placeholder="Selecionar separador…"
              className="block w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white"
            />
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Transportadora / Envio</span>
            <input
              list="ecom-transp-list"
              value={transportadora}
              onChange={(e) => setTransportadora(e.target.value)}
              placeholder="Ex.: Total Express, Correios, Shopee…"
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white text-zinc-900"
            />
            <datalist id="ecom-transp-list">
              {transportadoras
                .filter((t) => t.ativo)
                .map((t) => (
                  <option key={t.id} value={t.nome} />
                ))}
            </datalist>
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Código de rastreio</span>
            <input
              value={codigoRastreio}
              onChange={(e) => setCodigoRastreio(e.target.value)}
              placeholder="Opcional"
              className="w-full text-base md:text-xs font-mono border border-zinc-200 rounded-lg px-3 py-2 bg-white text-zinc-900"
            />
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1">
            <span>Volumes</span>
            <input
              type="number"
              min={1}
              value={volumes}
              onChange={(e) => setVolumes(e.target.value)}
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 bg-white text-zinc-900"
            />
          </label>

          <label className="block font-semibold text-zinc-700 space-y-1 sm:col-span-2">
            <span>Observações da separação</span>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              className="w-full text-base md:text-xs border border-zinc-200 rounded-lg px-3 py-2 min-h-[70px] bg-white text-zinc-900"
            />
          </label>
        </div>

        <p className="text-[11px] text-zinc-500">
          Controle operacional interno da Expedição — não envia alterações ao Tiny nem movimenta
          saldo de estoque.
        </p>
      </form>
    </Drawer>
  );
}
