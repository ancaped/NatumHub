import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Box,
  FileText,
  Grid3X3,
  Layers,
  MapPin,
  Package,
  ScanBarcode,
  Search,
} from 'lucide-react';
import { StatusBadge, TabelaPainel } from '../../geral/components/ui/ReportKit';
import { agruparLinhas, rotuloLinha, type LinhaBase } from '../../geral/lib/linhas';
import {
  itemCorrespondeLinhaFiltro,
  rotuloGrupoAlocacao,
  rotuloLinhaLimpo,
} from './api';
import { corLinhaVao3d, distribuirEstoquePorAlocacao } from './caixas3d';
import { DesenhoPrateleira3dSvg } from './DesenhoPrateleira3dSvg';
import { Galpao3dOverviewSvg } from './Galpao3dOverviewSvg';
import type { Caixa, Estrutura, PosicaoComItens, ProdutoDimensao } from './types';
import { ehVaoForaMedicaoReal, numFinito } from './utils';

interface MapaEstantesTabProps {
  estruturas: Estrutura[];
  estruturaAtivaId: string;
  onChangeEstrutura: (id: string) => void;
  posicoes: PosicaoComItens[];
  produtos: ProdutoDimensao[];
  caixas?: Caixa[];
  linhasConfigs?: LinhaBase[];
  onSelectPosicao: (pos: PosicaoComItens) => void;
  onAbrirProduto: (p: ProdutoDimensao) => void;
  onAbrirFichaProduto?: (codigo: string) => void;
  onAbrirKit?: (codigo: string, descricao: string) => void;
}

function nomeCurtoEstrutura(nome: string): string {
  return nome
    .replace(/^(?:Galp[aã]o\s+\d+\s*[:—-]\s*)+/i, '')
    .replace(/\s*—\s*/g, ' · ')
    .trim();
}

