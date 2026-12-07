import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Download, Printer, RefreshCw } from 'lucide-react';
import { apiFetch, apiJson } from '../../../geral/lib/http';
import {
  BotaoAcao,
  FilterBar,
  FiltroSelect,
  ReportHeader,
  ReportTabs,
  TabelaPainel,
} from '../../../geral/components/ui/ReportKit';
import {
  exportarPrevisaoRotulagemXlsx,
  filtrarPrevisaoRotulagem,
  formatarDataBr,
  imprimirPrevisaoRotulagem,
  rotuloOrigemPrevisao,
  type ContagensPrevisaoRotulagem,
  type ItemPrevisaoRotulagem,
  type StatusRotulagem,
} from './lib/previsaoRotulagem';

interface PrevisaoRotulagemTabProps {
  configs: any[];
  onShowDetails: (code: string) => void;
  podeEditar: boolean;
}

const PERIODOS_RAPIDOS = [30, 60, 90] as const;

const OPCOES_ROTULAGEM: Array<{ valor: StatusRotulagem; rotulo: string; bool: boolean | null }> = [
  { valor: 'a_definir', rotulo: 'A definir', bool: null },
  { valor: 'manual', rotulo: 'Manual', bool: true },
  { valor: 'automatica', rotulo: 'Automática', bool: false },
];

function corOrigemBadge(origem: string): string {
  switch (origem) {
    case 'planejado':
      return 'bg-zinc-900 text-white border-zinc-900';
    case 'fila':
      return 'bg-zinc-100 text-zinc-800 border-zinc-300';
    case 'demanda_atual':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    default:
      return 'bg-zinc-50 text-zinc-600 border-zinc-200';
  }
}

