import type { Estrutura, PosicaoComItens } from './types';
import { numFinito } from './utils';

export interface Ponto2d {
  x: number;
  y: number;
}

export interface Ponto3d {
  x: number;
  y: number;
  z: number;
}

export interface Caixa3dBounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

export interface CameraGalpao3d {
  yawDeg: number;
  pitchDeg: number;
  zoom: number;
}

export interface CameraVetores3d {
  right: Ponto3d;
  up: Ponto3d;
  dir: Ponto3d;
}

export interface FacesVisiveisCamera {
  xFace: 'x0' | 'x1';
  yFace: 'y0' | 'y1';
  zFace: 'z1';
  dir: Ponto3d;
}

export interface GalpaoLajeSpec {
  id: 'g1' | 'g2';
  nome: string;
  subtitulo: string;
  bounds: Caixa3dBounds;
}

export const MODULO_COMPRIMENTO_M = 2.3;
export const ESPESSURA_LONGARINA_M = 0.1;

export interface TrechoAlturaPrateleira {
  inicioModulo: number;
  fimModulo: number;
  alturasAndaresCm: readonly number[];
}

export interface PrateleiraSegmento3d {
  id: string;
  bounds: Caixa3dBounds;
  modulos: number;
  alturasAndaresCm: readonly number[];
}

export interface PrateleiraLayoutSpec {
  id: string;
  estruturaId: string;
  codigoCurto: string;
  nomePadrao: string;
  galpao: 'G1' | 'G2';
  faixaColunas: string;
  andares: number;
  modulos: number;
  alturasAndaresCm: readonly number[];
  trechosAltura?: readonly TrechoAlturaPrateleira[];
  vaosPadrao: number;
  orientacao: 'vertical' | 'horizontal';
  labelXFrac: number;
  bounds: Caixa3dBounds;
}

export interface RampaSpec {
  id: string;
  label: string;
  zInicio: number;
  zFim: number;
  bounds: Caixa3dBounds;
}

export interface FitGalpao3d {
  scale: number;
  offsetX: number;
  offsetY: number;
  vw: number;
  vh: number;
}

export type StatusOcupacaoGalpao = 'nao_cadastrada' | 'vazia' | 'em_uso' | 'critica';

export interface PaletaOcupacaoHsl {
  status: StatusOcupacaoGalpao;
  top: string;
  front: string;
  side: string;
  stroke: string;
  shellTop: string;
  shellFront: string;
  shellSide: string;
  shellStroke: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
}

export const PITCH_MIN_DEG = 18;
export const PITCH_MAX_DEG = 78;
export const ZOOM_MIN = 0.75;
export const ZOOM_MAX = 2.1;

export const CAMERA_ENTRADA: CameraGalpao3d = {
  yawDeg: 34,
  pitchDeg: 36,
  zoom: 1,
};

export const CAMERA_FUNDOS: CameraGalpao3d = {
  yawDeg: 214,
  pitchDeg: 36,
  zoom: 1,
};

export const GALPAO_LAJES: readonly GalpaoLajeSpec[] = [
  {
    id: 'g1',
    nome: 'Galpão 1',
    subtitulo: 'Térreo · Entrada',
    bounds: { x0: 0.4, x1: 16.2, y0: 0.4, y1: 22.3, z0: -0.15, z1: 0 },
  },
  {
    id: 'g2',
    nome: 'Galpão 2',
    subtitulo: 'Laje elevada (+0,55 m)',
    bounds: { x0: 7.0, x1: 28.2, y0: 22.3, y1: 36.5, z0: 0, z1: 0.55 },
  },
] as const;

export const RAMPA_GALPAO: RampaSpec = {
  id: 'rampa_g1_g2',
  label: 'Rampa',
  zInicio: 0,
  zFim: 0.55,
  bounds: { x0: 9.4, x1: 12.2, y0: 18.1, y1: 22.3, z0: 0, z1: 0.55 },
};

