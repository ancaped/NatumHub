import React, { useMemo, useState } from 'react';
import { Compass, RotateCw } from 'lucide-react';
import {
  AREA_CAIXAS_VAZIAS,
  GALPAO_LAJES,
  PRATELEIRAS_GALPAO_3D,
  RAMPA_GALPAO,
  boundsParaView,
  calcularFitGalpao3d,
  corOcupacaoHsl,
  ordenarBlocosPainter,
  projetarComFit,
  resolverEstruturaParaSpec,
  type AnguloGalpao3d,
  type Caixa3dBounds,
  type FitGalpao3d,
  type Ponto2d,
  type PrateleiraLayoutSpec,
} from './galpao3dLayout';
import type { Estrutura } from './types';

interface Galpao3dOverviewSvgProps {
  estruturas: Estrutura[];
  onSelectEstrutura: (id: string) => void;
}

type ItemCena =
  | { kind: 'laje'; id: string; bounds: Caixa3dBounds; lajeId: 'g1' | 'g2' }
  | { kind: 'caixas_vazias'; id: string; bounds: Caixa3dBounds }
  | { kind: 'rampa'; id: string; bounds: Caixa3dBounds }
  | { kind: 'prateleira'; id: string; bounds: Caixa3dBounds; spec: PrateleiraLayoutSpec };

