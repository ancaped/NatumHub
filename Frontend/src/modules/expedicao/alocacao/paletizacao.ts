import type { PosicaoComItens } from './types';
import { numFinito } from './utils';

export type PadraoPaletizacao = 'normal' | 'rotacionado' | 'amarracao';

export interface DimensoesCaixaPalete {
  alturaCm: number;
  comprimentoCm: number;
  larguraCm: number;
  empilhamentoMax?: number | null;
  podeGirar?: boolean | null;
  pesoBrutoKg?: number | null;
}

export interface CaixaNoPalete {
  x: number;
  y: number;
  w: number;
  h: number;
  rotacionada: boolean;
}

export interface LayoutPalete {
  padrao: PadraoPaletizacao;
  rotulo: string;
  caixasImpar: CaixaNoPalete[];
  caixasPar: CaixaNoPalete[];
  caixasPorLastro: number;
  aproveitamentoAreaPct: number;
  sobraLarguraCm: number;
  sobraComprimentoCm: number;
  maxCamadas: number;
  alturaPilhaCm: number;
  totalCaixasPalete: number;
  pesoTotalKg: number | null;
  temAmarracaoReal: boolean;
  qtdNormais: number;
  qtdRotacionadas: number;
}

export interface ResultadoPaletizacao {
  paleteLarguraCm: number;
  paleteComprimentoCm: number;
  alturaVaoCm: number;
  normal: LayoutPalete;
  rotacionado: LayoutPalete | null;
  amarracao: LayoutPalete;
  melhorPadrao: PadraoPaletizacao;
}

export interface BlocoVaoPlanta {
  alocacaoId: string;
  produtoCodigo: string;
  produtoDescricao: string;
  caixaCodigo: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  fileiras: number;
  profundidade: number;
  camadas: number;
  totalCaixas: number;
  estouroAltura: boolean;
  estouroLargura: boolean;
  ehKit: boolean;
  ehColoracao: boolean;
  empilhadoSobre?: string | null;
}

export interface PlantaVaoResultado {
  larguraVaoCm: number;
  comprimentoVaoCm: number;
  alturaVaoCm: number;
  larguraOcupadaCm: number;
  larguraLivreCm: number;
  blocos: BlocoVaoPlanta[];
}

const EPS = 1e-6;
export const MIN_APOIO_AMARRACAO = 0.8;
export const MIN_CRUZAMENTO_JUNTA = 0.12;

function arred(n: number): number {
  return Number(n.toFixed(3));
}

function espelharCamada(
  caixas: CaixaNoPalete[],
  refW: number,
  refD: number,
  mirrorX = true,
  mirrorY = true,
  minX = 0,
  minY = 0,
): CaixaNoPalete[] {
  return caixas.map((c) => ({
    x: mirrorX ? arred(Math.max(0, minX + refW - (c.x + c.w))) : c.x,
    y: mirrorY ? arred(Math.max(0, minY + refD - (c.y + c.h))) : c.y,
    w: c.w,
    h: c.h,
    rotacionada: c.rotacionada,
  }));
}

function caixasSobrepostas(caixas: CaixaNoPalete[]): boolean {
  for (let i = 0; i < caixas.length; i++) {
    const a = caixas[i];
    for (let j = i + 1; j < caixas.length; j++) {
      const b = caixas[j];
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      if (ix <= 0.05) continue;
      const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (iy > 0.05) return true;
    }
  }
  return false;
}

