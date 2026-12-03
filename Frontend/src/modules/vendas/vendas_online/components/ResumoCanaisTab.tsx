import React from 'react';
import { FilterBar, FiltroSelect, StatusBadge, TabelaPainel } from '../../../geral/components/ui/ReportKit';
import type { ResumoEcommerce, VendaProdutoEcommerce } from '../types';
import { formatCurrencyBr, formatDateBr } from './PedidoTinyDrawer';

export const JANELA_OPCOES = [
  { valor: '30', rotulo: 'Últimos 30 dias' },
  { valor: '60', rotulo: 'Últimos 60 dias' },
  { valor: '90', rotulo: 'Últimos 90 dias' },
  { valor: '180', rotulo: 'Últimos 180 dias' },
];

interface Props {
  resumo: ResumoEcommerce | null;
  vendasProdutos: VendaProdutoEcommerce[];
  mesesFechadosConsiderados: number;
  dias: number;
  onDias: (v: number) => void;
  canalFiltro: string;
  onCanalFiltro: (v: string) => void;
  opcoesCanal: Array<{ valor: string; rotulo: string }>;
  somenteFechados: boolean;
  onSomenteFechados: (v: boolean) => void;
  search: string;
  onSearch: (v: string) => void;
}

export function ResumoCanaisTab({
  resumo,
  vendasProdutos,
  mesesFechadosConsiderados,
  dias,
  onDias,
  canalFiltro,
  onCanalFiltro,
  opcoesCanal,
  somenteFechados,
  onSomenteFechados,
  search,
  onSearch,
}: Props) {
  const canais = resumo?.porCanal ?? [];
  const meses = resumo?.porMes ?? [];

  return (
    <div className="space-y-3">
      <FilterBar
        busca={search}
        onBusca={onSearch}
        placeholder="Buscar produto Nexus por código ou descrição…"
      >
        <FiltroSelect value={String(dias)} onChange={(v) => onDias(Number(v))} opcoes={JANELA_OPCOES} />
        <FiltroSelect value={canalFiltro} onChange={onCanalFiltro} opcoes={opcoesCanal} />
        <label className="flex items-center gap-1.5 text-xs text-zinc-700 cursor-pointer min-h-[44px] sm:min-h-[36px] px-1">
          <input
            type="checkbox"
            checked={somenteFechados}
            onChange={(e) => onSomenteFechados(e.target.checked)}
          />
          <span>Só meses fechados (corte {formatDateBr(resumo?.corteMesAtual)})</span>
        </label>
      </FilterBar>

      {(canais.length > 0 || meses.length > 0) && (
        <div className="panel-card p-3 text-xs space-y-2">
          {canais.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="font-bold uppercase tracking-wider text-zinc-500 text-[10px]">
                Canais ({dias}d)
              </span>
              {canais.map((c) => (
                <button
                  key={c.canal}
                  type="button"
                  onClick={() => onCanalFiltro(canalFiltro === c.canal ? 'todos' : c.canal)}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs cursor-pointer transition-colors ${
                    canalFiltro === c.canal
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-zinc-50 text-zinc-800 border-zinc-200 hover:bg-zinc-100'
                  }`}
                >
                  <span className="font-semibold">{c.canal}</span>
                  <span className={canalFiltro === c.canal ? 'text-zinc-300' : 'text-zinc-500'}>
                    {c.totalPedidos} ped. · {formatCurrencyBr(c.valorTotal)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {meses.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2 border-t border-zinc-100">
              <span className="font-bold uppercase tracking-wider text-zinc-500 text-[10px]">
                Média mensal ({mesesFechadosConsiderados}m fechados)
              </span>
              {meses.map((m) => (
                <div key={m.mes} className="inline-flex items-center gap-1.5 text-zinc-700">
                  <span className="font-mono font-semibold text-zinc-900">{m.mes}</span>
                  <span>{m.pedidos} ped.</span>
                  <StatusBadge variante={m.mesFechado ? 'saudavel' : 'aguardando'}>
                    {m.mesFechado ? 'Fechado' : 'Mês atual (fora)'}
                  </StatusBadge>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="hidden md:block">
        <TabelaPainel>
          <thead>
            <tr>
              <th>#</th>
              <th>Produto</th>
              <th style={{ textAlign: 'right' }}>E-com (un)</th>
              <th style={{ textAlign: 'right' }}>Fábrica (un)</th>
              <th style={{ textAlign: 'right' }}>% E-com</th>
              <th style={{ textAlign: 'right' }}>Média Fábrica</th>
              <th style={{ textAlign: 'right' }}>Média E-com</th>
              <th style={{ textAlign: 'right' }}>Combinada</th>
              <th>Canais</th>
            </tr>
          </thead>
          <tbody>
            {vendasProdutos.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-8 text-zinc-500">
                  Nenhum item mapeado com venda faturada no filtro atual.
                </td>
              </tr>
            ) : (
              vendasProdutos.map((v) => (
                <tr key={v.codigoNexus}>
                  <td className="text-zinc-500 font-semibold">{v.ranking}</td>
                  <td>
                    <div className="codigo-cell text-zinc-900">{v.codigoNexus}</div>
                    <div className="text-[11px] text-zinc-500">{v.descricao}</div>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{v.unidadesEcommerce}</td>
                  <td style={{ textAlign: 'right' }}>{v.unidadesFabrica}</td>
                  <td style={{ textAlign: 'right' }}>{v.participacaoEcommercePct}%</td>
                  <td style={{ textAlign: 'right' }}>{v.mediaMensalFabrica}</td>
                  <td style={{ textAlign: 'right' }}>{v.mediaMensalEcommerceFechados}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{v.mediaMensalCombinadaPrevia}</td>
                  <td className="text-[11px] text-zinc-600">
                    {Object.entries(v.porCanal)
                      .map(([k, q]) => `${k}: ${q}`)
                      .join(' · ') || '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </TabelaPainel>
      </div>

      <div className="md:hidden space-y-2">
        {vendasProdutos.length === 0 ? (
          <div className="panel-card p-6 text-center text-xs text-zinc-500">
            Nenhum item mapeado com venda faturada no filtro atual.
          </div>
        ) : (
          vendasProdutos.map((v) => (
            <div key={v.codigoNexus} className="panel-card p-3 text-xs space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-zinc-900 font-mono">
                    #{v.ranking} · {v.codigoNexus}
                  </div>
                  <div className="text-zinc-600 truncate">{v.descricao}</div>
                </div>
                <StatusBadge variante="saudavel">{v.participacaoEcommercePct}% e-com</StatusBadge>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px] text-zinc-600">
                <div>E-com: <strong>{v.unidadesEcommerce} un</strong></div>
                <div>Fábrica: <strong>{v.unidadesFabrica} un</strong></div>
                <div>Média E-com: <strong>{v.mediaMensalEcommerceFechados}/mês</strong></div>
                <div>Combinada: <strong>{v.mediaMensalCombinadaPrevia}/mês</strong></div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
