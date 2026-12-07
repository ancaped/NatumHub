import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, ExternalLink, RefreshCw, CheckCircle2 } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { apiFetch } from '../../geral/lib/http';

export interface VerificacaoPcpResumoPorTipo {
  semClassificacaoRotulagem: number;
  semConteudoPeso: number;
  semRegrasReator: number;
  semCaixaExpedicao: number;
  skusTinySemMapa: number;
}

export interface ItemVerificacaoPcp {
  codigo: string;
  descricao: string;
  linha: string;
  camada: string;
  kgPrevisto: number;
  pendencias: string[];
  urgenciaScore: number;
  moduloDono: string;
}

export interface VerificacaoPcpResponse {
  dias: number;
  totalAtivosAvaliados: number;
  totalItensComPendencia: number;
  totalPendencias: number;
  percentualCoberto8020: number;
  resumoPorTipo: VerificacaoPcpResumoPorTipo;
  itensPrioritarios: ItemVerificacaoPcp[];
}

const PENDENCIA_ROTULO: Record<string, string> = {
  sem_classificacao_rotulagem: 'Sem rotulagem manual',
  sem_conteudo_peso: 'Sem conteúdo/peso',
  sem_regras_reator: 'Sem regra de reator',
  sem_caixa_expedicao: 'Sem caixa 9.04',
  skus_tiny_sem_mapa: 'SKU Tiny sem mapa',
};

const MODULO_ROTULO: Record<string, string> = {
  producao: 'Produção',
  expedicao_alocacao: 'Expedição',
  vendas_online: 'Vendas Online',
};