function espelharMelhorPar(cand: CaixaNoPalete[]): CaixaNoPalete[] | null {
  if (cand.length < 2) return null;
  const minX = cand.reduce((m, c) => Math.min(m, c.x), Infinity);
  const maxX = cand.reduce((m, c) => Math.max(m, c.x + c.w), 0);
  const minY = cand.reduce((m, c) => Math.min(m, c.y), Infinity);
  const maxY = cand.reduce((m, c) => Math.max(m, c.y + c.h), 0);
  if (maxX - minX <= EPS || maxY - minY <= EPS) return null;
  const sortFn = (u: CaixaNoPalete, v: CaixaNoPalete) =>
    u.x - v.x || u.y - v.y || u.w - v.w || u.h - v.h;
  const orig = [...cand].sort(sortFn);
  for (const [mx, my] of [
    [true, false],
    [false, true],
    [true, true],
  ] as const) {
    const par = espelharCamada(cand, maxX, maxY, mx, my, minX, minY);
    const parOrd = [...par].sort(sortFn);
    const dif = orig.some(
      (c, i) =>
        Math.abs(c.x - parOrd[i].x) > 0.2 ||
        Math.abs(c.y - parOrd[i].y) > 0.2 ||
        Math.abs(c.w - parOrd[i].w) > 0.2 ||
        Math.abs(c.h - parOrd[i].h) > 0.2,
    );
    if (
      dif &&
      verificarApoioCamada(cand, par, MIN_APOIO_AMARRACAO) &&
      verificarApoioCamada(par, cand, MIN_APOIO_AMARRACAO) &&
      cruzaJuntasReais(cand, par)
    ) {
      return par;
    }
  }
  return null;
}

/**
 * Verifica se há trava cruzada real entre camadas (pelo menos 50% das caixas apoiam em
 * >= 2 caixas distintas da camada adjacente com >= 12% da área em cada).
 */
export function cruzaJuntasReais(base: CaixaNoPalete[], topo: CaixaNoPalete[]): boolean {
  if (base.length < 2 || topo.length < 2) return false;
  const contaCruzando = (upper: CaixaNoPalete[], lower: CaixaNoPalete[]): boolean => {
    let bridged = 0;
    for (const t of upper) {
      const areaT = t.w * t.h;
      if (!Number.isFinite(areaT) || areaT <= EPS) continue;
      let touches = 0;
      for (const b of lower) {
        const ix = Math.max(0, Math.min(t.x + t.w, b.x + b.w) - Math.max(t.x, b.x));
        if (ix <= 0) continue;
        const iy = Math.max(0, Math.min(t.y + t.h, b.y + b.h) - Math.max(t.y, b.y));
        if (iy <= 0) continue;
        if (ix * iy >= areaT * MIN_CRUZAMENTO_JUNTA - EPS) {
          touches++;
        }
      }
      if (touches >= 2) bridged++;
    }
    const minBridged = Math.max(1, Math.ceil(upper.length * 0.5));
    return bridged >= minBridged;
  };
  return contaCruzando(topo, base) && contaCruzando(base, topo);
}

/**
 * Verifica fisicamente se todas as caixas da camada superior têm apoio real
 * sobre a camada inferior (sem pontas flutuando além do balanço tolerado).
 */
export function verificarApoioCamada(
  base: CaixaNoPalete[],
  topo: CaixaNoPalete[],
  minApoioPct = MIN_APOIO_AMARRACAO,
  maxBalancoCm?: number,
): boolean {
  if (base.length === 0 || topo.length === 0) return false;
  const baseMinX = base.reduce((m, c) => Math.min(m, c.x), Infinity);
  const baseMaxX = base.reduce((m, c) => Math.max(m, c.x + c.w), -Infinity);
  const baseMinY = base.reduce((m, c) => Math.min(m, c.y), Infinity);
  const baseMaxY = base.reduce((m, c) => Math.max(m, c.y + c.h), -Infinity);

  if (!Number.isFinite(baseMinX) || !Number.isFinite(baseMaxX) || !Number.isFinite(baseMinY) || !Number.isFinite(baseMaxY)) {
    return false;
  }

  for (const t of topo) {
    if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.w) || !Number.isFinite(t.h)) {
      return false;
    }
    const balX = maxBalancoCm !== undefined ? maxBalancoCm : t.w * 0.2 + 0.05;
    const balY = maxBalancoCm !== undefined ? maxBalancoCm : t.h * 0.2 + 0.05;
    if (
      t.x < baseMinX - balX ||
      t.x + t.w > baseMaxX + balX ||
      t.y < baseMinY - balY ||
      t.y + t.h > baseMaxY + balY
    ) {
      return false;
    }
    const areaT = t.w * t.h;
    if (!Number.isFinite(areaT) || areaT <= 0) return false;
    let overlap = 0;
    for (const b of base) {
      const ix = Math.max(0, Math.min(t.x + t.w, b.x + b.w) - Math.max(t.x, b.x));
      if (ix <= 0) continue;
      const iy = Math.max(0, Math.min(t.y + t.h, b.y + b.h) - Math.max(t.y, b.y));
      if (iy <= 0) continue;
      overlap += ix * iy;
    }
    if (overlap / areaT < minApoioPct - 1e-6) {
      return false;
    }
  }
  return true;
}