export function MapaEstantesTab({
  estruturas,
  estruturaAtivaId,
  onChangeEstrutura,
  posicoes,
  produtos,
  caixas = [],
  linhasConfigs = [],
  onSelectPosicao,
  onAbrirProduto,
  onAbrirFichaProduto,
  onAbrirKit,
}: MapaEstantesTabProps) {
  const [sentidoInverso, setSentidoInverso] = useState(false);
  const [busca, setBusca] = useState('');
  const [modoMapa, setModoMapa] = useState<'3d' | 'grade'>('3d');
  const [linhaFiltro, setLinhaFiltro] = useState<string>('ALL');

  const emVisaoGeral = estruturaAtivaId === 'TODAS';
  const termo = busca.trim().toLowerCase();

  const prodPorCodigo = useMemo(() => {
    const m = new Map<string, ProdutoDimensao>();
    for (const p of produtos) m.set(p.codigo, p);
    return m;
  }, [produtos]);

  const estruturaPorId = useMemo(() => {
    const m = new Map<string, Estrutura>();
    for (const e of estruturas) m.set(e.id, e);
    return m;
  }, [estruturas]);

  const resumoGlobal = useMemo(() => {
    const totalPos = estruturas.reduce((acc, e) => acc + numFinito(e.totalPosicoes), 0);
    const ocupPos = estruturas.reduce((acc, e) => acc + numFinito(e.posicoesOcupadas), 0);
    const somaPctPonderada = estruturas.reduce(
      (acc, e) => acc + numFinito(e.ocupacaoMediaPct) * numFinito(e.totalPosicoes),
      0,
    );
    const ocupMedia = totalPos > 0 ? somaPctPonderada / totalPos : 0;
    return { totalPos, ocupPos, ocupMedia };
  }, [estruturas]);

  const estruturaAtiva = useMemo(
    () => estruturas.find((e) => e.id === estruturaAtivaId) ?? null,
    [estruturas, estruturaAtivaId],
  );

  const colunas = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of posicoes) {
      if (!mapa.has(p.coluna)) mapa.set(p.coluna, p.colunaOrdem);
    }
    return Array.from(mapa.entries())
      .sort((a, b) => (sentidoInverso ? b[1] - a[1] : a[1] - b[1]))
      .map((e) => e[0]);
  }, [posicoes, sentidoInverso]);

  const andares = useMemo(
    () => Array.from(new Set(posicoes.map((p) => p.andar))).sort((a, b) => b - a),
    [posicoes],
  );

  const saldos = useMemo(
    () => distribuirEstoquePorAlocacao(posicoes, prodPorCodigo, true),
    [posicoes, prodPorCodigo],
  );

  const opcoesLinhaPrateleira = useMemo(() => {
    if (emVisaoGeral) return [];
    const principaisPresentes = new Set<string>();
    let temKits = false;
    let temColoracao = false;

    const paiPorSub = new Map<string, string>();
    for (const l of linhasConfigs) {
      if (l.linha_principal) paiPorSub.set(l.linha_prefix, l.linha_principal);
    }

    for (const pos of posicoes) {
      for (const it of pos.itens) {
        const prodMeta = prodPorCodigo.get(it.produtoCodigo);
        if (prodMeta?.ehColoracao) {
          temColoracao = true;
          continue;
        }
        if (prodMeta?.ehKit) {
          temKits = true;
          continue;
        }
        const pref = prodMeta?.linhaPrincipal || paiPorSub.get(it.linhaPrefix) || prodMeta?.linhaPrefix || it.linhaPrefix;
        if (pref) principaisPresentes.add(pref);
      }
    }

    const opcoes: Array<{ valor: string; rotulo: string; corSwatch: string }> = [];
    const ordenadas = agruparLinhas(linhasConfigs)
      .filter((g) => g.nivel === 0 && principaisPresentes.has(g.linha.linha_prefix))
      .map((g) => g.linha.linha_prefix);
    const extras = Array.from(principaisPresentes)
      .filter((p) => !ordenadas.includes(p))
      .sort();

    for (const prefix of [...ordenadas, ...extras]) {
      const rot = rotuloLinha(linhasConfigs, prefix);
      const nome =
        rot && rot !== prefix
          ? rot
          : produtos.find((p) => p.linhaPrefix === prefix || p.linhaPrincipal === prefix)?.nomeLinha ||
            prefix;
      opcoes.push({
        valor: prefix,
        rotulo: nome,
        corSwatch: corLinhaVao3d(prefix, false, false).swatch,
      });
    }
    if (temKits) {
      opcoes.push({
        valor: 'kits',
        rotulo: 'Kits',
        corSwatch: corLinhaVao3d(null, true, false).swatch,
      });
    }
    if (temColoracao) {
      opcoes.push({
        valor: 'coloracao',
        rotulo: 'Coloração',
        corSwatch: corLinhaVao3d(null, false, true).swatch,
      });
    }
    return opcoes;
  }, [emVisaoGeral, posicoes, prodPorCodigo, linhasConfigs, produtos]);

  const linhaFiltroAtiva =
    linhaFiltro === 'ALL' || opcoesLinhaPrateleira.some((o) => o.valor === linhaFiltro)
      ? linhaFiltro
      : 'ALL';

  const posByCodigo = useMemo(() => {
    const m = new Map<string, PosicaoComItens>();
    for (const p of posicoes) {
      const codUp = p.codigo.toUpperCase();
      if (!m.has(codUp)) m.set(codUp, p);
      const estNome = estruturaPorId.get(p.estruturaId)?.nome;
      if (estNome) {
        m.set(`${estNome.toUpperCase()} · ${codUp}`, p);
      }
    }
    return m;
  }, [posicoes, estruturaPorId]);

  const produtosAlocadosVisaoGeral = useMemo(() => {
    if (!emVisaoGeral) return [];
    return produtos
      .filter((p) => (p.estruturasAlocadas?.length ?? 0) > 0)
      .filter((p) => {
        if (!termo) return true;
        const pick = (p.enderecosPickingGlobal ?? p.enderecosPicking).join(' ').toLowerCase();
        const pulm = (p.enderecosPulmaoGlobal ?? p.enderecosPulmao).join(' ').toLowerCase();
        return (
          p.codigo.toLowerCase().includes(termo) ||
          p.descricao.toLowerCase().includes(termo) ||
          (p.codigoBarras ?? '').toLowerCase().includes(termo) ||
          pick.includes(termo) ||
          pulm.includes(termo)
        );
      });
  }, [emVisaoGeral, produtos, termo]);

  const posicoesEncontradas = useMemo(() => {
    if (termo.length < 2) return [];
    const exatas: PosicaoComItens[] = [];
    const parciais: PosicaoComItens[] = [];
    for (const pos of posicoes) {
      const cod = pos.codigo.toLowerCase();
      const etq = (pos.etiquetaLivre ?? '').toLowerCase();
      const mot = (pos.reservaMotivo ?? '').toLowerCase();
      if (cod === termo) {
        exatas.push(pos);
      } else if (cod.includes(termo) || etq.includes(termo) || mot.includes(termo)) {
        parciais.push(pos);
      }
    }
    return [...exatas, ...parciais].slice(0, 4);
  }, [posicoes, termo]);

  const produtosEncontrados = useMemo(() => {
    if (termo.length < 2) return [];
    const exatos: ProdutoDimensao[] = [];
    const parciais: ProdutoDimensao[] = [];
    for (const p of produtos) {
      const c = p.codigo.toLowerCase();
      const ean = (p.codigoBarras ?? '').toLowerCase();
      const desc = p.descricao.toLowerCase();
      if (c === termo || (ean !== '' && ean === termo)) {
        exatos.push(p);
      } else if (c.includes(termo) || ean.includes(termo) || desc.includes(termo)) {
        parciais.push(p);
      }
    }
    return [...exatos, ...parciais].slice(0, 5);
  }, [produtos, termo]);

  const handleBuscaKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !termo) return;
    const posDireta = posByCodigo.get(termo.toUpperCase());
    if (posDireta) {
      onSelectPosicao(posDireta);
      return;
    }
    const exato = produtos.find(
      (p) =>
        p.codigo.toLowerCase() === termo ||
        (p.codigoBarras ?? '').toLowerCase() === termo,
    );
    if (!exato) return;
    const primeiroEnd = exato.enderecosPicking[0] ?? exato.enderecosPulmao[0];
    const posProd = primeiroEnd ? posByCodigo.get(primeiroEnd.toUpperCase()) : undefined;
    if (posProd) {
      onSelectPosicao(posProd);
    } else {
      onAbrirProduto(exato);
    }
  };

  const temResultadosRapidos =
    termo.length >= 2 && (posicoesEncontradas.length > 0 || produtosEncontrados.length > 0);

  const posicoesPorAndarColuna = useMemo(() => {
    const m = new Map<string, PosicaoComItens[]>();
    for (const p of posicoes) {
      const key = `${p.andar}:${p.coluna}`;
      const arr = m.get(key);
      if (arr) arr.push(p);
      else m.set(key, [p]);
    }
    for (const arr of m.values()) {
      arr.sort((a, b) => a.nivel - b.nivel);
    }
    return m;
  }, [posicoes]);

  const papelPorAndar = useMemo(() => {
    const m = new Map<number, string>();
    for (const p of posicoes) {
      if (!m.has(p.andar)) m.set(p.andar, p.papel);
    }
    return m;
  }, [posicoes]);

  const slotsPorAndar = useMemo(() => {
    const m = new Map<number, { slots: PosicaoComItens[]; ocupados: number }>();
    for (const andar of andares) {
      const slots = colunas.flatMap(
        (col) => posicoesPorAndarColuna.get(`${andar}:${col}`) ?? [],
      );
      const ocupados = slots.reduce((acc, s) => acc + (s.itens.length > 0 ? 1 : 0), 0);
      m.set(andar, { slots, ocupados });
    }
    return m;
  }, [andares, colunas, posicoesPorAndarColuna]);

  const vaosForaMedicaoComItens = useMemo(
    () =>
      emVisaoGeral
        ? []
        : posicoes.filter((pos) => ehVaoForaMedicaoReal(pos) && pos.itens.length > 0),
    [emVisaoGeral, posicoes],
  );

  const infoGradePorPosId = useMemo(() => {
    const m = new Map<
      string,
      {
        fis: number;
        fut: number;
        est: number;
        corLinha: ReturnType<typeof corLinhaVao3d> | null;
        casaBusca: boolean;
        esmaecido: boolean;
        foraMedicao: boolean;
      }
    >();
    for (const pos of posicoes) {
      let fis = 0;
      let fut = 0;
      let est = 0;
      for (const it of pos.itens) {
        const s = saldos.get(it.id);
        fis += s?.caixasFisico ?? it.totalCaixas;
        fut += s?.caixasFuturo ?? 0;
        est += s?.caixasEstoque ?? it.totalCaixas;
      }
      const primeiro = pos.itens[0];
      const prodPrimeiro = primeiro ? prodPorCodigo.get(primeiro.produtoCodigo) : undefined;
      const corLinha = primeiro
        ? corLinhaVao3d(
            prodPrimeiro?.linhaPrincipal || prodPrimeiro?.linhaPrefix || primeiro.linhaPrefix,
            Boolean(prodPrimeiro?.ehKit),
            Boolean(prodPrimeiro?.ehColoracao),
            false,
            pos.temEstouro,
          )
        : null;

      const casaBusca =
        termo !== '' &&
        (pos.codigo.toLowerCase().includes(termo) ||
          (pos.etiquetaLivre ?? '').toLowerCase().includes(termo) ||
          (pos.reservaMotivo ?? '').toLowerCase().includes(termo) ||
          pos.itens.some(
            (it) =>
              it.produtoCodigo.toLowerCase().includes(termo) ||
              it.produtoDescricao.toLowerCase().includes(termo),
          ));
      const casaLinha =
        linhaFiltroAtiva === 'ALL' ||
        pos.itens.some((it) =>
          itemCorrespondeLinhaFiltro(
            it.produtoCodigo,
            it.linhaPrefix,
            prodPorCodigo.get(it.produtoCodigo),
            linhaFiltroAtiva,
            linhasConfigs,
          ),
        );
      const esmaecido =
        (termo !== '' && !casaBusca) || (linhaFiltroAtiva !== 'ALL' && !casaLinha);
      const foraMedicao = ehVaoForaMedicaoReal(pos);

      m.set(pos.id, { fis, fut, est, corLinha, casaBusca, esmaecido, foraMedicao });
    }
    return m;
  }, [posicoes, saldos, prodPorCodigo, termo, linhaFiltroAtiva, linhasConfigs]);

  return (
    <div className="space-y-2.5">
      {/* Faixa 1: Abas curtas de prateleira em linha única rolável */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-xs no-scrollbar">
        <button
          type="button"
          onClick={() => {
            setLinhaFiltro('ALL');
            onChangeEstrutura('TODAS');
          }}
          className={`px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-xl border font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
            emVisaoGeral
              ? 'bg-zinc-900 text-white border-zinc-900'
              : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Geral</span>
          <span className={`font-mono text-[11px] ${emVisaoGeral ? 'text-zinc-300' : 'text-zinc-400'}`}>
            {Math.round(numFinito(resumoGlobal.ocupMedia))}%
          </span>
        </button>

        {estruturas.map((est) => {
          const ativa = est.id === estruturaAtivaId;
          const nomeCurto = nomeCurtoEstrutura(est.nome);
          const pctTxt =
            est.posicoesOcupadas === 0 ? '—' : `${Math.round(numFinito(est.ocupacaoMediaPct))}%`;
          return (
            <button
              key={est.id}
              type="button"
              onClick={() => {
                setLinhaFiltro('ALL');
                onChangeEstrutura(est.id);
              }}
              className={`px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-xl border font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                ativa
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <span>{nomeCurto}</span>
              <span className={`font-mono text-[11px] ${ativa ? 'text-zinc-300' : 'text-zinc-400'}`}>
                {pctTxt}
              </span>
            </button>
          );
        })}
      </div>

      {/* Acesso rápido ao buscar / bipar */}
      {temResultadosRapidos && (
        <div className="panel-card !p-3 space-y-2 border-zinc-300 bg-zinc-50/80">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-600">
            <ScanBarcode className="h-3.5 w-3.5" />
            Acesso rápido
          </div>

          {posicoesEncontradas.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {posicoesEncontradas.map((pos) => (
                <button
                  key={`qk-pos-${pos.id}`}
                  type="button"
                  onClick={() => onSelectPosicao(pos)}
                  className="px-2.5 py-1.5 min-h-[40px] max-sm:min-h-[44px] rounded-lg bg-white border border-zinc-300 text-zinc-900 font-mono font-bold text-xs flex items-center gap-1.5 hover:bg-zinc-100 cursor-pointer"
                >
                  <MapPin className="h-3 w-3 text-zinc-500" />
                  {emVisaoGeral
                    ? `${nomeCurtoEstrutura(estruturaPorId.get(pos.estruturaId)?.nome ?? pos.estruturaId)} · `
                    : ''}
                  Vão {pos.codigo}
                  <span className="font-sans font-normal text-zinc-500">
                    ({pos.andar}º ·{' '}
                    {pos.itens.length > 0
                      ? `${pos.totalCaixas} cx`
                      : pos.tipoOcupacao === 'misto'
                        ? `misto ${numFinito(pos.ocupacaoManualPct, 50).toFixed(0)}%`
                        : pos.tipoOcupacao === 'reservado'
                          ? 'reservado'
                          : 'livre'}
                    )
                  </span>
                </button>
              ))}
            </div>
          )}

          {produtosEncontrados.length > 0 && (
            <div className="space-y-1.5">
              {produtosEncontrados.map((p) => (
                <div
                  key={p.codigo}
                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-zinc-900">{p.codigo}</span>
                      <span className="font-medium text-zinc-800 truncate">{p.descricao}</span>
                      <StatusBadge variante="aguardando">
                        {rotuloLinhaLimpo(p.linhaPrefix, p, linhasConfigs)}
                      </StatusBadge>
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500 flex flex-wrap gap-2">
                      <span>{p.caixaCodigo ? `CX ${p.caixaCodigo}` : 'Sem caixa'}</span>
                      <span>{p.qtdeCxEfetiva ? `${p.qtdeCxEfetiva} un./cx` : 'Sem un./cx'}</span>
                      <span>Estoque: {Math.round(numFinito(p.estoqueAtual)).toLocaleString('pt-BR')} un</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {(emVisaoGeral
                      ? p.enderecosPickingGlobal ?? p.enderecosPicking
                      : p.enderecosPicking
                    ).map((cod) => {
                      const target = posByCodigo.get(cod.toUpperCase());
                      return (
                        <button
                          key={`qk-pk-${cod}`}
                          type="button"
                          onClick={() => (target ? onSelectPosicao(target) : onAbrirProduto(p))}
                          className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono font-bold text-xs flex items-center gap-1 hover:bg-emerald-100 cursor-pointer"
                        >
                          <MapPin className="h-3 w-3" /> Pick {cod}
                        </button>
                      );
                    })}
                    {(emVisaoGeral
                      ? p.enderecosPulmaoGlobal ?? p.enderecosPulmao
                      : p.enderecosPulmao
                    ).map((cod) => {
                      const target = posByCodigo.get(cod.toUpperCase());
                      return (
                        <button
                          key={`qk-pl-${cod}`}
                          type="button"
                          onClick={() => (target ? onSelectPosicao(target) : onAbrirProduto(p))}
                          className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 font-mono font-bold text-xs flex items-center gap-1 hover:bg-zinc-200 cursor-pointer"
                        >
                          <MapPin className="h-3 w-3" /> Pulmão {cod}
                        </button>
                      );
                    })}
                    {(p.enderecosPickingGlobal?.length ?? p.enderecosPicking.length) === 0 &&
                      (p.enderecosPulmaoGlobal?.length ?? p.enderecosPulmao.length) === 0 && (
                        <button
                          type="button"
                          onClick={() => onAbrirProduto(p)}
                          className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold text-xs cursor-pointer"
                        >
                          Alocar
                        </button>
                      )}
                    {onAbrirFichaProduto && (
                      <button
                        type="button"
                        onClick={() => onAbrirFichaProduto(p.codigo)}
                        className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold text-xs inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileText className="h-3 w-3" /> Ficha
                      </button>
                    )}
                    {p.ehKit && onAbrirKit && (
                      <button
                        type="button"
                        onClick={() => onAbrirKit(p.codigo, p.descricao)}
                        className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold text-xs inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Package className="h-3 w-3" /> Kit
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {emVisaoGeral ? (
        <div className="space-y-3">
          <Galpao3dOverviewSvg
            estruturas={estruturas}
            onSelectEstrutura={(id) => onChangeEstrutura(id)}
          />

          {/* Barra de busca integrada na Visão Geral */}
          <div className="panel-card !p-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1 min-w-0" onKeyDown={handleBuscaKeyDown}>
                <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Bipar código, produto ou vão (ex.: 2.13.036, A1)..."
                  className="w-full pl-8 pr-3 py-2 border border-zinc-200 rounded-xl bg-white text-xs"
                />
              </div>
              <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                {estruturas.length} prateleiras · {resumoGlobal.ocupPos}/{resumoGlobal.totalPos} vãos ({numFinito(resumoGlobal.ocupMedia).toFixed(0)}%)
              </span>
            </div>

            {/* Tabela consolidada multi-prateleira (Desktop) */}
            <div className="hidden md:block">
              <TabelaPainel>
                <thead>
                  <tr>
                    <th>Prateleira</th>
                    <th>Galpão / Zona</th>
                    <th>Grupos Dedicados</th>
                    <th className="text-center">Vãos Ocupados</th>
                    <th className="text-right">Ocupação</th>
                    <th className="text-right">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {estruturas.map((est) => {
                    const pct = Math.round(numFinito(est.ocupacaoMediaPct));
                    return (
                      <tr key={est.id}>
                        <td>
                          <div className="font-bold text-zinc-900">
                            {nomeCurtoEstrutura(est.nome)}
                          </div>
                        </td>
                        <td className="text-xs text-zinc-700">
                          {est.galpao}{' '}
                          <span className="text-zinc-400">
                            · {est.zona === 'afastado' ? 'Secundária' : 'Nobre'}
                          </span>
                        </td>
                        <td>
                          {est.linhasPermitidas.length === 0 ? (
                            <StatusBadge variante="descontinuado">Geral (todas as linhas)</StatusBadge>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {est.linhasPermitidas.map((lp) => (
                                <StatusBadge key={lp} variante="ordem">
                                  {rotuloGrupoAlocacao(lp, linhasConfigs)}
                                </StatusBadge>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="text-center font-mono text-xs">
                          {est.posicoesOcupadas}/{est.totalPosicoes}
                        </td>
                        <td className="text-right font-mono text-xs">
                          <div className="inline-flex items-center gap-2 justify-end">
                            <div className="w-20 h-2 rounded-full bg-zinc-100 overflow-hidden">
                              <div
                                className={`h-full ${
                                  pct >= 90
                                    ? 'bg-amber-500'
                                    : pct > 0
                                      ? 'bg-emerald-500'
                                      : 'bg-zinc-300'
                                }`}
                                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                              />
                            </div>
                            <span className="font-bold text-zinc-900 w-9 text-right">{pct}%</span>
                          </div>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => onChangeEstrutura(est.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-bold cursor-pointer hover:bg-zinc-800"
                          >
                            Abrir
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TabelaPainel>
            </div>

            {/* Cartões multi-prateleira (Mobile) */}
            <div className="md:hidden space-y-2">
              {estruturas.map((est) => {
                const pct = Math.round(numFinito(est.ocupacaoMediaPct));
                return (
                  <div
                    key={est.id}
                    className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-zinc-900 truncate">
                          {nomeCurtoEstrutura(est.nome)}
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          {est.posicoesOcupadas}/{est.totalPosicoes} vãos ({pct}%)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onChangeEstrutura(est.id)}
                        className="px-3 py-2 min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold shrink-0 cursor-pointer"
                      >
                        Abrir
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {est.linhasPermitidas.length === 0 ? (
                        <StatusBadge variante="descontinuado">Geral (todas as linhas)</StatusBadge>
                      ) : (
                        est.linhasPermitidas.map((lp) => (
                          <StatusBadge key={lp} variante="ordem">
                            {rotuloGrupoAlocacao(lp, linhasConfigs)}
                          </StatusBadge>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Endereços globais consolidados por SKU */}
          <div className="panel-card !p-3 sm:!p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-zinc-900">
                Endereços Alocados ({produtosAlocadosVisaoGeral.length} SKUs)
              </h3>
              <span className="text-[11px] text-zinc-500">
                Clique em um endereço para abrir o vão
              </span>
            </div>

            {produtosAlocadosVisaoGeral.length === 0 ? (
              <div className="py-6 text-center text-zinc-500">
                Nenhum SKU alocado encontrado para o filtro atual.
              </div>
            ) : (
              <>
                <div className="hidden md:block">
                  <TabelaPainel>
                    <thead>
                      <tr>
                        <th>Produto</th>
                        <th>Picking</th>
                        <th>Pulmão</th>
                        <th className="text-right">Alocado / Estoque</th>
                      </tr>
                    </thead>
                    <tbody>
                      {produtosAlocadosVisaoGeral.slice(0, 120).map((p) => (
                        <tr key={p.codigo}>
                          <td>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onAbrirProduto(p)}
                                className="text-left hover:underline cursor-pointer min-w-0"
                              >
                                <span className="font-mono font-bold text-zinc-900">{p.codigo}</span>{' '}
                                <span className="text-zinc-700">{p.descricao}</span>
                              </button>
                              {onAbrirFichaProduto && (
                                <button
                                  type="button"
                                  onClick={() => onAbrirFichaProduto(p.codigo)}
                                  className="px-1.5 py-0.5 rounded border border-zinc-200 bg-white hover:bg-zinc-50 text-[11px] font-semibold text-zinc-600 shrink-0 cursor-pointer"
                                  title="Abrir ficha completa do produto"
                                >
                                  Ficha
                                </button>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="flex flex-wrap gap-1">
                              {(p.enderecosPickingGlobal ?? []).length === 0 ? (
                                <span className="text-zinc-400">—</span>
                              ) : (
                                (p.enderecosPickingGlobal ?? []).map((cod) => {
                                  const target = posByCodigo.get(cod.toUpperCase());
                                  return (
                                    <button
                                      key={`vg-pk-${p.codigo}-${cod}`}
                                      type="button"
                                      onClick={() =>
                                        target ? onSelectPosicao(target) : onAbrirProduto(p)
                                      }
                                      className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[11px] font-bold hover:bg-emerald-100 cursor-pointer"
                                    >
                                      {cod}
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="flex flex-wrap gap-1">
                              {(p.enderecosPulmaoGlobal ?? []).length === 0 ? (
                                <span className="text-zinc-400">—</span>
                              ) : (
                                (p.enderecosPulmaoGlobal ?? []).map((cod) => {
                                  const target = posByCodigo.get(cod.toUpperCase());
                                  return (
                                    <button
                                      key={`vg-pl-${p.codigo}-${cod}`}
                                      type="button"
                                      onClick={() =>
                                        target ? onSelectPosicao(target) : onAbrirProduto(p)
                                      }
                                      className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-zinc-800 font-mono text-[11px] font-bold hover:bg-zinc-200 cursor-pointer"
                                    >
                                      {cod}
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </td>
                          <td className="text-right font-mono text-xs">
                            <span className="font-bold text-zinc-900">
                              {numFinito(p.totalCaixasAlocadasGlobal ?? p.totalCaixasAlocadas)} cx
                            </span>{' '}
                            <span className="text-zinc-500">
                              (est. {numFinito(p.estoqueCaixas)} cx)
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </TabelaPainel>
                </div>

                <div className="md:hidden space-y-2">
                  {produtosAlocadosVisaoGeral.slice(0, 80).map((p) => (
                    <div
                      key={p.codigo}
                      className="rounded-xl border border-zinc-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onAbrirProduto(p)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="font-mono font-bold text-zinc-900">{p.codigo}</div>
                          <div className="text-zinc-600 truncate">{p.descricao}</div>
                        </button>
                        {onAbrirFichaProduto && (
                          <button
                            type="button"
                            onClick={() => onAbrirFichaProduto(p.codigo)}
                            className="px-2.5 py-1.5 min-h-[44px] rounded-lg border border-zinc-200 bg-white font-semibold text-[11px] shrink-0"
                          >
                            Ficha
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(p.enderecosPickingGlobal ?? []).map((cod) => {
                          const target = posByCodigo.get(cod.toUpperCase());
                          return (
                            <button
                              key={`vgm-pk-${p.codigo}-${cod}`}
                              type="button"
                              onClick={() =>
                                target ? onSelectPosicao(target) : onAbrirProduto(p)
                              }
                              className="px-2.5 py-1.5 min-h-[44px] rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono font-bold text-[11px]"
                            >
                              Pick {cod}
                            </button>
                          );
                        })}
                        {(p.enderecosPulmaoGlobal ?? []).map((cod) => {
                          const target = posByCodigo.get(cod.toUpperCase());
                          return (
                            <button
                              key={`vgm-pl-${p.codigo}-${cod}`}
                              type="button"
                              onClick={() =>
                                target ? onSelectPosicao(target) : onAbrirProduto(p)
                              }
                              className="px-2.5 py-1.5 min-h-[44px] rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 font-mono font-bold text-[11px]"
                            >
                              Pulmão {cod}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : posicoes.length === 0 ? (
        <div className="panel-card p-8 text-center text-sm text-zinc-500">
          Nenhum vão cadastrado nesta prateleira. Acesse <strong>Galpões & Regras</strong> para gerar a grade.
        </div>
      ) : (
        /* Card único do mapa com Faixa 2 integrada + 3D ou Grade */
        <div className="panel-card !p-3 space-y-2.5">
          {/* Faixa 2: barra única integrada */}
          <div className="space-y-2 border-b border-zinc-100 pb-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative flex-1 min-w-[180px]" onKeyDown={handleBuscaKeyDown}>
                <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Bipar código, produto ou vão..."
                  className="w-full pl-8 pr-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] border border-zinc-200 rounded-xl bg-white text-xs"
                />
              </div>

              <div className="inline-flex rounded-xl border border-zinc-200 bg-zinc-50 p-0.5 text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => setModoMapa('3d')}
                  className={`px-2.5 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    modoMapa === '3d' ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:bg-white'
                  }`}
                >
                  <Box className="h-3.5 w-3.5" />
                  3D
                </button>
                <button
                  type="button"
                  onClick={() => setModoMapa('grade')}
                  className={`px-2.5 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    modoMapa === 'grade' ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:bg-white'
                  }`}
                >
                  <Grid3X3 className="h-3.5 w-3.5" />
                  Grade
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSentidoInverso((v) => !v)}
                title="Alternar sentido das colunas"
                className="px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                {colunas.length >= 2
                  ? `${colunas[0]} → ${colunas[colunas.length - 1]}`
                  : sentidoInverso
                    ? 'Inverso'
                    : 'Padrão'}
              </button>
            </div>

            {opcoesLinhaPrateleira.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setLinhaFiltro('ALL')}
                  className={`px-2.5 py-1 min-h-[30px] max-sm:min-h-[40px] rounded-lg border font-semibold cursor-pointer transition-colors ${
                    linhaFiltroAtiva === 'ALL'
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  Todas
                </button>
                {opcoesLinhaPrateleira.map((op) => {
                  const ativo = linhaFiltroAtiva === op.valor;
                  return (
                    <button
                      key={`flt-ln-${op.valor}`}
                      type="button"
                      onClick={() => setLinhaFiltro(ativo ? 'ALL' : op.valor)}
                      className={`px-2.5 py-1 min-h-[30px] max-sm:min-h-[40px] rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        ativo
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                      }`}
                    >
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: op.corSwatch }}
                      />
                      <span>{op.rotulo}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {vaosForaMedicaoComItens.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-xs text-amber-900">
              <span className="font-semibold">
                Fora da medição real (realocar para ocultar):
              </span>
              {vaosForaMedicaoComItens.map((pos) => (
                <button
                  key={`fora-med-${pos.id}`}
                  type="button"
                  onClick={() => onSelectPosicao(pos)}
                  className="px-2 py-0.5 min-h-[26px] max-sm:min-h-[44px] rounded-lg border border-amber-300 bg-white hover:bg-amber-100/70 font-mono text-[11px] font-bold text-amber-900 cursor-pointer transition-colors"
                >
                  {pos.codigo}
                </button>
              ))}
            </div>
          )}

          {modoMapa === '3d' ? (
            <DesenhoPrateleira3dSvg
              estrutura={estruturaAtiva}
              posicoes={posicoes}
              colunas={colunas}
              andares={andares}
              prodPorCodigo={prodPorCodigo}
              caixas={caixas}
              linhasConfigs={linhasConfigs}
              termoBusca={busca}
              linhaFiltro={linhaFiltroAtiva}
              colorirPorLinha={true}
              semCard={true}
              onSelectPosicao={onSelectPosicao}
            />
          ) : (
            <div className="space-y-3">
              {/* Grade Desktop: colunas x andares */}
              <div className="hidden md:block overflow-x-auto">
                <div className="min-w-[680px] space-y-1.5">
                  <div
                    className="grid gap-1.5 text-[11px] font-mono font-bold text-zinc-500 text-center"
                    style={{
                      gridTemplateColumns: `64px repeat(${colunas.length}, minmax(84px, 1fr))`,
                    }}
                  >
                    <div />
                    {colunas.map((col) => (
                      <div key={`grd-h-${col}`} className="py-1">
                        Col. {col}
                      </div>
                    ))}
                  </div>

                  {andares.map((andar) => {
                    const nivelUnico = andares.length <= 1;
                    return (
                      <div
                        key={`grd-row-${andar}`}
                        className="grid gap-1.5 items-stretch"
                        style={{
                          gridTemplateColumns: `64px repeat(${colunas.length}, minmax(84px, 1fr))`,
                        }}
                      >
                        <div className="flex flex-col items-end justify-center pr-2 text-right">
                          <span className="text-xs font-bold text-zinc-800">
                            {nivelUnico ? 'Pátio' : `${andar}º`}
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            {papelPorAndar.get(andar) === 'pulmao' ? 'Pulmão' : 'Picking'}
                          </span>
                        </div>

                        {colunas.map((col) => {
                          const slots = posicoesPorAndarColuna.get(`${andar}:${col}`) ?? [];

                          return (
                            <div
                              key={`grd-cell-${andar}-${col}`}
                              className="flex flex-col gap-1 min-w-0"
                            >
                              {slots.map((pos) => {
                                const info = infoGradePorPosId.get(pos.id);
                                const fis = info?.fis ?? 0;
                                const fut = info?.fut ?? 0;
                                const est = info?.est ?? 0;
                                const corLinha = info?.corLinha ?? null;
                                const casaBusca = info?.casaBusca ?? false;
                                const esmaecido = info?.esmaecido ?? false;
                                const foraMedicao = info?.foraMedicao ?? false;
                                return (
                                  <button
                                    key={pos.id}
                                    type="button"
                                    onClick={() => onSelectPosicao(pos)}
                                    style={
                                      corLinha
                                        ? { borderLeftColor: corLinha.stroke, borderLeftWidth: 4 }
                                        : undefined
                                    }
                                    className={`w-full text-left rounded-lg border px-2 py-1.5 transition-opacity cursor-pointer ${
                                      pos.temEstouro
                                        ? 'border-red-300 bg-red-50/70'
                                        : casaBusca
                                          ? 'border-zinc-900 ring-2 ring-zinc-900 bg-amber-50/50'
                                          : foraMedicao
                                            ? 'border-amber-300 border-dashed bg-amber-50/50 hover:bg-amber-50/80'
                                            : pos.itens.length > 0
                                              ? 'border-zinc-200 bg-white hover:bg-zinc-50'
                                              : pos.tipoOcupacao === 'reservado'
                                                ? 'border-amber-300 border-dashed bg-amber-50/40 hover:bg-amber-50'
                                                : pos.tipoOcupacao === 'misto'
                                                  ? 'border-zinc-300 bg-zinc-100/70 hover:bg-zinc-100'
                                                  : 'border-zinc-200/80 bg-zinc-50/50 hover:bg-zinc-100/70'
                                    } ${esmaecido ? 'opacity-25' : ''}`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-mono text-[11px] font-bold text-zinc-900">
                                        {pos.codigo}
                                      </span>
                                      <div className="flex items-center gap-1">
                                        {foraMedicao && (
                                          <span className="px-1 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
                                            Fora
                                          </span>
                                        )}
                                        {pos.itens.some((i) => i.fixado) && (
                                          <span className="text-[11px] text-zinc-400">Fixo</span>
                                        )}
                                      </div>
                                    </div>

                                    {pos.itens.length > 0 ? (
                                      <>
                                        <div className="font-mono text-[11px] font-semibold text-zinc-700 truncate">
                                          {pos.itens
                                            .slice(0, 2)
                                            .map((i) => i.produtoCodigo)
                                            .join(', ')}
                                          {pos.itens.length > 2 ? ` +${pos.itens.length - 2}` : ''}
                                        </div>
                                        <div className="font-mono text-[11px] text-zinc-500 truncate">
                                          {fut > 0 ? (
                                            <>
                                              {fis} fís ·{' '}
                                              <span className="text-sky-700 font-semibold">
                                                +{fut} prev
                                              </span>
                                            </>
                                          ) : (
                                            `${est} cx`
                                          )}
                                        </div>
                                      </>
                                    ) : pos.tipoOcupacao === 'misto' ? (
                                      <div className="text-[11px] text-zinc-600 truncate">
                                        Misto {numFinito(pos.ocupacaoManualPct, 50).toFixed(0)}%
                                      </div>
                                    ) : pos.tipoOcupacao === 'reservado' ? (
                                      <div className="text-[11px] text-amber-800 truncate">
                                        Reservado
                                      </div>
                                    ) : (
                                      <div className="text-[11px] text-zinc-400">Livre</div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Grade Mobile: cartões limpos por andar */}
              <div className="md:hidden space-y-3">
                {andares.map((andar) => {
                  const nivelUnico = andares.length <= 1;
                  const grupoAndar = slotsPorAndar.get(andar);
                  const slotsAndar = grupoAndar?.slots ?? [];
                  const ocupadosAndar = grupoAndar?.ocupados ?? 0;
                  return (
                    <div key={`grdm-row-${andar}`} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-bold text-zinc-700 px-0.5">
                        <span>{nivelUnico ? 'Pátio' : `${andar}º Andar`}</span>
                        <span className="text-[11px] font-normal text-zinc-500">
                          {ocupadosAndar}/{slotsAndar.length} ocup.
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {slotsAndar.map((pos) => {
                          const info = infoGradePorPosId.get(pos.id);
                          const fis = info?.fis ?? 0;
                          const fut = info?.fut ?? 0;
                          const est = info?.est ?? 0;
                          const corLinha = info?.corLinha ?? null;
                          const casaBusca = info?.casaBusca ?? false;
                          const esmaecido = info?.esmaecido ?? false;
                          const foraMedicao = info?.foraMedicao ?? false;
                          return (
                            <button
                              key={`m-${pos.id}`}
                              type="button"
                              onClick={() => onSelectPosicao(pos)}
                              style={
                                corLinha
                                  ? { borderLeftColor: corLinha.stroke, borderLeftWidth: 4 }
                                  : undefined
                              }
                              className={`text-left rounded-xl border p-2.5 min-h-[56px] transition-opacity cursor-pointer ${
                                pos.temEstouro
                                  ? 'border-red-300 bg-red-50/70'
                                  : casaBusca
                                    ? 'border-zinc-900 ring-2 ring-zinc-900 bg-amber-50/50'
                                    : foraMedicao
                                      ? 'border-amber-300 border-dashed bg-amber-50/50'
                                      : pos.itens.length > 0
                                        ? 'border-zinc-200 bg-white'
                                        : pos.tipoOcupacao === 'reservado'
                                          ? 'border-amber-300 border-dashed bg-amber-50/40'
                                          : pos.tipoOcupacao === 'misto'
                                            ? 'border-zinc-300 bg-zinc-100/70'
                                            : 'border-zinc-200/80 bg-zinc-50/50'
                              } ${esmaecido ? 'opacity-25' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono text-xs font-bold text-zinc-900">
                                  {pos.codigo}
                                </span>
                                {foraMedicao && (
                                  <span className="px-1 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold">
                                    Fora
                                  </span>
                                )}
                              </div>
                              {pos.itens.length > 0 ? (
                                <>
                                  <div className="font-mono text-[11px] font-semibold text-zinc-700 truncate">
                                    {pos.itens[0].produtoCodigo}
                                    {pos.itens.length > 1 ? ` +${pos.itens.length - 1}` : ''}
                                  </div>
                                  <div className="font-mono text-[11px] text-zinc-500">
                                    {fut > 0 ? `${fis} +${fut} prev` : `${est} cx`}
                                  </div>
                                </>
                              ) : (
                                <div className="text-[11px] text-zinc-400">
                                  {pos.tipoOcupacao === 'misto'
                                    ? `Misto ${numFinito(pos.ocupacaoManualPct, 50).toFixed(0)}%`
                                    : pos.tipoOcupacao === 'reservado'
                                      ? 'Reservado'
                                      : 'Livre'}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
