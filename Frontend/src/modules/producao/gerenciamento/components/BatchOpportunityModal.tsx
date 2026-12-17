import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Package,
  Plus,
  Truck,
} from 'lucide-react';
import { apiFetch } from '../../../geral/lib/http';
import { formatarDataBR } from '../../../geral/lib/format';
import {
  BannerAviso,
  Button,
  Drawer,
  EmptyState,
  StatusBadge,
} from '../../../geral/components/ui';
import { unidadesParaKg, ehBaseProduto } from '../../lib/unitConversion';

interface BatchOpportunityModalProps {
  product: any;
  onClose: () => void;
  onEnqueueBatch: (items: any[]) => Promise<void>;
}

export function BatchOpportunityModal({
  product,
  onClose,
  onEnqueueBatch,
}: BatchOpportunityModalProps) {
  const [loading, setLoading] = useState(true);
  const [insumosStatus, setInsumosStatus] = useState<any>(null);
  const [siblings, setSiblings] = useState<any[]>([]);
  const [selectedSiblings, setSelectedSiblings] = useState<Record<string, { selected: boolean; qty: number }>>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let isMounted = true;
    async function loadData() {
      setLoading(true);
      try {
        const [resInsumos, resSiblings] = await Promise.all([
          apiFetch(`/producao/insumos-status/${product.codigo}?qty=${product.producao_recomendada > 0 ? product.producao_recomendada : 100}`),
          apiFetch(`/producao/produtos-mesma-formulacao/${product.codigo}`),
        ]);

        if (isMounted) {
          if (resInsumos.ok) {
            const dataInsumos = await resInsumos.json();
            setInsumosStatus(dataInsumos);
          }
          if (resSiblings.ok) {
            const dataSiblings = await resSiblings.json();
            const filtered = (Array.isArray(dataSiblings) ? dataSiblings : []).filter(
              (p: any) => p.codigo !== product.codigo,
            );
            setSiblings(filtered);
            const initialSel: Record<string, { selected: boolean; qty: number }> = {};
            filtered.forEach((p: any) => {
              initialSel[p.codigo] = {
                selected: false,
                qty: p.producao_recomendada > 0 ? p.producao_recomendada : 100,
              };
            });
            setSelectedSiblings(initialSel);
          }
        }
      } catch (err) {
        console.error('Erro ao carregar dados de aproveitamento de batelada:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadData();
    return () => {
      isMounted = false;
    };
  }, [product.codigo, product.producao_recomendada]);

  const primaryQty = product.producao_recomendada > 0 ? product.producao_recomendada : 100;
  const primaryKgOuNull = unidadesParaKg(primaryQty, product, ehBaseProduto(product));
  const primaryKg = primaryKgOuNull ?? 0;

  let totalSelectedKg = primaryKg;
  let totalSelectedUnits = primaryQty;

  siblings.forEach((s) => {
    const sel = selectedSiblings[s.codigo];
    if (sel?.selected) {
      totalSelectedKg += unidadesParaKg(sel.qty, s, ehBaseProduto(s)) ?? 0;
      totalSelectedUnits += sel.qty;
    }
  });

  const handleToggleSibling = (code: string) => {
    setSelectedSiblings((prev) => ({
      ...prev,
      [code]: {
        ...prev[code],
        selected: !prev[code]?.selected,
      },
    }));
  };

  const handleQtyChange = (code: string, newQty: number) => {
    setSelectedSiblings((prev) => ({
      ...prev,
      [code]: {
        ...prev[code],
        qty: Math.max(1, newQty),
      },
    }));
  };

  const handleConfirmEnqueue = async () => {
    setSubmitting(true);
    try {
      const hasSelectedSiblings = siblings.some((s) => selectedSiblings[s.codigo]?.selected);
      const batchGroupTag = hasSelectedSiblings ? `[batch:BAT_${Date.now()}]` : undefined;

      const itemsToEnqueue: any[] = [
        {
          codigoProduto: product.codigo,
          descricao: product.descricao,
          quantidade: primaryQty,
          unidade: 'un',
          quantidadeKg: primaryKgOuNull == null ? null : Math.round(primaryKg * 10) / 10,
          origemDemanda:
            product.is_producao_programada === 1
              ? 'programada'
              : product.is_lancamento
                ? 'fixa'
                : 'sugestao_estoque',
          baseCodigo: product.base_codigo,
          baseNome: product.base,
          observacoes: batchGroupTag,
        },
      ];

      siblings.forEach((s) => {
        const sel = selectedSiblings[s.codigo];
        if (sel?.selected) {
          const sKgBruto = unidadesParaKg(sel.qty, s, ehBaseProduto(s));
          const sKg = sKgBruto == null ? null : Math.round(sKgBruto * 10) / 10;
          itemsToEnqueue.push({
            codigoProduto: s.codigo,
            descricao: s.descricao,
            quantidade: sel.qty,
            unidade: 'un',
            quantidadeKg: sKg,
            origemDemanda: 'aproveitamento_batelada',
            baseCodigo: s.base_codigo || product.base_codigo,
            baseNome: s.base || product.base,
            observacoes: batchGroupTag,
          });
        }
      });

      await onEnqueueBatch(itemsToEnqueue);
      onClose();
    } catch (err) {
      console.error('Erro ao enviar Ordem de Produção para a fila:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const faltantes = Array.isArray(insumosStatus?.ingredients)
    ? insumosStatus.ingredients.filter((ing: any) => ing.is_missing)
    : [];

  return (
    <Drawer
      isOpen={true}
      onClose={onClose}
      size="lg"
      title="Aproveitamento de batelada e suprimentos"
      subtitle={`${product.codigo} — ${product.descricao}`}
      loading={loading}
      loadingText="Verificando estoque de insumos e formulação…"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={loading}
            onClick={handleConfirmEnqueue}
            icon={<Plus size={14} />}
          >
            Enviar para a Fila
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Disponibilidade de Insumos */}
        <div className="rounded-xl border border-zinc-200 p-3 bg-zinc-50">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span className="font-bold text-zinc-800 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
              <Package size={14} />
              Disponibilidade de insumos
            </span>
            {insumosStatus?.all_in_stock ? (
              <StatusBadge variante="sucesso">
                <CheckCircle2 size={12} />
                Todos em estoque
              </StatusBadge>
            ) : (
              <StatusBadge variante="alerta">
                <AlertTriangle size={12} />
                Falta {insumosStatus?.missing_count || 0} insumo(s)
              </StatusBadge>
            )}
          </div>

          {insumosStatus?.ingredients && insumosStatus.ingredients.length > 0 ? (
            faltantes.length > 0 ? (
              <div className="space-y-1.5 mt-2">
                {faltantes.slice(0, 5).map((ing: any) => (
                  <div
                    key={ing.ingredient_code}
                    className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-white border border-zinc-200"
                  >
                    <div className="min-w-0">
                      <span className="font-mono text-zinc-700 font-bold mr-1.5">{ing.ingredient_code}</span>
                      <span className="text-zinc-900">{ing.description}</span>
                      <div className="text-[11px] text-zinc-600 mt-0.5">
                        Estoque: <span className="font-mono">{Number(ing.current_stock ?? 0).toFixed(1)}</span> {ing.unit} |{' '}
                        Necessário: <span className="font-mono">{Number(ing.total_required ?? 0).toFixed(1)}</span> {ing.unit}
                      </div>
                    </div>
                    {ing.next_delivery_date ? (
                      <StatusBadge variante="neutro">
                        <Truck size={12} />
                        Previsão: {formatarDataBR(ing.next_delivery_date)}
                      </StatusBadge>
                    ) : (
                      <StatusBadge variante="erro">Sem pedido em trânsito</StatusBadge>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <BannerAviso
                variante="sucesso"
                mensagem={`Insumos e embalagens disponíveis para ${primaryQty.toLocaleString('pt-BR')} unidades (${primaryKgOuNull == null ? 'sem peso na descrição' : `${Math.round(primaryKg)} kg`}).`}
              />
            )
          ) : (
            <EmptyState titulo="Sem formulação cadastrada" />
          )}
        </div>

        {/* Mesma Formulação */}
        <div className="rounded-xl border border-zinc-200 p-3 bg-white">
          <div className="mb-2">
            <h4 className="font-bold text-zinc-900 text-xs">
              Aproveitamento com itens da mesma fórmula
            </h4>
            <p className="text-[11px] text-zinc-600 mt-0.5">
              Produza na mesma massa base para otimizar tempo de preparo e reator.
            </p>
          </div>

          <div className="p-2.5 rounded-lg bg-zinc-100 border border-zinc-300 flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-4 h-4 rounded bg-zinc-900 text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                ✓
              </span>
              <div className="min-w-0">
                <span className="font-mono font-bold text-zinc-900 mr-2">{product.codigo}</span>
                <span className="font-medium text-zinc-800">{product.descricao}</span>
              </div>
            </div>
            <div className="text-right shrink-0">
              <span className="font-mono font-bold text-zinc-900">{primaryQty.toLocaleString('pt-BR')} un</span>
              <span className="text-zinc-600 ml-1.5 font-mono">
                ({primaryKgOuNull == null ? 'sem peso' : `~${Math.round(primaryKg)} kg`})
              </span>
            </div>
          </div>

          {siblings.length === 0 ? (
            <EmptyState titulo="Sem itens da mesma fórmula" />
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {siblings.map((sib) => {
                const sel = selectedSiblings[sib.codigo];
                const isSelected = Boolean(sel?.selected);
                const sibKgOuNull = unidadesParaKg(sel?.qty || 100, sib, ehBaseProduto(sib));
                const sibKg = sibKgOuNull ?? 0;

                return (
                  <div
                    key={sib.codigo}
                    onClick={() => handleToggleSibling(sib.codigo)}
                    className={`p-2 rounded-lg border transition-all flex flex-wrap items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? 'bg-zinc-50 border-zinc-900 shadow-xs'
                        : 'bg-white border-zinc-200 hover:border-zinc-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {}}
                        className="rounded border-zinc-300 text-zinc-900 focus:ring-0 cursor-pointer"
                      />
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-zinc-900 text-xs">
                          {sib.codigo}
                          <span className="ml-2 font-sans font-normal text-zinc-700">{sib.descricao}</span>
                        </div>
                        {sib.base && <span className="text-[11px] text-zinc-600">Base: {sib.base}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="number"
                        min="1"
                        value={sel?.qty || 100}
                        onChange={(e) => handleQtyChange(sib.codigo, parseInt(e.target.value, 10) || 0)}
                        className="w-20 px-2 py-1 text-right text-base md:text-xs font-mono font-bold border border-zinc-300 rounded bg-white text-zinc-900"
                      />
                      <span className="text-zinc-600 font-mono text-[11px]">un</span>
                      <span className="text-zinc-500 font-mono text-[11px] w-16 text-right">
                        ({sibKgOuNull == null ? 'sem peso' : `~${Math.round(sibKg)} kg`})
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Resumo em faixa única (sem cards KPI no topo) */}
        <div className="p-3 bg-zinc-900 text-white rounded-xl flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300 block">
              Volume total previsto
            </span>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-base font-bold font-mono">{Math.round(totalSelectedKg)} kg</span>
              <span className="text-xs text-zinc-300 font-mono">({totalSelectedUnits.toLocaleString('pt-BR')} unidades)</span>
            </div>
          </div>

          <div className="text-right text-xs text-zinc-300">
            <span>Reator sugerido: </span>
            <span className="font-bold text-white">
              {totalSelectedKg <= 40 ? 'R-40 / Bombona' : totalSelectedKg <= 200 ? 'R-200' : totalSelectedKg <= 500 ? 'R-500' : 'R-1000'}
            </span>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
