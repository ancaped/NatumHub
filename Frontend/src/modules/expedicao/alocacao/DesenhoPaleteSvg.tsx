import type { BlocoVaoPlanta, LayoutPalete, PlantaVaoResultado } from './paletizacao';
import { numFinito } from './utils';

function fmtCm(v: number): string {
  const safe = numFinito(v, 0);
  return Number.isInteger(safe) ? String(safe) : safe.toFixed(1).replace(/\.0$/, '');
}

interface DesenhoCaixaIsometricoProps {
  alturaCm: number;
  comprimentoCm: number;
  larguraCm: number;
  codigo?: string;
  pesoBrutoKg?: number | null;
  podeGirar?: boolean;
}

/**
 * Desenho isométrico proporcional da caixa de embarque com cotas A × C × L
 * e acabamento técnico em papelão kraft.
 */
export function DesenhoCaixaIsometrico({
  alturaCm,
  comprimentoCm,
  larguraCm,
  codigo,
  pesoBrutoKg,
  podeGirar = true,
}: DesenhoCaixaIsometricoProps) {
  const aRaw = numFinito(alturaCm, 1);
  const cRaw = numFinito(comprimentoCm, 1);
  const lRaw = numFinito(larguraCm, 1);
  const a = aRaw > 0 ? aRaw : 1;
  const c = cRaw > 0 ? cRaw : 1;
  const l = lRaw > 0 ? lRaw : 1;
  const pesoSafe = numFinito(pesoBrutoKg, 0);

  // Projeção isométrica real:
  // eixo largura (+x): (cos30, -sin30), eixo comprimento (+z): (-cos30, -sin30), eixo altura (+y): (0, -1)
  const cos30 = 0.866;
  const sin30 = 0.5;
  const rawW = (l + c) * cos30;
  const rawH = a + (l + c) * sin30;
  const scale = Math.min(180 / Math.max(rawW, 1), 115 / Math.max(rawH, 1));

  const lw = l * scale;
  const cw = c * scale;
  const ah = a * scale;

  const lx = lw * cos30;
  const ly = lw * sin30;
  const cx = cw * cos30;
  const cy = cw * sin30;

  // Ponto inferior frontal (base central)
  const totalW = lx + cx;
  const bx = (280 - totalW) / 2 + cx;
  const by = 185 - (170 - (ah + ly + cy)) / 2;

  const p0 = { x: bx, y: by }; // frente-baixo
  const pR = { x: bx + lx, y: by - ly }; // direita-baixo
  const pL = { x: bx - cx, y: by - cy }; // esquerda-baixo
  const pT = { x: bx, y: by - ah }; // frente-topo
  const pTR = { x: pR.x, y: pR.y - ah }; // direita-topo
  const pTL = { x: pL.x, y: pL.y - ah }; // esquerda-topo
  const pBack = { x: bx - cx + lx, y: by - ah - cy - ly }; // fundo-topo

  const pts = (arr: Array<{ x: number; y: number }>) =>
    arr.map((p) => `${numFinito(p.x).toFixed(1)},${numFinito(p.y).toFixed(1)}`).join(' ');

  // Fita central no topo ao longo do comprimento
  const tapeMidL = { x: (pT.x + pTR.x) / 2, y: (pT.y + pTR.y) / 2 };
  const tapeMidBack = { x: (pTL.x + pBack.x) / 2, y: (pTL.y + pBack.y) / 2 };

  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-[11px]">
        <span className="font-bold text-zinc-800">
          {codigo ? `CX ${codigo} · Proporção 3D` : 'Caixa · Proporção 3D'}
        </span>
        <span className="font-mono text-zinc-500">
          A {fmtCm(a)} × C {fmtCm(c)} × L {fmtCm(l)} cm
          {pesoSafe > 0 ? ` · ${pesoSafe} kg` : ''}
          {!podeGirar ? ' · Sem giro 90°' : ''}
        </span>
      </div>
      <svg
        viewBox="0 0 280 198"
        className="w-full h-auto max-h-[156px]"
        role="img"
        aria-label={`Desenho proporcional da caixa ${fmtCm(a)} por ${fmtCm(c)} por ${fmtCm(l)} cm`}
      >
        {/* Sombra sutil */}
        <polygon
          points={pts([
            { x: p0.x, y: p0.y + 4 },
            { x: pR.x + 4, y: pR.y + 4 },
            { x: pBack.x + 2, y: by - cy - ly + 4 },
            { x: pL.x - 2, y: pL.y + 4 },
          ])}
          fill="hsl(240 5.9% 90%)"
          opacity={0.7}
        />
        {/* Face esquerda (Comprimento) */}
        <polygon
          points={pts([pL, p0, pT, pTL])}
          fill="hsl(36.9 46.7% 70.6%)"
          stroke="hsl(33.4 34.1% 35.1%)"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
        {/* Face direita (Largura) */}
        <polygon
          points={pts([p0, pR, pTR, pT])}
          fill="hsl(37.4 55% 78.2%)"
          stroke="hsl(33.4 34.1% 35.1%)"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
        {/* Tampa (Topo) */}
        <polygon
          points={pts([pTL, pT, pTR, pBack])}
          fill="hsl(37.9 59.4% 87.5%)"
          stroke="hsl(33.4 34.1% 35.1%)"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
        {/* Fita adesiva central */}
        <line
          x1={tapeMidL.x}
          y1={tapeMidL.y}
          x2={tapeMidBack.x}
          y2={tapeMidBack.y}
          stroke="hsl(35.9 39.3% 54.1%)"
          strokeWidth={4}
          strokeLinecap="butt"
          opacity={0.55}
        />

        {/* Cota Comprimento (esquerda-baixo) */}
        <line
          x1={pL.x - 4}
          y1={pL.y + 7}
          x2={p0.x - 2}
          y2={p0.y + 8}
          stroke="hsl(240 5.2% 33.9%)"
          strokeWidth={0.9}
        />
        <text
          x={(pL.x + p0.x) / 2 - 8}
          y={(pL.y + p0.y) / 2 + 17}
          textAnchor="middle"
          fontSize={9.5}
          fontFamily="ui-monospace, monospace"
          fontWeight={700}
          fill="hsl(240 3.7% 15.9%)"
        >
          C {fmtCm(c)}
        </text>

        {/* Cota Largura (direita-baixo) */}
        <line
          x1={p0.x + 2}
          y1={p0.y + 8}
          x2={pR.x + 4}
          y2={pR.y + 7}
          stroke="hsl(240 5.2% 33.9%)"
          strokeWidth={0.9}
        />
        <text
          x={(p0.x + pR.x) / 2 + 10}
          y={(p0.y + pR.y) / 2 + 17}
          textAnchor="middle"
          fontSize={9.5}
          fontFamily="ui-monospace, monospace"
          fontWeight={700}
          fill="hsl(240 3.7% 15.9%)"
        >
          L {fmtCm(l)}
        </text>

        {/* Cota Altura (direita vertical) */}
        <line
          x1={pR.x + 9}
          y1={pR.y}
          x2={pTR.x + 9}
          y2={pTR.y}
          stroke="hsl(240 5.2% 33.9%)"
          strokeWidth={0.9}
        />
        <line x1={pR.x + 6} y1={pR.y} x2={pR.x + 12} y2={pR.y} stroke="hsl(240 5.2% 33.9%)" strokeWidth={0.9} />
        <line x1={pTR.x + 6} y1={pTR.y} x2={pTR.x + 12} y2={pTR.y} stroke="hsl(240 5.2% 33.9%)" strokeWidth={0.9} />
        <text
          x={pR.x + 14}
          y={(pR.y + pTR.y) / 2 + 3}
          textAnchor="start"
          fontSize={9.5}
          fontFamily="ui-monospace, monospace"
          fontWeight={700}
          fill="hsl(240 3.7% 15.9%)"
        >
          A {fmtCm(a)}
        </text>
      </svg>
    </div>
  );
}

