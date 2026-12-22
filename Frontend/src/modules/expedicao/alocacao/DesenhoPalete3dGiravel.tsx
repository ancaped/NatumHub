import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, RotateCcw, RotateCw } from 'lucide-react';
import {
  coresCaixaFuturo,
  coresItemVao3d,
  criarCamera3d,
  distribuirEstoquePorAlocacao,
  gerarLayoutVao3d,
  ordenarCaixas3dPorCamera,
  projetarPonto3d,
  resumoTipoOcupacaoVao,
  type Caixa3dInstancia,
  type Camera3d,
} from './caixas3d';
import type {
  AlocacaoItemView,
  Caixa,
  PosicaoComItens,
  ProdutoDimensao,
} from './types';
import { numFinito, resumirMotivoAplicacao } from './utils';

interface DesenhoPalete3dGiravelProps {
  posicao: PosicaoComItens;
  posicoes: PosicaoComItens[];
  produtos: ProdutoDimensao[];
  caixas: Caixa[];
}

interface CorFace {
  top: string;
  frontX: string;
  frontY: string;
  stroke: string;
}

interface BoxRender extends Caixa3dInstancia {
  cor: CorFace;
  itemId?: string;
  isPalete?: boolean;
  drawFlap?: boolean;
}

const TACO_COR: CorFace = {
  top: 'hsl(34.9 48.7% 63.3%)',
  frontX: 'hsl(34.6 42.6% 42.4%)',
  frontY: 'hsl(35.4 41.3% 52.5%)',
  stroke: 'hsl(31.4 40.1% 30.8%)',
};

const DECK_COR: CorFace = {
  top: 'hsl(37.6 59.6% 80.6%)',
  frontX: 'hsl(35.9 44% 54.5%)',
  frontY: 'hsl(36.6 53.4% 68%)',
  stroke: 'hsl(33.4 34.1% 35.1%)',
};

const BASE_COR: CorFace = {
  top: 'hsl(36 46.8% 60.2%)',
  frontX: 'hsl(34.5 45.1% 37.8%)',
  frontY: 'hsl(34.9 40.8% 47.1%)',
  stroke: 'hsl(31.4 40.1% 30.8%)',
};

const MISTO_COR: CorFace = {
  top: 'hsl(20 5.9% 90%)',
  frontX: 'hsl(24 5.4% 63.9%)',
  frontY: 'hsl(24 5.7% 82.9%)',
  stroke: 'hsl(33.3 5.5% 32.4%)',
};

function polyStr(pts: Array<{ x: number; y: number }>) {
  return pts.map((p) => `${numFinito(p.x).toFixed(1)},${numFinito(p.y).toFixed(1)}`).join(' ');
}

interface CaixaPaleteSvgProps {
  box: BoxRender;
  cam: Camera3d;
  toPt: (x: number, y: number, z: number) => { x: number; y: number };
  strokeW: number;
  dimmed: boolean;
  onToggleFoco?: (itemId: string) => void;
}

const CaixaPaleteSvg = React.memo(function CaixaPaleteSvg({
  box,
  cam,
  toPt,
  strokeW,
  dimmed,
  onToggleFoco,
}: CaixaPaleteSvgProps) {
  const x0 = box.x;
  const x1 = box.x + box.dx;
  const y0 = box.y;
  const y1 = box.y + box.dy;
  const z0 = box.z;
  const z1 = box.z + box.dz;

  const ehFuturo = !box.isPalete && box.origem === 'futuro';
  const dash = ehFuturo ? '2.5 1.6' : undefined;
  const faces: React.ReactElement[] = [];

  if (cam.wx > 1e-4) {
    faces.push(
      <polygon
        key="px"
        points={polyStr([
          toPt(x1, y0, z0),
          toPt(x1, y1, z0),
          toPt(x1, y1, z1),
          toPt(x1, y0, z1),
        ])}
        fill={box.cor.frontX}
        stroke={box.cor.stroke}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
      />,
    );
  } else if (cam.wx < -1e-4) {
    faces.push(
      <polygon
        key="nx"
        points={polyStr([
          toPt(x0, y0, z0),
          toPt(x0, y1, z0),
          toPt(x0, y1, z1),
          toPt(x0, y0, z1),
        ])}
        fill={box.cor.frontX}
        stroke={box.cor.stroke}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
      />,
    );
  }

  if (cam.wy < -1e-4) {
    faces.push(
      <polygon
        key="ny"
        points={polyStr([
          toPt(x0, y0, z0),
          toPt(x1, y0, z0),
          toPt(x1, y0, z1),
          toPt(x0, y0, z1),
        ])}
        fill={box.cor.frontY}
        stroke={box.cor.stroke}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
      />,
    );
  } else if (cam.wy > 1e-4) {
    faces.push(
      <polygon
        key="py"
        points={polyStr([
          toPt(x0, y1, z0),
          toPt(x1, y1, z0),
          toPt(x1, y1, z1),
          toPt(x0, y1, z1),
        ])}
        fill={box.cor.frontY}
        stroke={box.cor.stroke}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
      />,
    );
  }

  if (cam.wz > 1e-4) {
    const fA =
      box.dy >= box.dx
        ? toPt(x0 + box.dx * 0.5, y0 + 1, z1)
        : toPt(x0 + 1, y0 + box.dy * 0.5, z1);
    const fB =
      box.dy >= box.dx
        ? toPt(x0 + box.dx * 0.5, y1 - 1, z1)
        : toPt(x1 - 1, y0 + box.dy * 0.5, z1);
    faces.push(
      <polygon
        key="pz"
        points={polyStr([
          toPt(x0, y0, z1),
          toPt(x1, y0, z1),
          toPt(x1, y1, z1),
          toPt(x0, y1, z1),
        ])}
        fill={box.cor.top}
        stroke={box.cor.stroke}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
      />,
    );
    if (box.drawFlap) {
      faces.push(
        <line
          key="flap"
          x1={fA.x}
          y1={fA.y}
          x2={fB.x}
          y2={fB.y}
          stroke={box.cor.stroke}
          strokeWidth={0.5}
          opacity={0.4}
        />,
      );
    }
  }

  const focusOp = dimmed ? 0.2 : 1;
  const op = ehFuturo ? focusOp * 0.78 : focusOp;
  const itemId = box.itemId;

  return (
    <g
      opacity={op}
      data-origem={!box.isPalete ? box.origem : undefined}
      onClick={
        itemId && onToggleFoco
          ? (e) => {
              e.stopPropagation();
              onToggleFoco(itemId);
            }
          : undefined
      }
      className={itemId ? 'cursor-pointer' : undefined}
    >
      {faces}
    </g>
  );
});