export const PRATELEIRAS_GALPAO_3D: readonly PrateleiraLayoutSpec[] = [
  {
    id: 'P1',
    estruturaId: 'estante_principal',
    codigoCurto: 'P1',
    nomePadrao: 'P1 · Esq.',
    galpao: 'G1',
    faixaColunas: 'A→F',
    andares: 5,
    modulos: 6,
    alturasAndaresCm: [80, 80, 80, 80, 80],
    vaosPadrao: 60,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 2.0, x1: 3.4, y0: 4.3, y1: 18.1, z0: 0, z1: 4.4 },
  },
  {
    id: 'P2',
    estruturaId: 'g1_prateleira_2',
    codigoCurto: 'P2',
    nomePadrao: 'P2 · Meio',
    galpao: 'G1',
    faixaColunas: 'A→F',
    andares: 5,
    modulos: 6,
    alturasAndaresCm: [80, 80, 80, 80, 80],
    vaosPadrao: 60,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 7.2, x1: 8.6, y0: 4.3, y1: 18.1, z0: 0, z1: 4.4 },
  },
  {
    id: 'P3',
    estruturaId: 'g1_prateleira_3',
    codigoCurto: 'P3',
    nomePadrao: 'P3 · Dir.',
    galpao: 'G1',
    faixaColunas: 'G→A',
    andares: 5,
    modulos: 7,
    alturasAndaresCm: [82, 82, 82, 82, 82],
    vaosPadrao: 70,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 13.0, x1: 14.4, y0: 2.0, y1: 18.1, z0: 0, z1: 4.5 },
  },
  {
    id: 'P4',
    estruturaId: 'g2_prateleira_4',
    codigoCurto: 'P4',
    nomePadrao: 'P4 · A→D',
    galpao: 'G2',
    faixaColunas: 'A→D',
    andares: 3,
    modulos: 4,
    alturasAndaresCm: [120, 120, 100],
    vaosPadrao: 24,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 8.4, x1: 9.8, y0: 24.7, y1: 33.9, z0: 0.55, z1: 4.15 },
  },
  {
    id: 'P5',
    estruturaId: 'g2_prateleira_5',
    codigoCurto: 'P5',
    nomePadrao: 'P5 · E→I',
    galpao: 'G2',
    faixaColunas: 'E→I',
    andares: 3,
    modulos: 5,
    // E–G têm 2º andar de 87 cm; H–I têm 2º andar de 124 cm (desnível em trechosAltura)
    alturasAndaresCm: [98, 87, 100],
    trechosAltura: [
      { inicioModulo: 0, fimModulo: 3, alturasAndaresCm: [98, 87, 100] },
      { inicioModulo: 3, fimModulo: 5, alturasAndaresCm: [98, 124, 100] },
    ],
    vaosPadrao: 30,
    orientacao: 'horizontal',
    labelXFrac: 0.5,
    bounds: { x0: 10.2, x1: 21.7, y0: 33.5, y1: 34.9, z0: 0.55, z1: 3.97 },
  },
  {
    id: 'P6',
    estruturaId: 'g2_prateleira_6',
    codigoCurto: 'P6',
    nomePadrao: 'P6 · F→D',
    galpao: 'G2',
    faixaColunas: 'F→D',
    andares: 3,
    modulos: 3,
    alturasAndaresCm: [124, 124, 100],
    vaosPadrao: 18,
    orientacao: 'horizontal',
    labelXFrac: 0.28,
    bounds: { x0: 14.6, x1: 21.5, y0: 27.9, y1: 29.3, z0: 0.55, z1: 4.23 },
  },
  {
    id: 'P7',
    estruturaId: 'g2_prateleira_7',
    codigoCurto: 'P7',
    nomePadrao: 'P7 · A→C',
    galpao: 'G2',
    faixaColunas: 'A→C',
    andares: 3,
    modulos: 3,
    alturasAndaresCm: [122, 122, 100],
    vaosPadrao: 18,
    orientacao: 'horizontal',
    labelXFrac: 0.72,
    bounds: { x0: 14.6, x1: 21.5, y0: 26.2, y1: 27.6, z0: 0.55, z1: 4.19 },
  },
  {
    id: 'P8',
    estruturaId: 'g2_prateleira_8',
    codigoCurto: 'P8',
    nomePadrao: 'P8 · Canto M→H',
    galpao: 'G2',
    faixaColunas: 'M→H · sem K',
    andares: 3,
    modulos: 5,
    alturasAndaresCm: [120, 78, 100],
    vaosPadrao: 30,
    orientacao: 'horizontal',
    labelXFrac: 0.5,
    bounds: { x0: 15.2, x1: 26.7, y0: 22.5, y1: 23.9, z0: 0.55, z1: 3.73 },
  },
] as const;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Soma as alturas reais dos andares em metros + espessura das longarinas entre níveis.
 */