interface DesenhoPlantaPaleteProps {
  layout: LayoutPalete;
  paleteLarguraCm: number;
  paleteComprimentoCm: number;
  camada: 'impar' | 'par';
  mostrarSobreposicao?: boolean;
}

/**
 * Vista superior proporcional (planta baixa) do palete PBR/estrado mostrando
 * disposição exata das caixas e o travamento da camada par (amarração).
 */
export function DesenhoPlantaPalete({
  layout,
  paleteLarguraCm,
  paleteComprimentoCm,
  camada,
  mostrarSobreposicao = true,
}: DesenhoPlantaPaleteProps) {
  const padL = 24;
  const padT = 18;
  const padR = 34;
  const padB = 26;
  const maxW = 240;
  const maxH = 220;
  const palWRaw = numFinito(paleteLarguraCm, 100);
  const palDRaw = numFinito(paleteComprimentoCm, 120);
  const palW = palWRaw > 0 ? palWRaw : 100;
  const palD = palDRaw > 0 ? palDRaw : 120;
  const escala = Math.min(maxW / palW, maxH / palD);
  const drawW = palW * escala;
  const drawH = palD * escala;
  const vw = padL + drawW + padR;
  const vh = padT + drawH + padB;

  const caixasAtivas = camada === 'par' ? layout.caixasPar : layout.caixasImpar;
  const caixasBase = camada === 'par' && mostrarSobreposicao ? layout.caixasImpar : [];

  return (
    <svg
      viewBox={`0 0 ${vw.toFixed(1)} ${vh.toFixed(1)}`}
      className="w-full h-auto max-h-[215px]"
      role="img"
      aria-label={`Planta do palete ${fmtCm(palW)} por ${fmtCm(palD)} cm com ${numFinito(layout.caixasPorLastro, 0)} caixas`}
    >
      <defs>
        <pattern id="hachura-90" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
          <line x1="0" y1="0" x2="0" y2="6" stroke="hsl(33.4 33.3% 41.2%)" strokeWidth="1" opacity="0.22" />
        </pattern>
      </defs>

      {/* Estrado de madeira realista sutil */}
      <rect
        x={padL}
        y={padT}
        width={drawW}
        height={drawH}
        rx={2}
        fill="hsl(38 56.2% 85.7%)"
        stroke="hsl(33.4 33.3% 41.2%)"
        strokeWidth={1.4}
      />
      {[0.2, 0.4, 0.6, 0.8].map((f) => (
        <line
          key={f}
          x1={padL}
          y1={padT + drawH * f}
          x2={padL + drawW}
          y2={padT + drawH * f}
          stroke="hsl(36.9 38.9% 64.7%)"
          strokeWidth={0.8}
          strokeDasharray="3 2"
        />
      ))}

      {/* Caixas ativas do lastro */}
      {caixasAtivas.map((c, idx) => {
        const rx = padL + numFinito(c.x, 0) * escala;
        const ry = padT + numFinito(c.y, 0) * escala;
        const rw = Math.max(0, numFinito(c.w, 0)) * escala;
        const rh = Math.max(0, numFinito(c.h, 0)) * escala;
        return (
          <g key={`cx-${idx}`}>
            <rect
              x={rx + 0.6}
              y={ry + 0.6}
              width={Math.max(1, rw - 1.2)}
              height={Math.max(1, rh - 1.2)}
              rx={1.5}
              fill={c.rotacionada ? 'hsl(36.6 51.3% 77.5%)' : 'hsl(38.6 58.3% 90.6%)'}
              stroke={c.rotacionada ? 'hsl(33.4 34.1% 35.1%)' : 'hsl(35.2 32.2% 45.7%)'}
              strokeWidth={1}
            />
            {c.rotacionada && (
              <rect
                x={rx + 0.6}
                y={ry + 0.6}
                width={Math.max(1, rw - 1.2)}
                height={Math.max(1, rh - 1.2)}
                rx={1.5}
                fill="url(#hachura-90)"
              />
            )}
            {/* Marcação discreta da orientação / fita */}
            {rw > 10 && rh > 10 && (
              <line
                x1={c.rotacionada ? rx + 3 : rx + rw / 2}
                y1={c.rotacionada ? ry + rh / 2 : ry + 3}
                x2={c.rotacionada ? rx + rw - 3 : rx + rw / 2}
                y2={c.rotacionada ? ry + rh / 2 : ry + rh - 3}
                stroke="hsl(35.2 32.2% 45.7%)"
                strokeWidth={0.9}
                opacity={0.45}
              />
            )}
          </g>
        );
      })}

      {/* Fantasma tracejado da camada anterior quando visualizando Camada Par */}
      {caixasBase.map((c, idx) => (
        <rect
          key={`base-${idx}`}
          x={padL + numFinito(c.x, 0) * escala + 1}
          y={padT + numFinito(c.y, 0) * escala + 1}
          width={Math.max(1, Math.max(0, numFinito(c.w, 0)) * escala - 2)}
          height={Math.max(1, Math.max(0, numFinito(c.h, 0)) * escala - 2)}
          fill="none"
          stroke="hsl(240 5.9% 10%)"
          strokeWidth={0.75}
          strokeDasharray="2 2"
          opacity={0.35}
        />
      ))}

      {/* Cota Comprimento (direita) */}
      <line
        x1={padL + drawW + 7}
        y1={padT}
        x2={padL + drawW + 7}
        y2={padT + drawH}
        stroke="hsl(240 5.2% 33.9%)"
        strokeWidth={0.9}
      />
      <text
        x={padL + drawW + 12}
        y={padT + drawH / 2 + 3}
        fontSize={9}
        fontFamily="ui-monospace, monospace"
        fontWeight={700}
        fill="hsl(240 3.7% 15.9%)"
      >
        {fmtCm(palD)}cm
      </text>

      {/* Cota Largura (inferior = frente/corredor) */}
      <line
        x1={padL}
        y1={padT + drawH + 7}
        x2={padL + drawW}
        y2={padT + drawH + 7}
        stroke="hsl(240 5.2% 33.9%)"
        strokeWidth={0.9}
      />
      <text
        x={padL + drawW / 2}
        y={padT + drawH + 19}
        textAnchor="middle"
        fontSize={9}
        fontFamily="ui-monospace, monospace"
        fontWeight={700}
        fill="hsl(240 3.7% 15.9%)"
      >
        {fmtCm(palW)} cm · FRENTE / CORREDOR
      </text>
    </svg>
  );
}

