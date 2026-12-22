import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckSquare, FileText, SlidersHorizontal, Sparkles, Square } from 'lucide-react';
import {
  BotaoAcao,
  FilterBar,
  FiltroSelect,
  StatusBadge,
  TabelaPainel,
  type VarianteBadge,
} from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import type { PedidoPrevia } from '../../producao/lib/usePreviaServidor';
import { agruparLinhas, rotuloLinha, type LinhaBase } from '../../geral/lib/linhas';
import { atualizarAbcLote, rotuloGrupoAlocacao } from './api';
import type { ProdutoDimensao } from './types';
import { numFinito, parseIntSafe, rotuloSituacaoAlocacao } from './utils';

interface CurvaAbcTabProps {
  produtos: ProdutoDimensao[];
  linhasConfigs: LinhaBase[];
  janelaMeses: number;
  metaMeses: number;
  usarMetaLinha: boolean;
  incluirInativos: boolean;
  canEdit: boolean;
  onChangeJanela: (m: number) => void;
  onChangeMeta: (metaMeses: number, usarLinha: boolean) => void;
  onChangeIncluirInativos: (v: boolean) => void;
  onAbrirProduto: (p: ProdutoDimensao) => void;
  onAbrirFichaProduto?: (codigo: string) => void;
  onAbrirPosicaoCodigo?: (codigo: string) => void;
  onAbrirSugestao: () => void;
  onSaved: () => Promise<void>;
  avisar: (msg: string, tipo?: TipoAviso) => void;
  pedirPrevia: (p: PedidoPrevia) => Promise<void>;
  onFiltroProdutosChange?: (filtrados: ProdutoDimensao[]) => void;
}

function situacaoBadge(s: string): { label: string; variante: VarianteBadge } {
  const label = rotuloSituacaoAlocacao(s);
  switch (s) {
    case 'ok':
      return { label, variante: 'saudavel' };
    case 'sem_caixa':
    case 'sem_qtde_cx':
    case 'estouro_vao':
      return { label, variante: 'critico' };
    case 'sem_endereco':
    case 'estoque_acima_capacidade':
      return { label, variante: 'ordem' };
    default:
      return { label, variante: 'aguardando' };
  }
}

function abcVariante(curva: string): VarianteBadge {
  if (curva === 'A') return 'saudavel';
  if (curva === 'B') return 'ordem';
  if (curva === 'C') return 'aguardando';
  return 'descontinuado';
}

function formatarNumeroCurto(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  return n >= 10 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1);
}

function estabilidadeBadge(
  est?: string,
  temPicking?: boolean,
): { label: string; variante: VarianteBadge } | null {
  switch (est) {
    case 'revisar':
      return { label: 'Revisar', variante: 'aguardando' };
    case 'saindo':
      return { label: 'Saindo', variante: 'aguardando' };
    case 'lancamento':
      return { label: 'Lançamento', variante: 'ordem' };
    case 'estavel':
      return temPicking ? { label: 'Estável', variante: 'saudavel' } : null;
    default:
      return null;
  }
}

