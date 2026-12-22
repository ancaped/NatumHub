import {
  calcularPaletizacao,
  verificarApoioCamada,
  type CaixaNoPalete,
} from './paletizacao';
import { numFinito } from './utils';

function espelharEixo(
  caixas: CaixaNoPalete[],
  refW: number,
  refD: number,
  eixo: 'xy' | 'y' | 'x',
  minX = 0,
  minY = 0,
): CaixaNoPalete[] {
  const sRefW = numFinito(refW, 0);
  const sRefD = numFinito(refD, 0);
  const sMinX = numFinito(minX, 0);
  const sMinY = numFinito(minY, 0);
  return caixas.map((c) => ({
    x: eixo === 'y' ? c.x : Number(Math.max(0, sMinX + sRefW - (c.x + c.w)).toFixed(3)),
    y: eixo === 'x' ? c.y : Number(Math.max(0, sMinY + sRefD - (c.y + c.h)).toFixed(3)),
    w: c.w,
    h: c.h,
    rotacionada: c.rotacionada,
  }));
}

function layoutsIguais(a: CaixaNoPalete[], b: CaixaNoPalete[]): boolean {
  if (a.length !== b.length) return false;
  const sortFn = (u: CaixaNoPalete, v: CaixaNoPalete) =>
    u.x - v.x || u.y - v.y || u.w - v.w || u.h - v.h;
  const sa = [...a].sort(sortFn);
  const sb = [...b].sort(sortFn);
  return sa.every(
    (c, idx) =>
      Math.abs(c.x - sb[idx].x) < 0.2 &&
      Math.abs(c.y - sb[idx].y) < 0.2 &&
      Math.abs(c.w - sb[idx].w) < 0.2 &&
      Math.abs(c.h - sb[idx].h) < 0.2,
  );
}

function centralizarSobre(
  molde: CaixaNoPalete[],
  refMaxX: number,
  refMaxY: number,
  limW: number,
  limD: number,
): CaixaNoPalete[] | null {
  if (
    molde.length === 0 ||
    !Number.isFinite(refMaxX) ||
    !Number.isFinite(refMaxY) ||
    !Number.isFinite(limW) ||
    !Number.isFinite(limD)
  ) {
    return null;
  }
  const mMaxX = molde.reduce((m, c) => Math.max(m, c.x + c.w), 0);
  const mMaxY = molde.reduce((m, c) => Math.max(m, c.y + c.h), 0);
  const dx = Math.max(0, Math.min(limW - mMaxX, (refMaxX - mMaxX) / 2));
  const dy = Math.max(0, Math.min(limD - mMaxY, (refMaxY - mMaxY) / 2));
  const out = molde.map((c) => ({
    ...c,
    x: Number((c.x + dx).toFixed(3)),
    y: Number((c.y + dy).toFixed(3)),
  }));
  const cabe = out.every(
    (c) => c.x >= -1e-6 && c.x + c.w <= limW + 1e-6 && c.y >= -1e-6 && c.y + c.h <= limD + 1e-6,
  );
  return cabe ? out : null;
}

function parEstavel(impar: CaixaNoPalete[], par: CaixaNoPalete[], nz: number): boolean {
  if (!verificarApoioCamada(impar, par, 0.75)) return false;
  if (nz >= 3 && !verificarApoioCamada(par, impar, 0.75)) return false;
  return true;
}
import type {
  AlocacaoItemView,
  Caixa,
  PosicaoComItens,
  ProdutoDimensao,
} from './types';

export interface SaldoAlocacao {
  caixasEstoque: number;
  caixasFisico: number;
  caixasFuturo: number;
  caixasCapacidade: number;
  estoqueTotalProdutoCx: number | null;
  fisicoTotalProdutoCx: number | null;
  futuroTotalProdutoCx: number;
  semSaldoInfo: boolean;
}

export interface Caixa3dInstancia {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  ix: number;
  iy: number;
  iz: number;
  rotacionada: boolean;
  camada?: number;
  origem?: 'fisico' | 'futuro';
}

export interface GerarCaixasItem3dParams {
  xStart: number;
  yStart: number;
  zBase: number;
  maxWidthCm: number;
  slotDepthCm: number;
  maxHeightCm: number;
  fileirasLargura: number;
  caixasComprimento: number;
  camadasAltura: number;
  larguraOcupadaCm: number;
  alturaOcupadaCm: number;
  caixaLarguraCm: number | null;
  caixaComprimentoCm: number | null;
  caixaAlturaCm: number | null;
  qtdCaixasAlvo: number;
  qtdCaixasFisico?: number;
  dirSign: 1 | -1;
  modoDetalhe: 'panorama' | 'foco';
  usarAmarracao?: boolean;
  podeGirar?: boolean;
  aplicarCulling?: boolean;
}

export interface GerarCaixasItem3dResultado {
  caixas: Caixa3dInstancia[];
  footprintW: number;
  footprintD: number;
  heightMax: number;
  nx: number;
  ny: number;
  nz: number;
  amarrado: boolean;
}

export interface Camera3d {
  yawDeg: number;
  pitchDeg: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
}

export function criarCamera3d(yawDeg: number, pitchDeg: number): Camera3d {
  const safeYaw = numFinito(yawDeg, 0);
  const safePitch = numFinito(pitchDeg, 0);
  const yaw = (safeYaw * Math.PI) / 180;
  const pitch = (safePitch * Math.PI) / 180;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  return {
    yawDeg: safeYaw,
    pitchDeg: safePitch,
    ux: cosY,
    uy: sinY,
    vx: -sinY * sinP,
    vy: cosY * sinP,
    vz: cosP,
    wx: sinY * cosP,
    wy: -cosY * cosP,
    wz: sinP,
  };
}

export function projetarPonto3d(
  cam: Camera3d,
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  cz: number,
): { px: number; py: number; depth: number } {
  const dx = numFinito(x, 0) - numFinito(cx, 0);
  const dy = numFinito(y, 0) - numFinito(cy, 0);
  const dz = numFinito(z, 0) - numFinito(cz, 0);
  return {
    px: dx * cam.ux + dy * cam.uy,
    py: -(dx * cam.vx + dy * cam.vy + dz * cam.vz),
    depth: dx * cam.wx + dy * cam.wy + dz * cam.wz,
  };
}

/**
 * Ordenação topológica painter's algorithm para caixas ortogonais em qualquer ângulo yaw 0..360°.
 */
export function ordenarCaixas3dPorCamera<
  T extends { x: number; y: number; z: number; dx: number; dy: number; dz: number },
