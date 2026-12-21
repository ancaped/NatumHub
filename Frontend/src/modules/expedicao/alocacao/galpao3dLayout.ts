import type { Estrutura } from './types';

export type AnguloGalpao3d = 'entrada' | 'fundos';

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

export interface GalpaoLajeSpec {
  id: 'g1' | 'g2';
  nome: string;
  subtitulo: string;
  bounds: Caixa3dBounds;
}

export interface PrateleiraLayoutSpec {
  id: string;
  estruturaId: string;
  codigoCurto: string;
  nomePadrao: string;
  galpao: 'G1' | 'G2';
  faixaColunas: string;
  andares: number;
  vaosPadrao: number;
  orientacao: 'vertical' | 'horizontal';
  labelXFrac: number;
  bounds: Caixa3dBounds;
}

export interface AreaApoioSpec {
  id: string;
  label: string;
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

export const GALPAO_LAJES: readonly GalpaoLajeSpec[] = [
  {
    id: 'g1',
    nome: 'Galpão 1',
    subtitulo: 'Térreo · Entrada',
    bounds: { x0: 0.4, x1: 19.0, y0: 0.4, y1: 20.0, z0: -0.25, z1: 0 },
  },
  {
    id: 'g2',
    nome: 'Galpão 2',
    subtitulo: 'Laje elevada (+0,55 m)',
    bounds: { x0: 7.0, x1: 28.2, y0: 20.0, y1: 34.2, z0: 0, z1: 0.55 },
  },
] as const;

export const AREA_CAIXAS_VAZIAS: AreaApoioSpec = {
  id: 'caixas_vazias',
  label: 'Caixas Vazias',
  bounds: { x0: 15.0, x1: 17.6, y0: 2.5, y1: 5.8, z0: 0, z1: 0.35 },
};

export const RAMPA_GALPAO: RampaSpec = {
  id: 'rampa_g1_g2',
  label: 'Rampa',
  zInicio: 0,
  zFim: 0.55,
  bounds: { x0: 9.4, x1: 12.2, y0: 15.8, y1: 20.0, z0: 0, z1: 0.55 },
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
    vaosPadrao: 60,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 2.0, x1: 3.4, y0: 2.0, y1: 15.8, z0: 0, z1: 4.6 },
  },
  {
    id: 'P2',
    estruturaId: 'g1_prateleira_2',
    codigoCurto: 'P2',
    nomePadrao: 'P2 · Meio',
    galpao: 'G1',
    faixaColunas: 'A→F',
    andares: 5,
    vaosPadrao: 60,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 7.2, x1: 8.6, y0: 2.0, y1: 15.8, z0: 0, z1: 4.6 },
  },
  {
    id: 'P3',
    estruturaId: 'g1_prateleira_3',
    codigoCurto: 'P3',
    nomePadrao: 'P3 · Dir.',
    galpao: 'G1',
    faixaColunas: 'G→A',
    andares: 5,
    vaosPadrao: 70,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 13.0, x1: 14.4, y0: 2.0, y1: 18.1, z0: 0, z1: 4.7 },
  },
  {
    id: 'P4',
    estruturaId: 'g2_prateleira_4',
    codigoCurto: 'P4',
    nomePadrao: 'P4 · A–D',
    galpao: 'G2',
    faixaColunas: 'A–D',
    andares: 3,
    vaosPadrao: 24,
    orientacao: 'vertical',
    labelXFrac: 0.5,
    bounds: { x0: 8.4, x1: 9.8, y0: 22.4, y1: 31.6, z0: 0.55, z1: 4.05 },
  },
  {
    id: 'P5',
    estruturaId: 'g2_prateleira_5',
    codigoCurto: 'P5',
    nomePadrao: 'P5 · E–I',
    galpao: 'G2',
    faixaColunas: 'E–I',
    andares: 3,
    vaosPadrao: 30,
    orientacao: 'horizontal',
    labelXFrac: 0.5,
    bounds: { x0: 10.2, x1: 21.7, y0: 31.2, y1: 32.6, z0: 0.55, z1: 3.75 },
  },
  {
    id: 'P6',
    estruturaId: 'g2_prateleira_6',
    codigoCurto: 'P6',
    nomePadrao: 'P6 · F→D',
    galpao: 'G2',
    faixaColunas: 'F→D',
    andares: 3,
    vaosPadrao: 18,
    orientacao: 'horizontal',
    labelXFrac: 0.28,
    bounds: { x0: 14.6, x1: 21.5, y0: 25.6, y1: 27.0, z0: 0.55, z1: 4.05 },
  },
  {
    id: 'P7',
    estruturaId: 'g2_prateleira_7',
    codigoCurto: 'P7',
    nomePadrao: 'P7 · A→C',
    galpao: 'G2',
    faixaColunas: 'A→C',
    andares: 3,
    vaosPadrao: 18,
    orientacao: 'horizontal',
    labelXFrac: 0.72,
    bounds: { x0: 14.6, x1: 21.5, y0: 23.9, y1: 25.3, z0: 0.55, z1: 4.05 },
  },
  {
    id: 'P8',
    estruturaId: 'g2_prateleira_8',
    codigoCurto: 'P8',
    nomePadrao: 'P8 · Canto M→H',
    galpao: 'G2',
    faixaColunas: 'M→H',
    andares: 3,
    vaosPadrao: 30,
    orientacao: 'horizontal',
    labelXFrac: 0.5,
    bounds: { x0: 15.2, x1: 26.7, y0: 20.2, y1: 21.6, z0: 0.55, z1: 3.75 },
  },
] as const;

