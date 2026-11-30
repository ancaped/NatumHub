import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Drawer from '../../../geral/components/ui/Drawer';
import { apiFetch } from '../../../geral/lib/http';
import { useAviso } from '../../../geral/components/ui/Aviso';
import { usePreviaServidor } from '../../../producao/lib/usePreviaServidor';
import { formatSalesCurrency } from '../lib/salesStatusUi';

interface ClienteLookup {
  codigo: string;
  nome: string;
  perfil?: string;
}

interface ProdutoLookup {
  codigo: string;
  descricao: string;
  estoque?: number;
}

interface ItemLinha {
  codigo: string;
  quantidade: string;
  preco: string;
}

interface NovoPedidoDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function NovoPedidoDrawer({ isOpen, onClose, onCreated }: NovoPedidoDrawerProps) {
  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);

  const [clientes, setClientes] = useState<ClienteLookup[]>([]);
  const [produtos, setProdutos] = useState<ProdutoLookup[]>([]);
  const [clienteCodigo, setClienteCodigo] = useState('');
  const [nomeCliente, setNomeCliente] = useState('');
  const [previsao, setPrevisao] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [observacoes, setObservacoes] = useState('');
  const [enviarSeparacao, setEnviarSeparacao] = useState(false);
  const [itens, setItens] = useState<ItemLinha[]>([
    { codigo: '', quantidade: '1', preco: '0' },
  ]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const loadLookups = async () => {
      try {
        const [cliRes, prodRes] = await Promise.all([
          apiFetch('/vendas/clientes'),
          apiFetch('/products?limit=2000'),
        ]);
        if (!active) return;
        if (cliRes.ok) {
          const cData = await cliRes.json();
          const list = Array.isArray(cData) ? cData : cData?.items ?? [];
          setClientes(
            list.map((c: any) => ({
              codigo: String(c.codigo ?? c.n_codigo ?? ''),
              nome: String(c.nome ?? c.c_nome ?? ''),
              perfil: c.perfil,
            })),
          );
        }
        if (prodRes.ok) {
          const pData = await prodRes.json();
          const list = pData?.items ?? (Array.isArray(pData) ? pData : []);
          setProdutos(
            list.map((p: any) => ({
              codigo: String(p.codigo ?? ''),
              descricao: String(p.descricao ?? ''),
              estoque: typeof p.estoque === 'number' ? p.estoque : Number(p.estoque ?? 0),
            })),
          );
        }
      } catch (e) {
        console.error(e);
      }
    };
    loadLookups();
    return () => {
      active = false;
    };
  }, [isOpen]);

  const prodPorCodigo = useMemo(() => {
    const map = new Map<string, ProdutoLookup>();
    for (const p of produtos) map.set(p.codigo.trim(), p);
    return map;
  }, [produtos]);

  const valorTotal = useMemo(
    () =>
      itens.reduce((acc, it) => {
        const q = Math.max(0, Number(it.quantidade) || 0);
        const p = Math.max(0, Number(it.preco) || 0);
        return acc + q * p;
      }, 0),
    [itens],
  );

  const atualizarItem = (idx: number, patch: Partial<ItemLinha>) => {
    setItens((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const removerItem = (idx: number) => {
    setItens((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const itensValidos = itens
      .map((it) => ({
        codigo: it.codigo.trim(),
        quantidade: Math.round(Number(it.quantidade) || 0),
        preco: Number(it.preco) || 0,
      }))
      .filter((it) => it.codigo && it.quantidade > 0);

    if (itensValidos.length === 0) {
      avisar('Adicione ao menos um item com código e quantidade maior que zero.', 'erro');
      return;
    }
    if (!clienteCodigo.trim() && !nomeCliente.trim()) {
      avisar('Selecione um cliente cadastrado ou informe o nome do cliente.', 'erro');
      return;
    }

    void pedirPrevia({
      url: '/vendas/pedidos',
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clienteCodigo: clienteCodigo.trim() || null,
          nomeCliente: nomeCliente.trim() || null,
          previsao: previsao || null,
          observacoes: observacoes.trim() || null,
          enviarSeparacao,
          itens: itensValidos,
        }),
      },
      titulo: 'Criar pedido de venda no Nexus',
      confirmarRotulo: 'Confirmar pedido',
      linhas: (d) => {
        const res = d?.resultado ?? d ?? {};
        const rows: { titulo: string; detalhe: string }[] = [
          {
            titulo: 'Cliente e status inicial',
            detalhe: `${res.clienteNome || nomeCliente || clienteCodigo} · ${res.statusNexus === 'em_separacao' ? 'Em Separação' : 'Aberto'} · ${formatSalesCurrency(res.valorTotal ?? valorTotal)}`,
          },
        ];
        const lista = Array.isArray(res.itens) ? res.itens : [];
        for (const it of lista) {
          const falta = Number(it.faltaProducao ?? 0);
          rows.push({
            titulo: `${it.codigo} — ${it.descricao}`,
            detalhe:
              falta > 0
                ? `Solicitado ${it.solicitado} · Reserva ${it.reservadoAgora} · Falta p/ Produção: ${falta}`
                : `Solicitado ${it.solicitado} · Atendido integralmente em estoque (${it.reservadoAgora})`,
          });
        }
        return rows;
      },
      erroPadrao: 'Não foi possível criar o pedido.',
      aoConcluir: () => {
        avisar('Pedido criado no Nexus com sucesso.', 'sucesso');
        setClienteCodigo('');
        setNomeCliente('');
        setObservacoes('');
        setEnviarSeparacao(false);
        setItens([{ codigo: '', quantidade: '1', preco: '0' }]);
        onCreated();
        onClose();
      },
    });
  };

  return (
    <>
      <Drawer
        isOpen={isOpen}
        onClose={onClose}
        title="Novo pedido de venda"
        subtitle="Gera reserva imediata em estoque, falta para Produção e fila de separação."
        badge="Nexus"
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold text-zinc-600">
              Total estimado: {formatSalesCurrency(valorTotal)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="form-novo-pedido-nexus"
                className="px-4 py-2 rounded-lg bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 cursor-pointer"
              >
                Prévia do pedido
              </button>
            </div>
          </div>
        }
      >
        <form id="form-novo-pedido-nexus" onSubmit={handleSubmit} className="space-y-4 text-left">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-zinc-700 space-y-1">
              <span>Cliente cadastrado</span>
              <select
                value={clienteCodigo}
                onChange={(e) => {
                  const cod = e.target.value;
                  setClienteCodigo(cod);
                  const found = clientes.find((c) => c.codigo === cod);
                  if (found) setNomeCliente(found.nome);
                }}
                className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2 bg-white text-zinc-900"
              >
                <option value="">Selecionar ou informar abaixo…</option>
                {clientes.map((c) => (
                  <option key={c.codigo} value={c.codigo}>
                    {c.nome} ({c.codigo})
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-zinc-700 space-y-1">
              <span>Nome do cliente (opcional / avulso)</span>
              <input
                value={nomeCliente}
                onChange={(e) => setNomeCliente(e.target.value)}
                placeholder="Razão social ou consumidor final"
                className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2 text-zinc-900"
              />
            </label>

            <label className="block text-xs font-semibold text-zinc-700 space-y-1">
              <span>Previsão de entrega</span>
              <input
                type="date"
                value={previsao}
                onChange={(e) => setPrevisao(e.target.value)}
                className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2 text-zinc-900"
              />
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-700 pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={enviarSeparacao}
                onChange={(e) => setEnviarSeparacao(e.target.checked)}
                className="rounded border-zinc-300"
              />
              Enviar direto para Separação (Expedição)
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                Itens do pedido
              </span>
              <button
                type="button"
                onClick={() =>
                  setItens((prev) => [...prev, { codigo: '', quantidade: '1', preco: '0' }])
                }
                className="inline-flex items-center gap-1 text-xs font-bold text-zinc-800 hover:text-zinc-950 border border-zinc-200 rounded-lg px-2.5 py-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar item
              </button>
            </div>

            <datalist id="lista-produtos-novo-pedido">
              {produtos.map((p) => (
                <option key={p.codigo} value={p.codigo}>
                  {p.descricao} (Est: {Math.round(p.estoque ?? 0)})
                </option>
              ))}
            </datalist>

            <div className="space-y-2">
              {itens.map((it, idx) => {
                const prod = prodPorCodigo.get(it.codigo.trim());
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center border border-zinc-200 rounded-lg p-2.5 bg-zinc-50/50"
                  >
                    <div className="col-span-12 sm:col-span-6">
                      <input
                        list="lista-produtos-novo-pedido"
                        value={it.codigo}
                        onChange={(e) => atualizarItem(idx, { codigo: e.target.value })}
                        placeholder="Código do produto"
                        className="w-full text-xs font-mono border border-zinc-200 rounded-lg px-2.5 py-2 bg-white"
                      />
                      {prod && (
                        <div className="text-[11px] text-zinc-500 mt-0.5 truncate">
                          {prod.descricao} · Estoque: {Math.round(prod.estoque ?? 0)}
                        </div>
                      )}
                    </div>
                    <div className="col-span-5 sm:col-span-2">
                      <input
                        type="number"
                        min={1}
                        value={it.quantidade}
                        onChange={(e) => atualizarItem(idx, { quantidade: e.target.value })}
                        placeholder="Qtde"
                        className="w-full text-xs border border-zinc-200 rounded-lg px-2.5 py-2 bg-white text-right"
                      />
                    </div>
                    <div className="col-span-5 sm:col-span-3">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={it.preco}
                        onChange={(e) => atualizarItem(idx, { preco: e.target.value })}
                        placeholder="Preço un."
                        className="w-full text-xs border border-zinc-200 rounded-lg px-2.5 py-2 bg-white text-right"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => removerItem(idx)}
                        className="p-1.5 text-zinc-400 hover:text-rose-600 cursor-pointer"
                        title="Remover item"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <label className="block text-xs font-semibold text-zinc-700 space-y-1">
            <span>Observações</span>
            <textarea
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              rows={2}
              placeholder="Informações comerciais ou de entrega…"
              className="w-full text-sm border border-zinc-200 rounded-lg px-3 py-2 text-zinc-900"
            />
          </label>
        </form>
      </Drawer>
      {elementoPrevia}
      {aviso}
    </>
  );
}
