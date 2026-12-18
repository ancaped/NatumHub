import React, { useState, useEffect, useCallback } from 'react';
import {
  Calendar, Check, Clock, Database, Loader2, Plus, RefreshCw, Trash2,
} from 'lucide-react';
import { apiJson, getSetting, setSetting } from '../lib/http';
import { cn } from '../lib/utils';
import SaudeDadosTab from './SaudeDadosTab';
import {
  BannerAviso,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  StatusBadge,
  TabelaResponsiva,
  type BadgeVariante,
} from '../components/ui';
import { formatarDataHoraCurta } from './ponteDgiHelpers';

export interface ImportacoesServidorPanelProps {
  sqlHost: string;
  setSqlHost: (v: string) => void;
  sqlPort: string;
  setSqlPort: (v: string) => void;
  sqlUser: string;
  setSqlUser: (v: string) => void;
  sqlPassword: string;
  setSqlPassword: (v: string) => void;
  sqlDatabase: string;
  setSqlDatabase: (v: string) => void;
  handleSaveSqlConfig: () => void;
  savingSql: boolean;
  handleSyncSqlDatabase: (mode?: 'incremental' | 'full') => void;
  syncingSql: boolean;
  message: { text: string; type: 'success' | 'error' } | null;
  setMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
  leituraAtiva?: boolean;
}

interface ImportRecord {
  id: number;
  tipo: string;
  nome_arquivo: string;
  importado_em: string;
  registros: number;
  status: string;
  mensagem: string | null;
}

interface SyncLockStatus {
  running?: boolean;
  ageSeconds?: number;
  status?: string | null;
}

interface ErpSyncSchedule {
  ativo: boolean;
  horarios: string[];
  ultima_execucao?: string | null;
  proxima_execucao?: string | null;
  auto_audit_interval_minutes?: number;
}

function varianteStatusImport(status: string): BadgeVariante {
  if (status === 'success') return 'sucesso';
  if (status === 'warning') return 'alerta';
  return 'erro';
}