export function calcularAlturaTotalPrateleiraM(
  alturasAndaresCm: readonly number[],
  espessuraLongarinaM = ESPESSURA_LONGARINA_M,
): number {
  if (!Array.isArray(alturasAndaresCm) || alturasAndaresCm.length === 0) return 0;
  const beam = Number.isFinite(espessuraLongarinaM) && espessuraLongarinaM >= 0
    ? espessuraLongarinaM
    : ESPESSURA_LONGARINA_M;
  let somaCm = 0;
  for (const h of alturasAndaresCm) {
    somaCm += Number.isFinite(h) && h > 0 ? h : 0;
  }
  const longarinas = Math.max(0, alturasAndaresCm.length - 1) * beam;
  return round2(somaCm / 100 + longarinas);
}

/**
 * Retorna as cotas Z (em metros) do centro de cada longarina horizontal entre andares.
 */
export function calcularCotasLongarinasZ(
  z0: number,
  alturasAndaresCm: readonly number[],
  espessuraLongarinaM = ESPESSURA_LONGARINA_M,
): number[] {
  if (!Array.isArray(alturasAndaresCm) || alturasAndaresCm.length <= 1) return [];
  const baseZ = Number.isFinite(z0) ? z0 : 0;
  const beam = Number.isFinite(espessuraLongarinaM) && espessuraLongarinaM >= 0
    ? espessuraLongarinaM
    : ESPESSURA_LONGARINA_M;
  const cotas: number[] = [];
  let zAcum = baseZ;
  for (let i = 0; i < alturasAndaresCm.length - 1; i += 1) {
    const hM = Number.isFinite(alturasAndaresCm[i]) && alturasAndaresCm[i] > 0
      ? alturasAndaresCm[i] / 100
      : 0.8;
    zAcum += hM;
    cotas.push(round2(zAcum + beam * 0.5));
    zAcum += beam;
  }
  return cotas;
}

/**
 * Divide a prateleira em trechos físicos quando houver desnível real (ex.: P5 E–G vs H–I).
 */
export function segmentosPrateleira3d(spec: PrateleiraLayoutSpec): PrateleiraSegmento3d[] {
  const b = spec.bounds;
  if (!spec.trechosAltura || spec.trechosAltura.length === 0 || spec.modulos <= 0) {
    return [
      {
        id: spec.id,
        bounds: b,
        modulos: spec.modulos,
        alturasAndaresCm: spec.alturasAndaresCm,
      },
    ];
  }

  return spec.trechosAltura.map((t, idx) => {
    const f0 = Math.max(0, Math.min(1, t.inicioModulo / spec.modulos));
    const f1 = Math.max(f0, Math.min(1, t.fimModulo / spec.modulos));
    const altTotal = calcularAlturaTotalPrateleiraM(t.alturasAndaresCm);
    const bounds: Caixa3dBounds =
      spec.orientacao === 'horizontal'
        ? {
            ...b,
            x0: round2(b.x0 + (b.x1 - b.x0) * f0),
            x1: round2(b.x0 + (b.x1 - b.x0) * f1),
            z1: round2(b.z0 + altTotal),
          }
        : {
            ...b,
            y0: round2(b.y0 + (b.y1 - b.y0) * f0),
            y1: round2(b.y0 + (b.y1 - b.y0) * f1),
            z1: round2(b.z0 + altTotal),
          };
    return {
      id: `${spec.id}-t${idx}`,
      bounds,
      modulos: Math.max(1, t.fimModulo - t.inicioModulo),
      alturasAndaresCm: t.alturasAndaresCm,
    };
  });
}

