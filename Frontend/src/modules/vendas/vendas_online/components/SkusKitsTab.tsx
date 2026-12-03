import React from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  BotaoAcao,
  FilterBar,
  FiltroSelect,
  StatusBadge,
  TabelaPainel,
} from '../../../geral/components/ui/ReportKit';
import type { SkuDuplicadoAlerta, SkuMapaRow, SkuSemMapaItem } from '../types';
import type { SkuParaMapear } from './MapearSkuDrawer';

interface Props {
  skusDuplicados: SkuDuplicadoAlerta[];
  skusSemMapa: SkuSemMapaItem[];
  skusMapeamentos: SkuMapaRow[];
  skuFiltro: string;
  onSkuFiltro: (v: string) => void;
  search: string;
  onSearch: (v: string) => void;
  onOpenSku: (sku: SkuParaMapear) => void;
}

export function SkusKitsTab({
  skusDuplicados,
  skusSemMapa,
  skusMapeamentos,
  skuFiltro,
  onSkuFiltro,
  search,
  onSearch,
  onOpenSku,
}: Props) {
  return (
    <div className="space-y-3">
      {skusDuplicados.length > 0 && (
        <div className="panel-card border-l-4 border-l-amber-500 p-3 text-xs space-y-1.5">
          <div className="font-bold text-zinc-900 flex items-center gap-1.5">
            <AlertTriangle size={14} className="text-amber-600" /> Alertas de SKU duplicado no Tiny (
            {skusDuplicados.length})
          </div>
          {skusDuplicados.map((d) => (
            <div key={d.chave} className="text-zinc-700">
              • {d.motivo} → Nexus:{' '}
              <span className="codigo-cell text-zinc-900">{d.codigoNexus ?? 'pendente'}</span>{' '}
              <span className="text-zinc-500">(IDs Tiny: {d.idsTiny.join(', ')})</span>
            </div>
          ))}
        </div>
      )}

      {skusSemMapa.length > 0 && (
        <div className="panel-card p-3 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
            Fila SKU sem de/para ({skusSemMapa.length}) — não entram na previsão até mapear
          </div>
          <div className="space-y-2">
            {skusSemMapa.map((s) => (
              <div
                key={s.skuTiny}
                className="rounded-lg border border-zinc-200 bg-zinc-50/40 p-2.5 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="codigo-cell text-zinc-900">{s.skuTiny}</span>
                    {s.ehKitSuspeito && <StatusBadge variante="montar">Suspeito de kit</StatusBadge>}
                    <span className="text-zinc-500">
                      {s.ocorrenciasPedidos} ped. · {s.quantidadeTotal} un
                    </span>
                  </div>
                  <div className="text-zinc-600 truncate mt-0.5">
                    {s.descricaoTiny || 'Sem descrição'}
                    {s.gtinTiny ? ` · GTIN ${s.gtinTiny}` : ''}
                  </div>
                </div>
                <BotaoAcao
                  primario
                  className="max-sm:min-h-[44px] max-sm:justify-center"
                  onClick={() =>
                    onOpenSku({
                      skuTiny: s.skuTiny,
                      idProdutoTiny: s.idProdutoTiny,
                      descricaoTiny: s.descricaoTiny,
                      ehKit: s.ehKitSuspeito,
                      codigoNexus: null,
                      componentes: [],
                    })
                  }
                >
                  Mapear SKU
                </BotaoAcao>
              </div>
            ))}
          </div>
        </div>
      )}

      <FilterBar
        busca={search}
        onBusca={onSearch}
        placeholder="Buscar SKU Tiny, código Nexus ou descrição…"
      >
        <FiltroSelect
          value={skuFiltro}
          onChange={onSkuFiltro}
          opcoes={[
            { valor: 'todos', rotulo: 'Todos os vínculos' },
            { valor: 'sem_mapa', rotulo: 'Sem de/para' },
            { valor: 'duplicados', rotulo: 'Duplicados Tiny' },
            { valor: 'kits', rotulo: 'Kits' },
          ]}
        />
      </FilterBar>

      <div className="hidden md:block">
        <TabelaPainel>
          <thead>
            <tr>
              <th>SKU Tiny</th>
              <th>ID Tiny</th>
              <th>Descrição Tiny</th>
              <th>Destino Nexus</th>
              <th>Origem / GTIN</th>
              <th style={{ textAlign: 'right' }}>Ação</th>
            </tr>
          </thead>
          <tbody>
            {skusMapeamentos.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-8 text-zinc-500">
                  Nenhum registro de SKU encontrado.
                </td>
              </tr>
            ) : (
              skusMapeamentos.map((m) => (
                <tr key={m.id}>
                  <td>
                    <span className="codigo-cell text-zinc-900">{m.skuTiny}</span>
                    {m.duplicadoTiny && (
                      <span className="ml-1.5">
                        <StatusBadge variante="ordem">Duplicado</StatusBadge>
                      </span>
                    )}
                  </td>
                  <td className="font-mono text-zinc-500">{m.idProdutoTiny ?? '—'}</td>
                  <td className="max-w-[260px] truncate">{m.descricaoTiny || '—'}</td>
                  <td>
                    {m.ehKit ? (
                      <span className="text-[11px]">
                        <StatusBadge variante="montar">Kit</StatusBadge>{' '}
                        <span className="font-mono">
                          {m.componentes.length > 0
                            ? m.componentes.map((c) => `${c.codigoNexus}×${c.quantidade}`).join(', ')
                            : 'Sem componentes'}
                        </span>
                      </span>
                    ) : m.codigoNexus ? (
                      <span className="codigo-cell text-zinc-900">{m.codigoNexus}</span>
                    ) : (
                      <StatusBadge variante="critico">Sem de/para</StatusBadge>
                    )}
                  </td>
                  <td className="text-[11px] text-zinc-600">
                    {m.origem}
                    {m.validadoGtin === true && ' · GTIN OK'}
                    {m.validadoGtin === false && ' · GTIN diverge'}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <BotaoAcao
                      onClick={() =>
                        onOpenSku({
                          skuTiny: m.skuTiny,
                          idProdutoTiny: m.idProdutoTiny,
                          descricaoTiny: m.descricaoTiny,
                          ehKit: m.ehKit,
                          codigoNexus: m.codigoNexus,
                          componentes: m.componentes,
                          observacao: m.observacao,
                        })
                      }
                    >
                      Editar
                    </BotaoAcao>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </TabelaPainel>
      </div>

      <div className="md:hidden space-y-2">
        {skusMapeamentos.map((m) => (
          <div key={m.id} className="panel-card p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="codigo-cell font-bold text-zinc-900">{m.skuTiny}</span>
              <div className="flex items-center gap-1.5">
                {m.duplicadoTiny && <StatusBadge variante="ordem">Duplicado</StatusBadge>}
                <StatusBadge variante={m.ehKit ? 'montar' : m.codigoNexus ? 'saudavel' : 'critico'}>
                  {m.ehKit ? 'Kit' : m.codigoNexus ?? 'Sem mapa'}
                </StatusBadge>
              </div>
            </div>
            <div className="text-zinc-600 truncate">{m.descricaoTiny || '—'}</div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-zinc-500">
                ID {m.idProdutoTiny ?? '—'} · {m.origem}
              </span>
              <BotaoAcao
                className="min-h-[44px]"
                onClick={() =>
                  onOpenSku({
                    skuTiny: m.skuTiny,
                    idProdutoTiny: m.idProdutoTiny,
                    descricaoTiny: m.descricaoTiny,
                    ehKit: m.ehKit,
                    codigoNexus: m.codigoNexus,
                    componentes: m.componentes,
                    observacao: m.observacao,
                  })
                }
              >
                Editar
              </BotaoAcao>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
