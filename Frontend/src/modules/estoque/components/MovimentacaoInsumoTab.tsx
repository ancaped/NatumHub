import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../../geral/lib/http';
import { cn } from '../../geral/lib/utils';
import {
  BannerAviso,
  EmptyState,
  LoadingState,
  StatusBadge,
  TabelaResponsiva,
  type BadgeVariante,
} from '../../geral/components/ui';

interface Movimento {
  data: string;
  hora: string;
  origem: 'ajuste' | 'lote' | 'nf';
  es: string;
  tipo: string;
  qtde: number;
  lote: string | null;
  loteFornecedor: string | null;
  documento: string | null;
  usuario: string | null;
  motivo: string | null;
}

interface Resumo {
  entradas: number;
  saidas: number;
  saldoMovimentos: number;
  estoqueInicio: number | null;
  estoqueFim: number | null;
  diferenca: number | null;
  estoqueAtual: number | null;
  acertosSemMotivo: number;
  acertosGrandes: number;
}

interface Resposta {
  codigo: string;
  desde: string;
  ate: string;
  movimentos: Movimento[];
  resumo: Resumo;
}

type OrigemFiltro = 'todos' | Movimento['origem'];

const ORIGEM: Record<Movimento['origem'], { label: string; variante: BadgeVariante }> = {
  ajuste: { label: 'Acerto/Ajuste', variante: 'alerta' },
  lote: { label: 'Lote', variante: 'neutro' },
  nf: { label: 'NF', variante: 'sucesso' },
};

const PERIODOS = [
  { id: '30d', label: '30d', dias: -30 },
  { id: '90d', label: '90d', dias: -90 },
  { id: '6m', label: '6m', dias: -180 },
  { id: '12m', label: '12m', dias: -365 },
] as const;

const fmt = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

function isoDias(delta: number): string {
  const d = new Date();
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
}

function dataBr(iso: string): string {
  const [a, m, d] = iso.split('-');
  return a && m && d ? `${d}/${m}/${a}` : iso;
}