export interface SlotGeo3d {
  zBase: number;
  zTrayTop: number;
  altCm: number;
}

export interface ColunaGeo3d {
  col: string;
  x0: number;
  x1: number;
  depthCm: number;
  maxZ: number;
}

export interface LayoutGeoPrateleira3d {
  minAndar: number;
  slotGeoPorColAndar: Map<string, SlotGeo3d>;
  zBasePorAndar: Map<number, number>;
  zTrayTopPorAndar: Map<number, number>;
  altPorAndar: Map<number, number>;
  totalZ: number;
  xCols: ColunaGeo3d[];
  totalX: number;
  maxDepth: number;
  vigaH: number;
}

/**
 * Calcula a geometria real em cm de cada (coluna, andar) respeitando alturas distintas por trecho
 * (ex.: P5 E–G 87 cm vs H–I 124 cm) e a ordem real das colunas recebida.
 */
export function calcularLayoutPrateleira3d(
  colunas: readonly string[],
  andares: readonly number[],
  posicoes: ReadonlyArray<PosicaoComItens>,
  estradoComprimentoCm = 120,
  vigaH = 8,
): LayoutGeoPrateleira3d {
  const allAsc = [...andares].sort((a, b) => a - b);
  const minAndar = allAsc[0] ?? 1;
  const slotGeoPorColAndar = new Map<string, SlotGeo3d>();
  const zBasePorAndar = new Map<number, number>();
  const zTrayTopPorAndar = new Map<number, number>();
  const altPorAndar = new Map<number, number>();

  const depthEstRaw = numFinito(estradoComprimentoCm, 120);
  let maxDepth = depthEstRaw > 0 ? depthEstRaw : 120;
  const gapCol = 10;
  const xCols: ColunaGeo3d[] = [];
  let xAcum = 0;
  let totalZ = 80;

  for (const col of colunas) {
    const colSlots = posicoes.filter((p) => p.coluna === col);
    const firstAndar = colSlots[0]?.andar;
    const slotsUmAndar = colSlots.filter((p) => p.andar === firstAndar);
    const colWidth =
      slotsUmAndar.reduce((acc, p) => {
        const w = numFinito(p.larguraCm, 100);
        return acc + (w > 0 ? w : 100);
      }, 0) || 200;

    let colDepth = maxDepth;
    for (const s of colSlots) {
      const compS = numFinito(s.comprimentoCm, 0);
      if (compS > colDepth) colDepth = compS;
      if (compS > maxDepth) maxDepth = compS;
    }

    let zAcum = 0;
    for (const a of allAsc) {
      const slotsColAndar = colSlots.filter((p) => p.andar === a);
      const ref = slotsColAndar[0] ?? posicoes.find((p) => p.andar === a);
      const hMax = slotsColAndar.reduce((best, p) => {
        const hv = numFinito(p.alturaCm, 0);
        return hv > best ? hv : best;
      }, 0);
      const hRaw = hMax > 0 ? hMax : numFinito(ref?.alturaCm, 74);
      const h = hRaw > 0 ? hRaw : 74;
      const ehChao = a === minAndar;
      const trayTop = ehChao ? zAcum : zAcum + vigaH;

      slotGeoPorColAndar.set(`${col}:${a}`, {
        zBase: zAcum,
        zTrayTop: trayTop,
        altCm: h,
      });

      if (!zBasePorAndar.has(a)) zBasePorAndar.set(a, zAcum);
      if (!zTrayTopPorAndar.has(a)) zTrayTopPorAndar.set(a, trayTop);
      if (!altPorAndar.has(a)) altPorAndar.set(a, h);

      zAcum = trayTop + h;
    }

    if (zAcum > totalZ) totalZ = zAcum;
    xCols.push({
      col,
      x0: xAcum,
      x1: xAcum + colWidth,
      depthCm: colDepth,
      maxZ: zAcum,
    });
    xAcum += colWidth + gapCol;
  }

  // Fallback para chamadas sem colunas
  if (colunas.length === 0) {
    let zAcum = 0;
    for (const a of allAsc) {
      const ref = posicoes.find((p) => p.andar === a);
      const hRaw = numFinito(ref?.alturaCm, 74);
      const h = hRaw > 0 ? hRaw : 74;
      const ehChao = a === minAndar;
      const trayTop = ehChao ? zAcum : zAcum + vigaH;
      zBasePorAndar.set(a, zAcum);
      zTrayTopPorAndar.set(a, trayTop);
      altPorAndar.set(a, h);
      zAcum = trayTop + h;
    }
    totalZ = Math.max(80, zAcum);
  }

  const totalX = Math.max(120, xAcum - gapCol);
  return {
    minAndar,
    slotGeoPorColAndar,
    zBasePorAndar,
    zTrayTopPorAndar,
    altPorAndar,
    totalZ,
    xCols,
    totalX,
    maxDepth,
    vigaH,
  };
}

