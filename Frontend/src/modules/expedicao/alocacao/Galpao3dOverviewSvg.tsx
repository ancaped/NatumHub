import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Compass, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import {
  CAMERA_ENTRADA,
  CAMERA_FUNDOS,
  GALPAO_LAJES,
  PRATELEIRAS_GALPAO_3D,
  RAMPA_GALPAO,
  ZOOM_MAX,
  ZOOM_MIN,
  calcularFitGalpao3d,
  calcularCotasLongarinasZ,
  clampCameraGalpao3d,
  corOcupacaoHsl,
  facesVisiveisPorCamera,
  normalizarYawDeg,
  ordenarBlocosCamera,
  projetarCamera3d,
  resolverEstruturaParaSpec,
  segmentosPrateleira3d,
  type Caixa3dBounds,
  type CameraGalpao3d,
  type FacesVisiveisCamera,
  type FitGalpao3d,
  type Ponto2d,
  type PrateleiraLayoutSpec,
} from './galpao3dLayout';
import type { Estrutura } from './types';
import { numFinito } from './utils';

interface Galpao3dOverviewSvgProps {
  estruturas: Estrutura[];
  onSelectEstrutura: (id: string) => void;
}

type ItemCena =
  | { kind: 'laje'; id: string; bounds: Caixa3dBounds; lajeId: 'g1' | 'g2' }
  | { kind: 'rampa'; id: string; bounds: Caixa3dBounds }
  | { kind: 'prateleira'; id: string; bounds: Caixa3dBounds; spec: PrateleiraLayoutSpec };

function polyStr(pts: ReadonlyArray<Ponto2d>): string {
  return pts.map((p) => `${numFinito(p.x).toFixed(1)},${numFinito(p.y).toFixed(1)}`).join(' ');
}

function facesPoligonosCaixa(
  b: Caixa3dBounds,
  camera: CameraGalpao3d,
  fit: FitGalpao3d,
  faces: FacesVisiveisCamera,
) {
  const proj = (x: number, y: number, z: number) =>
    projetarCamera3d({ x, y, z }, camera, fit);

  const xVis = faces.xFace === 'x1' ? b.x1 : b.x0;
  const yVis = faces.yFace === 'y1' ? b.y1 : b.y0;

  const top = [
    proj(b.x0, b.y0, b.z1),
    proj(b.x1, b.y0, b.z1),
    proj(b.x1, b.y1, b.z1),
    proj(b.x0, b.y1, b.z1),
  ];
  const ySide = [
    proj(b.x0, yVis, b.z0),
    proj(b.x1, yVis, b.z0),
    proj(b.x1, yVis, b.z1),
    proj(b.x0, yVis, b.z1),
  ];
  const xSide = [
    proj(xVis, b.y0, b.z0),
    proj(xVis, b.y1, b.z0),
    proj(xVis, b.y1, b.z1),
    proj(xVis, b.y0, b.z1),
  ];

  return { top, ySide, xSide };
}

