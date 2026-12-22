import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  ChevronDown,
  Copy,
  FileText,
  Lock,
  Package,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  Unlock,
} from 'lucide-react';
import Drawer from '../../geral/components/ui/Drawer';
import { StatusBadge } from '../../geral/components/ui/ReportKit';
import type { TipoAviso } from '../../geral/components/ui/Aviso';
import type { PedidoPrevia } from '../../producao/lib/usePreviaServidor';
import type { LinhaBase } from '../../geral/lib/linhas';
import {
  atualizarPosicao,
  fetchLotesErpProduto,
  linhasEfetivasPosicao,
  moverLotePosicao,
  opcoesGruposDedicacaoAlocacao,
  produtoForaDasLinhasDaEstante,
  rotuloGrupoAlocacao,
  salvarAlocacaoPosicao,
  salvarLotePosicao,
} from './api';
import { distribuirEstoquePorAlocacao } from './caixas3d';
import { DesenhoPalete3dGiravel } from './DesenhoPalete3dGiravel';
import {
  classificarStatusValidade,
  ehLoteErpReal,
  ehVaoForaMedicaoReal,
  numFinito,
  parseFloatSafe,
  parseIntSafe,
  resumirMotivoAplicacao,
} from './utils';
import type {
  Caixa,
  Estrutura,
  LoteErpSugestao,
  PosicaoComItens,
  ProdutoDimensao,
} from './types';

interface PosicaoDrawerProps {
  posicao: PosicaoComItens | null;
  estruturaAtiva?: Estrutura | null;
  linhasConfigs?: LinhaBase[];
  posicoes: PosicaoComItens[];
  produtos: ProdutoDimensao[];
  caixas: Caixa[];
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onMoverAlocacao: (
    alocacaoId: string,
    destinoPosicaoId: string,
    copiar: boolean,
  ) => Promise<void>;
  onAbrirFichaProduto?: (codigo: string) => void;
  onAbrirLoteErp?: (lote: string) => void;
  onAbrirKit?: (codigo: string, descricao: string) => void;
  avisar: (msg: string, tipo?: TipoAviso) => void;
  pedirPrevia: (p: PedidoPrevia) => Promise<void>;
}

type AbaPosicao = 'resumo' | 'lotes' | 'config';

function formatarDataBr(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return '—';
  const partes = iso.slice(0, 10).split('-');
  return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : iso;
}