>(caixas: T[], yawDeg: number): T[] {
  const n = caixas.length;
  if (n <= 1) return [...caixas];

  const yaw = (numFinito(yawDeg, 0) * Math.PI) / 180;
  const wx = Math.sin(yaw);
  const wy = -Math.cos(yaw);
  const EPS = 0.05;

  const camSignX = Math.abs(wx) > 1e-4 ? (wx > 0 ? 1 : -1) : 0;
  const camSignY = Math.abs(wy) > 1e-4 ? (wy > 0 ? 1 : -1) : 0;

  const adj: number[][] = Array.from({ length: n }, () => []);
  const indeg = new Int32Array(n);

  const depth = caixas.map(
    (c) =>
      (numFinito(c.x, 0) + numFinito(c.dx, 0) * 0.5) * wx +
      (numFinito(c.y, 0) + numFinito(c.dy, 0) * 0.5) * wy +
      (numFinito(c.z, 0) + numFinito(c.dz, 0) * 0.5) * 0.45,
  );

  for (let i = 0; i < n; i++) {
    const a = caixas[i];
    for (let j = i + 1; j < n; j++) {
      const b = caixas[j];

      if (a.z + a.dz <= b.z + EPS) {
        adj[i].push(j);
        indeg[j]++;
        continue;
      }
      if (b.z + b.dz <= a.z + EPS) {
        adj[j].push(i);
        indeg[i]++;
        continue;
      }

      const xSepA =
        camSignX === 1
          ? a.x + a.dx <= b.x + EPS
          : camSignX === -1
            ? a.x >= b.x + b.dx - EPS
            : false;
      const xSepB =
        camSignX === 1
          ? b.x + b.dx <= a.x + EPS
          : camSignX === -1
            ? b.x >= a.x + a.dx - EPS
            : false;

      const ySepA =
        camSignY === 1
          ? a.y + a.dy <= b.y + EPS
          : camSignY === -1
            ? a.y >= b.y + b.dy - EPS
            : false;
      const ySepB =
        camSignY === 1
          ? b.y + b.dy <= a.y + EPS
          : camSignY === -1
            ? b.y >= a.y + a.dy - EPS
            : false;

      const aBeforeB = (xSepA && !ySepB) || (ySepA && !xSepB);
      const bBeforeA = (xSepB && !ySepA) || (ySepB && !xSepA);

      if (aBeforeB && !bBeforeA) {
        adj[i].push(j);
        indeg[j]++;
      } else if (bBeforeA && !aBeforeB) {
        adj[j].push(i);
        indeg[i]++;
      }
    }
  }

  const ready: number[] = [];
  for (let i = 0; i < n; i++) {
    if (indeg[i] === 0) ready.push(i);
  }

  const ordered: T[] = [];
  const emitted = new Uint8Array(n);

  while (ready.length > 0) {
    let bestIdx = 0;
    let u = ready[0];
    let bestDepth = depth[u];
    for (let k = 1; k < ready.length; k++) {
      const cand = ready[k];
      const d = depth[cand];
      if (d < bestDepth || (d === bestDepth && cand < u)) {
        bestDepth = d;
        u = cand;
        bestIdx = k;
      }
    }
    const last = ready.pop()!;
    if (bestIdx < ready.length) ready[bestIdx] = last;

    emitted[u] = 1;
    ordered.push(caixas[u]);
    for (const v of adj[u]) {
      indeg[v]--;
      if (indeg[v] === 0) {
        ready.push(v);
      }
    }
  }

  if (ordered.length < n) {
    const rest: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!emitted[i]) rest.push(i);
    }
    rest.sort((a, b) => depth[a] - depth[b]);
    for (const idx of rest) ordered.push(caixas[idx]);
  }

  return ordered;
}

/**
 * Distribui o estoque real do ERP (em caixas) pelas alocações de cada produto,
 * priorizando vãos de picking antes de pulmão e menor andar primeiro.
 */
export function distribuirEstoquePorAlocacao(
  posicoes: PosicaoComItens[],
  prodPorCodigo: Map<string, ProdutoDimensao>,
  incluirProducaoFutura = true,
): Map<string, SaldoAlocacao> {
  const resultado = new Map<string, SaldoAlocacao>();
  const porProduto = new Map<
    string,
    Array<{ pos: PosicaoComItens; item: PosicaoComItens['itens'][number] }>
  >();

  for (const pos of posicoes) {
    for (const item of pos.itens ?? []) {
      const lista = porProduto.get(item.produtoCodigo);
      if (lista) {
        lista.push({ pos, item });
      } else {
        porProduto.set(item.produtoCodigo, [{ pos, item }]);
      }
    }
  }

  for (const [codigo, entradas] of porProduto.entries()) {
    entradas.sort((a, b) => {
      const pA = a.pos.papel === 'picking' ? 0 : 1;
      const pB = b.pos.papel === 'picking' ? 0 : 1;
      if (pA !== pB) return pA - pB;
      const andarDiff = numFinito(a.pos.andar, 0) - numFinito(b.pos.andar, 0);
      if (andarDiff !== 0) return andarDiff;
      return (a.pos.codigo ?? '').localeCompare(b.pos.codigo ?? '');
    });

    const prod = prodPorCodigo.get(codigo);
    const qtdeProd = prod?.qtdeCxEfetiva;
    const qtdeItem = entradas[0]?.item.qtdeCx;
    const qtdePorCx =
      qtdeProd != null && Number.isFinite(qtdeProd) && qtdeProd > 0
        ? qtdeProd
        : qtdeItem != null && Number.isFinite(qtdeItem) && qtdeItem > 0
          ? qtdeItem
          : null;

    let fisicoCx: number | null = null;
    if (prod?.estoqueCaixas != null && Number.isFinite(prod.estoqueCaixas)) {
      fisicoCx = Math.max(0, Math.ceil(prod.estoqueCaixas));
    } else if (prod && Number.isFinite(prod.estoqueAtual) && prod.estoqueAtual <= 0) {
      fisicoCx = 0;
    } else if (
      prod &&
      Number.isFinite(prod.estoqueAtual) &&
      prod.estoqueAtual > 0 &&
      qtdePorCx != null &&
      qtdePorCx > 0
    ) {
      fisicoCx = Math.ceil(prod.estoqueAtual / qtdePorCx);
    }

    const opPendCx = prod?.opPendenteCaixas;
    const opPendUnid = prod?.opPendenteUnidades;
    const opCxBruto =
      opPendCx != null && Number.isFinite(opPendCx)
        ? Math.max(0, Math.ceil(opPendCx))
        : opPendUnid != null &&
            Number.isFinite(opPendUnid) &&
            opPendUnid > 0 &&
            qtdePorCx != null &&
            qtdePorCx > 0
          ? Math.ceil(opPendUnid / qtdePorCx)
          : 0;
    const opCx = incluirProducaoFutura ? opCxBruto : 0;

    const semSaldoInfo = fisicoCx === null && opCx <= 0;
    const fisicoTotalProdutoCx = fisicoCx;
    const futuroTotalProdutoCx = opCx;
    const estoqueTotalProdutoCx: number | null = semSaldoInfo
      ? null
      : (fisicoCx ?? 0) + opCx;

    let restFisico = fisicoCx ?? 0;
    const fisPorItem: number[] = [];
    for (const { item } of entradas) {
      const cap = Math.max(1, numFinito(item.totalCaixas, 1) || 1);
      if (semSaldoInfo) {
        fisPorItem.push(cap);
      } else {
        const usadoFis = Math.min(cap, Math.max(0, restFisico));
        restFisico = Math.max(0, restFisico - usadoFis);
        fisPorItem.push(usadoFis);
      }
    }

    let restFuturo = opCx;
    entradas.forEach(({ item }, idx) => {
      const cap = Math.max(1, numFinito(item.totalCaixas, 1) || 1);
      if (semSaldoInfo) {
        resultado.set(item.id, {
          caixasEstoque: cap,
          caixasFisico: cap,
          caixasFuturo: 0,
          caixasCapacidade: cap,
          estoqueTotalProdutoCx: null,
          fisicoTotalProdutoCx: null,
          futuroTotalProdutoCx: 0,
          semSaldoInfo: true,
        });
      } else {
        const usadoFis = fisPorItem[idx];
        const capRestante = Math.max(0, cap - usadoFis);
        const usadoFut = Math.min(capRestante, Math.max(0, restFuturo));
        restFuturo = Math.max(0, restFuturo - usadoFut);
        resultado.set(item.id, {
          caixasEstoque: usadoFis + usadoFut,
          caixasFisico: usadoFis,
          caixasFuturo: usadoFut,
          caixasCapacidade: cap,
          estoqueTotalProdutoCx,
          fisicoTotalProdutoCx,
          futuroTotalProdutoCx,
          semSaldoInfo: false,
        });
      }
    });
  }

  return resultado;
}

