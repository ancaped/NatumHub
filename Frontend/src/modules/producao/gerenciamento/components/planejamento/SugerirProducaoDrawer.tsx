import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles, RefreshCw, CheckCircle2, Clock, PackageCheck, FlaskConical, AlertTriangle, ChevronDown, ChevronUp,
} from 'lucide-react';
import Drawer from '../../../../geral/components/ui/Drawer';
import { apiFetch } from '../../../../geral/lib/http';
import { getShortReatorName } from '../../../lib/processoProduto';
import type { ReatorConfig } from './lib/planejamentoSemanal';
import type { DiaSemana } from './tiposDrawers';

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
  tendenciaStatus: string;
  motivoHumano?: string;
  avisoPosReator?: string | null;
  diasPosReator?: number;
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

interface PuladoDia {
  codigo: string;
  descricao: string;
  origem: string;
  motivo: string;
  detalhe: string;
  disponivelAPartirDe?: string | null;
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
  filaAutomaticaEstavaOculta?: boolean;
  bateladasPropostas: BateladaProposta[];
  folgaRestante: FolgaResumo;
  kitsProntosParaMontar: KitProntoParaMontar[];
  oportunidadesMesmaFormula: OportunidadeMesmaFormula[];
  pulados: PuladoDia[];
}

interface BateladaSemanaItem {
  id?: string;
  produto?: string;
  codigo?: string;
  descricao: string;
  origem: 'manual' | 'automatica';
  dia: string;
  reator: string;
  kg: number;
  recipiente: string;
  parte: number;
  partes: number;
}

interface PuladoSemanaItem {
  codigo: string;
  descricao: string;
  detalhe: string;
}

interface SugestaoSemanaResultado {
  semana: string;
  bateladas: BateladaSemanaItem[];
  pulados: PuladoSemanaItem[];
  resumo?: {
    itensAceitos?: number;
    bateladas?: number;
    kgTotal?: number;
    pulados?: number;
  };
}