export function normalizarYawDeg(yawDeg: number): number {
  if (!Number.isFinite(yawDeg)) return 0;
  const n = yawDeg % 360;
  return n < 0 ? n + 360 : n;
}

export function clampCameraGalpao3d(camera: CameraGalpao3d): CameraGalpao3d {
  return {
    yawDeg: normalizarYawDeg(Number.isFinite(camera.yawDeg) ? camera.yawDeg : CAMERA_ENTRADA.yawDeg),
    pitchDeg: Math.min(
      PITCH_MAX_DEG,
      Math.max(PITCH_MIN_DEG, Number.isFinite(camera.pitchDeg) ? camera.pitchDeg : CAMERA_ENTRADA.pitchDeg),
    ),
    zoom: Math.min(
      ZOOM_MAX,
      Math.max(ZOOM_MIN, Number.isFinite(camera.zoom) ? camera.zoom : 1),
    ),
  };
}

/**
 * Base ortonormal da câmera ortográfica 3D:
 * - right: eixo horizontal da tela (+X na tela)
 * - up: eixo vertical para cima no mundo (+up projeta para -Y no SVG)
 * - dir: vetor unitário que aponta do centro da cena PARA a câmera
 */
export function cameraVetores(camera: CameraGalpao3d): CameraVetores3d {
  const c = clampCameraGalpao3d(camera);
  const yaw = (c.yawDeg * Math.PI) / 180;
  const pitch = (c.pitchDeg * Math.PI) / 180;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  return {
    right: { x: cosY, y: -sinY, z: 0 },
    up: { x: sinY * sinP, y: cosY * sinP, z: cosP },
    dir: { x: -sinY * cosP, y: -cosY * cosP, z: sinP },
  };
}

/**
 * Escolhe por produto escalar com o vetor da câmera quais 2 faces laterais + topo apontam para ela.
 */
export function facesVisiveisPorCamera(camera: CameraGalpao3d): FacesVisiveisCamera {
  const { dir } = cameraVetores(camera);
  return {
    xFace: dir.x >= 0 ? 'x1' : 'x0',
    yFace: dir.y >= 0 ? 'y1' : 'y0',
    zFace: 'z1',
    dir,
  };
}

/**
 * Projeta um ponto 3D com câmera ortográfica contínua.
 * Sem `fit`, retorna coordenadas no plano da câmera; com `fit`, retorna pixels no SVG.
 */
export function projetarCamera3d(
  ponto: Ponto3d,
  camera: CameraGalpao3d,
  fit?: FitGalpao3d,
): Ponto2d {
  const { right, up } = cameraVetores(camera);
  const px = Number.isFinite(ponto.x) ? ponto.x : 0;
  const py = Number.isFinite(ponto.y) ? ponto.y : 0;
  const pz = Number.isFinite(ponto.z) ? ponto.z : 0;
  const ox = px * right.x + py * right.y + pz * right.z;
  const oy = -(px * up.x + py * up.y + pz * up.z);

  if (!fit) {
    return { x: ox, y: oy };
  }

  const scale = Number.isFinite(fit.scale) ? fit.scale : 1;
  const offsetX = Number.isFinite(fit.offsetX) ? fit.offsetX : 0;
  const offsetY = Number.isFinite(fit.offsetY) ? fit.offsetY : 0;
  return {
    x: offsetX + ox * scale,
    y: offsetY + oy * scale,
  };
}