/**
 * Gera instâncias individuais de caixas 3D com folga real, amarração calculada
 * por camada (ímpar × par), nível de detalhe automático (LOD) e ordenação por câmera.
 */
export function gerarCaixasItem3d(
  params: GerarCaixasItem3dParams,
): GerarCaixasItem3dResultado {
  const {
    xStart,
    yStart,
    zBase,
    maxWidthCm,
    slotDepthCm,
    maxHeightCm,
    fileirasLargura,
    caixasComprimento,
    camadasAltura,
    larguraOcupadaCm,
    alturaOcupadaCm,
    caixaLarguraCm,
    caixaComprimentoCm,
    caixaAlturaCm,
    qtdCaixasAlvo,
    qtdCaixasFisico,
    dirSign,
    modoDetalhe,
    usarAmarracao = true,
    podeGirar = true,
    aplicarCulling = true,
  } = params;

  const safeXStart = numFinito(xStart, 0);
  const safeYStart = numFinito(yStart, 0);
  const safeZBase = numFinito(zBase, 0);

  const maxWLim = Number.isFinite(maxWidthCm) && maxWidthCm > 0 ? maxWidthCm : 100;
  const maxDLim = Number.isFinite(slotDepthCm) && slotDepthCm > 0 ? slotDepthCm : 120;
  const maxHLim = Number.isFinite(maxHeightCm) && maxHeightCm > 0 ? maxHeightCm : 74;
  const largOcLim = Number.isFinite(larguraOcupadaCm) ? larguraOcupadaCm : 0;
  const altOcLim = Number.isFinite(alturaOcupadaCm) ? alturaOcupadaCm : 0;

  const rawNx = Math.max(1, Math.round(Number.isFinite(fileirasLargura) && fileirasLargura > 0 ? fileirasLargura : 1));
  const rawNy = Math.max(1, Math.round(Number.isFinite(caixasComprimento) && caixasComprimento > 0 ? caixasComprimento : 1));
  const rawNz = Math.max(1, Math.round(Number.isFinite(camadasAltura) && camadasAltura > 0 ? camadasAltura : 1));

  const capX = modoDetalhe === 'panorama' ? 5 : 8;
  const capY = modoDetalhe === 'panorama' ? 4 : 6;
  const capZ = modoDetalhe === 'panorama' ? 5 : 8;

  const nx = aplicarCulling ? Math.min(rawNx, capX) : rawNx;
  const ny = aplicarCulling ? Math.min(rawNy, capY) : rawNy;
  const nz = aplicarCulling ? Math.min(rawNz, capZ) : rawNz;

  const rawW =
    caixaLarguraCm && Number.isFinite(caixaLarguraCm) && caixaLarguraCm > 0
      ? rawNx * caixaLarguraCm
      : largOcLim || 25;
  const rawD =
    caixaComprimentoCm && Number.isFinite(caixaComprimentoCm) && caixaComprimentoCm > 0
      ? rawNy * caixaComprimentoCm
      : Math.min(maxDLim, rawNy * 28);
  const rawH =
    caixaAlturaCm && Number.isFinite(caixaAlturaCm) && caixaAlturaCm > 0
      ? rawNz * caixaAlturaCm
      : altOcLim || maxHLim * 0.7;

  const footprintW = Math.min(
    maxWLim,
    Math.max(Math.min(8, maxWLim), largOcLim > 0 ? largOcLim : rawW),
  );
  const footprintDBase = Math.min(maxDLim, Math.max(Math.min(14, maxDLim), rawD));
  const heightPlanejada = Math.min(
    maxHLim,
    Math.max(Math.min(8, maxHLim), altOcLim > 0 ? altOcLim : rawH),
  );

  const qtdAlvoLimpo = Math.max(0, Math.round(Number.isFinite(qtdCaixasAlvo) ? qtdCaixasAlvo : 0));
  if (qtdAlvoLimpo === 0) {
    return {
      caixas: [],
      footprintW,
      footprintD: footprintDBase,
      heightMax: 0,
      nx,
      ny,
      nz,
      amarrado: false,
    };
  }

  const calcQtdFisicoVisual = (qtdVisual: number): number => {
    if (qtdCaixasFisico === undefined) return qtdVisual;
    if (qtdAlvoLimpo <= 0 || qtdVisual <= 0) return 0;
    const fisLimpo = Number.isFinite(qtdCaixasFisico) ? Math.max(0, qtdCaixasFisico) : 0;
    const prop = Math.round((fisLimpo / qtdAlvoLimpo) * qtdVisual);
    return Math.max(0, Math.min(qtdVisual, prop));
  };

  const gapZ = nz > 1 ? Math.min(1.4, (heightPlanejada / nz) * 0.08) : 0;
  const boxH = Math.max(0.5, (heightPlanejada - gapZ * (nz - 1)) / nz);

  // Tenta calcular amarração real quando a caixa tem dimensões válidas e pode girar
  let camadaImpar: CaixaNoPalete[] | null = null;
  let camadaPar: CaixaNoPalete[] | null = null;
  let amarrado = false;
  let footprintD = footprintDBase;

  if (
    usarAmarracao &&
    podeGirar &&
    caixaLarguraCm &&
    Number.isFinite(caixaLarguraCm) &&
    caixaLarguraCm > 0 &&
    caixaComprimentoCm &&
    Number.isFinite(caixaComprimentoCm) &&
    caixaComprimentoCm > 0
  ) {
    const depthDisponivel = Math.max(footprintDBase, maxDLim);
    const resPal = calcularPaletizacao(
      {
        alturaCm:
          caixaAlturaCm && Number.isFinite(caixaAlturaCm) && caixaAlturaCm > 0
            ? caixaAlturaCm
            : boxH,
        comprimentoCm: caixaComprimentoCm,
        larguraCm: caixaLarguraCm,
        empilhamentoMax: rawNz,
        podeGirar: true,
      },
      footprintW,
      depthDisponivel,
      heightPlanejada,
    );

    if (resPal.amarracao.temAmarracaoReal && resPal.amarracao.caixasPorLastro > 0) {
      const impar = resPal.amarracao.caixasImpar;
      const minX = impar.reduce((m, c) => Math.min(m, c.x), Infinity);
      const maxX = impar.reduce((m, c) => Math.max(m, c.x + c.w), 0);
      const minY = impar.reduce((m, c) => Math.min(m, c.y), Infinity);
      const maxY = impar.reduce((m, c) => Math.max(m, c.y + c.h), 0);
      const candidatosPar = [
        resPal.amarracao.caixasPar,
        ...(['xy', 'y', 'x'] as const).map((eixo) =>
          espelharEixo(impar, maxX, maxY, eixo, minX, minY),
        ),
      ];
      const parEscolhido = candidatosPar.find(
        (cand) => !layoutsIguais(impar, cand) && parEstavel(impar, cand, nz),
      );

      if (parEscolhido) {
        camadaImpar = impar;
        camadaPar = parEscolhido;
        amarrado = true;
        footprintD = depthDisponivel;
      }
    }
    if (
      !amarrado &&
      nz > 1 &&
      resPal.rotacionado &&
      resPal.rotacionado.caixasPorLastro > 0 &&
      resPal.normal.caixasPorLastro > 0 &&
      Math.abs(caixaLarguraCm - caixaComprimentoCm) > 0.5 &&
      resPal.rotacionado.caixasPorLastro >= Math.floor(resPal.normal.caixasPorLastro * 0.8)
    ) {
      const impar = resPal.normal.caixasImpar;
      const maxX = impar.reduce((m, c) => Math.max(m, c.x + c.w), 0);
      const maxY = impar.reduce((m, c) => Math.max(m, c.y + c.h), 0);
      const rotCentralizado = centralizarSobre(
        resPal.rotacionado.caixasImpar,
        maxX,
        maxY,
        footprintW,
        depthDisponivel,
      );
      if (rotCentralizado && parEstavel(impar, rotCentralizado, nz)) {
        camadaImpar = impar;
        camadaPar = rotCentralizado;
        amarrado = true;
        footprintD = depthDisponivel;
      }
    }
  }

  const usarLayoutAmarrado =
    camadaImpar !== null &&
    camadaPar !== null &&
    !(modoDetalhe === 'panorama' && aplicarCulling && camadaImpar.length > 20);

  if (usarLayoutAmarrado && camadaImpar && camadaPar) {
    const capPorLastro = Math.max(camadaImpar.length, camadaPar.length);
    const capAmarradoTotal = capPorLastro * nz;
    const capBruto = Math.max(capAmarradoTotal, rawNx * rawNy * rawNz);
    const qtdVisual =
      aplicarCulling && nz < rawNz
        ? Math.min(
            capAmarradoTotal,
            Math.max(1, Math.round((qtdAlvoLimpo / capBruto) * capAmarradoTotal)),
          )
        : Math.min(capAmarradoTotal, qtdAlvoLimpo);
    const qtdFisicoVisual = calcQtdFisicoVisual(qtdVisual);

    const brutas: Caixa3dInstancia[] = [];
    let restantes = qtdVisual;
    let prevLayerMold: CaixaNoPalete[] = [];

    for (let iz = 0; iz < nz && restantes > 0; iz++) {
      const molde = [...(iz % 2 === 0 ? camadaImpar : camadaPar)].sort(
        (a, b) => a.y - b.y || a.x - b.x,
      );
      const curLayerMold: CaixaNoPalete[] = [];
      for (let idx = 0; idx < molde.length && restantes > 0; idx++) {
        const c = molde[idx];
        const moldRect: CaixaNoPalete = {
          x: safeXStart + c.x,
          y: safeYStart + c.y,
          w: c.w,
          h: c.h,
          rotacionada: c.rotacionada,
        };
        if (iz >= 1 && !verificarApoioCamada(prevLayerMold, [moldRect], 0.75)) {
          continue;
        }
        curLayerMold.push(moldRect);
        const insetX = Math.min(0.75, c.w * 0.045);
        const insetY = Math.min(0.75, c.h * 0.045);
        const origem: 'fisico' | 'futuro' =
          brutas.length < qtdFisicoVisual ? 'fisico' : 'futuro';
        brutas.push({
          x: safeXStart + c.x + insetX,
          y: safeYStart + c.y + insetY,
          z: safeZBase + iz * (boxH + gapZ),
          dx: Math.max(0.5, c.w - 2 * insetX),
          dy: Math.max(0.5, c.h - 2 * insetY),
          dz: boxH,
          ix: idx,
          iy: 0,
          iz,
          rotacionada: c.rotacionada,
          camada: iz + 1,
          origem,
        });
        restantes--;
      }
      if (curLayerMold.length === 0) break;
      prevLayerMold = curLayerMold;
    }

    const caixas = ordenarCaixas3dPorCamera(brutas, dirSign === 1 ? 35 : -35);
    const heightReal =
      caixas.length > 0
        ? caixas.reduce((m, c) => Math.max(m, c.z + c.dz), safeZBase) - safeZBase
        : 0;
    return {
      caixas,
      footprintW,
      footprintD,
      heightMax: heightReal,
      nx,
      ny,
      nz,
      amarrado,
    };
  }

  // Fallback de grade uniforme (com LOD e culling opcional)
  const capRaw = rawNx * rawNy * rawNz;
  const capVisual = nx * ny * nz;
  const qtdVisual =
    capVisual < capRaw
      ? Math.min(
          capVisual,
          Math.max(1, Math.round((qtdAlvoLimpo / capRaw) * capVisual)),
        )
      : Math.min(capVisual, qtdAlvoLimpo);
  const qtdFisicoVisual = calcQtdFisicoVisual(qtdVisual);

  const gapX = nx > 1 ? Math.min(1.8, (footprintW / nx) * 0.1) : 0;
  const gapY = ny > 1 ? Math.min(2.0, (footprintD / ny) * 0.1) : 0;

  const boxW = Math.max(0.5, (footprintW - gapX * (nx - 1)) / nx);
  const boxD = Math.max(0.5, (footprintD - gapY * (ny - 1)) / ny);

  const occ: boolean[][][] = Array.from({ length: nz }, () =>
    Array.from({ length: ny }, () => Array<boolean>(nx).fill(false)),
  );
  const origemGrid: Array<Array<Array<'fisico' | 'futuro'>>> = Array.from(
    { length: nz },
    () => Array.from({ length: ny }, () => Array<'fisico' | 'futuro'>(nx).fill('fisico')),
  );

  let restantes = qtdVisual;
  let emitidas = 0;
  for (let iz = 0; iz < nz && restantes > 0; iz++) {
    for (let iy = 0; iy < ny && restantes > 0; iy++) {
      for (let ix = 0; ix < nx && restantes > 0; ix++) {
        if (iz > 0 && !occ[iz - 1][iy][ix]) continue;
        occ[iz][iy][ix] = true;
        origemGrid[iz][iy][ix] = emitidas < qtdFisicoVisual ? 'fisico' : 'futuro';
        emitidas++;
        restantes--;
      }
    }
  }

  const caixas: Caixa3dInstancia[] = [];
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = ny - 1; iy >= 0; iy--) {
      for (let step = 0; step < nx; step++) {
        const ix = dirSign === 1 ? step : nx - 1 - step;
        if (!occ[iz][iy][ix]) continue;

        if (aplicarCulling) {
          const frontExposed = iy === 0 || !occ[iz][iy - 1][ix];
          const topExposed = iz === nz - 1 || !occ[iz + 1][iy][ix];
          const sideIx = ix + dirSign;
          const sideExposed =
            sideIx < 0 || sideIx >= nx || !occ[iz][iy][sideIx];
          if (!frontExposed && !topExposed && !sideExposed) continue;
        }

        caixas.push({
          x: safeXStart + ix * (boxW + gapX),
          y: safeYStart + iy * (boxD + gapY),
          z: safeZBase + iz * (boxH + gapZ),
          dx: boxW,
          dy: boxD,
          dz: boxH,
          ix,
          iy,
          iz,
          rotacionada: false,
          camada: iz + 1,
          origem: origemGrid[iz][iy][ix],
        });
      }
    }
  }

  const heightReal =
    caixas.length > 0
      ? caixas.reduce((m, c) => Math.max(m, c.z + c.dz), safeZBase) - safeZBase
      : 0;
  return {
    caixas,
    footprintW,
    footprintD,
    heightMax: heightReal,
    nx,
    ny,
    nz,
    amarrado: false,
  };
}

