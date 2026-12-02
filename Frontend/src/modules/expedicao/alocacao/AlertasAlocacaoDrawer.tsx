import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, MapPin, RefreshCw, Search } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { StatusBadge } from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import { buscarAlertasAlocacao } from './api';
import type { AlertaAlocacaoItem, AlertasAlocacaoResponse } from './types';

interface AlertasAlocacaoDrawerProps {
  open: boolean;
  estruturaId: string;
  onClose: () => void;
  onAbrirPosicaoId: (posicaoId: string) => void;
  onAbrirProdutoCodigo: (codigo: string) => void;
  onIrParaCaixas: () => void;
  onIrParaGalpoes: () => void;
  avisar: (msg: string, tipo?: TipoAviso) => void;
}

const ROTULOS_TIPO: Record<string, string> = {
  vao_sem_estoque: 'Vão s/ estoque',
  caixa_incompleta: 'Caixa incompleta',
  produto_sem_caixa: 'Prod. s/ caixa',
  caixa_erp_nao_cadastrada: 'Caixa ERP n/ cad.',
  amarracao_nao_aplicada: 'Amarração n/ aplic.',
  op_sem_endereco: 'OP s/ endereço',
  linha_sem_estrutura: 'Linha s/ estrutura',
  op_falta_espaco: 'OP falta espaço',
  lote_fora_fefo: 'Violação FEFO',
  altura_nao_medida: 'Altura n/ medida',
};

