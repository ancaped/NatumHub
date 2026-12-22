import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, Check, AlertTriangle, History, RotateCcw } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { StatusBadge } from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import { agruparLinhas, type LinhaBase } from '../../geral/lib/linhas';
import {
  buscarHistoricoAlocacao,
  desfazerUltimaOrganizacao,
  rotuloGrupoAlocacao,
  sugerirAlocacao,
} from './api';
import {
  foiRebaixadoParaNormal,
  numFinito,
  parseIntSafe,
  resumirMotivoAplicacao,
} from './utils';
import type { Estrutura, HistoricoAlocacaoItem, SugestaoResultado } from './types';

interface SugestaoDrawerProps {
  open: boolean;
  estruturaId: string;
  estruturaAtiva?: Estrutura | null;
  janelaMeses: number;
  metaMeses: number;
  usarMetaLinha: boolean;
  linhasConfigs: LinhaBase[];
  vaosFixadosComEstouro?: number;
  onClose: () => void;
  onApplied: () => Promise<void>;
  avisar: (msg: string, tipo?: TipoAviso) => void;
}

function rotuloTipoOperacao(tipo: string): string {
  switch (tipo) {
    case 'organizar_sugestao':
      return 'Organização automática';
    case 'mover_alocacao':
      return 'Movimentação manual';
    case 'desfazer_organizacao':
      return 'Organização desfeita';
    case 'importar_mapa':
      return 'Importação de planilha';
    case 'salvar_alocacao':
      return 'Ajuste manual';
    case 'remover_alocacao':
      return 'Remoção manual';
    default: {
      const limpo = tipo.replace(/_/g, ' ').trim();
      return limpo ? limpo.charAt(0).toUpperCase() + limpo.slice(1) : 'Operação';
    }
  }
}