function gradeUniforme(
  largBox: number,
  compBox: number,
  wPalete: number,
  dPalete: number,
  rotacionada: boolean,
): CaixaNoPalete[] {
  const nx = Math.floor((wPalete + EPS) / largBox);
  const ny = Math.floor((dPalete + EPS) / compBox);
  const out: CaixaNoPalete[] = [];
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      out.push({
        x: arred(ix * largBox),
        y: arred(iy * compBox),
        w: arred(largBox),
        h: arred(compBox),
        rotacionada,
      });
    }
  }
  return out;
}

function layoutsDiferentes(a: CaixaNoPalete[], b: CaixaNoPalete[]): boolean {
  if (a.length !== b.length) return true;
  const sortFn = (u: CaixaNoPalete, v: CaixaNoPalete) =>
    u.x - v.x || u.y - v.y || u.w - v.w || u.h - v.h;
  const sa = [...a].sort(sortFn);
  const sb = [...b].sort(sortFn);
  return sa.some(
    (c, i) =>
      Math.abs(c.x - sb[i].x) > 0.2 ||
      Math.abs(c.y - sb[i].y) > 0.2 ||
      Math.abs(c.w - sb[i].w) > 0.2 ||
      Math.abs(c.h - sb[i].h) > 0.2,
  );
}

function centralizarGradeSobre(
  rects: CaixaNoPalete[],
  refW: number,
  refD: number,
  limW: number,
  limD: number,
): CaixaNoPalete[] | null {
  if (rects.length === 0) return null;
  const mMaxX = rects.reduce((m, r) => Math.max(m, r.x + r.w), 0);
  const mMaxY = rects.reduce((m, r) => Math.max(m, r.y + r.h), 0);
  const dx = Math.max(0, Math.min(limW - mMaxX, (refW - mMaxX) / 2));
  const dy = Math.max(0, Math.min(limD - mMaxY, (refD - mMaxY) / 2));
  const out = rects.map((r) => ({
    ...r,
    x: arred(r.x + dx),
    y: arred(r.y + dy),
  }));
  const cabe = out.every(
    (r) => r.x >= -EPS && r.x + r.w <= limW + EPS && r.y >= -EPS && r.y + r.h <= limD + EPS,
  );
  return cabe ? out : null;
}

function montarLayout(
  padrao: PadraoPaletizacao,
  rotulo: string,
  caixasImpar: CaixaNoPalete[],
  caixaAreaCm2: number,
  wPalete: number,
  dPalete: number,
  alturaBox: number,
  empilhamentoMax: number,
  alturaVaoCm: number,
  pesoBrutoKg: number | null,
  parExplicito: CaixaNoPalete[] | null = null,
): LayoutPalete {
  const count = caixasImpar.length;
  const maxX = caixasImpar.reduce((m, c) => Math.max(m, c.x + c.w), 0);
  const maxY = caixasImpar.reduce((m, c) => Math.max(m, c.y + c.h), 0);
  const areaPalete = wPalete * dPalete;
  const aproveitamentoAreaPct =
    areaPalete > 0 ? Math.min(100, Number((((count * caixaAreaCm2) / areaPalete) * 100).toFixed(1))) : 0;

  const cabemAltura = alturaBox > 0 ? Math.floor((alturaVaoCm + EPS) / alturaBox) : 1;
  const maxCamadas = Math.max(1, Math.min(Math.max(1, empilhamentoMax), Math.max(1, cabemAltura)));
  const alturaPilhaCm = Number((maxCamadas * alturaBox).toFixed(1));
  const totalCaixasPalete = count * maxCamadas;
  const pesoTotalKg =
    pesoBrutoKg != null && pesoBrutoKg > 0
      ? Number((totalCaixasPalete * pesoBrutoKg).toFixed(1))
      : null;

  const qtdNormais = caixasImpar.filter((c) => !c.rotacionada).length;
  const qtdRotacionadas = count - qtdNormais;
  const parCalculado =
    padrao === 'amarracao' && maxCamadas >= 2
      ? parExplicito ?? espelharMelhorPar(caixasImpar)
      : null;
  const temAmarracaoReal =
    padrao === 'amarracao' &&
    maxCamadas >= 2 &&
    parCalculado !== null &&
    layoutsDiferentes(caixasImpar, parCalculado) &&
    verificarApoioCamada(caixasImpar, parCalculado, MIN_APOIO_AMARRACAO) &&
    verificarApoioCamada(parCalculado, caixasImpar, MIN_APOIO_AMARRACAO) &&
    cruzaJuntasReais(caixasImpar, parCalculado);

  return {
    padrao,
    rotulo,
    caixasImpar,
    caixasPar: temAmarracaoReal && parCalculado ? parCalculado : caixasImpar.map((c) => ({ ...c })),
    caixasPorLastro: count,
    aproveitamentoAreaPct,
    sobraLarguraCm: Number(Math.max(0, wPalete - maxX).toFixed(1)),
    sobraComprimentoCm: Number(Math.max(0, dPalete - maxY).toFixed(1)),
    maxCamadas,
    alturaPilhaCm,
    totalCaixasPalete,
    pesoTotalKg,
    temAmarracaoReal,
    qtdNormais,
    qtdRotacionadas,
  };
}