export function MovimentacaoInsumoTab({ codigo }: { codigo: string }) {
  const [desde, setDesde] = useState(() => isoDias(-90));
  const [ate, setAte] = useState(() => isoDias(0));
  const [origemFiltro, setOrigemFiltro] = useState<OrigemFiltro>('todos');
  const [dados, setDados] = useState<Resposta | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    setErro(null);
    apiJson<Resposta>(
      `/estoque/insumos/${encodeURIComponent(codigo.trim())}/movimentos?desde=${desde}&ate=${ate}`,
    )
      .then((r) => vivo && setDados(r))
      .catch((e: unknown) => vivo && setErro(e instanceof Error ? e.message : 'Falha ao carregar a movimentação.'))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [codigo, desde, ate]);

  const r = dados?.resumo;
  const hoje = isoDias(0);

  const movimentosFiltrados = useMemo(() => {
    const lista = dados?.movimentos ?? [];
    if (origemFiltro === 'todos') return lista;
    return lista.filter((m) => m.origem === origemFiltro);
  }, [dados, origemFiltro]);

  return (
    <div className="space-y-3 text-left">
      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600">
        <div className="flex flex-wrap items-center gap-1">
          {PERIODOS.map((p) => {
            const ativo = desde === isoDias(p.dias) && ate === hoje;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setDesde(isoDias(p.dias));
                  setAte(hoje);
                }}
                className={cn(
                  'px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer max-md:min-h-10',
                  ativo
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50',
                )}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-1.5">
          De
          <input
            type="date"
            value={desde}
            max={ate}
            onChange={(e) => e.target.value && setDesde(e.target.value)}
            className="border border-zinc-200 rounded-lg px-2 py-1 text-xs max-md:min-h-10"
          />
        </label>
        <label className="flex items-center gap-1.5">
          Até
          <input
            type="date"
            value={ate}
            min={desde}
            onChange={(e) => e.target.value && setAte(e.target.value)}
            className="border border-zinc-200 rounded-lg px-2 py-1 text-xs max-md:min-h-10"
          />
        </label>
      </div>

      {dados && (
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'todos', label: `Todos (${dados.movimentos.length})` },
              { id: 'ajuste', label: `Ajustes (${dados.movimentos.filter((m) => m.origem === 'ajuste').length})` },
              { id: 'lote', label: `Lotes (${dados.movimentos.filter((m) => m.origem === 'lote').length})` },
              { id: 'nf', label: `NFs (${dados.movimentos.filter((m) => m.origem === 'nf').length})` },
            ] as { id: OrigemFiltro; label: string }[]
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setOrigemFiltro(f.id)}
              className={cn(
                'px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer max-md:min-h-10',
                origemFiltro === f.id
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {r && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-y border-zinc-100 py-2 text-xs text-zinc-600">
          {r.estoqueInicio != null && <span>Estoque no início <b className="text-zinc-900">{fmt(r.estoqueInicio)}</b></span>}
          <span>Entradas <b className="text-emerald-700">{fmt(r.entradas)}</b></span>
          <span>Saídas <b className="text-rose-700">{fmt(r.saidas)}</b></span>
          <span>Saldo dos movimentos <b className="text-zinc-900">{fmt(r.saldoMovimentos)}</b></span>
          {r.estoqueAtual != null && <span>Estoque atual <b className="text-zinc-900">{fmt(r.estoqueAtual)}</b></span>}
          {r.estoqueFim != null && r.estoqueAtual == null && <span>Estoque no fim <b className="text-zinc-900">{fmt(r.estoqueFim)}</b></span>}
          {r.diferenca != null && (
            <span title="Estoque no fim − (estoque no início + saldo dos movimentos): o que os movimentos não explicam">
              Diferença <b className={Math.abs(r.diferenca) > 0.01 ? 'text-amber-700' : 'text-zinc-900'}>{fmt(r.diferenca)}</b>
            </span>
          )}
          {r.acertosGrandes > 0 && (
            <StatusBadge variante="alerta">{r.acertosGrandes} acerto(s) grande(s)</StatusBadge>
          )}
          {r.acertosSemMotivo > 0 && (
            <StatusBadge variante="alerta">{r.acertosSemMotivo} acerto(s) sem motivo</StatusBadge>
          )}
        </div>
      )}

      {erro && <BannerAviso variante="erro" mensagem={erro} />}

      {carregando ? (
        <LoadingState mensagem="Carregando movimentação do ERP…" />
      ) : dados && movimentosFiltrados.length === 0 ? (
        <EmptyState
          titulo="Nenhum movimento no período"
          descricao={origemFiltro !== 'todos' ? 'Nenhum movimento encontrado para esta origem.' : undefined}
        />
      ) : dados ? (
        <TabelaResponsiva
          mobileCards={movimentosFiltrados.map((m, i) => {
            const o = ORIGEM[m.origem];
            const isEntrada = m.es === 'E';
            return (
              <div
                key={i}
                className={cn(
                  'border border-zinc-200 rounded-xl p-3 space-y-1.5 text-xs',
                  m.origem === 'ajuste' ? 'bg-amber-50/40' : 'bg-white',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <StatusBadge variante={o.variante}>{o.label}</StatusBadge>
                    {m.origem === 'ajuste' && (
                      <span className="text-[11px] text-zinc-500">{m.tipo.replace(/_/g, ' ')}</span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500">
                    {dataBr(m.data)} {m.hora}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <strong className={cn('font-mono text-sm', isEntrada ? 'text-emerald-700' : 'text-rose-700')}>
                    {isEntrada ? '+' : '-'}{fmt(m.qtde)}
                  </strong>
                  <span className="font-mono text-[11px] text-zinc-500 truncate">
                    {m.lote ?? m.loteFornecedor ?? m.documento ?? '—'}
                  </span>
                </div>
                {(m.usuario || m.motivo) && (
                  <div className="text-[11px] text-zinc-600 border-t border-zinc-100 pt-1">
                    {m.usuario && <span className="font-semibold mr-2">{m.usuario}</span>}
                    <span>{m.origem === 'nf' && m.documento ? `${m.documento} · ` : ''}{m.motivo ?? ''}</span>
                  </div>
                )}
              </div>
            );
          })}
        >
          <thead className="border-b border-zinc-200 bg-zinc-50 font-bold text-zinc-600">
            <tr>
              <th className="px-3 py-2">Data/hora</th>
              <th className="px-3 py-2">Origem</th>
              <th className="px-3 py-2">E/S</th>
              <th className="px-3 py-2 text-right">Qtde</th>
              <th className="px-3 py-2">Lote</th>
              <th className="px-3 py-2">Usuário</th>
              <th className="px-3 py-2">Motivo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {movimentosFiltrados.map((m, i) => {
              const o = ORIGEM[m.origem];
              return (
                <tr key={i} className={cn('hover:bg-zinc-50/60', m.origem === 'ajuste' && 'bg-amber-50/40')}>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-zinc-700">
                    {dataBr(m.data)} {m.hora}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge variante={o.variante}>{o.label}</StatusBadge>
                    {m.origem === 'ajuste' && (
                      <span className="ml-1 text-[11px] text-zinc-400">{m.tipo.replace(/_/g, ' ')}</span>
                    )}
                  </td>
                  <td className={cn('px-3 py-2 font-bold', m.es === 'E' ? 'text-emerald-700' : 'text-rose-700')}>{m.es}</td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-zinc-900">{fmt(m.qtde)}</td>
                  <td className="px-3 py-2 font-mono text-zinc-600">{m.lote ?? m.loteFornecedor ?? m.documento ?? '-'}</td>
                  <td className="px-3 py-2 text-zinc-600">{m.usuario ?? '-'}</td>
                  <td className="max-w-[220px] truncate px-3 py-2 text-zinc-600" title={m.motivo ?? ''}>
                    {m.origem === 'nf' && m.documento ? `${m.documento} · ` : ''}
                    {m.motivo ?? '-'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TabelaResponsiva>
      ) : null}
      <p className="text-[11px] text-zinc-400">
        Fontes sincronizadas do ERP: acertos/ajustes manuais, reservas por lote e entradas por NF. O Nexus guarda só o
        estoque atual, por isso não há comparação de estoque início/fim.
      </p>
    </div>
  );
}
