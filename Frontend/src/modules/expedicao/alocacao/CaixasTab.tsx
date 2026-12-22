import React, { useMemo, useState } from 'react';
import { Box, CheckCircle2, Eye, FileText, Plus, Search, Wrench } from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import {
  BotaoAcao,
  FiltroSelect,
  ReportTabs,
  StatusBadge,
  TabelaPainel,
} from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import type { PedidoPrevia } from '../../producao/lib/usePreviaServidor';
import {
  agruparLinhas,
  prefixosDaLinha,
  rotuloLinha,
  type LinhaBase,
} from '../../geral/lib/linhas';
import { salvarCaixa, salvarVinculoProdutoCaixa } from './api';
import { DesenhoCaixaIsometrico, DesenhoPlantaPalete } from './DesenhoPaleteSvg';
import { calcularPaletizacao, type PadraoPaletizacao } from './paletizacao';
import type { Caixa, InsumoCaixaErpNaoVinculado, ProdutoDimensao } from './types';
import { numFinito, parseFloatSafe, parseIntSafe, rotuloSituacaoAlocacao } from './utils';

interface CaixasTabProps {
  caixas: Caixa[];
  produtos: ProdutoDimensao[];
  linhasConfigs: LinhaBase[];
  insumosCaixaErp: InsumoCaixaErpNaoVinculado[];
  canEdit: boolean;
  onSaved: () => Promise<void>;
  onAbrirProduto: (p: ProdutoDimensao) => void;
  onAbrirFichaProduto?: (codigo: string) => void;
  avisar: (msg: string, tipo?: TipoAviso) => void;
  pedirPrevia: (p: PedidoPrevia) => Promise<void>;
}

