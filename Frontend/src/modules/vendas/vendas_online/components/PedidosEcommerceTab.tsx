import React from 'react';
import {
  FilterBar,
  FiltroSelect,
  ReportTabs,
  StatusBadge,
  TabelaPainel,
} from '../../../geral/components/ui/ReportKit';
import type { PedidoAbertoProduto, PedidoTiny } from '../types';
import { formatCurrencyBr, formatDateBr, situacaoVariante } from './PedidoTinyDrawer';

interface Props {
  pedidosSubTab: 'abertos_produto' | 'lista_pedidos';
  onSubTab: (v: 'abertos_produto' | 'lista_pedidos') => void;
  abertosProduto: PedidoAbertoProduto[];
  pedidos: PedidoTiny[];
  search: string;
  onSearch: (v: string) => void;
  canalFiltro: string;
  onCanalFiltro: (v: string) => void;
  opcoesCanal: Array<{ valor: string; rotulo: string }>;
  situacaoGrupo: string;
  onSituacaoGrupo: (v: string) => void;
  onOpenPedido: (p: PedidoTiny) => void;
}

export function PedidosEcommerceTab({
  pedidosSubTab,
  onSubTab,
  abertosProduto,
  pedidos,
  search,
  onSearch,
  canalFiltro,
  onCanalFiltro,
  opcoesCanal,
  situacaoGrupo,
  onSituacaoGrupo,
  onOpenPedido,
}: Props) {
  return (
    <div className="space-y-3">
      <ReportTabs
        ativa={pedidosSubTab}
        onChange={(id) => onSubTab(id as 'abertos_produto' | 'lista_pedidos')}
        abas={[
          { id: 'abertos_produto', label: 'Abertos por produto', contagem: abertosProduto.length },
          { id: 'lista_pedidos', label: 'Pedidos & NFs Tiny', contagem: pedidos.length },
        ]}
      />

      <FilterBar
        busca={search}
        onBusca={onSearch}
        placeholder={
          pedidosSubTab === 'abertos_produto'
            ? 'Buscar código ou descrição Nexus…'
            : 'Buscar nº pedido, loja, NF, cliente ou SKU…'
        }
      >
        {pedidosSubTab === 'lista_pedidos' && (
          <>
            <FiltroSelect value={canalFiltro} onChange={onCanalFiltro} opcoes={opcoesCanal} />
            <FiltroSelect
              value={situacaoGrupo}
              onChange={onSituacaoGrupo}
              opcoes={[
                { valor: 'todos', rotulo: 'Todas situações' },
                { valor: 'aberto', rotulo: 'Em aberto' },
                { valor: 'faturado', rotulo: 'Faturado / Entregue' },
                { valor: 'cancelado', rotulo: 'Cancelado' },
              ]}
            />
          </>
        )}
      </FilterBar>

      {pedidosSubTab === 'abertos_produto' ? (
        <>
          <div className="hidden md:block">
            <TabelaPainel>
              <thead>
                <tr>
                  <th>Produto Nexus</th>
                  <th style={{ textAlign: 'right' }}>Qtd aberta e-com</th>
                  <th style={{ textAlign: 'right' }}>Pedidos</th>
                  <th style={{ textAlign: 'right' }}>Estoque atual</th>
                  <th>Origem</th>
                  <th>Canais</th>
                </tr>
              </thead>
              <tbody>
                {abertosProduto.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-zinc-500">
                      Nenhum pedido em aberto mapeado no e-commerce.
                    </td>
                  </tr>
                ) : (
                  abertosProduto.map((item) => (
                    <tr key={item.codigoNexus}>
                      <td>
                        <div className="codigo-cell text-zinc-900">{item.codigoNexus}</div>
                        <div className="text-[11px] text-zinc-500">{item.descricao}</div>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{item.quantidadeAberta}</td>
                      <td style={{ textAlign: 'right' }}>{item.qtdPedidos}</td>
                      <td style={{ textAlign: 'right' }}>{item.estoqueAtual}</td>
                      <td>
                        <StatusBadge variante={item.incluiKit ? 'montar' : 'descontinuado'}>
                          {item.incluiKit ? 'Inclui kits' : 'Direto'}
                        </StatusBadge>
                      </td>
                      <td className="text-[11px] text-zinc-600">{item.canais.join(' · ')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </TabelaPainel>
          </div>

          <div className="md:hidden space-y-2">
            {abertosProduto.length === 0 ? (
              <div className="panel-card p-6 text-center text-xs text-zinc-500">
                Nenhum pedido em aberto mapeado no e-commerce.
              </div>
            ) : (
              abertosProduto.map((item) => (
                <div key={item.codigoNexus} className="panel-card p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="font-mono text-zinc-900">{item.codigoNexus}</strong>
                    <StatusBadge variante="ordem">{item.quantidadeAberta} un abertas</StatusBadge>
                  </div>
                  <div className="text-zinc-600 truncate">{item.descricao}</div>
                  <div className="text-[11px] text-zinc-500">
                    {item.qtdPedidos} pedidos · Estoque: {item.estoqueAtual} · {item.canais.join(', ')}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        <>
          <div className="hidden md:block">
            <TabelaPainel>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Pedido Tiny / Loja</th>
                  <th>Canal</th>
                  <th>Cliente</th>
                  <th>Tiny</th>
                  <th>Expedição</th>
                  <th>NF (Série 2)</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {pedidos.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-8 text-zinc-500">
                      Nenhum pedido encontrado.
                    </td>
                  </tr>
                ) : (
                  pedidos.map((p) => (
                    <tr
                      key={p.tinyPedidoId}
                      className="cursor-pointer"
                      onClick={() => onOpenPedido(p)}
                    >
                      <td>{formatDateBr(p.dataPedido)}</td>
                      <td>
                        <div className="codigo-cell text-zinc-900">
                          #{p.numero ?? p.tinyPedidoId}
                        </div>
                        {p.numeroEcommerce && (
                          <div className="text-[11px] text-zinc-500">{p.numeroEcommerce}</div>
                        )}
                      </td>
                      <td>{p.canal}</td>
                      <td className="max-w-[200px] truncate">{p.clienteNome || '—'}</td>
                      <td>
                        <StatusBadge variante={situacaoVariante(p.situacaoGrupo)}>
                          {p.situacao}
                        </StatusBadge>
                      </td>
                      <td>
                        <StatusBadge
                          variante={
                            p.expStatus === 'Despachado'
                              ? 'saudavel'
                              : p.expStatus === 'Em Separação'
                                ? 'ordem'
                                : p.expStatus === 'Cancelado'
                                  ? 'descontinuado'
                                  : 'aguardando'
                          }
                        >
                          {p.expStatus || 'Pendente'}
                        </StatusBadge>
                      </td>
                      <td>
                        {p.nfNumero
                          ? `NF ${p.nfNumero}${p.nfSerie ? `/S${p.nfSerie}` : ''}${p.dedupDgiNf ? ' (DGI)' : ''}`
                          : '—'}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>
                        {formatCurrencyBr(p.valorTotal)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </TabelaPainel>
          </div>

          <div className="md:hidden space-y-2">
            {pedidos.length === 0 ? (
              <div className="panel-card p-6 text-center text-xs text-zinc-500">
                Nenhum pedido encontrado.
              </div>
            ) : (
              pedidos.map((p) => (
                <button
                  key={p.tinyPedidoId}
                  type="button"
                  onClick={() => onOpenPedido(p)}
                  className="panel-card w-full text-left p-3 text-xs space-y-1.5 min-h-[44px] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold font-mono text-zinc-900">
                      #{p.numero ?? p.tinyPedidoId} · {p.canal}
                    </span>
                    <StatusBadge variante={situacaoVariante(p.situacaoGrupo)}>
                      {p.situacao}
                    </StatusBadge>
                  </div>
                  <div className="text-zinc-700 truncate">{p.clienteNome || 'Cliente sem nome'}</div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>
                      {formatDateBr(p.dataPedido)} ·{' '}
                      {p.nfNumero ? `NF ${p.nfNumero}` : 'Sem NF'} · Exp: {p.expStatus || 'Pendente'}
                    </span>
                    <strong className="text-zinc-900">{formatCurrencyBr(p.valorTotal)}</strong>
                  </div>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