export interface CoresItem3d {
  top: string;
  front: string;
  side: string;
  stroke: string;
  swatch: string;
}

const PALETA_MULTI_ITEM: Array<{
  normal: CoresItem3d;
  rot: CoresItem3d;
}> = [
  {
    normal: {
      top: 'hsl(39 61% 90%)',
      front: 'hsl(37 55% 78%)',
      side: 'hsl(35 49% 63%)',
      stroke: 'hsl(33 39% 35%)',
      swatch: 'hsl(37 55% 78%)',
    },
    rot: {
      top: 'hsl(40 55% 85%)',
      front: 'hsl(37 50% 73%)',
      side: 'hsl(34 44% 58%)',
      stroke: 'hsl(33 39% 35%)',
      swatch: 'hsl(37 55% 78%)',
    },
  },
  {
    normal: {
      top: 'hsl(85 33% 90%)',
      front: 'hsl(87 31% 82%)',
      side: 'hsl(89 27% 69%)',
      stroke: 'hsl(92 27% 31%)',
      swatch: 'hsl(87 32% 76%)',
    },
    rot: {
      top: 'hsl(86 32% 86%)',
      front: 'hsl(87 32% 76%)',
      side: 'hsl(89 24% 64%)',
      stroke: 'hsl(92 27% 31%)',
      swatch: 'hsl(87 32% 76%)',
    },
  },
  {
    normal: {
      top: 'hsl(206 35% 92%)',
      front: 'hsl(205 33% 84%)',
      side: 'hsl(204 30% 72%)',
      stroke: 'hsl(206 30% 35%)',
      swatch: 'hsl(206 33% 81%)',
    },
    rot: {
      top: 'hsl(207 32% 89%)',
      front: 'hsl(206 32% 80%)',
      side: 'hsl(205 27% 67%)',
      stroke: 'hsl(206 30% 35%)',
      swatch: 'hsl(206 33% 81%)',
    },
  },
  {
    normal: {
      top: 'hsl(25 62% 90%)',
      front: 'hsl(25 57% 79%)',
      side: 'hsl(23 49% 66%)',
      stroke: 'hsl(21 46% 37%)',
      swatch: 'hsl(24 56% 75%)',
    },
    rot: {
      top: 'hsl(25 55% 85%)',
      front: 'hsl(24 52% 74%)',
      side: 'hsl(23 44% 61%)',
      stroke: 'hsl(21 46% 37%)',
      swatch: 'hsl(24 56% 75%)',
    },
  },
  {
    normal: {
      top: 'hsl(40 12% 91%)',
      front: 'hsl(40 10% 82%)',
      side: 'hsl(40 9% 68%)',
      stroke: 'hsl(33 5% 32%)',
      swatch: 'hsl(40 10% 77%)',
    },
    rot: {
      top: 'hsl(38 11% 86%)',
      front: 'hsl(40 10% 77%)',
      side: 'hsl(37 8% 63%)',
      stroke: 'hsl(33 5% 32%)',
      swatch: 'hsl(40 10% 77%)',
    },
  },
  {
    normal: {
      top: 'hsl(47 70% 90%)',
      front: 'hsl(45 62% 78%)',
      side: 'hsl(45 54% 64%)',
      stroke: 'hsl(44 54% 32%)',
      swatch: 'hsl(45 59% 73%)',
    },
    rot: {
      top: 'hsl(46 60% 84%)',
      front: 'hsl(45 57% 73%)',
      side: 'hsl(45 48% 58%)',
      stroke: 'hsl(44 54% 32%)',
      swatch: 'hsl(45 59% 73%)',
    },
  },
];