function coresBlocoVao(b: BlocoVaoPlanta): { fill: string; stroke: string; text: string } {
  if (b.estouroAltura || b.estouroLargura) {
    return {
      fill: 'hsl(0 93.3% 94.1%)',
      stroke: 'hsl(0 72.2% 50.6%)',
      text: 'hsl(0 62.8% 30.6%)',
    };
  }
  if (b.ehColoracao) {
    return {
      fill: 'hsl(48 96.5% 88.8%)',
      stroke: 'hsl(32.1 94.6% 43.7%)',
      text: 'hsl(21.7 77.8% 26.5%)',
    };
  }
  if (b.ehKit) {
    return {
      fill: 'hsl(240 5.9% 90%)',
      stroke: 'hsl(240 5.3% 26.1%)',
      text: 'hsl(240 5.9% 10%)',
    };
  }
  return {
    fill: 'hsl(37.9 59.4% 87.5%)',
    stroke: 'hsl(33.4 33.3% 41.2%)',
    text: 'hsl(240 3.7% 15.9%)',
  };
}

/**
 * Planta superior proporcional do vão de porta-paletes dentro do PosicaoDrawer,
 * exibindo todos os itens alocados lado a lado e a largura livre restante.
 */
export function DesenhoPlantaVao({ planta }: { planta: PlantaVaoResultado }) {
  const padL = 14;
  const padT = 12;
  const padR = 38;
  const padB = 22;
  const maxW = 240;
  const maxH = 165;
  const largVaoRaw = numFinito(planta.larguraVaoCm, 100);
  const compVaoRaw = numFinito(planta.comprimentoVaoCm, 120);
  const largVao = largVaoRaw > 0 ? largVaoRaw : 100;
  const compVao = compVaoRaw > 0 ? compVaoRaw : 120;
  const largOcupada = Math.max(0, numFinito(planta.larguraOcupadaCm, 0));
  const largLivre = Math.max(0, numFinito(planta.larguraLivreCm, 0));
  const escala = Math.min(maxW / largVao, maxH / compVao);
  const drawW = largVao * escala;
  const drawH = compVao * escala;
  const vw = padL + drawW + padR;
  const vh = padT + drawH + padB;

  const usadoDrawW = Math.min(drawW, largOcupada * escala);

  return (
    <svg
      viewBox={`0 0 ${vw.toFixed(1)} ${vh.toFixed(1)}`}
      className="w-full h-auto max-h-[200px]"
      role="img"
      aria-label={`Planta do vão ${fmtCm(largVao)} por ${fmtCm(compVao)} cm`}
    >
      {/* Estrado do vão */}
      <rect
        x={padL}
        y={padT}
        width={drawW}
        height={drawH}
        rx={2}
        fill="hsl(38 56.2% 85.7%)"
        stroke="hsl(33.4 33.3% 41.2%)"
        strokeWidth={1.3}
      />

      {/* Área livre restante */}
      {largLivre > 0.5 && (
        <g>
          <rect
            x={padL + usadoDrawW + 1}
            y={padT + 2}
            width={Math.max(0, drawW - usadoDrawW - 3)}
            height={drawH - 4}
            fill="hsl(0 0% 98%)"
            stroke="hsl(240 5% 64.9%)"
            strokeWidth={0.9}
            strokeDasharray="3 2"
            opacity={0.9}
          />
          {drawW - usadoDrawW > 30 && (
            <text
              x={padL + usadoDrawW + (drawW - usadoDrawW) / 2}
              y={padT + drawH / 2 + 3}
              textAnchor="middle"
              fontSize={8.5}
              fontFamily="ui-monospace, monospace"
              fill="hsl(240 5.2% 33.9%)"
            >
              Livre {fmtCm(largLivre)}
            </text>
          )}
        </g>
      )}

      {/* Blocos alocados */}
      {planta.blocos.map((b) => {
        const bx = padL + numFinito(b.x, 0) * escala;
        const by = padT + numFinito(b.y, 0) * escala;
        const bw = Math.min(drawW - (bx - padL) + 12, Math.max(0, numFinito(b.w, 0)) * escala);
        const bh = Math.min(drawH, Math.max(0, numFinito(b.h, 0)) * escala);
        const fileiras = Math.max(1, Math.min(50, Math.round(numFinito(b.fileiras, 1))));
        const profundidade = Math.max(1, Math.min(50, Math.round(numFinito(b.profundidade, 1))));
        const camadas = Math.max(0, Math.round(numFinito(b.camadas, 0)));
        const cor = coresBlocoVao(b);
        return (
          <g key={b.alocacaoId}>
            <rect
              x={bx + 0.5}
              y={by + 0.5}
              width={Math.max(4, bw - 1)}
              height={Math.max(8, bh - 1)}
              rx={1.5}
              fill={cor.fill}
              stroke={cor.stroke}
              strokeWidth={1.1}
            />
            {/* Grade sutil das fileiras × profundidade */}
            {Array.from({ length: Math.max(0, fileiras - 1) }).map((_, i) => (
              <line
                key={`fx-${i}`}
                x1={bx + ((i + 1) * bw) / fileiras}
                y1={by + 1}
                x2={bx + ((i + 1) * bw) / fileiras}
                y2={by + bh - 1}
                stroke={cor.stroke}
                strokeWidth={0.5}
                opacity={0.35}
              />
            ))}
            {Array.from({ length: Math.max(0, profundidade - 1) }).map((_, j) => (
              <line
                key={`py-${j}`}
                x1={bx + 1}
                y1={by + ((j + 1) * bh) / profundidade}
                x2={bx + bw - 1}
                y2={by + ((j + 1) * bh) / profundidade}
                stroke={cor.stroke}
                strokeWidth={0.5}
                opacity={0.35}
              />
            ))}
            {bw >= 22 && (
              <>
                <text
                  x={bx + bw / 2}
                  y={by + bh / 2 - 2}
                  textAnchor="middle"
                  fontSize={bw < 38 ? 7 : 8.5}
                  fontFamily="ui-monospace, monospace"
                  fontWeight={700}
                  fill={cor.text}
                >
                  {b.produtoCodigo}
                </text>
                <text
                  x={bx + bw / 2}
                  y={by + bh / 2 + 9}
                  textAnchor="middle"
                  fontSize={7.2}
                  fontFamily="ui-monospace, monospace"
                  fill={cor.text}
                >
                  {fileiras}×{profundidade}×{camadas}
                </text>
              </>
            )}
          </g>
        );
      })}

      {/* Cotas */}
      <text
        x={padL + drawW + 6}
        y={padT + drawH / 2 + 3}
        fontSize={8.5}
        fontFamily="ui-monospace, monospace"
        fontWeight={700}
        fill="hsl(240 3.7% 15.9%)"
      >
        {fmtCm(compVao)}cm
      </text>
      <text
        x={padL + drawW / 2}
        y={padT + drawH + 14}
        textAnchor="middle"
        fontSize={8.5}
        fontFamily="ui-monospace, monospace"
        fontWeight={700}
        fill="hsl(240 3.7% 15.9%)"
      >
        Largura {fmtCm(largVao)} cm · Frente / Corredor
      </text>
    </svg>
  );
}
