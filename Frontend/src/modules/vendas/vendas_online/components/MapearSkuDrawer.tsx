import React, { useEffect, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import Drawer from '../../../geral/components/ui/Drawer';
import { BotaoAcao } from '../../../geral/components/ui/ReportKit';
import { apiFetch } from '../../../geral/lib/http';
import type { KitComponente } from '../types';

export interface SkuParaMapear {
  skuTiny: string;
  idProdutoTiny: number | null;
  descricaoTiny: string | null;
  ehKit: boolean;
  codigoNexus: string | null;
  componentes: KitComponente[];
  observacao?: string | null;
}

interface ProdutoBusca {
  codigo: string;
  descricao: string;
  codigoBarras: string | null;
}

interface Props {
  sku: SkuParaMapear | null;
  onClose: () => void;
  onSalvar: (payload: {
    skuTiny: string;
    idProdutoTiny: number | null;
    ehKit: boolean;
    codigoNexus: string | null;
    componentes: Array<{ codigoNexus: string; quantidade: number }>;
    observacao: string | null;
  }) => void;
}

export function MapearSkuDrawer({ sku, onClose, onSalvar }: Props) {
  const [ehKit, setEhKit] = useState(false);
  const [codigoNexus, setCodigoNexus] = useState('');
  const [componentes, setComponentes] = useState<Array<{ codigoNexus: string; quantidade: number }>>([]);
  const [observacao, setObservacao] = useState('');
  const [buscaProd, setBuscaProd] = useState('');
  const [produtos, setProdutos] = useState<ProdutoBusca[]>([]);

  useEffect(() => {
    if (!sku) return;
    setEhKit(sku.ehKit);
    setCodigoNexus(sku.codigoNexus ?? '');
    setComponentes(
      sku.componentes.length > 0
        ? sku.componentes.map((c) => ({ codigoNexus: c.codigoNexus, quantidade: c.quantidade }))
        : [],
    );
    setObservacao(sku.observacao ?? '');
    setBuscaProd('');
  }, [sku]);

  useEffect(() => {
    if (!sku) return;
    const t = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ search: buscaProd.trim() });
        const res = await apiFetch(`/vendas/online/produtos-nexus?${qs.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setProdutos(data?.produtos ?? []);
        }
      } catch {
        // silencioso na busca
      }
    }, 250);
    return () => clearTimeout(t);
  }, [buscaProd, sku]);

  if (!sku) return null;

  const adicionarComponente = (codigo: string) => {
    setComponentes((prev) => {
      if (prev.some((c) => c.codigoNexus === codigo)) return prev;
      return [...prev, { codigoNexus: codigo, quantidade: 1 }];
    });
  };

  const podeSalvar = ehKit
    ? componentes.length > 0 && componentes.every((c) => c.codigoNexus.trim() && c.quantidade > 0)
    : codigoNexus.trim().length > 0;

  return (
    <Drawer
      isOpen={Boolean(sku)}
      onClose={onClose}
      title={`De/para SKU ${sku.skuTiny}`}
      subtitle={sku.descricaoTiny || (sku.idProdutoTiny ? `ID Tiny ${sku.idProdutoTiny}` : 'Vínculo local Nexus')}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <BotaoAcao onClick={onClose}>Cancelar</BotaoAcao>
          <BotaoAcao
            primario
            disabled={!podeSalvar}
            onClick={() =>
              onSalvar({
                skuTiny: sku.skuTiny,
                idProdutoTiny: sku.idProdutoTiny,
                ehKit,
                codigoNexus: ehKit ? null : codigoNexus.trim(),
                componentes: ehKit ? componentes : [],
                observacao: observacao.trim() || null,
              })
            }
          >
            Pré-visualizar vínculo
          </BotaoAcao>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`tab-btn max-sm:min-h-[44px] ${!ehKit ? 'active' : ''}`}
            style={{ padding: '6px 12px', fontWeight: 700 }}
            onClick={() => setEhKit(false)}
          >
            Produto simples (1:1)
          </button>
          <button
            type="button"
            className={`tab-btn max-sm:min-h-[44px] ${ehKit ? 'active' : ''}`}
            style={{ padding: '6px 12px', fontWeight: 700 }}
            onClick={() => setEhKit(true)}
          >
            Kit (explodir em componentes)
          </button>
        </div>

        {!ehKit ? (
          <div className="space-y-1.5">
            <label className="block font-semibold text-zinc-700">Código Nexus</label>
            <input
              type="text"
              className="search-input w-full"
              style={{ paddingLeft: 10 }}
              placeholder="Ex.: 2.13.063"
              value={codigoNexus}
              onChange={(e) => setCodigoNexus(e.target.value)}
            />
          </div>
        ) : (
          <div className="space-y-2">
            <div className="font-semibold text-zinc-700">Componentes Nexus do kit</div>
            {componentes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-300 p-3 text-zinc-500">
                Selecione abaixo os produtos Nexus que compõem este kit.
              </div>
            ) : (
              <div className="space-y-2">
                {componentes.map((comp, idx) => (
                  <div
                    key={comp.codigoNexus}
                    className="flex items-center gap-2 rounded-lg border border-zinc-200 p-2"
                  >
                    <code className="font-semibold text-zinc-900 flex-1">{comp.codigoNexus}</code>
                    <input
                      type="number"
                      min={0.01}
                      step={1}
                      className="search-input w-24"
                      style={{ paddingLeft: 8 }}
                      value={comp.quantidade}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 0;
                        setComponentes((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, quantidade: val } : item)),
                        );
                      }}
                    />
                    <button
                      type="button"
                      className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-zinc-500 hover:text-red-600 cursor-pointer"
                      title="Remover componente"
                      onClick={() =>
                        setComponentes((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="space-y-2">
          <div className="font-semibold text-zinc-700">Buscar produto no catálogo Nexus</div>
          <div className="search-input-wrapper">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              className="search-input"
              placeholder="Código, descrição ou código sem pontos..."
              value={buscaProd}
              onChange={(e) => setBuscaProd(e.target.value)}
            />
          </div>
          <div className="max-h-52 overflow-y-auto rounded-lg border border-zinc-200 divide-y divide-zinc-100">
            {produtos.length === 0 ? (
              <div className="p-3 text-zinc-500">Nenhum produto encontrado.</div>
            ) : (
              produtos.map((p) => (
                <button
                  key={p.codigo}
                  type="button"
                  onClick={() => (ehKit ? adicionarComponente(p.codigo) : setCodigoNexus(p.codigo))}
                  className="w-full text-left px-3 py-2 hover:bg-zinc-50 flex items-center justify-between gap-2 min-h-[44px] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900">{p.codigo}</div>
                    <div className="text-zinc-500 truncate">{p.descricao}</div>
                  </div>
                  <Plus size={14} className="text-zinc-500 shrink-0" />
                </button>
              ))
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block font-semibold text-zinc-700">Observação (opcional)</label>
          <input
            type="text"
            className="search-input w-full"
            style={{ paddingLeft: 10 }}
            placeholder="Ex.: Kit promocional Hair Extrattus"
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
          />
        </div>
      </div>
    </Drawer>
  );
}