export function DesenhoPalete3dGiravel({
  posicao,
  posicoes,
  produtos,
  caixas,
}: DesenhoPalete3dGiravelProps) {
  const [yawDeg, setYawDeg] = useState(32);
  const [vistaTopo, setVistaTopo] = useState(false);
  const [usarAmarracao, setUsarAmarracao] = useState(true);
  const [modoQtd, setModoQtd] = useState<'estoque' | 'fisico' | 'capacidade'>('estoque');
  const [camadaMaxVisivel, setCamadaMaxVisivel] = useState<number | 'ALL'>('ALL');
  const [itemFocadoId, setItemFocadoId] = useState<string | null>(null);
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const dragRef = useRef<{ startX: number; startYaw: number } | null>(null);
  const rafYawRef = useRef<number | null>(null);
  const pendingYawRef = useRef<number>(32);

  useEffect(() => {
    return () => {
      if (rafYawRef.current !== null) {
        window.cancelAnimationFrame(rafYawRef.current);
        rafYawRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setItemFocadoId(null);
    setHoverItemId(null);
  }, [posicao.id]);

  const wVaoRaw = numFinito(posicao.larguraCm, 100);
  const dVaoRaw = numFinito(posicao.comprimentoCm, 120);
  const hVaoRaw = numFinito(posicao.alturaCm, 74);
  const wVao = wVaoRaw > 0 ? wVaoRaw : 100;
  const dVao = dVaoRaw > 0 ? dVaoRaw : 120;
  const hVao = hVaoRaw > 0 ? hVaoRaw : 74;
  const paleteH = 11;
  const { ehMistoVazio, ehReservadoVazio, pctMisto, alturaMistoCm: altMisto } =
    resumoTipoOcupacaoVao(posicao, paleteH);

  const prodPorCodigo = useMemo(() => {
    const m = new Map<string, ProdutoDimensao>();
    for (const p of produtos) m.set(p.codigo, p);
    return m;
  }, [produtos]);

  const caixaPorId = useMemo(() => {
    const m = new Map<string, Caixa>();
    for (const c of caixas) m.set(c.id, c);
    return m;
  }, [caixas]);

  const saldos = useMemo(
    () => distribuirEstoquePorAlocacao(posicoes, prodPorCodigo, modoQtd !== 'fisico'),
    [posicoes, prodPorCodigo, modoQtd],
  );

  const maxCamadasVao = useMemo(
    () =>
      Math.max(
        1,
        ...posicao.itens.map((i) => Math.max(1, Math.round(numFinito(i.camadasAltura, 1)))),
      ),
    [posicao.itens],
  );

  const camadaEfetiva =
    camadaMaxVisivel !== 'ALL' && camadaMaxVisivel <= maxCamadasVao
      ? camadaMaxVisivel
      : 'ALL';

  const handleToggleFoco = useCallback((itemId: string) => {
    setItemFocadoId((cur) => (cur === itemId ? null : itemId));
  }, []);

  const { itensInfo, boxesBase, larguraLivreCm } = useMemo(() => {
    const layout = gerarLayoutVao3d({
      posicao,
      saldos,
      caixaPorId,
      modoQtd,
      usarAmarracao,
      zBase: paleteH,
      alturaMaxCaixasCm: hVao,
      aplicarCulling: false,
      dirSign: 1,
    });

    const totalItens = layout.itens.length;
    const boxes: BoxRender[] = [];
    const infos: Array<{
      item: AlocacaoItemView;
      itemIndex: number;
      estCx: number;
      fisCx: number;
      futCx: number;
      capCx: number;
      amarrado: boolean;
      swatch: string;
      stroke: string;
    }> = [];

    for (const entry of layout.itens) {
      const prod = prodPorCodigo.get(entry.item.produtoCodigo);
      const estouro = entry.item.estouroAltura || posicao.temEstouro;
      const ehColoracao = Boolean(prod?.ehColoracao);
      const ehKit = Boolean(prod?.ehKit);
      const baseCor = coresItemVao3d(
        entry.itemIndex,
        totalItens,
        estouro,
        ehColoracao,
        ehKit,
        false,
      );

      infos.push({
        item: entry.item,
        itemIndex: entry.itemIndex,
        estCx: entry.estCx,
        fisCx: entry.fisCx,
        futCx: entry.futCx,
        capCx: entry.capCx,
        amarrado: entry.amarrado,
        swatch: baseCor.swatch,
        stroke: baseCor.stroke,
      });

      for (const b of entry.caixas) {
        if (camadaEfetiva !== 'ALL' && (b.camada ?? b.iz + 1) > camadaEfetiva) {
          continue;
        }
        const c =
          b.origem === 'futuro'
            ? coresCaixaFuturo()
            : coresItemVao3d(
                entry.itemIndex,
                totalItens,
                estouro,
                ehColoracao,
                ehKit,
                b.rotacionada,
              );
        boxes.push({
          ...b,
          itemId: entry.item.id,
          cor: {
            top: c.top,
            frontX: c.side,
            frontY: c.front,
            stroke: c.stroke,
          },
          drawFlap: b.dx >= 8 && b.dy >= 8,
        });
      }
    }

    return {
      itensInfo: infos,
      boxesBase: boxes,
      larguraLivreCm: layout.larguraLivreCm,
    };
  }, [
    posicao,
    hVao,
    saldos,
    modoQtd,
    prodPorCodigo,
    caixaPorId,
    usarAmarracao,
    camadaEfetiva,
  ]);

  const caixasVisiveis = useMemo(
    () => ordenarCaixas3dPorCamera(boxesBase, yawDeg),
    [boxesBase, yawDeg],
  );

  const activeFocusId = itemFocadoId ?? hoverItemId;
  const itemFocadoObj = useMemo(
    () => (itemFocadoId ? itensInfo.find((i) => i.item.id === itemFocadoId) ?? null : null),
    [itensInfo, itemFocadoId],
  );

  const cam = useMemo(
    () => criarCamera3d(yawDeg, vistaTopo ? 76 : 28),
    [yawDeg, vistaTopo],
  );

  const projHelper = useMemo(() => {
    const cx = wVao / 2;
    const cy = dVao / 2;
    const maxZ = paleteH + hVao + 8;
    const cz = maxZ * 0.44;
    const corners: Array<{ px: number; py: number }> = [];
    for (const x of [-4, wVao + 4]) {
      for (const y of [-28, dVao + 4]) {
        for (const z of [0, maxZ]) {
          corners.push(projetarPonto3d(cam, x, y, z, cx, cy, cz));
        }
      }
    }
    const minX = Math.min(...corners.map((c) => c.px));
    const maxX = Math.max(...corners.map((c) => c.px));
    const minY = Math.min(...corners.map((c) => c.py));
    const maxY = Math.max(...corners.map((c) => c.py));
    const vw = 420;
    const vh = 276;
    const padX = 24;
    const padY = 20;
    const scale = Math.min(
      (vw - padX * 2) / Math.max(1, maxX - minX),
      (vh - padY * 2) / Math.max(1, maxY - minY),
    );
    const ox = vw / 2 - ((minX + maxX) / 2) * scale;
    const oy = vh / 2 - ((minY + maxY) / 2) * scale;

    const toPt = (x: number, y: number, z: number) => {
      const p = projetarPonto3d(cam, x, y, z, cx, cy, cz);
      return { x: ox + p.px * scale, y: oy + p.py * scale };
    };
    return { vw, vh, toPt };
  }, [cam, wVao, dVao, hVao]);

  const tacosPaleteBase = useMemo(() => {
    const wTaco = Math.max(8, Math.round(wVao * 0.13));
    const dTaco = Math.max(9, Math.round(dVao * 0.12));
    const xs = [0, (wVao - wTaco) / 2, wVao - wTaco];
    const ys = [0, (dVao - dTaco) / 2, dVao - dTaco];
    const out: BoxRender[] = [];
    ys.forEach((ty, iy) => {
      xs.forEach((tx, ix) => {
        out.push({
          x: tx,
          y: ty,
          z: 2,
          dx: wTaco,
          dy: dTaco,
          dz: 6,
          ix,
          iy,
          iz: 0,
          rotacionada: false,
          cor: TACO_COR,
          isPalete: true,
        });
      });
    });
    return out;
  }, [wVao, dVao]);

  const tacosPaleteOrdenados = useMemo(
    () => ordenarCaixas3dPorCamera(tacosPaleteBase, yawDeg),
    [tacosPaleteBase, yawDeg],
  );

  const paleteBaseBox = useMemo<BoxRender>(
    () => ({
      x: 0,
      y: 0,
      z: 0,
      dx: wVao,
      dy: dVao,
      dz: 2,
      ix: 0,
      iy: 0,
      iz: 0,
      rotacionada: false,
      cor: BASE_COR,
      isPalete: true,
    }),
    [wVao, dVao],
  );

  const paleteDeckBox = useMemo<BoxRender>(
    () => ({
      x: 0,
      y: 0,
      z: 8,
      dx: wVao,
      dy: dVao,
      dz: 3,
      ix: 0,
      iy: 0,
      iz: 1,
      rotacionada: false,
      cor: DECK_COR,
      isPalete: true,
    }),
    [wVao, dVao],
  );

  const mistoVolBox = useMemo<BoxRender>(
    () => ({
      x: 8,
      y: 8,
      z: paleteH,
      dx: Math.max(20, wVao - 16),
      dy: Math.max(20, dVao - 16),
      dz: altMisto,
      ix: 0,
      iy: 0,
      iz: 0,
      rotacionada: false,
      cor: MISTO_COR,
    }),
    [wVao, dVao, altMisto],
  );

  // Posição das etiquetas sobre o topo de cada pilha de produto
  const pilhaLabels = useMemo(() => {
    const { toPt } = projHelper;
    const labels: Array<{
      itemId: string;
      text: string;
      x: number;
      y: number;
      stroke: string;
      focado: boolean;
      apagado: boolean;
    }> = [];

    for (const info of itensInfo) {
      const boxesItem = caixasVisiveis.filter((b) => b.itemId === info.item.id);
      if (boxesItem.length === 0) continue;
      const maxZ = boxesItem.reduce((m, b) => Math.max(m, numFinito(b.z, 0)), -Infinity);
      const topBoxes = boxesItem.filter((b) => numFinito(b.z, 0) >= maxZ - 1);
      if (topBoxes.length === 0) continue;
      const avgX =
        topBoxes.reduce((s, b) => s + numFinito(b.x, 0) + numFinito(b.dx, 0) * 0.5, 0) / topBoxes.length;
      const avgY =
        topBoxes.reduce((s, b) => s + numFinito(b.y, 0) + numFinito(b.dy, 0) * 0.5, 0) / topBoxes.length;
      const topZ = maxZ + numFinito(topBoxes[0]?.dz, 14) + 2.5;
      const pt = toPt(avgX, avgY, topZ);
      const focado = activeFocusId === info.item.id;
      const showCodigo = itensInfo.length === 1 || focado;
      labels.push({
        itemId: info.item.id,
        text: showCodigo ? info.item.produtoCodigo : `#${info.itemIndex + 1}`,
        x: pt.x,
        y: pt.y,
        stroke: info.stroke,
        focado,
        apagado: Boolean(activeFocusId && !focado),
      });
    }
    return labels;
  }, [itensInfo, caixasVisiveis, projHelper, activeFocusId]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pendingYawRef.current = yawDeg;
    dragRef.current = { startX: e.clientX, startYaw: yawDeg };
    setArrastando(true);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const next = (((dragRef.current.startYaw + dx * 0.65) % 360) + 360) % 360;
    pendingYawRef.current = next;
    if (rafYawRef.current !== null) return;
    rafYawRef.current = window.requestAnimationFrame(() => {
      rafYawRef.current = null;
      setYawDeg(pendingYawRef.current);
    });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (rafYawRef.current !== null) {
      window.cancelAnimationFrame(rafYawRef.current);
      rafYawRef.current = null;
      setYawDeg(pendingYawRef.current);
    }
    dragRef.current = null;
    setArrastando(false);
  };

  const { toPt } = projHelper;

  const pFrenteL = toPt(4, -13, 0);
  const pFrenteR = toPt(wVao - 4, -13, 0);
  const pFrenteLbl = toPt(wVao / 2, -23, 0);

  return (
    <div className="space-y-2">
      {/* Controles 3D girável */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1">
          {!ehMistoVazio && !ehReservadoVazio ? (
            <>
              <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setModoQtd('estoque')}
                  className={`px-2 py-1 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer inline-flex items-center justify-center ${
                    modoQtd === 'estoque' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                  }`}
                  title="Estoque físico + produção futura chegando"
                >
                  Estoque + Prod.
                </button>
                <button
                  type="button"
                  onClick={() => setModoQtd('fisico')}
                  className={`px-2 py-1 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer inline-flex items-center justify-center ${
                    modoQtd === 'fisico' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                  }`}
                  title="Apenas estoque físico atual"
                >
                  Só Físico
                </button>
                <button
                  type="button"
                  onClick={() => setModoQtd('capacidade')}
                  className={`px-2 py-1 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer inline-flex items-center justify-center ${
                    modoQtd === 'capacidade' ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                  }`}
                  title="Capacidade máxima do vão"
                >
                  Capacidade
                </button>
              </div>

              <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setUsarAmarracao(true)}
                  className={`px-2 py-1 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer inline-flex items-center justify-center ${
                    usarAmarracao ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                  }`}
                >
                  Amarração
                </button>
                <button
                  type="button"
                  onClick={() => setUsarAmarracao(false)}
                  className={`px-2 py-1 max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer inline-flex items-center justify-center ${
                    !usarAmarracao ? 'bg-zinc-900 text-white' : 'text-zinc-600'
                  }`}
                >
                  Alinhado
                </button>
              </div>
            </>
          ) : (
            <span className="px-2 py-1 rounded-lg bg-zinc-100 text-zinc-700 font-semibold">
              {ehMistoVazio ? `Palete Misto · ~${numFinito(pctMisto).toFixed(0)}%` : 'Vão reservado'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
            <button
              type="button"
              onClick={() => setYawDeg((d) => (((d - 45) % 360) + 360) % 360)}
              className="px-1.5 py-1 max-sm:min-h-[44px] rounded-md text-zinc-700 hover:bg-zinc-200/70 cursor-pointer flex items-center gap-0.5 font-semibold"
              title="Girar 45° para a esquerda"
              aria-label="Girar -45°"
            >
              <RotateCcw className="h-3 w-3" />
              -45°
            </button>
            <button
              type="button"
              onClick={() => {
                setYawDeg(32);
                setVistaTopo(false);
              }}
              className="px-2 py-1 max-sm:min-h-[44px] rounded-md font-mono font-semibold text-zinc-700 hover:bg-zinc-200/70 cursor-pointer inline-flex items-center justify-center"
              title="Resetar ângulo 3D"
            >
              {Math.round(numFinito(yawDeg, 32))}°
            </button>
            <button
              type="button"
              onClick={() => setYawDeg((d) => (d + 45) % 360)}
              className="px-1.5 py-1 max-sm:min-h-[44px] rounded-md text-zinc-700 hover:bg-zinc-200/70 cursor-pointer flex items-center gap-0.5 font-semibold"
              title="Girar 45° para a direita"
              aria-label="Girar +45°"
            >
              +45°
              <RotateCw className="h-3 w-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setVistaTopo((v) => !v)}
            className={`px-2 py-1 max-sm:min-h-[44px] rounded-lg border font-semibold cursor-pointer flex items-center gap-1 ${
              vistaTopo
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
            }`}
          >
            <Eye className="h-3 w-3" />
            Topo
          </button>
        </div>
      </div>

      {maxCamadasVao > 1 && posicao.itens.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-zinc-500 font-semibold mr-1">Camadas:</span>
          <button
            type="button"
            onClick={() => setCamadaMaxVisivel('ALL')}
            className={`px-2 py-0.5 max-sm:min-h-[44px] rounded-md border font-semibold cursor-pointer inline-flex items-center justify-center ${
              camadaEfetiva === 'ALL'
                ? 'bg-zinc-900 text-white border-zinc-900'
                : 'bg-white text-zinc-600 border-zinc-200'
            }`}
          >
            Todas ({maxCamadasVao})
          </button>
          {Array.from({ length: Math.min(8, maxCamadasVao) }).map((_, i) => {
            const c = i + 1;
            return (
              <button
                key={`cam-${c}`}
                type="button"
                onClick={() => setCamadaMaxVisivel(c)}
                className={`px-2 py-0.5 max-sm:min-h-[44px] rounded-md border font-mono font-semibold cursor-pointer inline-flex items-center justify-center ${
                  camadaEfetiva === c
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-600 border-zinc-200'
                }`}
              >
                C{c}
              </button>
            );
          })}
        </div>
      )}

      {/* Viewport SVG 360° */}
      <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-1.5 overflow-hidden">
        <svg
          viewBox={`0 0 ${projHelper.vw} ${projHelper.vh}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ touchAction: 'none' }}
          className={`w-full h-auto max-h-[250px] select-none ${
            arrastando ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          role="img"
          aria-label={`Palete 3D girável do vão ${posicao.codigo}`}
        >
          {/* Base do vão */}
          <polygon
            points={polyStr([
              toPt(-2, -2, 0),
              toPt(wVao + 2, -2, 0),
              toPt(wVao + 2, dVao + 2, 0),
              toPt(-2, dVao + 2, 0),
            ])}
            fill={ehReservadoVazio ? 'hsl(48 96.5% 88.8%)' : 'hsl(240 4.8% 95.9%)'}
            stroke={ehReservadoVazio ? 'hsl(32.1 94.6% 43.7%)' : 'hsl(240 4.9% 83.9%)'}
            strokeWidth={ehReservadoVazio ? 1.3 : 1}
            strokeDasharray={ehReservadoVazio ? '4 2' : undefined}
          />

          {/* Indicador de frente / corredor */}
          <line
            x1={pFrenteL.x}
            y1={pFrenteL.y}
            x2={pFrenteR.x}
            y2={pFrenteR.y}
            stroke="hsl(240 3.8% 46.1%)"
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
          <text
            x={pFrenteLbl.x}
            y={pFrenteLbl.y}
            textAnchor="middle"
            fontSize={8}
            fontFamily="ui-monospace, monospace"
            fontWeight={700}
            fill="hsl(240 5.2% 33.9%)"
          >
            FRENTE
          </text>

          {/* Palete PBR 3D real girável */}
          <CaixaPaleteSvg
            box={paleteBaseBox}
            cam={cam}
            toPt={toPt}
            strokeW={0.6}
            dimmed={false}
          />

          {tacosPaleteOrdenados.map((t, idx) => (
            <CaixaPaleteSvg
              key={`pal-taco-${idx}`}
              box={t}
              cam={cam}
              toPt={toPt}
              strokeW={0.5}
              dimmed={false}
            />
          ))}

          <CaixaPaleteSvg
            box={paleteDeckBox}
            cam={cam}
            toPt={toPt}
            strokeW={0.7}
            dimmed={false}
          />

          {/* Ripas do tampo */}
          {[0.2, 0.4, 0.6, 0.8].map((frac) => {
            const a = toPt(2, dVao * frac, paleteH);
            const b = toPt(wVao - 2, dVao * frac, paleteH);
            return (
              <line
                key={`deck-ripa-${frac}`}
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

          {/* Faixa livre restante */}
          {!ehMistoVazio && !ehReservadoVazio && larguraLivreCm > 1 && (
            <polygon
              points={polyStr([
                toPt(wVao - larguraLivreCm + 1, 2, paleteH + 0.1),
                toPt(wVao - 1, 2, paleteH + 0.1),
                toPt(wVao - 1, dVao - 2, paleteH + 0.1),
                toPt(wVao - larguraLivreCm + 1, dVao - 2, paleteH + 0.1),
              ])}
              fill="hsl(0 0% 100%)"
              fillOpacity={0.35}
              stroke="hsl(240 3.8% 46.1%)"
              strokeWidth={0.8}
              strokeDasharray="3 2"
            />
          )}

          {/* Volume neutro quando Palete Misto */}
          {ehMistoVazio && (
            <>
              <CaixaPaleteSvg
                box={mistoVolBox}
                cam={cam}
                toPt={toPt}
                strokeW={0.85}
                dimmed={false}
              />
              {(() => {
                const pCentro = toPt(wVao / 2, dVao / 2, paleteH + altMisto + 5);
                return (
                  <g transform={`translate(${pCentro.x.toFixed(1)}, ${pCentro.y.toFixed(1)})`}>
                    <rect
                      x={-34}
                      y={-7}
                      width={68}
                      height={14}
                      rx={4}
                      fill="hsl(240 5.9% 10%)"
                      fillOpacity={0.9}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fontSize={7.8}
                      fontFamily="ui-monospace, monospace"
                      fontWeight={700}
                      fill="hsl(0 0% 100%)"
                    >
                      MISTO {numFinito(pctMisto).toFixed(0)}%
                    </text>
                  </g>
                );
              })()}
            </>
          )}

          {/* Selo central quando Reservado */}
          {ehReservadoVazio &&
            (() => {
              const pCentro = toPt(wVao / 2, dVao / 2, paleteH + hVao * 0.35);
              return (
                <g transform={`translate(${pCentro.x.toFixed(1)}, ${pCentro.y.toFixed(1)})`}>
                  <rect
                    x={-36}
                    y={-8}
                    width={72}
                    height={16}
                    rx={4}
                    fill="hsl(48 96.5% 88.8%)"
                    stroke="hsl(32.1 94.6% 43.7%)"
                    strokeWidth={1}
                  />
                  <text
                    x={0}
                    y={3.2}
                    textAnchor="middle"
                    fontSize={8}
                    fontFamily="ui-monospace, monospace"
                    fontWeight={700}
                    fill="hsl(22.7 82.5% 31.4%)"
                  >
                    RESERVADO
                  </text>
                </g>
              );
            })()}

          {/* Caixas individuais com cores distintas por produto e clique para focar */}
          {caixasVisiveis.map((b, idx) => (
            <CaixaPaleteSvg
              key={`cx-g-${idx}`}
              box={b}
              cam={cam}
              toPt={toPt}
              strokeW={0.65}
              dimmed={Boolean(activeFocusId && b.itemId && activeFocusId !== b.itemId)}
              onToggleFoco={handleToggleFoco}
            />
          ))}

          {/* Envelope tracejado da altura livre do vão */}
          {(() => {
            const zTop = paleteH + hVao;
            const corEnv = posicao.temEstouro ? 'hsl(0 84.2% 60.2%)' : 'hsl(240 5% 64.9%)';
            const segs: Array<
              [{ x: number; y: number; z: number }, { x: number; y: number; z: number }]
            > = [
              [{ x: 0, y: 0, z: paleteH }, { x: 0, y: 0, z: zTop }],
              [{ x: wVao, y: 0, z: paleteH }, { x: wVao, y: 0, z: zTop }],
              [{ x: 0, y: dVao, z: paleteH }, { x: 0, y: dVao, z: zTop }],
              [{ x: wVao, y: dVao, z: paleteH }, { x: wVao, y: dVao, z: zTop }],
              [{ x: 0, y: 0, z: zTop }, { x: wVao, y: 0, z: zTop }],
              [{ x: wVao, y: 0, z: zTop }, { x: wVao, y: dVao, z: zTop }],
              [{ x: wVao, y: dVao, z: zTop }, { x: 0, y: dVao, z: zTop }],
              [{ x: 0, y: dVao, z: zTop }, { x: 0, y: 0, z: zTop }],
            ];
            return segs.map(([pA, pB], idx) => {
              const sA = toPt(pA.x, pA.y, pA.z);
              const sB = toPt(pB.x, pB.y, pB.z);
              return (
                <line
                  key={`env-${idx}`}
                  x1={sA.x}
                  y1={sA.y}
                  x2={sB.x}
                  y2={sB.y}
                  stroke={corEnv}
                  strokeWidth={0.8}
                  strokeDasharray="3 3"
                  opacity={0.55}
                />
              );
            });
          })()}

          {/* Etiquetas de identificação (#1, #2... ou código) sobre cada pilha */}
          {pilhaLabels.map((lbl) => {
            const wPill = Math.max(20, lbl.text.length * 5.2 + 8);
            const hPill = 13;
            return (
              <g
                key={`pilha-lbl-${lbl.itemId}`}
                transform={`translate(${lbl.x.toFixed(1)}, ${(lbl.y - 4).toFixed(1)})`}
                opacity={lbl.apagado ? 0.25 : 1}
                onClick={(e) => {
                  e.stopPropagation();
                  setItemFocadoId((cur) => (cur === lbl.itemId ? null : lbl.itemId));
                }}
                className="cursor-pointer"
              >
                <rect
                  x={-wPill / 2}
                  y={-hPill / 2}
                  width={wPill}
                  height={hPill}
                  rx={4}
                  fill={lbl.focado ? 'hsl(240 5.9% 10%)' : 'hsl(0 0% 100%)'}
                  fillOpacity={0.94}
                  stroke={lbl.focado ? 'hsl(240 5.9% 10%)' : lbl.stroke}
                  strokeWidth={lbl.focado ? 1.1 : 0.85}
                />
                <text
                  x={0}
                  y={3.2}
                  textAnchor="middle"
                  fontSize={7.8}
                  fontFamily="ui-monospace, monospace"
                  fontWeight={700}
                  fill={lbl.focado ? 'hsl(0 0% 100%)' : 'hsl(240 5.9% 10%)'}
                >
                  {lbl.text}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Legenda clicável por produto + foco individual */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600">
          <div className="flex flex-wrap items-center gap-1.5">
            {itensInfo.length === 0 ? (
              ehMistoVazio ? (
                <span className="text-zinc-700 font-medium">
                  Palete Misto (~{numFinito(pctMisto).toFixed(0)}%)
                  {posicao.etiquetaLivre ? ` · ${posicao.etiquetaLivre}` : ''}
                </span>
              ) : ehReservadoVazio ? (
                <span className="text-amber-800 font-medium">
                  Reservado{posicao.reservaAte ? ` (prev. ${posicao.reservaAte})` : ''}
                  {posicao.reservaMotivo ? ` · ${posicao.reservaMotivo}` : ''}
                </span>
              ) : (
                <span className="text-zinc-400">
                  Palete livre ({numFinito(posicao.larguraCm)}×{numFinito(posicao.comprimentoCm)} cm)
                </span>
              )
            ) : (
              itensInfo.map((info) => {
                const selecionado = itemFocadoId === info.item.id;
                const multi = itensInfo.length >= 2;
                const motivoSemAmar =
                  info.item.amarrado === false &&
                  numFinito(info.item.camadasAltura, 1) >= 2 &&
                  Boolean(info.item.motivoAplicacao?.trim())
                    ? resumirMotivoAplicacao(info.item.motivoAplicacao)
                    : '';
                return (
                  <button
                    key={`leg-${info.item.id}`}
                    type="button"
                    onClick={() =>
                      setItemFocadoId((cur) => (cur === info.item.id ? null : info.item.id))
                    }
                    onMouseEnter={() => setHoverItemId(info.item.id)}
                    onMouseLeave={() => setHoverItemId(null)}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 max-sm:min-h-[44px] rounded-lg border text-left cursor-pointer transition-colors ${
                      selecionado
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                    title={
                      motivoSemAmar
                        ? `${info.item.produtoCodigo} — ${info.item.produtoDescricao} · Sem amarração: ${motivoSemAmar}`
                        : `${info.item.produtoCodigo} — ${info.item.produtoDescricao}`
                    }
                  >
                    <span
                      className="inline-block w-2.5 h-2.5 rounded-xs shrink-0 border border-black/20"
                      style={{ backgroundColor: info.swatch }}
                    />
                    {multi && (
                      <span
                        className={`font-mono text-[11px] font-bold ${
                          selecionado ? 'text-zinc-300' : 'text-zinc-500'
                        }`}
                      >
                        #{info.itemIndex + 1}
                      </span>
                    )}
                    <span className="font-mono font-bold">
                      {info.item.produtoCodigo}
                    </span>
                    <span
                      className={`font-mono text-[11px] ${
                        selecionado ? 'text-zinc-300' : 'text-zinc-500'
                      }`}
                    >
                      {info.futCx > 0
                        ? `${info.fisCx} fís · +${info.futCx} prev / ${info.capCx} cx`
                        : `${info.estCx}/${info.capCx} cx`}
                    </span>
                    {usarAmarracao && info.amarrado && (
                      <span
                        className={`px-1 py-0.2 rounded text-[11px] font-semibold ${
                          selecionado
                            ? 'bg-zinc-700 text-zinc-100'
                            : 'bg-zinc-100 text-zinc-700'
                        }`}
                      >
                        Amarração
                      </span>
                    )}
                    {info.item.empilhadoSobre && (
                      <span
                        className={`px-1 py-0.2 rounded text-[11px] font-semibold ${
                          selecionado
                            ? 'bg-zinc-700 text-zinc-100'
                            : 'bg-amber-50 border border-amber-200 text-amber-800'
                        }`}
                      >
                        Sobre {info.item.empilhadoSobre}
                      </span>
                    )}
                    {info.item.alertaEstabilidade && (
                      <span
                        className="px-1 py-0.2 rounded text-[11px] font-semibold bg-red-50 border border-red-200 text-red-700"
                        title={info.item.alertaEstabilidade}
                      >
                        Alerta
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
          {itensInfo
            .filter(
              (info) =>
                info.item.amarrado === false &&
                numFinito(info.item.camadasAltura, 1) >= 2 &&
                Boolean(info.item.motivoAplicacao?.trim()),
            )
            .map((info) => (
              <div
                key={`sem-amar-${info.item.id}`}
                className="text-xs text-zinc-500 leading-snug"
                title={info.item.motivoAplicacao}
              >
                {itensInfo.length >= 2 ? `${info.item.produtoCodigo}: ` : ''}
                Sem amarração ({resumirMotivoAplicacao(info.item.motivoAplicacao)})
              </div>
            ))}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
            {numFinito(posicao.volumeVaoM3) > 0 && (
              <span className="font-mono text-zinc-700">
                Cubagem {numFinito(posicao.volumeOcupadoM3).toFixed(2)}/{numFinito(posicao.volumeVaoM3).toFixed(2)} m³ (
                {numFinito(posicao.cubagemPct).toFixed(0)}%)
              </span>
            )}
            {posicao.estabilidadeResumo && posicao.estabilidadeStatus !== 'vazio' && (
              <span
                className={
                  posicao.estabilidadeStatus === 'alerta'
                    ? 'text-red-700 font-semibold'
                    : 'text-emerald-700 font-semibold'
                }
              >
                {posicao.estabilidadeStatus === 'amarrado'
                  ? 'Amarrado'
                  : posicao.estabilidadeStatus === 'misto_estavel'
                    ? 'Misto seguro'
                    : posicao.estabilidadeStatus === 'alerta'
                      ? 'Alerta estabilidade'
                      : 'Estável'}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-sky-700 font-medium">
              <span className="inline-block w-2.5 h-2.5 bg-sky-200 border border-dashed border-sky-700 rounded-xs" />
              Tracejado = previsto (OP/Quadro/Kit)
            </span>
            <span className="text-zinc-400">
              {posicao.compartilhadoFracionado ? 'Compartilhado · ' : ''}
              {itensInfo.length >= 2 ? 'Clique no item para isolar · ' : ''}
              Arraste para girar 360°
            </span>
          </div>
        </div>

        {itemFocadoObj && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-100/80 px-2.5 py-1.5 text-[11px]">
            <div className="min-w-0 flex items-center gap-1.5">
              <span
                className="inline-block w-2.5 h-2.5 rounded-xs shrink-0 border border-black/20"
                style={{ backgroundColor: itemFocadoObj.swatch }}
              />
              <span className="font-mono font-bold text-zinc-900">
                {itensInfo.length >= 2 ? `#${itemFocadoObj.itemIndex + 1} · ` : ''}
                {itemFocadoObj.item.produtoCodigo}
              </span>
              <span className="truncate text-zinc-700">
                — {itemFocadoObj.item.produtoDescricao}
              </span>
              {itemFocadoObj.item.caixaCodigo && (
                <span className="font-mono text-zinc-500 shrink-0">
                  · CX {itemFocadoObj.item.caixaCodigo}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setItemFocadoId(null)}
              className="font-semibold text-zinc-700 hover:text-zinc-900 underline cursor-pointer shrink-0 max-sm:min-h-[44px] max-sm:px-2 inline-flex items-center"
            >
              Ver todos
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
