import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Database,
  History,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { apiJson } from '../lib/http';
import { cn } from '../lib/utils';
import {
  BannerAviso,
  Drawer,
  EmptyState,
  FilterToolbar,
  LoadingState,
  PageHeader,
  StatusBadge,
  TabelaResponsiva,
  type BadgeVariante,
} from '../components/ui';
import ImportacoesServidorPanel, { type ImportacoesServidorPanelProps } from './ImportacoesServidorPanel';
import AuditoriaEstoquePanel from './AuditoriaEstoquePanel';
import {
  classificarStatusOutbox,
  contarPorDependenciaFluxos,
  contarPorStatusOutbox,
  filtrarFluxosImportacao,
  filtrarItensOutbox,
  formatarDataHoraCurta,
  normalizarHistoricoErros,
  rotuloAlvoOutbox,
  rotuloStatusOutbox,
  type ChavesPonteDgi,
  type DependenciaFiltroFluxo,
  type FluxoImportacaoItem,
  type OutboxItem,
  type StatusFiltroOutbox,
} from './ponteDgiHelpers';

interface ResumoIntegracao {
  chaves: ChavesPonteDgi;
  conexaoConfigurada: boolean;
  conexao: {
    status: 'online' | 'offline' | 'desligado' | 'nao_configurado' | string;
    latenciaMs: number | null;
    mensagem: string;
  };
  ultimaSincronizacao: {
    concluidaEm: string | null;
    lotesEm: string | null;
    totalRegistros: number;
    detalhes: string | null;
  };
  fluxosImportacao: FluxoImportacaoItem[];
}

interface PonteDgiPrevia {
  alterado: boolean;
  antes: ChavesPonteDgi;
  depois: ChavesPonteDgi;
}

const CHAVES_META: {
  key: keyof ChavesPonteDgi;
  titulo: string;
  descricao: string;
}[] = [
  {
    key: 'leituraDgi',
    titulo: 'Leitura do DGI (Sync e Auditoria)',
    descricao: 'Sincronização incremental/completa, lotes periódicos, recebimentos MP e auditoria.',
  },
  {
    key: 'escritaKits',
    titulo: 'Espelhamento de Kits',
    descricao: 'Envia montagem e desmontagem de kits para o legado via fila Outbox.',
  },
  {
    key: 'escritaConversao',
    titulo: 'Espelhamento de Conversão (Vira)',
    descricao: 'Envia ordens de conversão e reversão para o legado via fila Outbox.',
  },
  {
    key: 'escritaFisco',
    titulo: 'Espelhamento do Físico-Químico',
    descricao: 'Atualiza laudos aprovados nos lotes do legado via fila Outbox.',
  },
];

const CHAVES_DEFAULT: ChavesPonteDgi = {
  leituraDgi: true,
  escritaKits: true,
  escritaConversao: true,
  escritaFisco: true,
};

function badgeConexao(status: string): { label: string; variante: BadgeVariante } {
  if (status === 'online') return { label: 'Conectado', variante: 'sucesso' };
  if (status === 'desligado') return { label: 'Desligado nas chaves', variante: 'neutro' };
  if (status === 'nao_configurado') return { label: 'Sem credenciais', variante: 'alerta' };
  return { label: 'Offline / Indisponível', variante: 'erro' };
}

function badgeDependencia(dep: string): { label: string; variante: BadgeVariante } {
  if (dep === 'independente') return { label: 'Independente no Postgres', variante: 'sucesso' };
  if (dep === 'hibrido') return { label: 'Híbrido (Outbox)', variante: 'alerta' };
  return { label: 'Dependência Fiscal / NF-e', variante: 'erro' };
}

function badgeStatusOutbox(status: string): BadgeVariante {
  const cls = classificarStatusOutbox(status);
  if (cls === 'enviado') return 'sucesso';
  if (cls === 'erro') return 'erro';
  return 'alerta';
}

type AbaPonteDgi = 'visao_geral' | 'importacoes' | 'auditoria';

interface PonteDgiPanelProps extends ImportacoesServidorPanelProps {}

