import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CalendarClock, MapPin, PackagePlus, RefreshCw, Search } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { StatusBadge } from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import {
  fetchLotesErpProduto,
  fetchReposicaoFefo,
  moverLotePosicao,
  salvarLotePosicao,
} from './api';
import {
  classificarStatusValidade,
  ehLoteErpReal,
  ehVaoForaMedicaoReal,
  numFinito,
  parseIntSafe,
} from './utils';
import type {
  LoteErpSugestao,
  PosicaoComItens,
  ProdutoDimensao,
  ReposicaoFefoResponse,
} from './types';

interface OperacaoDiariaDrawerProps {
  open: boolean;
  estruturaId: string;
  posicoes?: PosicaoComItens[];
  produtos?: ProdutoDimensao[];
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onAbrirPosicaoId: (posicaoId: string) => void;
  onAbrirProdutoCodigo: (codigo: string) => void;
  onAbrirFichaProduto?: (codigo: string) => void;
  onAbrirLoteErp?: (lote: string) => void;
  avisar: (msg: string, tipo?: TipoAviso) => void;
}

type AbaOperacao = 'tarefas' | 'lotes' | 'alertas';

function formatarDataBr(iso: string | null) {
  if (!iso || iso.length < 10) return '—';
  const partes = iso.slice(0, 10).split('-');
  return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : iso;
}