export function PosicaoDrawer({
  posicao,
  estruturaAtiva = null,
  linhasConfigs = [],
  posicoes,
  produtos,
  caixas,
  canEdit,
  onClose,
  onSaved,
  onMoverAlocacao,
  onAbrirFichaProduto,
  onAbrirLoteErp,
  onAbrirKit,
  avisar,
  pedirPrevia,
}: PosicaoDrawerProps) {
  const [aba, setAba] = useState<AbaPosicao>('resumo');
  const prevPosIdRef = useRef<string | null>(null);

  const [alturaCm, setAlturaCm] = useState('74');
  const [larguraCm, setLarguraCm] = useState('100');
  const [comprimentoCm, setComprimentoCm] = useState('120');
  const [papel, setPapel] = useState<'picking' | 'pulmao'>('picking');
  const [alturaMedida, setAlturaMedida] = useState<boolean>(false);
  const [linhasPermitidas, setLinhasPermitidas] = useState<string[]>([]);
  const [aplicarAndar, setAplicarAndar] = useState(false);
  const [salvandoPos, setSalvandoPos] = useState(false);

  const opcoesGruposDedicacao = useMemo(
    () => opcoesGruposDedicacaoAlocacao(linhasConfigs),
    [linhasConfigs],
  );

  const [tipoOcupacao, setTipoOcupacao] = useState<'padrao' | 'misto' | 'reservado'>('padrao');
  const [ocupacaoManualPct, setOcupacaoManualPct] = useState<number>(50);
  const [etiquetaLivre, setEtiquetaLivre] = useState('');
  const [reservaMotivo, setReservaMotivo] = useState('');
  const [reservaAte, setReservaAte] = useState('');
  const [compartilhadoFracionado, setCompartilhadoFracionado] = useState(false);
  const [salvandoUso, setSalvandoUso] = useState(false);

  const [formAddAberto, setFormAddAberto] = useState(false);
  const [buscaProd, setBuscaProd] = useState('');
  const [prodSelecionado, setProdSelecionado] = useState('');
  const [novoFileiras, setNovoFileiras] = useState(1);
  const [novoCamadas, setNovoCamadas] = useState(1);
  const [novoFixado, setNovoFixado] = useState(true);
  const [salvandoNovo, setSalvandoNovo] = useState(false);

  const [destinoMover, setDestinoMover] = useState<Record<string, string>>({});
  const [movendoId, setMovendoId] = useState<string | null>(null);
  const [salvandoItemId, setSalvandoItemId] = useState<string | null>(null);

  const [formLoteAberto, setFormLoteAberto] = useState(false);
  const [loteProdCodigo, setLoteProdCodigo] = useState('');
  const [loteNum, setLoteNum] = useState('');
  const [loteCaixas, setLoteCaixas] = useState(1);
  const [loteDataFab, setLoteDataFab] = useState('');
  const [loteDataVal, setLoteDataVal] = useState('');
  const [salvandoLote, setSalvandoLote] = useState(false);
  const [lotesErp, setLotesErp] = useState<LoteErpSugestao[]>([]);
  const [carregandoLotesErp, setCarregandoLotesErp] = useState(false);
  const [destinoMoverLote, setDestinoMoverLote] = useState<Record<string, string>>({});
  const [qtdMoverLote, setQtdMoverLote] = useState<Record<string, number>>({});
  const [movendoLoteId, setMovendoLoteId] = useState<string | null>(null);

  const [edicoes, setEdicoes] = useState<
    Record<
      string,
      {
        fileiras: number;
        camadas: number;
        fixado: boolean;
        amarracao: string;
        apoiadoSobre: string | null;
      }
    >
  >({});

  useEffect(() => {
    if (!posicao) {
      prevPosIdRef.current = null;
      return;
    }
    if (prevPosIdRef.current !== posicao.id) {
      setAba('resumo');
      setFormAddAberto(false);
      setFormLoteAberto(false);
      prevPosIdRef.current = posicao.id;
    }
    setAlturaCm(String(posicao.alturaCm));
    setLarguraCm(String(posicao.larguraCm));
    setComprimentoCm(String(posicao.comprimentoCm));
    setPapel(posicao.papel === 'pulmao' ? 'pulmao' : 'picking');
    setAlturaMedida(Boolean(posicao.alturaMedida));
    setLinhasPermitidas(posicao.linhasPermitidas ?? []);
    setAplicarAndar(false);
    const tipoNorm =
      posicao.tipoOcupacao === 'misto' || posicao.tipoOcupacao === 'reservado'
        ? posicao.tipoOcupacao
        : 'padrao';
    setTipoOcupacao(tipoNorm);
    setOcupacaoManualPct(numFinito(posicao.ocupacaoManualPct, 50));
    setEtiquetaLivre(posicao.etiquetaLivre ?? '');
    setReservaMotivo(posicao.reservaMotivo ?? '');
    setReservaAte(posicao.reservaAte ?? '');
    setCompartilhadoFracionado(Boolean(posicao.compartilhadoFracionado));
    setBuscaProd('');
    setProdSelecionado('');
    setNovoFileiras(1);
    setNovoCamadas(1);
    setNovoFixado(true);
    setDestinoMover({});
    setLoteProdCodigo(posicao.itens[0]?.produtoCodigo ?? '');
    setLoteNum('');
    setLoteCaixas(Math.max(1, posicao.itens[0]?.totalCaixas ?? 1));
    setLoteDataFab('');
    setLoteDataVal('');
    setDestinoMoverLote({});
    setQtdMoverLote({});
    const map: Record<
      string,
      {
        fileiras: number;
        camadas: number;
        fixado: boolean;
        amarracao: string;
        apoiadoSobre: string | null;
      }
    > = {};
    for (const item of posicao.itens) {
      map[item.id] = {
        fileiras: item.fileirasLargura,
        camadas: item.camadasAltura,
        fixado: item.fixado,
        amarracao: item.orientacaoModo ?? 'auto',
        apoiadoSobre: item.empilhadoSobre ?? null,
      };
    }
    setEdicoes(map);
  }, [posicao]);

  useEffect(() => {
    if (!formLoteAberto || !loteProdCodigo) {
      setLotesErp([]);
      return;
    }
    let cancelado = false;
    setCarregandoLotesErp(true);
    fetchLotesErpProduto(loteProdCodigo)
      .then((lista) => {
        if (!cancelado) setLotesErp(lista.slice(0, 6));
      })
      .catch((e) => {
        if (!cancelado) {
          setLotesErp([]);
          avisar(
            e instanceof Error ? e.message : 'Erro ao buscar lotes recentes do ERP.',
            'erro',
          );
        }
      })
      .finally(() => {
        if (!cancelado) setCarregandoLotesErp(false);
      });
    return () => {
      cancelado = true;
    };
  }, [formLoteAberto, loteProdCodigo, avisar]);

  const destinosDisponiveis = useMemo(() => {
    if (!posicao) return [];
    return posicoes
      .filter((p) => p.id !== posicao.id && p.ativo && !ehVaoForaMedicaoReal(p))
      .sort((a, b) => a.andar - b.andar || a.colunaOrdem - b.colunaOrdem || a.nivel - b.nivel);
  }, [posicoes, posicao]);

  const candidatos = useMemo(() => {
    if (!posicao) return [];
    const jaNaPos = new Set(posicao.itens.map((i) => i.produtoCodigo));
    const q = buscaProd.trim().toLowerCase();
    return produtos
      .filter((p) => !jaNaPos.has(p.codigo))
      .filter((p) => {
        if (!q) return true;
        return (
          p.codigo.toLowerCase().includes(q) ||
          p.descricao.toLowerCase().includes(q) ||
          (p.codigoBarras ?? '').toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [posicao, produtos, buscaProd]);

  const produtoEscolhido = useMemo(
    () => produtos.find((p) => p.codigo === prodSelecionado) ?? null,
    [produtos, prodSelecionado],
  );

  useEffect(() => {
    if (!posicao || !produtoEscolhido) return;
    const altCx = numFinito(produtoEscolhido.caixaAlturaCm);
    const largCx = numFinito(produtoEscolhido.caixaLarguraCm);
    const compCx = numFinito(produtoEscolhido.caixaComprimentoCm);
    const emp = parseIntSafe(produtoEscolhido.empilhamentoMax, 4, 1);

    let camadasCalc = 1;
    if (altCx > 0 && posicao.alturaCm > 0) {
      const cabem = Math.floor((numFinito(posicao.alturaCm) + 1e-6) / altCx);
      const sugerido = Math.max(1, Math.min(cabem || 1, emp));
      camadasCalc = produtoEscolhido.camadasOverride ?? sugerido;
    }
    setNovoCamadas(camadasCalc);

    let fileirasCalc = 1;
    if (largCx > 0 && compCx > 0) {
      const cabemLargLivre = Math.max(
        1,
        Math.floor((numFinito(posicao.larguraLivreCm) + 1e-6) / largCx),
      );
      const cabemComp = Math.max(
        1,
        Math.floor((numFinito(posicao.comprimentoCm) + 1e-6) / compCx),
      );
      const cxPorFileira = Math.max(1, cabemComp * camadasCalc);
      const alvoCx =
        posicao.papel === 'pulmao'
          ? produtoEscolhido.caixasNecessariasPulmao || produtoEscolhido.caixasNecessariasTotal
          : produtoEscolhido.caixasNecessariasPicking || produtoEscolhido.caixasNecessariasTotal;
      if (alvoCx > 0) {
        const nec = Math.max(1, Math.ceil(alvoCx / cxPorFileira));
        fileirasCalc = Math.min(cabemLargLivre, nec);
      }
    }
    setNovoFileiras(Math.max(1, fileirasCalc));
  }, [posicao, produtoEscolhido]);

  const prodPorCodigo = useMemo(() => {
    const m = new Map<string, ProdutoDimensao>();
    for (const p of produtos) m.set(p.codigo, p);
    return m;
  }, [produtos]);

  const saldosVao = useMemo(
    () => distribuirEstoquePorAlocacao(posicoes, prodPorCodigo, true),
    [posicoes, prodPorCodigo],
  );

  const resumoSaldoVao = useMemo(() => {
    if (!posicao || posicao.itens.length === 0) return null;
    let fis = 0;
    let fut = 0;
    let cap = 0;
    for (const it of posicao.itens) {
      const s = saldosVao.get(it.id);
      fis += s?.caixasFisico ?? it.totalCaixas;
      fut += s?.caixasFuturo ?? 0;
      cap += s?.caixasCapacidade ?? it.totalCaixas;
    }
    return { fis, fut, cap };
  }, [posicao, saldosVao]);

  const caixasById = useMemo(() => {
    const m = new Map<string, Caixa>();
    for (const c of caixas) m.set(c.id, c);
    return m;
  }, [caixas]);

  if (!posicao) return null;

  const salvarPosicaoProps = async () => {
    if (salvandoPos) return;
    const a = parseFloatSafe(alturaCm, 0);
    const l = parseFloatSafe(larguraCm, 0);
    const c = parseFloatSafe(comprimentoCm, 0);
    if (!(a > 0 && l > 0 && c > 0)) {
      avisar('Informe medidas positivas para a posição.', 'erro');
      return;
    }
    setSalvandoPos(true);
    try {
      await atualizarPosicao(
        posicao.id,
        {
          alturaCm: a,
          larguraCm: l,
          comprimentoCm: c,
          papel,
          alturaMedida,
          linhasPermitidas,
          aplicarAoAndar: aplicarAndar,
        },
        true,
      );
      avisar(
        aplicarAndar
          ? `Andar ${posicao.andar} atualizado.`
          : `Vão ${posicao.codigo} atualizado.`,
        'sucesso',
      );
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao atualizar vão.', 'erro');
    } finally {
      setSalvandoPos(false);
    }
  };

  const salvarUsoVao = async () => {
    if (salvandoUso) return;
    if (tipoOcupacao === 'reservado' && !reservaMotivo.trim()) {
      avisar('Informe um motivo curto para a reserva deste vão.', 'erro');
      return;
    }
    setSalvandoUso(true);
    try {
      await atualizarPosicao(
        posicao.id,
        {
          tipoOcupacao,
          ocupacaoManualPct: tipoOcupacao === 'misto' ? ocupacaoManualPct : null,
          etiquetaLivre: tipoOcupacao === 'misto' ? etiquetaLivre.trim() : '',
          reservaMotivo: tipoOcupacao === 'reservado' ? reservaMotivo.trim() : '',
          reservaAte: tipoOcupacao === 'reservado' ? reservaAte.trim() : '',
          compartilhadoFracionado,
        },
        true,
      );
      avisar(`Uso do vão ${posicao.codigo} atualizado.`, 'sucesso');
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao atualizar uso do vão.', 'erro');
    } finally {
      setSalvandoUso(false);
    }
  };

  const salvarItemExistente = async (itemId: string, produtoCodigo: string) => {
    if (salvandoItemId !== null) return;
    const ed = edicoes[itemId];
    if (!ed) return;
    setSalvandoItemId(itemId);
    try {
      await salvarAlocacaoPosicao(
        {
          posicaoId: posicao.id,
          produtoCodigo,
          fileirasLargura: parseIntSafe(ed.fileiras, 1, 1),
          camadasAltura: parseIntSafe(ed.camadas, 1, 1),
          fixado: ed.fixado,
          observacoes: null,
          orientacaoModo: ed.amarracao,
          empilhadoSobre: ed.apoiadoSobre,
        },
        true,
      );
      avisar(`Alocação de ${produtoCodigo} atualizada.`, 'sucesso');
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao salvar alocação.', 'erro');
    } finally {
      setSalvandoItemId(null);
    }
  };

  const moverOuDuplicarItem = async (itemId: string, copiar: boolean) => {
    if (movendoId !== null) return;
    const destId = destinoMover[itemId];
    if (!destId) {
      avisar('Escolha a posição de destino primeiro.', 'erro');
      return;
    }
    setMovendoId(itemId);
    try {
      await onMoverAlocacao(itemId, destId, copiar);
    } finally {
      setMovendoId(null);
    }
  };

  const removerItem = (itemId: string, produtoCodigo: string) => {
    void pedirPrevia({
      url: `/expedicao/alocacao/alocacoes/${encodeURIComponent(itemId)}`,
      init: { method: 'DELETE' },
      titulo: 'Remover produto da posição',
      confirmarRotulo: 'Remover',
      pedirMotivo: true,
      linhas: () => [
        {
          titulo: `${produtoCodigo} em ${posicao.codigo}`,
          detalhe: 'Será removido da posição',
        },
      ],
      erroPadrao: 'Não foi possível remover a alocação.',
      aoConcluir: async () => {
        avisar(`${produtoCodigo} removido de ${posicao.codigo}.`, 'sucesso');
        await onSaved();
      },
    });
  };

  const salvarNovoLote = async () => {
    if (salvandoLote) return;
    if (!loteProdCodigo || !loteNum.trim()) {
      avisar('Selecione o produto e informe o número do lote.', 'erro');
      return;
    }
    setSalvandoLote(true);
    try {
      await salvarLotePosicao(
        {
          posicaoId: posicao.id,
          produtoCodigo: loteProdCodigo,
          lote: loteNum.trim(),
          caixas: parseIntSafe(loteCaixas, 1, 1),
          dataFabricacao: loteDataFab || null,
          dataValidade: loteDataVal || null,
          garantirAlocacao: true,
        },
        true,
      );
      avisar(`Lote #${loteNum.trim()} salvo em ${posicao.codigo}.`, 'sucesso');
      setLoteNum('');
      setLoteDataFab('');
      setLoteDataVal('');
      setFormLoteAberto(false);
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao salvar lote.', 'erro');
    } finally {
      setSalvandoLote(false);
    }
  };

  const moverLote = async (loteId: string, maxCaixas: number) => {
    if (movendoLoteId !== null) return;
    const destId = destinoMoverLote[loteId];
    if (!destId) {
      avisar('Selecione o vão de destino do lote.', 'erro');
      return;
    }
    const limite = Math.max(1, numFinito(maxCaixas, 1));
    const cx = parseIntSafe(qtdMoverLote[loteId], limite, 1, limite);
    setMovendoLoteId(loteId);
    try {
      const res = await moverLotePosicao(
        { loteId, destinoPosicaoId: destId, caixas: cx },
        true,
      );
      avisar(
        `Lote #${res.lote} movido para ${res.destinoPosicaoCodigo} (${res.caixasMovidas} cx).`,
        'sucesso',
      );
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao mover lote.', 'erro');
    } finally {
      setMovendoLoteId(null);
    }
  };

  const removerLote = (loteId: string, lote: string, prodCod: string) => {
    void pedirPrevia({
      url: `/expedicao/alocacao/lotes/${encodeURIComponent(loteId)}`,
      init: { method: 'DELETE' },
      titulo: 'Remover registro de lote',
      confirmarRotulo: 'Remover lote',
      pedirMotivo: true,
      linhas: () => [
        {
          titulo: `Lote #${lote} · ${prodCod}`,
          detalhe: `Será removido do vão ${posicao.codigo}`,
        },
      ],
      erroPadrao: 'Não foi possível remover o lote.',
      aoConcluir: async () => {
        avisar(`Lote #${lote} removido de ${posicao.codigo}.`, 'sucesso');
        await onSaved();
      },
    });
  };

  const adicionarProduto = async () => {
    if (!produtoEscolhido || salvandoNovo) return;
    setSalvandoNovo(true);
    try {
      await salvarAlocacaoPosicao(
        {
          posicaoId: posicao.id,
          produtoCodigo: produtoEscolhido.codigo,
          fileirasLargura: parseIntSafe(novoFileiras, 1, 1),
          camadasAltura: parseIntSafe(novoCamadas, 1, 1),
          fixado: novoFixado,
          observacoes: null,
        },
        true,
      );
      avisar(`${produtoEscolhido.codigo} alocado em ${posicao.codigo}.`, 'sucesso');
      setProdSelecionado('');
      setFormAddAberto(false);
      await onSaved();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao alocar produto.', 'erro');
    } finally {
      setSalvandoNovo(false);
    }
  };

  const previaLarguraNovo =
    produtoEscolhido?.caixaLarguraCm != null
      ? novoFileiras * numFinito(produtoEscolhido.caixaLarguraCm)
      : null;
  const previaCompNovo =
    produtoEscolhido?.caixaComprimentoCm && produtoEscolhido.caixaComprimentoCm > 0
      ? Math.max(
          1,
          Math.floor((numFinito(posicao.comprimentoCm) + 1e-6) / produtoEscolhido.caixaComprimentoCm),
        )
      : null;
  const previaCaixasNovo =
    previaCompNovo != null ? novoFileiras * previaCompNovo * Math.max(1, novoCamadas) : null;

  const rotuloAndarSub = posicao.andar > 0 ? `Andar ${posicao.andar}` : 'Pátio';
  const tipoVaoAtual =
    posicao.tipoOcupacao === 'misto' || posicao.tipoOcupacao === 'reservado'
      ? posicao.tipoOcupacao
      : 'padrao';
  const qtdLotes = posicao.lotes?.length ?? 0;

  return (
    <Drawer
      isOpen={Boolean(posicao)}
      onClose={onClose}
      size="lg"
      title={`Vão ${posicao.codigo}`}
      subtitle={`${rotuloAndarSub} · Palete ${posicao.larguraCm}×${posicao.comprimentoCm} cm · Vão livre ${posicao.alturaCm} cm`}
      badge={
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge variante={posicao.papel === 'pulmao' ? 'aguardando' : 'saudavel'}>
            {posicao.papel === 'pulmao' ? 'Pulmão · Atacado' : 'Varejo · Manual'}
          </StatusBadge>
          {tipoVaoAtual === 'misto' && (
            <StatusBadge variante="descontinuado">Palete Misto</StatusBadge>
          )}
          {tipoVaoAtual === 'reservado' && (
            <StatusBadge variante="aguardando">Reservado</StatusBadge>
          )}
          {posicao.compartilhadoFracionado && (
            <StatusBadge variante="descontinuado">Compartilhado</StatusBadge>
          )}
        </div>
      }
      tabs={[
        { id: 'resumo', label: 'Resumo', icon: Package },
        {
          id: 'lotes',
          label: 'Lotes',
          icon: CalendarClock,
          badge: qtdLotes > 0 ? qtdLotes : undefined,
        },
        { id: 'config', label: 'Configuração', icon: SlidersHorizontal },
      ]}
      activeTab={aba}
      onTabChange={(id) => setAba(id as AbaPosicao)}
      tabClassName="max-sm:min-h-[44px]"
    >
      <div className="p-4 sm:p-5 space-y-4 text-xs">
        {ehVaoForaMedicaoReal(posicao) && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
            <span>
              Vão fora da medição real — ao mover o último item ele será ocultado.
            </span>
          </div>
        )}
        {aba === 'resumo' && (
          <>
            {/* Barra compacta de ocupação */}
            <div className="panel-card !p-3 space-y-2">
              {posicao.itens.length === 0 && tipoVaoAtual === 'misto' ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-zinc-800">
                      Palete Misto · ~{numFinito(posicao.ocupacaoManualPct, 50).toFixed(0)}%
                    </span>
                    <span className="font-mono text-zinc-500">Sem SKU fixo</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-zinc-100 overflow-hidden">
                    <div
                      className="h-full bg-zinc-600"
                      style={{
                        width: `${Math.min(100, Math.max(0, numFinito(posicao.ocupacaoManualPct, 50)))}%`,
                      }}
                    />
                  </div>
                  {posicao.etiquetaLivre && (
                    <p className="text-[11px] text-zinc-700 font-medium">{posicao.etiquetaLivre}</p>
                  )}
                </>
              ) : posicao.itens.length === 0 && tipoVaoAtual === 'reservado' ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-amber-900">Vão reservado</span>
                    {posicao.reservaAte && (
                      <span className="font-mono text-[11px] font-semibold text-amber-800">
                        Prev. {posicao.reservaAte}
                      </span>
                    )}
                  </div>
                  {posicao.reservaMotivo && (
                    <p className="text-[11px] text-zinc-800 font-medium">{posicao.reservaMotivo}</p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-zinc-800">
                      Largura {numFinito(posicao.larguraOcupadaCm).toFixed(0)}/{posicao.larguraCm} cm (
                      {numFinito(posicao.ocupacaoPct).toFixed(0)}%)
                    </span>
                    {resumoSaldoVao ? (
                      <span className="font-mono text-[11px] text-zinc-700 flex flex-wrap items-center gap-x-2">
                        <span>
                          Físico <strong>{resumoSaldoVao.fis}</strong>
                        </span>
                        <span className={resumoSaldoVao.fut > 0 ? 'text-sky-700 font-semibold' : 'text-zinc-500'}>
                          · Previsto <strong>+{resumoSaldoVao.fut}</strong>
                        </span>
                        <span className="text-zinc-500">
                          · Cap. <strong>{resumoSaldoVao.cap} cx</strong>
                        </span>
                      </span>
                    ) : (
                      <span className="font-mono text-zinc-500">
                        Livre {numFinito(posicao.larguraLivreCm).toFixed(0)} cm
                      </span>
                    )}
                  </div>
                  <div className="h-2 w-full rounded-full bg-zinc-100 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        posicao.temEstouro
                          ? 'bg-red-500'
                          : numFinito(posicao.ocupacaoPct) >= 90
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, numFinito(posicao.ocupacaoPct)))}%` }}
                    />
                  </div>
                </>
              )}

              {!posicao.alturaMedida && (
                <div className="text-[11px] text-amber-700 flex items-center justify-between gap-2">
                  <span>Altura estimada — confirme na trena em Configuração.</span>
                  <button
                    type="button"
                    onClick={() => setAba('config')}
                    className="underline font-semibold cursor-pointer shrink-0"
                  >
                    Configurar
                  </button>
                </div>
              )}

              {posicao.temEstouro && (
                <div className="flex items-center gap-1.5 text-red-700 font-semibold text-[11px]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Há estouro de largura ou altura neste vão.
                </div>
              )}
            </div>

            {/* Palete 3D girável 360° */}
            <div className="panel-card !p-3 space-y-2">
              <DesenhoPalete3dGiravel
                posicao={posicao}
                posicoes={posicoes}
                produtos={produtos}
                caixas={caixas}
              />
            </div>

            {/* Lista compacta de itens do vão */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-zinc-800 uppercase tracking-wider text-[11px]">
                  Produtos no vão ({posicao.itens.length})
                </h4>
                {canEdit && (tipoVaoAtual === 'padrao' || posicao.itens.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setFormAddAberto((v) => !v)}
                    className="px-2.5 py-1.5 min-h-[34px] max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {formAddAberto ? 'Fechar' : 'Adicionar produto'}
                  </button>
                )}
              </div>

              {canEdit && formAddAberto && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2.5">
                  <input
                    type="text"
                    value={buscaProd}
                    onChange={(e) => setBuscaProd(e.target.value)}
                    placeholder="Buscar por código, nome ou código de barras..."
                    className="w-full px-3 py-2 border border-zinc-200 rounded-xl text-xs bg-white"
                  />
                  <select
                    value={prodSelecionado}
                    onChange={(e) => setProdSelecionado(e.target.value)}
                    className="w-full px-3 py-2 border border-zinc-200 rounded-xl text-xs bg-white"
                  >
                    <option value="">Selecione um produto ({candidatos.length})...</option>
                    {candidatos.map((p) => (
                      <option key={p.codigo} value={p.codigo}>
                        {p.codigo} — {p.descricao}
                        {p.caixaCodigo ? ` [CX ${p.caixaCodigo}]` : ' [Sem caixa]'}
                      </option>
                    ))}
                  </select>

                  {produtoEscolhido && (
                    <div className="space-y-2 bg-white border border-zinc-200 rounded-xl p-2.5">
                      {!produtoEscolhido.caixaId && (
                        <div className="text-amber-800 font-semibold text-[11px]">
                          Produto ainda sem caixa vinculada (vincule em Caixas & Dimensões).
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5">
                          <span className="font-semibold text-zinc-600">Fileiras:</span>
                          <input
                            type="number"
                            min={1}
                            value={novoFileiras}
                            onChange={(e) =>
                              setNovoFileiras(parseIntSafe(e.target.value, 1, 1))
                            }
                            className="w-16 px-2 py-1 border border-zinc-200 rounded-lg bg-white font-mono"
                          />
                        </label>
                        <label className="flex items-center gap-1.5">
                          <span className="font-semibold text-zinc-600">Camadas:</span>
                          <input
                            type="number"
                            min={1}
                            value={novoCamadas}
                            onChange={(e) =>
                              setNovoCamadas(parseIntSafe(e.target.value, 1, 1))
                            }
                            className="w-16 px-2 py-1 border border-zinc-200 rounded-lg bg-white font-mono"
                          />
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={novoFixado}
                            onChange={(e) => setNovoFixado(e.target.checked)}
                          />
                          <span className="font-semibold text-zinc-700">Fixar</span>
                        </label>
                      </div>
                      {previaLarguraNovo !== null && (
                        <div className="text-[11px] text-zinc-700 font-mono">
                          {novoFileiras} fil. × {novoCamadas} cam. · {numFinito(previaLarguraNovo).toFixed(1)} cm
                          {previaCaixasNovo !== null ? ` · ${previaCaixasNovo} cx` : ''} (livre:{' '}
                          {numFinito(posicao.larguraLivreCm).toFixed(1)} cm)
                        </div>
                      )}
                      {produtoForaDasLinhasDaEstante(produtoEscolhido, estruturaAtiva, posicao) && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
                          <span>
                            {(posicao.linhasPermitidas?.length ?? 0) > 0
                              ? 'Este vão/andar é dedicado às linhas '
                              : 'Esta prateleira é dedicada às linhas '}
                            <strong>
                              {linhasEfetivasPosicao(posicao, estruturaAtiva)
                                .map((lp) => rotuloGrupoAlocacao(lp, linhasConfigs))
                                .join(', ')}
                            </strong>
                            .
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={salvandoNovo}
                        onClick={adicionarProduto}
                        className="w-full py-2 min-h-[40px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white font-bold flex items-center justify-center gap-1.5 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Plus className="h-4 w-4" />
                        {salvandoNovo ? 'Adicionando...' : `Adicionar em ${posicao.codigo}`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {posicao.itens.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-zinc-300 text-zinc-500 text-center">
                  Vão vazio.
                  {canEdit && tipoVaoAtual !== 'padrao' && (
                    <span className="block mt-1">
                      Uso atual: <strong>{tipoVaoAtual === 'misto' ? 'Palete Misto' : 'Reservado'}</strong> (altere em Configuração para alocar SKUs).
                    </span>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {posicao.itens.map((item) => {
                    const ed = edicoes[item.id] ?? {
                      fileiras: item.fileirasLargura,
                      camadas: item.camadasAltura,
                      fixado: item.fixado,
                      amarracao: item.orientacaoModo ?? 'auto',
                      apoiadoSobre: item.empilhadoSobre ?? null,
                    };
                    const cx = item.caixaId ? caixasById.get(item.caixaId) : undefined;
                    const largPrev = cx ? ed.fileiras * numFinito(cx.larguraCm) : numFinito(item.larguraOcupadaCm);
                    const altPrev = cx ? ed.camadas * numFinito(cx.alturaCm) : numFinito(item.alturaOcupadaCm);
                    const totalCxPrev = cx
                      ? ed.fileiras * numFinito(item.caixasComprimento) * ed.camadas
                      : numFinito(item.totalCaixas);
                    const totalUnPrev = item.qtdeCx ? totalCxPrev * numFinito(item.qtdeCx) : numFinito(item.totalUnidades);
                    const estouroPrev = cx ? altPrev > posicao.alturaCm + 1e-6 : item.estouroAltura;
                    const prodItem = prodPorCodigo.get(item.produtoCodigo);
                    const outrasBases = posicao.itens.filter(
                      (o) => o.produtoCodigo !== item.produtoCodigo && !o.empilhadoSobre,
                    );
                    const cxPodeGirar = cx?.podeGirar !== false;

                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-zinc-200 bg-white p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-zinc-900">
                                {item.produtoCodigo}
                              </span>
                              {item.caixaCodigo && (
                                <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-semibold text-[11px]">
                                  CX {item.caixaCodigo}
                                </span>
                              )}
                              {item.amarrado && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold text-[11px]">
                                  {item.apoioPct != null && Number.isFinite(item.apoioPct)
                                    ? `Amarrado · ${Math.round(numFinito(item.apoioPct))}%`
                                    : 'Amarrado'}
                                </span>
                              )}
                              {!item.amarrado && item.orientacaoEfetiva === 'rotacionado' && (
                                <span className="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-semibold text-[11px]">
                                  Girado 90°
                                </span>
                              )}
                              {item.empilhadoSobre && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold text-[11px]">
                                  Apoiado sobre {item.empilhadoSobre}
                                </span>
                              )}
                              {(prodItem?.opPendenteCaixas ?? 0) > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 font-semibold text-[11px]">
                                  +{prodItem?.opPendenteCaixas} cx prev.
                                </span>
                              )}
                              {estouroPrev && <StatusBadge variante="critico">Estouro vão</StatusBadge>}
                            </div>
                            <p className="text-zinc-700 font-medium truncate mt-0.5">
                              {item.produtoDescricao}
                            </p>
                            {item.amarrado === false &&
                              numFinito(item.camadasAltura, 1) >= 2 &&
                              Boolean(item.motivoAplicacao?.trim()) && (
                                <p
                                  className="text-xs text-zinc-500 mt-0.5 leading-snug"
                                  title={item.motivoAplicacao}
                                >
                                  Sem amarração: {resumirMotivoAplicacao(item.motivoAplicacao)}
                                </p>
                              )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1 shrink-0">
                            {onAbrirFichaProduto && (
                              <button
                                type="button"
                                onClick={() => onAbrirFichaProduto(item.produtoCodigo)}
                                className="px-2 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <FileText className="h-3 w-3" /> Ficha
                              </button>
                            )}
                            {prodItem?.ehKit && onAbrirKit && (
                              <button
                                type="button"
                                onClick={() => onAbrirKit(item.produtoCodigo, item.produtoDescricao)}
                                className="px-2 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Package className="h-3 w-3" /> Kit
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEdicoes((prev) => ({
                                    ...prev,
                                    [item.id]: { ...ed, fixado: !ed.fixado },
                                  }))
                                }
                                title={
                                  ed.fixado
                                    ? 'Fixado (organização automática não move)'
                                    : 'Livre (organização automática pode ajustar)'
                                }
                                className={`px-2 py-1 min-h-[32px] max-sm:min-h-[44px] rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                  ed.fixado
                                    ? 'bg-zinc-900 text-white border-zinc-900'
                                    : 'bg-white text-zinc-600 border-zinc-200'
                                }`}
                              >
                                {ed.fixado ? (
                                  <Lock className="h-3 w-3" />
                                ) : (
                                  <Unlock className="h-3 w-3" />
                                )}
                                {ed.fixado ? 'Fixo' : 'Livre'}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <label className="flex items-center gap-1">
                              <span className="text-zinc-500 font-semibold">Fileiras:</span>
                              <input
                                type="number"
                                min={1}
                                disabled={!canEdit}
                                value={ed.fileiras}
                                onChange={(e) =>
                                  setEdicoes((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...ed,
                                      fileiras: parseIntSafe(e.target.value, 1, 1),
                                    },
                                  }))
                                }
                                className="w-14 px-2 py-1 border border-zinc-200 rounded-lg font-mono text-zinc-900"
                              />
                            </label>
                            <label className="flex items-center gap-1">
                              <span className="text-zinc-500 font-semibold">Camadas:</span>
                              <input
                                type="number"
                                min={1}
                                max={Math.max(1, item.maxCamadas || 10)}
                                disabled={!canEdit}
                                value={ed.camadas}
                                onChange={(e) =>
                                  setEdicoes((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...ed,
                                      camadas: parseIntSafe(e.target.value, 1, 1),
                                    },
                                  }))
                                }
                                className="w-14 px-2 py-1 border border-zinc-200 rounded-lg font-mono text-zinc-900"
                              />
                            </label>
                            <span className="text-zinc-600 font-mono text-[11px]">
                              {numFinito(largPrev).toFixed(0)} cm · {totalCxPrev} cx ·{' '}
                              {Math.round(numFinito(totalUnPrev)).toLocaleString('pt-BR')} un
                            </span>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              disabled={salvandoItemId !== null}
                              onClick={() => salvarItemExistente(item.id, item.produtoCodigo)}
                              className="px-2.5 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                            >
                              <Save className="h-3.5 w-3.5" />{' '}
                              {salvandoItemId === item.id ? 'Salvando...' : 'Salvar'}
                            </button>
                          )}
                        </div>

                        {canEdit && (
                          <details className="pt-1.5 border-t border-zinc-100 group">
                            <summary className="cursor-pointer list-none text-[11px] font-semibold text-zinc-500 hover:text-zinc-800 inline-flex items-center gap-1 min-h-[32px] max-sm:min-h-[44px]">
                              <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                              Ajustar amarração, mover ou remover
                            </summary>
                            <div className="mt-2.5 space-y-2.5">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <label className="flex items-center gap-1.5">
                                  <span className="text-zinc-500 font-semibold shrink-0">
                                    Amarração:
                                  </span>
                                  <select
                                    aria-label={`Amarração de ${item.produtoCodigo}`}
                                    value={ed.amarracao}
                                    onChange={(e) =>
                                      setEdicoes((prev) => ({
                                        ...prev,
                                        [item.id]: { ...ed, amarracao: e.target.value },
                                      }))
                                    }
                                    className="flex-1 min-w-0 px-2 py-1 border border-zinc-200 rounded-lg bg-zinc-50 text-xs"
                                  >
                                    <option value="auto">Automática</option>
                                    <option value="normal">Alinhado (0°)</option>
                                    <option value="rotacionado" disabled={!cxPodeGirar}>
                                      Girado 90°
                                    </option>
                                    <option value="amarracao" disabled={!cxPodeGirar}>
                                      Amarração cruzada
                                    </option>
                                  </select>
                                </label>
                                {outrasBases.length > 0 && (
                                  <label className="flex items-center gap-1.5">
                                    <span className="text-zinc-500 font-semibold shrink-0">
                                      Apoiado sobre:
                                    </span>
                                    <select
                                      aria-label={`Apoio vertical de ${item.produtoCodigo}`}
                                      value={ed.apoiadoSobre ?? ''}
                                      onChange={(e) =>
                                        setEdicoes((prev) => ({
                                          ...prev,
                                          [item.id]: {
                                            ...ed,
                                            apoiadoSobre: e.target.value || null,
                                          },
                                        }))
                                      }
                                      className="flex-1 min-w-0 px-2 py-1 border border-zinc-200 rounded-lg bg-zinc-50 text-xs font-mono"
                                    >
                                      <option value="">Base do palete</option>
                                      {outrasBases.map((b) => (
                                        <option key={`bs-${b.id}`} value={b.produtoCodigo}>
                                          Sobre {b.produtoCodigo}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <select
                                  aria-label={`Destino para mover ${item.produtoCodigo}`}
                                  value={destinoMover[item.id] ?? ''}
                                  onChange={(e) =>
                                    setDestinoMover((m) => ({ ...m, [item.id]: e.target.value }))
                                  }
                                  className="flex-1 min-w-[140px] px-2 py-1.5 border border-zinc-200 rounded-lg bg-zinc-50 text-xs font-mono"
                                >
                                  <option value="">Mover / duplicar para vão...</option>
                                  {destinosDisponiveis.map((d) => (
                                    <option key={d.id} value={d.id}>
                                      {d.codigo} ({d.papel === 'pulmao' ? 'Pulmão' : 'Picking'} · livre{' '}
                                      {numFinito(d.larguraLivreCm).toFixed(0)}cm)
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={!destinoMover[item.id] || movendoId !== null}
                                  onClick={() => moverOuDuplicarItem(item.id, false)}
                                  className="px-2.5 py-1.5 max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ArrowRight className="h-3 w-3" /> Mover
                                </button>
                                <button
                                  type="button"
                                  disabled={!destinoMover[item.id] || movendoId !== null}
                                  onClick={() => moverOuDuplicarItem(item.id, true)}
                                  className="px-2.5 py-1.5 max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Copy className="h-3 w-3" /> Duplicar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removerItem(item.id, item.produtoCodigo)}
                                  className="ml-auto px-2.5 py-1.5 max-sm:min-h-[44px] max-sm:min-w-[44px] rounded-lg border border-red-200 text-red-600 hover:bg-red-50 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" /> Remover
                                </button>
                              </div>
                            </div>
                          </details>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {aba === 'lotes' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-bold text-zinc-800 uppercase tracking-wider text-[11px] inline-flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5" />
                Lotes neste vão — FEFO ({qtdLotes})
              </h4>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setFormLoteAberto((v) => !v)}
                  className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {formLoteAberto ? 'Fechar formulário' : 'Dar entrada / Registrar lote'}
                </button>
              )}
            </div>

            {canEdit && formLoteAberto && (
              <div className="panel-card !p-3 space-y-2.5 bg-zinc-50/70">
                <label className="block space-y-1">
                  <span className="font-semibold text-zinc-600 block">Produto</span>
                  <select
                    value={loteProdCodigo}
                    onChange={(e) => setLoteProdCodigo(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white text-xs"
                  >
                    <option value="">Selecione o produto...</option>
                    {posicao.itens.map((it) => (
                      <option key={`lp-it-${it.id}`} value={it.produtoCodigo}>
                        {it.produtoCodigo} — {it.produtoDescricao}
                      </option>
                    ))}
                    {candidatos.map((p) => (
                      <option key={`lp-cd-${p.codigo}`} value={p.codigo}>
                        {p.codigo} — {p.descricao}
                      </option>
                    ))}
                  </select>
                </label>

                {loteProdCodigo && (carregandoLotesErp || lotesErp.length > 0) && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-zinc-500 block">
                      {carregandoLotesErp
                        ? 'Buscando lotes do ERP...'
                        : 'Lotes recentes do ERP (clique para preencher):'}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {lotesErp.map((le) => (
                        <button
                          key={`erp-l-${le.lote}`}
                          type="button"
                          onClick={() => {
                            setLoteNum(le.lote);
                            setLoteDataFab(le.dataFabricacao ?? '');
                            setLoteDataVal(le.dataValidadeSugerida ?? '');
                          }}
                          className="px-2 py-1 max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 font-mono text-[11px] font-semibold text-zinc-800 cursor-pointer inline-flex items-center gap-1"
                        >
                          <span>
                            #{le.lote}
                            {le.dataValidadeSugerida ? ` · val. ${le.dataValidadeSugerida}` : ''}
                          </span>
                          {le.statusErp && (
                            <span
                              className={`text-[11px] font-bold ${
                                le.statusErp === 'EA' ? 'text-emerald-700' : 'text-zinc-500'
                              }`}
                            >
                              {le.statusErp}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="font-semibold text-zinc-600 block">Lote</span>
                    <input
                      type="text"
                      value={loteNum}
                      onChange={(e) => setLoteNum(e.target.value)}
                      placeholder="Ex.: 15885"
                      className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-zinc-600 block">Caixas</span>
                    <input
                      type="number"
                      min={1}
                      value={loteCaixas}
                      onChange={(e) =>
                        setLoteCaixas(parseIntSafe(e.target.value, 1, 1))
                      }
                      className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-zinc-600 block">Fabricação</span>
                    <input
                      type="date"
                      value={loteDataFab}
                      onChange={(e) => setLoteDataFab(e.target.value)}
                      className="w-full px-2 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-zinc-600 block">Validade</span>
                    <input
                      type="date"
                      value={loteDataVal}
                      onChange={(e) => setLoteDataVal(e.target.value)}
                      className="w-full px-2 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  <button
                    type="button"
                    disabled={salvandoLote}
                    onClick={() => setFormLoteAberto(false)}
                    className="px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-white text-zinc-600 font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={salvandoLote}
                    onClick={salvarNovoLote}
                    className="px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {salvandoLote ? 'Salvando...' : 'Salvar lote'}
                  </button>
                </div>
              </div>
            )}

            {qtdLotes === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-center text-zinc-500">
                Nenhum lote registrado neste vão.
              </div>
            ) : (
              <div className="space-y-2">
                {(posicao.lotes ?? []).map((l) => {
                  const statusVal = classificarStatusValidade(
                    l.statusValidade,
                    l.diasParaVencer,
                    l.dataValidade,
                  );
                  const loteReal = ehLoteErpReal(l.lote);
                  return (
                    <div
                      key={l.id}
                      className="rounded-xl border border-zinc-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {loteReal && onAbrirLoteErp ? (
                            <button
                              type="button"
                              onClick={() => onAbrirLoteErp(l.lote)}
                              className="font-mono font-bold text-zinc-900 underline hover:text-zinc-600 cursor-pointer"
                              title="Abrir detalhes do lote no ERP"
                            >
                              Lote #{l.lote}
                            </button>
                          ) : (
                            <span className="font-mono font-bold text-zinc-900">
                              Lote #{l.lote}
                            </span>
                          )}
                          <span className="font-mono text-zinc-600">{l.produtoCodigo}</span>
                          <StatusBadge variante={statusVal.variante}>{statusVal.label}</StatusBadge>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-bold text-zinc-800">
                            {l.caixas} cx · Val. {formatarDataBr(l.dataValidade)}
                          </span>
                          {loteReal && onAbrirLoteErp && (
                            <button
                              type="button"
                              onClick={() => onAbrirLoteErp(l.lote)}
                              className="px-2 py-1 max-sm:min-h-[44px] rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-semibold text-zinc-700 cursor-pointer"
                            >
                              Ver lote
                            </button>
                          )}
                        </div>
                      </div>

                      {canEdit && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-100">
                          <select
                            aria-label={`Destino para mover lote ${l.lote}`}
                            value={destinoMoverLote[l.id] ?? ''}
                            onChange={(e) =>
                              setDestinoMoverLote((m) => ({ ...m, [l.id]: e.target.value }))
                            }
                            className="flex-1 min-w-[130px] px-2 py-1 border border-zinc-200 rounded-lg bg-zinc-50 font-mono text-[11px]"
                          >
                            <option value="">Mover lote para vão...</option>
                            {destinosDisponiveis.map((d) => (
                              <option key={`ml-${d.id}`} value={d.id}>
                                {d.codigo} ({d.papel === 'pulmao' ? 'Pulmão' : 'Picking'})
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={1}
                            max={l.caixas}
                            value={qtdMoverLote[l.id] ?? l.caixas}
                            onChange={(e) =>
                              setQtdMoverLote((q) => ({
                                ...q,
                                [l.id]: parseIntSafe(
                                  e.target.value,
                                  1,
                                  1,
                                  Math.max(1, numFinito(l.caixas, 1)),
                                ),
                              }))
                            }
                            className="w-14 px-2 py-1 border border-zinc-200 rounded-lg bg-white font-mono text-[11px]"
                          />
                          <button
                            type="button"
                            disabled={!destinoMoverLote[l.id] || movendoLoteId !== null}
                            onClick={() => moverLote(l.id, l.caixas)}
                            className="px-2.5 py-1 max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 font-semibold text-zinc-800 disabled:opacity-40 cursor-pointer"
                          >
                            Mover
                          </button>
                          <button
                            type="button"
                            onClick={() => removerLote(l.id, l.lote, l.produtoCodigo)}
                            className="p-1.5 max-sm:min-h-[44px] max-sm:min-w-[44px] inline-flex items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                            title="Remover lote"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {aba === 'config' && (
          <div className="space-y-4">
            {/* Medidas na trena e papel do vão */}
            <div className="panel-card !p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold text-zinc-800 uppercase tracking-wider text-[11px]">
                  Medidas na trena e papel
                </h4>
                <StatusBadge variante={posicao.alturaMedida ? 'saudavel' : 'aguardando'}>
                  {posicao.alturaMedida ? 'Medido na trena' : 'Estimado'}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <label className="space-y-1">
                  <span className="text-zinc-500 font-semibold block">Altura vão (cm)</span>
                  <input
                    type="number"
                    step="0.1"
                    disabled={!canEdit}
                    value={alturaCm}
                    onChange={(e) => setAlturaCm(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-500 font-semibold block">Largura (cm)</span>
                  <input
                    type="number"
                    step="0.1"
                    disabled={!canEdit}
                    value={larguraCm}
                    onChange={(e) => setLarguraCm(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-500 font-semibold block">Comp. (cm)</span>
                  <input
                    type="number"
                    step="0.1"
                    disabled={!canEdit}
                    value={comprimentoCm}
                    onChange={(e) => setComprimentoCm(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-mono disabled:bg-zinc-50"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-500 font-semibold block">Papel</span>
                  <select
                    disabled={!canEdit}
                    value={papel}
                    onChange={(e) =>
                      setPapel(e.target.value === 'pulmao' ? 'pulmao' : 'picking')
                    }
                    className="w-full px-2.5 py-1.5 border border-zinc-200 rounded-lg bg-white font-semibold disabled:bg-zinc-50"
                  >
                    <option value="picking">Varejo (Picking)</option>
                    <option value="pulmao">Pulmão</option>
                  </select>
                </label>
              </div>
              <div className="space-y-2 pt-1 border-t border-zinc-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-700">
                    Dedicação de linhas, kits e coloração
                  </span>
                  <StatusBadge variante={linhasPermitidas.length === 0 ? 'descontinuado' : 'ordem'}>
                    {linhasPermitidas.length === 0
                      ? 'Herda da prateleira'
                      : `${linhasPermitidas.length} dedicada(s)`}
                  </StatusBadge>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setLinhasPermitidas([])}
                    className={`px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border text-xs font-semibold cursor-pointer transition-colors disabled:opacity-60 ${
                      linhasPermitidas.length === 0
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    Herdar da prateleira
                    {(estruturaAtiva?.linhasPermitidas?.length ?? 0) > 0
                      ? ` (${estruturaAtiva!.linhasPermitidas.map((lp) => rotuloGrupoAlocacao(lp, linhasConfigs)).join(', ')})`
                      : ' (Geral)'}
                  </button>
                  {opcoesGruposDedicacao.map((op) => {
                    const marcada = linhasPermitidas.includes(op.valor);
                    return (
                      <label
                        key={op.valor}
                        className={`px-2.5 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border flex items-center gap-1.5 cursor-pointer text-xs font-semibold ${
                          !canEdit ? 'opacity-60 pointer-events-none' : ''
                        } ${
                          marcada
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={marcada}
                          onChange={() =>
                            setLinhasPermitidas((prev) =>
                              prev.includes(op.valor)
                                ? prev.filter((x) => x !== op.valor)
                                : [...prev, op.valor],
                            )
                          }
                        />
                        <span>{op.rotulo}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              {canEdit && (
                <>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-2 text-zinc-700 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={alturaMedida}
                          onChange={(e) => setAlturaMedida(e.target.checked)}
                        />
                        <span>Medido na trena</span>
                      </label>
                      <label className="flex items-center gap-2 text-zinc-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={aplicarAndar}
                          onChange={(e) => setAplicarAndar(e.target.checked)}
                        />
                        <span>Aplicar ao andar inteiro ({posicao.andar}º)</span>
                      </label>
                    </div>
                    {aplicarAndar && (
                      <p className="text-[11px] text-zinc-500 leading-snug">
                        Aplica altura, trena, largura, comp., papel, dedicação e fracionamento ao andar inteiro (obs., uso especial e reserva ficam só neste vão).
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={salvandoPos}
                    onClick={salvarPosicaoProps}
                    className="px-3 py-2 min-h-[38px] max-sm:min-h-[44px] rounded-xl bg-zinc-900 text-white hover:bg-zinc-800 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {salvandoPos ? 'Salvando...' : 'Salvar medidas e papel'}
                  </button>
                </>
              )}
            </div>

            {/* Uso especial do vão */}
            {canEdit && (
              <div className="panel-card !p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-zinc-800 uppercase tracking-wider text-[11px]">
                    Uso especial do vão
                  </h4>
                  {posicao.itens.length > 0 && tipoOcupacao !== 'padrao' && (
                    <span className="text-[11px] text-amber-700 font-semibold">
                      Há itens vinculados até serem removidos.
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'padrao', rotulo: 'Padrão' },
                      { id: 'misto', rotulo: 'Palete misto' },
                      { id: 'reservado', rotulo: 'Reservado' },
                    ] as const
                  ).map((op) => {
                    const ativo = tipoOcupacao === op.id;
                    return (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => setTipoOcupacao(op.id)}
                        className={`px-3 py-1.5 min-h-[38px] max-sm:min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                          ativo
                            ? 'bg-zinc-900 text-white border-zinc-900'
                            : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                        }`}
                      >
                        {op.rotulo}
                      </button>
                    );
                  })}
                </div>

                {tipoOcupacao === 'misto' && (
                  <div className="space-y-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 p-2.5">
                    <label className="block space-y-1">
                      <span className="font-semibold text-zinc-600 block">
                        Descrição livre do palete
                      </span>
                      <input
                        type="text"
                        value={etiquetaLivre}
                        onChange={(e) => setEtiquetaLivre(e.target.value)}
                        placeholder="Ex.: Sobras de lote + material feira"
                        className="w-full px-3 py-2 border border-zinc-200 rounded-xl bg-white text-xs"
                      />
                    </label>
                    <div className="space-y-1">
                      <span className="font-semibold text-zinc-600 block">
                        Ocupação estimada do vão
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {[25, 50, 75, 100].map((pct) => {
                          const sel = Math.round(numFinito(ocupacaoManualPct)) === pct;
                          return (
                            <button
                              key={`pct-${pct}`}
                              type="button"
                              onClick={() => setOcupacaoManualPct(pct)}
                              className={`px-3 py-1.5 min-h-[36px] max-sm:min-h-[44px] rounded-lg border font-mono text-xs font-semibold cursor-pointer ${
                                sel
                                  ? 'bg-zinc-900 text-white border-zinc-900'
                                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                              }`}
                            >
                              {pct}%
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {tipoOcupacao === 'reservado' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-xl border border-amber-200 bg-amber-50/50 p-2.5">
                    <label className="sm:col-span-2 space-y-1">
                      <span className="font-semibold text-zinc-700 block">Motivo da reserva</span>
                      <input
                        type="text"
                        value={reservaMotivo}
                        onChange={(e) => setReservaMotivo(e.target.value)}
                        placeholder="Ex.: Pedido Coloração #26936"
                        className="w-full px-3 py-2 border border-zinc-200 rounded-xl bg-white text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold text-zinc-700 block">Previsão (opc.)</span>
                      <input
                        type="text"
                        value={reservaAte}
                        onChange={(e) => setReservaAte(e.target.value)}
                        placeholder="Ex.: 05/12"
                        className="w-full px-3 py-2 border border-zinc-200 rounded-xl bg-white text-xs font-mono"
                      />
                    </label>
                  </div>
                )}

                <label className="flex items-start gap-2 text-zinc-700 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={compartilhadoFracionado}
                    onChange={(e) => setCompartilhadoFracionado(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-zinc-800">Compartilhado</strong>
                    <span className="block text-[11px] text-zinc-500">
                      Permite dividir o vão entre vários itens de menor giro sem travar por largura.
                    </span>
                  </span>
                </label>

                <button
                  type="button"
                  disabled={salvandoUso}
                  onClick={salvarUsoVao}
                  className="px-3 py-2 min-h-[38px] max-sm:min-h-[44px] rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {salvandoUso ? 'Salvando uso...' : 'Salvar uso do vão'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