export function VerificacaoPcpDrawer({
  aberto,
  onClose,
  dados,
  carregando,
  onAtualizar,
  onAbrirProduto,
}: {
  aberto: boolean;
  onClose: () => void;
  dados: VerificacaoPcpResponse | null;
  carregando: boolean;
  onAtualizar: () => void;
  onAbrirProduto?: (codigo: string) => void;
}) {
  const [filtroTipo, setFiltroTipo] = useState<string>('todos');

  useEffect(() => {
    if (aberto) setFiltroTipo('todos');
  }, [aberto]);

  const filtrados = useMemo(() => {
    const lista = dados?.itensPrioritarios ?? [];
    if (filtroTipo === 'todos') return lista;
    return lista.filter((it) => it.pendencias.includes(filtroTipo));
  }, [dados, filtroTipo]);

  const abrirNoModulo = (it: ItemVerificacaoPcp) => {
    if (it.moduloDono === 'producao' && onAbrirProduto) {
      onClose();
      onAbrirProduto(it.codigo);
      return;
    }
    onClose();
    window.location.hash = `#/${it.moduloDono}`;
  };

  const r = dados?.resumoPorTipo;
  const filtros = [
    { id: 'todos', label: 'Todos', count: dados?.totalItensComPendencia ?? 0 },
    { id: 'sem_classificacao_rotulagem', label: 'Rotulagem', count: r?.semClassificacaoRotulagem ?? 0 },
    { id: 'sem_conteudo_peso', label: 'Peso/Conteúdo', count: r?.semConteudoPeso ?? 0 },
    { id: 'sem_regras_reator', label: 'Reator', count: r?.semRegrasReator ?? 0 },
    { id: 'sem_caixa_expedicao', label: 'Caixa 9.04', count: r?.semCaixaExpedicao ?? 0 },
    { id: 'skus_tiny_sem_mapa', label: 'Tiny sem mapa', count: r?.skusTinySemMapa ?? 0 },
  ];

  return (
    <Drawer
      isOpen={aberto}
      onClose={onClose}
      title="Verificação PCP (80/20)"
      subtitle={
        dados
          ? `${dados.totalAtivosAvaliados} ativos nos próximos ${dados.dias}d · Cobertura cadastral: ${dados.percentualCoberto8020}%`
          : 'Itens ativos nos próximos 30 dias'
      }
      badge={
        dados
          ? dados.totalItensComPendencia > 0
            ? `${dados.totalItensComPendencia} itens com pendência`
            : '100% em dia'
          : undefined
      }
      size="xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-50 border border-zinc-200 rounded-xl p-3">
          <p className="text-xs text-zinc-600">
            Auditoria não bloqueante focada apenas nos itens previstos para os próximos {dados?.dias ?? 30} dias.
          </p>
          <button
            type="button"
            onClick={onAtualizar}
            disabled={carregando}
            className="min-h-10 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${carregando ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filtros.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFiltroTipo(f.id)}
              className={`min-h-9 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                filtroTipo === f.id
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <span>{f.label}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  filtroTipo === f.id ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-700'
                }`}
              >
                {f.count}
              </span>
            </button>
          ))}
        </div>

        {carregando && !dados ? (
          <div className="py-12 text-center text-zinc-400 text-xs flex flex-col items-center gap-2">
            <RefreshCw className="h-6 w-6 animate-spin" />
            Carregando verificação PCP...
          </div>
        ) : filtrados.length === 0 ? (
          <div className="py-12 text-center text-zinc-500 text-xs flex flex-col items-center gap-2 border border-zinc-200 rounded-xl bg-zinc-50">
            <CheckCircle2 className="h-7 w-7 text-emerald-600" />
            Nenhuma pendência cadastral neste filtro.
          </div>
        ) : (
          <>
            <div className="md:hidden space-y-2">
              {filtrados.map((it) => (
                <div
                  key={`${it.moduloDono}-${it.codigo}`}
                  className="p-3 rounded-xl border border-zinc-200 bg-white space-y-2 text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[11px] font-bold text-zinc-500 block">
                        {it.codigo} · {it.linha}
                      </span>
                      <span className="text-xs font-bold text-zinc-900 break-words">{it.descricao}</span>
                    </div>
                    <span className="shrink-0 px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 font-mono text-[10px] font-bold">
                      Urgência {it.urgenciaScore}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {it.pendencias.map((p) => (
                      <span
                        key={p}
                        className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
                      >
                        {PENDENCIA_ROTULO[p] ?? p}
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => abrirNoModulo(it)}
                    className="w-full min-h-11 px-3 rounded-lg bg-zinc-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Resolver em {MODULO_ROTULO[it.moduloDono] ?? it.moduloDono}
                  </button>
                </div>
              ))}
            </div>

            <div className="hidden md:block border border-zinc-200 rounded-xl overflow-hidden bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 uppercase text-[10px] font-bold">
                  <tr>
                    <th className="px-3 py-2.5">Item</th>
                    <th className="px-3 py-2.5">Origem / Prev.</th>
                    <th className="px-3 py-2.5">Pendências</th>
                    <th className="px-3 py-2.5 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {filtrados.map((it) => (
                    <tr key={`${it.moduloDono}-${it.codigo}`} className="hover:bg-zinc-50/60">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-zinc-900">{it.descricao}</div>
                        <div className="font-mono text-[10px] text-zinc-500">
                          {it.codigo} · {it.linha}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-600">
                        <div>{it.camada}</div>
                        {it.kgPrevisto > 0 && <div>{it.kgPrevisto.toLocaleString('pt-BR')} kg/un</div>}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {it.pendencias.map((p) => (
                            <span
                              key={p}
                              className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200"
                            >
                              {PENDENCIA_ROTULO[p] ?? p}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => abrirNoModulo(it)}
                          className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-900 hover:text-white text-zinc-800 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <ExternalLink className="h-3 w-3" />
                          {MODULO_ROTULO[it.moduloDono] ?? it.moduloDono}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}

export function useVerificacaoPcp() {
  const [dados, setDados] = useState<VerificacaoPcpResponse | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const res = await apiFetch('/producao/pcp/verificacao-cadastros?dias=30');
      if (res.ok) {
        setDados(await res.json());
      }
    } catch {
      /* mantém estado anterior */
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  return { dados, carregando, carregar };
}

export function BotaoVerificacaoPcp({
  total,
  onClick,
  className = '',
}: {
  total: number;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`max-md:min-h-11 px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer bg-white hover:bg-zinc-50 text-zinc-800 border-zinc-300 shadow-2xs ${className}`}
      title="Auditoria 80/20 de cadastros críticos dos itens ativos (não bloqueante)"
    >
      <ClipboardCheck size={14} className={total > 0 ? 'text-amber-600' : 'text-emerald-600'} />
      <span>Verificação PCP</span>
      <span
        className={`font-mono px-1.5 rounded text-[11px] md:text-[10px] ${
          total > 0 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-zinc-100 text-zinc-700'
        }`}
      >
        {total}
      </span>
    </button>
  );
}
