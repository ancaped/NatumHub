import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LinhaBase } from '../../geral/lib/linhas';
import { itemCorrespondeLinhaFiltro, rotuloLinhaLimpo } from './api';
import {
  corLinhaVao3d,
  coresCaixaFuturo,
  coresItemVao3d,
  distribuirEstoquePorAlocacao,
  gerarLayoutVao3d,
  ordenarCaixas3dPorCamera,
  resumoTipoOcupacaoVao,
  type Caixa3dInstancia,
  type CoresItem3d,
  type LayoutVao3d,
} from './caixas3d';
import {
  calcularLayoutPrateleira3d,
  type ColunaGeo3d,
  type LayoutGeoPrateleira3d,
} from './galpao3dLayout';
import type {
  Caixa,
  Estrutura,
  PosicaoComItens,
  ProdutoDimensao,
} from './types';
import { ehVaoForaMedicaoReal, numFinito } from './utils';

interface DesenhoPrateleira3dSvgProps {
  estrutura: Estrutura | null;
  posicoes: PosicaoComItens[];
  colunas: string[];
  andares: number[];
  prodPorCodigo: Map<string, ProdutoDimensao>;
  caixas?: Caixa[];
  linhasConfigs?: LinhaBase[];
  termoBusca: string;
  linhaFiltro?: string;
  colorirPorLinha?: boolean;
  semCard?: boolean;
  onSelectPosicao: (pos: PosicaoComItens) => void;
}

interface CoresCaixa3d {
  top: string;
  front: string;
  side: string;
  stroke: string;
}

interface Fit3d {
  scale: number;
  offsetX: number;
  offsetY: number;
  vw: number;
  vh: number;
  lblX: number;
}

interface PostGeo3d {
  x: number;
  zMin: number;
  zMax: number;
  braceCol?: string;
  isEnd: boolean;
}

interface VaoCache3d {
  layout: LayoutVao3d;
  caixas: Array<Caixa3dInstancia & { cor: CoresItem3d; produtoCodigo: string }>;
}

interface RotuloFrontalVao {
  id: string;
  codigo: string;
  x: number;
  y: number;
  slotWPx: number;
  opacidade: number;
  vazio: boolean;
  foraMedicao: boolean;
  casaBusca: boolean;
}

const PALETE_H = 11;

function projAxon(x: number, y: number, z: number, dirSign: 1 | -1) {
  return {
    x: x * 0.96 + dirSign * y * 0.62,
    y: -z - y * 0.42,
  };
}

function toPtFit(x: number, y: number, z: number, dirSign: 1 | -1, fit: Fit3d) {
  const p = projAxon(x, y, z, dirSign);
  return {
    x: fit.offsetX + p.x * fit.scale,
    y: fit.offsetY + p.y * fit.scale,
  };
}

function polyStr(pts: Array<{ x: number; y: number }>) {
  return pts.map((p) => `${numFinito(p.x).toFixed(1)},${numFinito(p.y).toFixed(1)}`).join(' ');
}