export function CurvaAbcTab({
  produtos,
  linhasConfigs,
  janelaMeses,
  metaMeses,
  usarMetaLinha,
  incluirInativos,
  canEdit,
  onChangeJanela,
  onChangeMeta,
  onChangeIncluirInativos,
  onAbrirProduto,
  onAbrirFichaProduto,
  onAbrirPosicaoCodigo,
  onAbrirSugestao,
  onSaved,
  avisar,
  pedirPrevia,
  onFiltroProdutosChange,
}: CurvaAbcTabProps) {
  const [grupoFiltro, setGrupoFiltro] = useState<string>('ALL');
  const [curvaFiltro, setCurvaFiltro] = useState<string>('NA_ABC');
  const [situacaoAlocFiltro, setSituacaoAlocFiltro] = useState<string>('ALL');
  const [situacaoCatalogo, setSituacaoCatalogo] = useState<string>('ativos_e_saindo');
  const [busca, setBusca] = useState<string>('');
  const [mostrarTodos, setMostrarTodos] = useState<boolean>(false);
  const [mostrarFiltrosExtras, setMostrarFiltrosExtras] = useState<boolean>(false);
  const [selecionados, setSelecionados] = useState<Set<string>>(() => new Set());
  const [salvandoCodigo, setSalvandoCodigo] = useState<string | null>(null);

  // Opções de grupo ordenadas: cada Linha Principal seguida de seus Kits, e Coloração separada
  const opcoesGrupos = useMemo(() => {
    const mapa = new Map<string, { chave: string; rotulo: string; naAbc: number }>();
    for (const p of produtos) {
      const ch = p.grupoAlocacao || p.linhaPrincipal || p.linhaPrefix;
      const rotGrupo = rotuloGrupoAlocacao(ch, linhasConfigs);
      const rot = rotGrupo !== ch ? rotGrupo : p.grupoAlocacaoNome || p.nomeLinha || ch;
      const cur = mapa.get(ch) ?? { chave: ch, rotulo: rot, naAbc: 0 };
      if (p.incluirAbcEfetivo) cur.naAbc += 1;
      mapa.set(ch, cur);
    }

    const ordemPrincipais = agruparLinhas(linhasConfigs)
      .filter((g) => g.nivel === 0)
      .map((g) => g.linha.linha_prefix);

    const ordenadas: Array<{ valor: string; rotulo: string }> = [];
    const usadas = new Set<string>();

    for (const prefix of ordemPrincipais) {
      const linhaItem = mapa.get(prefix);
      if (linhaItem) {
        ordenadas.push({ valor: linhaItem.chave, rotulo: `${linhaItem.rotulo} (${linhaItem.naAbc})` });
        usadas.add(linhaItem.chave);
      }
      const kitItem = mapa.get(`kits:${prefix}`);
      if (kitItem) {
        ordenadas.push({ valor: kitItem.chave, rotulo: `${kitItem.rotulo} (${kitItem.naAbc})` });
        usadas.add(kitItem.chave);
      }
    }

    const col = mapa.get('coloracao');
    if (col) {
      ordenadas.push({ valor: col.chave, rotulo: `${col.rotulo} (${col.naAbc})` });
      usadas.add(col.chave);
    }

    for (const item of Array.from(mapa.values()).sort((a, b) => a.rotulo.localeCompare(b.rotulo))) {
      if (!usadas.has(item.chave)) {
        ordenadas.push({ valor: item.chave, rotulo: `${item.rotulo} (${item.naAbc})` });
      }
    }

    return [
      {
        valor: 'ALL',
        rotulo: `Todos os grupos (${produtos.filter((p) => p.incluirAbcEfetivo).length})`,
      },
      ...ordenadas,
    ];
  }, [produtos, linhasConfigs]);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return produtos.filter((p) => {
      const grp = p.grupoAlocacao || p.linhaPrincipal || p.linhaPrefix;
      if (grupoFiltro !== 'ALL' && grp !== grupoFiltro) return false;
      if (curvaFiltro === 'NA_ABC' && !p.incluirAbcEfetivo) return false;
      if (curvaFiltro === 'FORA' && p.incluirAbcEfetivo) return false;
      if (
        curvaFiltro !== 'ALL' &&
        curvaFiltro !== 'NA_ABC' &&
        curvaFiltro !== 'FORA' &&
        p.curvaAbc !== curvaFiltro
      ) {
        return false;
      }
      if (situacaoAlocFiltro === 'revisar_picking') {
        if (p.estabilidadePicking !== 'revisar') return false;
      } else if (situacaoAlocFiltro !== 'ALL' && p.situacaoAlocacao !== situacaoAlocFiltro) {
        return false;
      }
      if (situacaoCatalogo === 'ativos' && p.situacao !== 'ativo') return false;
      if (situacaoCatalogo === 'lancamento' && p.situacao !== 'lancamento') return false;
      if (situacaoCatalogo === 'saindo_de_linha' && p.situacao !== 'saindo_de_linha') return false;
      if (situacaoCatalogo === 'ativos_e_saindo' && p.situacao === 'descontinuado') return false;
      if (!q) return true;
      return (
        p.codigo.toLowerCase().includes(q) ||
        p.descricao.toLowerCase().includes(q) ||
        (p.codigoBarras ?? '').toLowerCase().includes(q) ||
        p.enderecosPicking.some((e) => e.toLowerCase().includes(q)) ||
        p.enderecosPulmao.some((e) => e.toLowerCase().includes(q))
      );
    });
  }, [
    produtos,
    grupoFiltro,
    curvaFiltro,
    situacaoAlocFiltro,
    situacaoCatalogo,
    busca,
  ]);

  useEffect(() => {
    onFiltroProdutosChange?.(filtrados);
  }, [filtrados, onFiltroProdutosChange]);

  const visiveis = mostrarTodos ? filtrados : filtrados.slice(0, 100);
  const metaSelectVal = usarMetaLinha ? 'linha' : String(metaMeses);

  const resumoEscopo = useMemo(() => {
    const escopo =
      grupoFiltro === 'ALL'
        ? produtos
        : produtos.filter((p) => (p.grupoAlocacao || p.linhaPrincipal || p.linhaPrefix) === grupoFiltro);
    let fora = 0;
    let cntA = 0;
    let cntB = 0;
    let cntC = 0;
    for (const p of escopo) {
      if (!p.incluirAbcEfetivo) {
        fora += 1;
      } else if (p.curvaAbc === 'A') {
        cntA += 1;
      } else if (p.curvaAbc === 'B') {
        cntB += 1;
      } else {
        cntC += 1;
      }
    }
    return { fora, cntA, cntB, cntC };
  }, [produtos, grupoFiltro]);

  const alternarIndividual = async (p: ProdutoDimensao) => {
    if (!canEdit) return;
    setSalvandoCodigo(p.codigo);
    const proximo = !p.incluirAbcEfetivo;
    try {
      await atualizarAbcLote({ produtoCodigos: [p.codigo], incluirAbc: proximo }, true);
      avisar(
        proximo ? `${p.codigo} incluído na Curva ABC.` : `${p.codigo} retirado da Curva ABC.`,
        'sucesso',
      );
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao alterar elegibilidade ABC.', 'erro');
    } finally {
      setSalvandoCodigo(null);
    }
  };

  const aplicarAbcEmLote = (incluirAbc: boolean | null) => {
    const codigos = Array.from(selecionados);
    if (codigos.length === 0) return;
    const acaoNome =
      incluirAbc === true
        ? 'Incluir na Curva ABC'
        : incluirAbc === false
          ? 'Retirar da Curva ABC'
          : 'Restaurar regra automática da ABC';
    void pedirPrevia({
      url: '/expedicao/alocacao/abc-lote',
      init: { method: 'POST', body: JSON.stringify({ produtoCodigos: codigos, incluirAbc }) },
      titulo: `${acaoNome} (${codigos.length} produtos)`,
      confirmarRotulo: acaoNome,
      linhas: (d) => [
        {
          titulo: 'Produtos selecionados',
          detalhe: String(d?.resultado?.atualizadosCount ?? d?.atualizadosCount ?? codigos.length),
        },
        { titulo: 'Regra aplicada', detalhe: acaoNome },
      ],
      erroPadrao: 'Erro ao atualizar Curva ABC em lote.',
      aoConcluir: async (d) => {
        const qtd = d?.resultado?.atualizadosCount ?? d?.atualizadosCount ?? codigos.length;
        avisar(`${qtd} produtos atualizados na Curva ABC.`, 'sucesso');
        setSelecionados(new Set());
        await onSaved();
      },
    });
  };

  const todosVisiveisMarcados =
    visiveis.length > 0 && visiveis.every((p) => selecionados.has(p.codigo));

  const toggleTodosVisiveis = () => {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (todosVisiveisMarcados) {
        for (const p of visiveis) next.delete(p.codigo);
      } else {
        for (const p of visiveis) next.add(p.codigo);
      }
      return next;
    });
  };

  const toggleUm = (codigo: string) => {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(codigo)) next.delete(codigo);
      else next.add(codigo);
      return next;
    });
  };

  return (
    <div className="space-y-2.5">
      <FilterBar
        busca={busca}
        onBusca={(v) => {
          setBusca(v);
          setMostrarTodos(false);
        }}
        placeholder="Buscar código, produto, EAN ou endereço..."
      >
        <FiltroSelect
          value={grupoFiltro}
          onChange={(v) => {
            setGrupoFiltro(v);
            setMostrarTodos(false);
          }}
          opcoes={opcoesGrupos}
        />
        <FiltroSelect
          value={curvaFiltro}
          onChange={setCurvaFiltro}
          opcoes={[
            { valor: 'NA_ABC', rotulo: 'Na curva (A/B/C)' },
            { valor: 'FORA', rotulo: 'Fora da curva' },
            { valor: 'ALL', rotulo: 'Todas (incl. Fora)' },
            { valor: 'A', rotulo: 'Curva A' },
            { valor: 'B', rotulo: 'Curva B' },
            { valor: 'C', rotulo: 'Curva C' },
          ]}
        />
        <FiltroSelect
          value={situacaoAlocFiltro}
          onChange={setSituacaoAlocFiltro}
          opcoes={[
            { valor: 'ALL', rotulo: 'Alocação: Todas' },
            { valor: 'ok', rotulo: 'OK' },
            { valor: 'revisar_picking', rotulo: 'Revisar Picking' },
            { valor: 'sem_endereco', rotulo: 'Sem endereço' },
            { valor: 'sem_caixa', rotulo: 'Sem caixa' },
            { valor: 'sem_qtde_cx', rotulo: 'Sem un./cx' },
            { valor: 'estoque_acima_capacidade', rotulo: 'Acima cap.' },
            { valor: 'estouro_vao', rotulo: 'Estouro vão' },
          ]}
        />
        <BotaoAcao
          onClick={() => setMostrarFiltrosExtras((v) => !v)}
          title="Configurar catálogo, janela e meta"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          {janelaMeses}m · {usarMetaLinha ? 'Linha' : `${metaMeses}m`}
        </BotaoAcao>
        {canEdit && (
          <BotaoAcao primario onClick={onAbrirSugestao}>
            <Sparkles className="h-3.5 w-3.5" />
            Sugerir
          </BotaoAcao>
        )}
      </FilterBar>

      {mostrarFiltrosExtras && (
        <div className="panel-card !px-3 !py-2 flex flex-wrap items-center gap-2 text-xs">
          <FiltroSelect
            value={situacaoCatalogo}
            onChange={(val) => {
              setSituacaoCatalogo(val);
              onChangeIncluirInativos(val === 'todos');
            }}
            opcoes={[
              { valor: 'ativos_e_saindo', rotulo: 'Ativos + Saindo' },
              { valor: 'ativos', rotulo: 'Só Ativos' },
              { valor: 'lancamento', rotulo: 'Lançamentos' },
              { valor: 'saindo_de_linha', rotulo: 'Saindo de linha' },
              { valor: 'todos', rotulo: 'Todos (incl. inativos)' },
            ]}
          />
          <FiltroSelect
            value={String(janelaMeses)}
            onChange={(v) => onChangeJanela(parseIntSafe(v, janelaMeses, 1, 24))}
            opcoes={[
              { valor: '12', rotulo: 'Janela: 12 meses' },
              { valor: '6', rotulo: 'Janela: 6 meses' },
              { valor: '3', rotulo: 'Janela: 3 meses' },
            ]}
          />
          <FiltroSelect
            value={metaSelectVal}
            onChange={(v) => {
              if (v === 'linha') onChangeMeta(metaMeses, true);
              else onChangeMeta(parseIntSafe(v, metaMeses, 1, 12), false);
            }}
            opcoes={[
              { valor: 'linha', rotulo: 'Meta: da linha (fallback 2m)' },
              { valor: '1', rotulo: 'Meta: 1 mês' },
              { valor: '2', rotulo: 'Meta: 2 meses' },
              { valor: '3', rotulo: 'Meta: 3 meses' },
              { valor: '4', rotulo: 'Meta: 4 meses' },
            ]}
          />
        </div>
      )}

      {canEdit && selecionados.size > 0 && (
        <div className="rounded-xl border border-zinc-300 bg-zinc-900 text-white px-3 py-2.5 flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-2 mr-auto">
            <span className="font-bold">
              {selecionados.size} {selecionados.size === 1 ? 'selecionado' : 'selecionados'}
            </span>
            <button
              type="button"
              onClick={() => setSelecionados(new Set())}
              className="text-zinc-300 hover:text-white underline cursor-pointer max-sm:min-h-[44px] max-sm:px-2 inline-flex items-center"
            >
              Limpar
            </button>
          </div>
          <button
            type="button"
            onClick={() => aplicarAbcEmLote(true)}
            className="px-3 py-1.5 max-sm:min-h-[44px] rounded-lg bg-white text-zinc-900 hover:bg-zinc-100 font-bold cursor-pointer"
          >
            Incluir na ABC
          </button>
          <button
            type="button"
            onClick={() => aplicarAbcEmLote(false)}
            className="px-3 py-1.5 max-sm:min-h-[44px] rounded-lg bg-zinc-800 border border-zinc-700 text-white hover:bg-zinc-700 font-bold cursor-pointer"
          >
            Retirar da ABC
          </button>
          <button
            type="button"
            onClick={() => aplicarAbcEmLote(null)}
            className="px-3 py-1.5 max-sm:min-h-[44px] rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-200 hover:bg-zinc-700 font-semibold cursor-pointer"
          >
            Regra automática
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 px-1">
        <span className="font-mono">
          <strong className="text-zinc-900">{visiveis.length}</strong> de {filtrados.length} · A{' '}
          <strong className="text-emerald-700">{resumoEscopo.cntA}</strong> · B{' '}
          <strong className="text-amber-700">{resumoEscopo.cntB}</strong> · C{' '}
          <strong className="text-zinc-800">{resumoEscopo.cntC}</strong> · Fora{' '}
          {resumoEscopo.fora}
        </span>
        {filtrados.length > 100 && !mostrarTodos && (
          <button
            type="button"
            onClick={() => setMostrarTodos(true)}
            className="font-bold text-zinc-800 underline cursor-pointer max-sm:min-h-[44px] max-sm:px-2 inline-flex items-center"
          >
            Mostrar todos ({filtrados.length})
          </button>
        )}
      </div>

      {/* Tabela Desktop */}
      <div className="hidden md:block">
        <TabelaPainel>
          <thead>
            <tr>
              {canEdit && (
                <th className="w-8 text-center">
                  <button
                    type="button"
                    onClick={toggleTodosVisiveis}
                    aria-label="Selecionar todos visíveis"
                    className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer"
                  >
                    {todosVisiveisMarcados ? (
                      <CheckSquare className="h-4 w-4" />
                    ) : (
                      <Square className="h-4 w-4" />
                    )}
                  </button>
                </th>
              )}
              <th>Produto</th>
              <th>Linha</th>
              <th className="text-center">Curva</th>
              <th className="text-right whitespace-nowrap">Giro / Pedidos</th>
              <th className="text-center whitespace-nowrap">Caixa / Un./cx</th>
              <th>Endereços</th>
              <th className="text-center">Na curva</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.length === 0 ? (
              <tr>
                <td colSpan={canEdit ? 8 : 7} className="text-center py-8 text-zinc-500">
                  Nenhum produto encontrado com os filtros atuais.
                </td>
              </tr>
            ) : (
              visiveis.map((p) => {
                const st = situacaoBadge(p.situacaoAlocacao);
                const enderecos = [...p.enderecosPicking, ...p.enderecosPulmao];
                const marcado = selecionados.has(p.codigo);
                return (
                  <tr key={p.codigo} className={marcado ? 'bg-zinc-50' : undefined}>
                    {canEdit && (
                      <td className="text-center">
                        <input
                          type="checkbox"
                          aria-label={`Selecionar ${p.codigo}`}
                          checked={marcado}
                          onChange={() => toggleUm(p.codigo)}
                          className="cursor-pointer"
                        />
                      </td>
                    )}
                    <td>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onAbrirProduto(p)}
                          className="text-left cursor-pointer hover:underline min-w-0"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-zinc-900">{p.codigo}</span>
                            {p.situacao === 'saindo_de_linha' && (
                              <span className="px-1.5 rounded bg-amber-50 border border-amber-200 text-amber-700 text-[11px] font-bold">
                                Saindo
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-zinc-600 max-w-[210px] truncate">
                            {p.descricao}
                          </div>
                        </button>
                        {onAbrirFichaProduto && (
                          <button
                            type="button"
                            onClick={() => onAbrirFichaProduto(p.codigo)}
                            title="Abrir ficha completa do produto"
                            className="px-1.5 py-0.5 rounded border border-zinc-200 bg-white hover:bg-zinc-50 text-[11px] font-semibold text-zinc-600 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <FileText className="h-3 w-3" />
                            Ficha
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="text-xs text-zinc-600 max-w-[160px] truncate">
                      {p.ehKit || p.ehColoracao
                        ? rotuloGrupoAlocacao(p.grupoAlocacao, linhasConfigs)
                        : rotuloLinha(linhasConfigs, p.linhaPrefix) !== p.linhaPrefix
                          ? rotuloLinha(linhasConfigs, p.linhaPrefix)
                          : p.nomeLinha}
                    </td>
                    <td className="text-center whitespace-nowrap">
                      <StatusBadge variante={abcVariante(p.curvaAbc)}>{p.curvaAbc}</StatusBadge>
                      {p.incluirAbcEfetivo && (
                        <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                          {numFinito(p.percentualAbc).toFixed(1)}%
                        </div>
                      )}
                    </td>
                    <td className="text-right font-mono whitespace-nowrap">
                      <div className="font-bold text-zinc-900">
                        {formatarNumeroCurto(numFinito(p.mediaTotal))} un/mês
                      </div>
                      {(numFinito(p.frequenciaPedidosMes) > 0 ||
                        numFinito(p.demandaPicoP85Mes) > 0) && (
                        <div
                          className="text-[11px] text-zinc-500"
                          title={`Varejo: ${numFinito(p.mediaVarejo).toFixed(0)} un/mês · Atacado: ${numFinito(p.mediaAtacado).toFixed(0)} un/mês`}
                        >
                          {[
                            numFinito(p.frequenciaPedidosMes) > 0
                              ? `${formatarNumeroCurto(numFinito(p.frequenciaPedidosMes))} ped/mês`
                              : null,
                            numFinito(p.demandaPicoP85Mes) > 0
                              ? `pico ${Math.round(numFinito(p.demandaPicoP85Mes))}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="text-center font-mono text-xs whitespace-nowrap">
                      <div>
                        {p.caixaCodigo ? `CX ${p.caixaCodigo}` : '—'} ·{' '}
                        {p.qtdeCxEfetiva != null && Number.isFinite(p.qtdeCxEfetiva) ? p.qtdeCxEfetiva : '—'}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        Est:{' '}
                        {p.estoqueCaixas != null && Number.isFinite(p.estoqueCaixas)
                          ? p.estoqueCaixas
                          : Math.round(numFinito(p.estoqueAtual))}
                        {p.estoqueCaixas != null && Number.isFinite(p.estoqueCaixas) ? 'cx' : 'un'}
                      </div>
                      {numFinito(p.opPendenteCaixas, 0) > 0 && (
                        <div
                          className="text-[11px] text-amber-800 font-semibold"
                          title={`${numFinito(p.opPendenteLotes, 1)} lote(s) em ${p.opProximaEtapa ?? 'OP'}`}
                        >
                          +{numFinito(p.opPendenteCaixas, 0)}cx OP
                        </div>
                      )}
                    </td>
                    <td>
                      {enderecos.length === 0 ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge variante={st.variante}>{st.label}</StatusBadge>
                          {(() => {
                            const eb = estabilidadeBadge(
                              p.estabilidadePicking,
                              p.enderecosPicking.length > 0,
                            );
                            return eb && eb.label !== st.label ? (
                              <StatusBadge variante={eb.variante}>{eb.label}</StatusBadge>
                            ) : null;
                          })()}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1">
                          {p.enderecosPicking.map((e) =>
                            onAbrirPosicaoCodigo ? (
                              <button
                                key={`pk-${e}`}
                                type="button"
                                onClick={() => onAbrirPosicaoCodigo(e)}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100 font-mono text-[11px] font-bold cursor-pointer"
                              >
                                {e}
                              </button>
                            ) : (
                              <span
                                key={`pk-${e}`}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[11px] font-bold"
                              >
                                {e}
                              </span>
                            ),
                          )}
                          {p.enderecosPulmao.map((e) =>
                            onAbrirPosicaoCodigo ? (
                              <button
                                key={`pl-${e}`}
                                type="button"
                                onClick={() => onAbrirPosicaoCodigo(e)}
                                className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700 hover:bg-zinc-200 font-mono text-[11px] font-bold cursor-pointer"
                              >
                                {e}
                              </button>
                            ) : (
                              <span
                                key={`pl-${e}`}
                                className="px-1.5 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700 font-mono text-[11px] font-bold"
                              >
                                {e}
                              </span>
                            ),
                          )}
                          {(() => {
                            const eb = estabilidadeBadge(
                              p.estabilidadePicking,
                              p.enderecosPicking.length > 0,
                            );
                            return eb ? (
                              <StatusBadge variante={eb.variante}>{eb.label}</StatusBadge>
                            ) : null;
                          })()}
                        </div>
                      )}
                    </td>
                    <td className="text-center">
                      <button
                        type="button"
                        disabled={!canEdit || salvandoCodigo === p.codigo}
                        onClick={() => void alternarIndividual(p)}
                        title={
                          p.motivoForaAbc
                            ? `${p.motivoForaAbc} — clique para incluir na ABC`
                            : 'Na ABC — clique para retirar da ABC'
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                          p.incluirAbcEfetivo
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-zinc-100 text-zinc-600 border-zinc-200 hover:bg-zinc-200'
                        }`}
                      >
                        {salvandoCodigo === p.codigo
                          ? '...'
                          : p.incluirAbcEfetivo
                            ? p.incluirAbcOverride === true
                              ? 'Manual: Sim'
                              : 'Na curva'
                            : p.incluirAbcOverride === false
                              ? 'Manual: Fora'
                              : 'Fora'}
                      </button>
                      {p.motivoForaAbc && !p.incluirAbcEfetivo && (
                        <div className="text-[11px] text-zinc-400 truncate max-w-[110px] mx-auto mt-0.5">
                          {p.motivoForaAbc}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </TabelaPainel>
      </div>

      {/* Cartões Celular */}
      <div className="md:hidden space-y-2">
        {visiveis.length === 0 ? (
          <div className="panel-card p-6 text-center text-xs text-zinc-500">
            Nenhum produto encontrado com os filtros atuais.
          </div>
        ) : (
          visiveis.map((p) => {
            const st = situacaoBadge(p.situacaoAlocacao);
            return (
              <div key={p.codigo} className="panel-card !p-3 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onAbrirProduto(p)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-zinc-900">{p.codigo}</span>
                      <StatusBadge variante={abcVariante(p.curvaAbc)}>{p.curvaAbc}</StatusBadge>
                      <StatusBadge variante={st.variante}>{st.label}</StatusBadge>
                      {(() => {
                        const eb = estabilidadeBadge(
                          p.estabilidadePicking,
                          p.enderecosPicking.length > 0,
                        );
                        return eb && eb.label !== st.label ? (
                          <StatusBadge variante={eb.variante}>{eb.label}</StatusBadge>
                        ) : null;
                      })()}
                    </div>
                    <div className="font-semibold text-zinc-800 truncate mt-0.5">
                      {p.descricao}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {p.ehKit || p.ehColoracao
                        ? rotuloGrupoAlocacao(p.grupoAlocacao, linhasConfigs)
                        : rotuloLinha(linhasConfigs, p.linhaPrefix) !== p.linhaPrefix
                          ? rotuloLinha(linhasConfigs, p.linhaPrefix)
                          : p.nomeLinha}
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onAbrirFichaProduto && (
                      <button
                        type="button"
                        onClick={() => onAbrirFichaProduto(p.codigo)}
                        className="px-2.5 py-2 min-h-[44px] rounded-xl border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 cursor-pointer"
                      >
                        Ficha
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        disabled={salvandoCodigo === p.codigo}
                        onClick={() => void alternarIndividual(p)}
                        className={`px-3 py-2 min-h-[44px] rounded-xl text-xs font-bold border cursor-pointer ${
                          p.incluirAbcEfetivo
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                        }`}
                      >
                        {p.incluirAbcEfetivo ? 'Na curva' : 'Fora'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 text-[11px] font-mono">
                  <span>
                    {formatarNumeroCurto(numFinito(p.mediaTotal))} un/mês
                    {numFinito(p.frequenciaPedidosMes) > 0
                      ? ` · ${formatarNumeroCurto(numFinito(p.frequenciaPedidosMes))} ped/mês`
                      : ''}
                    {numFinito(p.demandaPicoP85Mes) > 0
                      ? ` · pico ${Math.round(numFinito(p.demandaPicoP85Mes))}`
                      : ''}
                  </span>
                  <span>
                    {p.caixaCodigo ? `CX ${p.caixaCodigo}` : 'Sem CX'} · Est.{' '}
                    {p.estoqueCaixas != null && Number.isFinite(p.estoqueCaixas)
                      ? p.estoqueCaixas
                      : Math.round(numFinito(p.estoqueAtual))}
                  </span>
                </div>

                {p.enderecosPicking.length === 0 && p.enderecosPulmao.length === 0 ? (
                  <div className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3" /> Sem endereço cadastrado
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1 text-[11px] font-mono">
                    {p.enderecosPicking.map((e) =>
                      onAbrirPosicaoCodigo ? (
                        <button
                          key={`mpk-${e}`}
                          type="button"
                          onClick={() => onAbrirPosicaoCodigo(e)}
                          className="px-2.5 py-1 min-h-[38px] max-sm:min-h-[44px] rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold cursor-pointer"
                        >
                          Pick {e}
                        </button>
                      ) : (
                        <span
                          key={`mpk-${e}`}
                          className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold"
                        >
                          Pick {e}
                        </span>
                      ),
                    )}
                    {p.enderecosPulmao.map((e) =>
                      onAbrirPosicaoCodigo ? (
                        <button
                          key={`mpl-${e}`}
                          type="button"
                          onClick={() => onAbrirPosicaoCodigo(e)}
                          className="px-2.5 py-1 min-h-[38px] max-sm:min-h-[44px] rounded bg-zinc-100 border border-zinc-200 text-zinc-700 font-bold cursor-pointer"
                        >
                          Pulm {e}
                        </button>
                      ) : (
                        <span
                          key={`mpl-${e}`}
                          className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-700 font-bold"
                        >
                          Pulm {e}
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