interface ParticaoAmarracao {
  impar: CaixaNoPalete[];
  par: CaixaNoPalete[];
}

function melhorParticaoAmarracao(
  largBox: number,
  compBox: number,
  wPalete: number,
  dPalete: number,
): ParticaoAmarracao | null {
  const maxNy = Math.floor((dPalete + EPS) / compBox);
  const nxNormal = Math.floor((wPalete + EPS) / largBox);
  const maxNx = Math.floor((wPalete + EPS) / largBox);
  const nyNormal = Math.floor((dPalete + EPS) / compBox);
  const capNorm = nxNormal * nyNormal;
  const minQtd75 = Math.max(2, Math.floor(Math.max(1, capNorm) * 0.75));

  let melhorRot: ParticaoAmarracao | null = null;
  let melhorRotQtd = -1;

  const avaliarRot = (cand: CaixaNoPalete[], parExplicito: CaixaNoPalete[] | null = null, qtdOverride?: number) => {
    const qtd = qtdOverride ?? cand.length;
    if (qtd < minQtd75) return;
    const par = parExplicito ?? espelharMelhorPar(cand);
    if (!par) return;
    if (
      !layoutsDiferentes(cand, par) ||
      !verificarApoioCamada(cand, par, MIN_APOIO_AMARRACAO) ||
      !verificarApoioCamada(par, cand, MIN_APOIO_AMARRACAO) ||
      !cruzaJuntasReais(cand, par)
    ) {
      return;
    }
    if (qtd > melhorRotQtd) {
      melhorRot = { impar: cand, par };
      melhorRotQtd = qtd;
    }
  };

  // Geradores com giro 90° só se a caixa não for praticamente quadrada (|C - L| >= 0.5 cm)
  if (Math.abs(compBox - largBox) >= 0.5) {
    // 1) Faixas horizontais ao longo do comprimento (Y): k fileiras normais + resto girado 90°, centralizadas em X
    const nxRot = Math.floor((wPalete + EPS) / compBox);
    if (nxNormal > 0 && nxRot > 0 && maxNy > 1) {
      for (let k = 1; k < maxNy; k++) {
        const yBase = k * compBox;
        const nyRot = Math.floor((dPalete - yBase + EPS) / largBox);
        if (nyRot <= 0) continue;
        const wNorm = nxNormal * largBox;
        const wRot = nxRot * compBox;
        const maxW = Math.max(wNorm, wRot);
        const dxNorm = Math.max(0, (maxW - wNorm) / 2);
        const dxRot = Math.max(0, (maxW - wRot) / 2);

        const list: CaixaNoPalete[] = [];
        for (let iy = 0; iy < k; iy++) {
          for (let ix = 0; ix < nxNormal; ix++) {
            list.push({
              x: arred(dxNorm + ix * largBox),
              y: arred(iy * compBox),
              w: arred(largBox),
              h: arred(compBox),
              rotacionada: false,
            });
          }
        }
        for (let ry = 0; ry < nyRot; ry++) {
          for (let rx = 0; rx < nxRot; rx++) {
            list.push({
              x: arred(dxRot + rx * compBox),
              y: arred(yBase + ry * largBox),
              w: arred(compBox),
              h: arred(largBox),
              rotacionada: true,
            });
          }
        }
        avaliarRot(list);
      }
    }

    // 2) Faixas verticais ao longo da largura (X): k colunas normais + resto girado 90°, centralizadas em Y
    const nyRot = Math.floor((dPalete + EPS) / largBox);
    if (nyNormal > 0 && nyRot > 0 && maxNx > 1) {
      for (let k = 1; k < maxNx; k++) {
        const xBase = k * largBox;
        const nxRotRem = Math.floor((wPalete - xBase + EPS) / compBox);
        if (nxRotRem <= 0) continue;
        const dNorm = nyNormal * compBox;
        const dRot = nyRot * largBox;
        const maxD = Math.max(dNorm, dRot);
        const dyNorm = Math.max(0, (maxD - dNorm) / 2);
        const dyRot = Math.max(0, (maxD - dRot) / 2);

        const list: CaixaNoPalete[] = [];
        for (let ix = 0; ix < k; ix++) {
          for (let iy = 0; iy < nyNormal; iy++) {
            list.push({
              x: arred(ix * largBox),
              y: arred(dyNorm + iy * compBox),
              w: arred(largBox),
              h: arred(compBox),
              rotacionada: false,
            });
          }
        }
        for (let rx = 0; rx < nxRotRem; rx++) {
          for (let ry = 0; ry < nyRot; ry++) {
            list.push({
              x: arred(xBase + rx * compBox),
              y: arred(dyRot + ry * largBox),
              w: arred(compBox),
              h: arred(largBox),
              rotacionada: true,
            });
          }
        }
        avaliarRot(list);
      }
    }

    // 3) Alternância clássica 0° × 90° entre camadas ímpares e pares
    if (nxNormal > 0 && nyNormal > 0 && nxRot > 0 && nyRot > 0) {
      const nGrid = gradeUniforme(largBox, compBox, wPalete, dPalete, false);
      const rGrid = gradeUniforme(compBox, largBox, wPalete, dPalete, true);
      const shW = Math.min(wPalete, Math.max(nxNormal * largBox, nxRot * compBox));
      const shD = Math.min(dPalete, Math.max(nyNormal * compBox, nyRot * largBox));
      const nCent = centralizarGradeSobre(nGrid, shW, shD, wPalete, dPalete);
      const rCent = centralizarGradeSobre(rGrid, shW, shD, wPalete, dPalete);
      if (nCent && rCent) {
        const capAlt = Math.min(nCent.length, rCent.length);
        const [imparAlt, parAlt] = nCent.length <= rCent.length ? [nCent, rCent] : [rCent, nCent];
        avaliarRot(imparAlt, parAlt, capAlt);
      }
    }
  }

  if (melhorRot) {
    return melhorRot;
  }

  // 4) Amarração por Transpasse / Tijolinho (brick-bond) quando giro 90° não passar
  // (cobre caixa quadrada Cx 132 no E12 e blocos parciais >= 2 fileiras no G1)
  if (largBox > EPS && compBox > EPS && maxNx > 0 && maxNy > 0) {
    const minQtdT = Math.max(2, Math.ceil(capNorm * 0.85));
    const minDx = Math.max(1.2, largBox * MIN_CRUZAMENTO_JUNTA);
    const minDy = Math.max(1.2, compBox * MIN_CRUZAMENTO_JUNTA);
    const grades: Array<[number, number]> = [
      [maxNx, maxNy],
      [maxNx, Math.max(1, maxNy - 1)],
      [Math.max(1, maxNx - 1), maxNy],
    ];
    let melhorTrans: ParticaoAmarracao | null = null;
    let melhorTransQtd = -1;
    for (const [nxUse, nyUse] of grades) {
      if (nxUse < 1 || nyUse < 1 || (nxUse < 2 && nyUse < 2)) continue;
      if (nxUse * nyUse < minQtdT) continue;
      const slackX = wPalete - nxUse * largBox;
      const slackY = dPalete - nyUse * compBox;
      const dxOpt = nyUse >= 2 && slackX >= minDx - EPS ? Math.min(slackX, largBox * 0.14) : 0;
      const dyOpt = nxUse >= 2 && slackY >= minDy - EPS ? Math.min(slackY, compBox * 0.14) : 0;
      const variantes: Array<[number, number]> = [
        [dxOpt, 0],
        [0, dyOpt],
      ];
      for (const [dxV, dyV] of variantes) {
        if (dxV <= 0 && dyV <= 0) continue;
        if (dxV > 0 && dxV < minDx - EPS) continue;
        if (dyV > 0 && dyV < minDy - EPS) continue;
        const cand: CaixaNoPalete[] = [];
        for (let ix = 0; ix < nxUse; ix++) {
          for (let iy = 0; iy < nyUse; iy++) {
            const ox = iy % 2 === 1 ? dxV : 0;
            const oy = ix % 2 === 1 ? dyV : 0;
            cand.push({
              x: arred(ix * largBox + ox),
              y: arred(iy * compBox + oy),
              w: arred(largBox),
              h: arred(compBox),
              rotacionada: false,
            });
          }
        }
        const cabe = cand.every(
          (c) =>
            c.x >= -EPS &&
            c.x + c.w <= wPalete + EPS &&
            c.y >= -EPS &&
            c.y + c.h <= dPalete + EPS,
        );
        if (!cabe || caixasSobrepostas(cand)) continue;
        const par = espelharMelhorPar(cand);
        if (par && cand.length > melhorTransQtd) {
          melhorTrans = { impar: cand, par };
          melhorTransQtd = cand.length;
          break;
        }
      }
    }
    if (melhorTrans) return melhorTrans;
  }

  return null;
}