/**
 * Paleta 3D compartilhada entre a Prateleira 3D e o Palete 3D no vão.
 * Vãos com 1 produto preservam o estilo clássico; vãos multi-produto recebem tons sóbrios distintos.
 */
export function coresCaixaFuturo(): CoresItem3d {
  return {
    top: 'hsl(204 94% 94%)',
    front: 'hsl(201 94% 86%)',
    side: 'hsl(199 95% 74%)',
    stroke: 'hsl(201 96% 32%)',
    swatch: 'hsl(201 94% 86%)',
  };
}

export function coresItemVao3d(
  itemIndex: number,
  totalItensNoVao: number,
  estouro: boolean,
  ehColoracao: boolean,
  ehKit: boolean,
  rotacionada = false,
): CoresItem3d {
  if (estouro) {
    return rotacionada
      ? {
          top: 'hsl(0 96% 89%)',
          front: 'hsl(0 94% 82%)',
          side: 'hsl(0 91% 71%)',
          stroke: 'hsl(0 72% 51%)',
          swatch: 'hsl(0 94% 82%)',
        }
      : {
          top: 'hsl(0 93% 94%)',
          front: 'hsl(0 96% 89%)',
          side: 'hsl(0 94% 82%)',
          stroke: 'hsl(0 72% 51%)',
          swatch: 'hsl(0 94% 82%)',
        };
  }
  if (totalItensNoVao >= 2) {
    const idxSeguro = Math.trunc(Math.abs(numFinito(itemIndex, 0))) % PALETA_MULTI_ITEM.length;
    const entry = PALETA_MULTI_ITEM[idxSeguro];
    return rotacionada ? entry.rot : entry.normal;
  }
  if (ehColoracao) {
    return rotacionada
      ? {
          top: 'hsl(44 95% 85%)',
          front: 'hsl(44 96% 73%)',
          side: 'hsl(44 91% 60%)',
          stroke: 'hsl(32 95% 44%)',
          swatch: 'hsl(48 97% 77%)',
        }
      : {
          top: 'hsl(48 96% 89%)',
          front: 'hsl(48 97% 77%)',
          side: 'hsl(46 97% 65%)',
          stroke: 'hsl(32 95% 44%)',
          swatch: 'hsl(48 97% 77%)',
        };
  }
  if (ehKit) {
    return rotacionada
      ? {
          top: 'hsl(240 6% 87%)',
          front: 'hsl(240 6% 80%)',
          side: 'hsl(240 5% 61%)',
          stroke: 'hsl(240 5% 26%)',
          swatch: 'hsl(240 5% 84%)',
        }
      : {
          top: 'hsl(240 6% 90%)',
          front: 'hsl(240 5% 84%)',
          side: 'hsl(240 5% 65%)',
          stroke: 'hsl(240 5% 26%)',
          swatch: 'hsl(240 5% 84%)',
        };
  }
  return rotacionada ? PALETA_MULTI_ITEM[0].rot : PALETA_MULTI_ITEM[0].normal;
}

const PALETA_LINHAS_HSL: Array<{
  normal: CoresItem3d;
  rot: CoresItem3d;
}> = [
  {
    // Kraft quente
    normal: {
      top: 'hsl(38 56% 90%)',
      front: 'hsl(34 50% 78%)',
      side: 'hsl(32 45% 63%)',
      stroke: 'hsl(30 40% 35%)',
      swatch: 'hsl(34 50% 78%)',
    },
    rot: {
      top: 'hsl(38 52% 85%)',
      front: 'hsl(34 46% 73%)',
      side: 'hsl(32 42% 58%)',
      stroke: 'hsl(30 40% 35%)',
      swatch: 'hsl(34 50% 78%)',
    },
  },
  {
    // Verde sálvia
    normal: {
      top: 'hsl(88 30% 90%)',
      front: 'hsl(88 26% 79%)',
      side: 'hsl(88 24% 66%)',
      stroke: 'hsl(92 27% 31%)',
      swatch: 'hsl(88 26% 79%)',
    },
    rot: {
      top: 'hsl(88 28% 85%)',
      front: 'hsl(88 25% 74%)',
      side: 'hsl(88 22% 61%)',
      stroke: 'hsl(92 27% 31%)',
      swatch: 'hsl(88 26% 79%)',
    },
  },
  {
    // Ardósia
    normal: {
      top: 'hsl(206 32% 91%)',
      front: 'hsl(206 28% 81%)',
      side: 'hsl(206 26% 68%)',
      stroke: 'hsl(206 30% 35%)',
      swatch: 'hsl(206 28% 81%)',
    },
    rot: {
      top: 'hsl(206 30% 86%)',
      front: 'hsl(206 26% 76%)',
      side: 'hsl(206 24% 63%)',
      stroke: 'hsl(206 30% 35%)',
      swatch: 'hsl(206 28% 81%)',
    },
  },
  {
    // Terracota suave
    normal: {
      top: 'hsl(24 48% 90%)',
      front: 'hsl(22 42% 79%)',
      side: 'hsl(20 38% 66%)',
      stroke: 'hsl(22 46% 37%)',
      swatch: 'hsl(22 42% 79%)',
    },
    rot: {
      top: 'hsl(24 45% 85%)',
      front: 'hsl(22 40% 74%)',
      side: 'hsl(20 36% 61%)',
      stroke: 'hsl(22 46% 37%)',
      swatch: 'hsl(22 42% 79%)',
    },
  },
  {
    // Areia / Oliva
    normal: {
      top: 'hsl(48 40% 90%)',
      front: 'hsl(48 34% 78%)',
      side: 'hsl(46 32% 64%)',
      stroke: 'hsl(45 48% 32%)',
      swatch: 'hsl(48 34% 78%)',
    },
    rot: {
      top: 'hsl(48 38% 85%)',
      front: 'hsl(48 32% 73%)',
      side: 'hsl(46 30% 59%)',
      stroke: 'hsl(45 48% 32%)',
      swatch: 'hsl(48 34% 78%)',
    },
  },
  {
    // Taupe
    normal: {
      top: 'hsl(30 12% 90%)',
      front: 'hsl(30 10% 80%)',
      side: 'hsl(30 9% 67%)',
      stroke: 'hsl(30 7% 32%)',
      swatch: 'hsl(30 10% 80%)',
    },
    rot: {
      top: 'hsl(30 11% 85%)',
      front: 'hsl(30 9% 75%)',
      side: 'hsl(30 8% 62%)',
      stroke: 'hsl(30 7% 32%)',
      swatch: 'hsl(30 10% 80%)',
    },
  },
];