export function SugestaoDrawer({
  open,
  estruturaId,
  estruturaAtiva = null,
  janelaMeses,
  metaMeses,
  usarMetaLinha,
  linhasConfigs,
  vaosFixadosComEstouro = 0,
  onClose,
  onApplied,
  avisar,
}: SugestaoDrawerProps) {
  const [aba, setAba] = useState<'simulacao' | 'historico'>('simulacao');
  const [linhaPrefix, setLinhaPrefix] = useState('ALL');
  const [incluirSaindo, setIncluirSaindo] = useState(true);
  const [manterFixados, setManterFixados] = useState(true);
  const [limparNaoFixados, setLimparNaoFixados] = useState(true);
  const [considerarOpsChegando, setConsiderarOpsChegando] = useState(true);
  const [pickingMinCaixas, setPickingMinCaixas] = useState<number>(1);
  const [tetoCaixasSku, setTetoCaixasSku] = useState<number>(240);

  const [calculando, setCalculando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [previa, setPrevia] = useState<SugestaoResultado | null>(null);

  const [historico, setHistorico] = useState<HistoricoAlocacaoItem[]>([]);
  const [carregandoHistorico, setCarregandoHistorico] = useState(false);
  const [previaDesfazer, setPreviaDesfazer] = useState<{
    estruturaId: string;
    historicoId?: string;
    removidas: number;
    restauradas: number;
  } | null>(null);
  const [desfazendo, setDesfazendo] = useState(false);

  const emVisaoGeral = !estruturaId || estruturaId === 'TODAS';
  const histReqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const carregarHistorico = useCallback(async () => {
    const reqId = ++histReqRef.current;
    setCarregandoHistorico(true);
    try {
      const lista = await buscarHistoricoAlocacao({
        estruturaId: emVisaoGeral ? undefined : estruturaId,
        limit: 30,
      });
      if (!mountedRef.current || reqId !== histReqRef.current) return;
      setHistorico(lista);
    } catch (e) {
      if (!mountedRef.current || reqId !== histReqRef.current) return;
      avisar(e instanceof Error ? e.message : 'Erro ao carregar histórico.', 'erro');
    } finally {
      if (mountedRef.current && reqId === histReqRef.current) {
        setCarregandoHistorico(false);
      }
    }
  }, [estruturaId, emVisaoGeral, avisar]);

  useEffect(() => {
    if (!open) {
      histReqRef.current += 1;
      setPreviaDesfazer(null);
      return;
    }
    setPickingMinCaixas(parseIntSafe(estruturaAtiva?.pickingMinCaixas, 1, 0, 50));
    setTetoCaixasSku(parseIntSafe(estruturaAtiva?.tetoCaixasSku, 240, 1, 2000));
    if (estruturaAtiva?.linhasPermitidas.length === 1) {
      setLinhaPrefix(estruturaAtiva.linhasPermitidas[0]);
    } else if ((estruturaAtiva?.linhasPermitidas.length ?? 0) === 0) {
      setLinhaPrefix('ALL');
    }
  }, [open, estruturaAtiva]);

  useEffect(() => {
    if (open && aba === 'historico') {
      void carregarHistorico();
    }
  }, [open, aba, carregarHistorico]);

  const montarPayloadSugestao = useCallback(
    () => ({
      estruturaId,
      janelaMeses,
      metaMeses,
      usarMetaLinha,
      linhaPrefix,
      incluirSaindoDeLinha: incluirSaindo,
      manterFixados,
      limparNaoFixados,
      considerarOpsChegando,
      pickingMinCaixas: parseIntSafe(pickingMinCaixas, 1, 0, 50),
      tetoCaixasSku: parseIntSafe(tetoCaixasSku, 240, 1, 2000),
    }),
    [
      estruturaId,
      janelaMeses,
      metaMeses,
      usarMetaLinha,
      linhaPrefix,
      incluirSaindo,
      manterFixados,
      limparNaoFixados,
      considerarOpsChegando,
      pickingMinCaixas,
      tetoCaixasSku,
    ],
  );

  useEffect(() => {
    if (!open || aba !== 'simulacao' || emVisaoGeral) {
      setPrevia(null);
      return;
    }
    let cancelado = false;
    (async () => {
      setCalculando(true);
      try {
        const res = await sugerirAlocacao(montarPayloadSugestao(), false);
        if (!cancelado && mountedRef.current) setPrevia(res);
      } catch (e) {
        if (!cancelado && mountedRef.current) {
          avisar(e instanceof Error ? e.message : 'Erro ao simular sugestão.', 'erro');
        }
      } finally {
        if (!cancelado && mountedRef.current) setCalculando(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [open, aba, emVisaoGeral, montarPayloadSugestao, avisar]);

  const opcoesLinhas = useMemo(
    () => agruparLinhas(linhasConfigs).filter((g) => g.nivel === 0),
    [linhasConfigs],
  );
  const motivosEntries = useMemo(
    () => Object.entries(previa?.resumo.motivosOrientacao ?? {}),
    [previa],
  );

  if (!open) return null;

  const aplicar = async () => {
    if (emVisaoGeral || aplicando) return;
    setAplicando(true);
    try {
      const res = await sugerirAlocacao(montarPayloadSugestao(), true);
      avisar(
        `Sugestão aplicada: ${res.resumo.propostasCount} endereços preenchidos (${res.resumo.produtosAlocados} produtos).`,
        'sucesso',
      );
      await onApplied();
      onClose();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao aplicar sugestão.', 'erro');
    } finally {
      setAplicando(false);
    }
  };

  const iniciarPreviaDesfazer = async (estId: string, histId?: string) => {
    if (desfazendo) return;
    setDesfazendo(true);
    try {
      const res = await desfazerUltimaOrganizacao(
        { estruturaId: estId, historicoId: histId },
        false,
      );
      const dados = res.resultado ?? res;
      setPreviaDesfazer({
        estruturaId: estId,
        historicoId: dados.historicoId ?? histId,
        removidas: parseIntSafe(dados.removidas, 0, 0),
        restauradas: parseIntSafe(dados.restauradas, 0, 0),
      });
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao gerar prévia para desfazer.', 'erro');
    } finally {
      setDesfazendo(false);
    }
  };

  const confirmarDesfazer = async () => {
    if (!previaDesfazer || desfazendo) return;
    setDesfazendo(true);
    try {
      const res = await desfazerUltimaOrganizacao(
        {
          estruturaId: previaDesfazer.estruturaId,
          historicoId: previaDesfazer.historicoId,
        },
        true,
      );
      const dados = res.resultado ?? res;
      avisar(
        `Organização desfeita: ${parseIntSafe(dados.restauradas, previaDesfazer.restauradas, 0)} alocações restauradas.`,
        'sucesso',
      );
      setPreviaDesfazer(null);
      await onApplied();
      await carregarHistorico();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao desfazer organização.', 'erro');
    } finally {
      setDesfazendo(false);
    }
  };

  return (
    <Drawer
      isOpen={open}
      onClose={onClose}
      size="lg"
      title="Sugerir Alocação Automática"
      subtitle="Picking estável por pedidos/mês e pico P85 · Pulmão elástico"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 min-h-[40px] max-sm:min-h-[44px] text-xs font-bold rounded-xl border border-zinc-200 bg-white text-zinc-700 cursor-pointer"
          >
            {aba === 'historico' ? 'Fechar' : 'Cancelar'}
          </button>
          {aba === 'simulacao' && (
            <button
              type="button"
              disabled={
                emVisaoGeral ||
                calculando ||
                aplicando ||
                !previa ||
                previa.propostas.length === 0
              }
              onClick={aplicar}
              className="px-4 py-2 min-h-[40px] max-sm:min-h-[44px] text-xs font-bold rounded-xl bg-zinc-900 text-white disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="h-4 w-4" />
              {aplicando ? 'Aplicando...' : 'Aplicar Sugestão'}
            </button>
          )}
        </div>
      }
    >
      <div className="p-4 sm:p-5 space-y-4 text-xs">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setAba('simulacao')}
            className={`px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-xl border font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              aba === 'simulacao'
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Simulação
          </button>
          <button
            type="button"
            onClick={() => setAba('historico')}
            className={`px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-xl border font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              aba === 'historico'
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Histórico & Desfazer
          </button>
        </div>

        {aba === 'historico' ? (
          <div className="space-y-3">
            {!emVisaoGeral && (
              <div className="panel-card !p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-zinc-900">
                    Desfazer última organização em {estruturaAtiva?.nome ?? estruturaId}
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Restaura exatamente o estado anterior de alocações gravado antes da última sugestão aplicada.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={
                    desfazendo ||
                    !historico.some(
                      (h) =>
                        h.estruturaId === estruturaId &&
                        h.tipoOperacao === 'organizar_sugestao' &&
                        !h.desfeitoEm,
                    )
                  }
                  onClick={() => void iniciarPreviaDesfazer(estruturaId)}
                  className="px-3 py-2 min-h-[40px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Desfazer última organização
                </button>
              </div>
            )}

            {previaDesfazer && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                <div className="font-bold text-amber-900">
                  Prévia de restauração (2 passos)
                </div>
                <p className="text-amber-900">
                  Esta ação vai remover <strong>{previaDesfazer.removidas}</strong> alocações atuais da prateleira e restaurar <strong>{previaDesfazer.restauradas}</strong> alocações anteriores.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={desfazendo}
                    onClick={() => setPreviaDesfazer(null)}
                    className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white text-zinc-700 font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={desfazendo}
                    onClick={() => void confirmarDesfazer()}
                    className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {desfazendo ? 'Restaurando...' : 'Confirmar Desfazer'}
                  </button>
                </div>
              </div>
            )}

            {carregandoHistorico ? (
              <div className="p-8 text-center text-zinc-500">Carregando histórico...</div>
            ) : historico.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-center text-zinc-500">
                Nenhuma organização registrada no histórico desta estrutura ainda.
              </div>
            ) : (
              <div className="space-y-2">
                {historico.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-xl border border-zinc-200 bg-white p-3 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-zinc-900">{h.estruturaNome}</span>
                          <StatusBadge variante={h.desfeitoEm ? 'descontinuado' : 'saudavel'}>
                            {h.desfeitoEm ? 'Desfeito' : rotuloTipoOperacao(h.tipoOperacao)}
                          </StatusBadge>
                          <span className="font-mono text-[11px] text-zinc-500">
                            {h.antesCount} → {h.depoisCount} alocações
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-600">
                          Por <strong>{h.usuarioNome}</strong> · {(h.createdAt ?? '').slice(0, 19).replace('T', ' ')}
                        </div>
                        {h.desfeitoEm && (
                          <div className="text-[11px] text-amber-800">
                            Desfeito em {h.desfeitoEm.slice(0, 19).replace('T', ' ')}
                            {h.desfeitoPor ? ` por ${h.desfeitoPor}` : ''}
                          </div>
                        )}
                      </div>
                      {!h.desfeitoEm && h.tipoOperacao === 'organizar_sugestao' && (
                        <button
                          type="button"
                          disabled={desfazendo}
                          onClick={() => void iniciarPreviaDesfazer(h.estruturaId, h.id)}
                          className="px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Desfazer
                        </button>
                      )}
                    </div>
                    {h.motivosAmostra.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {h.motivosAmostra.map((m) => (
                          <span
                            key={`${h.id}-${m}`}
                            className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px]"
                          >
                            {m}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : emVisaoGeral ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
            Selecione uma prateleira específica no mapa (fora da <strong>Visão Geral</strong>) para simular e aplicar a organização automática.
          </div>
        ) : (
          <>
            {estruturaAtiva && (estruturaAtiva.linhasPermitidas?.length ?? 0) > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  Prateleira ativa (<strong>{estruturaAtiva.nome}</strong>) dedicada a:{' '}
                  <strong>
                    {estruturaAtiva.linhasPermitidas
                      .map((lp) => rotuloGrupoAlocacao(lp, linhasConfigs))
                      .join(', ')}
                  </strong>
                  .
                </span>
              </div>
            )}
            <div className="panel-card !p-3 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="font-semibold text-zinc-600 block">Escopo de grupo / linha</span>
                  <select
                    value={linhaPrefix}
                    onChange={(e) => setLinhaPrefix(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white"
                  >
                    <option value="ALL">Todos os grupos permitidos</option>
                    {opcoesLinhas.map(({ linha }) => (
                      <React.Fragment key={linha.linha_prefix}>
                        <option value={linha.linha_prefix}>{linha.nome_linha}</option>
                        <option value={`kits:${linha.linha_prefix}`}>
                          Kits — {linha.nome_linha}
                        </option>
                      </React.Fragment>
                    ))}
                    <option value="coloracao">Coloração</option>
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="font-semibold text-zinc-600 block">Mínimo no varejo (cx)</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={pickingMinCaixas}
                      onChange={(e) =>
                        setPickingMinCaixas(parseIntSafe(e.target.value, 0, 0, 50))
                      }
                      className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-zinc-600 block">Teto por produto (cx)</span>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      value={tetoCaixasSku}
                      onChange={(e) =>
                        setTetoCaixasSku(parseIntSafe(e.target.value, 1, 1, 2000))
                      }
                      className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                    />
                  </label>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={manterFixados}
                    onChange={(e) => setManterFixados(e.target.checked)}
                  />
                  <span>Manter posições travadas (fixadas)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={limparNaoFixados}
                    onChange={(e) => setLimparNaoFixados(e.target.checked)}
                  />
                  <span>Replanejar posições não fixadas</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={incluirSaindo}
                    onChange={(e) => setIncluirSaindo(e.target.checked)}
                  />
                  <span>Incluir produtos saindo de linha</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={considerarOpsChegando}
                    onChange={(e) => setConsiderarOpsChegando(e.target.checked)}
                  />
                  <span>Reservar pulmão para OPs, Quadro e Kits chegando</span>
                </label>
              </div>
            </div>

            {manterFixados && vaosFixadosComEstouro > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                  <span>
                    <strong>{vaosFixadosComEstouro}</strong> vão(s) travado(s) já têm estouro e serão
                    mantidos assim.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setManterFixados(false)}
                  className="px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] text-[11px] font-bold rounded-lg bg-amber-900 text-white hover:bg-amber-800 cursor-pointer shrink-0"
                >
                  Destravar e simular
                </button>
              </div>
            )}

            {calculando ? (
              <div className="p-8 text-center text-zinc-500 font-semibold">
                Calculando prévia da sugestão...
              </div>
            ) : previa ? (
              <>
                <div className="panel-card !p-3 space-y-2">
                  <div className="flex flex-wrap gap-3 justify-between items-center">
                    <div className="flex items-center gap-2 font-bold text-zinc-900">
                      <Sparkles className="h-4 w-4 shrink-0" />
                      Prévia: {previa.resumo.propostasCount} alocações para{' '}
                      {previa.resumo.produtosAlocados} produtos ({previa.resumo.posicoesUsadas} posições ·
                      ocupação média {numFinito(previa.resumo.ocupacaoMediaPct).toFixed(0)}%)
                    </div>
                    {previa.resumo.removidasCount > 0 && (
                      <span className="text-zinc-500">
                        Substitui {previa.resumo.removidasCount} alocações não fixadas
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-1 px-2.5 rounded-lg bg-zinc-50 border border-zinc-200 text-xs">
                    <span>
                      Mantidos (estáveis):{' '}
                      <strong className="font-mono text-zinc-900">
                        {previa.resumo.pickingsMantidosEstaveis ?? 0}
                      </strong>
                    </span>
                    <span>
                      Propostos:{' '}
                      <strong className="font-mono text-zinc-900">
                        {previa.resumo.propostasCount}
                      </strong>
                    </span>
                    <span className="text-emerald-700 font-semibold">
                      Amarrados:{' '}
                      <strong className="font-mono">
                        {previa.resumo.itensAmarradosCount ?? previa.resumo.paletesAmarradosCount ?? 0}
                      </strong>
                    </span>
                    <span className="text-zinc-800 font-semibold">
                      Com OP/Kit:{' '}
                      <strong className="font-mono">
                        {previa.resumo.produtosComOpCobertos ?? 0}
                      </strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-600">
                    <span>
                      Largura útil:{' '}
                      <strong className="font-mono text-zinc-900">
                        {Math.max(
                          1,
                          numFinito(estruturaAtiva?.estradoLarguraCm, 100) -
                            numFinito(
                              previa.resumo.folgaLarguraPaleteCm ??
                                estruturaAtiva?.folgaLarguraPaleteCm,
                              5,
                            ),
                        ).toFixed(0)}{' '}
                        cm
                      </strong>
                    </span>
                    <span>
                      Cubagem média:{' '}
                      <strong className="font-mono text-zinc-900">
                        {numFinito(previa.resumo.cubagemMediaPct).toFixed(0)}%
                      </strong>
                    </span>
                    <span>
                      Varejo (manual):{' '}
                      <strong className="font-mono text-zinc-900">
                        {previa.resumo.propostasManualCount ?? 0}
                      </strong>
                    </span>
                    <span>
                      Pulmão (empilh.):{' '}
                      <strong className="font-mono text-zinc-900">
                        {previa.resumo.propostasEmpilhadeiraCount ?? 0}
                      </strong>
                    </span>
                    <span>
                      Girados:{' '}
                      <strong className="font-mono">{previa.resumo.itensGiradosCount ?? 0}</strong>
                    </span>
                    <span>
                      Alinhados:{' '}
                      <strong className="font-mono">{previa.resumo.itensAlinhadosCount ?? 0}</strong>
                    </span>
                    {(previa.resumo.itensPulmaoZeradosSemEstoque ?? 0) > 0 && (
                      <span className="text-amber-800 font-semibold">
                        Sem estoque no pulmão:{' '}
                        <strong className="font-mono">
                          {previa.resumo.itensPulmaoZeradosSemEstoque}
                        </strong>
                      </span>
                    )}
                    {(previa.resumo.itensEmpilhadosMistosCount ?? 0) > 0 && (
                      <span>
                        {previa.resumo.itensEmpilhadosMistosCount} empilhamento(s) misto(s)
                      </span>
                    )}
                    {(previa.resumo.itensSoAtacadoNoPulmao ?? 0) > 0 && (
                      <span>
                        {previa.resumo.itensSoAtacadoNoPulmao} só atacado no Pulmão
                      </span>
                    )}
                  </div>

                  {motivosEntries.length > 0 && (
                    <div className="pt-1.5 border-t border-zinc-100 space-y-1">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        Motivos de orientação aplicados
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {motivosEntries.map(([motivo, qtd]) => (
                          <span
                            key={motivo}
                            className="px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700 text-[11px]"
                          >
                            {motivo}: <strong className="font-mono">{qtd}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {previa.naoAlocados.length > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 font-bold text-amber-900">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {previa.naoAlocados.length} produtos não alocados na simulação
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1 text-[11px] text-amber-800">
                      {previa.naoAlocados.slice(0, 30).map((n) => (
                        <div key={n.produtoCodigo} className="flex justify-between gap-2">
                          <span className="truncate">
                            <strong>{n.produtoCodigo}</strong> — {n.produtoDescricao}
                          </span>
                          <span className="shrink-0 font-semibold">{n.motivo}</span>
                        </div>
                      ))}
                      {previa.naoAlocados.length > 30 && (
                        <div>... e mais {previa.naoAlocados.length - 30} itens.</div>
                      )}
                    </div>
                  </div>
                )}

                <div className="border border-zinc-200 rounded-xl overflow-hidden bg-white">
                  <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-200 font-bold text-zinc-700">
                    Alocações propostas ({previa.propostas.length})
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-zinc-100">
                    {previa.propostas.length === 0 ? (
                      <div className="p-4 text-center text-zinc-500">
                        Nenhuma nova alocação proposta (verifique se os produtos possuem caixa e qtde/cx vinculados).
                      </div>
                    ) : (
                      previa.propostas.map((p, idx) => {
                        const modoPed = p.modoPedido || p.orientacaoModo || 'auto';
                        const modoApl = p.modoAplicado || (p.amarrado ? 'amarracao' : 'normal');
                        const amarradoReal = Boolean(p.amarrado) && modoApl === 'amarracao';
                        const rebaixado = foiRebaixadoParaNormal(modoPed, modoApl);
                        const apoioVal =
                          p.apoioPct != null && Number.isFinite(p.apoioPct)
                            ? Math.round(numFinito(p.apoioPct))
                            : null;
                        const estStatus = (p.estabilidadeStatus ?? '').trim();
                        const alertaEstab =
                          estStatus === 'alerta' || estStatus.startsWith('alerta');
                        const motivoCurto = resumirMotivoAplicacao(p.motivoAplicacao);
                        const labelModo = (m: string) => {
                          if (m === 'amarracao') return 'Amarração';
                          if (m === 'rotacionado') return 'Girado 90°';
                          if (m === 'normal') return 'Normal';
                          if (m === 'auto') return 'Auto';
                          return m;
                        };
                        return (
                          <div
                            key={`${p.posicaoId}-${p.produtoCodigo}-${idx}`}
                            className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-zinc-900">
                                  {p.posicaoCodigo}
                                </span>
                                <span className="text-[11px] uppercase px-1.5 py-0.2 rounded bg-zinc-100 text-zinc-700 font-bold">
                                  {p.papel}
                                </span>
                                {p.acessoEquipamento && (
                                  <span className="text-[11px] px-1.5 py-0.2 rounded border border-zinc-200 text-zinc-600 font-semibold">
                                    {p.acessoEquipamento === 'empilhadeira' ? 'Empilh.' : 'Manual'}
                                  </span>
                                )}
                                {amarradoReal && (
                                  <span className="text-[11px] px-1.5 py-0.2 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
                                    {apoioVal !== null ? `Amarrado · ${apoioVal}%` : 'Amarrado'}
                                  </span>
                                )}
                                {!amarradoReal &&
                                  apoioVal !== null &&
                                  (Boolean(p.empilhadoSobre) || apoioVal < 100) && (
                                    <span className="text-[11px] px-1.5 py-0.2 rounded bg-zinc-50 border border-zinc-200 text-zinc-700 font-medium">
                                      Apoio {apoioVal}%
                                    </span>
                                  )}
                                {modoPed !== modoApl ? (
                                  <span
                                    className={`text-[11px] px-1.5 py-0.2 rounded border font-medium ${
                                      rebaixado
                                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                                        : 'bg-zinc-50 border-zinc-200 text-zinc-700'
                                    }`}
                                  >
                                    {labelModo(modoPed)} → {labelModo(modoApl)}
                                  </span>
                                ) : !amarradoReal ? (
                                  <span className="text-[11px] px-1.5 py-0.2 rounded bg-zinc-50 border border-zinc-200 text-zinc-700 font-medium">
                                    {labelModo(modoApl)}
                                  </span>
                                ) : null}
                                {alertaEstab && (
                                  <span className="text-[11px] px-1.5 py-0.2 rounded bg-red-50 border border-red-200 text-red-700 font-semibold">
                                    Alerta estab.
                                  </span>
                                )}
                                {!alertaEstab && estStatus === 'misto_estavel' && (
                                  <span className="text-[11px] px-1.5 py-0.2 rounded bg-zinc-50 border border-zinc-200 text-zinc-700 font-medium">
                                    Misto seguro
                                  </span>
                                )}
                                {p.empilhadoSobre && (
                                  <span className="text-[11px] px-1.5 py-0.2 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                                    Sobre {p.empilhadoSobre}
                                  </span>
                                )}
                                <span className="font-mono text-zinc-700">{p.produtoCodigo}</span>
                              </div>
                              <div className="text-zinc-500 truncate">
                                {p.produtoDescricao}
                                {p.motivoEscolha ? ` · ${p.motivoEscolha}` : ''}
                              </div>
                              {motivoCurto && (
                                <div
                                  title={p.motivoAplicacao}
                                  className={`leading-snug break-words ${
                                    rebaixado
                                      ? 'text-xs text-amber-800 font-medium'
                                      : 'text-[11px] text-zinc-600'
                                  }`}
                                >
                                  {motivoCurto}
                                </div>
                              )}
                            </div>
                            <div className="sm:text-right font-mono shrink-0 flex sm:block items-center justify-between gap-2">
                              <div className="font-bold text-zinc-900">{p.totalCaixas} cx</div>
                              <div className="text-[11px] text-zinc-500">
                                {p.fileirasLargura}×{p.camadasAltura} · {numFinito(p.larguraOcupadaCm).toFixed(1)} cm
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </>
            ) : null}
          </>
        )}
      </div>
    </Drawer>
  );
}