const PALETIZACAO_CACHE = new Map<string, ResultadoPaletizacao>();
const MAX_PALETIZACAO_CACHE = 400;

function cloneLayoutPalete(l: LayoutPalete): LayoutPalete {
  return {
    ...l,
    caixasImpar: l.caixasImpar.map((c) => ({ ...c })),
    caixasPar: l.caixasPar.map((c) => ({ ...c })),
  };
}

function cloneResultadoPaletizacao(r: ResultadoPaletizacao): ResultadoPaletizacao {
  return {
    ...r,
    normal: cloneLayoutPalete(r.normal),
    rotacionado: r.rotacionado ? cloneLayoutPalete(r.rotacionado) : null,
    amarracao: cloneLayoutPalete(r.amarracao),
  };
}

/**
 * Calcula arranjos proporcionais (normal 0°, girado 90° e amarração mista)
 * de uma caixa sobre o palete/estrado para base geométrica da expedição e FEFO.
 */
export function calcularPaletizacao(
  caixa: DimensoesCaixaPalete,
  paleteLarguraCm = 100,
  paleteComprimentoCm = 120,
  alturaVaoCm = 74.1,
): ResultadoPaletizacao {
  const wPal = Number.isFinite(paleteLarguraCm) && paleteLarguraCm > 0 ? paleteLarguraCm : 100;
  const dPal = Number.isFinite(paleteComprimentoCm) && paleteComprimentoCm > 0 ? paleteComprimentoCm : 120;
  const hVao = Number.isFinite(alturaVaoCm) && alturaVaoCm > 0 ? alturaVaoCm : 74.1;

  const alt = Number.isFinite(caixa.alturaCm) && caixa.alturaCm > 0 ? caixa.alturaCm : 1;
  const comp = Number.isFinite(caixa.comprimentoCm) && caixa.comprimentoCm > 0 ? caixa.comprimentoCm : 1;
  const larg = Number.isFinite(caixa.larguraCm) && caixa.larguraCm > 0 ? caixa.larguraCm : 1;
  const empRaw = caixa.empilhamentoMax ?? 4;
  const emp = Math.max(1, Math.round(Number.isFinite(empRaw) ? empRaw : 4));
  const podeGirar = caixa.podeGirar !== false;
  const peso = caixa.pesoBrutoKg != null && Number.isFinite(caixa.pesoBrutoKg) ? caixa.pesoBrutoKg : null;

  const cacheKey = `${larg}|${comp}|${alt}|${emp}|${podeGirar}|${peso ?? ''}|${wPal}|${dPal}|${hVao}`;
  const cached = PALETIZACAO_CACHE.get(cacheKey);
  if (cached) {
    return cloneResultadoPaletizacao(cached);
  }

  const areaCaixa = larg * comp;

  const caixasNormais = gradeUniforme(larg, comp, wPal, dPal, false);
  const normal = montarLayout(
    'normal',
    'Normal (0°)',
    caixasNormais,
    areaCaixa,
    wPal,
    dPal,
    alt,
    emp,
    hVao,
    peso,
  );

  const rotacionado = podeGirar
    ? montarLayout(
        'rotacionado',
        'Girado (90°)',
        gradeUniforme(comp, larg, wPal, dPal, true),
        areaCaixa,
        wPal,
        dPal,
        alt,
        emp,
        hVao,
        peso,
      )
    : null;

  const particaoAmarracao =
    podeGirar && normal.maxCamadas >= 2
      ? melhorParticaoAmarracao(larg, comp, wPal, dPal)
      : null;
  const amarracao = montarLayout(
    'amarracao',
    !podeGirar
      ? 'Normal (sem giro)'
      : normal.maxCamadas < 2
        ? 'Normal (camada única)'
        : particaoAmarracao
          ? 'Amarração'
          : 'Normal (sem trava cruzada)',
    particaoAmarracao ? particaoAmarracao.impar : caixasNormais,
    areaCaixa,
    wPal,
    dPal,
    alt,
    emp,
    hVao,
    peso,
    particaoAmarracao?.par ?? null,
  );

  let melhorPadrao: PadraoPaletizacao = 'normal';
  let melhorQtd = normal.caixasPorLastro;
  if (rotacionado && rotacionado.caixasPorLastro > melhorQtd) {
    melhorQtd = rotacionado.caixasPorLastro;
    melhorPadrao = 'rotacionado';
  }
  if (
    amarracao.temAmarracaoReal &&
    normal.maxCamadas >= 2 &&
    (amarracao.caixasPorLastro >= melhorQtd ||
      amarracao.caixasPorLastro >= Math.ceil(Math.max(1, melhorQtd) * 0.85))
  ) {
    melhorPadrao = 'amarracao';
  }

  const resultado: ResultadoPaletizacao = {
    paleteLarguraCm: wPal,
    paleteComprimentoCm: dPal,
    alturaVaoCm: hVao,
    normal,
    rotacionado,
    amarracao,
    melhorPadrao,
  };

  if (PALETIZACAO_CACHE.size >= MAX_PALETIZACAO_CACHE) {
    PALETIZACAO_CACHE.clear();
  }
  PALETIZACAO_CACHE.set(cacheKey, resultado);
  return cloneResultadoPaletizacao(resultado);
}

