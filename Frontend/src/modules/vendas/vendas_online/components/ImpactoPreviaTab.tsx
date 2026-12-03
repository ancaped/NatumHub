import React from 'react';
import { FiltroSelect, StatusBadge, TabelaPainel } from '../../../geral/components/ui/ReportKit';
import type { ImpactoProduto } from '../types';
import { JANELA_OPCOES } from './ResumoCanaisTab';

interface Props {
  impactoItens: ImpactoProduto[];
  mesesFechadosConsiderados: number;
  dias: number;
  onDias: (v: number) => void;
}

export function ImpactoPreviaTab({
  impactoItens,
  mesesFechadosConsiderados,
  dias,
  onDias,
}: Props) {
  return (
    <div className="space-y-3">
      <div className="panel-card p-3 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="text-zinc-700">
          <strong className="text-zinc-900">Impacto Fábrica × E-commerce:</strong> pedidos abertos
          do Tiny (com kits explodidos) somam na demanda do Estoque Futuro, e vendas dos{' '}
          <strong>{mesesFechadosConsiderados} mês(es) fechado(s)</strong> entram na Média Mensal
          da Produção.
        </div>
        <FiltroSelect value={String(dias)} onChange={(v) => onDias(Number(v))} opcoes={JANELA_OPCOES} />
      </div>

      <div className="hidden md:block">
        <TabelaPainel>
          <thead>
            <tr>
              <th>Produto</th>
              <th style={{ textAlign: 'right' }}>Físico</th>
              <th style={{ textAlign: 'right' }}>Prod.</th>
              <th style={{ textAlign: 'right' }}>Ped. Fábrica</th>
              <th style={{ textAlign: 'right' }}>Ped. E-com</th>
              <th style={{ textAlign: 'right' }}>Est. Futuro Base</th>
              <th style={{ textAlign: 'right' }}>Est. Futuro Total</th>
              <th style={{ textAlign: 'right' }}>Média Fábrica</th>
              <th style={{ textAlign: 'right' }}>Média Total</th>
            </tr>
          </thead>
          <tbody>
            {impactoItens.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-8 text-zinc-500">
                  Sincronize os últimos 90 dias para calcular o impacto nos produtos.
                </td>
              </tr>
            ) : (
              impactoItens.map((it) => (
                <tr key={it.codigoNexus}>
                  <td>
                    <div className="codigo-cell text-zinc-900">
                      {it.codigoNexus}
                      {it.incluiViaKit && (
                        <span className="ml-1.5">
                          <StatusBadge variante="montar">Kit</StatusBadge>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-500">{it.descricao}</div>
                  </td>
                  <td style={{ textAlign: 'right' }}>{it.estoqueFisico}</td>
                  <td style={{ textAlign: 'right' }}>{it.emProducao}</td>
                  <td style={{ textAlign: 'right' }}>{it.pedidosFabricaAbertos}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{it.pedidosEcommerceAbertos}</td>
                  <td style={{ textAlign: 'right' }}>{it.estoqueFuturoAtual}</td>
                  <td
                    style={{ textAlign: 'right', fontWeight: 700 }}
                    className={it.estoqueFuturoComEcommerce < 0 ? 'text-red-600' : 'text-zinc-900'}
                  >
                    {it.estoqueFuturoComEcommerce}
                  </td>
                  <td style={{ textAlign: 'right' }}>{it.mediaMensalFabrica}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{it.mediaMensalCombinada}</td>
                </tr>
              ))
            )}
          </tbody>
        </TabelaPainel>
      </div>

      <div className="md:hidden space-y-2">
        {impactoItens.map((it) => (
          <div key={it.codigoNexus} className="panel-card p-3 text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="codigo-cell font-bold text-zinc-900">{it.codigoNexus}</div>
                <div className="text-zinc-600 truncate">{it.descricao}</div>
              </div>
              <StatusBadge variante={it.estoqueFuturoComEcommerce < 0 ? 'critico' : 'saudavel'}>
                EF: {it.estoqueFuturoComEcommerce}
              </StatusBadge>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] text-zinc-600">
              <div>EF Base: <strong>{it.estoqueFuturoAtual}</strong></div>
              <div>E-com aberto: <strong>{it.pedidosEcommerceAbertos}</strong></div>
              <div>Média Fábrica: <strong>{it.mediaMensalFabrica}</strong></div>
              <div>Média Total: <strong>{it.mediaMensalCombinada}</strong></div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