export function AlertasAlocacaoDrawer({
  open,
  estruturaId,
  onClose,
  onAbrirPosicaoId,
  onAbrirProdutoCodigo,
  onIrParaCaixas,
  onIrParaGalpoes,
  avisar,
}: AlertasAlocacaoDrawerProps) {
  const [dados, setDados] = useState<AlertasAlocacaoResponse | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [tipoFiltro, setTipoFiltro] = useState<string>('TODOS');
  const [sevFiltro, setSevFiltro] = useState<'TODAS' | 'critico' | 'aviso'>('TODAS');
  const [busca, setBusca] = useState('');

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const res = await buscarAlertasAlocacao({
        estruturaId: estruturaId || 'TODAS',
      });
      setDados(res);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao carregar central de alertas.', 'erro');
    } finally {
      setCarregando(false);
    }
  }, [estruturaId, avisar]);

  useEffect(() => {
    if (!open) return;
    void carregar();
  }, [open, carregar]);

  const itensFiltrados = useMemo(() => {
    if (!dados) return [];
    const q = busca.trim().toLowerCase();
    return dados.itens.filter((it) => {
      if (tipoFiltro !== 'TODOS' && it.tipo !== tipoFiltro) return false;
      if (sevFiltro !== 'TODAS' && it.severidade !== sevFiltro) return false;
      if (!q) return true;
      return (
        it.titulo.toLowerCase().includes(q) ||
        it.detalhe.toLowerCase().includes(q) ||
        (it.produtoCodigo ?? '').toLowerCase().includes(q) ||
        (it.posicaoCodigo ?? '').toLowerCase().includes(q) ||
        (it.estruturaNome ?? '').toLowerCase().includes(q) ||
        (it.lote ?? '').toLowerCase().includes(q)
      );
    });
  }, [dados, tipoFiltro, sevFiltro, busca]);

  if (!open) return null;

  const resumo = dados?.resumo;
  const chipsTipo = resumo
    ? [
        { id: 'op_sem_endereco', qtd: resumo.opSemEndereco },
        { id: 'lote_fora_fefo', qtd: resumo.loteForaFefo },
        { id: 'linha_sem_estrutura', qtd: resumo.linhaSemEstrutura },
        { id: 'produto_sem_caixa', qtd: resumo.produtoSemCaixa },
        { id: 'caixa_erp_nao_cadastrada', qtd: resumo.caixaErpNaoCadastrada },
        { id: 'caixa_incompleta', qtd: resumo.caixaIncompleta },
        { id: 'op_falta_espaco', qtd: resumo.opFaltaEspaco },
        { id: 'vao_sem_estoque', qtd: resumo.vaoSemEstoque },
        { id: 'amarracao_nao_aplicada', qtd: resumo.amarracaoNaoAplicada },
        { id: 'altura_nao_medida', qtd: resumo.alturaNaoMedida },
      ]
    : [];

  const acaoAlerta = (it: AlertaAlocacaoItem) => {
    if (it.posicaoId) {
      return (
        <button
          type="button"
          onClick={() => {
            onClose();
            onAbrirPosicaoId(it.posicaoId!);
          }}
          className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
        >
          <MapPin className="h-3 w-3" />
          Abrir {it.posicaoCodigo ?? 'vão'}
        </button>
      );
    }
    if (
      it.tipo === 'caixa_incompleta' ||
      it.tipo === 'produto_sem_caixa' ||
      it.tipo === 'caixa_erp_nao_cadastrada'
    ) {
      return (
        <button
          type="button"
          onClick={() => {
            onClose();
            onIrParaCaixas();
          }}
          className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold cursor-pointer"
        >
          Ir para Caixas
        </button>
      );
    }
    if (it.tipo === 'linha_sem_estrutura') {
      return (
        <button
          type="button"
          onClick={() => {
            onClose();
            onIrParaGalpoes();
          }}
          className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold cursor-pointer"
        >
          Ir para Galpões
        </button>
      );
    }
    return null;
  };

  const podeAbrirProduto = (it: AlertaAlocacaoItem) =>
    Boolean(it.produtoCodigo) && it.tipo !== 'caixa_erp_nao_cadastrada';

  return (
    <Drawer
      isOpen={open}
      onClose={onClose}
      size="lg"
      title="Central de Alertas da Alocação"
      subtitle={
        estruturaId && estruturaId !== 'TODAS'
          ? 'Alertas da prateleira selecionada + pendências globais de caixas, OPs e linhas'
          : 'Visão consolidada de todas as estruturas, caixas, OPs e lotes FEFO'
      }
      badge={
        resumo ? (
          <StatusBadge variante={resumo.total > 0 ? 'aguardando' : 'saudavel'}>
            {resumo.total} alerta{resumo.total === 1 ? '' : 's'}
          </StatusBadge>
        ) : undefined
      }
      headerActions={
        <button
          type="button"
          onClick={() => void carregar()}
          disabled={carregando}
          className="px-2.5 py-1.5 min-h-[36px] rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${carregando ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      }
    >
      <div className="p-4 sm:p-5 space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Filtrar por código, vão, caixa, lote ou descrição..."
              className="w-full pl-8 pr-3 py-2 border border-zinc-200 rounded-xl bg-white text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: 'TODAS', label: 'Todas' },
                { id: 'critico', label: 'Críticos' },
                { id: 'aviso', label: 'Avisos' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSevFiltro(s.id)}
                className={`px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border font-semibold cursor-pointer ${
                  sevFiltro === s.id
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {resumo && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setTipoFiltro('TODOS')}
              className={`px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[40px] rounded-lg border font-semibold cursor-pointer ${
                tipoFiltro === 'TODOS'
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              Todos ({resumo.total})
            </button>
            {chipsTipo
              .filter((c) => c.qtd > 0 || tipoFiltro === c.id)
              .map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setTipoFiltro(c.id)}
                  className={`px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[40px] rounded-lg border font-semibold cursor-pointer ${
                    tipoFiltro === c.id
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  {ROTULOS_TIPO[c.id] ?? c.id} ({c.qtd})
                </button>
              ))}
          </div>
        )}

        {carregando && !dados ? (
          <div className="p-8 text-center text-zinc-500">Verificando alertas operacionais...</div>
        ) : itensFiltrados.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-center text-zinc-500">
            Nenhum alerta encontrado para os filtros atuais.
          </div>
        ) : (
          <div className="space-y-2">
            {itensFiltrados.slice(0, 200).map((it, idx) => (
              <div
                key={`${it.tipo}-${it.posicaoId ?? it.produtoCodigo ?? it.lote ?? idx}`}
                className="rounded-xl border border-zinc-200 bg-white p-3 space-y-1.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge variante={it.severidade === 'critico' ? 'critico' : 'aguardando'}>
                        {ROTULOS_TIPO[it.tipo] ?? it.tipo}
                      </StatusBadge>
                      {it.estruturaNome && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-semibold text-[10px]">
                          {it.estruturaNome}
                        </span>
                      )}
                      {it.posicaoCodigo && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-100 font-mono font-bold text-zinc-800 text-[10px]">
                          {it.posicaoCodigo}
                        </span>
                      )}
                      {it.lote && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-100 font-mono text-zinc-700 text-[10px]">
                          OP/Lote #{it.lote}
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-zinc-900 flex items-start gap-1.5">
                      <AlertTriangle
                        className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                          it.severidade === 'critico' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      <span>{it.titulo}</span>
                    </div>
                    <p className="text-zinc-600">{it.detalhe}</p>
                    {it.sugestao && (
                      <p className="text-[11px] text-zinc-500">Sugestão: {it.sugestao}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {podeAbrirProduto(it) && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onAbrirProdutoCodigo(it.produtoCodigo!);
                        }}
                        className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 font-mono font-semibold text-zinc-700 cursor-pointer"
                      >
                        {it.produtoCodigo}
                      </button>
                    )}
                    {acaoAlerta(it)}
                  </div>
                </div>
              </div>
            ))}
            {itensFiltrados.length > 200 && (
              <div className="text-center text-[11px] text-zinc-500 py-2">
                Exibindo 200 de {itensFiltrados.length} alertas; refine usando a busca ou os filtros acima.
              </div>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