export function OperacaoDiariaDrawer({
  open,
  estruturaId,
  posicoes = [],
  produtos = [],
  canEdit,
  onClose,
  onSaved,
  onAbrirPosicaoId,
  onAbrirProdutoCodigo,
  onAbrirFichaProduto,
  onAbrirLoteErp,
  avisar,
}: OperacaoDiariaDrawerProps) {
  const [dados, setDados] = useState<ReposicaoFefoResponse | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [aba, setAba] = useState<AbaOperacao>('tarefas');
  const [busca, setBusca] = useState('');
  const [qtdMover, setQtdMover] = useState<Record<string, number>>({});
  const [movendoId, setMovendoId] = useState<string | null>(null);

  const [formLoteAberto, setFormLoteAberto] = useState(false);
  const [loteBuscaProd, setLoteBuscaProd] = useState('');
  const [loteProdCodigo, setLoteProdCodigo] = useState('');
  const [lotePosId, setLotePosId] = useState('');
  const [loteNum, setLoteNum] = useState('');
  const [loteCaixas, setLoteCaixas] = useState(1);
  const [loteFab, setLoteFab] = useState('');
  const [loteVal, setLoteVal] = useState('');
  const [lotesErp, setLotesErp] = useState<LoteErpSugestao[]>([]);
  const [carregandoErp, setCarregandoErp] = useState(false);
  const [previaLote, setPreviaLote] = useState<Record<string, unknown> | null>(null);
  const [salvandoLote, setSalvandoLote] = useState(false);

  const posicoesAtivas = useMemo(
    () =>
      posicoes
        .filter(
          (p) => p.ativo && p.tipoOcupacao !== 'reservado' && !ehVaoForaMedicaoReal(p),
        )
        .sort((a, b) => a.andar - b.andar || a.colunaOrdem - b.colunaOrdem || a.nivel - b.nivel),
    [posicoes],
  );

  const produtosFiltradosForm = useMemo(() => {
    const q = loteBuscaProd.trim().toLowerCase();
    return produtos
      .filter((p) => {
        if (!q) return true;
        return (
          p.codigo.toLowerCase().includes(q) ||
          p.descricao.toLowerCase().includes(q) ||
          (p.codigoBarras ?? '').toLowerCase().includes(q)
        );
      })
      .slice(0, 80);
  }, [produtos, loteBuscaProd]);

  const reqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const carregarComGuarda = useCallback(
    async (isCancelled?: () => boolean) => {
      const reqId = ++reqRef.current;
      const stale = () =>
        Boolean(isCancelled?.()) || !mountedRef.current || reqId !== reqRef.current;
      setCarregando(true);
      try {
        const res = await fetchReposicaoFefo(estruturaId || undefined);
        if (stale()) return;
        setDados(res);
        const iniciais: Record<string, number> = {};
        for (const t of res.tarefas) {
          iniciais[t.loteId] = parseIntSafe(t.caixasSugeridas, 1, 1);
        }
        setQtdMover(iniciais);
      } catch (e) {
        if (stale()) return;
        avisar(e instanceof Error ? e.message : 'Erro ao carregar fila FEFO e reposição.', 'erro');
      } finally {
        if (!stale()) {
          setCarregando(false);
        }
      }
    },
    [estruturaId, avisar],
  );

  const carregar = useCallback(() => carregarComGuarda(), [carregarComGuarda]);

  useEffect(() => {
    if (!open) {
      reqRef.current += 1;
      setPreviaLote(null);
      return;
    }
    let cancelado = false;
    void carregarComGuarda(() => cancelado);
    return () => {
      cancelado = true;
    };
  }, [open, carregarComGuarda]);

  useEffect(() => {
    if (
      posicoesAtivas.length > 0 &&
      (!lotePosId || !posicoesAtivas.some((p) => p.id === lotePosId))
    ) {
      setLotePosId(posicoesAtivas[0].id);
    } else if (posicoesAtivas.length === 0 && lotePosId) {
      setLotePosId('');
    }
  }, [lotePosId, posicoesAtivas]);

  const buscarLotesErp = async () => {
    if (carregandoErp) return;
    const cod = loteProdCodigo.trim();
    if (!cod) {
      avisar('Selecione ou informe o código do produto primeiro.', 'erro');
      return;
    }
    setCarregandoErp(true);
    try {
      const lista = await fetchLotesErpProduto(cod);
      if (!mountedRef.current) return;
      setLotesErp(lista.slice(0, 8));
      if (lista.length === 0) {
        avisar(`Nenhum lote recente encontrado no ERP para ${cod}.`, 'info');
      }
    } catch (e) {
      if (!mountedRef.current) return;
      avisar(e instanceof Error ? e.message : 'Erro ao buscar lotes do ERP.', 'erro');
      setLotesErp([]);
    } finally {
      if (mountedRef.current) {
        setCarregandoErp(false);
      }
    }
  };

  const montarPayloadLote = () => ({
    posicaoId: lotePosId,
    produtoCodigo: loteProdCodigo.trim(),
    lote: loteNum.trim(),
    caixas: parseIntSafe(loteCaixas, 1, 1),
    dataFabricacao: loteFab || null,
    dataValidade: loteVal || null,
    garantirAlocacao: true,
  });

  const previsualizarLote = async () => {
    if (salvandoLote) return;
    if (!lotePosId || !loteProdCodigo.trim() || !loteNum.trim()) {
      avisar('Informe vão, produto e número do lote.', 'erro');
      return;
    }
    setSalvandoLote(true);
    try {
      const res = (await salvarLotePosicao(montarPayloadLote(), false)) as Record<string, unknown>;
      setPreviaLote((res.resultado as Record<string, unknown>) ?? res);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao validar lançamento de lote.', 'erro');
    } finally {
      setSalvandoLote(false);
    }
  };

  const confirmarLote = async () => {
    if (salvandoLote || !lotePosId || !loteProdCodigo.trim() || !loteNum.trim()) return;
    setSalvandoLote(true);
    try {
      await salvarLotePosicao(montarPayloadLote(), true);
      avisar(`Lote #${loteNum.trim()} (${loteProdCodigo.trim()}) lançado com sucesso.`, 'sucesso');
      setPreviaLote(null);
      setLoteNum('');
      setLoteFab('');
      setLoteVal('');
      setFormLoteAberto(false);
      await onSaved();
      await carregar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao confirmar lançamento de lote.', 'erro');
    } finally {
      setSalvandoLote(false);
    }
  };

  const tarefasFiltradas = useMemo(() => {
    if (!dados) return [];
    const q = busca.trim().toLowerCase();
    return dados.tarefas.filter((t) => {
      if (!q) return true;
      return (
        t.produtoCodigo.toLowerCase().includes(q) ||
        t.produtoDescricao.toLowerCase().includes(q) ||
        t.lote.toLowerCase().includes(q) ||
        t.origemPosicaoCodigo.toLowerCase().includes(q) ||
        t.destinoPosicaoCodigo.toLowerCase().includes(q)
      );
    });
  }, [dados, busca]);

  const lotesFiltrados = useMemo(() => {
    if (!dados) return [];
    const q = busca.trim().toLowerCase();
    return dados.lotesValidade.filter((l) => {
      if (
        aba === 'alertas' &&
        l.statusValidade !== 'vencido' &&
        l.statusValidade !== 'critico_90d' &&
        l.statusValidade !== 'atencao_180d'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        l.produtoCodigo.toLowerCase().includes(q) ||
        l.produtoDescricao.toLowerCase().includes(q) ||
        l.lote.toLowerCase().includes(q) ||
        l.posicaoCodigo.toLowerCase().includes(q)
      );
    });
  }, [dados, aba, busca]);

  if (!open) return null;

  const moverParaPicking = async (loteId: string, destinoPosicaoId: string, maxCx: number) => {
    if (movendoId !== null) return;
    const limite = Math.max(1, numFinito(maxCx, 1));
    const cx = parseIntSafe(qtdMover[loteId], 1, 1, limite);
    setMovendoId(loteId);
    try {
      const res = await moverLotePosicao({ loteId, destinoPosicaoId, caixas: cx }, true);
      avisar(
        `Lote #${res.lote} movido de ${res.origemPosicaoCodigo} para ${res.destinoPosicaoCodigo} (${res.caixasMovidas} cx).`,
        'sucesso',
      );
      await onSaved();
      await carregar();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao mover lote.', 'erro');
    } finally {
      setMovendoId(null);
    }
  };

  const resumo = dados?.resumo;
  const totalAlertasVal = (resumo?.vencidos ?? 0) + (resumo?.criticos90d ?? 0) + (resumo?.atencao180d ?? 0);

  return (
    <Drawer
      isOpen={open}
      onClose={onClose}
      size="lg"
      title="FEFO & Operação Diária"
      subtitle="Controle de validade por lote e reposição guiada Pulmão → Picking"
      badge={
        resumo ? (
          <StatusBadge
            variante={
              resumo.violacoesFefo > 0 || resumo.vencidos > 0
                ? 'critico'
                : resumo.reposicoesPendentes > 0
                  ? 'aguardando'
                  : 'saudavel'
            }
          >
            {resumo.totalLotes} lotes · {resumo.totalCaixasEmLotes} cx
          </StatusBadge>
        ) : undefined
      }
      headerActions={
        <button
          type="button"
          onClick={() => void carregar()}
          disabled={carregando}
          className="px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${carregando ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      }
    >
      <div className="p-4 sm:p-5 space-y-4 text-xs">
        {resumo && (
          <div className="panel-card !p-3 flex flex-wrap items-center justify-between gap-2 text-zinc-700">
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
              <span className="inline-flex items-center gap-1 font-bold text-zinc-900">
                <CalendarClock className="h-3.5 w-3.5" />
                {resumo.totalLotes} lotes em estante
              </span>
              <span>
                Violações FEFO:{' '}
                <strong className={`font-mono ${resumo.violacoesFefo > 0 ? 'text-red-700' : 'text-zinc-900'}`}>
                  {resumo.violacoesFefo}
                </strong>
              </span>
              <span>
                Reposições: <strong className="font-mono">{resumo.reposicoesPendentes}</strong>
              </span>
              <span>
                Vencidos/≤90d:{' '}
                <strong className={`font-mono ${resumo.vencidos + resumo.criticos90d > 0 ? 'text-red-700' : 'text-zinc-900'}`}>
                  {resumo.vencidos + resumo.criticos90d}
                </strong>
              </span>
            </div>
            {canEdit && posicoesAtivas.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setFormLoteAberto((v) => !v);
                  setPreviaLote(null);
                }}
                className="px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer hover:bg-zinc-800"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                {formLoteAberto ? 'Fechar lançamento' : 'Lançar / Conferir Lote'}
              </button>
            )}
          </div>
        )}

        {canEdit && formLoteAberto && (
          <div className="panel-card !p-3 space-y-2.5 bg-zinc-50/70">
            <div className="font-bold text-zinc-900">
              Lançar / Conferir Lote no vão (2 passos)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Filtrar e escolher produto</span>
                <input
                  type="text"
                  value={loteBuscaProd}
                  onChange={(e) => setLoteBuscaProd(e.target.value)}
                  placeholder="Filtrar código ou descrição..."
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white text-xs"
                />
                <select
                  value={loteProdCodigo}
                  onChange={(e) => {
                    setLoteProdCodigo(e.target.value);
                    setLotesErp([]);
                    setPreviaLote(null);
                  }}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white text-xs"
                >
                  <option value="">Selecione o produto...</option>
                  {produtosFiltradosForm.map((p) => (
                    <option key={`opd-pr-${p.codigo}`} value={p.codigo}>
                      {p.codigo} — {p.descricao}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Vão de destino</span>
                <select
                  value={lotePosId}
                  onChange={(e) => {
                    setLotePosId(e.target.value);
                    setPreviaLote(null);
                  }}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono text-xs"
                >
                  {posicoesAtivas.map((p) => (
                    <option key={`opd-pos-${p.id}`} value={p.id}>
                      {p.codigo} ({p.papel === 'pulmao' ? 'Pulmão' : 'Picking'})
                    </option>
                  ))}
                </select>
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={!loteProdCodigo || carregandoErp}
                    onClick={() => void buscarLotesErp()}
                    className="px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 font-semibold text-zinc-800 disabled:opacity-40 cursor-pointer"
                  >
                    {carregandoErp ? 'Buscando ERP...' : 'Buscar lotes do ERP'}
                  </button>
                </div>
              </div>
            </div>

            {lotesErp.length > 0 && (
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-zinc-500 block">
                  Clique em um lote do ERP para preencher fabricação e validade sugerida:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {lotesErp.map((le) => (
                    <button
                      key={`opd-erp-${le.lote}`}
                      type="button"
                      onClick={() => {
                        setLoteNum(le.lote);
                        setLoteFab(le.dataFabricacao ?? '');
                        setLoteVal(le.dataValidadeSugerida ?? '');
                        setPreviaLote(null);
                      }}
                      className="px-2 py-1 max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-800 cursor-pointer"
                    >
                      #{le.lote}
                      {le.dataFabricacao ? ` · fab ${le.dataFabricacao}` : ''}
                      {le.dataValidadeSugerida ? ` · val ${le.dataValidadeSugerida}` : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Lote</span>
                <input
                  type="text"
                  value={loteNum}
                  onChange={(e) => {
                    setLoteNum(e.target.value);
                    setPreviaLote(null);
                  }}
                  placeholder="Ex.: 15885"
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Caixas</span>
                <input
                  type="number"
                  min={1}
                  value={loteCaixas}
                  onChange={(e) => {
                    setLoteCaixas(parseIntSafe(e.target.value, 1, 1));
                    setPreviaLote(null);
                  }}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Fabricação</span>
                <input
                  type="date"
                  value={loteFab}
                  onChange={(e) => {
                    setLoteFab(e.target.value);
                    setPreviaLote(null);
                  }}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Validade</span>
                <input
                  type="date"
                  value={loteVal}
                  onChange={(e) => {
                    setLoteVal(e.target.value);
                    setPreviaLote(null);
                  }}
                  className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                />
              </label>
            </div>

            {previaLote && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 space-y-1.5 text-amber-900">
                <div className="font-bold">Prévia pronta para confirmar</div>
                <div className="text-[11px]">
                  Lote <strong>#{String(previaLote.lote ?? loteNum)}</strong> ·{' '}
                  <strong>{String(previaLote.produtoCodigo ?? loteProdCodigo)}</strong> no vão{' '}
                  <strong>{String(previaLote.posicaoCodigo ?? '')}</strong> ({String(previaLote.caixas ?? loteCaixas)} cx).
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={salvandoLote}
                    onClick={() => setPreviaLote(null)}
                    className="px-2.5 py-1 min-h-[36px] max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white text-zinc-700 font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    disabled={salvandoLote}
                    onClick={() => void confirmarLote()}
                    className="px-3 py-1 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {salvandoLote ? 'Gravando...' : 'Confirmar gravação'}
                  </button>
                </div>
              </div>
            )}

            {!previaLote && (
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={salvandoLote}
                  onClick={() => setFormLoteAberto(false)}
                  className="px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-white text-zinc-600 font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={salvandoLote || !loteProdCodigo || !loteNum.trim() || !lotePosId}
                  onClick={() => void previsualizarLote()}
                  className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold disabled:opacity-40 cursor-pointer"
                >
                  {salvandoLote ? 'Validando...' : 'Pré-visualizar lançamento'}
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar produto, lote ou vão..."
              className="w-full pl-8 pr-3 py-2 border border-zinc-200 rounded-xl bg-white text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setAba('tarefas')}
              className={`px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[44px] rounded-lg border font-semibold cursor-pointer ${
                aba === 'tarefas'
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              Repor Picking ({dados?.tarefas.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setAba('lotes')}
              className={`px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[44px] rounded-lg border font-semibold cursor-pointer ${
                aba === 'lotes'
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              Lotes no galpão ({resumo?.totalLotes ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setAba('alertas')}
              className={`px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[44px] rounded-lg border font-semibold cursor-pointer ${
                aba === 'alertas'
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              Alertas FEFO ({totalAlertasVal})
            </button>
          </div>
        </div>

        {carregando && !dados ? (
          <div className="p-8 text-center text-zinc-500">Analisando lotes e validades...</div>
        ) : aba === 'tarefas' ? (
          tarefasFiltradas.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-center text-zinc-500">
              Nenhuma violação FEFO nem reposição Pulmão → Picking pendente.
              <div className="text-[11px] mt-1">
                Cadastre os lotes nos vãos ou dê entrada a partir de &quot;OPs chegando&quot;.
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {tarefasFiltradas.map((t) => (
                <div
                  key={`${t.loteId}-${t.destinoPosicaoId}`}
                  className="rounded-xl border border-zinc-200 bg-white p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge variante={t.tipo === 'violacao_fefo' ? 'critico' : 'aguardando'}>
                          {t.tipo === 'violacao_fefo' ? 'FEFO' : 'Reposição'}
                        </StatusBadge>
                        {ehLoteErpReal(t.lote) && onAbrirLoteErp ? (
                          <button
                            type="button"
                            onClick={() => onAbrirLoteErp(t.lote)}
                            className="font-mono font-bold text-zinc-900 underline hover:text-zinc-600 cursor-pointer"
                            title="Ver detalhes do lote no ERP"
                          >
                            Lote #{t.lote}
                          </button>
                        ) : (
                          <span className="font-mono font-bold text-zinc-900">Lote #{t.lote}</span>
                        )}
                        <span className="font-mono text-[11px] text-zinc-500">
                          Val. {formatarDataBr(t.dataValidade)}
                        </span>
                        {ehLoteErpReal(t.lote) && onAbrirLoteErp && (
                          <button
                            type="button"
                            onClick={() => onAbrirLoteErp(t.lote)}
                            className="px-2 py-0.5 max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-semibold text-zinc-700 cursor-pointer"
                          >
                            Ver lote
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onAbrirFichaProduto
                            ? onAbrirFichaProduto(t.produtoCodigo)
                            : onAbrirProdutoCodigo(t.produtoCodigo)
                        }
                        className="text-left hover:underline cursor-pointer block max-w-full"
                      >
                        <span className="font-mono font-semibold text-zinc-800">{t.produtoCodigo}</span>{' '}
                        <span className="text-zinc-600">{t.produtoDescricao}</span>
                      </button>
                      <p className="text-[11px] text-zinc-500">{t.motivo}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => onAbrirPosicaoId(t.origemPosicaoId)}
                        className="px-2 py-0.5 max-sm:min-h-[44px] rounded bg-zinc-100 border border-zinc-200 font-bold text-zinc-800 hover:bg-zinc-200 cursor-pointer"
                      >
                        Pulmão {t.origemPosicaoCodigo}
                      </button>
                      <ArrowRight className="h-3 w-3 text-zinc-400" />
                      <button
                        type="button"
                        onClick={() => onAbrirPosicaoId(t.destinoPosicaoId)}
                        className="px-2 py-0.5 max-sm:min-h-[44px] rounded bg-emerald-50 border border-emerald-200 font-bold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                      >
                        Picking {t.destinoPosicaoCodigo}
                      </button>
                      <span className="text-zinc-500">({t.caixasDisponiveis} cx disp.)</span>
                    </div>

                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={t.caixasDisponiveis}
                          value={qtdMover[t.loteId] ?? t.caixasSugeridas}
                          onChange={(e) =>
                            setQtdMover((m) => ({
                              ...m,
                              [t.loteId]: parseIntSafe(
                                e.target.value,
                                1,
                                1,
                                Math.max(1, numFinito(t.caixasDisponiveis, 1)),
                              ),
                            }))
                          }
                          aria-label={`Caixas para mover do lote ${t.lote}`}
                          className="w-16 px-2 py-1.5 border border-zinc-200 rounded-lg font-mono text-xs bg-white"
                        />
                        <button
                          type="button"
                          disabled={movendoId !== null}
                          onClick={() =>
                            moverParaPicking(t.loteId, t.destinoPosicaoId, t.caixasDisponiveis)
                          }
                          className="px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          {movendoId === t.loteId ? 'Movendo...' : 'Mover p/ Picking'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : lotesFiltrados.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-center text-zinc-500">
            Nenhum lote encontrado neste filtro.
          </div>
        ) : (
          <div className="space-y-2">
            {lotesFiltrados.map((l) => {
              const statusVal = classificarStatusValidade(
                l.statusValidade,
                l.diasParaVencer,
                l.dataValidade,
              );
              return (
              <div
                key={l.id}
                className="rounded-xl border border-zinc-200 bg-white p-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ehLoteErpReal(l.lote) && onAbrirLoteErp ? (
                      <button
                        type="button"
                        onClick={() => onAbrirLoteErp(l.lote)}
                        className="font-mono font-bold text-zinc-900 underline hover:text-zinc-600 cursor-pointer"
                        title="Ver detalhes do lote no ERP"
                      >
                        Lote #{l.lote}
                      </button>
                    ) : (
                      <span className="font-mono font-bold text-zinc-900">Lote #{l.lote}</span>
                    )}
                    <StatusBadge variante={statusVal.variante}>{statusVal.label}</StatusBadge>
                    <button
                      type="button"
                      onClick={() => onAbrirPosicaoId(l.posicaoId)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 max-sm:min-h-[44px] rounded bg-zinc-100 border border-zinc-200 font-mono text-[11px] font-bold text-zinc-800 hover:bg-zinc-200 cursor-pointer"
                    >
                      <MapPin className="h-2.5 w-2.5" />
                      {l.posicaoCodigo} ({l.papel === 'pulmao' ? 'Pulmão' : 'Pick'})
                    </button>
                    {ehLoteErpReal(l.lote) && onAbrirLoteErp && (
                      <button
                        type="button"
                        onClick={() => onAbrirLoteErp(l.lote)}
                        className="px-2 py-0.5 max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-semibold text-zinc-700 cursor-pointer"
                      >
                        Ver lote
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAbrirFichaProduto
                        ? onAbrirFichaProduto(l.produtoCodigo)
                        : onAbrirProdutoCodigo(l.produtoCodigo)
                    }
                    className="text-left hover:underline cursor-pointer block max-w-full truncate"
                  >
                    <span className="font-mono font-semibold text-zinc-800">{l.produtoCodigo}</span>{' '}
                    <span className="text-zinc-600">{l.produtoDescricao}</span>
                  </button>
                </div>
                <div className="text-right font-mono shrink-0">
                  <div className="font-bold text-zinc-900">{l.caixas} cx</div>
                  <div className="text-[11px] text-zinc-500">
                    Val. {formatarDataBr(l.dataValidade)}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </Drawer>
  );
}