const CaixaIso3d = React.memo(function CaixaIso3d({
  bounds,
  camera,
  fit,
  faces,
  topFill,
  frontFill,
  sideFill,
  stroke,
  strokeWidth = 1,
  strokeDasharray,
  opacity = 1,
}: {
  bounds: Caixa3dBounds;
  camera: CameraGalpao3d;
  fit: FitGalpao3d;
  faces: FacesVisiveisCamera;
  topFill: string;
  frontFill: string;
  sideFill: string;
  stroke: string;
  strokeWidth?: number;
  strokeDasharray?: string;
  opacity?: number;
}) {
  const { top, ySide, xSide } = facesPoligonosCaixa(bounds, camera, fit, faces);

  return (
    <g opacity={opacity}>
      <polygon
        points={polyStr(xSide)}
        fill={sideFill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
      <polygon
        points={polyStr(ySide)}
        fill={frontFill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
      <polygon
        points={polyStr(top)}
        fill={topFill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
    </g>
  );
});

const PrateleiraIso3d = React.memo(function PrateleiraIso3d({
  spec,
  estrutura,
  camera,
  fit,
  faces,
  ativaHover,
  onHover,
  onBlur,
  onSelect,
}: {
  spec: PrateleiraLayoutSpec;
  estrutura: Estrutura | null;
  camera: CameraGalpao3d;
  fit: FitGalpao3d;
  faces: FacesVisiveisCamera;
  ativaHover: boolean;
  onHover: (id: string) => void;
  onBlur: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const cadastrada = estrutura !== null;
  const pct = estrutura ? Math.round(numFinito(estrutura.ocupacaoMediaPct, 0)) : 0;
  const ocupPos = Math.max(0, Math.round(numFinito(estrutura?.posicoesOcupadas, 0)));
  const totalPos = Math.max(0, Math.round(numFinito(estrutura?.totalPosicoes, spec.vaosPadrao)));
  const paleta = corOcupacaoHsl(pct, ocupPos, cadastrada);
  const ariaTxt = cadastrada
    ? `${estrutura.nome}: ${ocupPos} de ${totalPos} vãos ocupados (${pct}%), ${spec.andares} andares. Clique para abrir.`
    : `${spec.nomePadrao}: estrutura não cadastrada.`;

  const b = spec.bounds;
  const segmentos = ordenarBlocosCamera(segmentosPrateleira3d(spec), camera);
  const fillRatio =
    cadastrada && ocupPos > 0 ? Math.max(0.08, Math.min(1, pct / 100)) : 0;

  const strokeAtivo = ativaHover ? 'hsl(240 6% 10%)' : paleta.stroke;
  const strokeW = ativaHover ? 2 : 1.1;
  const dash = cadastrada ? undefined : '4 3';

  return (
    <g
      role={cadastrada ? 'button' : 'img'}
      tabIndex={cadastrada ? 0 : undefined}
      aria-label={ariaTxt}
      aria-disabled={!cadastrada}
      className={
        cadastrada
          ? 'cursor-pointer focus:outline-none'
          : 'cursor-default'
      }
      onMouseEnter={() => onHover(spec.id)}
      onMouseLeave={() => onBlur(spec.id)}
      onFocus={() => onHover(spec.id)}
      onBlur={() => onBlur(spec.id)}
      onClick={() => {
        if (cadastrada && estrutura) onSelect(estrutura.id);
      }}
      onKeyDown={(e) => {
        if (!cadastrada || !estrutura) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(estrutura.id);
        }
      }}
    >
      {segmentos.map((seg) => {
        const sb = seg.bounds;
        const segAltura = sb.z1 - sb.z0;
        const zFill = sb.z0 + segAltura * fillRatio;

        const xVis = faces.xFace === 'x1' ? sb.x1 : sb.x0;
        const xOpp = faces.xFace === 'x1' ? sb.x0 : sb.x1;
        const yVis = faces.yFace === 'y1' ? sb.y1 : sb.y0;
        const yOpp = faces.yFace === 'y1' ? sb.y0 : sb.y1;

        const cotasZ = calcularCotasLongarinasZ(sb.z0, seg.alturasAndaresCm);
        const niveisAndar = cotasZ.map((zk) => ({
          a: projetarCamera3d({ x: xVis, y: yOpp, z: zk }, camera, fit),
          b: projetarCamera3d({ x: xVis, y: yVis, z: zk }, camera, fit),
          c: projetarCamera3d({ x: xOpp, y: yVis, z: zk }, camera, fit),
        }));

        const montantes: Array<{
          base: Ponto2d;
          topo: Ponto2d;
          topoOpp: Ponto2d;
        }> = [];
        for (let m = 1; m < seg.modulos; m += 1) {
          const frac = m / seg.modulos;
          if (spec.orientacao === 'vertical') {
            const ym = sb.y0 + (sb.y1 - sb.y0) * frac;
            montantes.push({
              base: projetarCamera3d({ x: xVis, y: ym, z: sb.z0 }, camera, fit),
              topo: projetarCamera3d({ x: xVis, y: ym, z: sb.z1 }, camera, fit),
              topoOpp: projetarCamera3d({ x: xOpp, y: ym, z: sb.z1 }, camera, fit),
            });
          } else {
            const xm = sb.x0 + (sb.x1 - sb.x0) * frac;
            montantes.push({
              base: projetarCamera3d({ x: xm, y: yVis, z: sb.z0 }, camera, fit),
              topo: projetarCamera3d({ x: xm, y: yVis, z: sb.z1 }, camera, fit),
              topoOpp: projetarCamera3d({ x: xm, y: yOpp, z: sb.z1 }, camera, fit),
            });
          }
        }

        const { top, ySide, xSide } = facesPoligonosCaixa(sb, camera, fit, faces);

        return (
          <g key={seg.id}>
            {fillRatio > 0 ? (
              <>
                <CaixaIso3d
                  bounds={sb}
                  camera={camera}
                  fit={fit}
                  faces={faces}
                  topFill={paleta.shellTop}
                  frontFill={paleta.shellFront}
                  sideFill={paleta.shellSide}
                  stroke="none"
                  opacity={0.72}
                />
                <CaixaIso3d
                  bounds={{ ...sb, z1: zFill }}
                  camera={camera}
                  fit={fit}
                  faces={faces}
                  topFill={paleta.top}
                  frontFill={paleta.front}
                  sideFill={paleta.side}
                  stroke={paleta.stroke}
                  strokeWidth={0.75}
                />
              </>
            ) : (
              <CaixaIso3d
                bounds={sb}
                camera={camera}
                fit={fit}
                faces={faces}
                topFill={paleta.top}
                frontFill={paleta.front}
                sideFill={paleta.side}
                stroke="none"
                opacity={cadastrada ? 0.92 : 0.6}
              />
            )}

            {/* Montantes verticais dividindo exatamente nos spec.modulos */}
            {montantes.map((mt, idx) => (
              <g key={`${seg.id}-mt-${idx}`} className="pointer-events-none">
                <line
                  x1={mt.base.x}
                  y1={mt.base.y}
                  x2={mt.topo.x}
                  y2={mt.topo.y}
                  stroke={ativaHover ? 'hsl(240 6% 24%)' : paleta.shellStroke}
                  strokeWidth={0.75}
                  strokeDasharray={dash}
                  opacity={cadastrada ? 0.68 : 0.45}
                />
                <line
                  x1={mt.topo.x}
                  y1={mt.topo.y}
                  x2={mt.topoOpp.x}
                  y2={mt.topoOpp.y}
                  stroke={ativaHover ? 'hsl(240 6% 24%)' : paleta.shellStroke}
                  strokeWidth={0.65}
                  strokeDasharray={dash}
                  opacity={cadastrada ? 0.38 : 0.25}
                />
              </g>
            ))}

            {/* Longarinas horizontais nas alturas reais acumuladas (alturasAndaresCm) */}
            {niveisAndar.map((ln, idx) => (
              <polyline
                key={`${seg.id}-lvl-${idx}`}
                points={polyStr([ln.a, ln.b, ln.c])}
                fill="none"
                stroke={ativaHover ? 'hsl(240 6% 24%)' : paleta.shellStroke}
                strokeWidth={0.85}
                strokeDasharray={dash}
                opacity={cadastrada ? 0.82 : 0.55}
                className="pointer-events-none"
              />
            ))}

            {/* Contorno externo da prateleira */}
            <polygon
              points={polyStr(xSide)}
              fill="none"
              stroke={strokeAtivo}
              strokeWidth={strokeW}
              strokeDasharray={dash}
              strokeLinejoin="round"
              className="pointer-events-none"
            />
            <polygon
              points={polyStr(ySide)}
              fill="none"
              stroke={strokeAtivo}
              strokeWidth={strokeW}
              strokeDasharray={dash}
              strokeLinejoin="round"
              className="pointer-events-none"
            />
            <polygon
              points={polyStr(top)}
              fill="none"
              stroke={strokeAtivo}
              strokeWidth={strokeW}
              strokeDasharray={dash}
              strokeLinejoin="round"
              className="pointer-events-none"
            />
          </g>
        );
      })}
    </g>
  );
});

const PrateleiraPillOverlay = React.memo(function PrateleiraPillOverlay({
  spec,
  estrutura,
  pos2d,
  ativaHover,
  onHover,
  onBlur,
  onSelect,
}: {
  spec: PrateleiraLayoutSpec;
  estrutura: Estrutura | null;
  pos2d: Ponto2d;
  ativaHover: boolean;
  onHover: (id: string) => void;
  onBlur: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const cadastrada = estrutura !== null;
  const pct = estrutura ? Math.round(numFinito(estrutura.ocupacaoMediaPct, 0)) : 0;
  const ocupPos = Math.max(0, Math.round(numFinito(estrutura?.posicoesOcupadas, 0)));
  const paleta = corOcupacaoHsl(pct, ocupPos, cadastrada);

  const labelText = cadastrada
    ? `${spec.codigoCurto} · ${ocupPos === 0 ? '0%' : `${pct}%`}`
    : `${spec.codigoCurto} · —`;
  const pillW = Math.max(54, labelText.length * 6.8 + 14);
  const pillH = 20;

  return (
    <g
      className={cadastrada ? 'cursor-pointer' : 'pointer-events-none'}
      onMouseEnter={() => onHover(spec.id)}
      onMouseLeave={() => onBlur(spec.id)}
      onClick={() => {
        if (cadastrada && estrutura) onSelect(estrutura.id);
      }}
    >
      <rect
        x={pos2d.x - pillW * 0.5}
        y={pos2d.y - pillH * 0.5}
        width={pillW}
        height={pillH}
        rx={6}
        fill={ativaHover ? 'hsl(240 6% 10%)' : paleta.badgeBg}
        stroke={ativaHover ? 'hsl(240 6% 10%)' : paleta.badgeBorder}
        strokeWidth={ativaHover ? 1.5 : 1}
      />
      <text
        x={pos2d.x}
        y={pos2d.y + 4}
        textAnchor="middle"
        fontSize={11}
        fontFamily="ui-monospace, monospace"
        fontWeight={700}
        fill={ativaHover ? 'hsl(0 0% 100%)' : paleta.badgeText}
      >
        {labelText}
      </text>
    </g>
  );
});

const RampaIso3d = React.memo(function RampaIso3d({
  camera,
  fit,
  faces,
}: {
  camera: CameraGalpao3d;
  fit: FitGalpao3d;
  faces: FacesVisiveisCamera;
}) {
  const { x0, x1, y0, y1 } = RAMPA_GALPAO.bounds;
  const { zInicio, zFim } = RAMPA_GALPAO;

  const proj = (x: number, y: number, z: number) =>
    projetarCamera3d({ x, y, z }, camera, fit);

  const p00 = proj(x0, y0, zInicio);
  const p10 = proj(x1, y0, zInicio);
  const p11 = proj(x1, y1, zFim);
  const p01 = proj(x0, y1, zFim);

  const sideX = faces.xFace === 'x1' ? x1 : x0;
  const sBase0 = proj(sideX, y0, zInicio);
  const sBase1 = proj(sideX, y1, zInicio);
  const sTop1 = proj(sideX, y1, zFim);

  const backY1 =
    faces.yFace === 'y1'
      ? [
          proj(x0, y1, zInicio),
          proj(x1, y1, zInicio),
          proj(x1, y1, zFim),
          proj(x0, y1, zFim),
        ]
      : null;

  const degraus = [0.22, 0.44, 0.66, 0.84].map((t) => {
    const y = y0 + (y1 - y0) * t;
    const z = zInicio + (zFim - zInicio) * t;
    return {
      a: proj(x0 + 0.25, y, z),
      b: proj(x1 - 0.25, y, z),
    };
  });

  return (
    <g className="pointer-events-none">
      {backY1 && (
        <polygon
          points={polyStr(backY1)}
          fill="hsl(215 15% 78%)"
          stroke="hsl(215 16% 48%)"
          strokeWidth={1}
          strokeLinejoin="round"
        />
      )}
      <polygon
        points={polyStr([sBase0, sBase1, sTop1])}
        fill="hsl(215 16% 74%)"
        stroke="hsl(215 16% 48%)"
        strokeWidth={1}
        strokeLinejoin="round"
      />
      <polygon
        points={polyStr([p00, p10, p11, p01])}
        fill="hsl(215 18% 86%)"
        stroke="hsl(215 16% 48%)"
        strokeWidth={1.1}
        strokeLinejoin="round"
      />
      {degraus.map((d, idx) => (
        <line
          key={`rampa-deg-${idx}`}
          x1={d.a.x}
          y1={d.a.y}
          x2={d.b.x}
          y2={d.b.y}
          stroke="hsl(215 14% 58%)"
          strokeWidth={0.9}
          strokeDasharray="3 2"
        />
      ))}
    </g>
  );
});

function PillTexto({
  x,
  y,
  texto,
  bg = 'hsl(0 0% 100%)',
  border = 'hsl(240 5% 80%)',
  color = 'hsl(240 5% 28%)',
  fontSize = 11,
}: {
  x: number;
  y: number;
  texto: string;
  bg?: string;
  border?: string;
  color?: string;
  fontSize?: number;
}) {
  const w = Math.max(46, texto.length * (fontSize * 0.6) + 14);
  const h = 19;
  return (
    <g className="pointer-events-none">
      <rect
        x={x - w * 0.5}
        y={y - h * 0.5}
        width={w}
        height={h}
        rx={6}
        fill={bg}
        stroke={border}
        strokeWidth={1}
        opacity={0.94}
      />
      <text
        x={x}
        y={y + 4}
        textAnchor="middle"
        fontSize={fontSize}
        fontWeight={700}
        fill={color}
      >
        {texto}
      </text>
    </g>
  );
}

function anguloProximo(a: number, b: number, tol = 2): boolean {
  const d = Math.abs(normalizarYawDeg(a) - normalizarYawDeg(b));
  return Math.min(d, 360 - d) <= tol;
}

export function Galpao3dOverviewSvg({
  estruturas,
  onSelectEstrutura,
}: Galpao3dOverviewSvgProps) {
  const [camera, setCamera] = useState<CameraGalpao3d>(CAMERA_ENTRADA);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [emArraste, setEmArraste] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraTargetRef = useRef<CameraGalpao3d>(CAMERA_ENTRADA);
  const rafRef = useRef<number | null>(null);
  const pointersRef = useRef<Map<number, Ponto2d>>(new Map());
  const dragStartRef = useRef<{
    x: number;
    y: number;
    yawDeg: number;
    pitchDeg: number;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);

  const agendarCamera = useCallback((next: CameraGalpao3d) => {
    const clamped = clampCameraGalpao3d(next);
    cameraTargetRef.current = clamped;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      setCamera(cameraTargetRef.current);
    });
  }, []);

  const aplicarCameraImediata = useCallback((next: CameraGalpao3d) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const clamped = clampCameraGalpao3d(next);
    cameraTargetRef.current = clamped;
    setCamera(clamped);
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    };
  }, []);

  // Zoom no desktop apenas quando Ctrl/Cmd estiver pressionado para não bloquear rolagem normal da página
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const fator = Math.exp(-e.deltaY * 0.0025);
      agendarCamera({
        ...cameraTargetRef.current,
        zoom: cameraTargetRef.current.zoom * fator,
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [agendarCamera]);

  const fit = useMemo(() => calcularFitGalpao3d(camera, 780, 490), [camera]);
  const faces = useMemo(() => facesVisiveisPorCamera(camera), [camera]);

  const estruturaPorSpecId = useMemo(() => {
    const map = new Map<string, Estrutura | null>();
    for (const spec of PRATELEIRAS_GALPAO_3D) {
      map.set(spec.id, resolverEstruturaParaSpec(spec, estruturas));
    }
    return map;
  }, [estruturas]);

  const cenaOrdenada = useMemo(() => {
    const itens: ItemCena[] = [
      ...GALPAO_LAJES.map((l) => ({
        kind: 'laje' as const,
        id: `laje_${l.id}`,
        bounds: l.bounds,
        lajeId: l.id,
      })),
      {
        kind: 'rampa',
        id: RAMPA_GALPAO.id,
        bounds: RAMPA_GALPAO.bounds,
      },
      ...PRATELEIRAS_GALPAO_3D.map((spec) => ({
        kind: 'prateleira' as const,
        id: spec.id,
        bounds: spec.bounds,
        spec,
      })),
    ];
    return ordenarBlocosCamera(itens, camera);
  }, [camera]);

  const pillPosicoes = useMemo(() => {
    const map = new Map<string, Ponto2d>();
    for (const spec of PRATELEIRAS_GALPAO_3D) {
      const worldX = spec.bounds.x0 + (spec.bounds.x1 - spec.bounds.x0) * spec.labelXFrac;
      const worldY = (spec.bounds.y0 + spec.bounds.y1) * 0.5;
      map.set(
        spec.id,
        projetarCamera3d({ x: worldX, y: worldY, z: spec.bounds.z1 + 0.55 }, camera, fit),
      );
    }

    // Separa P6 e P7 ao longo do vetor perpendicular na tela para nunca sobreporem em nenhum ângulo
    const p6 = map.get('P6');
    const p7 = map.get('P7');
    if (p6 && p7) {
      const nOrigin = projetarCamera3d({ x: 0, y: 0, z: 0 }, camera, fit);
      const nPlusY = projetarCamera3d({ x: 0, y: 1, z: 0 }, camera, fit);
      let ux = p6.x - p7.x;
      let uy = p6.y - p7.y;
      let dist = Math.hypot(ux, uy);
      if (dist < 1e-3) {
        ux = nPlusY.x - nOrigin.x;
        uy = nPlusY.y - nOrigin.y;
        dist = Math.hypot(ux, uy) || 1;
      }
      ux /= dist;
      uy /= dist;

      // Garante espaçamento mínimo para pílulas ~72x26 px sem sobreposição
      const minDist = Math.min(
        72 / Math.max(0.01, Math.abs(ux)),
        26 / Math.max(0.01, Math.abs(uy)),
      );
      const extra = Math.max(8, (minDist - dist) * 0.5);
      map.set('P6', { x: p6.x + ux * extra, y: p6.y + uy * extra });
      map.set('P7', { x: p7.x - ux * extra, y: p7.y - uy * extra });
    }

    return map;
  }, [camera, fit]);

  const hoveredInfo = useMemo(() => {
    if (!hoveredId || emArraste) return null;
    const spec = PRATELEIRAS_GALPAO_3D.find((p) => p.id === hoveredId);
    if (!spec) return null;
    const est = estruturaPorSpecId.get(spec.id) ?? null;
    const pct = est ? Math.round(numFinito(est.ocupacaoMediaPct, 0)) : 0;
    const ocupPos = Math.max(0, Math.round(numFinito(est?.posicoesOcupadas, 0)));
    const totalPos = Math.max(0, Math.round(numFinito(est?.totalPosicoes, spec.vaosPadrao)));
    const anchor = projetarCamera3d(
      {
        x: (spec.bounds.x0 + spec.bounds.x1) * 0.5,
        y: (spec.bounds.y0 + spec.bounds.y1) * 0.5,
        z: spec.bounds.z1 + 0.9,
      },
      camera,
      fit,
    );
    const fracX = fit.vw > 0 ? anchor.x / fit.vw : 0.5;
    const fracY = fit.vh > 0 ? anchor.y / fit.vh : 0.5;
    const leftPct = Math.min(80, Math.max(20, numFinito(fracX, 0.5) * 100));
    const topPct = Math.min(72, Math.max(8, numFinito(fracY, 0.5) * 100));
    return {
      spec,
      est,
      pct,
      ocupPos,
      totalPos,
      leftPct,
      topPct,
    };
  }, [hoveredId, emArraste, estruturaPorSpecId, camera, fit]);

  const lblG1 = projetarCamera3d({ x: 0.4, y: 11, z: 0.05 }, camera, fit);
  const lblEntrada = projetarCamera3d({ x: 8.3, y: 0.2, z: 0.05 }, camera, fit);
  const lblG2 = projetarCamera3d({ x: 28.5, y: 35.0, z: 0.6 }, camera, fit);
  const lblRampa = projetarCamera3d(
    {
      x: (RAMPA_GALPAO.bounds.x0 + RAMPA_GALPAO.bounds.x1) * 0.5,
      y: (RAMPA_GALPAO.bounds.y0 + RAMPA_GALPAO.bounds.y1) * 0.5,
      z: (RAMPA_GALPAO.zInicio + RAMPA_GALPAO.zFim) * 0.5 + 0.35,
    },
    camera,
    fit,
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    suppressClickRef.current = false;

    if (pointersRef.current.size === 1) {
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        yawDeg: cameraTargetRef.current.yawDeg,
        pitchDeg: cameraTargetRef.current.pitchDeg,
        moved: false,
        pointerId: e.pointerId,
      };
      pinchStartRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStartRef.current = {
        dist: Math.max(10, dist),
        zoom: cameraTargetRef.current.zoom,
      };
      dragStartRef.current = null;
      suppressClickRef.current = true;
      setEmArraste(true);
      setHoveredId(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nextZoom = pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist);
      agendarCamera({
        ...cameraTargetRef.current,
        zoom: nextZoom,
      });
      return;
    }

    const drag = dragStartRef.current;
    if (!drag || drag.pointerId !== e.pointerId || pointersRef.current.size !== 1) return;

    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= 6) return;
      drag.moved = true;
      suppressClickRef.current = true;
      setEmArraste(true);
      setHoveredId(null);
      svgRef.current?.setPointerCapture?.(e.pointerId);
    }

    agendarCamera({
      yawDeg: drag.yawDeg - dx * 0.45,
      pitchDeg: drag.pitchDeg + dy * 0.35,
      zoom: cameraTargetRef.current.zoom,
    });
  };

  const finalizarPonteiro = (e: React.PointerEvent<SVGSVGElement>) => {
    const wasMoved = dragStartRef.current?.moved ?? false;
    pointersRef.current.delete(e.pointerId);
    if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
      svgRef.current.releasePointerCapture(e.pointerId);
    }

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    if (pointersRef.current.size === 1) {
      const [restId, restPt] = Array.from(pointersRef.current.entries())[0];
      dragStartRef.current = {
        x: restPt.x,
        y: restPt.y,
        yawDeg: cameraTargetRef.current.yawDeg,
        pitchDeg: cameraTargetRef.current.pitchDeg,
        moved: true,
        pointerId: restId,
      };
    } else if (pointersRef.current.size === 0) {
      dragStartRef.current = null;
      setEmArraste(false);
      if (wasMoved) {
        suppressClickRef.current = true;
        if (suppressTimerRef.current !== null) {
          window.clearTimeout(suppressTimerRef.current);
        }
        suppressTimerRef.current = window.setTimeout(() => {
          suppressTimerRef.current = null;
          suppressClickRef.current = false;
        }, 0);
      }
    }
  };

  const handleSelectSeguro = useCallback(
    (id: string) => {
      if (suppressClickRef.current) return;
      onSelectEstrutura(id);
    },
    [onSelectEstrutura],
  );

  const handleBlurPrateleira = useCallback((id: string) => {
    setHoveredId((atual) => (atual === id ? null : atual));
  }, []);

  const emEntrada =
    anguloProximo(camera.yawDeg, CAMERA_ENTRADA.yawDeg) &&
    Math.abs(camera.pitchDeg - CAMERA_ENTRADA.pitchDeg) <= 2;
  const emFundos =
    anguloProximo(camera.yawDeg, CAMERA_FUNDOS.yawDeg) &&
    Math.abs(camera.pitchDeg - CAMERA_FUNDOS.pitchDeg) <= 2;

  return (
    <div className="panel-card !p-3 sm:!p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Compass className="h-4 w-4 text-zinc-600 shrink-0" />
            <h3 className="text-sm font-bold text-zinc-900">
              Galpão 3D Isométrico
            </h3>
          </div>
          <p className="text-[11px] text-zinc-500">
            Arraste para girar em 3D · clique em uma prateleira para abrir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div
            className="inline-flex rounded-xl border border-zinc-200 bg-zinc-50 p-0.5"
            role="group"
            aria-label="Ângulo da câmera do galpão"
          >
            <button
              type="button"
              onClick={() =>
                aplicarCameraImediata({ ...CAMERA_ENTRADA, zoom: cameraTargetRef.current.zoom })
              }
              className={`px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                emEntrada
                  ? 'bg-zinc-900 text-white'
                  : 'text-zinc-700 hover:bg-white'
              }`}
            >
              <RotateCw className="h-3.5 w-3.5" />
              Entrada
            </button>
            <button
              type="button"
              onClick={() =>
                aplicarCameraImediata({ ...CAMERA_FUNDOS, zoom: cameraTargetRef.current.zoom })
              }
              className={`px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                emFundos
                  ? 'bg-zinc-900 text-white'
                  : 'text-zinc-700 hover:bg-white'
              }`}
            >
              Fundos
            </button>
          </div>

          <div
            className="inline-flex rounded-xl border border-zinc-200 bg-zinc-50 p-0.5"
            role="group"
            aria-label="Zoom e reset da câmera"
          >
            <button
              type="button"
              aria-label="Diminuir zoom"
              disabled={camera.zoom <= ZOOM_MIN + 0.01}
              onClick={() =>
                aplicarCameraImediata({
                  ...cameraTargetRef.current,
                  zoom: cameraTargetRef.current.zoom - 0.2,
                })
              }
              className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-zinc-700 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer inline-flex items-center justify-center"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Aumentar zoom"
              disabled={camera.zoom >= ZOOM_MAX - 0.01}
              onClick={() =>
                aplicarCameraImediata({
                  ...cameraTargetRef.current,
                  zoom: cameraTargetRef.current.zoom + 0.2,
                })
              }
              className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-zinc-700 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer inline-flex items-center justify-center"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Resetar câmera"
              title="Resetar câmera"
              onClick={() => aplicarCameraImediata(CAMERA_ENTRADA)}
              className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-zinc-700 hover:bg-white transition-colors cursor-pointer inline-flex items-center justify-center"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative w-full overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50/70"
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${fit.vw} ${fit.vh}`}
          className={`block w-full h-auto min-h-[260px] sm:min-h-[340px] select-none touch-none ${
            emArraste ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          role="img"
          aria-label="Mapa 3D isométrico dos Galpões 1 e 2"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finalizarPonteiro}
          onPointerCancel={finalizarPonteiro}
          onPointerLeave={(e) => {
            if (
              e.pointerType === 'mouse' &&
              !svgRef.current?.hasPointerCapture?.(e.pointerId) &&
              pointersRef.current.has(e.pointerId)
            ) {
              finalizarPonteiro(e);
            }
          }}
          onClickCapture={(e) => {
            if (suppressClickRef.current) {
              e.stopPropagation();
              e.preventDefault();
            }
          }}
        >
          {cenaOrdenada.map((item) => {
            if (item.kind === 'laje') {
              const ehG2 = item.lajeId === 'g2';
              return (
                <g key={item.id} className="pointer-events-none">
                  <CaixaIso3d
                    bounds={item.bounds}
                    camera={camera}
                    fit={fit}
                    faces={faces}
                    topFill={ehG2 ? 'hsl(215 16% 93%)' : 'hsl(240 5% 97%)'}
                    frontFill={ehG2 ? 'hsl(215 14% 83%)' : 'hsl(240 5% 90%)'}
                    sideFill={ehG2 ? 'hsl(215 14% 77%)' : 'hsl(240 5% 85%)'}
                    stroke={ehG2 ? 'hsl(215 16% 64%)' : 'hsl(240 5% 74%)'}
                    strokeWidth={1}
                  />
                </g>
              );
            }

            if (item.kind === 'rampa') {
              return (
                <RampaIso3d
                  key={item.id}
                  camera={camera}
                  fit={fit}
                  faces={faces}
                />
              );
            }

            const est = estruturaPorSpecId.get(item.spec.id) ?? null;
            return (
              <PrateleiraIso3d
                key={item.id}
                spec={item.spec}
                estrutura={est}
                camera={camera}
                fit={fit}
                faces={faces}
                ativaHover={hoveredId === item.spec.id}
                onHover={setHoveredId}
                onBlur={handleBlurPrateleira}
                onSelect={handleSelectSeguro}
              />
            );
          })}

          {/* Camada de rótulos em primeiro plano (nunca fica atrás dos blocos) */}
          <PillTexto
            x={lblG2.x}
            y={lblG2.y}
            texto="GALPÃO 2 · +0,55m"
            bg="hsl(215 24% 96%)"
            border="hsl(215 16% 68%)"
            color="hsl(215 26% 30%)"
          />
          <PillTexto
            x={lblG1.x}
            y={lblG1.y}
            texto="GALPÃO 1 · TÉRREO"
            bg="hsl(0 0% 100%)"
            border="hsl(240 5% 74%)"
            color="hsl(240 5% 32%)"
          />
          <PillTexto
            x={lblEntrada.x}
            y={lblEntrada.y}
            texto="ENTRADA"
            bg="hsl(152 60% 95%)"
            border="hsl(160 65% 42%)"
            color="hsl(160 72% 28%)"
          />
          <PillTexto
            x={lblRampa.x}
            y={lblRampa.y}
            texto="RAMPA"
            bg="hsl(215 24% 95%)"
            border="hsl(215 18% 52%)"
            color="hsl(215 26% 26%)"
          />

          {PRATELEIRAS_GALPAO_3D.map((spec) => {
            const pos2d = pillPosicoes.get(spec.id) ?? { x: 0, y: 0 };
            return (
              <PrateleiraPillOverlay
                key={`pill-${spec.id}`}
                spec={spec}
                estrutura={estruturaPorSpecId.get(spec.id) ?? null}
                pos2d={pos2d}
                ativaHover={hoveredId === spec.id}
                onHover={setHoveredId}
                onBlur={handleBlurPrateleira}
                onSelect={handleSelectSeguro}
              />
            );
          })}
        </svg>

        {hoveredInfo && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-xl border border-zinc-200 bg-white/95 px-3 py-2 shadow-md text-xs max-w-[240px]"
            style={{
              left: `${hoveredInfo.leftPct}%`,
              top: `${hoveredInfo.topPct}%`,
            }}
          >
            <div className="font-bold text-zinc-900 truncate">
              {hoveredInfo.est?.nome ?? hoveredInfo.spec.nomePadrao}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-zinc-600">
              {hoveredInfo.ocupPos}/{hoveredInfo.totalPos} vãos · {hoveredInfo.pct}% ·{' '}
              {hoveredInfo.spec.andares} andares ({hoveredInfo.spec.faixaColunas})
            </div>
            <div className="mt-0.5 text-[11px] font-semibold text-emerald-700">
              {hoveredInfo.est ? 'Clique para abrir' : 'Não cadastrada no banco'}
            </div>
          </div>
        )}
      </div>

      {/* Legenda compacta */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-600">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-sm border"
            style={{
              backgroundColor: 'hsl(240 5% 90%)',
              borderColor: 'hsl(240 5% 56%)',
            }}
          />
          Vazia
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-sm border"
            style={{
              backgroundColor: 'hsl(152 70% 66%)',
              borderColor: 'hsl(160 80% 30%)',
            }}
          />
          Em uso
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-sm border"
            style={{
              backgroundColor: 'hsl(42 94% 68%)',
              borderColor: 'hsl(32 82% 38%)',
            }}
          />
          ≥90%
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-sm border"
            style={{
              backgroundColor: 'hsl(215 18% 86%)',
              borderColor: 'hsl(215 16% 48%)',
            }}
          />
          Rampa / G2 elevado
        </span>
      </div>
    </div>
  );
}