const CAIXAS_CENA_FIT: readonly Caixa3dBounds[] = [
  ...GALPAO_LAJES.map((l) => l.bounds),
  ...PRATELEIRAS_GALPAO_3D.map((p) => p.bounds),
  RAMPA_GALPAO.bounds,
];

// Diâmetro máximo no plano XY da planta em L + altura total para escala sem "respiração" ao girar horizontalmente
const { DIAMETRO_XY_CENA, ALTURA_Z_CENA } = (() => {
  const ptsXY: Ponto2d[] = [];
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of CAIXAS_CENA_FIT) {
    ptsXY.push(
      { x: b.x0, y: b.y0 },
      { x: b.x1, y: b.y0 },
      { x: b.x1, y: b.y1 },
      { x: b.x0, y: b.y1 },
    );
    if (b.z0 < minZ) minZ = b.z0;
    if (b.z1 > maxZ) maxZ = b.z1;
  }
  let maxD2 = 0;
  for (let i = 0; i < ptsXY.length; i += 1) {
    for (let j = i + 1; j < ptsXY.length; j += 1) {
      const dx = ptsXY[i].x - ptsXY[j].x;
      const dy = ptsXY[i].y - ptsXY[j].y;
      const d2 = dx * dx + dy * dy;
      if (d2 > maxD2) maxD2 = d2;
    }
  }
  return {
    DIAMETRO_XY_CENA: Math.max(1, Math.sqrt(maxD2)),
    ALTURA_Z_CENA: Math.max(1, maxZ - minZ),
  };
})();

export function calcularFitGalpao3d(
  camera: CameraGalpao3d,
  vw = 780,
  vh = 490,
): FitGalpao3d {
  const safeVw = Number.isFinite(vw) && vw > 0 ? vw : 780;
  const safeVh = Number.isFinite(vh) && vh > 0 ? vh : 490;
  const c = clampCameraGalpao3d(camera);
  const { right, up } = cameraVetores(c);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const b of CAIXAS_CENA_FIT) {
    const xs = [b.x0, b.x1];
    const ys = [b.y0, b.y1];
    const zs = [b.z0, b.z1];
    for (const x of xs) {
      for (const y of ys) {
        for (const z of zs) {
          const ox = x * right.x + y * right.y + z * right.z;
          const oy = -(x * up.x + y * up.y + z * up.z);
          if (ox < minX) minX = ox;
          if (ox > maxX) maxX = ox;
          if (oy < minY) minY = oy;
          if (oy > maxY) maxY = oy;
        }
      }
    }
  }

  const padX = 84;
  const padTop = 44;
  const padBottom = 38;
  const pitchRad = (c.pitchDeg * Math.PI) / 180;
  const maxSpanX = DIAMETRO_XY_CENA;
  const maxSpanY = DIAMETRO_XY_CENA * Math.sin(pitchRad) + ALTURA_Z_CENA * Math.cos(pitchRad);

  const curSpanX = Math.max(1, maxX - minX);
  const curSpanY = Math.max(1, maxY - minY);
  const availW = Math.max(1, safeVw - padX);
  const availH = Math.max(1, safeVh - padTop - padBottom);
  const baseScale = Math.min(
    availW / Math.max(maxSpanX, curSpanX),
    availH / Math.max(maxSpanY, curSpanY),
  );
  const scale = baseScale * c.zoom;

  const centerOx = (minX + maxX) * 0.5;
  const centerOy = (minY + maxY) * 0.5;
  const viewCenterX = safeVw * 0.5;
  const viewCenterY =
    safeVh > padTop + padBottom ? padTop + (safeVh - padTop - padBottom) * 0.5 : safeVh * 0.5;

  const offsetX = viewCenterX - centerOx * scale;
  const offsetY = viewCenterY - centerOy * scale;

  return { scale, offsetX, offsetY, vw: safeVw, vh: safeVh };
}

/**
 * Ordenação topológica de Painter para caixas axis-aligned em qualquer ângulo 3D.
 * Respeita separação por planos X/Y/Z na direção da câmera (`dir`) e usa distância média + `z0` no desempate.
 */
