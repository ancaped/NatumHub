import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles, RefreshCw, CheckCircle2, Clock, PackageCheck, FlaskConical, AlertTriangle, ChevronDown, ChevronUp, SlidersHorizontal,
} from 'lucide-react';
import Drawer from '../../../../geral/components/ui/Drawer';
import { apiFetch } from '../../../../geral/lib/http';

interface EnvaseLinhaResumo {
  usadoUn: number;
  orcamentoUn: number;
  tetoUn: number;
  restantePct: number;
}

interface FolgaResumo {
  folgaPct: number;
  bateladasUsadas: number;
  bateladasOrcamento: number | null;
  bateladasTeto: number | null;
  bateladasRestantes: number | null;
  diaPosCqReferencia: string;
  rotulagemManualUsadaUn: number;
  rotulagemManualOrcamentoUn: number;
  rotulagemManualTetoUn: number;
  rotulagemManualRestantePct: number;
  envasePorLinha: Record<string, EnvaseLinhaResumo>;
}

interface BateladaProposta {
  id: string;
  codigo: string;
  descricao: string;
  origem: 'manual' | 'automatica';
  score: number;
  tendenciaStatus: string;
  reatorId: string;
  reatorNome: string;
  dia: string;
  kg: number;
  unidadesEst: number;
  recipiente: string;
  processoTermico: string;
  parte: number;
  partes: number;
  linhaEnvase: string;
  rotulagemManual: boolean;
  diaPosCq: string;
  usouFolga: boolean;
  observacoes: string;
}

interface PedidoChegadaRef {
  pedido: number;
  fornecedor: string;
  insumoCodigo: string;
  dataChegada: string;
  quantidade: number;
}

interface PuladoDia {
  codigo: string;
  descricao: string;
  origem: string;
  score: number;
  motivo: string;
  detalhe: string;
  disponivelAPartirDe?: string | null;
  pedidosCompra?: PedidoChegadaRef[];
}

interface KitProntoParaMontar {
  kitCodigo: string;
  kitDescricao: string;
  maxMontavelEstoque: number;
  faltamMontar: number;
  pedidosAtrasadosCount: number;
  pedidosAbertosCount: number;
}

interface OportunidadeMesmaFormula {
  produtoAncora: string;
  reatorId: string;
  reatorCapacidadeKg: number;
  sobraKg: number;
  irmaoCodigo: string;
  irmaoDescricao: string;
  kgSugerido: number;
  unidadesEst: number;
  duracaoMeses: number;
  setupsEconomizados: number;
  observacao: string;
}

interface OtimizacaoResultado {
  dataAlvo: string;
  semana: string;
  modoCenario: 'equilibrado' | 'zerar_faltas' | 'minimo_setup';
  folgaPct: number;
  motivo: string;
  bateladasPropostas: BateladaProposta[];
  folgaRestante: FolgaResumo;
  kitsProntosParaMontar: KitProntoParaMontar[];
  oportunidadesMesmaFormula: OportunidadeMesmaFormula[];
  pulados: PuladoDia[];
  avisos8020: string[];
}

function proximoDiaUtilIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() + 1);
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatBrDate(iso?: string | null): string {
  if (!iso || !iso.includes('-')) return iso || '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

const MOTIVO_PULADO_ROTULO: Record<string, string> = {
  aguardando_chegada_compra: 'Aguardando OC',
  gargalo_rotulagem_manual: 'Gargalo Rot. Manual',
  gargalo_envase: 'Gargalo Envase',
  limite_bateladas_turno: 'Teto do Turno',
  sem_reator_compativel: 'Sem Reator',
  sem_dia_exclusivo: 'Exclusividade',
  falta_insumo: 'Falta Insumo',
  sem_formula: 'Sem Fórmula',
  espaco_expedicao_estourado: 'Excesso / Vão Cheio',
  ja_planejado: 'Já Planejado',
};

export function PlanejarDiaDrawer({
  aberto,
  onClose,
  podeEditar,
  onConfirmado,
}: {
  aberto: boolean;
  onClose: () => void;
  podeEditar: boolean;
  onConfirmado: (msg: string) => void | Promise<void>;
}) {
  const [dataAlvo, setDataAlvo] = useState<string>(() => proximoDiaUtilIso());
  const [folgaPct, setFolgaPct] = useState<number>(15);
  const [modoCenario, setModoCenario] = useState<'equilibrado' | 'zerar_faltas' | 'minimo_setup'>('equilibrado');
  const [incluirMesmaFormula, setIncluirMesmaFormula] = useState<boolean>(true);
  const [motivo, setMotivo] = useState<string>('');
  const [simulando, setSimulando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<OtimizacaoResultado | null>(null);

  const [kitsAberto, setKitsAberto] = useState(true);
  const [irmaosAberto, setIrmaosAberto] = useState(true);
  const [puladosAberto, setPuladosAberto] = useState(true);
  const [avisosAberto, setAvisosAberto] = useState(false);

  const simular = useCallback(async () => {
    setSimulando(true);
    setErro(null);
    try {
      const res = await apiFetch('/producao/planejamento/otimizar-dia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_alvo: dataAlvo,
          folga_pct: folgaPct,
          modo_cenario: modoCenario,
          incluir_oportunidades_mesma_formula: incluirMesmaFormula,
          confirmar: false,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setErro(body?.erro?.mensagem || body?.error || 'Falha ao simular D+1.');
        setDados(null);
        return;
      }
      setDados(body as OtimizacaoResultado);
    } catch (e: any) {
      setErro(e?.message || 'Erro de rede ao simular D+1.');
    } finally {
      setSimulando(false);
    }
  }, [dataAlvo, folgaPct, modoCenario, incluirMesmaFormula]);

  useEffect(() => {
    if (aberto) {
      simular();
    }
  }, [aberto, simular]);

  const confirmar = async () => {
    if (!podeEditar || !dados || dados.bateladasPropostas.length === 0) return;
    setConfirmando(true);
    setErro(null);
    try {
      const res = await apiFetch('/producao/planejamento/otimizar-dia?confirmar=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_alvo: dataAlvo,
          folga_pct: folgaPct,
          modo_cenario: modoCenario,
          incluir_oportunidades_mesma_formula: incluirMesmaFormula,
          motivo: motivo.trim() || undefined,
          confirmar: true,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setErro(body?.erro?.mensagem || body?.error || 'Falha ao gravar plano D+1.');
        return;
      }
      await onConfirmado(`${dados.bateladasPropostas.length} batelada(s) inserida(s) em ${formatBrDate(dataAlvo)} como Planejado.`);
      onClose();
    } catch (e: any) {
      setErro(e?.message || 'Erro ao confirmar o plano.');
    } finally {
      setConfirmando(false);
    }
  };

  const bateladas = dados?.bateladasPropostas ?? [];
  const folga = dados?.folgaRestante;
  const kits = dados?.kitsProntosParaMontar ?? [];
  const irmaos = dados?.oportunidadesMesmaFormula ?? [];
  const pulados = dados?.pulados ?? [];
  const avisos = dados?.avisos8020 ?? [];

  const envaseLinhas = useMemo(
    () => (folga ? Object.entries(folga.envasePorLinha) : []),
    [folga],
  );

  return (
    <Drawer
      isOpen={aberto}
      onClose={onClose}
      size="xl"
      title="Planejar D+1 (Otimizador Determinístico)"
      subtitle="Score comercial + tendências, folga operacional, rotulagem manual, envase e chegada de compras"
      badge={dados ? `${bateladas.length} batelada(s)` : undefined}
    >
      <div className="space-y-4">
        {/* Controles da Simulação */}
        <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                Dia alvo
              </label>
              <input
                type="date"
                value={dataAlvo}
                onChange={(e) => setDataAlvo(e.target.value)}
                className="w-full min-h-10 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs font-mono text-zinc-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                Folga diária ({folgaPct}%)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[10, 15, 20].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setFolgaPct(v)}
                    className={`min-h-10 px-3 rounded-lg text-xs font-mono font-bold border transition-colors cursor-pointer ${
                      folgaPct === v
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                    }`}
                  >
                    {v}%
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
                Cenário
              </label>
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['equilibrado', 'Equilibrado'],
                  ['zerar_faltas', 'Zerar Faltas'],
                  ['minimo_setup', 'Menos Setups'],
                ] as const).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setModoCenario(val)}
                    className={`min-h-10 px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      modoCenario === val
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer min-h-10">
              <input
                type="checkbox"
                checked={incluirMesmaFormula}
                onChange={(e) => setIncluirMesmaFormula(e.target.checked)}
                className="rounded border-zinc-300"
              />
              <span>Sugerir irmãos de mesma fórmula quando sobrar espaço no reator</span>
            </label>

            <button
              type="button"
              onClick={simular}
              disabled={simulando}
              className="min-h-10 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={simulando ? 'animate-spin' : ''} />
              <span>{simulando ? 'Simulando…' : 'Recalcular'}</span>
            </button>
          </div>
        </div>

        {erro && (
          <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-medium flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{erro}</span>
          </div>
        )}

        {/* Resumo de Capacidade Pós-Reator e Folga */}
        {folga && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl border border-zinc-200 bg-white">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Bateladas do Turno</div>
              <div className="text-base font-mono font-bold text-zinc-900 mt-0.5">
                {folga.bateladasUsadas}
                {folga.bateladasOrcamento !== null ? ` / ${folga.bateladasOrcamento}` : ''}
                {folga.bateladasTeto !== null && (
                  <span className="text-xs font-normal text-zinc-500 ml-1">(teto {folga.bateladasTeto})</span>
                )}
              </div>
            </div>

            <div className="p-3 rounded-xl border border-zinc-200 bg-white">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Rot. Manual ({formatBrDate(folga.diaPosCqReferencia)})
              </div>
              <div className="text-base font-mono font-bold text-zinc-900 mt-0.5">
                {folga.rotulagemManualUsadaUn.toLocaleString('pt-BR')} / {folga.rotulagemManualOrcamentoUn.toLocaleString('pt-BR')} un
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5">
                Folga restante: {folga.rotulagemManualRestantePct}%
              </div>
            </div>

            <div className="p-3 rounded-xl border border-zinc-200 bg-white">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Envase ({formatBrDate(folga.diaPosCqReferencia)})
              </div>
              <div className="space-y-0.5 mt-1">
                {envaseLinhas.map(([linha, info]) => (
                  <div key={linha} className="flex items-center justify-between text-xs font-mono text-zinc-700">
                    <span className="font-bold">{linha}</span>
                    <span>{info.usadoUn.toLocaleString('pt-BR')} / {info.orcamentoUn.toLocaleString('pt-BR')} un</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Bateladas Propostas */}
        <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
          <div className="px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-zinc-900">
              <Sparkles size={14} className="text-zinc-600" />
              <span>Bateladas propostas para {formatBrDate(dados?.dataAlvo || dataAlvo)}</span>
            </div>
            <span className="font-mono text-xs text-zinc-500">{bateladas.length} ordem(ns)</span>
          </div>

          {bateladas.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500">
              {simulando ? 'Calculando melhor sequência para o dia…' : 'Nenhuma batelada coberta coube nos critérios atuais.'}
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {bateladas.map((b, idx) => (
                <div key={b.id} className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-[11px] px-1.5 py-0.5 rounded bg-zinc-900 text-white">
                        {idx + 1}º
                      </span>
                      <span className="font-mono font-bold text-xs text-zinc-900">{b.codigo}</span>
                      <span className="text-xs font-semibold text-zinc-800 truncate">{b.descricao}</span>
                      {b.tendenciaStatus === 'acelerando' && (
                        <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                          ↑ Tendência
                        </span>
                      )}
                      {b.usouFolga && (
                        <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                          Usou folga
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-[11px] text-zinc-500 font-mono">
                      <span>{b.reatorNome}</span>
                      <span>·</span>
                      <span>Pós-CQ: {formatBrDate(b.diaPosCq)}</span>
                      <span>·</span>
                      <span>Envase {b.linhaEnvase}</span>
                      {b.rotulagemManual && (
                        <>
                          <span>·</span>
                          <span className="text-zinc-800 font-semibold">Rotulagem Manual</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex sm:flex-col sm:items-end justify-between gap-1 shrink-0 font-mono">
                    <span className="text-xs font-bold text-zinc-900">
                      {b.kg.toLocaleString('pt-BR')} kg
                      {b.unidadesEst > 0 ? ` (~${b.unidadesEst.toLocaleString('pt-BR')} un)` : ''}
                    </span>
                    <span className="text-[11px] text-zinc-500">Score {b.score.toFixed(0)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Kits prontos para montar (sem gastar reator) */}
        {kits.length > 0 && (
          <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setKitsAberto((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-xs font-bold text-zinc-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <PackageCheck size={14} className="text-emerald-700" />
                <span>Kits prontos para montar hoje (sem usar reator): {kits.length}</span>
              </span>
              {kitsAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {kitsAberto && (
              <div className="divide-y divide-zinc-100">
                {kits.slice(0, 8).map((k) => (
                  <div key={k.kitCodigo} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-zinc-900 mr-1.5">{k.kitCodigo}</span>
                      <span className="text-zinc-700 truncate">{k.kitDescricao}</span>
                    </div>
                    <div className="shrink-0 font-mono text-[11px] text-zinc-600">
                      Montável: <strong className="text-zinc-900">{k.maxMontavelEstoque}</strong>
                      {k.pedidosAtrasadosCount > 0 && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-bold">
                          {k.pedidosAtrasadosCount} atras.
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Oportunidades de Mesma Fórmula */}
        {irmaos.length > 0 && (
          <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setIrmaosAberto((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-xs font-bold text-zinc-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <FlaskConical size={14} className="text-zinc-700" />
                <span>Oportunidades de mesma fórmula ({irmaos.length})</span>
              </span>
              {irmaosAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {irmaosAberto && (
              <div className="divide-y divide-zinc-100">
                {irmaos.map((op) => (
                  <div key={`${op.produtoAncora}-${op.irmaoCodigo}`} className="px-3.5 py-2 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                    <div>
                      <span className="font-mono font-bold text-zinc-900 mr-1.5">{op.irmaoCodigo}</span>
                      <span className="text-zinc-800 font-medium">{op.irmaoDescricao}</span>
                      <div className="text-[11px] text-zinc-500">{op.observacao}</div>
                    </div>
                    <span className="font-mono text-xs font-semibold text-zinc-800 shrink-0">
                      +{op.kgSugerido} kg (~{op.unidadesEst} un)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Pulados e Chegadas de Compra */}
        {pulados.length > 0 && (
          <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setPuladosAberto((v) => !v)}
              className="w-full px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-xs font-bold text-zinc-900 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Clock size={14} className="text-zinc-600" />
                <span>Itens pulados / aguardando chegada ({pulados.length})</span>
              </span>
              {puladosAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {puladosAberto && (
              <div className="divide-y divide-zinc-100 max-h-60 overflow-y-auto">
                {pulados.map((p) => (
                  <div key={p.codigo} className="px-3.5 py-2 text-xs space-y-0.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <span className="font-mono font-bold text-zinc-900 mr-1.5">{p.codigo}</span>
                        <span className="text-zinc-800">{p.descricao}</span>
                      </div>
                      <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                        {MOTIVO_PULADO_ROTULO[p.motivo] || p.motivo}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {p.detalhe}
                      {p.disponivelAPartirDe && (
                        <strong className="ml-1 text-zinc-800">
                          Previsto p/ {formatBrDate(p.disponivelAPartirDe)}
                        </strong>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Avisos 80/20 */}
        {avisos.length > 0 && (
          <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setAvisosAberto((v) => !v)}
              className="w-full px-3.5 py-2 bg-zinc-50 flex items-center justify-between text-xs font-semibold text-zinc-700 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal size={13} />
                <span>Avisos 80/20 de fallback ({avisos.length})</span>
              </span>
              {avisosAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {avisosAberto && (
              <ul className="p-3 space-y-1 text-[11px] text-zinc-600 list-disc list-inside border-t border-zinc-200">
                {avisos.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Confirmação */}
        {podeEditar && (
          <div className="pt-2 border-t border-zinc-200 flex flex-col sm:flex-row sm:items-center gap-2.5">
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Motivo / observação para auditoria (opcional)"
              className="flex-1 min-h-10 px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs text-zinc-900"
            />
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={confirmar}
                disabled={confirmando || simulando || bateladas.length === 0}
                className="min-h-11 px-4 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 size={14} />
                <span>{confirmando ? 'Gravando…' : `Confirmar no Quadro (${bateladas.length})`}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