/**
 * Paleta HSL sóbria por Linha do Nexus (sem hex literais), separando Kits e Coloração.
 */
export function corLinhaVao3d(
  linhaPrincipal: string | null | undefined,
  ehKit: boolean,
  ehColoracao: boolean,
  rotacionada = false,
  estouro = false,
): CoresItem3d {
  if (estouro) {
    return coresItemVao3d(0, 1, true, false, false, rotacionada);
  }
  if (ehColoracao) {
    return rotacionada
      ? {
          top: 'hsl(48 92% 84%)',
          front: 'hsl(45 88% 71%)',
          side: 'hsl(43 86% 58%)',
          stroke: 'hsl(32 95% 38%)',
          swatch: 'hsl(45 92% 77%)',
        }
      : {
          top: 'hsl(48 96% 89%)',
          front: 'hsl(45 92% 77%)',
          side: 'hsl(43 90% 63%)',
          stroke: 'hsl(32 95% 38%)',
          swatch: 'hsl(45 92% 77%)',
        };
  }
  if (ehKit) {
    return rotacionada
      ? {
          top: 'hsl(240 5% 83%)',
          front: 'hsl(240 5% 71%)',
          side: 'hsl(240 5% 55%)',
          stroke: 'hsl(240 6% 28%)',
          swatch: 'hsl(240 5% 76%)',
        }
      : {
          top: 'hsl(240 5% 88%)',
          front: 'hsl(240 5% 76%)',
          side: 'hsl(240 5% 60%)',
          stroke: 'hsl(240 6% 28%)',
          swatch: 'hsl(240 5% 76%)',
        };
  }
  const chave = (linhaPrincipal ?? '').trim();
  if (!chave) {
    return rotacionada ? PALETA_LINHAS_HSL[0].rot : PALETA_LINHAS_HSL[0].normal;
  }
  let hash = 2166136261;
  for (let i = 0; i < chave.length; i++) {
    hash ^= chave.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const entry = PALETA_LINHAS_HSL[hash % PALETA_LINHAS_HSL.length];
  return rotacionada ? entry.rot : entry.normal;
}

function coberturaIntervalo(
  minA: number,
  maxA: number,
  segs: Array<[number, number]>,
): number {
  if (!Number.isFinite(minA) || !Number.isFinite(maxA)) return 0;
  const lenA = maxA - minA;
  if (lenA <= 0 || segs.length === 0) return 0;
  const clipped = segs
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e))
    .map(([s, e]) => [Math.max(minA, s), Math.min(maxA, e)] as [number, number])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  if (clipped.length === 0) return 0;
  let coberto = 0;
  let [curS, curE] = clipped[0];
  for (let i = 1; i < clipped.length; i++) {
    const [ns, ne] = clipped[i];
    if (ns <= curE) {
      curE = Math.max(curE, ne);
    } else {
      coberto += curE - curS;
      curS = ns;
      curE = ne;
    }
  }
  coberto += curE - curS;
  return coberto / lenA;
}

function cullarCaixasInternas(
  caixas: Caixa3dInstancia[],
  dirSign: 1 | -1,
): Caixa3dInstancia[] {
  if (caixas.length <= 4) return caixas;
  const porCamada = new Map<number, Caixa3dInstancia[]>();
  for (const b of caixas) {
    const arr = porCamada.get(b.iz);
    if (arr) arr.push(b);
    else porCamada.set(b.iz, [b]);
  }

  const tolGap = 1.2;
  return caixas.filter((a) => {
    const acima = porCamada.get(a.iz + 1);
    if (!acima || acima.length === 0) return true;
    const mesmaCamada = porCamada.get(a.iz) ?? [];

    // 1) Cobertura superior com expansão sutil para absorver folga entre caixas
    const areaA = a.dx * a.dy;
    let overlapTopo = 0;
    for (const u of acima) {
      const ix = Math.max(
        0,
        Math.min(a.x + a.dx, u.x + u.dx + tolGap) - Math.max(a.x, u.x - tolGap),
      );
      if (ix <= 0) continue;
      const iy = Math.max(
        0,
        Math.min(a.y + a.dy, u.y + u.dy + tolGap) - Math.max(a.y, u.y - tolGap),
      );
      if (iy <= 0) continue;
      overlapTopo += ix * iy;
    }
    if (!Number.isFinite(areaA) || areaA <= 0 || overlapTopo / areaA < 0.96) return true;

    // 2) Cobertura frontal (caixas na mesma camada imediatamente em Y < a.y)
    const segsFrente: Array<[number, number]> = [];
    for (const b of mesmaCamada) {
      if (b === a) continue;
      if (b.y + b.dy <= a.y + 0.5 && b.y + b.dy >= a.y - 3.5) {
        segsFrente.push([b.x - tolGap, b.x + b.dx + tolGap]);
      }
    }
    if (coberturaIntervalo(a.x, a.x + a.dx, segsFrente) < 0.96) return true;

    // 3) Cobertura lateral voltada para a câmera (dirSign = 1 -> +X, -1 -> -X)
    const segsLado: Array<[number, number]> = [];
    for (const b of mesmaCamada) {
      if (b === a) continue;
      const encostaLado =
        dirSign === 1
          ? b.x >= a.x + a.dx - 0.5 && b.x <= a.x + a.dx + 3.5
          : b.x + b.dx <= a.x + 0.5 && b.x + b.dx >= a.x - 3.5;
      if (encostaLado) {
        segsLado.push([b.y - tolGap, b.y + b.dy + tolGap]);
      }
    }
    if (coberturaIntervalo(a.y, a.y + a.dy, segsLado) < 0.96) return true;

    return false;
  });
}

export interface ItemVao3dLayout {
  item: AlocacaoItemView;
  itemIndex: number;
  estCx: number;
  fisCx: number;
  futCx: number;
  capCx: number;
  amarrado: boolean;
  caixas: Caixa3dInstancia[];
}

export interface LayoutVao3d {
  wVao: number;
  dVao: number;
  hVao: number;
  larguraLivreCm: number;
  itens: ItemVao3dLayout[];
  totalEstoqueVao: number;
}

export interface ApoioSobreBase {
  apoiadoEmCaixa: boolean;
  zTop: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  xPos: number;
  yPos: number;
}