export function CaixasTab({
  caixas,
  produtos,
  linhasConfigs,
  insumosCaixaErp,
  canEdit,
  onSaved,
  onAbrirProduto,
  onAbrirFichaProduto,
  avisar,
  pedirPrevia,
}: CaixasTabProps) {
  const [sub, setSub] = useState<'caixas' | 'conferencia' | 'erp_nao_cadastradas'>('caixas');

  // --- Drawer de Caixa ---
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editCxId, setEditCxId] = useState<string | null>(null);
  const [cxCod, setCxCod] = useState('');
  const [cxNome, setCxNome] = useState('');
  const [cxAlt, setCxAlt] = useState('22.5');
  const [cxComp, setCxComp] = useState('19.5');
  const [cxLarg, setCxLarg] = useState('14.7');
  const [cxEmp, setCxEmp] = useState('4');
  const [cxInsumo, setCxInsumo] = useState('');
  const [cxPodeGirar, setCxPodeGirar] = useState(true);
  const [cxPeso, setCxPeso] = useState('');
  const [padraoPreview, setPadraoPreview] = useState<PadraoPaletizacao>('amarracao');
  const [camadaPreview, setCamadaPreview] = useState<'impar' | 'par'>('impar');
  const [paleteLargCm, setPaleteLargCm] = useState(100);
  const [paleteCompCm, setPaleteCompCm] = useState(120);
  const [vaoAltCm, setVaoAltCm] = useState(74.1);
  const [salvandoCx, setSalvandoCx] = useState(false);

  // --- Conferência ERP + Lote ---
  const [buscaPend, setBuscaPend] = useState('');
  const [linhaPend, setLinhaPend] = useState('ALL');
  const [tipoPend, setTipoPend] = useState('ALL');
  const [escopoTipoProduto, setEscopoTipoProduto] = useState<'acabados_kits' | 'apoio'>('acabados_kits');
  const [mostrarTodasPend, setMostrarTodasPend] = useState(false);
  const [selecionados, setSelecionados] = useState<Set<string>>(() => new Set());
  const [loteCaixaId, setLoteCaixaId] = useState('KEEP');
  const [loteQtde, setLoteQtde] = useState('');
  const [caixaInline, setCaixaInline] = useState<Record<string, string>>({});
  const [qtdeInline, setQtdeInline] = useState<Record<string, string>>({});
  const [vincularInsumoCaixaId, setVincularInsumoCaixaId] = useState<Record<string, string>>({});
  const [salvandoInsumoCod, setSalvandoInsumoCod] = useState<string | null>(null);
  const [salvandoInlineCod, setSalvandoInlineCod] = useState<string | null>(null);

  const caixasErpNaoCadastradas = useMemo(
    () => insumosCaixaErp.filter((i) => !i.registradaNoNexus),
    [insumosCaixaErp],
  );
  const insumosSemVinculoProdutos = useMemo(
    () => insumosCaixaErp.filter((i) => i.qtdProdutos > 0),
    [insumosCaixaErp],
  );
  const caixasIncompletasCount = useMemo(
    () => caixas.filter((c) => c.cadastroIncompleto).length,
    [caixas],
  );

  const opcoesLinhasPend = useMemo(() => {
    const presentesSet = new Set(produtos.map((p) => p.linhaPrefix));
    const presentes = linhasConfigs.filter((c) =>
      prefixosDaLinha(linhasConfigs, c.linha_prefix).some((x) => presentesSet.has(x)),
    );
    const ordenadas = agruparLinhas(presentes).map((g) => g.linha.linha_prefix);
    const fora = Array.from(presentesSet)
      .filter((k) => !ordenadas.includes(k))
      .sort();
    return [...ordenadas, ...fora].map((prefix) => ({
      valor: prefix,
      rotulo:
        rotuloLinha(linhasConfigs, prefix) === prefix
          ? produtos.find((p) => p.linhaPrefix === prefix)?.nomeLinha ?? prefix
          : rotuloLinha(linhasConfigs, prefix),
    }));
  }, [produtos, linhasConfigs]);

  const todasPendencias = useMemo(
    () => produtos.filter((p) => p.situacaoAlocacao !== 'ok'),
    [produtos],
  );

  const contadoresEscopo = useMemo(() => {
    let acabadosKits = 0;
    let apoio = 0;
    for (const p of todasPendencias) {
      if (p.tipo === 'apoio') apoio += 1;
      else acabadosKits += 1;
    }
    return { acabadosKits, apoio };
  }, [todasPendencias]);

  const pendenciasFiltradas = useMemo(() => {
    const q = buscaPend.trim().toLowerCase();
    const prefixos =
      linhaPend === 'ALL' ? null : new Set(prefixosDaLinha(linhasConfigs, linhaPend));
    return todasPendencias.filter((p) => {
      if (escopoTipoProduto === 'apoio' && p.tipo !== 'apoio') return false;
      if (escopoTipoProduto === 'acabados_kits' && p.tipo === 'apoio') return false;
      if (prefixos && !prefixos.has(p.linhaPrefix)) return false;
      if (tipoPend !== 'ALL' && p.situacaoAlocacao !== tipoPend) return false;
      if (!q) return true;
      return (
        p.codigo.toLowerCase().includes(q) ||
        p.descricao.toLowerCase().includes(q) ||
        (p.insumoCaixaErp ?? '').toLowerCase().includes(q) ||
        (p.sugestaoCaixaCodigo ?? '').toLowerCase().includes(q)
      );
    });
  }, [todasPendencias, escopoTipoProduto, buscaPend, linhaPend, tipoPend, linhasConfigs]);

  const pendencias = useMemo(
    () => (mostrarTodasPend ? pendenciasFiltradas : pendenciasFiltradas.slice(0, 80)),
    [pendenciasFiltradas, mostrarTodasPend],
  );

  const pesoAutoPorCaixaId = useMemo(() => {
    const soma = new Map<string, { tot: number; n: number }>();
    for (const p of produtos) {
      if (
        !p.caixaId ||
        p.pesoCaixaEstimadoKg == null ||
        !Number.isFinite(p.pesoCaixaEstimadoKg) ||
        !(p.pesoCaixaEstimadoKg > 0)
      ) {
        continue;
      }
      const cur = soma.get(p.caixaId) ?? { tot: 0, n: 0 };
      soma.set(p.caixaId, { tot: cur.tot + p.pesoCaixaEstimadoKg, n: cur.n + 1 });
    }
    const out = new Map<string, number>();
    for (const [id, v] of soma.entries()) {
      out.set(id, Number((v.tot / v.n).toFixed(2)));
    }
    return out;
  }, [produtos]);

  const pesoAutoSelecionado = editCxId ? pesoAutoPorCaixaId.get(editCxId) ?? null : null;

  const paletizacaoPorCaixaId = useMemo(() => {
    const mapa = new Map<string, ReturnType<typeof calcularPaletizacao>>();
    for (const c of caixas) {
      mapa.set(c.id, calcularPaletizacao(c, 100, 120, 74.1));
    }
    return mapa;
  }, [caixas]);

  const paletizacaoLive = useMemo(() => {
    const pesoManual = cxPeso.trim() ? parseFloatSafe(cxPeso, 0, 0) : null;
    const pesoUsado =
      pesoManual != null && pesoManual > 0 ? pesoManual : pesoAutoSelecionado;
    const altVal = parseFloatSafe(cxAlt, 20);
    const compVal = parseFloatSafe(cxComp, 20);
    const largVal = parseFloatSafe(cxLarg, 15);
    return calcularPaletizacao(
      {
        alturaCm: altVal > 0 ? altVal : 20,
        comprimentoCm: compVal > 0 ? compVal : 20,
        larguraCm: largVal > 0 ? largVal : 15,
        empilhamentoMax: parseIntSafe(cxEmp, 4, 1),
        podeGirar: cxPodeGirar,
        pesoBrutoKg: pesoUsado,
      },
      paleteLargCm,
      paleteCompCm,
      vaoAltCm,
    );
  }, [cxAlt, cxComp, cxLarg, cxEmp, cxPodeGirar, cxPeso, pesoAutoSelecionado, paleteLargCm, paleteCompCm, vaoAltCm]);

  const layoutAtivo = useMemo(() => {
    if (padraoPreview === 'rotacionado') {
      return paletizacaoLive.rotacionado ?? paletizacaoLive.normal;
    }
    if (padraoPreview === 'amarracao') return paletizacaoLive.amarracao;
    return paletizacaoLive.normal;
  }, [paletizacaoLive, padraoPreview]);

  const abrirNovaCaixa = () => {
    setEditCxId(null);
    setCxCod('');
    setCxNome('');
    setCxAlt('22.5');
    setCxComp('19.5');
    setCxLarg('14.7');
    setCxEmp('4');
    setCxInsumo('');
    setCxPodeGirar(true);
    setCxPeso('');
    setPadraoPreview('amarracao');
    setCamadaPreview('impar');
    setDrawerOpen(true);
  };

  const abrirNovaCaixaComInsumo = (ins: InsumoCaixaErpNaoVinculado) => {
    setEditCxId(null);
    const suffix = ins.ingredientCode.split('.').pop() ?? ins.ingredientCode;
    setCxCod(suffix);
    setCxNome(ins.description || `Caixa ${ins.ingredientCode}`);
    setCxAlt(String(numFinito(ins.alturaCm) > 0 ? ins.alturaCm : 22.5));
    setCxComp(String(numFinito(ins.comprimentoCm) > 0 ? ins.comprimentoCm : 19.5));
    setCxLarg(String(numFinito(ins.larguraCm) > 0 ? ins.larguraCm : 14.7));
    setCxEmp('4');
    setCxInsumo(ins.ingredientCode);
    setCxPodeGirar(true);
    setCxPeso('');
    setPadraoPreview('amarracao');
    setCamadaPreview('impar');
    setDrawerOpen(true);
  };

  const aplicarSugestaoCaixaProduto = (p: ProdutoDimensao) => {
    if (!p.sugestaoCaixaId || !p.sugestaoCaixaCodigo) return;
    void pedirPrevia({
      url: `/expedicao/alocacao/produtos/${encodeURIComponent(p.codigo)}/caixa`,
      init: {
        method: 'PUT',
        body: JSON.stringify({
          caixaId: p.sugestaoCaixaId,
          qtdeCxManual: null,
          camadasOverride: p.camadasOverride,
          observacoes: null,
        }),
      },
      titulo: `Vincular sugestão ERP para ${p.codigo}`,
      confirmarRotulo: `Confirmar CX ${p.sugestaoCaixaCodigo}`,
      linhas: () => [
        {
          titulo: `${p.codigo} — ${p.descricao}`,
          detalhe: `Caixa sugerida: CX ${p.sugestaoCaixaCodigo}${p.sugestaoInsumoErp ? ` (Insumo ${p.sugestaoInsumoErp})` : ''}`,
        },
        {
          titulo: 'Motivo da sugestão (somente leitura até confirmar)',
          detalhe: p.motivoSugestaoCaixa || 'Detectada via composição/fórmula ERP',
        },
      ],
      erroPadrao: 'Erro ao vincular sugestão de caixa.',
      aoConcluir: async () => {
        avisar(`Caixa ${p.sugestaoCaixaCodigo} vinculada a ${p.codigo}.`, 'sucesso');
        await onSaved();
      },
    });
  };

  const abrirEditarCaixa = (c: Caixa) => {
    setEditCxId(c.id);
    setCxCod(c.codigo);
    setCxNome(c.nome);
    setCxAlt(String(c.alturaCm));
    setCxComp(String(c.comprimentoCm));
    setCxLarg(String(c.larguraCm));
    setCxEmp(String(c.empilhamentoMax));
    setCxInsumo(c.insumoErpCodigo ?? '');
    const gira = c.podeGirar !== false;
    setCxPodeGirar(gira);
    setCxPeso(c.pesoBrutoKg != null ? String(c.pesoBrutoKg) : '');
    const calc = calcularPaletizacao(
      { ...c, podeGirar: gira },
      paleteLargCm,
      paleteCompCm,
      vaoAltCm,
    );
    setPadraoPreview(calc.melhorPadrao);
    setCamadaPreview('impar');
    setDrawerOpen(true);
  };

  const gravarCaixa = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canEdit) return;
    setSalvandoCx(true);
    try {
      const pesoNum = cxPeso.trim() ? parseFloatSafe(cxPeso, 0, 0) : null;
      await salvarCaixa(
        editCxId,
        {
          codigo: cxCod.trim(),
          nome: cxNome.trim(),
          alturaCm: parseFloatSafe(cxAlt, 20, 0.1),
          comprimentoCm: parseFloatSafe(cxComp, 20, 0.1),
          larguraCm: parseFloatSafe(cxLarg, 15, 0.1),
          empilhamentoMax: parseIntSafe(cxEmp, 4, 1),
          insumoErpCodigo: cxInsumo.trim() || null,
          podeGirar: cxPodeGirar,
          pesoBrutoKg: pesoNum != null && pesoNum > 0 ? pesoNum : null,
          ativo: true,
          observacoes: null,
        },
        true,
      );
      avisar(`Caixa ${cxCod} salva.`, 'sucesso');
      setDrawerOpen(false);
      await onSaved();
    } catch (err) {
      avisar(err instanceof Error ? err.message : 'Erro ao salvar caixa.', 'erro');
    } finally {
      setSalvandoCx(false);
    }
  };

  const removerCaixa = (c: Caixa) => {
    void pedirPrevia({
      url: `/expedicao/alocacao/caixas/${encodeURIComponent(c.id)}`,
      init: { method: 'DELETE' },
      titulo: 'Excluir caixa de embarque',
      confirmarRotulo: 'Excluir caixa',
      pedirMotivo: true,
      linhas: () => [
        {
          titulo: `Caixa ${c.codigo} — ${c.nome}`,
          detalhe: `${c.alturaCm}×${c.comprimentoCm}×${c.larguraCm} cm`,
        },
      ],
      erroPadrao: 'Não foi possível excluir a caixa.',
      aoConcluir: async () => {
        avisar(`Caixa ${c.codigo} excluída.`, 'sucesso');
        await onSaved();
      },
    });
  };

  const vincularInsumoNaCaixa = async (ingCode: string) => {
    if (salvandoInsumoCod) return;
    const cxId = vincularInsumoCaixaId[ingCode];
    const cx = caixas.find((c) => c.id === cxId);
    if (!cx) {
      avisar('Selecione uma caixa para vincular o código ERP.', 'erro');
      return;
    }
    const listaAtual = (cx.insumoErpCodigo ?? '')
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!listaAtual.includes(ingCode)) listaAtual.push(ingCode);
    setSalvandoInsumoCod(ingCode);
    try {
      await salvarCaixa(
        cx.id,
        {
          codigo: cx.codigo,
          nome: cx.nome,
          alturaCm: cx.alturaCm,
          comprimentoCm: cx.comprimentoCm,
          larguraCm: cx.larguraCm,
          empilhamentoMax: cx.empilhamentoMax,
          insumoErpCodigo: listaAtual.join(', '),
          podeGirar: cx.podeGirar !== false,
          pesoBrutoKg: cx.pesoBrutoKg ?? null,
          ativo: cx.ativo,
          observacoes: cx.observacoes,
        },
        true,
      );
      avisar(`Insumo ${ingCode} vinculado à caixa ${cx.codigo}.`, 'sucesso');
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao vincular insumo ERP.', 'erro');
    } finally {
      setSalvandoInsumoCod(null);
    }
  };

  const salvarInlineProduto = async (p: ProdutoDimensao) => {
    if (salvandoInlineCod) return;
    const cid = caixaInline[p.codigo] ?? p.caixaId ?? '';
    const qRaw = qtdeInline[p.codigo];
    const qMan =
      qRaw !== undefined
        ? qRaw.trim()
          ? parseIntSafe(qRaw, 1, 1)
          : null
        : p.qtdeCxOrigem === 'manual' && p.qtdeCxEfetiva
          ? parseIntSafe(p.qtdeCxEfetiva, 1, 1)
          : null;
    setSalvandoInlineCod(p.codigo);
    try {
      await salvarVinculoProdutoCaixa(
        p.codigo,
        {
          caixaId: cid || null,
          qtdeCxManual: qMan,
          camadasOverride: p.camadasOverride,
          observacoes: null,
        },
        true,
      );
      avisar(`Dados de caixa salvos para ${p.codigo}.`, 'sucesso');
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao salvar vínculo.', 'erro');
    } finally {
      setSalvandoInlineCod(null);
    }
  };

  const toggleSelecionado = (codigo: string) => {
    setSelecionados((prev) => {
      const next = new Set(prev);
      if (next.has(codigo)) next.delete(codigo);
      else next.add(codigo);
      return next;
    });
  };

  const todosFiltradosSelecionados =
    pendenciasFiltradas.length > 0 &&
    pendenciasFiltradas.every((p) => selecionados.has(p.codigo));

  const toggleTodosFiltrados = () => {
    if (todosFiltradosSelecionados) {
      setSelecionados((prev) => {
        const next = new Set(prev);
        for (const p of pendenciasFiltradas) next.delete(p.codigo);
        return next;
      });
    } else {
      setSelecionados((prev) => {
        const next = new Set(prev);
        for (const p of pendenciasFiltradas) next.add(p.codigo);
        return next;
      });
    }
  };

  const aplicarEmLote = () => {
    const codigos = Array.from(selecionados);
    if (codigos.length === 0) return;
    const qtdeNum = loteQtde.trim() ? parseIntSafe(loteQtde, 0, 0) : null;
    if (qtdeNum !== null && !(qtdeNum > 0)) {
      avisar('Informe uma Qtde/Cx válida maior que zero.', 'erro');
      return;
    }
    const payload = {
      produtoCodigos: codigos,
      caixaId: loteCaixaId === 'KEEP' || loteCaixaId === 'CLEAR' ? null : loteCaixaId,
      limparCaixa: loteCaixaId === 'CLEAR',
      qtdeCxManual: qtdeNum,
      limparQtdeCx: false,
    };
    if (!payload.caixaId && !payload.limparCaixa && payload.qtdeCxManual === null) {
      avisar('Escolha uma caixa ou digite Qtde/Cx para aplicar em lote.', 'erro');
      return;
    }
    const caixaLabel =
      loteCaixaId === 'KEEP'
        ? 'Manter caixa atual'
        : loteCaixaId === 'CLEAR'
          ? 'Remover caixa'
          : `CX ${caixas.find((c) => c.id === loteCaixaId)?.codigo ?? loteCaixaId}`;
    void pedirPrevia({
      url: '/expedicao/alocacao/produtos-lote',
      init: { method: 'POST', body: JSON.stringify(payload) },
      titulo: `Aplicar conferência em lote (${codigos.length} produtos)`,
      confirmarRotulo: `Aplicar em ${codigos.length} produtos`,
      linhas: (d) => [
        {
          titulo: 'Produtos encontrados para atualização',
          detalhe: String(d?.resultado?.atualizadosCount ?? d?.atualizadosCount ?? codigos.length),
        },
        { titulo: 'Caixa de embarque', detalhe: caixaLabel },
        {
          titulo: 'Qtde/Cx manual',
          detalhe: qtdeNum !== null ? `${qtdeNum} un/cx` : 'Manter valor atual',
        },
      ],
      erroPadrao: 'Erro ao aplicar alterações em lote.',
      aoConcluir: async (d) => {
        const count = d?.resultado?.atualizadosCount ?? d?.atualizadosCount ?? codigos.length;
        avisar(`Dados atualizados em lote para ${count} produtos.`, 'sucesso');
        setSelecionados(new Set());
        setLoteQtde('');
        await onSaved();
      },
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ReportTabs
          ativa={sub}
          onChange={(id) =>
            setSub(id as 'caixas' | 'conferencia' | 'erp_nao_cadastradas')
          }
          abas={[
            {
              id: 'caixas',
              label: 'Caixas',
              icone: <Box className="h-3.5 w-3.5" />,
              contagem: caixas.length,
            },
            {
              id: 'conferencia',
              label: 'Pendências ERP',
              icone: <CheckCircle2 className="h-3.5 w-3.5" />,
              contagem: todasPendencias.length,
            },
            {
              id: 'erp_nao_cadastradas',
              label: 'Não cadastradas',
              icone: <Wrench className="h-3.5 w-3.5" />,
              contagem: caixasErpNaoCadastradas.length,
            },
          ]}
        />
        {sub === 'caixas' && canEdit && (
          <BotaoAcao primario onClick={abrirNovaCaixa}>
            <Plus className="h-3.5 w-3.5" />
            Nova Caixa
          </BotaoAcao>
        )}
      </div>

      {sub === 'caixas' && (
        <>
          {caixasIncompletasCount > 0 && (
            <div className="panel-card !px-3 !py-2 border-amber-200 bg-amber-50/70 text-xs text-amber-900">
              <strong>{caixasIncompletasCount}</strong> caixa(s) com tara / medidas pendentes — clique na linha para completar.
            </div>
          )}

          <div className="hidden md:block">
            <TabelaPainel>
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Nome</th>
                  <th className="text-right">Dimensões (cm)</th>
                  <th className="text-center">Empilh.</th>
                  <th className="text-right">Por camada (100×120)</th>
                  <th>Código ERP</th>
                  <th className="text-right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {caixas.map((c) => {
                  const res = paletizacaoPorCaixaId.get(c.id) ?? calcularPaletizacao(c, 100, 120, 74.1);
                  const best = res[res.melhorPadrao] ?? res.normal;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => abrirEditarCaixa(c)}
                      className={`cursor-pointer hover:bg-zinc-50/80 ${
                        c.cadastroIncompleto ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <td className="font-mono font-bold text-zinc-900">CX {c.codigo}</td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{c.nome}</span>
                          {c.cadastroIncompleto && (
                            <StatusBadge variante="aguardando">Incompleto</StatusBadge>
                          )}
                        </div>
                        {c.cadastroIncompleto && (c.camposPendentes?.length ?? 0) > 0 && (
                          <div className="text-[11px] text-amber-800 mt-0.5">
                            Tara / Medidas pendentes: {c.camposPendentes!.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="text-right font-mono">
                        <span>
                          {c.alturaCm} × {c.comprimentoCm} × {c.larguraCm}
                        </span>
                        <span className="block text-[11px] text-zinc-500">
                          {(
                            (numFinito(c.alturaCm) *
                              numFinito(c.comprimentoCm) *
                              numFinito(c.larguraCm)) /
                            1000
                          ).toFixed(1)}{' '}
                          L
                          {c.pesoTaraKg != null && c.pesoTaraKg > 0
                            ? ` · Tara ${c.pesoTaraKg} kg`
                            : ''}
                        </span>
                      </td>
                      <td className="text-center font-mono">{c.empilhamentoMax}</td>
                      <td className="text-right font-mono text-xs">
                        <span className="font-bold text-zinc-900">{best.caixasPorLastro} cx</span>{' '}
                        <span className="text-zinc-500">
                          · {Math.round(numFinito(best.aproveitamentoAreaPct))}%
                        </span>
                        {res.amarracao.temAmarracaoReal && (
                          <span className="ml-1.5 text-[11px] font-sans font-semibold text-zinc-600">
                            · Amarração
                          </span>
                        )}
                      </td>
                      <td className="font-mono text-xs text-zinc-600">
                        {c.insumoErpCodigo ?? '—'}
                      </td>
                      <td className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => abrirEditarCaixa(c)}
                            className="text-xs font-bold text-zinc-700 hover:underline cursor-pointer inline-flex items-center gap-1"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Desenho
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => removerCaixa(c)}
                              className="text-xs font-bold text-red-600 hover:underline cursor-pointer"
                            >
                              Excluir
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TabelaPainel>
          </div>

          <div className="md:hidden space-y-2">
            {caixas.map((c) => {
              const res = paletizacaoPorCaixaId.get(c.id) ?? calcularPaletizacao(c, 100, 120, 74.1);
              const best = res[res.melhorPadrao] ?? res.normal;
              return (
                <div
                  key={c.id}
                  className={`panel-card !p-3 space-y-1.5 text-xs ${
                    c.cadastroIncompleto ? '!border-amber-200 bg-amber-50/40' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-zinc-900">CX {c.codigo}</span>
                        <span className="text-zinc-600">{c.nome}</span>
                        {c.cadastroIncompleto && (
                          <StatusBadge variante="aguardando">Incompleto</StatusBadge>
                        )}
                      </div>
                      {c.cadastroIncompleto && (c.camposPendentes?.length ?? 0) > 0 && (
                        <div className="text-[11px] text-amber-800 mt-0.5">
                          Tara / Medidas pendentes: {c.camposPendentes!.join(', ')}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => abrirEditarCaixa(c)}
                        className="px-2.5 py-2 min-h-[44px] rounded-lg border border-zinc-200 font-semibold"
                      >
                        {canEdit ? 'Desenho' : 'Ver'}
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => removerCaixa(c)}
                          className="px-2.5 py-2 min-h-[44px] rounded-lg border border-red-200 text-red-600 font-semibold"
                        >
                          Excluir
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-zinc-500">
                    {c.alturaCm}×{c.comprimentoCm}×{c.larguraCm} cm · {best.caixasPorLastro} cx/camada (
                    {Math.round(numFinito(best.aproveitamentoAreaPct))}%) · Empilh. {c.empilhamentoMax}
                    {c.insumoErpCodigo ? ` · ERP ${c.insumoErpCodigo}` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {sub === 'erp_nao_cadastradas' && (
        <div className="panel-card !p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">
                Caixas do ERP não cadastradas ({caixasErpNaoCadastradas.length})
              </h3>
              <p className="text-[11px] text-zinc-500">
                Códigos ERP (9.04.xxx / fichas técnicas) sem caixa cadastrada.
              </p>
            </div>
          </div>

          {caixasErpNaoCadastradas.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-center text-zinc-500">
              Todas as caixas detectadas no ERP já estão cadastradas no Nexus.
            </div>
          ) : (
            <div className="space-y-2">
              {caixasErpNaoCadastradas.map((ins) => (
                <div
                  key={`erp-nc-${ins.ingredientCode}`}
                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-xl border border-zinc-200 bg-zinc-50/60"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-zinc-900">
                        {ins.ingredientCode}
                      </span>
                      <span className="font-semibold text-zinc-800">{ins.description}</span>
                      <StatusBadge variante="aguardando">
                        {ins.origemDeteccao === 'ficha_erp' ? 'Ficha ERP' : 'Itens ERP'}
                      </StatusBadge>
                    </div>
                    <div className="text-[11px] text-zinc-600 font-mono flex flex-wrap gap-2">
                      <span>
                        Medidas ERP:{' '}
                        {ins.alturaCm && ins.comprimentoCm && ins.larguraCm
                          ? `${ins.alturaCm}×${ins.comprimentoCm}×${ins.larguraCm} cm`
                          : 'não informadas'}
                      </span>
                      {ins.pesoTaraKg != null && ins.pesoTaraKg > 0 && (
                        <span>Tara: {ins.pesoTaraKg} kg</span>
                      )}
                      <span>
                        {ins.qtdProdutos} produto(s)
                        {ins.exemplosProdutos.length > 0
                          ? ` (${ins.exemplosProdutos.slice(0, 3).join(', ')})`
                          : ''}
                      </span>
                    </div>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => abrirNovaCaixaComInsumo(ins)}
                      className="px-3 py-2 min-h-[40px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer hover:bg-zinc-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Cadastrar caixa
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {sub === 'conferencia' && (
        <div className="space-y-4">
          {insumosSemVinculoProdutos.length > 0 && (
            <div className="panel-card !p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
                <Wrench className="h-4 w-4" /> Caixas 9.04.xxx sem vínculo ({insumosSemVinculoProdutos.length})
              </h3>
              <div className="space-y-2">
                {insumosSemVinculoProdutos.map((ins) => (
                  <div
                    key={ins.ingredientCode}
                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-2.5 rounded-xl border border-zinc-200 bg-zinc-50/50 text-xs"
                  >
                    <div className="flex-1 min-w-0">
                      <span className="font-mono font-bold text-zinc-900">
                        {ins.ingredientCode}
                      </span>{' '}
                      — <span className="font-semibold text-zinc-700">{ins.description}</span>{' '}
                      <span className="text-zinc-500">
                        ({ins.qtdProdutos} itens, ex.: {ins.exemplosProdutos.slice(0, 2).join(', ')})
                      </span>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                        <select
                          value={vincularInsumoCaixaId[ins.ingredientCode] ?? ''}
                          onChange={(e) =>
                            setVincularInsumoCaixaId((m) => ({
                              ...m,
                              [ins.ingredientCode]: e.target.value,
                            }))
                          }
                          className="flex-1 sm:w-56 min-w-0 px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] border border-zinc-200 rounded-lg bg-white text-xs"
                        >
                          <option value="">Escolher caixa...</option>
                          {caixas.map((c) => (
                            <option key={c.id} value={c.id}>
                              CX {c.codigo} — {c.nome}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={salvandoInsumoCod === ins.ingredientCode}
                          onClick={() => void vincularInsumoNaCaixa(ins.ingredientCode)}
                          className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {salvandoInsumoCod === ins.ingredientCode ? 'Salvando...' : 'Vincular'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="panel-card !p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-zinc-900">
                  Pendências ({pendenciasFiltradas.length})
                </h3>
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 gap-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setEscopoTipoProduto('acabados_kits')}
                    className={`px-2.5 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                      escopoTipoProduto === 'acabados_kits'
                        ? 'bg-zinc-900 text-white'
                        : 'text-zinc-700 hover:bg-white'
                    }`}
                  >
                    Acabados & Kits ({contadoresEscopo.acabadosKits})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEscopoTipoProduto('apoio')}
                    className={`px-2.5 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-md font-semibold cursor-pointer ${
                      escopoTipoProduto === 'apoio'
                        ? 'bg-zinc-900 text-white'
                        : 'text-zinc-700 hover:bg-white'
                    }`}
                  >
                    Apoio ({contadoresEscopo.apoio})
                  </button>
                </div>
              </div>
              {pendenciasFiltradas.length > 80 && !mostrarTodasPend && (
                <button
                  type="button"
                  onClick={() => setMostrarTodasPend(true)}
                  className="text-xs font-bold text-zinc-800 underline cursor-pointer min-h-[36px] max-sm:min-h-[44px]"
                >
                  Mostrar todos ({pendenciasFiltradas.length})
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={buscaPend}
                  onChange={(e) => setBuscaPend(e.target.value)}
                  placeholder="Filtrar por código, descrição ou 9.04..."
                  className="w-full pl-8 pr-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white text-xs"
                />
              </div>
              <FiltroSelect
                value={linhaPend}
                onChange={setLinhaPend}
                opcoes={[{ valor: 'ALL', rotulo: 'Todas as linhas' }, ...opcoesLinhasPend]}
              />
              <FiltroSelect
                value={tipoPend}
                onChange={setTipoPend}
                opcoes={[
                  { valor: 'ALL', rotulo: 'Pendência: Todas' },
                  { valor: 'sem_caixa', rotulo: 'Sem caixa' },
                  { valor: 'sem_qtde_cx', rotulo: 'Sem un./cx' },
                  { valor: 'sem_endereco', rotulo: 'Sem endereço' },
                  { valor: 'estoque_acima_capacidade', rotulo: 'Acima capacidade' },
                ]}
              />
              {canEdit && pendenciasFiltradas.length > 0 && (
                <label className="flex items-center gap-1.5 px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-zinc-50 cursor-pointer font-semibold text-zinc-700 min-h-[34px] max-sm:min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={todosFiltradosSelecionados}
                    onChange={toggleTodosFiltrados}
                  />
                  <span>Selecionar todos ({pendenciasFiltradas.length})</span>
                </label>
              )}
            </div>

            {canEdit && selecionados.size > 0 && (
              <div className="rounded-xl border border-zinc-300 bg-zinc-900 text-white p-3 flex flex-wrap items-center gap-2 text-xs">
                <div className="flex items-center gap-2 mr-auto">
                  <span className="font-bold">
                    {selecionados.size}{' '}
                    {selecionados.size === 1 ? 'produto selecionado' : 'produtos selecionados'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelecionados(new Set())}
                    className="text-zinc-300 hover:text-white underline cursor-pointer min-h-[32px] max-sm:min-h-[44px]"
                  >
                    Limpar
                  </button>
                </div>
                <select
                  aria-label="Caixa de embarque em lote"
                  value={loteCaixaId}
                  onChange={(e) => setLoteCaixaId(e.target.value)}
                  className="w-full sm:w-auto px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-white text-zinc-900 font-semibold text-xs min-w-[160px]"
                >
                  <option value="KEEP">Manter caixa atual</option>
                  <option value="CLEAR">Remover caixa vinculada</option>
                  {caixas.map((c) => (
                    <option key={c.id} value={c.id}>
                      CX {c.codigo} — {c.nome}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  aria-label="Unidades por caixa manual em lote"
                  value={loteQtde}
                  onChange={(e) => setLoteQtde(e.target.value)}
                  placeholder="Un./cx"
                  className="w-28 px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-white text-zinc-900 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={aplicarEmLote}
                  className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-white hover:bg-zinc-100 text-zinc-900 font-bold cursor-pointer"
                >
                  Aplicar em {selecionados.size}
                </button>
              </div>
            )}

            <div className="hidden md:block">
              <TabelaPainel>
                <thead>
                  <tr>
                    {canEdit && <th className="w-8 text-center" />}
                    <th>Produto</th>
                    <th>Pendência</th>
                    <th>Fórmula / Kit</th>
                    <th>Caixa Embarque</th>
                    <th>Un./cx</th>
                    <th className="text-right">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {pendencias.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="text-center py-6 text-zinc-500">
                        Nenhuma pendência encontrada.
                      </td>
                    </tr>
                  ) : (
                    pendencias.map((p) => {
                      const marcado = selecionados.has(p.codigo);
                      return (
                        <tr key={p.codigo} className={marcado ? 'bg-zinc-50' : undefined}>
                          {canEdit && (
                            <td className="text-center">
                              <input
                                type="checkbox"
                                checked={marcado}
                                onChange={() => toggleSelecionado(p.codigo)}
                              />
                            </td>
                          )}
                          <td>
                            <button
                              type="button"
                              onClick={() => onAbrirProduto(p)}
                              className="text-left cursor-pointer hover:underline"
                            >
                              <span className="font-mono font-bold text-zinc-900">{p.codigo}</span>{' '}
                              <span className="text-zinc-600">{p.descricao}</span>
                            </button>
                          </td>
                          <td>
                            <StatusBadge variante="ordem">{rotuloSituacaoAlocacao(p.situacaoAlocacao)}</StatusBadge>
                          </td>
                          <td className="font-mono text-xs text-zinc-500 space-y-1">
                            <div>{p.insumoCaixaErp ?? '—'}</div>
                            {p.sugestaoCaixaCodigo && !p.caixaId && (
                              <div className="font-sans text-[11px] rounded-lg border border-amber-200 bg-amber-50/70 px-2 py-1 text-amber-900 space-y-1">
                                <div>
                                  Sugestão ERP:{' '}
                                  <strong className="font-mono">CX {p.sugestaoCaixaCodigo}</strong>
                                  {p.sugestaoInsumoErp ? ` (${p.sugestaoInsumoErp})` : ''}
                                </div>
                                {p.motivoSugestaoCaixa && (
                                  <div className="text-[11px] text-amber-800">
                                    {p.motivoSugestaoCaixa}
                                  </div>
                                )}
                                {canEdit && p.sugestaoCaixaId && (
                                  <button
                                    type="button"
                                    onClick={() => aplicarSugestaoCaixaProduto(p)}
                                    className="px-2 py-0.5 rounded bg-zinc-900 text-white text-[11px] font-bold cursor-pointer hover:bg-zinc-800"
                                  >
                                    Prévia vincular CX {p.sugestaoCaixaCodigo}
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td>
                            <select
                              disabled={!canEdit}
                              value={caixaInline[p.codigo] ?? p.caixaId ?? ''}
                              onChange={(e) =>
                                setCaixaInline((m) => ({ ...m, [p.codigo]: e.target.value }))
                              }
                              className="px-2 py-1 border border-zinc-200 rounded-lg bg-white text-xs"
                            >
                              <option value="">Sem caixa</option>
                              {caixas.map((c) => (
                                <option key={c.id} value={c.id}>
                                  CX {c.codigo}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs text-zinc-500">
                                ERP: {p.qtdeCxErp ?? '—'}
                              </span>
                              <input
                                type="number"
                                min={1}
                                disabled={!canEdit}
                                value={
                                  qtdeInline[p.codigo] ??
                                  (p.qtdeCxOrigem === 'manual' && p.qtdeCxEfetiva
                                    ? String(p.qtdeCxEfetiva)
                                    : '')
                                }
                                onChange={(e) =>
                                  setQtdeInline((m) => ({ ...m, [p.codigo]: e.target.value }))
                                }
                                placeholder="Manual"
                                className="w-20 px-2 py-1 border border-zinc-200 rounded-lg font-mono text-xs"
                              />
                            </div>
                          </td>
                          <td className="text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {onAbrirFichaProduto && (
                                <button
                                  type="button"
                                  onClick={() => onAbrirFichaProduto(p.codigo)}
                                  title="Abrir ficha do produto"
                                  className="px-2 py-1 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <FileText className="h-3 w-3" />
                                  Ficha
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  disabled={salvandoInlineCod === p.codigo}
                                  onClick={() => void salvarInlineProduto(p)}
                                  className="px-2.5 py-1 rounded-lg bg-zinc-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {salvandoInlineCod === p.codigo ? 'Salvando...' : 'Salvar'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </TabelaPainel>
            </div>

            <div className="md:hidden space-y-2">
              {pendencias.map((p) => {
                const marcado = selecionados.has(p.codigo);
                return (
                  <div
                    key={p.codigo}
                    className={`rounded-xl border p-3 space-y-2 text-xs ${
                      marcado ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2 cursor-pointer min-w-0">
                        {canEdit && (
                          <input
                            type="checkbox"
                            checked={marcado}
                            onChange={() => toggleSelecionado(p.codigo)}
                            className="mt-0.5 h-4 w-4 shrink-0"
                          />
                        )}
                        <span className="font-bold text-zinc-900">
                          {p.codigo} — {p.descricao}
                        </span>
                      </label>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onAbrirFichaProduto && (
                          <button
                            type="button"
                            onClick={() => onAbrirFichaProduto(p.codigo)}
                            className="px-2.5 py-1.5 min-h-[44px] rounded-lg border border-zinc-200 bg-white text-[11px] font-semibold text-zinc-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="h-3 w-3" />
                            Ficha
                          </button>
                        )}
                        <StatusBadge variante="ordem">{rotuloSituacaoAlocacao(p.situacaoAlocacao)}</StatusBadge>
                      </div>
                    </div>
                    {p.sugestaoCaixaCodigo && !p.caixaId && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          Sugestão ERP: <strong className="font-mono">CX {p.sugestaoCaixaCodigo}</strong>
                          {p.sugestaoInsumoErp ? ` (${p.sugestaoInsumoErp})` : ''}
                          {p.motivoSugestaoCaixa ? ` · ${p.motivoSugestaoCaixa}` : ''}
                        </div>
                        {canEdit && p.sugestaoCaixaId && (
                          <button
                            type="button"
                            onClick={() => aplicarSugestaoCaixaProduto(p)}
                            className="px-2.5 py-1.5 min-h-[44px] rounded-lg bg-zinc-900 text-white font-bold text-[11px] cursor-pointer"
                          >
                            Prévia vincular CX {p.sugestaoCaixaCodigo}
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <select
                        disabled={!canEdit}
                        value={caixaInline[p.codigo] ?? p.caixaId ?? ''}
                        onChange={(e) =>
                          setCaixaInline((m) => ({ ...m, [p.codigo]: e.target.value }))
                        }
                        className="flex-1 min-w-[120px] min-h-[44px] px-2.5 py-2 border border-zinc-200 rounded-lg bg-white"
                      >
                        <option value="">Sem caixa</option>
                        {caixas.map((c) => (
                          <option key={c.id} value={c.id}>
                            CX {c.codigo}
                          </option>
                        ))}
                      </select>
                      {canEdit && (
                        <button
                          type="button"
                          disabled={salvandoInlineCod === p.codigo}
                          onClick={() => void salvarInlineProduto(p)}
                          className="px-3 py-2 rounded-lg bg-zinc-900 text-white font-bold cursor-pointer min-h-[44px] disabled:opacity-50"
                        >
                          {salvandoInlineCod === p.codigo ? 'Salvando...' : 'Salvar'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Drawer canônico para Criar/Editar Caixa + Desenhos Proporcionais e Paletização */}
      <Drawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        size="xl"
        title={
          editCxId
            ? canEdit
              ? `Caixa ${cxCod} · Medidas e Paletização`
              : `Caixa ${cxCod} · Desenho Técnico`
            : 'Nova Caixa de Embarque'
        }
        subtitle="Dimensões, arranjo por camada (100×120) e código ERP 9.04.xxx"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3 py-2 min-h-[40px] max-sm:min-h-[44px] text-xs font-bold rounded-xl border border-zinc-200 bg-white text-zinc-700 cursor-pointer"
            >
              {canEdit ? 'Cancelar' : 'Fechar'}
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={salvandoCx || !cxCod.trim() || !cxNome.trim()}
                onClick={() => void gravarCaixa()}
                className="px-4 py-2 min-h-[40px] max-sm:min-h-[44px] text-xs font-bold rounded-xl bg-zinc-900 text-white disabled:opacity-50 cursor-pointer"
              >
                {salvandoCx ? 'Salvando...' : editCxId ? 'Salvar Caixa' : 'Cadastrar Caixa'}
              </button>
            )}
          </div>
        }
      >
        <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          {/* Coluna esquerda (7 cols): Desenhos proporcionais de Caixa + Palete */}
          <div className="lg:col-span-7 space-y-3">
            <DesenhoCaixaIsometrico
              alturaCm={parseFloatSafe(cxAlt, 20, 0.1)}
              comprimentoCm={parseFloatSafe(cxComp, 20, 0.1)}
              larguraCm={parseFloatSafe(cxLarg, 15, 0.1)}
              codigo={cxCod.trim() || undefined}
              pesoBrutoKg={
                cxPeso.trim() && parseFloatSafe(cxPeso, 0, 0) > 0
                  ? parseFloatSafe(cxPeso, 0, 0)
                  : pesoAutoSelecionado
              }
              podeGirar={cxPodeGirar}
            />

            <div className="rounded-xl border border-zinc-200 bg-white p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-zinc-900">Simulador de Palete e Amarração</span>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    { l: 100, c: 120, rotulo: '100×120' },
                    { l: 100, c: 100, rotulo: '100×100' },
                    { l: 80, c: 120, rotulo: '80×120' },
                  ].map((p) => {
                    const ativo = paleteLargCm === p.l && paleteCompCm === p.c;
                    return (
                      <button
                        key={p.rotulo}
                        type="button"
                        onClick={() => {
                          setPaleteLargCm(p.l);
                          setPaleteCompCm(p.c);
                        }}
                        className={`px-2 py-1 max-sm:min-h-[40px] rounded-md border font-mono text-[11px] font-semibold cursor-pointer ${
                          ativo
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                        }`}
                      >
                        {p.rotulo}
                      </button>
                    );
                  })}
                  {[74.1, 100, 180].map((altVao) => (
                    <button
                      key={altVao}
                      type="button"
                      onClick={() => setVaoAltCm(altVao)}
                      className={`px-2 py-1 max-sm:min-h-[40px] rounded-md border font-mono text-[11px] font-semibold cursor-pointer ${
                        vaoAltCm === altVao
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                      }`}
                    >
                      {String(altVao).replace('.', ',')}cm
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 gap-0.5">
                  {(
                    [
                      {
                        id: 'normal' as const,
                        label: `Normal (${paletizacaoLive.normal.caixasPorLastro})`,
                        disabled: false,
                      },
                      {
                        id: 'rotacionado' as const,
                        label: `90° (${paletizacaoLive.rotacionado?.caixasPorLastro ?? '—'})`,
                        disabled: !paletizacaoLive.rotacionado,
                      },
                      {
                        id: 'amarracao' as const,
                        label: `Amarração (${paletizacaoLive.amarracao.caixasPorLastro})`,
                        disabled: false,
                      },
                    ] as const
                  ).map((op) => {
                    const sel = padraoPreview === op.id;
                    const ehMelhor = paletizacaoLive.melhorPadrao === op.id;
                    return (
                      <button
                        key={op.id}
                        type="button"
                        disabled={op.disabled}
                        onClick={() => setPadraoPreview(op.id)}
                        className={`px-2.5 py-1.5 max-sm:min-h-[40px] rounded-md text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          sel
                            ? 'bg-zinc-900 text-white'
                            : 'text-zinc-700 hover:bg-white'
                        }`}
                      >
                        {op.label}
                        {ehMelhor ? ' ★' : ''}
                      </button>
                    );
                  })}
                </div>

                <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setCamadaPreview('impar')}
                    className={`px-2.5 py-1.5 max-sm:min-h-[40px] rounded-md text-[11px] font-semibold cursor-pointer ${
                      camadaPreview === 'impar' ? 'bg-zinc-900 text-white' : 'text-zinc-700'
                    }`}
                  >
                    Cam. 1, 3
                  </button>
                  <button
                    type="button"
                    onClick={() => setCamadaPreview('par')}
                    className={`px-2.5 py-1.5 max-sm:min-h-[40px] rounded-md text-[11px] font-semibold cursor-pointer ${
                      camadaPreview === 'par' ? 'bg-zinc-900 text-white' : 'text-zinc-700'
                    }`}
                  >
                    Cam. 2, 4
                  </button>
                </div>
              </div>

              <DesenhoPlantaPalete
                layout={layoutAtivo}
                paleteLarguraCm={paletizacaoLive.paleteLarguraCm}
                paleteComprimentoCm={paletizacaoLive.paleteComprimentoCm}
                camada={camadaPreview}
              />

              <div className="rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2 font-mono text-[11px] text-zinc-700 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{layoutAtivo.caixasPorLastro} cx/lastro</strong> (
                  {numFinito(layoutAtivo.aproveitamentoAreaPct).toFixed(0)}%) · {layoutAtivo.maxCamadas} cam. (
                  {layoutAtivo.alturaPilhaCm} cm) ·{' '}
                  <strong>{layoutAtivo.totalCaixasPalete} cx/palete</strong>
                  {' · '}
                  {numFinito(
                    ((numFinito(layoutAtivo.totalCaixasPalete) *
                      (parseFloatSafe(cxAlt, 20, 0.1) *
                        parseFloatSafe(cxComp, 20, 0.1) *
                        parseFloatSafe(cxLarg, 15, 0.1))) /
                      Math.max(
                        1,
                        numFinito(paletizacaoLive.paleteLarguraCm, 100) *
                          numFinito(paletizacaoLive.paleteComprimentoCm, 120) *
                          numFinito(paletizacaoLive.alturaVaoCm, 74.1),
                      )) *
                      100,
                  ).toFixed(0)}
                  % m³
                  {layoutAtivo.pesoTotalKg != null ? ` · ${layoutAtivo.pesoTotalKg} kg` : ''}
                </span>
                <span className="font-sans text-zinc-500">
                  {layoutAtivo.temAmarracaoReal
                    ? `${layoutAtivo.qtdNormais} normais + ${layoutAtivo.qtdRotacionadas} giradas 90°`
                    : `Sobra ${layoutAtivo.sobraLarguraCm}×${layoutAtivo.sobraComprimentoCm} cm`}
                </span>
              </div>
            </div>
          </div>

          {/* Coluna direita (5 cols): Dados e restrições da caixa */}
          <form onSubmit={gravarCaixa} className="lg:col-span-5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Código</span>
                <input
                  required
                  disabled={!canEdit}
                  value={cxCod}
                  onChange={(e) => setCxCod(e.target.value)}
                  placeholder="Ex: 29"
                  className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white disabled:bg-zinc-50"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="font-semibold text-zinc-600 block">Nome / Descrição</span>
                <input
                  required
                  disabled={!canEdit}
                  value={cxNome}
                  onChange={(e) => setCxNome(e.target.value)}
                  placeholder="Caixa 29 (20×23×15)"
                  className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white disabled:bg-zinc-50"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Altura (cm)</span>
                <input
                  required
                  disabled={!canEdit}
                  type="number"
                  step="0.1"
                  value={cxAlt}
                  onChange={(e) => setCxAlt(e.target.value)}
                  className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Compr. (cm)</span>
                <input
                  required
                  disabled={!canEdit}
                  type="number"
                  step="0.1"
                  value={cxComp}
                  onChange={(e) => setCxComp(e.target.value)}
                  className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Largura (cm)</span>
                <input
                  required
                  disabled={!canEdit}
                  type="number"
                  step="0.1"
                  value={cxLarg}
                  onChange={(e) => setCxLarg(e.target.value)}
                  className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-zinc-600 block">Empilh. máx.</span>
                <input
                  required
                  disabled={!canEdit}
                  type="number"
                  min={1}
                  value={cxEmp}
                  onChange={(e) => setCxEmp(e.target.value)}
                  className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                />
              </label>
            </div>

            <label className="space-y-1 block">
              <span className="font-semibold text-zinc-600 block">
                Peso bruto por caixa (kg){pesoAutoSelecionado ? ` · automático ~${pesoAutoSelecionado} kg` : ''}
              </span>
              <input
                disabled={!canEdit}
                type="number"
                step="0.1"
                min={0.1}
                value={cxPeso}
                onChange={(e) => setCxPeso(e.target.value)}
                placeholder={
                  pesoAutoSelecionado
                    ? `Automático pelos produtos: ~${pesoAutoSelecionado} kg`
                    : 'Opcional — preenchido auto se produtos tiverem g/ml/L'
                }
                className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
              />
            </label>

            <label className="flex items-center gap-2 p-2.5 min-h-[44px] sm:min-h-0 rounded-xl border border-zinc-200 bg-zinc-50/70 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={cxPodeGirar}
                onChange={(e) => {
                  const next = e.target.checked;
                  setCxPodeGirar(next);
                  if (!next && padraoPreview === 'rotacionado') setPadraoPreview('normal');
                }}
              />
              <span className="font-semibold text-zinc-700">
                Permite girar 90°
              </span>
            </label>

            <label className="space-y-1 block">
              <span className="font-semibold text-zinc-600 block">
                Código ERP (9.04.xxx)
              </span>
              <input
                disabled={!canEdit}
                value={cxInsumo}
                onChange={(e) => setCxInsumo(e.target.value)}
                placeholder="Opcional — separa múltiplos por vírgula"
                className="w-full px-2.5 py-2 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
              />
            </label>
          </form>
        </div>
      </Drawer>
    </div>
  );
}
