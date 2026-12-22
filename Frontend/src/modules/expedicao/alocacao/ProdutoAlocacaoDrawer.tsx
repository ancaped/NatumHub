import { useEffect, useMemo, useState } from 'react';
import { FileText, MapPin, Package, Plus, Save } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { StatusBadge } from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import { rotuloLinha, type LinhaBase } from '../../geral/lib/linhas';
import { salvarAlocacaoPosicao, salvarVinculoProdutoCaixa } from './api';
import { numFinito, parseIntSafe } from './utils';
import type { Caixa, PosicaoComItens, ProdutoDimensao } from './types';

interface ProdutoAlocacaoDrawerProps {
  produto: ProdutoDimensao | null;
  caixas: Caixa[];
  posicoes: PosicaoComItens[];
  linhasConfigs?: LinhaBase[];
  janelaMeses: number;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onAbrirPosicao: (posicaoId: string) => void;
  onAbrirFichaProduto?: (codigo: string) => void;
  onAbrirKit?: (codigo: string, descricao: string) => void;
  avisar: (msg: string, tipo?: TipoAviso) => void;
}

export function ProdutoAlocacaoDrawer({
  produto,
  caixas,
  posicoes,
  linhasConfigs = [],
  janelaMeses,
  canEdit,
  onClose,
  onSaved,
  onAbrirPosicao,
  onAbrirFichaProduto,
  onAbrirKit,
  avisar,
}: ProdutoAlocacaoDrawerProps) {
  const [caixaId, setCaixaId] = useState('');
  const [qtdeManual, setQtdeManual] = useState('');
  const [camadasOverride, setCamadasOverride] = useState('');
  const [salvandoVinculo, setSalvandoVinculo] = useState(false);

  const [posId, setPosId] = useState('');
  const [fileiras, setFileiras] = useState(1);
  const [camadas, setCamadas] = useState(1);
  const [fixado, setFixado] = useState(true);
  const [salvandoAloc, setSalvandoAloc] = useState(false);

  useEffect(() => {
    if (!produto) return;
    setCaixaId(produto.caixaId ?? '');
    setQtdeManual(produto.qtdeCxOrigem === 'manual' && produto.qtdeCxEfetiva ? String(produto.qtdeCxEfetiva) : '');
    setCamadasOverride(produto.camadasOverride ? String(produto.camadasOverride) : '');
    setPosId('');
    setFileiras(1);
    setCamadas(1);
    setFixado(true);
  }, [produto]);

  const posicoesDisponiveis = useMemo(() => {
    if (!produto) return [];
    const ocupadas = new Set(produto.alocacoes.map((a) => a.posicaoId));
    return posicoes.filter((p) => p.ativo && !ocupadas.has(p.id));
  }, [produto, posicoes]);

  const caixasAtivas = useMemo(() => caixas.filter((c) => c.ativo), [caixas]);

  useEffect(() => {
    if (!posId || !produto) return;
    const pos = posicoes.find((p) => p.id === posId);
    const cx = caixas.find((c) => c.id === caixaId) ?? (produto.caixaId ? caixas.find((c) => c.id === produto.caixaId) : undefined);
    if (pos && cx && cx.alturaCm > 0) {
      const cabem = Math.floor((numFinito(pos.alturaCm) + 1e-6) / cx.alturaCm);
      const empMax = parseIntSafe(cx.empilhamentoMax, 1, 1);
      setCamadas(Math.max(1, Math.min(cabem || 1, empMax)));
    }
  }, [posId, caixaId, caixas, posicoes, produto]);

  if (!produto) return null;

  const salvarCaixa = async () => {
    if (salvandoVinculo) return;
    setSalvandoVinculo(true);
    try {
      const qm = qtdeManual.trim() ? parseIntSafe(qtdeManual, 1, 1) : null;
      const co = camadasOverride.trim() ? parseIntSafe(camadasOverride, 1, 1) : null;
      await salvarVinculoProdutoCaixa(
        produto.codigo,
        {
          caixaId: caixaId || null,
          qtdeCxManual: qm,
          camadasOverride: co,
          observacoes: null,
        },
        true,
      );
      avisar(`Dados de caixa de ${produto.codigo} salvos.`, 'sucesso');
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao salvar vínculo de caixa.', 'erro');
    } finally {
      setSalvandoVinculo(false);
    }
  };

  const alocarPosicao = async () => {
    if (!posId || salvandoAloc) return;
    setSalvandoAloc(true);
    try {
      await salvarAlocacaoPosicao(
        {
          posicaoId: posId,
          produtoCodigo: produto.codigo,
          fileirasLargura: parseIntSafe(fileiras, 1, 1),
          camadasAltura: parseIntSafe(camadas, 1, 1),
          fixado,
          observacoes: null,
        },
        true,
      );
      avisar(`${produto.codigo} alocado na posição.`, 'sucesso');
      setPosId('');
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao alocar endereço.', 'erro');
    } finally {
      setSalvandoAloc(false);
    }
  };

  const rotuloLinhaProduto = rotuloLinha(linhasConfigs, produto.linhaPrefix);
  const nomeLinhaFormatado =
    rotuloLinhaProduto !== produto.linhaPrefix ? rotuloLinhaProduto : produto.nomeLinha;

  return (
    <Drawer
      isOpen={Boolean(produto)}
      onClose={onClose}
      size="md"
      title={produto.descricao}
      subtitle={`${produto.codigo} · ${nomeLinhaFormatado}`}
      badge={<StatusBadge variante={produto.curvaAbc === 'A' ? 'saudavel' : produto.curvaAbc === 'B' ? 'ordem' : 'aguardando'}>Curva {produto.curvaAbc}</StatusBadge>}
    >
      <div className="p-4 sm:p-5 space-y-4 text-xs">
        {(onAbrirFichaProduto || (produto.ehKit && onAbrirKit)) && (
          <div className="flex flex-wrap items-center gap-2">
            {onAbrirFichaProduto && (
              <button
                type="button"
                onClick={() => onAbrirFichaProduto(produto.codigo)}
                className="px-3 py-2 min-h-[36px] max-sm:min-h-[44px] rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" />
                Abrir ficha completa
              </button>
            )}
            {produto.ehKit && onAbrirKit && (
              <button
                type="button"
                onClick={() => onAbrirKit(produto.codigo, produto.descricao)}
                className="px-3 py-2 min-h-[36px] max-sm:min-h-[44px] rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Package className="h-3.5 w-3.5" />
                Ver composição do kit
              </button>
            )}
          </div>
        )}
        {/* Endereços atuais */}
        <div className="panel-card !p-3 space-y-2">
          <div className="flex items-center gap-1.5 font-bold text-zinc-800">
            <MapPin className="h-4 w-4" /> Endereços na Expedição
          </div>
          {produto.alocacoes.length === 0 ? (
            <p className="text-zinc-500">Nenhum endereço alocado nesta estrutura.</p>
          ) : (
            <div className="space-y-1.5">
              {produto.alocacoes.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onAbrirPosicao(a.posicaoId)}
                  className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 min-h-[40px] max-sm:min-h-[44px] rounded-xl border border-zinc-200 hover:bg-zinc-50 text-left cursor-pointer"
                >
                  <div>
                    <span className="font-mono font-bold text-zinc-900">{a.posicaoCodigo}</span>{' '}
                    <span className="text-zinc-500">
                      ({a.papel === 'pulmao' ? 'Pulmão' : 'Picking'} · {a.fileirasLargura} fil ×{' '}
                      {a.camadasAltura} cam)
                    </span>
                  </div>
                  <span className="font-mono font-bold text-zinc-800">
                    {a.totalCaixas} cx ({numFinito(a.totalUnidades).toLocaleString('pt-BR')} un)
                  </span>
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-2 pt-1 text-zinc-600 border-t border-zinc-100">
            <span>
              Capacidade alocada: <strong>{produto.totalCaixasAlocadas} cx</strong> (
              {numFinito(produto.totalUnidadesAlocadas).toLocaleString('pt-BR')} un)
            </span>
            <span>
              Estoque ERP: <strong>{Math.round(numFinito(produto.estoqueAtual)).toLocaleString('pt-BR')} un</strong>
              {produto.estoqueCaixas != null ? ` (${produto.estoqueCaixas} cx)` : ''}
            </span>
          </div>
          {(produto.opPendenteCaixas ?? 0) > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                OP chegando ({produto.opProximaEtapa ?? 'Produção'} · {produto.opPendenteLotes ?? 1}{' '}
                lote{(produto.opPendenteLotes ?? 1) > 1 ? 's' : ''})
              </span>
              <strong className="font-mono">
                +{produto.opPendenteCaixas} cx (~{numFinito(produto.opPendenteUnidades).toLocaleString('pt-BR')} un)
              </strong>
            </div>
          )}
        </div>

        {/* Demanda Varejo x Atacado */}
        <div className="panel-card !p-3 space-y-2">
          <div className="font-bold text-zinc-800">
            Demanda ({janelaMeses} meses) · Meta {produto.metaMesesEfetiva} meses
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-2">
              <div className="text-[11px] text-zinc-500 font-bold uppercase">Varejo</div>
              <div className="font-mono font-bold text-zinc-900 text-sm">
                {Math.round(numFinito(produto.vendasVarejo)).toLocaleString('pt-BR')}
              </div>
              <div className="text-[11px] text-zinc-500">
                {numFinito(produto.mediaVarejo).toFixed(1)}/mês · {produto.caixasNecessariasPicking} cx pick.
              </div>
            </div>
            <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-2">
              <div className="text-[11px] text-zinc-500 font-bold uppercase">Atacado</div>
              <div className="font-mono font-bold text-zinc-900 text-sm">
                {Math.round(numFinito(produto.vendasAtacado)).toLocaleString('pt-BR')}
              </div>
              <div className="text-[11px] text-zinc-500">
                {numFinito(produto.mediaAtacado).toFixed(1)}/mês · {produto.caixasNecessariasPulmao} cx pulm.
              </div>
            </div>
            <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-2">
              <div className="text-[11px] text-zinc-500 font-bold uppercase">Total</div>
              <div className="font-mono font-bold text-zinc-900 text-sm">
                {Math.round(numFinito(produto.vendasTotal)).toLocaleString('pt-BR')}
              </div>
              <div className="text-[11px] text-zinc-500">
                {numFinito(produto.mediaTotal).toFixed(1)}/mês · {numFinito(produto.percentualAbc).toFixed(2)}%
              </div>
            </div>
          </div>
        </div>

        {/* Caixa de embarque e Qtde/Cx */}
        <div className="panel-card !p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-zinc-800 flex items-center gap-1.5">
              <Package className="h-4 w-4" /> Caixa e Embalagem
            </span>
            {produto.insumoCaixaErp && (
              <span className="text-[11px] font-mono text-zinc-500">
                ERP fórmula: {produto.insumoCaixaErp}
              </span>
            )}
          </div>
          <label className="block space-y-1">
            <span className="text-zinc-500 font-semibold">Caixa de embarque</span>
            <select
              disabled={!canEdit}
              value={caixaId}
              onChange={(e) => setCaixaId(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-200 rounded-xl bg-white"
            >
              <option value="">Sem caixa (usar fórmula ERP se vinculada)</option>
              {caixasAtivas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.codigo} — {c.nome}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-zinc-500 font-semibold block">
                Un./cx manual (ERP: {produto.qtdeCxErp ?? '—'})
              </span>
              <input
                type="number"
                min={1}
                disabled={!canEdit}
                value={qtdeManual}
                onChange={(e) => setQtdeManual(e.target.value)}
                placeholder={produto.qtdeCxErp ? String(produto.qtdeCxErp) : 'Ex: 12'}
                className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-zinc-500 font-semibold block">Camadas máx. (opcional)</span>
              <input
                type="number"
                min={1}
                disabled={!canEdit}
                value={camadasOverride}
                onChange={(e) => setCamadasOverride(e.target.value)}
                placeholder="Automático"
                className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
              />
            </label>
          </div>
          {canEdit && (
            <button
              type="button"
              disabled={salvandoVinculo}
              onClick={salvarCaixa}
              className="px-3 py-2 min-h-[40px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white font-bold flex items-center gap-1.5 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {salvandoVinculo ? 'Salvando...' : 'Salvar vínculo de caixa'}
            </button>
          )}
        </div>

        {/* Alocar manualmente em uma posição */}
        {canEdit && (
          <div className="panel-card !p-3 space-y-2.5">
            <div className="font-bold text-zinc-800">Alocar manualmente em um endereço</div>
            <select
              value={posId}
              onChange={(e) => setPosId(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-200 rounded-xl bg-white"
            >
              <option value="">Escolha a posição...</option>
              {posicoesDisponiveis.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.codigo} ({p.papel === 'pulmao' ? 'Pulmão' : 'Picking'} · vão {p.alturaCm}cm · livre{' '}
                  {numFinito(p.larguraLivreCm).toFixed(0)}cm)
                </option>
              ))}
            </select>
            {posId && (
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <span className="text-zinc-500 font-semibold">Fileiras:</span>
                  <input
                    type="number"
                    min={1}
                    value={fileiras}
                    onChange={(e) =>
                      setFileiras(parseIntSafe(e.target.value, 1, 1))
                    }
                    className="w-16 px-2 py-1 border border-zinc-200 rounded-lg font-mono"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span className="text-zinc-500 font-semibold">Camadas:</span>
                  <input
                    type="number"
                    min={1}
                    value={camadas}
                    onChange={(e) =>
                      setCamadas(parseIntSafe(e.target.value, 1, 1))
                    }
                    className="w-16 px-2 py-1 border border-zinc-200 rounded-lg font-mono"
                  />
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fixado}
                    onChange={(e) => setFixado(e.target.checked)}
                  />
                  <span className="font-semibold">Fixo</span>
                </label>
                <button
                  type="button"
                  disabled={salvandoAloc}
                  onClick={alocarPosicao}
                  className="ml-auto px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white font-bold flex items-center gap-1 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {salvandoAloc ? 'Salvando...' : 'Alocar'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