/**
 * Descobre em qual camada real da base o bloco superior (wItem x dItem) pode apoiar
 * com cobertura >= 75% do seu footprint dentro do bounding box daquela camada.
 * Se baseBoxes estiver vazio ou nenhuma camada cobrir, apoia diretamente no piso do vão (zBaseVao).
 */
export function calcularApoioSobreBase(
  baseBoxes: Caixa3dInstancia[],
  wItem: number,
  dItem: number,
  zBaseVao: number,
): ApoioSobreBase {
  const safeZBase = numFinito(zBaseVao, 0);
  if (
    baseBoxes.length === 0 ||
    !Number.isFinite(wItem) ||
    !Number.isFinite(dItem) ||
    wItem <= 0 ||
    dItem <= 0
  ) {
    const safeW = Math.max(0, numFinito(wItem, 0));
    const safeD = Math.max(0, numFinito(dItem, 0));
    return {
      apoiadoEmCaixa: false,
      zTop: safeZBase,
      minX: 0,
      maxX: safeW,
      minY: 0,
      maxY: safeD,
      xPos: 0,
      yPos: 0,
    };
  }

  const porNivel = new Map<number, Caixa3dInstancia[]>();
  for (const b of baseBoxes) {
    const key = Math.round((b.z + b.dz) * 100);
    const arr = porNivel.get(key);
    if (arr) arr.push(b);
    else porNivel.set(key, [b]);
  }

  const niveisDesc = Array.from(porNivel.entries()).sort((a, b) => b[0] - a[0]);
  const areaBloco = Math.max(1e-6, wItem * dItem);

  for (const [, layerBoxes] of niveisDesc) {
    const minX = layerBoxes.reduce((m, c) => Math.min(m, c.x), Infinity);
    const maxX = layerBoxes.reduce((m, c) => Math.max(m, c.x + c.dx), -Infinity);
    const minY = layerBoxes.reduce((m, c) => Math.min(m, c.y), Infinity);
    const maxY = layerBoxes.reduce((m, c) => Math.max(m, c.y + c.dy), -Infinity);
    const layerW = maxX - minX;
    const layerD = maxY - minY;
    if (wItem > layerW + 2.0 || dItem > layerD + 2.0) {
      continue;
    }

    const xCenter = minX + (layerW - wItem) / 2;
    const yCenter = minY + (layerD - dItem) / 2;
    const candidatosPos: Array<[number, number]> = [
      [xCenter, yCenter],
      [xCenter, minY],
      [minX, minY],
    ];

    const zTop = layerBoxes.reduce((m, c) => Math.max(m, c.z + c.dz), safeZBase);

    for (const [xPos, yPos] of candidatosPos) {
      let areaCoberta = 0;
      for (const b of layerBoxes) {
        const ix = Math.max(0, Math.min(xPos + wItem, b.x + b.dx) - Math.max(xPos, b.x));
        if (ix <= 0) continue;
        const iy = Math.max(0, Math.min(yPos + dItem, b.y + b.dy) - Math.max(yPos, b.y));
        if (iy <= 0) continue;
        areaCoberta += ix * iy;
      }
      if (areaCoberta / areaBloco < 0.75 - 1e-6) continue;

      // Garante que nenhuma ponta (célula 3x3 do bloco superior) fique sobre vazio em camada L/parcial
      let todasCelulasApoiadas = true;
      const cw = wItem / 3;
      const cd = dItem / 3;
      const areaCell = Math.max(1e-6, cw * cd);
      for (let gx = 0; gx < 3 && todasCelulasApoiadas; gx++) {
        for (let gy = 0; gy < 3; gy++) {
          const cx0 = xPos + gx * cw;
          const cx1 = cx0 + cw;
          const cy0 = yPos + gy * cd;
          const cy1 = cy0 + cd;
          let covCell = 0;
          for (const b of layerBoxes) {
            const ix = Math.max(0, Math.min(cx1, b.x + b.dx) - Math.max(cx0, b.x));
            if (ix <= 0) continue;
            const iy = Math.max(0, Math.min(cy1, b.y + b.dy) - Math.max(cy0, b.y));
            if (iy <= 0) continue;
            covCell += ix * iy;
          }
          if (covCell / areaCell < 0.62) {
            todasCelulasApoiadas = false;
            break;
          }
        }
      }

      if (todasCelulasApoiadas) {
        return {
          apoiadoEmCaixa: true,
          zTop,
          minX,
          maxX,
          minY,
          maxY,
          xPos,
          yPos,
        };
      }
    }
  }

  return {
    apoiadoEmCaixa: false,
    zTop: safeZBase,
    minX: 0,
    maxX: wItem,
    minY: 0,
    maxY: dItem,
    xPos: 0,
    yPos: 0,
  };
}

/**
 * Fonte única do arranjo 3D de um vão, garantindo paridade física exata entre
 * a Prateleira 3D completa e o Palete 3D girável do drawer.
 */