function hojeIso(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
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

function escolherDiaInicial(diasSemana: DiaSemana[]): string {
  const amanha = proximoDiaUtilIso();
  if (diasSemana.some((d) => d.dateStr === amanha)) return amanha;
  const hoje = hojeIso();
  const futuro = diasSemana.find((d) => d.dateStr > hoje);
  if (futuro) return futuro.dateStr;
  return diasSemana[0]?.dateStr || amanha;
}

function formatBrDate(iso?: string | null): string {
  if (!iso || !iso.includes('-')) return iso || '';
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
}

function diaCurtoSemana(label: string): string {
  const n = label.trim().toLowerCase();
  if (n.startsWith('seg')) return 'Seg';
  if (n.startsWith('ter')) return 'Ter';
  if (n.startsWith('qua')) return 'Qua';
  if (n.startsWith('qui')) return 'Qui';
  if (n.startsWith('sex')) return 'Sex';
  return label.slice(0, 3);
}

const MOTIVO_PULADO_ROTULO: Record<string, string> = {
  aguardando_chegada_compra: 'Aguardando compra',
  gargalo_rotulagem_manual: 'Rotulagem cheia',
  gargalo_envase: 'Envase cheio',
  limite_bateladas_turno: 'Limite do turno',
  sem_reator_compativel: 'Sem reator compatível',
  sem_dia_exclusivo: 'Dia exclusivo ocupado',
  falta_insumo: 'Falta insumo',
  sem_formula: 'Sem fórmula',
  espaco_expedicao_estourado: 'Estoque alto / vão cheio',
  ja_planejado: 'Já planejado',
};

export function SugerirProducaoDrawer({
  aberto,
  onClose,
  podeEditar,
  semanaAtual,
  diasSemana,
  reatores,
  onAplicado,
}: {
  aberto: boolean;
  onClose: () => void;
  podeEditar: boolean;
  semanaAtual: string;
  diasSemana: DiaSemana[];
  reatores: ReatorConfig[];
  onAplicado: (msg: string, dataAplicada?: string) => void | Promise<void>;
}) {
  const [escopo, setEscopo] = useState<'dia' | 'semana'>('dia');
  const [dataAlvo, setDataAlvo] = useState<string>(() => escolherDiaInicial(diasSemana));
  const [folgaPct, setFolgaPct] = useState<number>(15);
  const [modoCenario, setModoCenario] = useState<'equilibrado' | 'zerar_faltas' | 'minimo_setup'>('equilibrado');
  const [incluirMesmaFormula, setIncluirMesmaFormula] = useState<boolean>(true);
  const [ignorarOcultacaoAutomatica, setIgnorarOcultacaoAutomatica] = useState<boolean>(true);
  const [motivo, setMotivo] = useState<string>('');

  const [simulando, setSimulando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [dadosDia, setDadosDia] = useState<OtimizacaoResultado | null>(null);
  const [dadosSemana, setDadosSemana] = useState<SugestaoSemanaResultado | null>(null);
  const [selecionados, setSelecionados] = useState<Record<string, boolean>>({});

  const [kitsAberto, setKitsAberto] = useState(false);
  const [irmaosAberto, setIrmaosAberto] = useState(true);
  const [puladosAberto, setPuladosAberto] = useState(false);

  // Ao abrir em outra semana, ajusta o dia padrão se a data atual não pertencer a esta semana e o usuário não tiver alterado.
  useEffect(() => {
    if (aberto) {
      setDataAlvo(escolherDiaInicial(diasSemana));
      setErro(null);
    }
  }, [aberto]); // eslint-disable-line react-hooks/exhaustive-deps

  const simularDia = useCallback(async () => {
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
          ignorar_ocultacao_automatica: ignorarOcultacaoAutomatica,
          confirmar: false,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setErro(body?.erro?.mensagem || body?.error || 'Não foi possível simular este dia.');
        setDadosDia(null);
        return;
      }
      const parsed = body as OtimizacaoResultado;
      setDadosDia(parsed);
      const nextSel: Record<string, boolean> = {};
      for (const b of parsed.bateladasPropostas ?? []) {
        nextSel[b.codigo] = true;
      }
      setSelecionados(nextSel);
    } catch (e: any) {
      setErro(e?.message || 'Erro de rede ao simular produção.');
    } finally {
      setSimulando(false);
    }
  }, [dataAlvo, folgaPct, modoCenario, incluirMesmaFormula, ignorarOcultacaoAutomatica]);

  const simularSemana = useCallback(async () => {
    setSimulando(true);
    setErro(null);
    try {
      const res = await apiFetch('/producao/planejamento/sugerir-sequencia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          week: semanaAtual,
          motivo: 'Sugestão da semana (tela do Planejamento)',
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setErro(body?.erro?.mensagem || body?.error || 'Não foi possível montar a sugestão da semana.');
        setDadosSemana(null);
        return;
      }
      setDadosSemana(body as SugestaoSemanaResultado);
    } catch (e: any) {
      setErro(e?.message || 'Erro de rede ao simular a semana.');
    } finally {
      setSimulando(false);
    }
  }, [semanaAtual]);

  useEffect(() => {
    if (!aberto) return;
    if (escopo === 'dia') {
      simularDia();
    } else {
      simularSemana();
    }
  }, [aberto, escopo, simularDia, simularSemana]);

  const bateladas = dadosDia?.bateladasPropostas ?? [];
  const bateladasSelecionadas = useMemo(
    () => bateladas.filter((b) => selecionados[b.codigo] !== false),
    [bateladas, selecionados],
  );
  const codigosSelecionados = useMemo(
    () => Array.from(new Set(bateladasSelecionadas.map((b) => b.codigo))),
    [bateladasSelecionadas],
  );
  const totalKgDia = useMemo(
    () => bateladasSelecionadas.reduce((acc, b) => acc + (Number(b.kg) || 0), 0),
    [bateladasSelecionadas],
  );

  const bateladasSemana = dadosSemana?.bateladas ?? [];
  const puladosSemana = dadosSemana?.pulados ?? [];
  const totalKgSemana = useMemo(
    () => bateladasSemana.reduce((acc, b) => acc + (Number(b.kg) || 0), 0),
    [bateladasSemana],
  );

  const qtdBotaoConfirmar = escopo === 'dia' ? bateladasSelecionadas.length : bateladasSemana.length;

  const toggleCodigo = (codigo: string) => {
    setSelecionados((prev) => ({
      ...prev,
      [codigo]: prev[codigo] === false,
    }));
  };

  const confirmar = async () => {
    if (!podeEditar || qtdBotaoConfirmar === 0) return;
    setConfirmando(true);
    setErro(null);
    try {
      if (escopo === 'dia') {
        const res = await apiFetch('/producao/planejamento/otimizar-dia?confirmar=true', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            data_alvo: dataAlvo,
            folga_pct: folgaPct,
            modo_cenario: modoCenario,
            incluir_oportunidades_mesma_formula: incluirMesmaFormula,
            ignorar_ocultacao_automatica: ignorarOcultacaoAutomatica,
            codigos_incluidos: codigosSelecionados,
            motivo: motivo.trim() || undefined,
            confirmar: true,
          }),
        });
        const body = await res.json();
        if (!res.ok) {
          setErro(body?.erro?.mensagem || body?.error || 'Não foi possível aplicar este dia.');
          return;
        }
        await onAplicado(
          `${bateladasSelecionadas.length} batelada(s) aplicada(s) em ${formatBrDate(dataAlvo)}.`,
          dataAlvo,
        );
        onClose();
      } else {
        const res = await apiFetch('/producao/planejamento/sugerir-sequencia?confirmar=true', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            week: semanaAtual,
            motivo: motivo.trim() || 'Sugestão da semana (tela do Planejamento)',
            confirmar: true,
          }),
        });
        const body = await res.json();
        if (!res.ok) {
          setErro(body?.erro?.mensagem || body?.error || 'Não foi possível aplicar a semana.');
          return;
        }
        await onAplicado(`Planejamento da semana ${semanaAtual.split('-W')[1]} aplicado.`);
        onClose();
      }
    } catch (e: any) {
      setErro(e?.message || 'Erro ao aplicar a sugestão.');
    } finally {
      setConfirmando(false);
    }
  };

  const folga = dadosDia?.folgaRestante;
  const kits = dadosDia?.kitsProntosParaMontar ?? [];
  const irmaos = dadosDia?.oportunidadesMesmaFormula ?? [];
  const pulados = dadosDia?.pulados ?? [];

  const resumoPosCq = useMemo(() => {
    if (!folga) return null;
    const rotOrc = folga.rotulagemManualOrcamentoUn || 0;
    const rotPct = rotOrc > 0 ? Math.round((folga.rotulagemManualUsadaUn / rotOrc) * 100) : 0;
    const envPartes = Object.entries(folga.envasePorLinha)
      .filter(([, v]) => v.orcamentoUn > 0)
      .map(([linha, v]) => `${linha} ${Math.round((v.usadoUn / v.orcamentoUn) * 100)}%`);
    return `Pós-CQ ${formatBrDate(folga.diaPosCqReferencia)}: rot. manual ${rotPct}%${envPartes.length > 0 ? ` · ${envPartes.join(' · ')}` : ''}`;
  }, [folga]);

  return (
    <Drawer
      isOpen={aberto}
      onClose={onClose}
      size="xl"
      title="Sugerir produção"
      badge={qtdBotaoConfirmar > 0 ? `${qtdBotaoConfirmar} ordem(ns)` : undefined}
    >
      <div className="space-y-4">
        {/* Controles compactos */}
        <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center bg-zinc-200/70 p-1 rounded-lg border border-zinc-200" role="group" aria-label="Período da sugestão">
              {([
                ['dia', 'Dia'],
                ['semana', 'Semana inteira'],
              ] as const).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setEscopo(val)}
                  aria-pressed={escopo === val}
                  className={`min-h-10 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    escopo === val
                      ? 'bg-white text-zinc-900 shadow-2xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={escopo === 'dia' ? simularDia : simularSemana}
              disabled={simulando}
              className="min-h-10 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={13} className={simulando ? 'animate-spin' : ''} />
              <span>{simulando ? 'Calculando…' : 'Recalcular'}</span>
            </button>
          </div>

          {escopo === 'dia' && (
            <>
              {/* Pílulas de 1 clique da semana + calendário */}
              <div className="flex flex-wrap items-center gap-1.5">
                {diasSemana.map((d) => {
                  const ativo = dataAlvo === d.dateStr;
                  return (
                    <button
                      key={d.dateStr}
                      type="button"
                      onClick={() => setDataAlvo(d.dateStr)}
                      className={`min-h-11 sm:min-h-9 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        ativo
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                      }`}
                    >
                      {diaCurtoSemana(d.label)} {formatBrDate(d.dateStr)}
                    </button>
                  );
                })}
                <input
                  type="date"
                  aria-label="Outro dia"
                  value={dataAlvo}
                  onChange={(e) => {
                    if (e.target.value) setDataAlvo(e.target.value);
                  }}
                  className="min-h-11 sm:min-h-9 px-2.5 py-1 bg-white border border-zinc-300 rounded-lg text-xs font-mono text-zinc-900"
                />
              </div>

              {/* Prioridade e Folga */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 border-t border-zinc-200">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-zinc-500 mr-0.5">Prioridade</span>
                  {([
                    ['equilibrado', 'Normal'],
                    ['zerar_faltas', 'Pedidos em falta'],
                    ['minimo_setup', 'Mesma fórmula'],
                  ] as const).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setModoCenario(val)}
                      className={`min-h-10 sm:min-h-8 px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        modoCenario === val
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-zinc-500 mr-0.5">Folga</span>
                  {[0, 15, 20].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setFolgaPct(v)}
                      className={`min-h-10 sm:min-h-8 px-2.5 rounded-lg text-xs font-mono font-bold border transition-colors cursor-pointer ${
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

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer min-h-10 sm:min-h-8">
                  <input
                    type="checkbox"
                    checked={incluirMesmaFormula}
                    onChange={(e) => setIncluirMesmaFormula(e.target.checked)}
                    className="rounded border-zinc-300"
                  />
                  <span>Sugerir mesma fórmula quando sobrar espaço no reator</span>
                </label>

                {dadosDia?.filaAutomaticaEstavaOculta && (
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer min-h-10 sm:min-h-8">
                    <input
                      type="checkbox"
                      checked={ignorarOcultacaoAutomatica}
                      onChange={(e) => setIgnorarOcultacaoAutomatica(e.target.checked)}
                      className="rounded border-zinc-300"
                    />
                    <span>Incluir reposição sugerida (fila automática estava oculta)</span>
                  </label>
                )}
              </div>
            </>
          )}
        </div>

        {erro && (
          <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-medium flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{erro}</span>
          </div>
        )}

        {/* Resumo em uma linha — sem grid de cards KPI */}
        {escopo === 'dia' && dadosDia && (
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2 text-xs text-zinc-700 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900">
              {bateladasSelecionadas.length} de {bateladas.length} ordem(ns) · {totalKgDia.toLocaleString('pt-BR')} kg
            </span>
            {resumoPosCq && <span className="font-mono text-[11px] text-zinc-600">{resumoPosCq}</span>}
          </div>
        )}

        {escopo === 'semana' && dadosSemana && (
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2 text-xs text-zinc-700 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-zinc-900">
              Semana {semanaAtual.split('-W')[1]} · {bateladasSemana.length} batelada(s) · {totalKgSemana.toLocaleString('pt-BR')} kg
            </span>
            {puladosSemana.length > 0 && (
              <span className="text-[11px] text-zinc-500">{puladosSemana.length} aguardando insumo/regra</span>
            )}
          </div>
        )}

        {/* Lista de ordens propostas — Dia */}
        {escopo === 'dia' && (
          <>
            <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-zinc-900">
                  <Sparkles size={14} className="text-zinc-600" />
                  <span>Sugestões para {formatBrDate(dadosDia?.dataAlvo || dataAlvo)}</span>
                </div>
                {bateladas.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const todosMarcados = bateladasSelecionadas.length === bateladas.length;
                      const mapa: Record<string, boolean> = {};
                      for (const b of bateladas) mapa[b.codigo] = !todosMarcados;
                      setSelecionados(mapa);
                    }}
                    className="text-[11px] font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer"
                  >
                    {bateladasSelecionadas.length === bateladas.length ? 'Desmarcar tudo' : 'Marcar tudo'}
                  </button>
                )}
              </div>

              {bateladas.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500">
                  {simulando ? 'Buscando melhores ordens para o dia…' : 'Nenhuma ordem coberta disponível para este dia.'}
                </div>
              ) : (
                <div className="divide-y divide-zinc-100">
                  {bateladas.map((b) => {
                    const marcado = selecionados[b.codigo] !== false;
                    return (
                      <label
                        key={b.id}
                        className={`p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 cursor-pointer transition-colors ${
                          marcado ? 'bg-white hover:bg-zinc-50/70' : 'bg-zinc-50/60 opacity-60'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={marcado}
                            onChange={() => toggleCodigo(b.codigo)}
                            className="mt-0.5 h-5 w-5 rounded border-zinc-300 text-zinc-900 shrink-0 cursor-pointer"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-bold text-xs text-zinc-900">{b.codigo}</span>
                              <span className="text-xs font-semibold text-zinc-800">{b.descricao}</span>
                              {b.partes > 1 && (
                                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                                  {b.parte}/{b.partes}
                                </span>
                              )}
                              {b.motivoHumano && (
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-800 border border-zinc-200">
                                  {b.motivoHumano}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-zinc-500 font-mono">
                              <span>{b.reatorNome}</span>
                              <span>·</span>
                              <span>Pós-CQ {formatBrDate(b.diaPosCq)}</span>
                              <span>·</span>
                              <span>{b.linhaEnvase}</span>
                              {b.rotulagemManual && (
                                <>
                                  <span>·</span>
                                  <span className="text-zinc-800 font-semibold font-sans">Rotulagem manual</span>
                                </>
                              )}
                            </div>

                            {b.avisoPosReator && (
                              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 inline-block">
                                {b.avisoPosReator}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex sm:flex-col sm:items-end justify-between gap-1 shrink-0 font-mono pl-7 sm:pl-0">
                          <span className="text-xs font-bold text-zinc-900">
                            {b.kg.toLocaleString('pt-BR')} kg
                            {b.unidadesEst > 0 ? ` (~${b.unidadesEst.toLocaleString('pt-BR')} un)` : ''}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {kits.length > 0 && (
              <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setKitsAberto((v) => !v)}
                  className="w-full min-h-10 px-3.5 py-2 bg-zinc-50 flex items-center justify-between text-xs font-semibold text-zinc-800 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <PackageCheck size={14} className="text-emerald-700" />
                    <span>Kits prontos para montar ({kits.length})</span>
                  </span>
                  {kitsAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {kitsAberto && (
                  <div className="divide-y divide-zinc-100 border-t border-zinc-200">
                    {kits.slice(0, 8).map((k) => (
                      <div key={k.kitCodigo} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-zinc-900 mr-1.5">{k.kitCodigo}</span>
                          <span className="text-zinc-700">{k.kitDescricao}</span>
                        </div>
                        <div className="shrink-0 font-mono text-[11px] text-zinc-600">
                          Montável: <strong className="text-zinc-900">{k.maxMontavelEstoque}</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {irmaos.length > 0 && (
              <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setIrmaosAberto((v) => !v)}
                  className="w-full min-h-10 px-3.5 py-2 bg-zinc-50 flex items-center justify-between text-xs font-semibold text-zinc-800 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <FlaskConical size={14} className="text-zinc-700" />
                    <span>Mesma fórmula que pode aproveitar batelada ({irmaos.length})</span>
                  </span>
                  {irmaosAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {irmaosAberto && (
                  <div className="divide-y divide-zinc-100 border-t border-zinc-200">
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

            {pulados.length > 0 && (
              <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPuladosAberto((v) => !v)}
                  className="w-full min-h-10 px-3.5 py-2 bg-zinc-50 flex items-center justify-between text-xs font-semibold text-zinc-800 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Clock size={14} className="text-zinc-600" />
                    <span>Itens que não couberam neste dia ({pulados.length})</span>
                  </span>
                  {puladosAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {puladosAberto && (
                  <div className="divide-y divide-zinc-100 max-h-60 overflow-y-auto border-t border-zinc-200">
                    {pulados.map((p) => (
                      <div key={p.codigo} className="px-3.5 py-2 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div>
                            <span className="font-mono font-bold text-zinc-900 mr-1.5">{p.codigo}</span>
                            <span className="text-zinc-800">{p.descricao}</span>
                          </div>
                          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                            {MOTIVO_PULADO_ROTULO[p.motivo] || p.motivo}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {p.detalhe}
                          {p.disponivelAPartirDe && (
                            <strong className="ml-1 text-zinc-800">
                              Chega em {formatBrDate(p.disponivelAPartirDe)}
                            </strong>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Lista de ordens propostas — Semana inteira */}
        {escopo === 'semana' && (
          <>
            <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-zinc-900">
                  <Sparkles size={14} className="text-zinc-600" />
                  <span>Sequência sugerida para a semana</span>
                </div>
                <span className="font-mono text-xs text-zinc-500">{bateladasSemana.length} batelada(s)</span>
              </div>

              {bateladasSemana.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500">
                  {simulando ? 'Montando sugestão da semana…' : 'Nenhum item da fila tem insumos 100% cobertos para esta semana.'}
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 max-h-96 overflow-y-auto">
                  {bateladasSemana.map((b, idx) => (
                    <div key={b.id || `${b.dia}-${b.reator}-${idx}`} className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-zinc-900">{b.produto || b.codigo}</span>
                          <span className="font-semibold text-zinc-800">{b.descricao}</span>
                          {b.partes > 1 && (
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                              {b.parte}/{b.partes}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                          {formatBrDate(b.dia)} · {getShortReatorName(b.reator, undefined, reatores)} · {b.recipiente} · {b.origem === 'automatica' ? 'Reposição' : 'Manual'}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-zinc-900 shrink-0">
                        {Number(b.kg).toLocaleString('pt-BR')} kg
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {puladosSemana.length > 0 && (
              <div className="border border-zinc-200 rounded-xl bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setPuladosAberto((v) => !v)}
                  className="w-full min-h-10 px-3.5 py-2 bg-zinc-50 flex items-center justify-between text-xs font-semibold text-zinc-800 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Clock size={14} className="text-zinc-600" />
                    <span>Itens que não entraram na semana ({puladosSemana.length})</span>
                  </span>
                  {puladosAberto ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {puladosAberto && (
                  <div className="divide-y divide-zinc-100 max-h-56 overflow-y-auto border-t border-zinc-200">
                    {puladosSemana.map((p) => (
                      <div key={p.codigo} className="px-3.5 py-2 text-xs space-y-0.5">
                        <div>
                          <span className="font-mono font-bold text-zinc-900 mr-1.5">{p.codigo}</span>
                          <span className="text-zinc-800">{p.descricao}</span>
                        </div>
                        <div className="text-[11px] text-zinc-500">{p.detalhe}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Rodapé de confirmação */}
        {podeEditar && (
          <div className="pt-2 border-t border-zinc-200 flex flex-col sm:flex-row sm:items-center gap-2.5">
            <input
              type="text"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Observação opcional"
              className="flex-1 min-h-11 px-3 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs text-zinc-900"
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
                disabled={confirmando || simulando || qtdBotaoConfirmar === 0}
                className="min-h-11 px-4 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 size={14} />
                <span>{confirmando ? 'Gravando…' : `Confirmar no quadro (${qtdBotaoConfirmar})`}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
