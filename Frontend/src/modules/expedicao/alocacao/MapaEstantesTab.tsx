import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Building2, Layers, MapPin, ScanBarcode } from 'lucide-react';
import {
  BotaoAcao,
  FilterBar,
  StatusBadge,
  TabelaPainel,
} from '../../geral/components/ui/ReportKit';
import type { LinhaBase } from '../../geral/lib/linhas';
import { rotuloGrupoAlocacao } from './api';
import { DesenhoPrateleira3dSvg } from './DesenhoPrateleira3dSvg';
import type { Caixa, Estrutura, PosicaoComItens, ProdutoDimensao } from './types';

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
}: MapaEstantesTabProps) {
  const [sentidoInverso, setSentidoInverso] = useState(true);
  const [busca, setBusca] = useState('');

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
    const totalPos = estruturas.reduce((acc, e) => acc + e.totalPosicoes, 0);
    const ocupPos = estruturas.reduce((acc, e) => acc + e.posicoesOcupadas, 0);
    const somaPctPonderada = estruturas.reduce(
      (acc, e) => acc + (e.ocupacaoMediaPct ?? 0) * e.totalPosicoes,
      0,
    );
    const ocupMedia = totalPos > 0 ? somaPctPonderada / totalPos : 0;
    return { totalPos, ocupPos, ocupMedia };
  }, [estruturas]);

  const galpoesAgrupados = useMemo(() => {
    const mapa = new Map<string, Estrutura[]>();
    for (const e of estruturas) {
      const g = e.galpao || 'Galpão 1 (Área Nobre)';
      mapa.set(g, [...(mapa.get(g) ?? []), e]);
    }
    return Array.from(mapa.entries());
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

  return (
    <div className="space-y-2.5">
      {/* Seletor compacto de Galpão / Prateleira + Visão Geral */}
      <div className="panel-card !px-3 !py-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        <button
          type="button"
          onClick={() => onChangeEstrutura('TODAS')}
          className={`px-2.5 py-1 min-h-[34px] max-sm:min-h-[40px] rounded-lg border text-xs font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
            emVisaoGeral
              ? 'bg-zinc-900 text-white border-zinc-900'
              : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Visão Geral</span>
          <span className={`font-mono text-[10px] ${emVisaoGeral ? 'text-zinc-300' : 'text-zinc-400'}`}>
            ({resumoGlobal.ocupPos}/{resumoGlobal.totalPos} · {Math.round(resumoGlobal.ocupMedia)}%)
          </span>
        </button>

        {galpoesAgrupados.map(([galpaoNome, listas]) => {
          const rotuloGalpao = galpaoNome.replace(/\s*\([^)]*\)\s*$/, '').trim();
          return (
            <div key={galpaoNome} className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-zinc-500 flex items-center gap-1">
                <Building2 className="h-3 w-3" />
                {rotuloGalpao}:
              </span>
              {listas.map((est) => {
                const ativa = est.id === estruturaAtivaId;
                return (
                  <button
                    key={est.id}
                    type="button"
                    onClick={() => onChangeEstrutura(est.id)}
                    className={`px-2.5 py-1 min-h-[34px] max-sm:min-h-[40px] rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                      ativa
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    {est.nome}{' '}
                    <span className={`font-mono text-[10px] ${ativa ? 'text-zinc-300' : 'text-zinc-400'}`}>
                      ({est.posicoesOcupadas}/{est.totalPosicoes} · {Math.round(est.ocupacaoMediaPct ?? 0)}%)
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Barra única de busca e sentido das colunas */}
      <div onKeyDown={handleBuscaKeyDown}>
        <FilterBar
          busca={busca}
          onBusca={setBusca}
          placeholder="Bipar EAN, produto ou vão (ex.: 2.13.036, A1)..."
        >
          <BotaoAcao
            onClick={() => setSentidoInverso((v) => !v)}
            title="Alternar ordem das colunas"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            {sentidoInverso ? 'G → A' : 'A → G'}
          </BotaoAcao>
        </FilterBar>
      </div>

      {/* Localização rápida de vãos / leitor de código de barras */}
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
                  className="px-2.5 py-1.5 min-h-[40px] rounded-lg bg-white border border-zinc-300 text-zinc-900 font-mono font-bold text-xs flex items-center gap-1.5 hover:bg-zinc-100 cursor-pointer"
                >
                  <MapPin className="h-3 w-3 text-zinc-500" />
                  {emVisaoGeral ? `${estruturaPorId.get(pos.estruturaId)?.nome ?? pos.estruturaId} · ` : ''}
                  Vão {pos.codigo}
                  <span className="font-sans font-normal text-zinc-500">
                    ({pos.andar}º ·{' '}
                    {pos.itens.length > 0
                      ? `${pos.totalCaixas} cx`
                      : pos.tipoOcupacao === 'misto'
                        ? `misto ${(pos.ocupacaoManualPct ?? 50).toFixed(0)}%`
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
                      <StatusBadge variante="aguardando">{p.grupoAlocacaoNome}</StatusBadge>
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500 flex flex-wrap gap-2">
                      <span>{p.caixaCodigo ? `CX ${p.caixaCodigo}` : 'Sem caixa'}</span>
                      <span>{p.qtdeCxEfetiva ? `${p.qtdeCxEfetiva}/cx` : 'Sem qtde/cx'}</span>
                      <span>Estoque: {Math.round(p.estoqueAtual).toLocaleString('pt-BR')} un</span>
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
                          className="px-2.5 py-1.5 min-h-[40px] rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono font-bold text-xs flex items-center gap-1 hover:bg-emerald-100 cursor-pointer"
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
                          className="px-2.5 py-1.5 min-h-[40px] rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 font-mono font-bold text-xs flex items-center gap-1 hover:bg-zinc-200 cursor-pointer"
                        >
                          <MapPin className="h-3 w-3" /> Pulmão {cod}
                        </button>
                      );
                    })}
                    {!emVisaoGeral &&
                      p.enderecosPicking.length === 0 &&
                      p.enderecosPulmao.length === 0 &&
                      ((p.enderecosPickingGlobal?.length ?? 0) > 0 ||
                        (p.enderecosPulmaoGlobal?.length ?? 0) > 0) && (
                        <>
                          {(p.enderecosPickingGlobal ?? []).map((cod) => (
                            <span
                              key={`qk-gpk-${cod}`}
                              className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[11px] font-semibold"
                            >
                              Pick {cod}
                            </span>
                          ))}
                          {(p.enderecosPulmaoGlobal ?? []).map((cod) => (
                            <span
                              key={`qk-gpl-${cod}`}
                              className="px-2 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-700 font-mono text-[11px] font-semibold"
                            >
                              Pulmão {cod}
                            </span>
                          ))}
                        </>
                      )}
                    {(p.enderecosPickingGlobal?.length ?? p.enderecosPicking.length) === 0 &&
                      (p.enderecosPulmaoGlobal?.length ?? p.enderecosPulmao.length) === 0 && (
                        <button
                          type="button"
                          onClick={() => onAbrirProduto(p)}
                          className="px-2.5 py-1.5 min-h-[40px] rounded-lg bg-zinc-900 text-white font-bold text-xs cursor-pointer"
                        >
                          Alocar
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
          <div className="panel-card !p-3 text-xs text-zinc-700 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Visão Geral multi-prateleira:</strong> acompanhe a ocupação consolidada de todas as estruturas. Para visualizar a estante em 3D ou usar <strong>Organizar</strong>, selecione uma prateleira acima.
            </span>
            <span className="font-mono text-[11px] text-zinc-500">
              {estruturas.length} prateleira(s) · {resumoGlobal.ocupPos}/{resumoGlobal.totalPos} vãos ({resumoGlobal.ocupMedia.toFixed(0)}%)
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
                  <th className="text-right">Ocupação Média</th>
                  <th className="text-center">Alt. Não Medida</th>
                  <th className="text-right">Ação</th>
                </tr>
              </thead>
              <tbody>
                {estruturas.map((est) => {
                  const pct = Math.round(est.ocupacaoMediaPct ?? 0);
                  return (
                    <tr key={est.id}>
                      <td>
                        <div className="font-bold text-zinc-900">{est.nome}</div>
                        <div className="text-[11px] font-mono text-zinc-500">
                          Picking mín. {est.pickingMinCaixas ?? 1} cx · Teto {est.tetoCaixasSku ?? 240} cx/SKU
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
                          <StatusBadge variante="descontinuado">Livre (Todas)</StatusBadge>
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
                      <td className="text-center font-mono text-xs">
                        {(est.posicoesAlturaNaoMedida ?? 0) > 0 ? (
                          <StatusBadge variante="aguardando">
                            {est.posicoesAlturaNaoMedida}
                          </StatusBadge>
                        ) : (
                          <span className="text-zinc-400">0</span>
                        )}
                      </td>
                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => onChangeEstrutura(est.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-bold cursor-pointer hover:bg-zinc-800"
                        >
                          Abrir 3D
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
              const pct = Math.round(est.ocupacaoMediaPct ?? 0);
              return (
                <div key={est.id} className="panel-card !p-3 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-zinc-900 truncate">{est.nome}</div>
                      <div className="text-[11px] text-zinc-500">
                        {est.galpao} · {est.posicoesOcupadas}/{est.totalPosicoes} vãos ({pct}%)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeEstrutura(est.id)}
                      className="px-3 py-2 min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold shrink-0 cursor-pointer"
                    >
                      Abrir 3D
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {est.linhasPermitidas.length === 0 ? (
                      <StatusBadge variante="descontinuado">Livre (Todas)</StatusBadge>
                    ) : (
                      est.linhasPermitidas.map((lp) => (
                        <StatusBadge key={lp} variante="ordem">
                          {rotuloGrupoAlocacao(lp, linhasConfigs)}
                        </StatusBadge>
                      ))
                    )}
                    {(est.posicoesAlturaNaoMedida ?? 0) > 0 && (
                      <StatusBadge variante="aguardando">
                        {est.posicoesAlturaNaoMedida} s/ trena
                      </StatusBadge>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Endereços globais consolidados por SKU */}
          <div className="panel-card !p-3 sm:!p-4 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-zinc-900">
                Endereços Globais Alocados ({produtosAlocadosVisaoGeral.length} SKUs)
              </h3>
              <span className="text-[11px] text-zinc-500">
                Clique em um chip de endereço para abrir o vão correspondente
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
                        <th>Endereços Picking (Global)</th>
                        <th>Endereços Pulmão (Global)</th>
                        <th className="text-right">Alocado / Estoque</th>
                      </tr>
                    </thead>
                    <tbody>
                      {produtosAlocadosVisaoGeral.slice(0, 120).map((p) => (
                        <tr key={p.codigo}>
                          <td>
                            <button
                              type="button"
                              onClick={() => onAbrirProduto(p)}
                              className="text-left hover:underline cursor-pointer"
                            >
                              <span className="font-mono font-bold text-zinc-900">{p.codigo}</span>{' '}
                              <span className="text-zinc-700">{p.descricao}</span>
                            </button>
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
                              {p.totalCaixasAlocadasGlobal ?? p.totalCaixasAlocadas} cx
                            </span>{' '}
                            <span className="text-zinc-500">
                              (est. {p.estoqueCaixas ?? 0} cx)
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
                      <button
                        type="button"
                        onClick={() => onAbrirProduto(p)}
                        className="text-left w-full cursor-pointer"
                      >
                        <div className="font-mono font-bold text-zinc-900">{p.codigo}</div>
                        <div className="text-zinc-600 truncate">{p.descricao}</div>
                      </button>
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
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono font-bold text-[11px]"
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
                              className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 font-mono font-bold text-[11px]"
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
        <DesenhoPrateleira3dSvg
          estrutura={estruturaAtiva}
          posicoes={posicoes}
          colunas={colunas}
          andares={andares}
          prodPorCodigo={prodPorCodigo}
          caixas={caixas}
          termoBusca={busca}
          onSelectPosicao={onSelectPosicao}
        />
      )}
    </div>
  );
}