export default function ImportacoesServidorPanel({
  sqlHost,
  setSqlHost,
  sqlPort,
  setSqlPort,
  sqlUser,
  setSqlUser,
  sqlPassword,
  setSqlPassword,
  sqlDatabase,
  setSqlDatabase,
  handleSaveSqlConfig,
  savingSql,
  handleSyncSqlDatabase,
  syncingSql,
  setMessage,
  leituraAtiva = true,
}: ImportacoesServidorPanelProps) {
  const [aba, setAba] = useState<'sincronizacao' | 'saude'>('sincronizacao');
  const [history, setHistory] = useState<ImportRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [syncLock, setSyncLock] = useState<SyncLockStatus | null>(null);
  const [releasingLock, setReleasingLock] = useState(false);
  const [confirmReleaseLock, setConfirmReleaseLock] = useState(false);
  const [syncingLotes, setSyncingLotes] = useState(false);

  // Janelas configuráveis
  const [historyFloor, setHistoryFloor] = useState<string>('2024-01-01');
  const [savingFloor, setSavingFloor] = useState(false);
  const [salesDays, setSalesDays] = useState<number>(90);
  const [savingSalesDays, setSavingSalesDays] = useState(false);

  // Agenda automática
  const [schedule, setSchedule] = useState<ErpSyncSchedule>({
    ativo: true,
    horarios: ['06:00', '08:30', '10:30', '12:30', '14:30', '16:30', '18:30', '22:00'],
    auto_audit_interval_minutes: 15,
  });
  const [savingSchedule, setSavingSchedule] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const records = await apiJson<ImportRecord[]>('/import/history');
      if (Array.isArray(records)) setHistory(records);
    } catch {
      /* ignore */
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fetchLock = async () => {
      try {
        const lock = await apiJson<SyncLockStatus>('/import/sync-lock');
        if (!cancelled && lock) setSyncLock(lock);
      } catch {
        /* ignore */
      }
    };

    void fetchLock();
    void loadHistory();

    (async () => {
      try {
        const [floor, days, sched] = await Promise.all([
          getSetting('erp_sync_history_floor'),
          getSetting('sales_faltas_days_limit'),
          apiJson<ErpSyncSchedule>('/import/erp-sync-schedule').catch(() => null),
        ]);
        if (cancelled) return;
        if (floor) setHistoryFloor(floor);
        if (days) setSalesDays(Number(days) || 90);
        if (sched) {
          setSchedule({
            ativo: sched.ativo ?? true,
            horarios: sched.horarios?.length ? sched.horarios : ['06:00', '12:30', '18:30'],
            ultima_execucao: sched.ultima_execucao,
            proxima_execucao: sched.proxima_execucao,
            auto_audit_interval_minutes: sched.auto_audit_interval_minutes ?? 15,
          });
        }
      } catch {
        /* ignore */
      }
    })();

    const interval = setInterval(fetchLock, 6000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [loadHistory]);

  const handleSyncLotesLeve = async () => {
    setSyncingLotes(true);
    try {
      const res = await apiJson<{ message?: string }>('/import/lotes', { method: 'POST' });
      setMessage({
        text: res?.message || 'Sync leve de lotes disparado em segundo plano.',
        type: 'success',
      });
    } catch (e: unknown) {
      setMessage({
        text: e instanceof Error ? e.message : 'Falha ao disparar sync leve de lotes.',
        type: 'error',
      });
    } finally {
      setSyncingLotes(false);
      setTimeout(() => setMessage(null), 5000);
    }
  };

  const handleSaveSchedule = async () => {
    setSavingSchedule(true);
    try {
      const data = await apiJson<{ proxima_execucao?: string; auto_audit_interval_minutes?: number }>(
        '/import/erp-sync-schedule',
        {
          method: 'POST',
          body: JSON.stringify({
            ativo: schedule.ativo,
            horarios: schedule.horarios.filter(Boolean),
            auto_audit_interval_minutes: Number(schedule.auto_audit_interval_minutes ?? 15),
          }),
        },
      );
      setSchedule((prev) => ({
        ...prev,
        proxima_execucao: data.proxima_execucao ?? prev.proxima_execucao,
        auto_audit_interval_minutes: data.auto_audit_interval_minutes ?? prev.auto_audit_interval_minutes,
      }));
      setMessage({ text: 'Agendamento automático salvo com sucesso.', type: 'success' });
    } catch (e: unknown) {
      setMessage({ text: e instanceof Error ? e.message : 'Erro ao salvar agendamento.', type: 'error' });
    } finally {
      setSavingSchedule(false);
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const handleSaveFloor = async () => {
    setSavingFloor(true);
    try {
      await setSetting('erp_sync_history_floor', historyFloor);
      setMessage({
        text:
          historyFloor === 'all'
            ? 'Janela de sync: histórico completo selecionado.'
            : `Janela de sync definida para dados desde ${historyFloor}.`,
        type: 'success',
      });
    } catch (e: unknown) {
      setMessage({ text: e instanceof Error ? e.message : 'Erro ao salvar janela.', type: 'error' });
    } finally {
      setSavingFloor(false);
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const handleSaveSalesDays = async () => {
    setSavingSalesDays(true);
    try {
      await setSetting('sales_faltas_days_limit', String(salesDays));
      setMessage({
        text: salesDays > 0 ? `Janela de pedidos: últimos ${salesDays} dias.` : 'Janela de pedidos: todo o histórico.',
        type: 'success',
      });
    } catch (e: unknown) {
      setMessage({ text: e instanceof Error ? e.message : 'Erro ao salvar janela.', type: 'error' });
    } finally {
      setSavingSalesDays(false);
      setTimeout(() => setMessage(null), 4000);
    }
  };

  const executarReleaseLock = async () => {
    setConfirmReleaseLock(false);
    setReleasingLock(true);
    try {
      await apiJson('/import/sync-lock/release', { method: 'POST' });
      setMessage({ text: 'Lock liberado. Sincronização pronta para novo disparo.', type: 'success' });
      setSyncLock({ running: false, ageSeconds: 0, status: null });
    } catch (e: unknown) {
      setMessage({ text: e instanceof Error ? e.message : 'Erro ao liberar lock', type: 'error' });
    } finally {
      setReleasingLock(false);
      setTimeout(() => setMessage(null), 4000);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 border-b border-zinc-200">
        {([
          ['sincronizacao', 'Sincronização & Agenda'],
          ['saude', 'Saúde dos dados'],
        ] as const).map(([id, rotulo]) => (
          <button
            key={id}
            type="button"
            onClick={() => setAba(id)}
            className={cn(
              'min-h-11 sm:min-h-9 px-4 py-2 text-xs font-bold border-b-2 -mb-px cursor-pointer transition-colors',
              aba === id ? 'border-zinc-900 text-zinc-900' : 'border-transparent text-zinc-500 hover:text-zinc-800',
            )}
          >
            {rotulo}
          </button>
        ))}
      </div>

      {aba === 'saude' ? (
        <SaudeDadosTab />
      ) : (
        <div className="space-y-5">
          {/* Card 1: Disparo Manual, Lock e Conexão */}
          <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 bg-zinc-100 text-zinc-900 rounded-xl border border-zinc-200 shrink-0">
                  <Database className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm tracking-tight text-zinc-900">
                    Sincronização Legado → PostgreSQL
                  </h3>
                  <p className="text-[11px] text-zinc-500 font-semibold uppercase tracking-wider">
                    Disparo manual, credenciais de acesso e janelas históricas
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleSyncSqlDatabase('incremental')}
                  disabled={syncingSql || (syncLock?.running ?? false) || !leituraAtiva}
                  className="min-h-11 sm:min-h-9 flex-1 sm:flex-initial px-3.5 py-2 bg-white hover:bg-zinc-50 text-zinc-900 border border-zinc-300 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                  title={
                    !leituraAtiva
                      ? 'Leitura do DGI desligada na aba Saúde, Chaves & Outbox'
                      : 'Importa registros alterados desde a última sincronização'
                  }
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', syncingSql && 'animate-spin')} />
                  <span>Sync Incremental</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSyncLotesLeve()}
                  disabled={syncingLotes || syncingSql || (syncLock?.running ?? false) || !leituraAtiva}
                  className="min-h-11 sm:min-h-9 flex-1 sm:flex-initial px-3.5 py-2 bg-white hover:bg-zinc-50 text-zinc-900 border border-zinc-300 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                  title="Sincroniza apenas Lotes e Reservas (fluxo rápido)"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', syncingLotes && 'animate-spin')} />
                  <span>Sync Lotes</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSyncSqlDatabase('full')}
                  disabled={syncingSql || (syncLock?.running ?? false) || !leituraAtiva}
                  className="min-h-11 sm:min-h-9 flex-1 sm:flex-initial px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                  title={
                    !leituraAtiva
                      ? 'Leitura do DGI desligada na aba Saúde, Chaves & Outbox'
                      : 'Reprocessa toda a janela histórica configurada'
                  }
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', syncingSql && 'animate-spin')} />
                  <span>Sync Completo</span>
                </button>
              </div>
            </div>

            {!leituraAtiva && (
              <BannerAviso
                variante="alerta"
                mensagem="Leitura do DGI desligada: o sync automático, o sync leve de lotes e a auto-auditoria não acessam o legado enquanto a chave estiver desligada."
              />
            )}

            {(syncingSql || syncLock?.running) && (
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <Loader2 className="h-5 w-5 text-amber-700 animate-spin shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-bold text-amber-950">
                      Sincronização em andamento
                      {typeof syncLock?.ageSeconds === 'number' && syncLock.ageSeconds > 0
                        ? ` (${Math.floor(syncLock.ageSeconds / 60)}m ${syncLock.ageSeconds % 60}s)`
                        : ''}
                    </p>
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      Dados de produtos, insumos, lotes e movimentações estão sendo reconciliados no Postgres.
                    </p>
                  </div>
                </div>
                {syncLock?.running && !syncingSql && (
                  <button
                    type="button"
                    onClick={() => setConfirmReleaseLock(true)}
                    disabled={releasingLock}
                    className="min-h-11 sm:min-h-9 text-xs font-bold text-red-700 bg-white hover:bg-red-50 border border-red-200 px-3 py-1.5 rounded-xl shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {releasingLock ? 'Liberando...' : 'Liberar Lock'}
                  </button>
                )}
              </div>
            )}

            {/* Credenciais */}
            <div className="p-4 rounded-xl border border-zinc-200 bg-zinc-50 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-800">Parâmetros de Conexão com o Servidor Legado</span>
                <span className="text-[11px] font-mono font-semibold text-zinc-500">TDS 7.3 · Natum</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-left">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                    IP / Host Servidor
                  </label>
                  <input
                    type="text"
                    value={sqlHost}
                    onChange={(e) => setSqlHost(e.target.value)}
                    placeholder="100.120.161.52 ou 127.0.0.1"
                    className="w-full min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900 font-mono"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                    Porta
                  </label>
                  <input
                    type="text"
                    value={sqlPort}
                    onChange={(e) => setSqlPort(e.target.value)}
                    placeholder="1433"
                    className="w-full min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900 font-mono"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                    Database
                  </label>
                  <input
                    type="text"
                    value={sqlDatabase}
                    onChange={(e) => setSqlDatabase(e.target.value)}
                    placeholder="NATUM"
                    className="w-full min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900 font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                    Usuário
                  </label>
                  <input
                    type="text"
                    value={sqlUser}
                    onChange={(e) => setSqlUser(e.target.value)}
                    placeholder="sa"
                    className="w-full min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900 font-mono"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider block mb-1">
                    Senha
                  </label>
                  <input
                    type="password"
                    value={sqlPassword}
                    onChange={(e) => setSqlPassword(e.target.value)}
                    placeholder="Manter atual"
                    className="w-full min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
                  />
                </div>

                <div className="sm:col-span-2 flex items-end">
                  <button
                    type="button"
                    onClick={handleSaveSqlConfig}
                    disabled={savingSql}
                    className="w-full min-h-11 sm:min-h-9 bg-zinc-900 hover:bg-zinc-800 text-white font-bold py-2 px-4 rounded-xl text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {savingSql ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    <span>Salvar Credenciais</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Janelas Temporais */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-zinc-200 bg-white space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-zinc-800">Janela de Pedidos de Venda</label>
                  <StatusBadge variante="neutro">Produção & MRP</StatusBadge>
                </div>
                <p className="text-[11px] text-zinc-500 leading-snug">
                  Limita pedidos em aberto para evitar que solicitações antigas distorçam a projeção de estoque.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <select
                    value={salesDays}
                    onChange={(e) => setSalesDays(Number(e.target.value))}
                    className="flex-1 min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-800 font-semibold focus:outline-none focus:ring-1 focus:ring-zinc-900"
                  >
                    <option value={30}>Últimos 30 dias</option>
                    <option value={60}>Últimos 60 dias</option>
                    <option value={90}>Últimos 90 dias (Recomendado)</option>
                    <option value={180}>Últimos 180 dias</option>
                    <option value={365}>Últimos 365 dias (1 ano)</option>
                    <option value={0}>Sem limite (todo o histórico)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleSaveSalesDays()}
                    disabled={savingSalesDays}
                    className="min-h-11 sm:min-h-9 px-3.5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border border-zinc-200 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    {savingSalesDays ? 'Salvando...' : 'Salvar'}
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 bg-white space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold text-zinc-800">Janela Histórica do Sync Completo</label>
                  <StatusBadge variante="neutro">Reprocessamento</StatusBadge>
                </div>
                <p className="text-[11px] text-zinc-500 leading-snug">
                  Data de corte inicial para reprocessar movimentações, NFs e pedidos durante o sync completo.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <select
                    value={historyFloor}
                    onChange={(e) => setHistoryFloor(e.target.value)}
                    className="flex-1 min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-2 text-base sm:text-xs bg-white text-zinc-800 font-semibold focus:outline-none focus:ring-1 focus:ring-zinc-900"
                  >
                    <option value="2024-01-01">Desde 01/01/2024 (Rápido e atual)</option>
                    <option value="2020-01-01">Desde 01/01/2020 (Médio)</option>
                    <option value="2015-01-01">Desde 01/01/2015</option>
                    <option value="all">Histórico Completo</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleSaveFloor()}
                    disabled={savingFloor}
                    className="min-h-11 sm:min-h-9 px-3.5 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border border-zinc-200 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    {savingFloor ? 'Salvando...' : 'Salvar'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Agendamento Automático */}
          <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 bg-zinc-100 text-zinc-900 rounded-xl border border-zinc-200 shrink-0">
                  <Calendar className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-zinc-900">Agendamento Automático</h3>
                  <p className="text-xs text-zinc-500">
                    Horários diários do Sync Incremental e intervalo da verificação automática de saldos.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={schedule.ativo}
                onClick={() => setSchedule((prev) => ({ ...prev, ativo: !prev.ativo }))}
                className="min-h-11 sm:min-h-9 px-3 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 flex items-center gap-2 text-xs font-bold cursor-pointer"
              >
                <span className="text-zinc-700">Agenda:</span>
                <StatusBadge variante={schedule.ativo ? 'sucesso' : 'neutro'}>
                  {schedule.ativo ? 'Ativa' : 'Pausada'}
                </StatusBadge>
              </button>
            </div>

            {schedule.proxima_execucao && (
              <p className="text-xs text-zinc-600">
                Próximo disparo programado: <strong className="font-mono text-zinc-900">{schedule.proxima_execucao}</strong>
              </p>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-800">Horários diários (HH:MM)</span>
                <button
                  type="button"
                  onClick={() => setSchedule((prev) => ({ ...prev, horarios: [...prev.horarios, '08:00'] }))}
                  className="min-h-11 sm:min-h-8 px-3 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-bold text-zinc-800 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Adicionar horário</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {schedule.horarios.map((hora, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1 bg-zinc-50 border border-zinc-200 rounded-xl px-2 py-1"
                  >
                    <input
                      type="time"
                      value={hora}
                      onChange={(e) =>
                        setSchedule((prev) => ({
                          ...prev,
                          horarios: prev.horarios.map((h, i) => (i === idx ? e.target.value : h)),
                        }))
                      }
                      className="text-base sm:text-xs font-mono font-bold text-zinc-900 bg-transparent focus:outline-none min-h-9 sm:min-h-0"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setSchedule((prev) => ({
                          ...prev,
                          horarios: prev.horarios.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label={`Remover horário ${hora}`}
                      className="p-1.5 text-zinc-400 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-zinc-100">
              <div className="space-y-1">
                <label className="text-xs font-bold text-zinc-800 block">
                  Intervalo da auto-auditoria de saldos (min)
                </label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={schedule.auto_audit_interval_minutes ?? 15}
                  onChange={(e) =>
                    setSchedule((prev) => ({
                      ...prev,
                      auto_audit_interval_minutes: Math.max(5, Number(e.target.value) || 15),
                    }))
                  }
                  className="w-28 min-h-11 sm:min-h-9 border border-zinc-300 rounded-xl px-3 py-1.5 text-base sm:text-xs font-mono font-bold text-zinc-900 bg-white"
                />
              </div>

              <button
                type="button"
                onClick={() => void handleSaveSchedule()}
                disabled={savingSchedule}
                className="min-h-11 sm:min-h-9 px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {savingSchedule ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>Salvar Agendamento</span>
              </button>
            </div>
          </div>

          {/* Card 3: Histórico de Importações */}
          <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-3">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-zinc-500" />
                <h3 className="font-bold text-sm text-zinc-900">Histórico de Importações e Sincronizações</h3>
              </div>
              <button
                type="button"
                onClick={() => void loadHistory()}
                disabled={loadingHistory}
                className="min-h-11 sm:min-h-8 text-xs font-bold text-zinc-700 hover:text-zinc-900 flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loadingHistory && 'animate-spin')} />
                <span>Atualizar</span>
              </button>
            </div>

            {loadingHistory && history.length === 0 ? (
              <LoadingState mensagem="Carregando histórico de importações..." />
            ) : history.length === 0 ? (
              <EmptyState
                titulo="Nenhuma importação registrada"
                descricao="As execuções de sync automático, manual e planilhas aparecerão aqui."
              />
            ) : (
              <TabelaResponsiva
                mobileCards={history.map((row) => (
                  <div key={row.id} className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-zinc-900 capitalize">{row.tipo}</span>
                      <StatusBadge variante={varianteStatusImport(row.status)}>{row.status}</StatusBadge>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
                      <span>{formatarDataHoraCurta(row.importado_em)}</span>
                      <span className="font-bold text-zinc-900">{row.registros?.toLocaleString('pt-BR') ?? 0} reg.</span>
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">{row.nome_arquivo}</div>
                    {row.mensagem && <p className="text-[11px] text-zinc-600 break-words">{row.mensagem}</p>}
                  </div>
                ))}
              >
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-500 text-[11px] uppercase">
                      <th className="py-2.5 px-3 font-semibold">Data / Hora</th>
                      <th className="py-2.5 px-3 font-semibold">Tipo</th>
                      <th className="py-2.5 px-3 font-semibold">Origem</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Registros</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-3 font-semibold">Detalhes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {history.map((row) => (
                      <tr key={row.id} className="hover:bg-zinc-50/80">
                        <td className="py-2.5 px-3 font-mono text-zinc-600 whitespace-nowrap">
                          {formatarDataHoraCurta(row.importado_em)}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-zinc-800 capitalize">{row.tipo}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-500 max-w-[180px] truncate" title={row.nome_arquivo}>
                          {row.nome_arquivo}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-zinc-900">
                          {row.registros?.toLocaleString('pt-BR') ?? '0'}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusBadge variante={varianteStatusImport(row.status)}>{row.status}</StatusBadge>
                        </td>
                        <td className="py-2.5 px-3 text-zinc-600 text-[11px] max-w-sm truncate" title={row.mensagem || ''}>
                          {row.mensagem || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TabelaResponsiva>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        aberto={confirmReleaseLock}
        titulo="Forçar liberação de trava"
        mensagem="Liberar o lock só se o sync travou de verdade. Deseja forçar a liberação?"
        confirmarTexto="Liberar lock"
        variante="perigo"
        carregando={releasingLock}
        onConfirmar={() => void executarReleaseLock()}
        onFechar={() => setConfirmReleaseLock(false)}
      />
    </div>
  );
}
