import React, { useEffect, useMemo, useState } from 'react';
import { FlaskConical, Search } from 'lucide-react';
import Drawer from '../../../../geral/components/ui/Drawer';
import { apiFetch } from '../../../../geral/lib/http';
import { mensagemErroServidor } from '../../../lib/usePreviaServidor';
import { carregarMesmaFormula, type ProdutoMesmaFormula } from '../MesmaFormulaPanel';
import {
  filtrarProdutosParaFila,
  prefillDeSolicitacaoTerceirizada,
  solicitacoesTerceirizadasEmAberto,
  statusBadgeProdutoFila,
  sugestaoParaFila,
  type SolicitacaoTerceirizadoFila,
} from './lib/buscaAdicionarFila';

export { sugestaoParaFila };

interface Props {
  /** Todos os produtos do cadastro (inclui inativos, terceirizados, bases, kits e programadas). */
  products: any[];
  /** Códigos que já estão na fila (aviso de que a quantidade será substituída). */
  codigosNaFila: Set<string>;
  /** Solicitações de terceirizados já carregadas no módulo (opcional; busca se ausente). */
  terceirizados?: SolicitacaoTerceirizadoFila[];
  /** Produto ou solicitação já escolhidos (atalho das abas Bases / Terceirizados). */
  inicial?: { codigo?: string; qtdKg?: number; solicitacao?: SolicitacaoTerceirizadoFila } | null;
  onClose: () => void;
  onAdicionado: () => void | Promise<void>;
}

function inicializarEscolha(
  products: any[],
  inicial?: { codigo?: string; qtdKg?: number; solicitacao?: SolicitacaoTerceirizadoFila } | null,
) {
  if (inicial?.solicitacao) {
    return prefillDeSolicitacaoTerceirizada(inicial.solicitacao, products);
  }
  const codigo = inicial?.codigo?.trim();
  if (!codigo) return null;
  const p = products.find((x) => String(x.codigo || '').trim() === codigo);
  if (!p) return null;
  const qtd = inicial?.qtdKg && inicial.qtdKg > 0 ? inicial.qtdKg : sugestaoParaFila(p).quantidade;
  return {
    produto: p,
    quantidade: qtd,
    observacoes: '',
    origemDemanda: p.status_produto === 'terceirizado' ? ('terceirizado' as const) : ('manual' as const),
    terceirizadoSolicitacaoId: undefined as number | undefined,
  };
}