export function paraViewCoords(p: Ponto3d, angulo: AnguloGalpao3d): Ponto3d {
  if (angulo === 'fundos') {
    return { x: -p.x, y: -p.y, z: p.z };
  }
  return { x: p.x, y: p.y, z: p.z };
}

export function boundsParaView(b: Caixa3dBounds, angulo: AnguloGalpao3d): Caixa3dBounds {
  if (angulo === 'fundos') {
    return {
      x0: -b.x1,
      x1: -b.x0,
      y0: -b.y1,
      y1: -b.y0,
      z0: b.z0,
      z1: b.z1,
    };
  }
  return { ...b };
}

/**
 * Projeção isométrica/axonométrica no espaço da câmera:
 * +vx segue para direita-cima, +vy segue para esquerda-cima, +vz sobe na vertical.
 */
export function projetarIsometrico(p: Ponto3d, angulo: AnguloGalpao3d): Ponto2d {
  const v = paraViewCoords(p, angulo);
  return {
    x: v.x * 0.9 - v.y * 0.42,
    y: -v.x * 0.2 - v.y * 0.6 - v.z * 0.85,
  };
}

export function calcularFitGalpao3d(
  angulo: AnguloGalpao3d,
  vw = 780,
  vh = 490,
): FitGalpao3d {
  const caixas = [
    ...GALPAO_LAJES.map((l) => l.bounds),
    ...PRATELEIRAS_GALPAO_3D.map((p) => p.bounds),
    AREA_CAIXAS_VAZIAS.bounds,
    RAMPA_GALPAO.bounds,
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const b of caixas) {
    const xs = [b.x0, b.x1];
    const ys = [b.y0, b.y1];
    const zs = [b.z0, b.z1];
    for (const x of xs) {
      for (const y of ys) {
        for (const z of zs) {
          const pt = projetarIsometrico({ x, y, z }, angulo);
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
        }
      }
    }
  }

  const padLeft = 42;
  const padRight = 42;
  const padTop = 44;
  const padBottom = 38;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const scale = Math.min(
    (vw - padLeft - padRight) / spanX,
    (vh - padTop - padBottom) / spanY,
  );

  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const offsetX = padLeft + (vw - padLeft - padRight - usedW) * 0.5 - minX * scale;
  const offsetY = padTop + (vh - padTop - padBottom - usedH) * 0.5 - minY * scale;

  return { scale, offsetX, offsetY, vw, vh };
}

export function projetarComFit(
  p: Ponto3d,
  angulo: AnguloGalpao3d,
  fit: FitGalpao3d,
): Ponto2d {
  const iso = projetarIsometrico(p, angulo);
  return {
    x: fit.offsetX + iso.x * fit.scale,
    y: fit.offsetY + iso.y * fit.scale,
  };
}

/**
 * Ordenação topológica de Painter para caixas axis-aligned em espaço de câmera (-vx, -vy, +vz).
 * Garante oclusão exata mesmo entre prateleiras longas e estreitas e a rampa.
 */
export function ordenarBlocosPainter<T extends { id: string; bounds: Caixa3dBounds }>(
  itens: readonly T[],
  angulo: AnguloGalpao3d,
): T[] {
  const n = itens.length;
  if (n <= 1) return [...itens];

  const EPS = 1e-6;
  const viewBoxes = itens.map((item) => boundsParaView(item.bounds, angulo));
  const depthKeys = viewBoxes.map(
    (v) => -((v.x0 + v.x1) * 0.5 + (v.y0 + v.y1) * 0.5) + (v.z0 + v.z1) * 0.25,
  );

  const adj: number[][] = Array.from({ length: n }, () => []);
  const inDegree = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i += 1) {
    const a = viewBoxes[i];
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const b = viewBoxes[j];
      const aBehindB =
        a.x0 >= b.x1 - EPS || a.y0 >= b.y1 - EPS || a.z1 <= b.z0 + EPS;
      const bBehindA =
        b.x0 >= a.x1 - EPS || b.y0 >= a.y1 - EPS || b.z1 <= a.z0 + EPS;

      if (aBehindB && !bBehindA) {
        adj[i].push(j);
        inDegree[j] += 1;
      }
    }
  }

  const visited = new Array<boolean>(n).fill(false);
  const result: T[] = [];

  for (let step = 0; step < n; step += 1) {
    let chosen = -1;

    for (let i = 0; i < n; i += 1) {
      if (visited[i] || inDegree[i] !== 0) continue;
      if (chosen === -1 || depthKeys[i] < depthKeys[chosen]) {
        chosen = i;
      }
    }

    if (chosen === -1) {
      // Fallback defensivo caso haja ciclo em entradas arbitrárias
      for (let i = 0; i < n; i += 1) {
        if (visited[i]) continue;
        if (
          chosen === -1 ||
          inDegree[i] < inDegree[chosen] ||
          (inDegree[i] === inDegree[chosen] && depthKeys[i] < depthKeys[chosen])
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

  const pct = Number.isFinite(ocupacaoPct) ? Math.max(0, Number(ocupacaoPct)) : 0;
  if (posicoesOcupadas <= 0 || pct <= 0) {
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
  const alvoId = spec.estruturaId.trim().toLowerCase();
  const exata = estruturas.find((e) => e.id.trim().toLowerCase() === alvoId);
  if (exata) return exata;

  const numMatch = spec.codigoCurto.match(/\d+/);
  if (numMatch) {
    const num = numMatch[0];
    const regexPrefixo = new RegExp(
      `^(?:Galp[aã]o\\s+\\d+\\s*[:—-]\\s*)*(?:P${num}|Prateleira\\s+${num})(?:\\b|$)`,
      'i',
    );
    const porNome = estruturas.find((e) => regexPrefixo.test(e.nome.trim()));
    if (porNome) return porNome;
  }

  return null;
}