export function gerarLayoutVao3d(params: {
  posicao: PosicaoComItens;
  saldos: Map<string, SaldoAlocacao>;
  caixaPorId: Map<string, Caixa>;
  modoQtd: 'estoque' | 'fisico' | 'capacidade';
  usarAmarracao: boolean;
  zBase?: number;
  alturaMaxCaixasCm?: number;
  aplicarCulling?: boolean;
  dirSign?: 1 | -1;
}): LayoutVao3d {
  const {
    posicao,
    saldos,
    caixaPorId,
    modoQtd,
    usarAmarracao,
    zBase = 0,
    alturaMaxCaixasCm,
    aplicarCulling = false,
    dirSign = 1,
  } = params;

  const safeZBase = numFinito(zBase, 0);
  const wVao = Number.isFinite(posicao.larguraCm) && posicao.larguraCm > 0 ? posicao.larguraCm : 100;
  const dVao = Number.isFinite(posicao.comprimentoCm) && posicao.comprimentoCm > 0 ? posicao.comprimentoCm : 120;
  const hVao = Number.isFinite(posicao.alturaCm) && posicao.alturaCm > 0 ? posicao.alturaCm : 74;
  const hBase =
    alturaMaxCaixasCm != null && Number.isFinite(alturaMaxCaixasCm) && alturaMaxCaixasCm > 0
      ? alturaMaxCaixasCm
      : hVao;
  const itensPosicao = posicao.itens ?? [];
  const gap = itensPosicao.length > 1 ? 1.2 : 0;

  let cursorX = 0;
  let totalEstoqueVao = 0;
  const itens: ItemVao3dLayout[] = [];
  const basesLayout = new Map<
    string,
    {
      x0: number;
      y0: number;
      footprintW: number;
      footprintD: number;
      caixas: Caixa3dInstancia[];
      zBaseItemReal: number;
    }
  >();

  const baseCount = itensPosicao.filter((i) => !i.empilhadoSobre).length;
  const ordenados = itensPosicao
    .map((item, itemIndex) => ({ item, itemIndex }))
    .sort((a, b) => Number(Boolean(a.item.empilhadoSobre)) - Number(Boolean(b.item.empilhadoSobre)));

  for (const { item, itemIndex } of ordenados) {
    const ehSobreposto = Boolean(item.empilhadoSobre);
    const baseAlvo = item.empilhadoSobre ? basesLayout.get(item.empilhadoSobre) : undefined;

    const disp = baseAlvo ? baseAlvo.footprintW : Math.max(0, wVao - cursorX);
    if (!baseAlvo && disp < 4) break;

    const modoItem = item.orientacaoModo ?? 'auto';
    const oriEfetiva = item.orientacaoEfetiva ?? 'normal';
    const isRot = !item.amarrado && oriEfetiva === 'rotacionado';
    const cxLargRaw = isRot ? item.caixaComprimentoCm : item.caixaLarguraCm;
    const cxCompRaw = isRot ? item.caixaLarguraCm : item.caixaComprimentoCm;
    const cxLarg =
      cxLargRaw != null && Number.isFinite(cxLargRaw) && cxLargRaw > 0 ? cxLargRaw : null;
    const cxComp =
      cxCompRaw != null && Number.isFinite(cxCompRaw) && cxCompRaw > 0 ? cxCompRaw : null;
    const fileirasItem = Math.max(1, numFinito(item.fileirasLargura, 1));
    const largOcupadaItem = numFinito(item.larguraOcupadaCm, 0);
    const altOcupadaItem = numFinito(item.alturaOcupadaCm, 0);
    const compItem = Math.max(1, numFinito(item.caixasComprimento, 1));

    const wBaseEstimado =
      !ehSobreposto &&
      baseCount === 1 &&
      (modoItem === 'amarracao' || item.amarrado) &&
      (largOcupadaItem >= wVao * 0.65 ||
        (cxLarg != null && fileirasItem * cxLarg >= wVao * 0.65))
        ? disp
        : largOcupadaItem > 0
          ? largOcupadaItem
          : fileirasItem * (cxLarg ?? 20);

    const saldo = saldos.get(item.id);
    const estCx = numFinito(saldo?.caixasEstoque ?? item.totalCaixas, 0);
    const fisCx = numFinito(saldo?.caixasFisico ?? estCx, 0);
    const futCx = modoQtd === 'estoque' ? numFinito(saldo?.caixasFuturo, 0) : 0;
    const capCx = numFinito(saldo?.caixasCapacidade ?? item.totalCaixas, 0);
    const qtdAlvo =
      modoQtd === 'capacidade' ? capCx : modoQtd === 'fisico' ? fisCx : estCx;
    totalEstoqueVao += modoQtd === 'fisico' ? fisCx : estCx;
    const cxPodeGirar = caixaPorId.get(item.caixaId ?? '')?.podeGirar !== false;
    const camadasEfetivas = numFinito(item.camadasAltura, 1);
    const forcouSemAmarracao =
      (item.fixado && modoItem === 'normal') || modoItem === 'rotacionado';
    const usarAmarracaoItem =
      !forcouSemAmarracao && usarAmarracao && cxPodeGirar && camadasEfetivas >= 2;
    const podeGirarItem = !forcouSemAmarracao && cxPodeGirar;

    const wItem =
      usarAmarracaoItem &&
      baseCount === 1 &&
      fileirasItem >= 2 &&
      cxLarg != null
        ? Math.min(disp, Math.max(wBaseEstimado, Math.max(2, fileirasItem) * cxLarg + 6))
        : Math.min(disp, Math.max(8, wBaseEstimado));

    const dItemEst = baseAlvo
      ? Math.min(
          baseAlvo.footprintD,
          Math.max(14, compItem * (cxComp ?? 22)),
        )
      : dVao;
    const apoioSobre = baseAlvo
      ? calcularApoioSobreBase(baseAlvo.caixas, wItem, dItemEst, safeZBase)
      : null;

    const zBaseItem = apoioSobre
      ? apoioSobre.apoiadoEmCaixa
        ? apoioSobre.zTop + 0.6
        : safeZBase
      : safeZBase;
    const hDispTotal = hBase + (item.estouroAltura || posicao.temEstouro ? 10 : 0);
    const hDispItem = Math.max(8, hDispTotal - (zBaseItem - safeZBase));
    const hTarget = Math.min(
      hDispItem,
      Math.max(8, altOcupadaItem > 0 ? altOcupadaItem : hDispItem * 0.75),
    );
    const depthSlot = apoioSobre && apoioSobre.apoiadoEmCaixa
      ? Math.max(dItemEst, apoioSobre.maxY - apoioSobre.minY)
      : baseAlvo
        ? baseAlvo.footprintD
        : dVao;
    const xPos = apoioSobre && apoioSobre.apoiadoEmCaixa
      ? apoioSobre.xPos
      : baseAlvo
        ? baseAlvo.x0 + Math.max(0, (baseAlvo.footprintW - wItem) / 2)
        : cursorX;
    const yPos = apoioSobre && apoioSobre.apoiadoEmCaixa
      ? apoioSobre.yPos
      : baseAlvo
        ? baseAlvo.y0 + Math.max(0, (baseAlvo.footprintD - dItemEst) / 2)
        : 0;

    const res = gerarCaixasItem3d({
      xStart: xPos,
      yStart: yPos,
      zBase: zBaseItem,
      maxWidthCm: disp,
      slotDepthCm: depthSlot,
      maxHeightCm: hDispItem,
      fileirasLargura: item.fileirasLargura,
      caixasComprimento: item.caixasComprimento,
      camadasAltura: item.camadasAltura,
      larguraOcupadaCm: wItem,
      alturaOcupadaCm: hTarget,
      caixaLarguraCm: cxLarg,
      caixaComprimentoCm: cxComp,
      caixaAlturaCm: item.caixaAlturaCm,
      qtdCaixasAlvo: qtdAlvo,
      qtdCaixasFisico: modoQtd === 'capacidade' ? capCx : fisCx,
      dirSign,
      modoDetalhe: 'foco',
      usarAmarracao: usarAmarracaoItem,
      podeGirar: podeGirarItem,
      aplicarCulling: false,
    });

    const caixasFinais = aplicarCulling
      ? cullarCaixasInternas(res.caixas, dirSign)
      : res.caixas;

    itens.push({
      item,
      itemIndex,
      estCx,
      fisCx,
      futCx,
      capCx,
      amarrado: res.amarrado,
      caixas: caixasFinais,
    });

    if (!ehSobreposto) {
      basesLayout.set(item.produtoCodigo, {
        x0: xPos,
        y0: yPos,
        footprintW: res.footprintW,
        footprintD: res.footprintD,
        caixas: res.caixas,
        zBaseItemReal: zBaseItem + res.heightMax,
      });
      cursorX += wItem + gap;
    }
  }

  itens.sort((a, b) => a.itemIndex - b.itemIndex);

  return {
    wVao,
    dVao,
    hVao,
    larguraLivreCm: Math.max(0, wVao - cursorX),
    itens,
    totalEstoqueVao,
  };
}

export interface ResumoTipoVao {
  tipoVao: 'padrao' | 'misto' | 'reservado';
  ehMistoVazio: boolean;
  ehReservadoVazio: boolean;
  pctMisto: number;
  alturaMistoCm: number;
}

/** Normaliza o uso especial de um vão (Padrão, Palete Misto ou Reservado) e altura visual do bloco misto. */
export function resumoTipoOcupacaoVao(
  posicao: Pick<PosicaoComItens, 'tipoOcupacao' | 'ocupacaoManualPct' | 'alturaCm' | 'itens'>,
  paleteH = 11,
): ResumoTipoVao {
  const tipoVao =
    posicao.tipoOcupacao === 'misto' || posicao.tipoOcupacao === 'reservado'
      ? posicao.tipoOcupacao
      : 'padrao';
  const semItens = (posicao.itens ?? []).length === 0;
  const pctMisto = Math.max(20, Math.min(100, numFinito(posicao.ocupacaoManualPct, 50)));
  const alturaVao =
    Number.isFinite(posicao.alturaCm) && posicao.alturaCm > 0 ? posicao.alturaCm : 74;
  const hUtil = Math.max(18, alturaVao - numFinito(paleteH, 11) - 4);
  const alturaMistoCm = Math.max(12, Math.min(hUtil, hUtil * (pctMisto / 100) * 0.85));
  return {
    tipoVao,
    ehMistoVazio: semItens && tipoVao === 'misto',
    ehReservadoVazio: semItens && tipoVao === 'reservado',
    pctMisto,
    alturaMistoCm,
  };
}