export default function PonteDgiPanel(props: PonteDgiPanelProps) {
  const [aba, setAba] = useState<AbaPonteDgi>('visao_geral');
  const [resumo, setResumo] = useState<ResumoIntegracao | null>(null);
  const [outboxItens, setOutboxItens] = useState<OutboxItem[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erroCarga, setErroCarga] = useState('');

  // Chaves Liga/Desliga
  const [ponteSaved, setPonteSaved] = useState<ChavesPonteDgi>(CHAVES_DEFAULT);
  const [ponteDraft, setPonteDraft] = useState<ChavesPonteDgi>(CHAVES_DEFAULT);
  const [pontePreview, setPontePreview] = useState<PonteDgiPrevia | null>(null);
  const [savingPonte, setSavingPonte] = useState(false);

  // Fila Outbox
  const [filtroStatus, setFiltroStatus] = useState<StatusFiltroOutbox>('todos');
  const [buscaOutbox, setBuscaOutbox] = useState('');
  const [reprocessando, setReprocessando] = useState(false);
  const [itemFalhasDrawer, setItemFalhasDrawer] = useState<OutboxItem | null>(null);

  // Fluxos Importados
  const [filtroDep, setFiltroDep] = useState<DependenciaFiltroFluxo>('todos');
  const [buscaFluxos, setBuscaFluxos] = useState('');
  const [fluxoDetalheDrawer, setFluxoDetalheDrawer] = useState<FluxoImportacaoItem | null>(null);

  const carregarDados = useCallback(async () => {
    setCarregando(true);
    setErroCarga('');
    try {
      const [resumoRes, outboxRes] = await Promise.all([
        apiJson<ResumoIntegracao>('/import/ponte-dgi/resumo'),
        apiJson<{ itens?: OutboxItem[] }>('/import/ponte-dgi/outbox'),
      ]);
      setResumo(resumoRes);
      if (resumoRes?.chaves) {
        setPonteSaved(resumoRes.chaves);
        setPonteDraft(resumoRes.chaves);
      }
      setOutboxItens(Array.isArray(outboxRes?.itens) ? outboxRes.itens : []);
    } catch (e: unknown) {
      setErroCarga(e instanceof Error ? e.message : 'Falha ao carregar estado da Ponte DGI.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregarDados();
  }, [carregarDados]);

  const ponteDirty =
    ponteDraft.leituraDgi !== ponteSaved.leituraDgi ||
    ponteDraft.escritaKits !== ponteSaved.escritaKits ||
    ponteDraft.escritaConversao !== ponteSaved.escritaConversao ||
    ponteDraft.escritaFisco !== ponteSaved.escritaFisco;

  const handlePreviewPonte = async () => {
    setSavingPonte(true);
    try {
      const res = await apiJson<PonteDgiPrevia>('/import/ponte-dgi', {
        method: 'POST',
        body: JSON.stringify(ponteDraft),
      });
      setPontePreview(res);
    } catch (e: unknown) {
      props.setMessage({
        text: e instanceof Error ? e.message : 'Erro ao pré-visualizar alterações da Ponte DGI',
        type: 'error',
      });
    } finally {
      setSavingPonte(false);
    }
  };

  const handleConfirmPonte = async () => {
    setSavingPonte(true);
    try {
      const res = await apiJson<{ gravado?: boolean; chaves?: ChavesPonteDgi }>(
        '/import/ponte-dgi?confirmar=true',
        {
          method: 'POST',
          body: JSON.stringify(ponteDraft),
        },
      );
      if (res.chaves) {
        setPonteSaved(res.chaves);
        setPonteDraft(res.chaves);
      }
      setPontePreview(null);
      props.setMessage({ text: 'Chaves da Ponte DGI atualizadas com sucesso.', type: 'success' });
      void carregarDados();
    } catch (e: unknown) {
      props.setMessage({
        text: e instanceof Error ? e.message : 'Erro ao gravar chaves da Ponte DGI',
        type: 'error',
      });
    } finally {
      setSavingPonte(false);
    }
  };

  const handleReprocessarFila = async () => {
    setReprocessando(true);
    try {
      const res = await apiJson<{
        resumo?: {
          analisados: number;
          concluidos: number;
          falhasTemporarias: number;
          esgotados: number;
          puladosDesligados: number;
        };
      }>('/import/ponte-dgi/outbox/processar?confirmar=true', { method: 'POST' });
      const r = res.resumo;
      props.setMessage({
        text: r
          ? `Fila reprocessada: ${r.concluidos} enviados, ${r.falhasTemporarias} reagendados, ${r.esgotados} com erro.`
          : 'Reprocessamento da fila executado.',
        type: r && r.esgotados > 0 ? 'error' : 'success',
      });
      await carregarDados();
    } catch (e: unknown) {
      props.setMessage({
        text: e instanceof Error ? e.message : 'Erro ao reprocessar fila Outbox',
        type: 'error',
      });
    } finally {
      setReprocessando(false);
    }
  };

  const contadoresOutbox = useMemo(() => contarPorStatusOutbox(outboxItens), [outboxItens]);
  const itensFiltrados = useMemo(
    () => filtrarItensOutbox(outboxItens, filtroStatus, buscaOutbox),
    [outboxItens, filtroStatus, buscaOutbox],
  );

  const fluxos = resumo?.fluxosImportacao ?? [];
  const contadoresFluxos = useMemo(() => contarPorDependenciaFluxos(fluxos), [fluxos]);
  const fluxosFiltrados = useMemo(
    () => filtrarFluxosImportacao(fluxos, filtroDep, buscaFluxos),
    [fluxos, filtroDep, buscaFluxos],
  );

  const infoConexao = badgeConexao(resumo?.conexao.status ?? 'offline');

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ponte DGI & Integrações"
        subtitle="Controle centralizado da conexão legada, fila Outbox de envios, mapeamento de importações para o Postgres e auditoria de saldos."
        actions={
          <button
            type="button"
            onClick={() => void carregarDados()}
            disabled={carregando}
            className="min-h-11 sm:min-h-9 px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', carregando && 'animate-spin')} />
            <span>Atualizar</span>
          </button>
        }
      />

      {/* Navegação unificada entre os 3 módulos administrativos */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-200 pb-3">
        {[
          { id: 'visao_geral' as const, label: 'Saúde, Chaves & Outbox', icon: Activity },
          { id: 'importacoes' as const, label: 'Importações & Agendamento', icon: Database },
          { id: 'auditoria' as const, label: 'Auditoria Hub × ERP', icon: ShieldCheck },
        ].map((item) => {
          const Icon = item.icon;
          const ativo = aba === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setAba(item.id)}
              className={cn(
                'min-h-11 sm:min-h-9 px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 transition-colors cursor-pointer',
                ativo
                  ? 'bg-zinc-900 text-white border-zinc-900 shadow-2xs'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50',
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {aba === 'visao_geral' && (
        <>
          {carregando && !resumo ? (
            <LoadingState mensagem="Carregando saúde, fila Outbox e fluxos da Ponte DGI..." />
          ) : erroCarga ? (
            <BannerAviso variante="erro" mensagem={erroCarga} />
          ) : (
            <div className="space-y-6">
              {/* BLOCO 1: SAÚDE E CHAVES DA PONTE */}
              <section className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                  <div className="space-y-1 min-w-0">
                    <h3 className="text-sm font-bold text-zinc-900">1. Saúde e Chaves da Ponte</h3>
                    <p className="text-xs text-zinc-500">
                      {resumo?.conexao.mensagem ?? 'Verificando conexão com o servidor legado.'}
                      {resumo?.conexao.latenciaMs != null ? ` (${resumo.conexao.latenciaMs} ms)` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge variante={infoConexao.variante}>{infoConexao.label}</StatusBadge>
                    <StatusBadge variante={resumo?.conexaoConfigurada ? 'neutro' : 'alerta'}>
                      {resumo?.conexaoConfigurada ? 'Credenciais OK' : 'Sem credenciais'}
                    </StatusBadge>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-zinc-50 border border-zinc-200 rounded-xl p-3">
                  <div className="space-y-0.5 min-w-0">
                    <span className="text-zinc-500 block text-[11px] font-semibold uppercase">
                      Última sincronização geral
                    </span>
                    <div className="font-bold text-zinc-900">
                      {formatarDataHoraCurta(resumo?.ultimaSincronizacao.concluidaEm)}
                      {resumo && resumo.ultimaSincronizacao.totalRegistros > 0 && (
                        <span className="font-normal text-zinc-500 ml-1.5">
                          ({resumo.ultimaSincronizacao.totalRegistros.toLocaleString('pt-BR')} reg.)
                        </span>
                      )}
                    </div>
                    {resumo?.ultimaSincronizacao.detalhes && (
                      <p className="text-[11px] text-zinc-500 truncate" title={resumo.ultimaSincronizacao.detalhes}>
                        {resumo.ultimaSincronizacao.detalhes}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-zinc-500 block text-[11px] font-semibold uppercase">
                        Último sync leve de lotes
                      </span>
                      <span className="font-bold text-zinc-900">
                        {formatarDataHoraCurta(resumo?.ultimaSincronizacao.lotesEm)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAba('importacoes')}
                      className="min-h-11 sm:min-h-8 px-3 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-bold text-zinc-800 cursor-pointer"
                    >
                      Agenda & sync
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {CHAVES_META.map((item) => {
                    const ativo = ponteDraft[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="switch"
                        aria-checked={ativo}
                        onClick={() => {
                          setPonteDraft((prev) => ({ ...prev, [item.key]: !prev[item.key] }));
                          setPontePreview(null);
                        }}
                        className={cn(
                          'min-h-11 text-left p-3.5 rounded-xl border transition-colors flex items-start justify-between gap-3 cursor-pointer',
                          ativo
                            ? 'bg-white border-zinc-300 hover:border-zinc-400'
                            : 'bg-zinc-100/80 border-zinc-200 opacity-85',
                        )}
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-xs font-bold text-zinc-900">{item.titulo}</div>
                          <div className="text-[11px] text-zinc-500 leading-snug">{item.descricao}</div>
                        </div>
                        <StatusBadge variante={ativo ? 'sucesso' : 'neutro'}>
                          {ativo ? 'Ativa' : 'Desligada'}
                        </StatusBadge>
                      </button>
                    );
                  })}
                </div>

                {ponteDirty && !pontePreview && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPonteDraft(ponteSaved)}
                      disabled={savingPonte}
                      className="min-h-11 px-4 rounded-xl border border-zinc-300 bg-white text-xs font-bold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                    >
                      Descartar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePreviewPonte()}
                      disabled={savingPonte}
                      className="min-h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {savingPonte ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      <span>Pré-visualizar alterações</span>
                    </button>
                  </div>
                )}

                {pontePreview && (
                  <div className="p-3.5 rounded-xl border border-zinc-300 bg-zinc-50 space-y-3">
                    <p className="text-xs font-bold text-zinc-900">
                      Confirme as alterações nas chaves da Ponte DGI:
                    </p>
                    <div className="space-y-1.5 text-[11px]">
                      {CHAVES_META.filter((m) => pontePreview.antes[m.key] !== pontePreview.depois[m.key]).map((m) => (
                        <div
                          key={m.key}
                          className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-zinc-200 last:border-none"
                        >
                          <span className="font-semibold text-zinc-800">{m.titulo}</span>
                          <span className="font-mono text-zinc-600">
                            {pontePreview.antes[m.key] ? 'Ativa' : 'Desligada'} →{' '}
                            <strong className="text-zinc-900">
                              {pontePreview.depois[m.key] ? 'Ativa' : 'Desligada'}
                            </strong>
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPontePreview(null)}
                        disabled={savingPonte}
                        className="min-h-11 px-4 rounded-xl border border-zinc-300 bg-white text-xs font-bold text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmPonte()}
                        disabled={savingPonte || !pontePreview.alterado}
                        className="min-h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {savingPonte ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>Confirmar gravação</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* BLOCO 2: O QUE O NEXUS ENVIA (FILA OUTBOX) */}
              <section className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                  <div className="space-y-0.5 min-w-0">
                    <h3 className="text-sm font-bold text-zinc-900">2. O que o Nexus envia (Fila Outbox)</h3>
                    <p className="text-xs text-zinc-500">
                      Espelhamento assíncrono idempotente de Kits, Conversões e Laudos aprovados. O Postgres do Nexus grava antes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleReprocessarFila()}
                    disabled={reprocessando || contadoresOutbox.pendente === 0}
                    className="min-h-11 sm:min-h-9 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-40"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', reprocessando && 'animate-spin')} />
                    <span>Reprocessar fila agora</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'todos', label: 'Todos' },
                      { id: 'pendente', label: 'Pendentes' },
                      { id: 'enviado', label: 'Enviados' },
                      { id: 'erro', label: 'Com erro' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFiltroStatus(f.id)}
                      className={cn(
                        'min-h-11 sm:min-h-9 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors',
                        filtroStatus === f.id
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50',
                      )}
                    >
                      {f.label} ({contadoresOutbox[f.id]})
                    </button>
                  ))}
                </div>

                <FilterToolbar
                  search={buscaOutbox}
                  onSearchChange={setBuscaOutbox}
                  placeholder="Filtrar por módulo, chave ou mensagem de erro…"
                  className="mb-0"
                />

                {itensFiltrados.length === 0 ? (
                  <EmptyState
                    titulo="Nenhum item encontrado na fila"
                    descricao={
                      outboxItens.length === 0
                        ? 'Ainda não há lançamentos registrados na fila Outbox.'
                        : 'Ajuste o filtro ou a busca para visualizar outros registros.'
                    }
                  />
                ) : (
                  <TabelaResponsiva
                    mobileCards={itensFiltrados.map((item) => {
                      const errosHist = normalizarHistoricoErros(item.historicoErros);
                      return (
                        <div
                          key={item.id}
                          className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-zinc-900">{rotuloAlvoOutbox(item.alvo)}</div>
                              <div className="font-mono text-[11px] text-zinc-500 break-all">
                                #{item.id} · {item.chaveIdempotencia}
                              </div>
                            </div>
                            <StatusBadge variante={badgeStatusOutbox(item.status)}>
                              {rotuloStatusOutbox(item.status)}
                            </StatusBadge>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-600">
                            <div>
                              <span className="text-zinc-400 block">Criado em</span>
                              {formatarDataHoraCurta(item.criadoEm)}
                            </div>
                            <div>
                              <span className="text-zinc-400 block">Tentativas</span>
                              {item.tentativas}/{item.maxTentativas}
                            </div>
                          </div>
                          {item.ultimoErro && (
                            <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">
                              {item.ultimoErro}
                            </p>
                          )}
                          {(errosHist.length > 0 || item.ultimoErro) && (
                            <button
                              type="button"
                              onClick={() => setItemFalhasDrawer(item)}
                              className="min-h-11 w-full rounded-xl border border-zinc-300 text-xs font-bold text-zinc-800 hover:bg-zinc-50 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <History className="h-3.5 w-3.5" />
                              <span>Ver histórico de falhas ({errosHist.length || 1})</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  >
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 text-[11px] uppercase">
                          <th className="py-2.5 px-3 font-semibold">Tipo / Referência</th>
                          <th className="py-2.5 px-3 font-semibold">Status</th>
                          <th className="py-2.5 px-3 font-semibold">Tentativas</th>
                          <th className="py-2.5 px-3 font-semibold">Criado em</th>
                          <th className="py-2.5 px-3 font-semibold">Próx. tentativa / Conclusão</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Falhas</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {itensFiltrados.map((item) => {
                          const errosHist = normalizarHistoricoErros(item.historicoErros);
                          return (
                            <tr key={item.id} className="hover:bg-zinc-50/70">
                              <td className="py-2.5 px-3">
                                <div className="font-bold text-zinc-900">{rotuloAlvoOutbox(item.alvo)}</div>
                                <div className="font-mono text-[11px] text-zinc-500">
                                  #{item.id} · {item.chaveIdempotencia}
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <StatusBadge variante={badgeStatusOutbox(item.status)}>
                                  {rotuloStatusOutbox(item.status)}
                                </StatusBadge>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-zinc-700">
                                {item.tentativas}/{item.maxTentativas}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-600">
                                {formatarDataHoraCurta(item.criadoEm)}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-600">
                                {item.status === 'concluido'
                                  ? formatarDataHoraCurta(item.processadoEm)
                                  : formatarDataHoraCurta(item.proximaTentativaEm)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {errosHist.length > 0 || item.ultimoErro ? (
                                  <button
                                    type="button"
                                    onClick={() => setItemFalhasDrawer(item)}
                                    className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-bold text-zinc-800 cursor-pointer"
                                  >
                                    Ver ({errosHist.length || 1})
                                  </button>
                                ) : (
                                  <span className="text-zinc-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TabelaResponsiva>
                )}
              </section>

              {/* BLOCO 3: O QUE O NEXUS IMPORTA E CONVERTE PARA O POSTGRES */}
              <section className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
                <div className="space-y-0.5 border-b border-zinc-100 pb-4">
                  <h3 className="text-sm font-bold text-zinc-900">
                    3. O que o Nexus importa e converte para o Postgres
                  </h3>
                  <p className="text-xs text-zinc-500">
                    Mapeamento completo dos {fluxos.length} fluxos sincronizados do legado, tabelas de destino, regras de conversão e nível de independência.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'todos', label: 'Todos' },
                      { id: 'independente', label: 'Independentes' },
                      { id: 'hibrido', label: 'Híbridos (Outbox)' },
                      { id: 'dependencia_fiscal', label: 'Fiscal / NF-e' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFiltroDep(f.id)}
                      className={cn(
                        'min-h-11 sm:min-h-9 px-3 rounded-xl border text-xs font-bold cursor-pointer transition-colors',
                        filtroDep === f.id
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50',
                      )}
                    >
                      {f.label} ({contadoresFluxos[f.id]})
                    </button>
                  ))}
                </div>

                <FilterToolbar
                  search={buscaFluxos}
                  onSearchChange={setBuscaFluxos}
                  placeholder="Filtrar por fluxo, tabela legado/Postgres ou módulo consumidor…"
                  className="mb-0"
                />

                {fluxosFiltrados.length === 0 ? (
                  <EmptyState
                    titulo="Nenhum fluxo encontrado"
                    descricao="Limpe o filtro ou a busca para ver todos os fluxos de importação."
                  />
                ) : (
                  <TabelaResponsiva
                    mobileCards={fluxosFiltrados.map((fluxo) => {
                      const dep = badgeDependencia(fluxo.dependencia);
                      return (
                        <div
                          key={fluxo.id}
                          className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-zinc-900">{fluxo.fluxo}</div>
                              {fluxo.passo && (
                                <span className="font-mono text-[11px] text-zinc-500">{fluxo.passo}</span>
                              )}
                            </div>
                            <StatusBadge variante={fluxo.status === 'ativo' ? 'sucesso' : 'neutro'}>
                              {fluxo.status === 'ativo' ? 'Ativo' : 'Pausado'}
                            </StatusBadge>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-600 font-mono">
                            <span>{fluxo.origemLegado}</span>
                            <ArrowRight className="h-3 w-3 text-zinc-400 shrink-0" />
                            <span className="font-bold text-zinc-900">{fluxo.destinoNexus}</span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                            <span>Volume PG: <strong className="text-zinc-900">{fluxo.volume.toLocaleString('pt-BR')}</strong></span>
                            <span>Último: {formatarDataHoraCurta(fluxo.ultimaExecucao)}</span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <StatusBadge variante={dep.variante}>{dep.label}</StatusBadge>
                            <button
                              type="button"
                              onClick={() => setFluxoDetalheDrawer(fluxo)}
                              className="min-h-11 px-3 rounded-xl border border-zinc-300 text-xs font-bold text-zinc-800 hover:bg-zinc-50 flex items-center gap-1 cursor-pointer"
                            >
                              <Info className="h-3.5 w-3.5" />
                              <span>Detalhes</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  >
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 text-[11px] uppercase">
                          <th className="py-2.5 px-3 font-semibold">Fluxo & Consumidores</th>
                          <th className="py-2.5 px-3 font-semibold">Origem legado → Postgres Nexus</th>
                          <th className="py-2.5 px-3 font-semibold">Frequência / Último</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Volume PG</th>
                          <th className="py-2.5 px-3 font-semibold">Independência</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Conversão</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {fluxosFiltrados.map((fluxo) => {
                          const dep = badgeDependencia(fluxo.dependencia);
                          return (
                            <tr
                              key={fluxo.id}
                              onClick={() => setFluxoDetalheDrawer(fluxo)}
                              className="hover:bg-zinc-50 transition-colors cursor-pointer align-top"
                            >
                              <td className="py-2.5 px-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-zinc-900">{fluxo.fluxo}</span>
                                  {fluxo.passo && (
                                    <span className="font-mono text-[11px] text-zinc-500 bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 rounded">
                                      {fluxo.passo}
                                    </span>
                                  )}
                                </div>
                                {fluxo.modulosConsumidores && (
                                  <div className="text-[11px] text-zinc-500 mt-0.5">
                                    Uso: {fluxo.modulosConsumidores}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-600">
                                <div>{fluxo.origemLegado}</div>
                                <div className="font-bold text-zinc-900 flex items-center gap-1 mt-0.5">
                                  <ArrowRight className="h-3 w-3 text-zinc-400 shrink-0" />
                                  <span>{fluxo.destinoNexus}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-[11px] text-zinc-600 whitespace-nowrap">
                                <div className="font-semibold text-zinc-800">{fluxo.frequencia || 'Agendado'}</div>
                                <div className="font-mono text-zinc-500">{formatarDataHoraCurta(fluxo.ultimaExecucao)}</div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-zinc-900">
                                {fluxo.volume.toLocaleString('pt-BR')}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex flex-col items-start gap-1">
                                  <StatusBadge variante={dep.variante}>{dep.label}</StatusBadge>
                                  <StatusBadge variante={fluxo.status === 'ativo' ? 'sucesso' : 'neutro'}>
                                    {fluxo.status === 'ativo' ? 'Sync ativo' : 'Sync pausado'}
                                  </StatusBadge>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setFluxoDetalheDrawer(fluxo);
                                  }}
                                  className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-bold text-zinc-800 cursor-pointer"
                                >
                                  Detalhes
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TabelaResponsiva>
                )}
              </section>
            </div>
          )}
        </>
      )}

      {aba === 'importacoes' && (
        <ImportacoesServidorPanel
          {...props}
          leituraAtiva={ponteSaved.leituraDgi}
        />
      )}

      {aba === 'auditoria' && (
        <AuditoriaEstoquePanel
          syncingSql={props.syncingSql}
          setMessage={props.setMessage}
        />
      )}

      {/* Drawer de histórico de falhas da Outbox */}
      <Drawer
        isOpen={itemFalhasDrawer !== null}
        onClose={() => setItemFalhasDrawer(null)}
        title={itemFalhasDrawer ? `Histórico de falhas · Fila #${itemFalhasDrawer.id}` : ''}
        subtitle={
          itemFalhasDrawer
            ? `${rotuloAlvoOutbox(itemFalhasDrawer.alvo)} · ${itemFalhasDrawer.chaveIdempotencia}`
            : undefined
        }
        size="md"
      >
        {itemFalhasDrawer && (
          <div className="space-y-4 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-200">
              <StatusBadge variante={badgeStatusOutbox(itemFalhasDrawer.status)}>
                {rotuloStatusOutbox(itemFalhasDrawer.status)}
              </StatusBadge>
              <span className="font-mono text-zinc-500">
                Tentativas: {itemFalhasDrawer.tentativas}/{itemFalhasDrawer.maxTentativas}
              </span>
            </div>

            {itemFalhasDrawer.ultimoErro && (
              <BannerAviso variante="erro" mensagem={itemFalhasDrawer.ultimoErro} />
            )}

            <div className="space-y-2">
              <h4 className="font-bold text-zinc-900">Registro de tentativas</h4>
              {normalizarHistoricoErros(itemFalhasDrawer.historicoErros).length === 0 ? (
                <p className="text-zinc-500">Sem ocorrências detalhadas registradas no histórico.</p>
              ) : (
                <ul className="space-y-2">
                  {normalizarHistoricoErros(itemFalhasDrawer.historicoErros).map((errItem, idx) => (
                    <li
                      key={`${idx}-${errItem.em ?? ''}`}
                      className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-zinc-500">
                        <span>Tentativa #{errItem.tentativa ?? idx + 1}</span>
                        <span>{formatarDataHoraCurta(errItem.em)}</span>
                      </div>
                      {errItem.tipoErro && (
                        <StatusBadge variante="alerta">{errItem.tipoErro}</StatusBadge>
                      )}
                      <p className="text-zinc-800 break-words">{errItem.erro || 'Falha não especificada.'}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Drawer>

      {/* Drawer técnico de fluxo importado do legado */}
      <Drawer
        isOpen={fluxoDetalheDrawer !== null}
        onClose={() => setFluxoDetalheDrawer(null)}
        title={fluxoDetalheDrawer?.fluxo ?? ''}
        subtitle={fluxoDetalheDrawer?.passo}
        badge={
          fluxoDetalheDrawer ? (
            <StatusBadge variante={badgeDependencia(fluxoDetalheDrawer.dependencia).variante}>
              {badgeDependencia(fluxoDetalheDrawer.dependencia).label}
            </StatusBadge>
          ) : undefined
        }
        size="md"
      >
        {fluxoDetalheDrawer && (
          <div className="space-y-4 p-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-zinc-50 border border-zinc-200 rounded-xl p-3">
              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-500 block">Origem no Legado</span>
                <span className="font-mono font-bold text-zinc-900">{fluxoDetalheDrawer.origemLegado}</span>
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-500 block">Destino no Postgres</span>
                <span className="font-mono font-bold text-zinc-900">{fluxoDetalheDrawer.destinoNexus}</span>
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-500 block">Frequência</span>
                <span className="font-semibold text-zinc-800">{fluxoDetalheDrawer.frequencia || 'Agendado'}</span>
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase text-zinc-500 block">Volume atual no PG</span>
                <span className="font-mono font-bold text-zinc-900">
                  {fluxoDetalheDrawer.volume.toLocaleString('pt-BR')} registros
                </span>
              </div>
            </div>

            {fluxoDetalheDrawer.modulosConsumidores && (
              <div className="space-y-1">
                <h4 className="font-bold text-zinc-900">Módulos do Nexus que usam este dado</h4>
                <p className="text-zinc-700">{fluxoDetalheDrawer.modulosConsumidores}</p>
              </div>
            )}

            <div className="space-y-2">
              <h4 className="font-bold text-zinc-900">Regras de conversão e proteção aplicada</h4>
              {fluxoDetalheDrawer.regrasConversao && fluxoDetalheDrawer.regrasConversao.length > 0 ? (
                <ul className="space-y-1.5">
                  {fluxoDetalheDrawer.regrasConversao.map((regra, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-zinc-800 leading-relaxed"
                    >
                      {regra}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-zinc-500">Importação direta preservando o contrato do Postgres.</p>
              )}
            </div>

            <BannerAviso
              variante={fluxoDetalheDrawer.dependencia === 'dependencia_fiscal' ? 'alerta' : 'info'}
              mensagem={fluxoDetalheDrawer.observacao}
            />
          </div>
        )}
      </Drawer>
    </div>
  );
}
