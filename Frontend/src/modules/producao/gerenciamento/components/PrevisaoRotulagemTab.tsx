import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Download,
  Layers,
  Package,
  Printer,
  RefreshCw,
  Search,
  Target,
  Zap,
} from 'lucide-react';
import { apiFetch, apiJson } from '../../../geral/lib/http';
import {
  BotaoAcao,
  ReportHeader,
  ReportTabs,
  TabelaPainel,
} from '../../../geral/components/ui/ReportKit';
import { rotuloLinhaProducao, sublinhasSobPrincipal } from '../../lib/linhasProducao';
import { rotuloLinha, type LinhaBase } from '../../../geral/lib/linhas';
import {
  exportarPrevisaoRotulagemXlsx,
  filtrarPrevisaoRotulagem,
  formatarDataBr,
  imprimirPrevisaoRotulagem,
  inferirFamiliaProduto,
  ordenarPrevisaoRotulagem,
  type CampoOrdenacaoPrevisao,
  type DirecaoOrdenacao,
  type ItemPrevisaoRotulagem,
  type SegmentoPrevisao,
  type StatusRotulagem,
} from './lib/previsaoRotulagem';

interface TabOption {
  id: string;
  name: string;
  sub?: boolean;
}

interface SortIconProps {
  field: string;
  activeField: string | null;
  activeDir: DirecaoOrdenacao;
}

interface PrevisaoRotulagemTabProps {
  configs: LinhaBase[];
  tabOptions?: TabOption[];
  bases?: string[];
  SortIcon?: React.ComponentType<SortIconProps>;
  reloadKey?: number;
  onShowDetails: (code: string) => void;
  podeEditar: boolean;
}

const PERIODOS_RAPIDOS = [30, 60, 90] as const;

const OPCOES_ROTULAGEM: Array<{ valor: StatusRotulagem; rotulo: string; bool: boolean | null }> = [
  { valor: 'a_definir', rotulo: 'A definir', bool: null },
  { valor: 'manual', rotulo: 'Manual', bool: true },
  { valor: 'maquina', rotulo: 'Máquina', bool: false },
];

const OPCOES_ORDENACAO: Array<{
  valor: string;
  rotulo: string;
  campo: CampoOrdenacaoPrevisao;
  dir: DirecaoOrdenacao;
}> = [
  { valor: 'duracaoMesesProjetada:asc', rotulo: 'Menor duração → maior', campo: 'duracaoMesesProjetada', dir: 'asc' },
  { valor: 'duracaoMesesProjetada:desc', rotulo: 'Maior duração → menor', campo: 'duracaoMesesProjetada', dir: 'desc' },
  { valor: 'quantidadePrevistaUn:desc', rotulo: 'Maior previsão → menor', campo: 'quantidadePrevistaUn', dir: 'desc' },
  { valor: 'quantidadePrevistaUn:asc', rotulo: 'Menor previsão → maior', campo: 'quantidadePrevistaUn', dir: 'asc' },
  { valor: 'estoqueFuturoProjetado:asc', rotulo: 'Menor EFP → maior', campo: 'estoqueFuturoProjetado', dir: 'asc' },
  { valor: 'estoqueFuturoProjetado:desc', rotulo: 'Maior EFP → menor', campo: 'estoqueFuturoProjetado', dir: 'desc' },
  { valor: 'mediaVendas:desc', rotulo: 'Maior média/mês → menor', campo: 'mediaVendas', dir: 'desc' },
  { valor: 'descricao:asc', rotulo: 'Produto A → Z', campo: 'descricao', dir: 'asc' },
  { valor: 'codigo:asc', rotulo: 'Código A → Z', campo: 'codigo', dir: 'asc' },
];

const ROTULOS_SEGMENTOS: Record<SegmentoPrevisao, string> = {
  needed: 'Tudo p/ Produzir',
  normal: 'Linha Normal',
  kit_mixed: 'Venda + Kit (Misto)',
  kit_only: 'Somente em Kits',
  programadas: 'Programadas',
  fixas: 'Fixas / Metas',
};

function classeBadgeStatus(status: string): string {
  if (status === 'critico') return 'bg-red-50 text-red-700 border border-red-200';
  if (status === 'ordem') return 'bg-amber-50 text-amber-700 border border-amber-200';
  return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
}