function Box3D({
  x,
  y,
  z,
  dx,
  dy,
  dz,
  colors,
  dirSign,
  fit,
  strokeWidth = 0.85,
  opacity = 1,
  drawTopFlap = false,
  strokeDasharray,
  dataOrigem,
}: {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  colors: CoresCaixa3d;
  dirSign: 1 | -1;
  fit: Fit3d;
  strokeWidth?: number;
  opacity?: number;
  drawTopFlap?: boolean;
  strokeDasharray?: string;
  dataOrigem?: 'fisico' | 'futuro';
}) {
  const fbl = toPtFit(x, y, z, dirSign, fit);
  const fbr = toPtFit(x + dx, y, z, dirSign, fit);
  const ftl = toPtFit(x, y, z + dz, dirSign, fit);
  const ftr = toPtFit(x + dx, y, z + dz, dirSign, fit);
  const btl = toPtFit(x, y + dy, z + dz, dirSign, fit);
  const btr = toPtFit(x + dx, y + dy, z + dz, dirSign, fit);

  const sidePts =
    dirSign === 1
      ? [fbr, toPtFit(x + dx, y + dy, z, dirSign, fit), btr, ftr]
      : [toPtFit(x, y + dy, z, dirSign, fit), fbl, ftl, btl];

  const flapA =
    dy >= dx
      ? toPtFit(x + dx * 0.5, y + 1.2, z + dz, dirSign, fit)
      : toPtFit(x + 1.2, y + dy * 0.5, z + dz, dirSign, fit);
  const flapB =
    dy >= dx
      ? toPtFit(x + dx * 0.5, y + dy - 1.2, z + dz, dirSign, fit)
      : toPtFit(x + dx - 1.2, y + dy * 0.5, z + dz, dirSign, fit);

  return (
    <g opacity={opacity} data-origem={dataOrigem}>
      <polygon
        points={polyStr(sidePts)}
        fill={colors.side}
        stroke={colors.stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
      <polygon
        points={polyStr([ftl, ftr, btr, btl])}
        fill={colors.top}
        stroke={colors.stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
      {drawTopFlap && (
        <line
          x1={flapA.x}
          y1={flapA.y}
          x2={flapB.x}
          y2={flapB.y}
          stroke={colors.stroke}
          strokeWidth={0.45}
          opacity={0.35}
        />
      )}
      <polygon
        points={polyStr([fbl, fbr, ftr, ftl])}
        fill={colors.front}
        stroke={colors.stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
    </g>
  );
}

/**
 * Palete PBR 3D: versão enxuta (3 Box3D) no panorama geral e completa (tacos + ripas) em modo foco.
 */
function Palete3D({
  x,
  y,
  z,
  dx,
  dy,
  dz,
  dirSign,
  fit,
  detalhado,
}: {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  dirSign: 1 | -1;
  fit: Fit3d;
  detalhado: boolean;
}) {
  const hBot = 2;
  const hDeck = 3;
  const hTaco = Math.max(3, dz - hBot - hDeck);

  const sombraVao: CoresCaixa3d = {
    top: 'hsl(31.4 40.1% 30.8%)',
    front: 'hsl(31.9 46.5% 19.8%)',
    side: 'hsl(30.8 49.4% 15.5%)',
    stroke: 'hsl(30.8 49.4% 15.5%)',
  };
  const baseCor: CoresCaixa3d = {
    top: 'hsl(36 46.8% 60.2%)',
    front: 'hsl(34.9 40.8% 47.1%)',
    side: 'hsl(34.5 45.1% 37.8%)',
    stroke: 'hsl(31.4 40.1% 30.8%)',
  };
  const tampoCor: CoresCaixa3d = {
    top: 'hsl(37.6 59.6% 80.6%)',
    front: 'hsl(36.6 53.4% 68%)',
    side: 'hsl(35.9 44% 54.5%)',
    stroke: 'hsl(33.4 34.1% 35.1%)',
  };

  if (!detalhado) {
    return (
      <g>
        <Box3D x={x} y={y} z={z} dx={dx} dy={dy} dz={hBot} colors={baseCor} dirSign={dirSign} fit={fit} strokeWidth={0.5} />
        <Box3D
          x={x + 2}
          y={y + 4}
          z={z + hBot}
          dx={Math.max(8, dx - 4)}
          dy={Math.max(10, dy - 8)}
          dz={hTaco}
          colors={sombraVao}
          dirSign={dirSign}
          fit={fit}
          strokeWidth={0.45}
        />
        <Box3D x={x} y={y} z={z + hBot + hTaco} dx={dx} dy={dy} dz={hDeck} colors={tampoCor} dirSign={dirSign} fit={fit} strokeWidth={0.55} />
      </g>
    );
  }

  const wTaco = Math.max(7, Math.round(dx * 0.14));
  const dTaco = Math.max(8, Math.round(dy * 0.13));
  const blocoCor: CoresCaixa3d = {
    top: 'hsl(34.9 48.7% 63.3%)',
    front: 'hsl(35.4 41.3% 52.5%)',
    side: 'hsl(34.6 42.6% 42.4%)',
    stroke: 'hsl(31.4 40.1% 30.8%)',
  };
  const frontBlocksX = [x, x + (dx - wTaco) / 2, x + dx - wTaco];
  const orderedFrontX = dirSign === 1 ? frontBlocksX : [...frontBlocksX].reverse();
  const xSideFace = dirSign === 1 ? x + dx - wTaco : x;

  return (
    <g>
      <Box3D x={x} y={y} z={z} dx={dx} dy={dy} dz={hBot} colors={baseCor} dirSign={dirSign} fit={fit} strokeWidth={0.55} />
      <Box3D
        x={x + 2}
        y={y + 6}
        z={z + hBot}
        dx={Math.max(8, dx - 4)}
        dy={Math.max(10, dy - 12)}
        dz={hTaco}
        colors={sombraVao}
        dirSign={dirSign}
        fit={fit}
        strokeWidth={0.45}
      />
      <Box3D x={xSideFace} y={y + dy - dTaco} z={z + hBot} dx={wTaco} dy={dTaco} dz={hTaco} colors={blocoCor} dirSign={dirSign} fit={fit} strokeWidth={0.5} />
      <Box3D x={xSideFace} y={y + (dy - dTaco) / 2} z={z + hBot} dx={wTaco} dy={dTaco} dz={hTaco} colors={blocoCor} dirSign={dirSign} fit={fit} strokeWidth={0.5} />
      {orderedFrontX.map((bx, bIdx) => (
        <Box3D key={`taco-f-${bIdx}`} x={bx} y={y} z={z + hBot} dx={wTaco} dy={dTaco} dz={hTaco} colors={blocoCor} dirSign={dirSign} fit={fit} strokeWidth={0.5} />
      ))}
      <Box3D x={x} y={y} z={z + hBot + hTaco} dx={dx} dy={dy} dz={hDeck} colors={tampoCor} dirSign={dirSign} fit={fit} strokeWidth={0.65} />
      {[0.25, 0.5, 0.75].map((frac) => {
        const a = toPtFit(x + 2, y + dy * frac, z + dz, dirSign, fit);
        const b = toPtFit(x + dx - 2, y + dy * frac, z + dz, dirSign, fit);
        return (
          <line
            key={`ripa-${frac}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="hsl(35.2 32.2% 45.7%)"
            strokeWidth={0.5}
            opacity={0.55}
          />
        );
      })}
    </g>
  );
}

interface PrateleiraSvgCenaProps {
  estruturaNome: string;
  posicoes: PosicaoComItens[];
  andaresAsc: number[];
  andarEfetivo: number | 'ALL';
  emFoco: boolean;
  nivelUnico: boolean;
  dirSign: 1 | -1;
  termo: string;
  produtosNoFiltro: Set<string> | null;
  zoomMobile: 'inteira' | 'ampliar';
  modoQtd: 'estoque' | 'fisico' | 'capacidade';
  layoutGeo: LayoutGeoPrateleira3d;
  zViewMin: number;
  zViewMax: number;
  fit: Fit3d;
  colsOrdered: ColunaGeo3d[];
  postsOrdered: PostGeo3d[];
  layoutsPorVao: Map<string, VaoCache3d>;
  onSelectPosicao: (pos: PosicaoComItens) => void;
  onSlotHover: (
    e: React.MouseEvent<SVGGElement>,
    pos: PosicaoComItens,
    acessoTxt: string,
  ) => void;
}

const PrateleiraSvgCena = React.memo(function PrateleiraSvgCena({
  estruturaNome,
  posicoes,
  andaresAsc,
  andarEfetivo,
  emFoco,
  nivelUnico,
  dirSign,
  termo,
  produtosNoFiltro,
  zoomMobile,
  modoQtd,
  layoutGeo,
  zViewMin,
  zViewMax,
  fit,
  colsOrdered,
  postsOrdered,
  layoutsPorVao,
  onSelectPosicao,
  onSlotHover,
}: PrateleiraSvgCenaProps) {
  const postThick = 7;
  const beamThick = layoutGeo.vigaH;
  const colIndexPorNome = new Map(layoutGeo.xCols.map((c, idx) => [c.col, idx]));
  const leftColName = layoutGeo.xCols[0]?.col;
  const rotulosFrontais: RotuloFrontalVao[] = [];

  return (
    <svg
      viewBox={`0 0 ${fit.vw} ${fit.vh}`}
      className={
        zoomMobile === 'ampliar'
          ? 'min-w-[820px] w-[820px] md:min-w-0 md:w-full h-auto'
          : 'w-full h-auto'
      }
      role="img"
      aria-label={`Modelo 3D isométrico da prateleira ${estruturaNome}`}
    >
      {/* Piso sob a prateleira (visível no panorama ou ao focar Andar 1) */}
      {(andarEfetivo === 'ALL' || andarEfetivo === layoutGeo.minAndar) && (
        <polygon
          points={polyStr([
            toPtFit(-18, -12, 0, dirSign, fit),
            toPtFit(layoutGeo.totalX + 18, -12, 0, dirSign, fit),
            toPtFit(layoutGeo.totalX + 18, layoutGeo.maxDepth + 16, 0, dirSign, fit),
            toPtFit(-18, layoutGeo.maxDepth + 16, 0, dirSign, fit),
          ])}
          fill="hsl(240 4.8% 95.9%)"
          stroke="hsl(240 4.9% 83.9%)"
          strokeWidth={1}
        />
      )}

      {/* Montantes traseiros azuis + diagonais laterais */}
      {postsOrdered.map((post, i) => {
        const pBase = toPtFit(post.x, layoutGeo.maxDepth, post.zMin, dirSign, fit);
        const pTop = toPtFit(post.x, layoutGeo.maxDepth, post.zMax, dirSign, fit);
        return (
          <g key={`post-back-${i}`}>
            <line
              x1={pBase.x}
              y1={pBase.y}
              x2={pTop.x}
              y2={pTop.y}
              stroke="hsl(225.9 70.7% 40.2%)"
              strokeWidth={2.6}
            />
            {post.isEnd &&
              andaresAsc.map((a) => {
                const slotG = post.braceCol
                  ? layoutGeo.slotGeoPorColAndar.get(`${post.braceCol}:${a}`)
                  : undefined;
                const zb = slotG?.zBase ?? layoutGeo.zBasePorAndar.get(a) ?? 0;
                const h = slotG?.altCm ?? layoutGeo.altPorAndar.get(a) ?? 74;
                const f1 = toPtFit(post.x, 0, zb, dirSign, fit);
                const b2 = toPtFit(post.x, layoutGeo.maxDepth, zb + h, dirSign, fit);
                const b1 = toPtFit(post.x, layoutGeo.maxDepth, zb, dirSign, fit);
                const f2 = toPtFit(post.x, 0, zb + h, dirSign, fit);
                return (
                  <g key={`brace-${i}-${a}`} opacity={0.48}>
                    <line x1={f1.x} y1={f1.y} x2={b2.x} y2={b2.y} stroke="hsl(224.3 76.3% 48%)" strokeWidth={1} />
                    <line x1={b1.x} y1={b1.y} x2={f2.x} y2={f2.y} stroke="hsl(224.3 76.3% 48%)" strokeWidth={1} />
                  </g>
                );
              })}
          </g>
        );
      })}

      {/* Colunas (ordem de oclusão) e andares (de baixo para cima) */}
      {colsOrdered.map((colMeta) => {
        const colIdx = colIndexPorNome.get(colMeta.col) ?? 0;
        const beamX0 = colIdx <= 0 ? 0 : colMeta.x0 - 10;
        const beamW = colMeta.x1 - beamX0;

        return (
          <g key={`col-3d-${colMeta.col}`}>
            {andaresAsc.map((andar) => {
              const slotGeo = layoutGeo.slotGeoPorColAndar.get(`${colMeta.col}:${andar}`);
              const zFloor = slotGeo?.zBase ?? layoutGeo.zBasePorAndar.get(andar) ?? 0;
              const zTrayTop = slotGeo?.zTrayTop ?? layoutGeo.zTrayTopPorAndar.get(andar) ?? zFloor;
              const ehChao = andar === layoutGeo.minAndar;
              const altVao = slotGeo?.altCm ?? layoutGeo.altPorAndar.get(andar) ?? 74;
              const posAndar = posicoes.filter((p) => p.andar === andar);
              const slots = posAndar
                .filter((p) => p.coluna === colMeta.col)
                .sort((a, b) => (dirSign === 1 ? b.nivel - a.nivel : a.nivel - b.nivel));
              const refPos = slots[0] ?? posAndar[0];
              const acessoTxt =
                numFinito(refPos?.cotaBaseCm, zFloor) < 120 ? 'Manual' : 'Empilhadeira';

              const totalColWidth = colMeta.x1 - colMeta.x0;
              const slotCount = Math.max(1, slots.length);
              const slotW = totalColWidth / slotCount;

              return (
                <g key={`cel-${colMeta.col}-${andar}`}>
                  {!ehChao && (
                    <Box3D
                      x={beamX0}
                      y={layoutGeo.maxDepth - 6}
                      z={zFloor}
                      dx={beamW}
                      dy={6}
                      dz={beamThick}
                      colors={{
                        top: 'hsl(32.1 94.6% 43.7%)',
                        front: 'hsl(26 90.5% 37.1%)',
                        side: 'hsl(22.7 82.5% 31.4%)',
                        stroke: 'hsl(21.7 77.8% 26.5%)',
                      }}
                      dirSign={dirSign}
                      fit={fit}
                      strokeWidth={0.5}
                    />
                  )}

                  {slots.map((pos, sIdx) => {
                    const orderIdx = dirSign === 1 ? sIdx : slotCount - 1 - sIdx;
                    const sx = colMeta.x0 + orderIdx * slotW;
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
                    const apagadoBusca = termo !== '' && !casaBusca;
                    const apagadoLinha =
                      produtosNoFiltro !== null &&
                      !pos.itens.some((it) => produtosNoFiltro.has(it.produtoCodigo));
                    const opVao = apagadoBusca ? 0.25 : apagadoLinha ? 0.18 : 1;

                    const {
                      pctMisto,
                      alturaMistoCm: altMisto,
                      ehMistoVazio: slotMistoVazio,
                      ehReservadoVazio: slotReservadoVazio,
                    } = resumoTipoOcupacaoVao(pos, PALETE_H);
                    const compPosRaw = numFinito(pos.comprimentoCm, 120);
                    const compPos = compPosRaw > 0 ? compPosRaw : 120;
                    const pesoComPalete = numFinito(pos.pesoTotalComPaleteKg, 0);
                    const pesoTxt =
                      pesoComPalete > 0
                        ? ` · ~${Math.round(pesoComPalete)} kg`
                        : '';
                    const foraMedicao = ehVaoForaMedicaoReal(pos);
                    const ehVazio =
                      pos.itens.length === 0 && !slotMistoVazio && !slotReservadoVazio;
                    const pMistoLbl = toPtFit(sx + slotW * 0.5, 4, zTrayTop + PALETE_H + altMisto * 0.5, dirSign, fit);
                    const pResLbl = toPtFit(sx + slotW * 0.5, compPos * 0.32, zTrayTop + 4, dirSign, fit);
                    const cachedVao = layoutsPorVao.get(pos.id);
                    const ptSlot = ehChao
                      ? toPtFit(sx + slotW * 0.5, -6, 0, dirSign, fit)
                      : toPtFit(sx + slotW * 0.5, 0, zFloor + beamThick * 0.5, dirSign, fit);
                    rotulosFrontais.push({
                      id: pos.id,
                      codigo: pos.codigo,
                      x: ptSlot.x,
                      y: ptSlot.y,
                      slotWPx: slotW * 0.96 * fit.scale,
                      opacidade: opVao,
                      vazio: ehVazio,
                      foraMedicao,
                      casaBusca,
                    });

                    return (
                      <g
                        key={pos.id}
                        data-slot={pos.codigo}
                        onClick={() => onSelectPosicao(pos)}
                        onMouseEnter={(e) => onSlotHover(e, pos, acessoTxt)}
                        className="cursor-pointer"
                        opacity={opVao}
                      >
                        <title>
                          {`Vão ${pos.codigo} · ${nivelUnico ? 'Pátio' : `Andar ${pos.andar}`} (${acessoTxt}) · ${
                            slotMistoVazio
                              ? `Palete Misto ~${numFinito(pctMisto).toFixed(0)}%${pos.etiquetaLivre ? ` (${pos.etiquetaLivre})` : ''}`
                              : slotReservadoVazio
                                ? `Reservado${pos.reservaMotivo ? `: ${pos.reservaMotivo}` : ''}`
                                : `${numFinito(pos.larguraOcupadaCm).toFixed(0)}/${numFinito(pos.larguraCm)}cm · ${numFinito(pos.totalCaixas)} cx${pesoTxt}`
                          }${foraMedicao ? ' · Fora da medição real' : ''}`}
                        </title>

                        <polygon
                          points={polyStr([
                            toPtFit(sx + 1, 2, zTrayTop, dirSign, fit),
                            toPtFit(sx + slotW - 1, 2, zTrayTop, dirSign, fit),
                            toPtFit(sx + slotW - 1, compPos, zTrayTop, dirSign, fit),
                            toPtFit(sx + 1, compPos, zTrayTop, dirSign, fit),
                          ])}
                          fill={
                            pos.temEstouro
                              ? 'hsl(0 85.7% 97.3%)'
                              : casaBusca || slotReservadoVazio || foraMedicao
                                ? 'hsl(48 96.5% 88.8%)'
                                : 'hsl(0 0% 100%)'
                          }
                          fillOpacity={
                            slotReservadoVazio || foraMedicao
                              ? 0.72
                              : pos.itens.length > 0 || slotMistoVazio
                                ? 0.45
                                : 0.28
                          }
                          stroke={
                            casaBusca
                              ? 'hsl(240 5.9% 10%)'
                              : slotReservadoVazio || foraMedicao
                                ? 'hsl(32.1 94.6% 43.7%)'
                                : pos.compartilhadoFracionado
                                  ? 'hsl(240 3.8% 46.1%)'
                                  : 'hsl(240 4.9% 83.9%)'
                          }
                          strokeWidth={casaBusca ? 1.8 : slotReservadoVazio || foraMedicao ? 1.1 : 0.65}
                          strokeDasharray={
                            slotReservadoVazio || foraMedicao
                              ? '3 2'
                              : pos.compartilhadoFracionado
                                ? '2 2'
                                : undefined
                          }
                        />

                        {slotMistoVazio ? (
                          <>
                            <Palete3D
                              x={sx + 3}
                              y={4}
                              z={zTrayTop}
                              dx={Math.max(20, slotW - 6)}
                              dy={Math.max(40, compPos - 8)}
                              dz={PALETE_H}
                              dirSign={dirSign}
                              fit={fit}
                              detalhado={emFoco}
                            />
                            <Box3D
                              x={sx + 8}
                              y={10}
                              z={zTrayTop + PALETE_H}
                              dx={Math.max(16, slotW - 16)}
                              dy={Math.max(24, compPos - 20)}
                              dz={altMisto}
                              colors={{
                                top: 'hsl(20 5.9% 90%)',
                                front: 'hsl(24 5.7% 82.9%)',
                                side: 'hsl(24 5.4% 63.9%)',
                                stroke: 'hsl(33.3 5.5% 32.4%)',
                              }}
                              dirSign={dirSign}
                              fit={fit}
                              strokeWidth={0.65}
                              opacity={0.94}
                            />
                            <text
                              x={pMistoLbl.x}
                              y={pMistoLbl.y}
                              textAnchor="middle"
                              fontSize={6.5}
                              fontFamily="ui-monospace, monospace"
                              fontWeight={700}
                              fill="hsl(12 6.5% 15.1%)"
                              className="pointer-events-none"
                            >
                              MISTO
                            </text>
                          </>
                        ) : slotReservadoVazio ? (
                          <text
                            x={pResLbl.x}
                            y={pResLbl.y}
                            textAnchor="middle"
                            fontSize={7.2}
                            fontFamily="ui-monospace, monospace"
                            fontWeight={700}
                            fill="hsl(26 90.5% 37.1%)"
                            className="pointer-events-none"
                          >
                            {!emFoco ? 'RES' : 'RESERVADO'}
                          </text>
                        ) : pos.itens.length === 0 ? null : (
                          <>
                            <Palete3D
                              x={sx + 3}
                              y={4}
                              z={zTrayTop}
                              dx={Math.max(20, slotW - 6)}
                              dy={Math.max(40, compPos - 8)}
                              dz={PALETE_H}
                              dirSign={dirSign}
                              fit={fit}
                              detalhado={emFoco}
                            />
                            {cachedVao &&
                            (modoQtd === 'estoque' || modoQtd === 'fisico') &&
                            cachedVao.layout.totalEstoqueVao === 0 ? (
                              <g>
                                <polygon
                                  points={polyStr([
                                    toPtFit(sx + 6, 8, zTrayTop + PALETE_H, dirSign, fit),
                                    toPtFit(sx + slotW - 6, 8, zTrayTop + PALETE_H, dirSign, fit),
                                    toPtFit(sx + slotW - 6, Math.max(22, compPos - 10), zTrayTop + PALETE_H, dirSign, fit),
                                    toPtFit(sx + 6, Math.max(22, compPos - 10), zTrayTop + PALETE_H, dirSign, fit),
                                  ])}
                                  fill="none"
                                  stroke="hsl(240 5% 64.9%)"
                                  strokeWidth={0.8}
                                  strokeDasharray="3 2"
                                />
                                <text
                                  x={toPtFit(sx + slotW * 0.46, compPos * 0.42, zTrayTop + PALETE_H + 2, dirSign, fit).x}
                                  y={toPtFit(sx + slotW * 0.46, compPos * 0.42, zTrayTop + PALETE_H + 2, dirSign, fit).y}
                                  textAnchor="middle"
                                  fontSize={6.6}
                                  fontFamily="ui-monospace, monospace"
                                  fontWeight={600}
                                  fill="hsl(240 3.8% 46.1%)"
                                >
                                  0 cx
                                </text>
                              </g>
                            ) : (
                              <g>
                                {(cachedVao?.caixas ?? []).map((box, bIdx) => {
                                  const foraLinha =
                                    produtosNoFiltro !== null && !produtosNoFiltro.has(box.produtoCodigo);
                                  const opBox = foraLinha
                                    ? 0.18
                                    : box.origem === 'futuro'
                                      ? 0.78
                                      : 1;
                                  return (
                                    <Box3D
                                      key={`cx-${pos.id}-${bIdx}`}
                                      x={box.x}
                                      y={box.y}
                                      z={box.z}
                                      dx={box.dx}
                                      dy={box.dy}
                                      dz={box.dz}
                                      colors={box.cor}
                                      dirSign={dirSign}
                                      fit={fit}
                                      strokeWidth={emFoco ? 0.68 : 0.5}
                                      opacity={opBox}
                                      strokeDasharray={box.origem === 'futuro' ? '2.5 1.5' : undefined}
                                      dataOrigem={box.origem}
                                      drawTopFlap={emFoco && box.dx >= 8 && box.dy >= 8}
                                    />
                                  );
                                })}
                              </g>
                            )}
                          </>
                        )}
                      </g>
                    );
                  })}

                  {!ehChao && (
                    <Box3D
                      x={beamX0}
                      y={0}
                      z={zFloor}
                      dx={beamW}
                      dy={6}
                      dz={beamThick}
                      colors={{
                        top: 'hsl(43.3 96.4% 56.3%)',
                        front: 'hsl(37.7 92.1% 50.2%)',
                        side: 'hsl(32.1 94.6% 43.7%)',
                        stroke: 'hsl(26 90.5% 37.1%)',
                      }}
                      dirSign={dirSign}
                      fit={fit}
                      strokeWidth={0.65}
                    />
                  )}
                </g>
              );
            })}
          </g>
        );
      })}

      {/* Rótulos laterais dos andares alinhados à esquerda da prateleira */}
      {andaresAsc.map((andar) => {
        const slotLeft = leftColName
          ? layoutGeo.slotGeoPorColAndar.get(`${leftColName}:${andar}`)
          : undefined;
        const zFloor = slotLeft?.zBase ?? layoutGeo.zBasePorAndar.get(andar) ?? 0;
        const altVao = slotLeft?.altCm ?? layoutGeo.altPorAndar.get(andar) ?? 74;
        const refPos = posicoes.find((p) => p.andar === andar);
        const acessoTxt =
          numFinito(refPos?.cotaBaseCm, zFloor) < 120 ? 'Manual' : 'Empilhadeira';
        const pLbl = toPtFit(-20, 0, zFloor + altVao * 0.45, dirSign, fit);
        return (
          <g key={`andar-lbl-${andar}`}>
            <text
              x={fit.lblX}
              y={pLbl.y}
              textAnchor="end"
              fontSize={8.8}
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight={700}
              fill="hsl(240 3.7% 15.9%)"
            >
              {nivelUnico ? 'Pátio' : `Andar ${andar}`}
            </text>
            <text
              x={fit.lblX}
              y={pLbl.y + 10}
              textAnchor="end"
              fontSize={7.4}
              fontFamily="ui-monospace, monospace"
              fill={acessoTxt === 'Manual' ? 'hsl(142.4 71.8% 29.2%)' : 'hsl(240 5.2% 33.9%)'}
            >
              {acessoTxt}
            </text>
          </g>
        );
      })}

      {/* Montantes frontais azuis */}
      {postsOrdered.map((post, i) => (
        <Box3D
          key={`post-front-${i}`}
          x={post.x - postThick / 2}
          y={-1}
          z={post.zMin}
          dx={postThick}
          dy={7}
          dz={Math.max(10, post.zMax - post.zMin)}
          colors={{
            top: 'hsl(217.2 91.2% 59.8%)',
            front: 'hsl(224.3 76.3% 48%)',
            side: 'hsl(224.4 64.3% 32.9%)',
            stroke: 'hsl(224.4 64.3% 32.9%)',
          }}
          dirSign={dirSign}
          fit={fit}
          strokeWidth={0.6}
        />
      ))}

      {/* Camada frontal de códigos dos vãos (sempre por cima de caixas e paletes) */}
      <g className="pointer-events-none" data-layer="slot-labels-front">
        {rotulosFrontais.map((rot) => {
          const maxPillW = Math.max(16, rot.slotWPx - 6);
          const maxFontBySlot = Math.max(
            5.8,
            Math.min(emFoco ? 8.8 : 7.8, rot.slotWPx * 0.145),
          );
          const maxFontByChars = (maxPillW - 6) / Math.max(1, rot.codigo.length * 0.62);
          const fontSize = Math.max(5.4, Math.min(maxFontBySlot, maxFontByChars));
          const pillW = Math.min(
            maxPillW,
            Math.max(20, rot.codigo.length * fontSize * 0.62 + 9),
          );
          const pillH = Math.max(9.5, fontSize + 4.2);

          const bgFill = rot.foraMedicao
            ? 'hsl(48 100% 96% / 0.94)'
            : rot.vazio
              ? 'hsl(0 0% 100% / 0.86)'
              : 'hsl(0 0% 100% / 0.92)';
          const borderStroke = rot.casaBusca
            ? 'hsl(240 5.9% 10%)'
            : rot.foraMedicao
              ? 'hsl(37.7 92.1% 50.2%)'
              : rot.vazio
                ? 'hsl(240 6% 82%)'
                : 'hsl(240 6% 78%)';
          const textFill = rot.foraMedicao
            ? 'hsl(26 90.5% 32%)'
            : rot.vazio
              ? 'hsl(240 5% 36%)'
              : 'hsl(240 10% 14%)';

          return (
            <g key={`slot-lbl-front-${rot.id}`} opacity={rot.opacidade}>
              <rect
                x={numFinito(rot.x - pillW / 2)}
                y={numFinito(rot.y - pillH / 2)}
                width={numFinito(pillW)}
                height={numFinito(pillH)}
                rx={3}
                fill={bgFill}
                stroke={borderStroke}
                strokeWidth={rot.casaBusca ? 1.25 : rot.foraMedicao ? 1.0 : 0.75}
              />
              <text
                x={numFinito(rot.x)}
                y={numFinito(rot.y)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={numFinito(fontSize)}
                fontFamily="ui-monospace, monospace"
                fontWeight={700}
                fill={textFill}
              >
                {rot.codigo}
              </text>
            </g>
          );
        })}
      </g>

      {/* Rótulos das colunas acima da prateleira */}
      {layoutGeo.xCols.map((c) => {
        const slotFoco =
          andarEfetivo !== 'ALL'
            ? layoutGeo.slotGeoPorColAndar.get(`${c.col}:${andarEfetivo}`)
            : undefined;
        const zTopoCol =
          andarEfetivo === 'ALL'
            ? c.maxZ
            : slotFoco
              ? slotFoco.zTrayTop + slotFoco.altCm + 22
              : zViewMax;
        const pTop = toPtFit(
          (c.x0 + c.x1) / 2,
          layoutGeo.maxDepth * 0.65,
          zTopoCol + 30,
          dirSign,
          fit,
        );
        return (
          <text
            key={`col-lbl-${c.col}`}
            x={pTop.x}
            y={pTop.y}
            textAnchor="middle"
            fontSize={11.5}
            fontFamily="ui-monospace, monospace"
            fontWeight={700}
            fill="hsl(240 5.9% 10%)"
          >
            {c.col}
          </text>
        );
      })}
    </svg>
  );
});

/**
 * Modelo 3D isométrico/axonométrico em SVG leve da prateleira completa:
 * montantes azuis, contraventamento lateral, longarinas laranja, paletes de madeira,
 * caixas individuais dinâmicas com folga real e alternador Estoque | Capacidade.
 */
export function DesenhoPrateleira3dSvg({
  estrutura,
  posicoes,
  colunas,
  andares,
  prodPorCodigo,
  caixas = [],
  linhasConfigs = [],
  termoBusca,
  linhaFiltro = 'ALL',
  colorirPorLinha = true,
  semCard = false,
  onSelectPosicao,
}: DesenhoPrateleira3dSvgProps) {
  const [angulo, setAngulo] = useState<'dir' | 'esq'>('dir');
  const [andarFoco, setAndarFoco] = useState<number | 'ALL'>('ALL');
  const [modoQtd, setModoQtd] = useState<'estoque' | 'fisico' | 'capacidade'>('estoque');
  const [zoomMobile, setZoomMobile] = useState<'inteira' | 'ampliar'>('inteira');
  const [hoveredSlot, setHoveredSlot] = useState<{
    pos: PosicaoComItens;
    leftPx: number;
    topPx: number;
    flipLeft: boolean;
    flipUp: boolean;
    acessoTxt: string;
  } | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const tooltipWrapperRef = useRef<HTMLDivElement | null>(null);

  const termo = termoBusca.trim().toLowerCase();
  const dirSign: 1 | -1 = angulo === 'dir' ? 1 : -1;
  const nivelUnico = andares.length <= 1;
  const andarEfetivo =
    andarFoco !== 'ALL' && andares.includes(andarFoco) ? andarFoco : 'ALL';
  const emFoco = andarEfetivo !== 'ALL';

  useEffect(() => {
    setHoveredSlot(null);
  }, [estrutura?.id, andarEfetivo, angulo, modoQtd]);

  const saldos = useMemo(
    () => distribuirEstoquePorAlocacao(posicoes, prodPorCodigo, modoQtd !== 'fisico'),
    [posicoes, prodPorCodigo, modoQtd],
  );

  const caixaPorId = useMemo(() => {
    const m = new Map<string, Caixa>();
    for (const c of caixas) m.set(c.id, c);
    return m;
  }, [caixas]);

  const andaresAsc = useMemo(() => {
    const asc = [...andares].sort((a, b) => a - b);
    return andarEfetivo === 'ALL' ? asc : asc.filter((a) => a === andarEfetivo);
  }, [andares, andarEfetivo]);

  const layoutGeo = useMemo<LayoutGeoPrateleira3d>(
    () =>
      calcularLayoutPrateleira3d(
        colunas,
        andares,
        posicoes,
        estrutura?.estradoComprimentoCm ?? 120,
        8,
      ),
    [andares, colunas, posicoes, estrutura],
  );

  const { zViewMin, zViewMax } = useMemo(() => {
    if (andarEfetivo === 'ALL') {
      return { zViewMin: 0, zViewMax: layoutGeo.totalZ };
    }
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const c of layoutGeo.xCols) {
      const slotG = layoutGeo.slotGeoPorColAndar.get(`${c.col}:${andarEfetivo}`);
      if (!slotG) continue;
      if (slotG.zBase < minZ) minZ = slotG.zBase;
      if (slotG.zTrayTop + slotG.altCm > maxZ) maxZ = slotG.zTrayTop + slotG.altCm;
    }
    if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
      const zFloor = layoutGeo.zBasePorAndar.get(andarEfetivo) ?? 0;
      const zTray = layoutGeo.zTrayTopPorAndar.get(andarEfetivo) ?? zFloor;
      const alt = layoutGeo.altPorAndar.get(andarEfetivo) ?? 74;
      return {
        zViewMin: Math.max(0, zFloor - 6),
        zViewMax: zTray + alt + 22,
      };
    }
    return {
      zViewMin: Math.max(0, minZ - 6),
      zViewMax: maxZ + 22,
    };
  }, [andarEfetivo, layoutGeo]);

  const fit = useMemo<Fit3d>(() => {
    const { totalX, maxDepth } = layoutGeo;
    const corners: Array<{ x: number; y: number }> = [];
    for (const x of [0, totalX]) {
      for (const y of [0, maxDepth]) {
        for (const z of [zViewMin, zViewMax]) {
          corners.push(projAxon(x, y, z, dirSign));
        }
      }
    }
    const minX = Math.min(...corners.map((c) => c.x));
    const maxX = Math.max(...corners.map((c) => c.x));
    const minY = Math.min(...corners.map((c) => c.y));
    const maxY = Math.max(...corners.map((c) => c.y));
    const rawW = Math.max(1, maxX - minX);
    const rawH = Math.max(1, maxY - minY);

    const padL = 84;
    const padR = 28;
    const padT = 54;
    const padB = 26;
    const targetW = 980 - padL - padR;
    const scale = targetW / rawW;
    const scaleFinal =
      rawH * scale + padT + padB > 490 ? (490 - padT - padB) / rawH : scale;
    const drawW = rawW * scaleFinal;
    const offsetX = padL + (targetW - drawW) / 2 - minX * scaleFinal;
    const offsetY = padT - minY * scaleFinal;
    const vhFinal = Math.round(rawH * scaleFinal + padT + padB);
    const lblX = Math.max(70, offsetX + minX * scaleFinal - 10);

    return { scale: scaleFinal, offsetX, offsetY, vw: 980, vh: vhFinal, lblX };
  }, [layoutGeo, dirSign, zViewMin, zViewMax]);

  const colsOrdered = useMemo(
    () => (dirSign === 1 ? layoutGeo.xCols : [...layoutGeo.xCols].reverse()),
    [layoutGeo.xCols, dirSign],
  );

  const postsOrdered = useMemo<PostGeo3d[]>(() => {
    const n = layoutGeo.xCols.length;
    const list: PostGeo3d[] = [];
    for (let i = 0; i <= n; i += 1) {
      const leftCol = i > 0 ? layoutGeo.xCols[i - 1] : undefined;
      const rightCol = i < n ? layoutGeo.xCols[i] : undefined;
      const x = i === 0 ? 0 : (leftCol?.x1 ?? 0);

      let zMin = zViewMin;
      let zMax = zViewMax;
      if (andarEfetivo === 'ALL') {
        zMin = 0;
        zMax = Math.max(leftCol?.maxZ ?? 0, rightCol?.maxZ ?? 0, 80);
      } else {
        const ls = leftCol
          ? layoutGeo.slotGeoPorColAndar.get(`${leftCol.col}:${andarEfetivo}`)
          : undefined;
        const rs = rightCol
          ? layoutGeo.slotGeoPorColAndar.get(`${rightCol.col}:${andarEfetivo}`)
          : undefined;
        if (ls || rs) {
          zMin = Math.max(
            0,
            Math.min(ls?.zBase ?? Infinity, rs?.zBase ?? Infinity) - 6,
          );
          zMax = Math.max(
            ls ? ls.zTrayTop + ls.altCm + 22 : -Infinity,
            rs ? rs.zTrayTop + rs.altCm + 22 : -Infinity,
          );
        }
      }

      list.push({
        x,
        zMin,
        zMax,
        braceCol: i === 0 ? rightCol?.col : i === n ? leftCol?.col : undefined,
        isEnd: i === 0 || i === n,
      });
    }
    return dirSign === 1 ? list : [...list].reverse();
  }, [layoutGeo, dirSign, andarEfetivo, zViewMin, zViewMax]);

  // Pré-calcula layout 3D e ordenação de caixas de TODOS os vãos ocupados apenas quando dados/modo/ângulo mudam
  const layoutsPorVao = useMemo(() => {
    const mapa = new Map<string, VaoCache3d>();
    const colGeoPorCol = new Map(layoutGeo.xCols.map((c) => [c.col, c]));

    const porAndarCol = new Map<string, PosicaoComItens[]>();
    for (const pos of posicoes) {
      if (pos.itens.length === 0) continue;
      const k = `${pos.andar}:${pos.coluna}`;
      const arr = porAndarCol.get(k);
      if (arr) arr.push(pos);
      else porAndarCol.set(k, [pos]);
    }

    // Mapeia slots por (andar, coluna) considerando todos os vãos (inclusive vazios) para calcular sx e slotW corretos
    const todosPorAndarCol = new Map<string, PosicaoComItens[]>();
    for (const pos of posicoes) {
      const k = `${pos.andar}:${pos.coluna}`;
      const arr = todosPorAndarCol.get(k);
      if (arr) arr.push(pos);
      else todosPorAndarCol.set(k, [pos]);
    }

    for (const [key, slotsOcupados] of porAndarCol.entries()) {
      const slotsTodos = [...(todosPorAndarCol.get(key) ?? slotsOcupados)].sort((a, b) =>
        dirSign === 1 ? b.nivel - a.nivel : a.nivel - b.nivel,
      );
      const colMeta = colGeoPorCol.get(slotsOcupados[0].coluna);
      if (!colMeta) continue;
      const totalColWidth = colMeta.x1 - colMeta.x0;
      const slotCount = Math.max(1, slotsTodos.length);
      const slotW = totalColWidth / slotCount;
      const slotGeo = layoutGeo.slotGeoPorColAndar.get(
        `${colMeta.col}:${slotsOcupados[0].andar}`,
      );
      const zTrayTop =
        slotGeo?.zTrayTop ?? layoutGeo.zTrayTopPorAndar.get(slotsOcupados[0].andar) ?? 0;
      const altVao =
        slotGeo?.altCm ?? layoutGeo.altPorAndar.get(slotsOcupados[0].andar) ?? 74;
      const hDisp = Math.max(10, altVao - PALETE_H);

      slotsTodos.forEach((pos, sIdx) => {
        if (pos.itens.length === 0) return;
        const orderIdx = dirSign === 1 ? sIdx : slotCount - 1 - sIdx;
        const sx = colMeta.x0 + orderIdx * slotW;
        const layout = gerarLayoutVao3d({
          posicao: pos,
          saldos,
          caixaPorId,
          modoQtd,
          usarAmarracao: true,
          zBase: 0,
          alturaMaxCaixasCm: hDisp,
          aplicarCulling: true,
          dirSign,
        });

        const visW = Math.max(20, slotW - 6);
        const compPosRaw = numFinito(pos.comprimentoCm, 120);
        const compPos = compPosRaw > 0 ? compPosRaw : 120;
        const visD = Math.max(30, compPos - 10);
        const scaleX = layout.wVao > 0 ? visW / layout.wVao : 1;
        const scaleY = layout.dVao > 0 ? visD / layout.dVao : 1;

        const todasCaixas: Array<Caixa3dInstancia & { cor: CoresItem3d; produtoCodigo: string }> = [];
        for (const itemLayout of layout.itens) {
          const prodMeta = prodPorCodigo.get(itemLayout.item.produtoCodigo);
          const estouro = itemLayout.item.estouroAltura || pos.temEstouro;
          const linhaKey =
            prodMeta?.linhaPrincipal || prodMeta?.linhaPrefix || itemLayout.item.linhaPrefix;
          for (const box of itemLayout.caixas) {
            todasCaixas.push({
              ...box,
              produtoCodigo: itemLayout.item.produtoCodigo,
              x: sx + 3 + box.x * scaleX,
              y: 5 + box.y * scaleY,
              z: zTrayTop + PALETE_H + box.z,
              dx: box.dx * scaleX,
              dy: box.dy * scaleY,
              dz: box.dz,
              cor:
                box.origem === 'futuro'
                  ? coresCaixaFuturo()
                  : colorirPorLinha && !estouro
                    ? corLinhaVao3d(
                        linhaKey,
                        Boolean(prodMeta?.ehKit),
                        Boolean(prodMeta?.ehColoracao),
                        box.rotacionada,
                      )
                    : coresItemVao3d(
                        itemLayout.itemIndex,
                        layout.itens.length,
                        estouro,
                        Boolean(prodMeta?.ehColoracao),
                        Boolean(prodMeta?.ehKit),
                        box.rotacionada,
                      ),
            });
          }
        }

        mapa.set(pos.id, {
          layout,
          caixas: ordenarCaixas3dPorCamera(todasCaixas, dirSign === 1 ? 35 : -35),
        });
      });
    }

    return mapa;
  }, [posicoes, saldos, caixaPorId, modoQtd, dirSign, layoutGeo, prodPorCodigo, colorirPorLinha]);

  const produtosNoFiltro = useMemo(() => {
    if (!linhaFiltro || linhaFiltro === 'ALL') return null;
    const set = new Set<string>();
    for (const pos of posicoes) {
      for (const it of pos.itens) {
        const prodMeta = prodPorCodigo.get(it.produtoCodigo);
        if (
          itemCorrespondeLinhaFiltro(
            it.produtoCodigo,
            it.linhaPrefix,
            prodMeta,
            linhaFiltro,
            linhasConfigs,
          )
        ) {
          set.add(it.produtoCodigo);
        }
      }
    }
    return set;
  }, [linhaFiltro, posicoes, prodPorCodigo, linhasConfigs]);

  const handleSlotHover = useCallback(
    (
      e: React.MouseEvent<SVGGElement>,
      pos: PosicaoComItens,
      acessoTxt: string,
    ) => {
      const box = tooltipWrapperRef.current?.getBoundingClientRect();
      if (!box || box.width === 0 || box.height === 0) return;
      const relX = e.clientX - box.left;
      const relY = e.clientY - box.top;
      setHoveredSlot({
        pos,
        leftPx: Math.max(12, Math.min(box.width - 12, relX)),
        topPx: Math.max(12, Math.min(box.height - 12, relY)),
        flipLeft: relX > box.width * 0.6,
        flipUp: relY > box.height * 0.45,
        acessoTxt,
      });
    },
    [],
  );

  const hoverLayout = hoveredSlot ? layoutsPorVao.get(hoveredSlot.pos.id)?.layout : undefined;

  return (
    <div className={semCard ? 'space-y-2' : 'panel-card !p-3 space-y-2'}>
      <div className="flex flex-wrap items-center justify-end gap-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setModoQtd('estoque')}
              className={`px-2 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                modoQtd === 'estoque' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
              title="Exibir estoque físico + produção futura chegando (OPs, Quadro e Kits)"
            >
              Estoque + Prod.
            </button>
            <button
              type="button"
              onClick={() => setModoQtd('fisico')}
              className={`px-2 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                modoQtd === 'fisico' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
              title="Exibir apenas estoque físico atual no ERP"
            >
              Só Físico
            </button>
            <button
              type="button"
              onClick={() => setModoQtd('capacidade')}
              className={`px-2 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                modoQtd === 'capacidade' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
              title="Exibir capacidade cheia planejada do vão"
            >
              Capacidade
            </button>
          </div>

          {andares.length > 1 && (
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setAndarFoco('ALL')}
                className={`px-2 max-sm:px-2.5 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                  andarEfetivo === 'ALL' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                }`}
              >
                Todos
              </button>
              {[...andares]
                .sort((a, b) => b - a)
                .map((a) => (
                  <button
                    key={`3d-foco-${a}`}
                    type="button"
                    onClick={() => setAndarFoco(a)}
                    className={`px-2 max-sm:px-2.5 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                      andarEfetivo === a ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                    }`}
                  >
                    {a}º
                  </button>
                ))}
            </div>
          )}

          <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setAngulo('dir')}
              className={`px-2 max-sm:px-2.5 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                angulo === 'dir' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
            >
              Dir.
            </button>
            <button
              type="button"
              onClick={() => setAngulo('esq')}
              className={`px-2 max-sm:px-2.5 py-0.5 max-sm:py-1.5 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                angulo === 'esq' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
            >
              Esq.
            </button>
          </div>

          <div className="md:hidden inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setZoomMobile('inteira')}
              className={`px-2.5 py-1 min-h-[36px] max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                zoomMobile === 'inteira' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
            >
              Inteira
            </button>
            <button
              type="button"
              onClick={() => setZoomMobile('ampliar')}
              className={`px-2.5 py-1 min-h-[36px] max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                zoomMobile === 'ampliar' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
              }`}
            >
              Ampliar
            </button>
          </div>
        </div>
      </div>

      <div
        ref={tooltipWrapperRef}
        className="relative"
        onMouseLeave={() => setHoveredSlot(null)}
      >
        <div
          ref={svgContainerRef}
          className={`rounded-xl border border-zinc-200 bg-zinc-50/40 p-1.5 ${
            zoomMobile === 'ampliar' ? 'overflow-x-auto md:overflow-hidden' : 'overflow-hidden'
          }`}
        >
          <PrateleiraSvgCena
            estruturaNome={estrutura?.nome ?? ''}
            posicoes={posicoes}
            andaresAsc={andaresAsc}
            andarEfetivo={andarEfetivo}
            emFoco={emFoco}
            nivelUnico={nivelUnico}
            dirSign={dirSign}
            termo={termo}
            produtosNoFiltro={produtosNoFiltro}
            zoomMobile={zoomMobile}
            modoQtd={modoQtd}
            layoutGeo={layoutGeo}
            zViewMin={zViewMin}
            zViewMax={zViewMax}
            fit={fit}
            colsOrdered={colsOrdered}
            postsOrdered={postsOrdered}
            layoutsPorVao={layoutsPorVao}
            onSelectPosicao={onSelectPosicao}
            onSlotHover={handleSlotHover}
          />
        </div>

        {/* Tooltip flutuante no hover (Desktop) */}
        {hoveredSlot && (
          <div
            style={{
              left: hoveredSlot.leftPx,
              top: hoveredSlot.topPx,
              transform: `translate(${hoveredSlot.flipLeft ? 'calc(-100% - 10px)' : '12px'}, ${hoveredSlot.flipUp ? 'calc(-100% - 10px)' : '12px'})`,
            }}
            className="hidden md:block pointer-events-none absolute z-20 max-w-[270px] rounded-xl bg-zinc-900/95 px-3 py-2 text-xs text-white shadow-lg border border-zinc-700"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-700/80 pb-1">
              <span className="font-mono font-bold">
                Vão {hoveredSlot.pos.codigo}
                {hoveredSlot.pos.compartilhadoFracionado ? ' · Comp.' : ''}
              </span>
              <span className="text-[11px] text-zinc-300">
                {nivelUnico ? 'Pátio' : `Andar ${hoveredSlot.pos.andar}`} · {hoveredSlot.acessoTxt}
              </span>
            </div>

            {hoveredSlot.pos.itens.length === 0 ? (
              hoveredSlot.pos.tipoOcupacao === 'misto' ? (
                <div className="pt-1.5 space-y-0.5 text-[11px]">
                  <div className="font-semibold text-zinc-100">
                    Palete Misto · ~{numFinito(hoveredSlot.pos.ocupacaoManualPct, 50).toFixed(0)}%
                  </div>
                  <div className="text-zinc-300">
                    {hoveredSlot.pos.etiquetaLivre || 'Carga mista sem SKU fixo'}
                  </div>
                </div>
              ) : hoveredSlot.pos.tipoOcupacao === 'reservado' ? (
                <div className="pt-1.5 space-y-0.5 text-[11px]">
                  <div className="font-semibold text-amber-300">
                    Reservado{hoveredSlot.pos.reservaAte ? ` · prev. ${hoveredSlot.pos.reservaAte}` : ''}
                  </div>
                  <div className="text-zinc-200">
                    {hoveredSlot.pos.reservaMotivo || 'Reserva manual do vão'}
                  </div>
                </div>
              ) : ehVaoForaMedicaoReal(hoveredSlot.pos) ? (
                <p className="pt-1 text-[11px] font-medium text-amber-300">
                  Fora da medição real — não alocar
                </p>
              ) : (
                <p className="pt-1 text-[11px] text-zinc-300">
                  Vão livre · clique para alocar
                </p>
              )
            ) : (
              <div className="mt-1.5 space-y-1">
                {(hoverLayout?.itens ?? []).slice(0, 4).map((itL) => {
                  const it = itL.item;
                  const prodMeta = prodPorCodigo.get(it.produtoCodigo);
                  const estouro = it.estouroAltura || hoveredSlot.pos.temEstouro;
                  const corTip =
                    colorirPorLinha && !estouro
                      ? corLinhaVao3d(
                          prodMeta?.linhaPrincipal || prodMeta?.linhaPrefix || it.linhaPrefix,
                          Boolean(prodMeta?.ehKit),
                          Boolean(prodMeta?.ehColoracao),
                          false,
                        )
                      : coresItemVao3d(
                          itL.itemIndex,
                          hoverLayout?.itens.length ?? hoveredSlot.pos.itens.length,
                          estouro,
                          Boolean(prodMeta?.ehColoracao),
                          Boolean(prodMeta?.ehKit),
                          false,
                        );
                  const linhaNome = rotuloLinhaLimpo(it.linhaPrefix, prodMeta, linhasConfigs);
                  return (
                    <div key={`tip-${it.id}`} className="text-[11px] leading-snug">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-zinc-100 inline-flex items-center gap-1.5">
                          <span
                            className="inline-block w-2.5 h-2.5 rounded-xs shrink-0 border border-white/25"
                            style={{ backgroundColor: corTip.swatch }}
                          />
                          {it.produtoCodigo}
                          {itL.amarrado && (
                            <span className="font-sans text-[11px] font-normal text-zinc-400">
                              · Amarração
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-zinc-300 shrink-0">
                          {itL.futCx > 0
                            ? `Fís. ${itL.fisCx} · Prev. +${itL.futCx} / ${itL.capCx} cx`
                            : `Fís. ${itL.fisCx} / ${itL.capCx} cx`}
                        </span>
                      </div>
                      <div className="truncate text-zinc-300">{it.produtoDescricao}</div>
                      <div className="truncate text-zinc-400">{linhaNome}</div>
                    </div>
                  );
                })}
                {hoveredSlot.pos.itens.length > 4 && (
                  <div className="text-[11px] text-zinc-400">
                    +{hoveredSlot.pos.itens.length - 4} itens neste vão
                  </div>
                )}
                {(hoveredSlot.pos.lotes?.length ?? 0) > 0 && (
                  <div className="border-t border-zinc-700/80 pt-1 text-[11px] font-mono text-amber-200 space-y-0.5">
                    {(hoveredSlot.pos.lotes ?? []).slice(0, 2).map((l) => (
                      <div key={`tip-lote-${l.id}`} className="flex justify-between gap-2">
                        <span>FEFO #{l.lote}</span>
                        <span>
                          {numFinito(l.caixas)}cx
                          {l.dataValidade ? ` · ${l.dataValidade.split('-').reverse().join('/')}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="border-t border-zinc-700/80 pt-1 text-[11px] font-mono text-zinc-300 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {numFinito(hoveredSlot.pos.larguraOcupadaCm).toFixed(0)}/{numFinito(hoveredSlot.pos.larguraCm)}cm
                    {numFinito(hoveredSlot.pos.volumeVaoM3) > 0
                      ? ` · Cub ${numFinito(hoveredSlot.pos.cubagemPct).toFixed(0)}% (${numFinito(hoveredSlot.pos.volumeOcupadoM3).toFixed(2)} m³)`
                      : ''}
                  </span>
                  {numFinito(hoveredSlot.pos.pesoTotalComPaleteKg) > 0 && (
                    <span>~{Math.round(numFinito(hoveredSlot.pos.pesoTotalComPaleteKg))} kg</span>
                  )}
                </div>
                {hoveredSlot.pos.estabilidadeResumo &&
                  hoveredSlot.pos.estabilidadeStatus !== 'vazio' && (
                    <div
                      className={`text-[11px] font-semibold ${
                        hoveredSlot.pos.estabilidadeStatus === 'alerta'
                          ? 'text-red-300'
                          : 'text-emerald-300'
                      }`}
                    >
                      {hoveredSlot.pos.estabilidadeResumo}
                    </div>
                  )}
                {ehVaoForaMedicaoReal(hoveredSlot.pos) && (
                  <div className="text-[11px] font-semibold text-amber-300">
                    Fora da medição real · realocar itens para ocultar
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3.5 pt-0.5 text-xs text-zinc-500">
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block w-3 h-2.5 rounded-xs border"
            style={{ backgroundColor: 'hsl(34 50% 78%)', borderColor: 'hsl(30 40% 35%)' }}
          />{' '}
          Físico (por linha)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-2.5 bg-sky-200 border border-dashed border-sky-700 rounded-xs" /> Previsto (OP/Kit)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-2.5 bg-zinc-200 border border-zinc-700 rounded-xs" /> Kit
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-2.5 bg-amber-100 border border-amber-500 rounded-xs" /> Coloração
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-3 h-2.5 bg-red-50 border border-red-500 rounded-xs" /> Estouro
        </span>
      </div>
    </div>
  );
}