function polyStr(pts: ReadonlyArray<Ponto2d>): string {
  return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

function projView(vx: number, vy: number, vz: number, fit: FitGalpao3d): Ponto2d {
  return projetarComFit({ x: vx, y: vy, z: vz }, 'entrada', fit);
}

function CaixaIso3d({
  viewBounds,
  fit,
  topFill,
  frontFill,
  sideFill,
  stroke,
  strokeWidth = 1,
  strokeDasharray,
  opacity = 1,
}: {
  viewBounds: Caixa3dBounds;
  fit: FitGalpao3d;
  topFill: string;
  frontFill: string;
  sideFill: string;
  stroke: string;
  strokeWidth?: number;
  strokeDasharray?: string;
  opacity?: number;
}) {
  const { x0, x1, y0, y1, z0, z1 } = viewBounds;

  const pTop = [
    projView(x0, y0, z1, fit),
    projView(x1, y0, z1, fit),
    projView(x1, y1, z1, fit),
    projView(x0, y1, z1, fit),
  ];
  const pFrontVy = [
    projView(x0, y0, z0, fit),
    projView(x1, y0, z0, fit),
    projView(x1, y0, z1, fit),
    projView(x0, y0, z1, fit),
  ];
  const pSideVx = [
    projView(x0, y0, z0, fit),
    projView(x0, y1, z0, fit),
    projView(x0, y1, z1, fit),
    projView(x0, y0, z1, fit),
  ];

  return (
    <g opacity={opacity}>
      <polygon
        points={polyStr(pSideVx)}
        fill={sideFill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
      <polygon
        points={polyStr(pFrontVy)}
        fill={frontFill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
      <polygon
        points={polyStr(pTop)}
        fill={topFill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        strokeLinejoin="round"
      />
    </g>
  );
}

function PrateleiraIso3d({
  spec,
  estrutura,
  angulo,
  fit,
  ativaHover,
  onHover,
  onBlur,
  onSelect,
}: {
  spec: PrateleiraLayoutSpec;
  estrutura: Estrutura | null;
  angulo: AnguloGalpao3d;
  fit: FitGalpao3d;
  ativaHover: boolean;
  onHover: (id: string) => void;
  onBlur: () => void;
  onSelect: (id: string) => void;
}) {
  const cadastrada = estrutura !== null;
  const pct = estrutura ? Math.round(estrutura.ocupacaoMediaPct ?? 0) : 0;
  const ocupPos = estrutura?.posicoesOcupadas ?? 0;
  const totalPos = estrutura?.totalPosicoes ?? spec.vaosPadrao;
  const paleta = corOcupacaoHsl(pct, ocupPos, cadastrada);
  const ariaTxt = cadastrada
    ? `${estrutura.nome}: ${ocupPos} de ${totalPos} vãos ocupados (${pct}%), ${spec.andares} andares. Clique para abrir.`
    : `${spec.nomePadrao}: estrutura não cadastrada.`;

  const vb = useMemo(() => boundsParaView(spec.bounds, angulo), [spec.bounds, angulo]);
  const altura = vb.z1 - vb.z0;
  const fillRatio =
    cadastrada && ocupPos > 0 ? Math.max(0.08, Math.min(1, pct / 100)) : 0;
  const zFill = vb.z0 + altura * fillRatio;

  const strokeAtivo = ativaHover ? 'hsl(240 6% 10%)' : paleta.stroke;
  const strokeW = ativaHover ? 2 : 1.1;
  const dash = cadastrada ? undefined : '4 3';

  const niveisAndar = useMemo(() => {
    const linhas: Array<{ a: Ponto2d; b: Ponto2d; c: Ponto2d }> = [];
    for (let k = 1; k < spec.andares; k += 1) {
      const zk = vb.z0 + (altura * k) / spec.andares;
      linhas.push({
        a: projView(vb.x0, vb.y1, zk, fit),
        b: projView(vb.x0, vb.y0, zk, fit),
        c: projView(vb.x1, vb.y0, zk, fit),
      });
    }
    return linhas;
  }, [spec.andares, vb, altura, fit]);

  const outlineTop = [
    projView(vb.x0, vb.y0, vb.z1, fit),
    projView(vb.x1, vb.y0, vb.z1, fit),
    projView(vb.x1, vb.y1, vb.z1, fit),
    projView(vb.x0, vb.y1, vb.z1, fit),
  ];
  const outlineFront = [
    projView(vb.x0, vb.y0, vb.z0, fit),
    projView(vb.x1, vb.y0, vb.z0, fit),
    projView(vb.x1, vb.y0, vb.z1, fit),
    projView(vb.x0, vb.y0, vb.z1, fit),
  ];
  const outlineSide = [
    projView(vb.x0, vb.y0, vb.z0, fit),
    projView(vb.x0, vb.y1, vb.z0, fit),
    projView(vb.x0, vb.y1, vb.z1, fit),
    projView(vb.x0, vb.y0, vb.z1, fit),
  ];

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
      onMouseLeave={onBlur}
      onFocus={() => onHover(spec.id)}
      onBlur={onBlur}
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
      {fillRatio > 0 ? (
        <>
          <CaixaIso3d
            viewBounds={vb}
            fit={fit}
            topFill={paleta.shellTop}
            frontFill={paleta.shellFront}
            sideFill={paleta.shellSide}
            stroke="none"
            opacity={0.72}
          />
          <CaixaIso3d
            viewBounds={{ ...vb, z1: zFill }}
            fit={fit}
            topFill={paleta.top}
            frontFill={paleta.front}
            sideFill={paleta.side}
            stroke={paleta.stroke}
            strokeWidth={0.75}
          />
        </>
      ) : (
        <CaixaIso3d
          viewBounds={vb}
          fit={fit}
          topFill={paleta.top}
          frontFill={paleta.front}
          sideFill={paleta.side}
          stroke="none"
          opacity={cadastrada ? 0.92 : 0.6}
        />
      )}

      {/* Linhas horizontais dos andares (5 em G1, 3 em G2) */}
      {niveisAndar.map((ln, idx) => (
        <polyline
          key={`${spec.id}-lvl-${idx}`}
          points={polyStr([ln.a, ln.b, ln.c])}
          fill="none"
          stroke={ativaHover ? 'hsl(240 6% 24%)' : paleta.shellStroke}
          strokeWidth={0.8}
          strokeDasharray={dash}
          opacity={cadastrada ? 0.78 : 0.55}
          className="pointer-events-none"
        />
      ))}

      {/* Contorno externo da prateleira */}
      <polygon
        points={polyStr(outlineSide)}
        fill="none"
        stroke={strokeAtivo}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
        className="pointer-events-none"
      />
      <polygon
        points={polyStr(outlineFront)}
        fill="none"
        stroke={strokeAtivo}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
        className="pointer-events-none"
      />
      <polygon
        points={polyStr(outlineTop)}
        fill="none"
        stroke={strokeAtivo}
        strokeWidth={strokeW}
        strokeDasharray={dash}
        strokeLinejoin="round"
        className="pointer-events-none"
      />
    </g>
  );
}

function PrateleiraPillOverlay({
  spec,
  estrutura,
  angulo,
  fit,
  ativaHover,
  onHover,
  onBlur,
  onSelect,
}: {
  spec: PrateleiraLayoutSpec;
  estrutura: Estrutura | null;
  angulo: AnguloGalpao3d;
  fit: FitGalpao3d;
  ativaHover: boolean;
  onHover: (id: string) => void;
  onBlur: () => void;
  onSelect: (id: string) => void;
}) {
  const cadastrada = estrutura !== null;
  const pct = estrutura ? Math.round(estrutura.ocupacaoMediaPct ?? 0) : 0;
  const ocupPos = estrutura?.posicoesOcupadas ?? 0;
  const paleta = corOcupacaoHsl(pct, ocupPos, cadastrada);

  const fracLabelX = angulo === 'fundos' ? 1 - spec.labelXFrac : spec.labelXFrac;
  const labelWorldX =
    spec.bounds.x0 + (spec.bounds.x1 - spec.bounds.x0) * fracLabelX;
  const labelWorldY = (spec.bounds.y0 + spec.bounds.y1) * 0.5;
  const basePt = projetarComFit(
    { x: labelWorldX, y: labelWorldY, z: spec.bounds.z1 + 0.55 },
    angulo,
    fit,
  );

  // Separa suavemente P6 e P7 (costa com costa) para nunca sobreporem rótulos
  let dx = 0;
  let dy = 0;
  if (spec.id === 'g2_prateleira_6') {
    dx = angulo === 'entrada' ? -44 : -34;
    dy = angulo === 'entrada' ? -14 : 12;
  } else if (spec.id === 'g2_prateleira_7') {
    dx = angulo === 'entrada' ? 42 : 34;
    dy = angulo === 'entrada' ? 10 : -12;
  }

  const labelPt = { x: basePt.x + dx, y: basePt.y + dy };
  const labelText = cadastrada
    ? `${spec.codigoCurto} · ${ocupPos === 0 ? '0%' : `${pct}%`}`
    : `${spec.codigoCurto} · —`;
  const pillW = Math.max(54, labelText.length * 6.8 + 14);
  const pillH = 20;

  return (
    <g
      className={cadastrada ? 'cursor-pointer' : 'pointer-events-none'}
      onMouseEnter={() => onHover(spec.id)}
      onMouseLeave={onBlur}
      onClick={() => {
        if (cadastrada && estrutura) onSelect(estrutura.id);
      }}
    >
      <rect
        x={labelPt.x - pillW * 0.5}
        y={labelPt.y - pillH * 0.5}
        width={pillW}
        height={pillH}
        rx={6}
        fill={ativaHover ? 'hsl(240 6% 10%)' : paleta.badgeBg}
        stroke={ativaHover ? 'hsl(240 6% 10%)' : paleta.badgeBorder}
        strokeWidth={ativaHover ? 1.5 : 1}
      />
      <text
        x={labelPt.x}
        y={labelPt.y + 4}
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
}

function RampaIso3d({
  angulo,
  fit,
}: {
  angulo: AnguloGalpao3d;
  fit: FitGalpao3d;
}) {
  const { x0, x1, y0, y1 } = RAMPA_GALPAO.bounds;
  const { zInicio, zFim } = RAMPA_GALPAO;

  const p00 = projetarComFit({ x: x0, y: y0, z: zInicio }, angulo, fit);
  const p10 = projetarComFit({ x: x1, y: y0, z: zInicio }, angulo, fit);
  const p11 = projetarComFit({ x: x1, y: y1, z: zFim }, angulo, fit);
  const p01 = projetarComFit({ x: x0, y: y1, z: zFim }, angulo, fit);

  const sideX = angulo === 'entrada' ? x0 : x1;
  const sBase0 = projetarComFit({ x: sideX, y: y0, z: zInicio }, angulo, fit);
  const sBase1 = projetarComFit({ x: sideX, y: y1, z: zInicio }, angulo, fit);
  const sTop1 = projetarComFit({ x: sideX, y: y1, z: zFim }, angulo, fit);

  const degraus = [0.22, 0.44, 0.66, 0.84].map((t) => {
    const y = y0 + (y1 - y0) * t;
    const z = zInicio + (zFim - zInicio) * t;
    return {
      a: projetarComFit({ x: x0 + 0.25, y, z }, angulo, fit),
      b: projetarComFit({ x: x1 - 0.25, y, z }, angulo, fit),
    };
  });

  return (
    <g className="pointer-events-none">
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
}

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

export function Galpao3dOverviewSvg({
  estruturas,
  onSelectEstrutura,
}: Galpao3dOverviewSvgProps) {
  const [angulo, setAngulo] = useState<AnguloGalpao3d>('entrada');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const fit = useMemo(() => calcularFitGalpao3d(angulo, 780, 490), [angulo]);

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
        kind: 'caixas_vazias',
        id: AREA_CAIXAS_VAZIAS.id,
        bounds: AREA_CAIXAS_VAZIAS.bounds,
      },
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
    return ordenarBlocosPainter(itens, angulo);
  }, [angulo]);

  const hoveredInfo = useMemo(() => {
    if (!hoveredId) return null;
    const spec = PRATELEIRAS_GALPAO_3D.find((p) => p.id === hoveredId);
    if (!spec) return null;
    const est = estruturaPorSpecId.get(spec.id) ?? null;
    const pct = est ? Math.round(est.ocupacaoMediaPct ?? 0) : 0;
    const ocupPos = est?.posicoesOcupadas ?? 0;
    const totalPos = est?.totalPosicoes ?? spec.vaosPadrao;
    const anchor = projetarComFit(
      {
        x: (spec.bounds.x0 + spec.bounds.x1) * 0.5,
        y: (spec.bounds.y0 + spec.bounds.y1) * 0.5,
        z: spec.bounds.z1 + 0.9,
      },
      angulo,
      fit,
    );
    const leftPct = Math.min(80, Math.max(20, (anchor.x / fit.vw) * 100));
    const topPct = Math.min(72, Math.max(8, (anchor.y / fit.vh) * 100));
    return {
      spec,
      est,
      pct,
      ocupPos,
      totalPos,
      leftPct,
      topPct,
    };
  }, [hoveredId, estruturaPorSpecId, angulo, fit]);

  const lblRampa = projetarComFit(
    {
      x: (RAMPA_GALPAO.bounds.x0 + RAMPA_GALPAO.bounds.x1) * 0.5,
      y: (RAMPA_GALPAO.bounds.y0 + RAMPA_GALPAO.bounds.y1) * 0.5,
      z: (RAMPA_GALPAO.zInicio + RAMPA_GALPAO.zFim) * 0.5 + 0.35,
    },
    angulo,
    fit,
  );
  const lblCaixas = projetarComFit(
    {
      x: AREA_CAIXAS_VAZIAS.bounds.x1 + 1.5,
      y: (AREA_CAIXAS_VAZIAS.bounds.y0 + AREA_CAIXAS_VAZIAS.bounds.y1) * 0.5,
      z: AREA_CAIXAS_VAZIAS.bounds.z1 + 0.2,
    },
    angulo,
    fit,
  );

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
            Galpão 1 (P1–P3 · 5 andares) + Rampa + Galpão 2 elevado (P4–P8 · 3 andares). Clique em uma prateleira para abrir.
          </p>
        </div>

        <div
          className="inline-flex rounded-xl border border-zinc-200 bg-zinc-50 p-0.5 shrink-0"
          role="group"
          aria-label="Ângulo da câmera do galpão"
        >
          <button
            type="button"
            onClick={() => setAngulo('entrada')}
            className={`px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              angulo === 'entrada'
                ? 'bg-zinc-900 text-white'
                : 'text-zinc-700 hover:bg-white'
            }`}
          >
            <RotateCw className="h-3.5 w-3.5" />
            Entrada
          </button>
          <button
            type="button"
            onClick={() => setAngulo('fundos')}
            className={`px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
              angulo === 'fundos'
                ? 'bg-zinc-900 text-white'
                : 'text-zinc-700 hover:bg-white'
            }`}
          >
            Fundos
          </button>
        </div>
      </div>

      <div className="relative w-full overflow-x-auto rounded-xl border border-zinc-200 bg-zinc-50/70">
        <svg
          viewBox={`0 0 ${fit.vw} ${fit.vh}`}
          className="block w-full h-auto select-none"
          role="img"
          aria-label="Mapa 3D isométrico dos Galpões 1 e 2"
        >
          {cenaOrdenada.map((item) => {
            if (item.kind === 'laje') {
              const vb = boundsParaView(item.bounds, angulo);
              const ehG2 = item.lajeId === 'g2';
              return (
                <g key={item.id} className="pointer-events-none">
                  <CaixaIso3d
                    viewBounds={vb}
                    fit={fit}
                    topFill={ehG2 ? 'hsl(215 16% 93%)' : 'hsl(240 5% 97%)'}
                    frontFill={ehG2 ? 'hsl(215 14% 83%)' : 'hsl(240 5% 90%)'}
                    sideFill={ehG2 ? 'hsl(215 14% 77%)' : 'hsl(240 5% 85%)'}
                    stroke={ehG2 ? 'hsl(215 16% 64%)' : 'hsl(240 5% 74%)'}
                    strokeWidth={1}
                  />
                </g>
              );
            }

            if (item.kind === 'caixas_vazias') {
              const vb = boundsParaView(item.bounds, angulo);
              return (
                <g key={item.id} className="pointer-events-none">
                  <CaixaIso3d
                    viewBounds={vb}
                    fit={fit}
                    topFill="hsl(240 5% 92%)"
                    frontFill="hsl(240 5% 86%)"
                    sideFill="hsl(240 5% 80%)"
                    stroke="hsl(240 5% 56%)"
                    strokeWidth={1}
                    strokeDasharray="4 3"
                  />
                </g>
              );
            }

            if (item.kind === 'rampa') {
              return <RampaIso3d key={item.id} angulo={angulo} fit={fit} />;
            }

            const est = estruturaPorSpecId.get(item.spec.id) ?? null;
            return (
              <PrateleiraIso3d
                key={item.id}
                spec={item.spec}
                estrutura={est}
                angulo={angulo}
                fit={fit}
                ativaHover={hoveredId === item.spec.id}
                onHover={setHoveredId}
                onBlur={() => setHoveredId((atual) => (atual === item.spec.id ? null : atual))}
                onSelect={onSelectEstrutura}
              />
            );
          })}

          {/* Camada de rótulos em primeiro plano (nunca fica atrás dos blocos) */}
          <PillTexto
            x={angulo === 'entrada' ? 148 : 636}
            y={angulo === 'entrada' ? 92 : 418}
            texto="GALPÃO 2 · +0,55m"
            bg="hsl(215 24% 96%)"
            border="hsl(215 16% 68%)"
            color="hsl(215 26% 30%)"
          />
          <PillTexto
            x={angulo === 'entrada' ? 144 : 624}
            y={angulo === 'entrada' ? 378 : 74}
            texto="GALPÃO 1 · TÉRREO"
            bg="hsl(0 0% 100%)"
            border="hsl(240 5% 74%)"
            color="hsl(240 5% 32%)"
          />
          <PillTexto
            x={angulo === 'entrada' ? 500 : 284}
            y={angulo === 'entrada' ? 454 : 36}
            texto={angulo === 'entrada' ? '↑ ENTRADA' : 'ENTRADA ↓'}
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
          <PillTexto
            x={lblCaixas.x}
            y={lblCaixas.y}
            texto="Caixas Vazias"
            bg="hsl(0 0% 100%)"
            border="hsl(240 5% 68%)"
            color="hsl(240 5% 34%)"
          />

          {PRATELEIRAS_GALPAO_3D.map((spec) => (
            <PrateleiraPillOverlay
              key={`pill-${spec.id}`}
              spec={spec}
              estrutura={estruturaPorSpecId.get(spec.id) ?? null}
              angulo={angulo}
              fit={fit}
              ativaHover={hoveredId === spec.id}
              onHover={setHoveredId}
              onBlur={() => setHoveredId((atual) => (atual === spec.id ? null : atual))}
              onSelect={onSelectEstrutura}
            />
          ))}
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-600">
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
