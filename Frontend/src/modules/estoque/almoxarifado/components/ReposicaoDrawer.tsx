import React, { useMemo, useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { BannerAviso, Button, Drawer, EmptyState, StatusBadge } from '../../../geral/components/ui';
import type { TipoAviso } from '../../../geral/components/ui';
import { usePreviaServidor } from '../../../producao/lib/usePreviaServidor';
import type { AlmoxOpsItem } from '../../ops/types';

interface ReposicaoDrawerProps {
  items: AlmoxOpsItem[];
  familyLabelMap: Record<string, string>;
  incluirZeradosInicial?: boolean;
  onClose: () => void;
  onConcluido: (mensagem: string) => Promise<void> | void;
}

function sugerirQuantidade(it: AlmoxOpsItem): number {
  const base = it.idealQty > 0 ? it.idealQty : Math.max(it.minQty * 2, 1);
  return Math.max(1, Number((base - Math.max(0, it.qtyOnHand)).toFixed(3)));
}

export function ReposicaoDrawer({
  items,
  familyLabelMap,
  incluirZeradosInicial = false,
  onClose,
  onConcluido,
}: ReposicaoDrawerProps) {
  const [incluirZerados, setIncluirZerados] = useState(incluirZeradosInicial);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const candidatos = useMemo(() => {
    return items
      .filter((it) => it.belowMin || (incluirZerados && it.qtyOnHand <= 0))
      .sort((a, b) => Number(b.belowMin) - Number(a.belowMin) || (a.description || a.code).localeCompare(b.description || b.code));
  }, [items, incluirZerados]);

  const [selecionados, setSelecionados] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const it of items) {
      if (it.belowMin || (incluirZeradosInicial && it.qtyOnHand <= 0)) {
        init[it.code] = true;
      }
    }
    return init;
  });

  const [quantidades, setQuantidades] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of items) {
      init[it.code] = String(sugerirQuantidade(it));
    }
    return init;
  });

  const { pedir: pedirPrevia, elemento: previaElemento } = usePreviaServidor(
    (msg, t: TipoAviso = 'erro') => {
      if (t === 'erro') setErro(msg);
    },
  );

  const marcados = candidatos.filter((it) => selecionados[it.code]);

  const alternarTodos = (valor: boolean) => {
    const next: Record<string, boolean> = { ...selecionados };
    for (const it of candidatos) next[it.code] = valor;
    setSelecionados(next);
  };

  const gerarSolicitacao = async () => {
    const linhasValidas = marcados
      .map((it) => ({
        item: it,
        qtyRequested: Number((quantidades[it.code] || '0').replace(',', '.')),
      }))
      .filter((l) => Number.isFinite(l.qtyRequested) && l.qtyRequested > 0);

    if (linhasValidas.length === 0) {
      setErro('Selecione ao menos um item com quantidade maior que zero.');
      return;
    }

    setErro(null);
    setBusy(true);
    try {
      await pedirPrevia({
        url: '/almox/demands',
        init: {
          method: 'POST',
          body: JSON.stringify({
            title: `Reposição de almoxarifado (${linhasValidas.length} ${linhasValidas.length === 1 ? 'item' : 'itens'})`,
            origin: 'reposicao',
            items: linhasValidas.map((l) => ({
              itemCode: l.item.code,
              qtyRequested: l.qtyRequested,
            })),
          }),
        },
        titulo: 'Gerar solicitação de compra',
        confirmarRotulo: 'Gerar solicitação',
        linhas: () =>
          linhasValidas.slice(0, 8).map((l) => ({
            titulo: l.item.description || l.item.code,
            detalhe: `${l.qtyRequested} ${l.item.unit} (atual: ${l.item.qtyOnHand})`,
          })),
        avisos: () =>
          linhasValidas.length > 8 ? [`Mais ${linhasValidas.length - 8} itens incluídos nesta solicitação.`] : [],
        erroPadrao: 'Não foi possível gerar a solicitação de compra.',
        aoConcluir: async () => {
          await onConcluido(`Solicitação de reposição gerada para ${linhasValidas.length} ${linhasValidas.length === 1 ? 'item' : 'itens'}.`);
          onClose();
        },
      });
    } catch (err: unknown) {
      setErro(err instanceof Error ? err.message : 'Não foi possível gerar a solicitação.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Drawer
        isOpen
        onClose={onClose}
        title="Revisar reposição"
        subtitle="Ajuste os itens e quantidades antes de enviar a solicitação para Compras."
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="text-xs text-zinc-600 font-medium">
              {marcados.length} {marcados.length === 1 ? 'item selecionado' : 'itens selecionados'}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose} disabled={busy}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                onClick={() => void gerarSolicitacao()}
                loading={busy}
                disabled={marcados.length === 0}
                icon={<ShoppingCart className="h-3.5 w-3.5" />}
              >
                Solicitar compra ({marcados.length})
              </Button>
            </div>
          </div>
        }
      >
        <div className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer min-h-9">
              <input
                type="checkbox"
                checked={incluirZerados}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIncluirZerados(checked);
                  if (checked) {
                    setSelecionados((prev) => {
                      const next = { ...prev };
                      for (const it of items) {
                        if (it.qtyOnHand <= 0 && next[it.code] === undefined) next[it.code] = true;
                      }
                      return next;
                    });
                  }
                }}
                className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
              />
              Incluir itens zerados mesmo sem mínimo cadastrado
            </label>
            {candidatos.length > 0 && (
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => alternarTodos(true)}>
                  Marcar todos
                </Button>
                <Button variant="ghost" size="sm" onClick={() => alternarTodos(false)}>
                  Desmarcar
                </Button>
              </div>
            )}
          </div>

          {erro && <BannerAviso variante="erro" mensagem={erro} />}

          {candidatos.length === 0 ? (
            <EmptyState
              titulo="Nenhum item precisando de reposição"
              descricao="Todos os itens desta família estão acima do estoque mínimo configurado."
            />
          ) : (
            <div className="space-y-2">
              {candidatos.map((it) => {
                const checked = Boolean(selecionados[it.code]);
                return (
                  <div
                    key={it.code}
                    className={`rounded-xl border p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 transition-colors ${
                      checked ? 'border-zinc-300 bg-white' : 'border-zinc-200 bg-zinc-50/70 opacity-75'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setSelecionados((prev) => ({ ...prev, [it.code]: e.target.checked }))}
                        className="mt-1 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-zinc-900">{it.description}</span>
                          {it.belowMin ? (
                            <StatusBadge variante="alerta">Abaixo do mínimo</StatusBadge>
                          ) : (
                            <StatusBadge variante="erro">Zerado</StatusBadge>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 mt-0.5">
                          {it.code} · {familyLabelMap[it.section] || it.section} · Saldo: <strong>{it.qtyOnHand} {it.unit}</strong>
                          {' '}· Mín/Ideal: {it.minQty}/{it.idealQty}
                        </p>
                      </div>
                    </label>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-zinc-500">Pedir:</span>
                      <input
                        type="number"
                        step="any"
                        min="1"
                        disabled={!checked}
                        value={quantidades[it.code] ?? '1'}
                        onChange={(e) => setQuantidades((prev) => ({ ...prev, [it.code]: e.target.value }))}
                        className="w-20 px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white text-xs font-bold text-right text-zinc-900 disabled:bg-zinc-100"
                      />
                      <span className="text-xs text-zinc-500 w-7">{it.unit}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Drawer>
      {previaElemento}
    </>
  );
}