export function ordenarBlocosCamera<T extends { id: string; bounds: Caixa3dBounds }>(
  itens: readonly T[],
  camera: CameraGalpao3d,
): T[] {
  const n = itens.length;
  if (n <= 1) return [...itens];

  const EPS = 1e-6;
  const { dir } = cameraVetores(camera);
  const finiteOr = (v: number, fb = 0) => (Number.isFinite(v) ? v : fb);
  const safeBounds = itens.map((item) => {
    const b = item.bounds;
    return {
      x0: finiteOr(b?.x0),
      x1: finiteOr(b?.x1),
      y0: finiteOr(b?.y0),
      y1: finiteOr(b?.y1),
      z0: finiteOr(b?.z0),
      z1: finiteOr(b?.z1),
    };
  });

  const depthKeys = safeBounds.map((b) => {
    const cx = (b.x0 + b.x1) * 0.5;
    const cy = (b.y0 + b.y1) * 0.5;
    const cz = (b.z0 + b.z1) * 0.5;
    return -(cx * dir.x + cy * dir.y + cz * dir.z);
  });

  const isBehind = (a: Caixa3dBounds, b: Caixa3dBounds): boolean => {
    if (dir.x > EPS && a.x1 <= b.x0 + EPS) return true;
    if (dir.x < -EPS && a.x0 >= b.x1 - EPS) return true;
    if (dir.y > EPS && a.y1 <= b.y0 + EPS) return true;
    if (dir.y < -EPS && a.y0 >= b.y1 - EPS) return true;
    if (dir.z > EPS && a.z1 <= b.z0 + EPS) return true;
    return false;
  };

  const adj: number[][] = Array.from({ length: n }, () => []);
  const inDegree = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i += 1) {
    const a = safeBounds[i];
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const b = safeBounds[j];
      const aBehindB = isBehind(a, b);
      const bBehindA = isBehind(b, a);
      if (aBehindB && !bBehindA) {
        adj[i].push(j);
        inDegree[j] += 1;
      }
    }
  }

  const compareTie = (i: number, best: number): boolean => {
    const diffDepth = depthKeys[i] - depthKeys[best];
    if (Math.abs(diffDepth) > 1e-5) return diffDepth < 0;
    return safeBounds[i].z0 < safeBounds[best].z0;
  };

  const visited = new Array<boolean>(n).fill(false);
  const result: T[] = [];

  for (let step = 0; step < n; step += 1) {
    let chosen = -1;

    for (let i = 0; i < n; i += 1) {
      if (visited[i] || inDegree[i] !== 0) continue;
      if (chosen === -1 || compareTie(i, chosen)) {
        chosen = i;
      }
    }

    if (chosen === -1) {
      for (let i = 0; i < n; i += 1) {
        if (visited[i]) continue;
        if (
          chosen === -1 ||
          inDegree[i] < inDegree[chosen] ||
          (inDegree[i] === inDegree[chosen] && compareTie(i, chosen))
        ) {
          chosen = i;
        }
      }
    }

    if (chosen === -1) break;
    visited[chosen] = true;
    result.push(itens[chosen]);
    for (const next of adj[chosen]) {
      inDegree[next] = Math.max(0, inDegree[next] - 1);
    }
  }

  return result;
}

/**
 * Verifica pares com sobreposição estrita no plano XY (ignora apenas bordas encostadas).
 */
export function verificarSemSobreposicaoXY(
  blocos: ReadonlyArray<{ id: string; bounds: Caixa3dBounds }>,
  eps = 1e-6,
): Array<[string, string]> {
  const conflitos: Array<[string, string]> = [];
  for (let i = 0; i < blocos.length; i += 1) {
    const a = blocos[i].bounds;
    for (let j = i + 1; j < blocos.length; j += 1) {
      const b = blocos[j].bounds;
      const overlapX = a.x0 < b.x1 - eps && a.x1 > b.x0 + eps;
      const overlapY = a.y0 < b.y1 - eps && a.y1 > b.y0 + eps;
      if (overlapX && overlapY) {
        conflitos.push([blocos[i].id, blocos[j].id]);
      }
    }
  }
  return conflitos;
}