export function AdicionarFilaDrawer({ products, codigosNaFila, terceirizados, inicial, onClose, onAdicionado }: Props) {
  const initState = useMemo(() => inicializarEscolha(products, inicial), [products, inicial]);

  const [busca, setBusca] = useState('');
  const [escolhido, setEscolhido] = useState<any | null>(() => initState?.produto ?? null);
  const [quantidade, setQuantidade] = useState<number>(() => initState?.quantidade ?? 0);
  const [prioridade, setPrioridade] = useState(1);
  const [observacoes, setObservacoes] = useState(() => initState?.observacoes ?? '');
  const [origemDemanda, setOrigemDemanda] = useState<'manual' | 'terceirizado'>(() => initState?.origemDemanda ?? 'manual');
  const [terceirizadoSolicitacaoId, setTerceirizadoSolicitacaoId] = useState<number | undefined>(() => initState?.terceirizadoSolicitacaoId);
  const [terceirizadosLocal, setTerceirizadosLocal] = useState<SolicitacaoTerceirizadoFila[]>(() => terceirizados ?? []);
  const [mesmaFormula, setMesmaFormula] = useState<ProdutoMesmaFormula[]>([]);
  const [loadingMesmaFormula, setLoadingMesmaFormula] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    if (terceirizados) {
      setTerceirizadosLocal(terceirizados);
      return;
    }
    let ativo = true;
    apiFetch('/administrativo/terceirizados/solicitacoes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!ativo || !data) return;
        const lista = Array.isArray(data) ? data : Array.isArray(data.items) ? data.items : [];
        setTerceirizadosLocal(lista);
      })
      .catch(() => { /* permissão ou rede: apenas não exibe o atalho */ });
    return () => { ativo = false; };
  }, [terceirizados]);

  useEffect(() => {
    if (!escolhido?.codigo) {
      setMesmaFormula([]);
      return;
    }
    let ativo = true;
    setLoadingMesmaFormula(true);
    carregarMesmaFormula(escolhido.codigo)
      .then((lista) => {
        if (ativo) setMesmaFormula(lista);
      })
      .finally(() => {
        if (ativo) setLoadingMesmaFormula(false);
      });
    return () => { ativo = false; };
  }, [escolhido?.codigo]);

  const resultados = useMemo(() => filtrarProdutosParaFila(products, busca, 50), [products, busca]);
  const terceirizadosVisiveis = useMemo(
    () => solicitacoesTerceirizadasEmAberto(terceirizadosLocal, busca),
    [terceirizadosLocal, busca],
  );

  const sug = escolhido ? sugestaoParaFila(escolhido) : null;
  const kgCalculado = sug ? (sug.unidade === 'kg' ? quantidade : Math.round(quantidade * (sug.pesoUn ?? 1) * 10) / 10) : 0;
  const badgeEscolhido = escolhido ? statusBadgeProdutoFila(escolhido) : null;

  const escolherProduto = (p: any) => {
    setEscolhido(p);
    setQuantidade(sugestaoParaFila(p).quantidade);
    setObservacoes('');
    setOrigemDemanda(p.status_produto === 'terceirizado' ? 'terceirizado' : 'manual');
    setTerceirizadoSolicitacaoId(undefined);
    setErro('');
  };

  const escolherSolicitacao = (sol: SolicitacaoTerceirizadoFila) => {
    const prefill = prefillDeSolicitacaoTerceirizada(sol, products);
    setEscolhido(prefill.produto);
    setQuantidade(prefill.quantidade);
    setObservacoes(prefill.observacoes);
    setOrigemDemanda(prefill.origemDemanda);
    setTerceirizadoSolicitacaoId(prefill.terceirizadoSolicitacaoId);
    setErro('');
  };

  const adicionar = async () => {
    if (!escolhido || !sug || !(quantidade > 0)) return;
    setSalvando(true);
    setErro('');
    try {
      const res = await apiFetch('/producao/fila-demandas?confirmar=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codigoProduto: escolhido.codigo,
          descricao: escolhido.descricao || escolhido.codigo,
          quantidade,
          unidade: sug.unidade,
          quantidadeKg: kgCalculado,
          origemDemanda,
          prioridade,
          observacoes: observacoes.trim() || undefined,
          ...(terceirizadoSolicitacaoId ? { terceirizadoSolicitacaoId } : {}),
          ...(sug.base ? { baseCodigo: escolhido.codigo, baseNome: escolhido.descricao } : {}),
        }),
      });
      if (!res.ok) {
        setErro(await mensagemErroServidor(res, 'Não foi possível adicionar à fila.'));
        return;
      }
      await onAdicionado();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível adicionar à fila.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Drawer
      onClose={onClose}
      size="sm"
      title="Adicionar item à fila"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 max-md:min-h-11 text-xs font-bold rounded-lg border border-zinc-200 bg-white text-zinc-700 cursor-pointer">
            Cancelar
          </button>
          <button
            type="button"
            disabled={salvando || !escolhido || !(quantidade > 0)}
            onClick={adicionar}
            className="px-3 py-1.5 max-md:min-h-11 text-xs font-bold rounded-lg bg-zinc-900 text-white disabled:opacity-50 cursor-pointer"
          >
            {salvando ? 'Adicionando...' : 'OK, adicionar'}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 p-4 text-xs">
        {erro && <div className="px-2 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 font-semibold">{erro}</div>}

        {!escolhido ? (
          <div className="flex flex-col gap-3">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-2.5 max-md:top-3.5 text-zinc-400" />
              <input
                autoFocus
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar código (inclusive inativos) ou descrição..."
                className="w-full pl-8 pr-3 py-1.5 max-md:min-h-11 bg-white border border-zinc-200 rounded-lg text-xs focus:outline-hidden focus:ring-1 focus:ring-zinc-400"
              />
            </div>

            {terceirizadosVisiveis.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-zinc-700">
                  <span>Solicitações de Terceirizados em aberto</span>
                  <span className="font-mono text-zinc-500">{terceirizadosVisiveis.length}</span>
                </div>
                <ul className="divide-y divide-zinc-100 border border-zinc-200 rounded-lg max-h-[30dvh] overflow-y-auto">
                  {terceirizadosVisiveis.map((sol) => {
                    const naFila = codigosNaFila.has(String(sol.productCode || '').trim());
                    return (
                      <li key={sol.id}>
                        <button
                          type="button"
                          onClick={() => escolherSolicitacao(sol)}
                          className="w-full flex flex-col gap-1 px-2.5 py-2 max-md:min-h-11 text-left hover:bg-zinc-50 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-zinc-900 truncate">{sol.productDescription || sol.productCode}</span>
                            <span className="font-mono text-[11px] text-zinc-600 shrink-0">{sol.productCode}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                            <span className="px-1.5 py-0.2 rounded bg-zinc-100 text-zinc-700 border border-zinc-200 font-semibold">
                              #{sol.id} · {sol.status || 'SOLICITADO'}
                            </span>
                            <span className="font-semibold text-zinc-700">
                              {Number(sol.quantity || 0).toLocaleString('pt-BR')} {sol.unit || 'UN'}
                            </span>
                            {sol.fornecedor && <span className="truncate max-w-[160px]">{sol.fornecedor}</span>}
                            {naFila && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                Na fila
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {busca.trim() ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-zinc-700">
                  <span>Catálogo (ativos e inativos)</span>
                  <span className="font-mono text-zinc-500">{resultados.length}</span>
                </div>
                {resultados.length === 0 ? (
                  <div className="py-4 text-center text-zinc-400">Nenhum produto encontrado para &ldquo;{busca.trim()}&rdquo;.</div>
                ) : (
                  <ul className="divide-y divide-zinc-100 border border-zinc-200 rounded-lg max-h-[45dvh] overflow-y-auto">
                    {resultados.map((p) => {
                      const badge = statusBadgeProdutoFila(p);
                      const naFila = codigosNaFila.has(String(p.codigo || '').trim());
                      return (
                        <li key={p.codigo}>
                          <button
                            type="button"
                            onClick={() => escolherProduto(p)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 max-md:min-h-11 text-left hover:bg-zinc-50 cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-zinc-900 truncate">{p.descricao}</div>
                              {(badge || naFila) && (
                                <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                  {badge && (
                                    <span className={`px-1.5 py-0.2 rounded border text-[11px] font-semibold ${badge.classe}`}>
                                      {badge.rotulo}
                                    </span>
                                  )}
                                  {naFila && (
                                    <span className="px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                                      Na fila
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-zinc-600 shrink-0">{p.codigo}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-zinc-500">
                Digite o código (ex.: <span className="font-mono">5.13.024</span>) ou descrição para buscar qualquer produto do cadastro, inclusive inativos e linhas ocultas.
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="p-2.5 bg-zinc-50 rounded-lg border border-zinc-200 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-zinc-900 truncate" title={escolhido.descricao}>{escolhido.descricao}</div>
                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                  <span className="font-mono text-[11px] text-zinc-500">{escolhido.codigo}</span>
                  {badgeEscolhido && (
                    <span className={`px-1.5 py-0.2 rounded border text-[11px] font-semibold ${badgeEscolhido.classe}`}>
                      {badgeEscolhido.rotulo}
                    </span>
                  )}
                  {terceirizadoSolicitacaoId && (
                    <span className="px-1.5 py-0.2 rounded bg-zinc-900 text-white text-[11px] font-semibold">
                      Solicitação #{terceirizadoSolicitacaoId}
                    </span>
                  )}
                </div>
              </div>
              {!inicial?.codigo && !inicial?.solicitacao && (
                <button type="button" onClick={() => setEscolhido(null)} className="text-[11px] font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer shrink-0 max-md:min-h-11 px-1">
                  Trocar
                </button>
              )}
            </div>

            {codigosNaFila.has(escolhido.codigo) && (
              <div className="px-2 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 font-semibold">
                Este item já está na fila: a quantidade será substituída.
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="font-bold text-zinc-700">Quantidade ({sug?.unidade === 'kg' ? 'kg' : 'un'})</span>
              <input
                type="number"
                min={1}
                value={quantidade || ''}
                onChange={(e) => setQuantidade(Number(e.target.value))}
                className="px-2 py-1.5 max-md:min-h-11 border border-zinc-200 rounded-lg font-bold"
              />
              {sug?.unidade === 'un' && <span className="text-[11px] text-zinc-500">~{kgCalculado.toLocaleString('pt-BR')} kg de granel</span>}
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-bold text-zinc-700">Prioridade (menor vem primeiro)</span>
              <input
                type="number"
                min={1}
                value={prioridade}
                onChange={(e) => setPrioridade(Math.max(1, Number(e.target.value) || 1))}
                className="px-2 py-1.5 max-md:min-h-11 border border-zinc-200 rounded-lg"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-bold text-zinc-700">Observação</span>
              <textarea
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                rows={2}
                className="px-2 py-1.5 border border-zinc-200 rounded-lg"
              />
            </label>

            <div className="p-2.5 bg-zinc-50 border border-zinc-200 rounded-lg space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold text-zinc-800 text-[11px]">
                <FlaskConical size={13} className="text-zinc-600" />
                <span>Mesma formulação ({mesmaFormula.length})</span>
              </div>
              {loadingMesmaFormula ? (
                <div className="text-[11px] text-zinc-400">Verificando formulações semelhantes...</div>
              ) : mesmaFormula.length === 0 ? (
                <div className="text-[11px] text-zinc-400">Nenhum outro produto com a mesma formulação química.</div>
              ) : (
                <ul className="space-y-1 max-h-36 overflow-y-auto">
                  {mesmaFormula.map((mf) => {
                    const mfBadge = statusBadgeProdutoFila(mf);
                    return (
                      <li key={mf.codigo} className="flex items-center justify-between gap-2 text-[11px] text-zinc-700">
                        <span className="truncate">{mf.descricao}</span>
                        <span className="flex items-center gap-1 shrink-0">
                          {mfBadge && (
                            <span className={`px-1 py-0.2 rounded border text-[11px] font-semibold ${mfBadge.classe}`}>
                              {mfBadge.rotulo}
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-zinc-500">{mf.codigo}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