function classeBarraDuracao(status: string): string {
  if (status === 'critico') return 'bg-red-500';
  if (status === 'ordem') return 'bg-amber-500';
  return 'bg-emerald-500';
}

function porcentagemBarra(duracaoMeses: number, estoqueIdealMeses: number): number {
  const ideal = estoqueIdealMeses > 0 ? estoqueIdealMeses : 1;
  return Math.min(100, Math.max(5, (Math.max(0, duracaoMeses) / ideal) * 100));
}

function SortIconFallback({ field, activeField, activeDir }: SortIconProps) {
  if (activeField !== field) {
    return <ArrowUpDown size={12} style={{ opacity: 0.3, marginLeft: 4 }} />;
  }
  if (activeDir === 'asc') {
    return <ArrowUp size={12} style={{ opacity: 0.7, marginLeft: 4 }} />;
  }
  return <ArrowDown size={12} style={{ opacity: 0.7, marginLeft: 4 }} />;
}

export function PrevisaoRotulagemTab({
  configs,
  tabOptions,
  bases = [],
  SortIcon,
  reloadKey = 0,
  onShowDetails,
  podeEditar,
}: PrevisaoRotulagemTabProps) {
  const IconeOrdenacao = SortIcon ?? SortIconFallback;

  const [dias, setDias] = useState<number>(30);
  const [diasInput, setDiasInput] = useState<string>('30');
  const [de, setDe] = useState<string>('');
  const [ate, setAte] = useState<string>('');
  const [itens, setItens] = useState<ItemPrevisaoRotulagem[]>([]);

  const [segmento, setSegmento] = useState<SegmentoPrevisao>('needed');
  const [abaRotulagem, setAbaRotulagem] = useState<'ALL' | StatusRotulagem>('ALL');
  const [linhaFiltro, setLinhaFiltro] = useState<string>('ALL');
  const [statusAlerta, setStatusAlerta] = useState<string>('ALL');
  const [baseFiltro, setBaseFiltro] = useState<string>('ALL');
  const [familiaFiltro, setFamiliaFiltro] = useState<string>('ALL');
  const [ocultarAgendados, setOcultarAgendados] = useState<boolean>(false);
  const [busca, setBusca] = useState<string>('');

  const [sortField, setSortField] = useState<CampoOrdenacaoPrevisao>('duracaoMesesProjetada');
  const [sortDir, setSortDir] = useState<DirecaoOrdenacao>('asc');

  const [carregando, setCarregando] = useState<boolean>(false);
  const [erro, setErro] = useState<string>('');
  const [salvandoCodigo, setSalvandoCodigo] = useState<string | null>(null);

  const carregarPrevisao = useCallback(async (periodoDias: number) => {
    setCarregando(true);
    setErro('');
    try {
      const res = await apiFetch(`/producao/previsao-rotulagem?dias=${periodoDias}`);
      const dados = await res.json();
      if (!res.ok) {
        throw new Error(dados?.error || 'Erro ao carregar previsão de produção.');
      }
      setItens(Array.isArray(dados.items) ? dados.items : []);
      setDe(dados.de || '');
      setAte(dados.ate || '');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar a previsão.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregarPrevisao(dias);
  }, [dias, reloadKey, carregarPrevisao]);

  const selecionarPeriodo = (novoDias: number) => {
    const limitado = Math.max(1, Math.min(365, Math.round(novoDias)));
    setDiasInput(String(limitado));
    if (limitado !== dias) {
      setDias(limitado);
    } else {
      carregarPrevisao(limitado);
    }
  };

  const aplicarPeriodoCustomizado = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(diasInput);
    if (!Number.isFinite(num) || num < 1 || num > 365) {
      setErro('Informe um horizonte válido entre 1 e 365 dias.');
      return;
    }
    selecionarPeriodo(num);
  };

  const alterarRotulagem = async (item: ItemPrevisaoRotulagem, novoValor: boolean | null) => {
    if (!podeEditar || salvandoCodigo === item.codigo) return;
    if (item.rotulagemManual === novoValor) return;

    const statusAnterior = item.rotulagemStatus;
    const valorAnterior = item.rotulagemManual;
    const novoStatus: StatusRotulagem =
      novoValor === true ? 'manual' : novoValor === false ? 'maquina' : 'a_definir';

    setErro('');
    setSalvandoCodigo(item.codigo);
    setItens((prev) =>
      prev.map((p) =>
        p.codigo === item.codigo
          ? { ...p, rotulagemManual: novoValor, rotulagemStatus: novoStatus }
          : p,
      ),
    );

    try {
      await apiJson('/producao/produtos/rotulagem-manual?confirmar=true', {
        method: 'POST',
        body: JSON.stringify({
          codigo: item.codigo,
          rotulagemManual: novoValor,
        }),
      });
    } catch (e) {
      setItens((prev) =>
        prev.map((p) =>
          p.codigo === item.codigo
            ? { ...p, rotulagemManual: valorAnterior, rotulagemStatus: statusAnterior }
            : p,
        ),
      );
      setErro(e instanceof Error ? e.message : 'Erro ao salvar classificação de rotulagem.');
    } finally {
      setSalvandoCodigo(null);
    }
  };

  const abasLinhas = useMemo<TabOption[]>(() => {
    if (tabOptions && tabOptions.length > 0) return tabOptions;
    const visiveis = sublinhasSobPrincipal(configs.filter((c: any) => c?.visivel !== 0));
    return [
      { id: 'ALL', name: 'Todos' },
      ...visiveis.map((c: any) => ({
        id: String(c.linha_prefix),
        name: String(c.nome_linha || c.linha_prefix),
        sub: rotuloLinha(configs, String(c.linha_prefix)).includes(' › '),
      })),
    ];
  }, [tabOptions, configs]);

  const opcoesBases = useMemo(() => {
    if (bases && bases.length > 0) return bases;
    const set = new Set<string>();
    for (const it of itens) {
      const b = (it.base ?? '').trim();
      if (b) set.add(b);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [bases, itens]);

  const familiasDisponiveis = useMemo(() => {
    const set = new Set<string>();
    for (const it of itens) {
      if (it.regime === 'fixas') {
        set.add(inferirFamiliaProduto(it));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [itens]);

  const contagensSegmentos = useMemo(() => {
    let needed = 0;
    let normal = 0;
    let kitMixed = 0;
    let kitOnly = 0;
    let programadas = 0;
    let fixas = 0;

    for (const it of itens) {
      if (it.precisaNoPeriodo) needed += 1;
      if (it.regime === 'normal') normal += 1;
      else if (it.regime === 'kit_mixed') kitMixed += 1;
      else if (it.regime === 'kit_only') kitOnly += 1;
      else if (it.regime === 'programadas') programadas += 1;
      else if (it.regime === 'fixas') fixas += 1;
    }

    return { needed, normal, kitMixed, kitOnly, programadas, fixas };
  }, [itens]);

  const baseFiltradaSemStatusRotulagem = useMemo(
    () =>
      filtrarPrevisaoRotulagem(itens, {
        segmento,
        status: 'ALL',
        linha: linhaFiltro,
        configs,
        statusAlerta,
        base: baseFiltro,
        familia: familiaFiltro,
        ocultarAgendados,
        busca,
      }),
    [
      itens,
      segmento,
      linhaFiltro,
      configs,
      statusAlerta,
      baseFiltro,
      familiaFiltro,
      ocultarAgendados,
      busca,
    ],
  );

  const contagensRotulagem = useMemo(() => {
    let total = 0;
    let aDefinir = 0;
    let manual = 0;
    let maquina = 0;
    for (const it of baseFiltradaSemStatusRotulagem) {
      total += 1;
      if (it.rotulagemStatus === 'manual') manual += 1;
      else if (it.rotulagemStatus === 'maquina') maquina += 1;
      else aDefinir += 1;
    }
    return { total, aDefinir, manual, maquina };
  }, [baseFiltradaSemStatusRotulagem]);

  const filtrados = useMemo(() => {
    const comStatus = filtrarPrevisaoRotulagem(baseFiltradaSemStatusRotulagem, {
      status: abaRotulagem,
    });
    return ordenarPrevisaoRotulagem(comStatus, sortField, sortDir);
  }, [baseFiltradaSemStatusRotulagem, abaRotulagem, sortField, sortDir]);

  const unidadesFiltradas = useMemo(
    () => filtrados.reduce((acc, it) => acc + (Number(it.quantidadePrevistaUn) || 0), 0),
    [filtrados],
  );

  const toggleSortColuna = (campo: CampoOrdenacaoPrevisao, padraoDir: DirecaoOrdenacao = 'asc') => {
    if (sortField === campo) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(campo);
      setSortDir(padraoDir);
    }
  };

  const valorSelectOrdenacao = `${sortField}:${sortDir}`;
  const temOpcaoOrdenacaoExata = OPCOES_ORDENACAO.some((o) => o.valor === valorSelectOrdenacao);

  const rotuloFiltroAtivo = useMemo(() => {
    const partes: string[] = [ROTULOS_SEGMENTOS[segmento]];
    if (linhaFiltro !== 'ALL') {
      partes.push(abasLinhas.find((o) => o.id === linhaFiltro)?.name || linhaFiltro);
    }
    if (abaRotulagem !== 'ALL') {
      partes.push(OPCOES_ROTULAGEM.find((o) => o.valor === abaRotulagem)?.rotulo || abaRotulagem);
    }
    if (statusAlerta !== 'ALL') {
      partes.push(statusAlerta);
    }
    if (baseFiltro !== 'ALL') {
      partes.push(baseFiltro === 'HAS_BASE' ? 'Com Base' : baseFiltro === 'NO_BASE' ? 'Sem Base' : baseFiltro);
    }
    if (busca.trim()) partes.push(`"${busca.trim()}"`);
    return partes.join(' · ');
  }, [segmento, linhaFiltro, abasLinhas, abaRotulagem, statusAlerta, baseFiltro, busca]);

  return (
    <div className="space-y-3 text-left">
      <ReportHeader
        titulo="Previsão de Produção e Rotulagem"
        subtitulo={
          de && ate
            ? `Produtos que entram em Abrir Ordem / Produzir em até ${dias} dias (${formatarDataBr(de)} a ${formatarDataBr(ate)}) · ${filtrados.length} produto(s) · ${unidadesFiltradas.toLocaleString('pt-BR')} un`
            : `Horizonte de previsão: ${dias} dias · ${filtrados.length} produto(s)`
        }
        acoes={
          <div className="flex flex-wrap items-center gap-1.5">
            <BotaoAcao
              onClick={() => exportarPrevisaoRotulagemXlsx(filtrados, dias)}
              disabled={filtrados.length === 0}
              className="max-md:min-h-11"
              title="Exportar lista filtrada para Excel"
            >
              <Download size={13} />
              Excel
            </BotaoAcao>
            <BotaoAcao
              primario
              onClick={() =>
                imprimirPrevisaoRotulagem(filtrados, {
                  dias,
                  de,
                  ate,
                  filtroLabel: rotuloFiltroAtivo,
                })
              }
              disabled={filtrados.length === 0}
              className="max-md:min-h-11"
              title="Imprimir ou salvar em PDF para a equipe de rotulagem"
            >
              <Printer size={13} />
              Imprimir / PDF
            </BotaoAcao>
          </div>
        }
      />

      {/* Seletor de horizonte de previsão (30, 60, 90 ou N dias) */}
      <div className="panel-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-700 mr-1">
            <Calendar size={14} className="text-zinc-500" />
            Horizonte de previsão:
          </span>
          {PERIODOS_RAPIDOS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => selecionarPeriodo(d)}
              className={`px-3 py-1.5 max-md:min-h-11 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                dias === d
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              {d} dias
            </button>
          ))}
        </div>

        <form onSubmit={aplicarPeriodoCustomizado} className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1.5 text-xs text-zinc-600">
            <span>Outro prazo:</span>
            <input
              type="number"
              min={1}
              max={365}
              value={diasInput}
              onChange={(e) => setDiasInput(e.target.value)}
              className="w-20 px-2 py-1 max-md:min-h-11 border border-zinc-200 rounded-lg text-xs font-bold text-zinc-900 bg-white text-right"
              aria-label="Horizonte em dias"
            />
            <span>dias</span>
          </label>
          <button
            type="submit"
            disabled={carregando}
            className="px-3 py-1 max-md:min-h-11 rounded-lg text-xs font-bold border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100 cursor-pointer disabled:opacity-50"
          >
            Aplicar
          </button>
          <button
            type="button"
            disabled={carregando}
            onClick={() => carregarPrevisao(dias)}
            className="inline-flex items-center gap-1 px-2.5 py-1 max-md:min-h-11 rounded-lg text-xs font-semibold border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 cursor-pointer disabled:opacity-50"
            title="Atualizar previsão"
          >
            <RefreshCw size={13} className={carregando ? 'animate-spin' : ''} />
          </button>
        </form>
      </div>

      {/* Segmented Control de Categorias / Regimes (espelhado de Demandas de Produção) */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-100 p-1.5 rounded-xl border border-zinc-200">
        <div className="inline-flex rounded-lg p-0.5 bg-zinc-200/60 text-xs font-semibold flex-wrap gap-0.5">
          <button
            type="button"
            onClick={() => setSegmento('needed')}
            className={`px-3 py-1.5 max-md:min-h-11 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
              segmento === 'needed'
                ? 'bg-white text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Zap size={14} className={segmento === 'needed' ? 'text-amber-600' : ''} />
            <span>Tudo p/ Produzir ({dias}d)</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-100 text-zinc-700 font-mono">
              {contagensSegmentos.needed}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSegmento('normal')}
            className={`px-3 py-1.5 max-md:min-h-11 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
              segmento === 'normal'
                ? 'bg-white text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Layers size={14} />
            <span>Linha Normal</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-100 text-zinc-700 font-mono">
              {contagensSegmentos.normal}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSegmento('kit_mixed')}
            className={`px-3 py-1.5 max-md:min-h-11 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
              segmento === 'kit_mixed'
                ? 'bg-white text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Package size={14} className={segmento === 'kit_mixed' ? 'text-sky-600' : ''} />
            <span>Venda + Kit (Misto)</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-100 text-zinc-700 font-mono">
              {contagensSegmentos.kitMixed}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSegmento('kit_only')}
            className={`px-3 py-1.5 max-md:min-h-11 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
              segmento === 'kit_only'
                ? 'bg-white text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Package size={14} className={segmento === 'kit_only' ? 'text-violet-600' : ''} />
            <span>Somente em Kits</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-100 text-zinc-700 font-mono">
              {contagensSegmentos.kitOnly}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSegmento('programadas')}
            className={`px-3 py-1.5 max-md:min-h-11 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
              segmento === 'programadas'
                ? 'bg-white text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Calendar size={14} />
            <span>Programadas</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-100 text-zinc-700 font-mono">
              {contagensSegmentos.programadas}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSegmento('fixas')}
            className={`px-3 py-1.5 max-md:min-h-11 rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
              segmento === 'fixas'
                ? 'bg-white text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Target size={14} />
            <span>Fixas / Metas</span>
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-100 text-zinc-700 font-mono">
              {contagensSegmentos.fixas}
            </span>
          </button>
        </div>
      </div>

      {/* Abas de Linhas de Produtos */}
      <div className="tabs-container">
        {abasLinhas.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`tab-btn shrink-0 ${linhaFiltro === opt.id ? 'active' : ''}`}
            style={opt.sub ? { marginLeft: '0.75rem', fontWeight: 500 } : undefined}
            onClick={() => setLinhaFiltro(opt.id)}
          >
            {opt.name}
          </button>
        ))}
      </div>

      {/* Filtro rápido por tipo de rotulagem */}
      <ReportTabs
        ativa={abaRotulagem}
        onChange={(id) => setAbaRotulagem(id as 'ALL' | StatusRotulagem)}
        abas={[
          { id: 'ALL', label: 'Todos', contagem: contagensRotulagem.total },
          { id: 'a_definir', label: 'A definir', contagem: contagensRotulagem.aDefinir },
          { id: 'manual', label: 'Manual', contagem: contagensRotulagem.manual },
          { id: 'maquina', label: 'Máquina', contagem: contagensRotulagem.maquina },
        ]}
      />

      {erro && (
        <div className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold">
          {erro}
        </div>
      )}

      {/* Toolbar de busca, filtros e ordenação */}
      <div className="panel-card p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="search-input-wrapper flex-1 min-w-[200px]">
          <Search size={16} className="search-icon" />
          <input
            type="text"
            placeholder="Buscar por código (REF) ou descrição..."
            className="search-input"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {segmento === 'fixas' && (
            <select
              className="select-filter max-md:min-h-11"
              value={familiaFiltro}
              onChange={(e) => setFamiliaFiltro(e.target.value)}
              aria-label="Filtrar por família"
            >
              <option value="ALL">Todas as Famílias</option>
              {familiasDisponiveis.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          )}

          <select
            className="select-filter max-md:min-h-11"
            value={statusAlerta}
            onChange={(e) => setStatusAlerta(e.target.value)}
            aria-label="Filtrar por alerta"
          >
            <option value="ALL">Todos os Alertas</option>
            <option value="critico">Crítico: Produzir</option>
            <option value="ordem">Abrir Ordem</option>
            <option value="saudavel">Estoque OK</option>
            <option value="abundante">Abundante</option>
            <option value="ERR_NO_FORMULA">Sem Formulação</option>
            <option value="ERR_MISSING_MATS">Falta Insumos</option>
          </select>

          <select
            className="select-filter max-md:min-h-11"
            value={baseFiltro}
            onChange={(e) => setBaseFiltro(e.target.value)}
            aria-label="Filtrar por base"
          >
            <option value="ALL">Qualquer Base</option>
            <option value="HAS_BASE">Com Base Relacionada</option>
            <option value="NO_BASE">Sem Base</option>
            {opcoesBases.map((baseNome) => (
              <option key={baseNome} value={baseNome}>
                {baseNome}
              </option>
            ))}
          </select>

          <select
            className="select-filter max-md:min-h-11"
            value={temOpcaoOrdenacaoExata ? valorSelectOrdenacao : 'custom'}
            onChange={(e) => {
              const found = OPCOES_ORDENACAO.find((o) => o.valor === e.target.value);
              if (found) {
                setSortField(found.campo);
                setSortDir(found.dir);
              }
            }}
            aria-label="Ordenar lista"
          >
            {OPCOES_ORDENACAO.map((op) => (
              <option key={op.valor} value={op.valor}>
                Ordenar: {op.rotulo}
              </option>
            ))}
            {!temOpcaoOrdenacaoExata && (
              <option value="custom">
                Ordenação da coluna ({sortDir === 'desc' ? 'maior → menor' : 'menor → maior'})
              </option>
            )}
          </select>

          <label
            className="toolbar-checkbox-wrapper select-none cursor-pointer flex items-center gap-1.5 text-[11px] font-semibold text-zinc-700"
            title="Ocultar produtos que já estão na Fila ou no Planejamento"
          >
            <input
              type="checkbox"
              checked={ocultarAgendados}
              onChange={(e) => setOcultarAgendados(e.target.checked)}
            />
            <span>Ocultar já Agendados / Fila</span>
          </label>
        </div>
      </div>

      {carregando ? (
        <div className="panel-card p-8 text-center text-xs text-zinc-500">
          Calculando previsão para os próximos {dias} dias...
        </div>
      ) : filtrados.length === 0 ? (
        <div className="panel-card p-8 text-center text-xs text-zinc-500">
          Nenhum produto encontrado para os filtros selecionados.
        </div>
      ) : (
        <>
          {/* Desktop: tabela espelhada em Demandas de Produção */}
          <div className="hidden md:block">
            <TabelaPainel>
              <thead>
                <tr>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors"
                    onClick={() => toggleSortColuna('codigo', 'asc')}
                  >
                    <div className="flex items-center gap-1">
                      REF
                      <IconeOrdenacao field="codigo" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors"
                    onClick={() => toggleSortColuna('descricao', 'asc')}
                  >
                    <div className="flex items-center gap-1">
                      Descrição / Linha
                      <IconeOrdenacao field="descricao" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors"
                    style={{ textAlign: 'right' }}
                    onClick={() => toggleSortColuna('estoqueFuturoProjetado', 'asc')}
                    title={`EFP projetado em ${dias} dias = (Estoque + Produção − Pedidos) − consumo do período`}
                  >
                    <div className="flex items-center justify-end gap-1">
                      EFP ({dias}d)
                      <IconeOrdenacao field="estoqueFuturoProjetado" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors min-w-[155px]"
                    onClick={() => toggleSortColuna('duracaoMesesProjetada', 'asc')}
                    title={`Duração projetada em ${dias} dias comparada ao estoque ideal do produto`}
                  >
                    <div className="flex items-center gap-1">
                      Duração ({dias}d)
                      <IconeOrdenacao field="duracaoMesesProjetada" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors"
                    onClick={() => toggleSortColuna('statusProjetado', 'asc')}
                  >
                    <div className="flex items-center gap-1">
                      Status
                      <IconeOrdenacao field="statusProjetado" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors"
                    style={{ textAlign: 'right' }}
                    onClick={() => toggleSortColuna('quantidadePrevistaUn', 'desc')}
                    title="Quantidade sugerida para atingir o estoque ideal do produto"
                  >
                    <div className="flex items-center justify-end gap-1">
                      Sug. Prod.
                      <IconeOrdenacao field="quantidadePrevistaUn" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                  <th
                    className="cursor-pointer select-none hover:bg-zinc-100 transition-colors"
                    style={{ textAlign: 'right' }}
                    onClick={() => toggleSortColuna('rotulagemStatus', 'asc')}
                  >
                    <div className="flex items-center justify-end gap-1">
                      Rotulagem
                      <IconeOrdenacao field="rotulagemStatus" activeField={sortField} activeDir={sortDir} />
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((item) => {
                  const busy = salvandoCodigo === item.codigo;
                  const labelLinha = rotuloLinhaProducao(configs, item.linhaPrefix, item.nomeLinha);
                  const pct = porcentagemBarra(item.duracaoMesesProjetada, item.estoqueIdealMeses);
                  return (
                    <tr key={item.codigo}>
                      <td className="font-mono font-bold text-zinc-700 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onShowDetails(item.codigo)}
                          className="hover:underline text-left font-bold text-zinc-900 cursor-pointer bg-transparent border-none p-0"
                        >
                          {item.codigo}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => onShowDetails(item.codigo)}
                          className="font-bold text-zinc-900 hover:underline text-left cursor-pointer bg-transparent border-none p-0 block"
                        >
                          {item.descricao}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-zinc-500">
                          <span className="px-1.5 py-0.2 rounded bg-zinc-100 text-zinc-700 border border-zinc-200 font-medium">
                            {labelLinha || item.linhaPrefix}
                          </span>
                          {item.base && (
                            <span className="px-1.5 py-0.2 rounded bg-zinc-50 text-zinc-600 border border-zinc-200">
                              Base: {item.base}
                            </span>
                          )}
                          {item.naFila && (
                            <span className="px-1.5 py-0.2 rounded bg-zinc-900 text-white text-[10px] font-bold">
                              Na Fila
                            </span>
                          )}
                          {item.planejadoSemana && (
                            <span className="px-1.5 py-0.2 rounded bg-zinc-700 text-white text-[10px] font-bold">
                              Planejado
                            </span>
                          )}
                          {!item.hasFormulation && (
                            <span className="px-1.5 py-0.2 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">
                              Sem Fórmula
                            </span>
                          )}
                          {item.missingIngredients.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">
                              <AlertTriangle size={10} />
                              Falta Insumos ({item.missingIngredients.length})
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }} className="font-mono text-xs whitespace-nowrap">
                        <span className={`font-bold ${item.estoqueFuturoProjetado < 0 ? 'text-red-600' : 'text-zinc-900'}`}>
                          {item.estoqueFuturoProjetado.toLocaleString('pt-BR')}
                        </span>
                        <span className="block text-[10px] text-zinc-500">
                          Hoje: {item.estoqueFuturo.toLocaleString('pt-BR')} (Est {item.estoque.toLocaleString('pt-BR')} · Prod {item.emProducao.toLocaleString('pt-BR')} · Ped {item.pedidosAberto.toLocaleString('pt-BR')})
                        </span>
                      </td>
                      <td>
                        {item.duracaoDias !== null ? (
                          <div className="flex flex-col gap-1 min-w-[140px]">
                            <div className="flex justify-between font-semibold font-mono text-zinc-700 text-[10px]">
                              <span>{item.duracaoMesesProjetada.toFixed(1)}m</span>
                              <span>{Math.round(item.duracaoDias)}d</span>
                            </div>
                            <div className="h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${classeBarraDuracao(item.statusProjetado)}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="flex justify-between gap-2 text-[10px] text-zinc-400 font-mono whitespace-nowrap">
                              <span>Vendas: {item.demandaAjustada.toFixed(1)}/m</span>
                              <span>Hoje: {item.duracaoMesesAtual.toFixed(1)}m</span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-zinc-400 font-mono">Sem consumo</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${classeBadgeStatus(item.statusProjetado)}`}
                        >
                          {item.statusLabelProjetado}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }} className="whitespace-nowrap">
                        <div className="font-mono font-bold text-zinc-900">
                          {item.quantidadePrevistaUn.toLocaleString('pt-BR')}{' '}
                          <span className="text-[10px] font-normal text-zinc-500">un</span>
                        </div>
                        <div className="text-[10px] text-zinc-400 font-mono">
                          Obj: {item.estoqueIdealMeses}m ({item.estoqueIdealQtd.toLocaleString('pt-BR')})
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
                          {OPCOES_ROTULAGEM.map((op) => {
                            const ativo = item.rotulagemStatus === op.valor;
                            const classeAtivo =
                              op.valor === 'manual'
                                ? 'bg-amber-600 text-white'
                                : op.valor === 'maquina'
                                  ? 'bg-zinc-900 text-white'
                                  : 'bg-white text-zinc-800 shadow-2xs';
                            return (
                              <button
                                key={op.valor}
                                type="button"
                                disabled={!podeEditar || busy}
                                onClick={() => alterarRotulagem(item, op.bool)}
                                className={`px-2 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                                  ativo ? classeAtivo : 'text-zinc-500 hover:text-zinc-900'
                                }`}
                              >
                                {op.rotulo}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TabelaPainel>
          </div>

          {/* Mobile: cartões sem rolagem horizontal */}
          <div className="md:hidden space-y-2">
            {filtrados.map((item) => {
              const busy = salvandoCodigo === item.codigo;
              const labelLinha = rotuloLinhaProducao(configs, item.linhaPrefix, item.nomeLinha);
              const pct = porcentagemBarra(item.duracaoMesesProjetada, item.estoqueIdealMeses);
              return (
                <div key={item.codigo} className="panel-card p-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onShowDetails(item.codigo)}
                      className="font-bold text-xs text-zinc-900 text-left hover:underline bg-transparent border-none p-0 leading-snug"
                    >
                      {item.descricao}
                    </button>
                    <span className="font-mono text-[11px] bg-zinc-100 text-zinc-700 px-1.5 py-0.5 rounded shrink-0">
                      {item.codigo}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                      {labelLinha || item.linhaPrefix}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${classeBadgeStatus(item.statusProjetado)}`}
                    >
                      {item.statusLabelProjetado}
                    </span>
                    {item.naFila && (
                      <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-bold">
                        Na Fila
                      </span>
                    )}
                    {item.planejadoSemana && (
                      <span className="px-1.5 py-0.5 rounded bg-zinc-700 text-white text-[10px] font-bold">
                        Planejado
                      </span>
                    )}
                  </div>

                  {item.duracaoDias !== null && (
                    <div className="space-y-1 bg-zinc-50 rounded-lg p-2 border border-zinc-200/70">
                      <div className="flex justify-between font-mono text-[11px] font-semibold text-zinc-700">
                        <span>Em {dias}d: {item.duracaoMesesProjetada.toFixed(1)}m ({Math.round(item.duracaoDias)}d)</span>
                        <span className="text-zinc-500">Hoje: {item.duracaoMesesAtual.toFixed(1)}m</span>
                      </div>
                      <div className="h-1.5 bg-zinc-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${classeBarraDuracao(item.statusProjetado)}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-1.5 bg-zinc-50 rounded-lg p-2 border border-zinc-200/70 text-[11px]">
                    <div>
                      <span className="text-zinc-500 block">EFP ({dias}d)</span>
                      <strong className={`font-mono ${item.estoqueFuturoProjetado < 0 ? 'text-red-600' : 'text-zinc-900'}`}>
                        {item.estoqueFuturoProjetado.toLocaleString('pt-BR')}
                      </strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Ideal ({item.estoqueIdealMeses}m)</span>
                      <strong className="font-mono text-zinc-900">
                        {item.estoqueIdealQtd.toLocaleString('pt-BR')}
                      </strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Sug. Prod.</span>
                      <strong className="font-mono text-zinc-900">
                        {item.quantidadePrevistaUn.toLocaleString('pt-BR')} un
                      </strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {OPCOES_ROTULAGEM.map((op) => {
                      const ativo = item.rotulagemStatus === op.valor;
                      const classeAtivo =
                        op.valor === 'manual'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : op.valor === 'maquina'
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-zinc-200 text-zinc-900 border-zinc-300';
                      return (
                        <button
                          key={op.valor}
                          type="button"
                          disabled={!podeEditar || busy}
                          onClick={() => alterarRotulagem(item, op.bool)}
                          className={`min-h-11 px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                            ativo
                              ? classeAtivo
                              : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                          }`}
                        >
                          {op.rotulo}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