export function corOcupacaoHsl(
  ocupacaoPct: number | null | undefined,
  posicoesOcupadas: number,
  cadastrada = true,
): PaletaOcupacaoHsl {
  if (!cadastrada) {
    return {
      status: 'nao_cadastrada',
      top: 'hsl(240 5% 94%)',
      front: 'hsl(240 5% 89%)',
      side: 'hsl(240 5% 84%)',
      stroke: 'hsl(240 5% 62%)',
      shellTop: 'hsl(240 5% 96%)',
      shellFront: 'hsl(240 5% 92%)',
      shellSide: 'hsl(240 5% 88%)',
      shellStroke: 'hsl(240 5% 66%)',
      badgeBg: 'hsl(240 5% 95%)',
      badgeText: 'hsl(240 4% 46%)',
      badgeBorder: 'hsl(240 6% 80%)',
    };
  }

  const ocupadas = Number.isFinite(posicoesOcupadas) ? posicoesOcupadas : 0;
  const pct = Number.isFinite(ocupacaoPct) ? Math.max(0, Number(ocupacaoPct)) : 0;
  if (ocupadas <= 0 || pct <= 0) {
    return {
      status: 'vazia',
      top: 'hsl(240 5% 95%)',
      front: 'hsl(240 5% 90%)',
      side: 'hsl(240 5% 85%)',
      stroke: 'hsl(240 5% 56%)',
      shellTop: 'hsl(240 5% 97%)',
      shellFront: 'hsl(240 5% 93%)',
      shellSide: 'hsl(240 5% 89%)',
      shellStroke: 'hsl(240 5% 58%)',
      badgeBg: 'hsl(0 0% 100%)',
      badgeText: 'hsl(240 5% 34%)',
      badgeBorder: 'hsl(240 6% 78%)',
    };
  }

  if (pct >= 90) {
    return {
      status: 'critica',
      top: 'hsl(45 96% 82%)',
      front: 'hsl(42 94% 68%)',
      side: 'hsl(38 88% 56%)',
      stroke: 'hsl(32 82% 38%)',
      shellTop: 'hsl(48 80% 95%)',
      shellFront: 'hsl(48 60% 91%)',
      shellSide: 'hsl(45 48% 87%)',
      shellStroke: 'hsl(35 70% 48%)',
      badgeBg: 'hsl(48 96% 94%)',
      badgeText: 'hsl(28 80% 30%)',
      badgeBorder: 'hsl(38 86% 62%)',
    };
  }

  return {
    status: 'em_uso',
    top: 'hsl(149 78% 82%)',
    front: 'hsl(152 70% 66%)',
    side: 'hsl(158 62% 52%)',
    stroke: 'hsl(160 80% 30%)',
    shellTop: 'hsl(150 45% 95%)',
    shellFront: 'hsl(150 35% 91%)',
    shellSide: 'hsl(150 28% 87%)',
    shellStroke: 'hsl(160 54% 42%)',
    badgeBg: 'hsl(152 80% 94%)',
    badgeText: 'hsl(162 78% 24%)',
    badgeBorder: 'hsl(156 64% 58%)',
  };
}

export function resolverEstruturaParaSpec(
  spec: PrateleiraLayoutSpec,
  estruturas: ReadonlyArray<Estrutura>,
): Estrutura | null {
  if (!Array.isArray(estruturas) || estruturas.length === 0) return null;

  const alvoId = (spec.estruturaId ?? '').trim().toLowerCase();
  if (alvoId) {
    const exata = estruturas.find((e) => (e?.id ?? '').trim().toLowerCase() === alvoId);
    if (exata) return exata;
  }

  const numMatch = (spec.codigoCurto ?? '').match(/\d+/);
  if (numMatch) {
    const num = numMatch[0];
    const regexPrefixo = new RegExp(
      `^(?:Galp[aã]o\\s+\\d+\\s*[:—-]\\s*)*(?:P${num}|Prateleira\\s+${num})(?:\\b|$)`,
      'i',
    );
    const porNome = estruturas.find((e) => regexPrefixo.test((e?.nome ?? '').trim()));
    if (porNome) return porNome;
  }

  return null;
}