/**
 * Calcula a planta baixa proporcional dos produtos alocados dentro do vão,
 * identificando folga de largura e eventuais estouros físicos.
 */
export function calcularPlantaVao(
  posicao: PosicaoComItens,
  gruposPorCodigo?: Map<string, { ehKit?: boolean; ehColoracao?: boolean }>,
): PlantaVaoResultado {
  const wVao = Number.isFinite(posicao.larguraCm) && posicao.larguraCm > 0 ? posicao.larguraCm : 100;
  const dVao = Number.isFinite(posicao.comprimentoCm) && posicao.comprimentoCm > 0 ? posicao.comprimentoCm : 120;
  const hVao = Number.isFinite(posicao.alturaCm) && posicao.alturaCm > 0 ? posicao.alturaCm : 74.1;

  let cursorX = 0;
  const bases = new Map<string, { x: number; w: number; h: number }>();
  const blocos: BlocoVaoPlanta[] = [];

  for (const item of posicao.itens) {
    if (item.empilhadoSobre) continue;
    const rot = item.orientacaoEfetiva === 'rotacionado';
    const fileirasSafe = Math.max(1, Math.round(numFinito(item.fileirasLargura, 1)));
    const camadasSafe = Math.max(1, Math.round(numFinito(item.camadasAltura, 1)));
    const largOcupSafe = numFinito(item.larguraOcupadaCm, 0);
    const altOcupSafe = numFinito(item.alturaOcupadaCm, 0);
    const cxLargSafe = numFinito(item.caixaLarguraCm, 0);
    const cxCompSafe = numFinito(item.caixaComprimentoCm, 0);
    const largCx = rot
      ? (cxCompSafe > 0 ? cxCompSafe : 20)
      : (cxLargSafe > 0
          ? cxLargSafe
          : largOcupSafe > 0
            ? largOcupSafe / fileirasSafe
            : 15);
    const compCx = rot
      ? (cxLargSafe > 0 ? cxLargSafe : 15)
      : (cxCompSafe > 0 ? cxCompSafe : 20);
    const w = arred(fileirasSafe * largCx);
    const prof = Math.max(1, Math.round(numFinito(item.caixasComprimento, 1)));
    const h = arred(Math.min(dVao, prof * compCx));
    const x = arred(cursorX);
    cursorX = arred(cursorX + w);
    const meta = gruposPorCodigo?.get(item.produtoCodigo);
    bases.set(item.produtoCodigo, { x, w, h });
    blocos.push({
      alocacaoId: item.id,
      produtoCodigo: item.produtoCodigo,
      produtoDescricao: item.produtoDescricao,
      caixaCodigo: item.caixaCodigo,
      x,
      y: 0,
      w,
      h,
      fileiras: fileirasSafe,
      profundidade: prof,
      camadas: camadasSafe,
      totalCaixas: Math.max(0, Math.round(numFinito(item.totalCaixas, 0))),
      estouroAltura: item.estouroAltura || altOcupSafe > hVao + 0.1,
      estouroLargura: cursorX > wVao + 0.1,
      ehKit: Boolean(meta?.ehKit),
      ehColoracao: Boolean(meta?.ehColoracao),
      empilhadoSobre: null,
    });
  }

  for (const item of posicao.itens) {
    if (!item.empilhadoSobre) continue;
    const b = bases.get(item.empilhadoSobre);
    const largOcupSafe = numFinito(item.larguraOcupadaCm, 0);
    const w = arred(largOcupSafe > 0 ? largOcupSafe : 20);
    const cxCompSafe = numFinito(item.caixaComprimentoCm, 0);
    const compCx = cxCompSafe > 0 ? cxCompSafe : 20;
    const prof = Math.max(1, Math.round(numFinito(item.caixasComprimento, 1)));
    const h = arred(Math.min(dVao, prof * compCx));
    const x = b ? arred(b.x + Math.max(0, (b.w - w) / 2)) : 0;
    const meta = gruposPorCodigo?.get(item.produtoCodigo);
    blocos.push({
      alocacaoId: item.id,
      produtoCodigo: item.produtoCodigo,
      produtoDescricao: item.produtoDescricao,
      caixaCodigo: item.caixaCodigo,
      x,
      y: 0,
      w,
      h,
      fileiras: Math.max(1, Math.round(numFinito(item.fileirasLargura, 1))),
      profundidade: prof,
      camadas: Math.max(1, Math.round(numFinito(item.camadasAltura, 1))),
      totalCaixas: Math.max(0, Math.round(numFinito(item.totalCaixas, 0))),
      estouroAltura: Boolean(item.estouroAltura),
      estouroLargura: false,
      ehKit: Boolean(meta?.ehKit),
      ehColoracao: Boolean(meta?.ehColoracao),
      empilhadoSobre: item.empilhadoSobre,
    });
  }

  const ocupada = cursorX > 0 ? cursorX : numFinito(posicao.larguraOcupadaCm, 0);
  return {
    larguraVaoCm: wVao,
    comprimentoVaoCm: dVao,
    alturaVaoCm: hVao,
    larguraOcupadaCm: Number(ocupada.toFixed(1)),
    larguraLivreCm: Number(Math.max(0, wVao - ocupada).toFixed(1)),
    blocos,
  };
}
