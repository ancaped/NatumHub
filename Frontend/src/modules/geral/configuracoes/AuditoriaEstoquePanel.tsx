import React, { useState } from 'react';
import { Boxes, Loader2, PackageCheck, RefreshCw, Search } from 'lucide-react';
import { apiFetch, apiJson } from '../lib/http';

interface AuditoriaEstoquePanelProps {
  syncingSql: boolean;
  setMessage: (msg: { text: string; type: 'success' | 'error' } | null) => void;
}

export default function AuditoriaEstoquePanel({
  syncingSql,
  setMessage,
}: AuditoriaEstoquePanelProps) {
  const [verifyingStock, setVerifyingStock] = useState(false);
  const [stockVerifyProgress, setStockVerifyProgress] = useState<{
    processed: number;
    total: number;
    repaired: number;
    phase?: string;
    currentCode?: string;
  } | null>(null);
  const [stockVerifyResult, setStockVerifyResult] = useState<{
    checked: number;
    repaired: number;
    samples: { code: string; hub: number; erp: number; source?: string }[];
    bySource?: { insumos: number; materiais: number; produtos: number };
    erpCacheDrift?: number;
  } | null>(null);
  const [auditCode, setAuditCode] = useState('9.15.104');
  const [auditingCode, setAuditingCode] = useState(false);
  const [refreshingCode, setRefreshingCode] = useState(false);
  const [stockAuditResult, setStockAuditResult] = useState<{
    code: string;
    match: boolean;
    deltaStock: number | null;
    warnings?: string[];
    hub: {
      source?: string | null;
      stockQty?: number;
      reservedQty?: number;
      inProduction?: number;
      inOrders?: number;
      error?: string;
    };
    erp: {
      source?: string | null;
      stockQty?: number;
      stockQtyRaw?: number;
      reservedQty?: number;
      inProduction?: number;
      inOrders?: number;
      error?: string;
    };
  } | null>(null);

  const handleVerifyStock = async () => {
    setVerifyingStock(true);
    setStockVerifyProgress({ processed: 0, total: 0, repaired: 0, phase: 'iniciando' });
    setStockVerifyResult(null);
    try {
      const res = await apiFetch('/admin/audit/stock/verify-all', { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({} as { error?: string }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const reader = res.body?.getReader();
      if (!reader) throw new Error('Resposta sem stream de progresso');
      const decoder = new TextDecoder();
      let buffer = '';
      let donePayload: {
        checked?: number;
        repaired?: number;
        samples?: { code: string; hub: number; erp: number; source?: string }[];
        bySource?: { insumos: number; materiais: number; produtos: number };
        erpCacheDrift?: number;
      } | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(trimmed);
          } catch {
            continue;
          }
          if (ev.type === 'progress') {
            setStockVerifyProgress({
              processed: Number(ev.processed ?? 0),
              total: Number(ev.total ?? 0),
              repaired: Number(ev.repaired ?? 0),
              phase: typeof ev.phase === 'string' ? ev.phase : undefined,
              currentCode: typeof ev.currentCode === 'string' ? ev.currentCode : undefined,
            });
          } else if (ev.type === 'done') {
            donePayload = ev as typeof donePayload;
          } else if (ev.type === 'error') {
            throw new Error(String(ev.error || 'Falha na verificação de estoque'));
          }
        }
      }
      if (buffer.trim()) {
        try {
          const ev = JSON.parse(buffer.trim());
          if (ev.type === 'done') donePayload = ev;
          else if (ev.type === 'error') throw new Error(String(ev.error || 'Falha na verificação'));
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('Falha')) throw e;
        }
      }
      if (!donePayload) throw new Error('Auditoria terminou sem resultado final');

      setStockVerifyResult({
        checked: donePayload.checked ?? 0,
        repaired: donePayload.repaired ?? 0,
        samples: Array.isArray(donePayload.samples) ? donePayload.samples : [],
        bySource: donePayload.bySource,
        erpCacheDrift: donePayload.erpCacheDrift,
      });
      setStockVerifyProgress(null);
      const bs = donePayload.bySource;
      const bySrc = bs != null ? ` (I ${bs.insumos} · M ${bs.materiais} · P ${bs.produtos})` : '';
      setMessage({
        text:
          (donePayload.repaired ?? 0) > 0
            ? `Estoque: ${donePayload.checked} conferidos, ${donePayload.repaired} divergências corrigidas${bySrc}. Recarregue Compras.`
            : `0 divergências de estoque: ${donePayload.checked} itens batem com nQtdeEstoque do ERP.`,
        type: 'success',
      });
    } catch (e: unknown) {
      setStockVerifyProgress(null);
      setMessage({
        text: e instanceof Error ? e.message : 'Falha na verificação de estoque',
        type: 'error',
      });
    } finally {
      setVerifyingStock(false);
      setTimeout(() => setMessage(null), 8000);
    }
  };

  const handleAuditStockCode = async (codeOverride?: string) => {
    const code = (codeOverride ?? auditCode).trim();
    if (!code) {
      setMessage({ text: 'Informe o código do item para auditar.', type: 'error' });
      return;
    }
    setAuditingCode(true);
    try {
      const data = await apiJson<{
        code: string;
        match: boolean;
        deltaStock: number | null;
        warnings?: string[];
        hub: {
          source?: string | null;
          stockQty?: number;
          reservedQty?: number;
          inProduction?: number;
          inOrders?: number;
          error?: string;
        };
        erp: {
          source?: string | null;
          stockQty?: number;
          stockQtyRaw?: number;
          reservedQty?: number;
          inProduction?: number;
          inOrders?: number;
          error?: string;
        };
      }>(`/admin/audit/stock/${encodeURIComponent(code)}`);
      setStockAuditResult({
        code: data.code,
        match: !!data.match,
        deltaStock: data.deltaStock ?? null,
        warnings: data.warnings ?? [],
        hub: data.hub ?? {},
        erp: data.erp ?? {},
      });
      setMessage({
        text: data.match
          ? `${code}: Hub bate com nQtdeEstoque do ERP.`
          : `${code}: divergência Hub × ERP — use Corrigir do ERP se o recálculo estiver certo.`,
        type: data.match ? 'success' : 'error',
      });
    } catch (e: unknown) {
      setStockAuditResult(null);
      setMessage({
        text: e instanceof Error ? e.message : 'Falha ao auditar estoque do código',
        type: 'error',
      });
    } finally {
      setAuditingCode(false);
      setTimeout(() => setMessage(null), 8000);
    }
  };

  const handleRefreshStockCode = async () => {
    const code = auditCode.trim();
    if (!code) {
      setMessage({ text: 'Informe o código do item para corrigir.', type: 'error' });
      return;
    }
    setRefreshingCode(true);
    try {
      await apiJson(`/admin/audit/stock/${encodeURIComponent(code)}/refresh`, { method: 'POST' });
      setMessage({
        text: `${code}: snapshot atualizado do ERP. Recarregue Compras.`,
        type: 'success',
      });
      await handleAuditStockCode(code);
    } catch (e: unknown) {
      setMessage({
        text: e instanceof Error ? e.message : 'Falha ao corrigir estoque do ERP',
        type: 'error',
      });
    } finally {
      setRefreshingCode(false);
      setTimeout(() => setMessage(null), 8000);
    }
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5">
      <div className="flex items-center gap-3 border-b border-zinc-100 pb-4">
        <div className="p-2.5 bg-zinc-100 text-zinc-900 rounded-xl border border-zinc-200 shrink-0">
          <Boxes className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h3 className="font-bold text-sm tracking-tight text-zinc-900">
            Auditoria de Estoque & Produtos (Hub vs ERP)
          </h3>
          <p className="text-[11px] text-zinc-500 font-semibold uppercase tracking-wider">
            Conferência de saldos físicos, reservas, produção e pedidos
          </p>
        </div>
      </div>

      <p className="text-xs text-zinc-600 leading-relaxed">
        Confere e alinha <strong>insumos + materiais + produtos</strong> (estoque, reserva, produção e pedidos do snapshot) contra a base viva do ERP. Divergências encontradas são corrigidas automaticamente.
      </p>

      <div className="flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          onClick={() => void handleVerifyStock()}
          disabled={verifyingStock || syncingSql}
          className="min-h-11 bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold px-4 rounded-xl flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-2xs"
        >
          {verifyingStock ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Verificando estoque completo...</span>
            </>
          ) : (
            <>
              <PackageCheck className="h-4 w-4" />
              <span>Verificar Estoque Completo (Hub × ERP)</span>
            </>
          )}
        </button>
      </div>

      {stockVerifyProgress && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-900 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-500" />
              <span>Auditoria em andamento {stockVerifyProgress.phase ? `(${stockVerifyProgress.phase})` : ''}</span>
            </span>
            <span className="font-mono tabular-nums">
              {stockVerifyProgress.processed} / {stockVerifyProgress.total || '—'} · {stockVerifyProgress.repaired} corrigidos
            </span>
          </div>
          <div className="h-2 rounded-full bg-zinc-200 overflow-hidden">
            <div
              className="h-full bg-zinc-900 transition-all duration-300 rounded-full"
              style={{
                width: `${
                  stockVerifyProgress.total > 0
                    ? Math.min(100, (100 * stockVerifyProgress.processed) / stockVerifyProgress.total)
                    : 5
                }%`,
              }}
            />
          </div>
          {stockVerifyProgress.currentCode && (
            <p className="text-[11px] font-mono text-zinc-500 truncate">
              Processando item: {stockVerifyProgress.currentCode}
            </p>
          )}
        </div>
      )}

      {stockVerifyResult && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs text-zinc-700 space-y-2">
          <p className="font-bold text-zinc-900 text-sm">
            {stockVerifyResult.repaired === 0
              ? `0 divergências encontradas · ${stockVerifyResult.checked} itens alinhados`
              : `Auditoria concluída: ${stockVerifyResult.checked} conferidos · ${stockVerifyResult.repaired} corrigidos`}
            {stockVerifyResult.bySource && stockVerifyResult.repaired > 0 && (
              <span className="font-normal text-zinc-500 text-xs ml-1">
                (Insumos: {stockVerifyResult.bySource.insumos} · Materiais: {stockVerifyResult.bySource.materiais} · Produtos: {stockVerifyResult.bySource.produtos})
              </span>
            )}
          </p>
          {(stockVerifyResult.erpCacheDrift ?? 0) > 0 && (
            <p className="text-amber-700">
              {stockVerifyResult.erpCacheDrift} itens com a coluna nQtdeEstoque desatualizada no ERP (informativo).
            </p>
          )}
          {stockVerifyResult.samples.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-zinc-200">
              <p className="text-[11px] font-bold uppercase text-zinc-500">Amostras de itens corrigidos:</p>
              <ul className="max-h-48 overflow-y-auto text-[11px] text-zinc-600 space-y-1 font-mono bg-white p-2 rounded-lg border border-zinc-200">
                {stockVerifyResult.samples.map((s) => (
                  <li key={`${s.source || 'x'}-${s.code}`} className="flex flex-wrap justify-between gap-2 py-0.5 border-b border-zinc-100 last:border-none">
                    <span>{s.source ? `[${s.source}] ` : ''}{s.code}</span>
                    <span className="text-zinc-500">
                      Hub: {s.hub.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} → ERP:{' '}
                      <strong className="text-zinc-900">{s.erp.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</strong>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 text-zinc-500" />
          <span className="text-xs font-bold text-zinc-800">Auditar item individual (ERP ao vivo)</span>
        </div>
        <p className="text-[11px] text-zinc-500">
          Consulte qualquer código de insumo, material ou produto para comparar instantaneamente o espelho do Nexus com o servidor legado.
        </p>
        <div className="flex flex-wrap gap-2 items-center">
          <input
            type="text"
            value={auditCode}
            onChange={(e) => setAuditCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleAuditStockCode();
            }}
            placeholder="Ex: 9.15.104 ou Cód. do produto"
            className="flex-1 min-w-[min(180px,100%)] px-3 py-2 min-h-11 sm:min-h-10 rounded-xl border border-zinc-200 bg-white text-base sm:text-xs font-mono font-bold text-zinc-800 focus:outline-none focus:ring-1 focus:ring-zinc-900"
          />
          <button
            type="button"
            onClick={() => void handleAuditStockCode()}
            disabled={auditingCode || refreshingCode || syncingSql}
            className="min-h-11 sm:min-h-10 bg-zinc-900 text-white hover:bg-zinc-800 px-4 py-2 rounded-xl text-xs font-bold transition-all disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shadow-2xs"
          >
            {auditingCode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            <span>Auditar</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRefreshStockCode()}
            disabled={auditingCode || refreshingCode || syncingSql || !auditCode.trim()}
            className="min-h-11 sm:min-h-10 bg-white text-zinc-800 border border-zinc-300 hover:bg-zinc-100 px-4 py-2 rounded-xl text-xs font-bold transition-all disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
            title="Regrava o snapshot do Hub com o valor vivo do ERP"
          >
            {refreshingCode ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span>Corrigir do ERP</span>
          </button>
        </div>

        {stockAuditResult && (
          <div
            className={`rounded-xl border p-4 text-xs space-y-2 ${
              stockAuditResult.match
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : 'border-amber-200 bg-amber-50/70 text-amber-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-sm">
                {stockAuditResult.code}: {stockAuditResult.match ? 'Valores alinhados' : 'Divergência encontrada'}
              </p>
              {stockAuditResult.deltaStock != null && stockAuditResult.deltaStock !== 0 && (
                <span className="font-mono font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded">
                  Δ estoque: {stockAuditResult.deltaStock.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div className="bg-white/90 p-3 rounded-lg border border-zinc-200 font-mono text-[11px] space-y-1">
                <span className="font-sans font-bold uppercase tracking-wider text-[11px] text-zinc-500 block">
                  Hub Local (Postgres)
                </span>
                {stockAuditResult.hub.error ? (
                  <span className="text-red-700">{stockAuditResult.hub.error}</span>
                ) : (
                  <>
                    <div>Estoque: <strong>{stockAuditResult.hub.stockQty?.toLocaleString('pt-BR', { maximumFractionDigits: 4 }) ?? '—'}</strong></div>
                    <div>Reserva: {stockAuditResult.hub.reservedQty?.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) ?? '—'}</div>
                    <div>Produção: {stockAuditResult.hub.inProduction?.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) ?? '—'}</div>
                    <div>Pedidos: {stockAuditResult.hub.inOrders?.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) ?? '—'}</div>
                  </>
                )}
              </div>

              <div className="bg-white/90 p-3 rounded-lg border border-zinc-200 font-mono text-[11px] space-y-1">
                <span className="font-sans font-bold uppercase tracking-wider text-[11px] text-zinc-500 block">
                  ERP Legado
                </span>
                {stockAuditResult.erp.error ? (
                  <span className="text-red-700">{stockAuditResult.erp.error}</span>
                ) : (
                  <>
                    <div>Estoque: <strong>{stockAuditResult.erp.stockQty?.toLocaleString('pt-BR', { maximumFractionDigits: 4 }) ?? '—'}</strong></div>
                    {stockAuditResult.erp.stockQtyRaw != null &&
                      stockAuditResult.erp.stockQty != null &&
                      Math.abs(stockAuditResult.erp.stockQtyRaw - stockAuditResult.erp.stockQty) > 0.01 && (
                        <div className="text-amber-700">
                          Coluna ERP (cache): {stockAuditResult.erp.stockQtyRaw.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}
                        </div>
                      )}
                    <div>Reserva: {stockAuditResult.erp.reservedQty?.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) ?? '—'}</div>
                    <div>Produção: {stockAuditResult.erp.inProduction?.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) ?? '—'}</div>
                    <div>Pedidos: {stockAuditResult.erp.inOrders?.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) ?? '—'}</div>
                  </>
                )}
              </div>
            </div>
            {stockAuditResult.warnings && stockAuditResult.warnings.length > 0 && (
              <ul className="text-[11px] text-amber-800 space-y-1 pt-1">
                {stockAuditResult.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