export function PrevisaoRotulagemTab({
  configs,
  onShowDetails,
  podeEditar,
}: PrevisaoRotulagemTabProps) {
  const [dias, setDias] = useState<number>(30);
  const [diasInput, setDiasInput] = useState<string>('30');
  const [de, setDe] = useState<string>('');
  const [ate, setAte] = useState<string>('');
  const [itens, setItens] = useState<ItemPrevisaoRotulagem[]>([]);
  const [contagens, setContagens] = useState<ContagensPrevisaoRotulagem>({
    total: 0,
    manual: 0,
    automatica: 0,
    aDefinir: 0,
    totalUnidades: 0,
    unidadesManual: 0,
    unidadesAutomatica: 0,
    unidadesADefinir: 0,
  });
  const [abaAtiva, setAbaAtiva] = useState<'ALL' | StatusRotulagem>('ALL');
  const [linhaFiltro, setLinhaFiltro] = useState<string>('ALL');
  const [busca, setBusca] = useState<string>('');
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
      if (dados.contagens) {
        setContagens(dados.contagens);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar a previsão.');
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregarPrevisao(dias);
  }, [dias, carregarPrevisao]);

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
      setErro('Informe um período válido entre 1 e 365 dias.');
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
      novoValor === true ? 'manual' : novoValor === false ? 'automatica' : 'a_definir';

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

  const contagensAtuais = useMemo(() => {
    const c: ContagensPrevisaoRotulagem = {
      total: itens.length,
      manual: 0,
      automatica: 0,
      aDefinir: 0,
      totalUnidades: 0,
      unidadesManual: 0,
      unidadesAutomatica: 0,
      unidadesADefinir: 0,
    };
    for (const it of itens) {
      const q = Number(it.quantidadePrevistaUn) || 0;
      c.totalUnidades += q;
      if (it.rotulagemStatus === 'manual') {
        c.manual += 1;
        c.unidadesManual += q;
      } else if (it.rotulagemStatus === 'automatica') {
        c.automatica += 1;
        c.unidadesAutomatica += q;
      } else {
        c.aDefinir += 1;
        c.unidadesADefinir += q;
      }
    }
    return c;
  }, [itens]);

  const opcoesLinhas = useMemo(() => {
    const mapa = new Map<string, string>();
    for (const cfg of configs) {
      if (cfg?.linha_prefix && cfg?.nome_linha) {
        mapa.set(String(cfg.linha_prefix), String(cfg.nome_linha));
      }
    }
    for (const it of itens) {
      if (it.linhaPrefix && !mapa.has(it.linhaPrefix)) {
        mapa.set(it.linhaPrefix, it.nomeLinha || it.linhaPrefix);
      }
    }
    const lista = Array.from(mapa.entries())
      .filter(([pref]) => itens.some((it) => it.linhaPrefix === pref))
      .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
      .map(([valor, rotulo]) => ({ valor, rotulo }));
    return [{ valor: 'ALL', rotulo: 'Todas as linhas' }, ...lista];
  }, [configs, itens]);

  const filtrados = useMemo(
    () =>
      filtrarPrevisaoRotulagem(itens, {
        status: abaAtiva,
        linha: linhaFiltro,
        busca,
      }),
    [itens, abaAtiva, linhaFiltro, busca],
  );

  const unidadesFiltradas = useMemo(
    () => filtrados.reduce((acc, it) => acc + (Number(it.quantidadePrevistaUn) || 0), 0),
    [filtrados],
  );

  const rotuloFiltroAtivo = useMemo(() => {
    const partes: string[] = [];
    if (abaAtiva !== 'ALL') {
      partes.push(OPCOES_ROTULAGEM.find((o) => o.valor === abaAtiva)?.rotulo || abaAtiva);
    }
    if (linhaFiltro !== 'ALL') {
      partes.push(opcoesLinhas.find((o) => o.valor === linhaFiltro)?.rotulo || linhaFiltro);
    }
    if (busca.trim()) partes.push(`"${busca.trim()}"`);
    return partes.join(' · ');
  }, [abaAtiva, linhaFiltro, opcoesLinhas, busca]);

  return (
    <div className="space-y-3 text-left">
      <ReportHeader
        titulo="Previsão de Produção e Rotulagem"
        subtitulo={
          de && ate
            ? `${formatarDataBr(de)} a ${formatarDataBr(ate)} (${dias} dias) · ${filtrados.length} produto(s) · ${unidadesFiltradas.toLocaleString('pt-BR')} un previstas`
            : 'Previsão por período para definir rotulagem manual e automática'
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

      {/* Seletor de período (30, 60, 90 ou N dias) */}
      <div className="panel-card p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-700 mr-1">
            <Calendar size={14} className="text-zinc-500" />
            Período:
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
              aria-label="Período em dias"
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

      {erro && (
        <div className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold">
          {erro}
        </div>
      )}

      <ReportTabs
        ativa={abaAtiva}
        onChange={(id) => setAbaAtiva(id as 'ALL' | StatusRotulagem)}
        abas={[
          { id: 'ALL', label: 'Todos', contagem: contagensAtuais.total || contagens.total },
          { id: 'a_definir', label: 'A definir', contagem: contagensAtuais.aDefinir },
          { id: 'manual', label: 'Manual', contagem: contagensAtuais.manual },
          { id: 'automatica', label: 'Automática', contagem: contagensAtuais.automatica },
        ]}
      />

      <FilterBar
        busca={busca}
        onBusca={setBusca}
        placeholder="Buscar por código, produto ou linha..."
      >
        <FiltroSelect
          value={linhaFiltro}
          onChange={setLinhaFiltro}
          opcoes={opcoesLinhas}
        />
      </FilterBar>

      {carregando ? (
        <div className="panel-card p-8 text-center text-xs text-zinc-500">
          Calculando previsão de produção para {dias} dias...
        </div>
      ) : filtrados.length === 0 ? (
        <div className="panel-card p-8 text-center text-xs text-zinc-500">
          Nenhum produto encontrado para o período de {dias} dias com esses filtros.
        </div>
      ) : (
        <>
          {/* Desktop: tabela enxuta no padrão ReportKit */}
          <div className="hidden md:block">
            <TabelaPainel>
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>Linha</th>
                  <th style={{ textAlign: 'right' }}>Qtd. Prevista</th>
                  <th style={{ textAlign: 'right' }}>Cobertura</th>
                  <th style={{ textAlign: 'right' }}>Estoque</th>
                  <th style={{ textAlign: 'right' }}>Média/mês</th>
                  <th>Origem</th>
                  <th style={{ textAlign: 'right' }}>Rotulagem</th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map((item) => {
                  const busy = salvandoCodigo === item.codigo;
                  return (
                    <tr key={item.codigo}>
                      <td>
                        <button
                          type="button"
                          onClick={() => onShowDetails(item.codigo)}
                          className="font-bold text-zinc-900 hover:underline text-left cursor-pointer bg-transparent border-none p-0 block"
                        >
                          {item.descricao}
                        </button>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px] text-zinc-500">
                          <span className="font-mono">{item.codigo}</span>
                          {item.dataPrevista && <span>· Prev. {formatarDataBr(item.dataPrevista)}</span>}
                        </div>
                      </td>
                      <td className="text-xs text-zinc-600">{item.nomeLinha || item.linhaPrefix}</td>
                      <td style={{ textAlign: 'right' }} className="font-mono font-bold text-zinc-900">
                        {item.quantidadePrevistaUn.toLocaleString('pt-BR')}{' '}
                        <span className="text-[10px] font-normal text-zinc-500">un</span>
                      </td>
                      <td style={{ textAlign: 'right' }} className="font-mono text-xs">
                        {item.duracaoDias !== null ? `${Math.round(item.duracaoDias)}d` : '—'}
                      </td>
                      <td style={{ textAlign: 'right' }} className="font-mono text-xs">
                        {item.estoque.toLocaleString('pt-BR')}
                        {item.emProducao > 0 && (
                          <span className="block text-[10px] text-zinc-500">
                            +{item.emProducao.toLocaleString('pt-BR')} prod.
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }} className="font-mono text-xs text-zinc-600">
                        {Math.round(item.mediaVendas).toLocaleString('pt-BR')}
                      </td>
                      <td>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold ${corOrigemBadge(item.origem)}`}
                        >
                          {rotuloOrigemPrevisao(item.origem)}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
                          {OPCOES_ROTULAGEM.map((op) => {
                            const ativo = item.rotulagemStatus === op.valor;
                            const classeAtivo =
                              op.valor === 'manual'
                                ? 'bg-amber-600 text-white'
                                : op.valor === 'automatica'
                                  ? 'bg-zinc-900 text-white'
                                  : 'bg-white text-zinc-800 shadow-2xs';
                            return (
                              <button
                                key={op.valor}
                                type="button"
                                disabled={!podeEditar || busy}
                                onClick={() => alterarRotulagem(item, op.bool)}
                                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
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
                      {item.nomeLinha || item.linhaPrefix}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border font-bold ${corOrigemBadge(item.origem)}`}
                    >
                      {rotuloOrigemPrevisao(item.origem)}
                    </span>
                    {item.dataPrevista && (
                      <span className="text-zinc-500">Prev. {formatarDataBr(item.dataPrevista)}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-zinc-50 rounded-lg p-2 border border-zinc-200/70 text-[11px]">
                    <div>
                      <span className="text-zinc-500 block">Previsto</span>
                      <strong className="font-mono text-zinc-900">
                        {item.quantidadePrevistaUn.toLocaleString('pt-BR')} un
                      </strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Cobertura</span>
                      <strong className="font-mono text-zinc-900">
                        {item.duracaoDias !== null ? `${Math.round(item.duracaoDias)}d` : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-zinc-500 block">Estoque</span>
                      <strong className="font-mono text-zinc-900">
                        {item.estoque.toLocaleString('pt-BR')}
                      </strong>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {OPCOES_ROTULAGEM.map((op) => {
                      const ativo = item.rotulagemStatus === op.valor;
                      const classeAtivo =
                        op.valor === 'manual'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : op.valor === 'automatica'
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
