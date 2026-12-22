import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  Building2,
  CalendarClock,
  Download,
  Factory,
  Grid3X3,
  ListOrdered,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import AppLayout, { type SidebarItem } from '../../geral/components/layout/AppLayout';
import { BotaoAcao, ReportHeader } from '../../geral/components/ui/ReportKit';
import { useAviso } from '../../geral/components/ui/Aviso';
import { apiJson } from '../../geral/lib/http';
import { getAuthUser } from '../../geral/lib/auth';
import { canEditView } from '../../geral/lib/modules/permissions';
import { syncCurrentPageForView } from '../../geral/lib/viewLabels';
import type { LinhaBase } from '../../geral/lib/linhas';
import { usePreviaServidor } from '../../producao/lib/usePreviaServidor';
import { ProductDetailsDrawer } from '../../producao/gerenciamento/components/ProductDetailsDrawer';
import { LoteDetailsDrawer } from '../../producao/gerenciamento/components/LoteDetailsDrawer';
import KitCompositionDrawer from '../../producao/components/KitCompositionDrawer';
import { fetchPainelAlocacao } from './api';
import { baixarPlanilhaAlocacao } from './exportarPlanilha';
import { MapaEstantesTab } from './MapaEstantesTab';
import { CurvaAbcTab } from './CurvaAbcTab';
import { CaixasTab } from './CaixasTab';
import { GalpoesTab } from './GalpoesTab';
import { PosicaoDrawer } from './PosicaoDrawer';
import { ProdutoAlocacaoDrawer } from './ProdutoAlocacaoDrawer';
import { SugestaoDrawer } from './SugestaoDrawer';
import { ImportarPlanilhaDrawer } from './ImportarPlanilhaDrawer';
import { OpsChegandoDrawer } from './OpsChegandoDrawer';
import { OperacaoDiariaDrawer } from './OperacaoDiariaDrawer';
import { AlertasAlocacaoDrawer } from './AlertasAlocacaoDrawer';
import type { Caixa, PainelAlocacaoResponse, PosicaoComItens, ProdutoDimensao } from './types';
import { numFinito } from './utils';

const EMPTY_POSICOES: PosicaoComItens[] = [];
const EMPTY_PRODUTOS: ProdutoDimensao[] = [];
const EMPTY_CAIXAS: Caixa[] = [];

type TabId = 'mapa' | 'abc' | 'caixas' | 'galpoes';

export default function ExpedicaoAlocacaoView({
  onBackToHub,
}: {
  onBackToHub: () => void;
}) {
  const [aba, setAba] = useState<TabId>('mapa');

  const [estruturaId, setEstruturaId] = useState<string>('');
  const [janelaMeses, setJanelaMeses] = useState<number>(12);
  const [metaMeses, setMetaMeses] = useState<number>(2);
  const [usarMetaLinha, setUsarMetaLinha] = useState<boolean>(true);
  const [incluirInativos, setIncluirInativos] = useState<boolean>(false);

  const [painel, setPainel] = useState<PainelAlocacaoResponse | null>(null);
  const [linhasConfigs, setLinhasConfigs] = useState<LinhaBase[]>([]);
  const [produtosFiltradosExport, setProdutosFiltradosExport] = useState<
    ProdutoDimensao[] | undefined
  >(undefined);
  const [carregando, setCarregando] = useState<boolean>(true);

  const [posicaoIdSelecionada, setPosicaoIdSelecionada] = useState<string | null>(null);
  const [produtoCodigoSelecionado, setProdutoCodigoSelecionado] = useState<string | null>(null);
  const [sugestaoOpen, setSugestaoOpen] = useState<boolean>(false);
  const [importarOpen, setImportarOpen] = useState<boolean>(false);
  const [opsDrawerOpen, setOpsDrawerOpen] = useState<boolean>(false);
  const [operacaoFefoOpen, setOperacaoFefoOpen] = useState<boolean>(false);
  const [alertasOpen, setAlertasOpen] = useState<boolean>(false);
  const [fichaProdutoCodigo, setFichaProdutoCodigo] = useState<string | null>(null);
  const [loteDetalheNum, setLoteDetalheNum] = useState<string | null>(null);
  const [kitDetalhe, setKitDetalhe] = useState<{ codigo: string; descricao: string } | null>(null);

  const { avisar, aviso } = useAviso();
  const { pedir: pedirPrevia, elemento: elementoPrevia } = usePreviaServidor(avisar);
  const canEdit = canEditView(getAuthUser(), 'expedicao_alocacao');

  const painelReqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    syncCurrentPageForView('expedicao_alocacao');
  }, []);

  useEffect(() => {
    let cancelado = false;
    apiJson<LinhaBase[]>('/api/configs')
      .then((lista) => {
        if (!cancelado) setLinhasConfigs(Array.isArray(lista) ? lista : []);
      })
      .catch((e) => {
        if (!cancelado) {
          setLinhasConfigs([]);
          avisar(
            e instanceof Error ? e.message : 'Erro ao carregar configurações de linhas.',
            'erro',
          );
        }
      });
    return () => {
      cancelado = true;
    };
  }, [avisar]);

  const carregarComGuarda = useCallback(
    async (isCancelled?: () => boolean) => {
      const reqId = ++painelReqRef.current;
      const stale = () =>
        Boolean(isCancelled?.()) || !mountedRef.current || reqId !== painelReqRef.current;
      setCarregando(true);
      try {
        const dados = await fetchPainelAlocacao({
          estruturaId: estruturaId || undefined,
          janelaMeses,
          metaMeses,
          usarMetaLinha,
          incluirInativos,
        });
        if (stale()) return;
        setPainel(dados);
        if (!estruturaId && dados.estruturaAtivaId) {
          setEstruturaId(dados.estruturaAtivaId);
        }
      } catch (e) {
        if (stale()) return;
        avisar(e instanceof Error ? e.message : 'Erro ao carregar Alocação da Expedição.', 'erro');
      } finally {
        if (!stale()) {
          setCarregando(false);
        }
      }
    },
    [estruturaId, janelaMeses, metaMeses, usarMetaLinha, incluirInativos, avisar],
  );

  const carregar = useCallback(() => carregarComGuarda(), [carregarComGuarda]);

  useEffect(() => {
    let cancelado = false;
    void carregarComGuarda(() => cancelado);
    return () => {
      cancelado = true;
    };
  }, [carregarComGuarda]);

  const posicaoAtiva = useMemo(
    () => painel?.posicoes?.find((p) => p.id === posicaoIdSelecionada) ?? null,
    [painel?.posicoes, posicaoIdSelecionada],
  );
  const produtoAtivo = useMemo(
    () => painel?.produtos?.find((p) => p.codigo === produtoCodigoSelecionado) ?? null,
    [painel?.produtos, produtoCodigoSelecionado],
  );
  const estruturaAtivaObj = useMemo(
    () => painel?.estruturas?.find((e) => e.id === painel.estruturaAtivaId) ?? null,
    [painel?.estruturas, painel?.estruturaAtivaId],
  );

  const pendenciasCaixas = painel?.resumo
    ? numFinito(painel.resumo.semCaixa, 0) + numFinito(painel.resumo.semQtdeCx, 0)
    : 0;

  const sidebarItems: SidebarItem[] = useMemo(
    () => [
      { id: 'mapa', label: 'Mapa', icon: Grid3X3 },
      { id: 'abc', label: 'Curva ABC', icon: ListOrdered },
      {
        id: 'caixas',
        label: 'Caixas & Dimensões',
        icon: Box,
        badge: pendenciasCaixas > 0 ? pendenciasCaixas : undefined,
        badgeTone: pendenciasCaixas > 0 ? 'amber' : undefined,
      },
      { id: 'galpoes', label: 'Galpões & Regras', icon: Building2 },
    ],
    [pendenciasCaixas],
  );

  const exportarExcel = useCallback(() => {
    if (!painel) return;
    try {
      const arquivo = baixarPlanilhaAlocacao(painel, produtosFiltradosExport);
      avisar(`Planilha ${arquivo} gerada.`, 'sucesso');
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao exportar planilha.', 'erro');
    }
  }, [painel, produtosFiltradosExport, avisar]);

  const executarMovimento = useCallback(
    async (alocacaoId: string, destinoPosicaoId: string, copiar = false) => {
      await pedirPrevia({
        url: '/expedicao/alocacao/mover',
        init: {
          method: 'POST',
          body: JSON.stringify({ alocacaoId, destinoPosicaoId, copiar }),
        },
        titulo: copiar ? 'Duplicar alocação para outro vão' : 'Mover alocação para outro vão',
        confirmarRotulo: copiar ? 'Confirmar cópia' : 'Confirmar movimentação',
        linhas: (d) => {
          const r = d?.resultado ?? d ?? {};
          return [
            {
              titulo: `${r.produtoCodigo ?? 'Produto'} — ${r.produtoDescricao ?? ''}`,
              detalhe: `${r.origemPosicaoCodigo ?? 'Origem'} → ${r.destinoPosicaoCodigo ?? 'Destino'}`,
            },
            {
              titulo: 'Geometria ajustada no destino',
              detalhe: `${r.fileirasLargura ?? 1} fil. × ${r.camadasAltura ?? 1} cam. · orientação ${r.orientacaoModo ?? 'normal'}${r.somadoNoDestino ? ' (soma ao item já existente)' : ''}`,
            },
          ];
        },
        erroPadrao: 'Erro ao mover alocação.',
        aoConcluir: async (d) => {
          const r = d?.resultado ?? d ?? {};
          avisar(
            `${r.produtoCodigo ?? 'Produto'} ${copiar ? 'duplicado' : 'movido'} de ${
              r.origemPosicaoCodigo ?? 'origem'
            } para ${r.destinoPosicaoCodigo ?? 'destino'}.`,
            'sucesso',
          );
          await carregar();
        },
      });
    },
    [pedirPrevia, avisar, carregar],
  );

  const resumo = painel?.resumo;
  const alertasOperacionaisHeader = resumo
    ? numFinito(resumo.produtosSemEstoqueAlocados, 0) +
      numFinito(resumo.opsComAlertaEspaco, 0) +
      numFinito(resumo.alertasFefoCount, 0) +
      numFinito(resumo.linhaSemEstrutura, 0)
    : 0;
  const pendenciasCadastroHeader = resumo
    ? numFinito(resumo.vaosAlturaNaoMedidaCount, 0) +
      numFinito(resumo.caixasErpNaoCadastradasCount, 0) +
      numFinito(resumo.semCaixaAcabadosKits, 0) +
      numFinito(resumo.caixasIncompletasCount, 0)
    : 0;
  const emVisaoGeral = (painel?.estruturaAtivaId ?? estruturaId) === 'TODAS';

  const abrirPosicaoPorCodigo = useCallback(
    (codigo: string) => {
      const alvoCod = (codigo ?? '').toUpperCase();
      const alvo = painel?.posicoes?.find(
        (p) => (p.codigo ?? '').toUpperCase() === alvoCod,
      );
      if (!alvo) {
        avisar(`Vão ${codigo} não pertence à estrutura ativa.`, 'erro');
        return;
      }
      setPosicaoIdSelecionada(alvo.id);
    },
    [painel?.posicoes, avisar],
  );

  const handleSelectPosicao = useCallback((pos: PosicaoComItens) => {
    setPosicaoIdSelecionada(pos.id);
  }, []);

  const handleAbrirProduto = useCallback((p: ProdutoDimensao) => {
    setProdutoCodigoSelecionado(p.codigo);
  }, []);

  const handleAbrirFichaProduto = useCallback((codigo: string) => {
    setFichaProdutoCodigo(codigo);
  }, []);

  const handleAbrirKit = useCallback((codigo: string, descricao: string) => {
    setKitDetalhe({ codigo, descricao });
  }, []);

  const handleAbrirLoteErp = useCallback((lote: string) => {
    setLoteDetalheNum(lote);
  }, []);

  const handleChangeMeta = useCallback((m: number, usarLinha: boolean) => {
    setMetaMeses(m);
    setUsarMetaLinha(usarLinha);
  }, []);

  const handleAbrirSugestao = useCallback(() => {
    setSugestaoOpen(true);
  }, []);

  const handleVerNoMapa = useCallback((estId: string) => {
    setEstruturaId(estId);
    setAba('mapa');
  }, []);

  const handleAbrirImportar = useCallback(() => {
    setImportarOpen(true);
  }, []);

  const handleAbrirPosicaoOps = useCallback(
    (codigo: string) => {
      const alvoCod = (codigo ?? '').toUpperCase();
      const alvo = painel?.posicoes?.find(
        (p) => (p.codigo ?? '').toUpperCase() === alvoCod,
      );
      if (!alvo) {
        avisar(`Vão ${codigo} não pertence à estrutura ativa.`, 'erro');
        return;
      }
      setOpsDrawerOpen(false);
      setAba('mapa');
      setPosicaoIdSelecionada(alvo.id);
    },
    [painel?.posicoes, avisar],
  );

  const handleAbrirProdutoOps = useCallback((codigo: string) => {
    setOpsDrawerOpen(false);
    setProdutoCodigoSelecionado(codigo);
  }, []);

  const handleAbrirPosicaoFefo = useCallback((posId: string) => {
    setOperacaoFefoOpen(false);
    setAba('mapa');
    setPosicaoIdSelecionada(posId);
  }, []);

  const handleAbrirProdutoFefo = useCallback((codigo: string) => {
    setOperacaoFefoOpen(false);
    setProdutoCodigoSelecionado(codigo);
  }, []);

  const posicoesPainel = painel?.posicoes ?? EMPTY_POSICOES;
  const produtosPainel = painel?.produtos ?? EMPTY_PRODUTOS;
  const caixasPainel = painel?.caixas ?? EMPTY_CAIXAS;

  const vaosFixadosComEstouro = useMemo(
    () => posicoesPainel.filter((p) => p.temEstouro && p.itens?.some((i) => i.fixado)).length,
    [posicoesPainel],
  );

  const posOcupHeader =
    !emVisaoGeral && estruturaAtivaObj
      ? numFinito(estruturaAtivaObj.posicoesOcupadas, 0)
      : numFinito(resumo?.posicoesOcupadas, 0);
  const posTotalHeader =
    !emVisaoGeral && estruturaAtivaObj
      ? numFinito(estruturaAtivaObj.totalPosicoes, 0)
      : numFinito(resumo?.totalPosicoes, 0);
  const posPctHeader =
    !emVisaoGeral && estruturaAtivaObj
      ? Math.round(numFinito(estruturaAtivaObj.ocupacaoMediaPct, 0))
      : Math.round(numFinito(resumo?.ocupacaoMediaPct, 0));

  const subtitulo = resumo
    ? `${posOcupHeader}/${posTotalHeader} vãos · ${posPctHeader}%`
    : 'Alocação multi-galpão e Curva ABC';

  return (
    <AppLayout
      moduleTitle="Alocação e Endereços"
      onBackToHub={onBackToHub}
      sidebarItems={sidebarItems}
      activeTab={aba}
      onTabChange={(id) => setAba(id as TabId)}
    >
      {aviso}
      {elementoPrevia}

      <ReportHeader
        titulo="Alocação e Endereços"
        subtitulo={subtitulo}
        acoes={
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
            {resumo && (
              <BotaoAcao
                onClick={() => setOperacaoFefoOpen(true)}
                title="Abrir controle de lotes por validade (FEFO) e reposição Pulmão → Picking"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                FEFO
                {(resumo.lotesAlocadosCount ?? 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-zinc-100 text-zinc-700 font-mono text-[11px] font-bold">
                    {resumo.lotesAlocadosCount}
                  </span>
                )}
                {(resumo.alertasFefoCount ?? 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 font-mono text-[11px] font-bold">
                    {resumo.alertasFefoCount}
                  </span>
                )}
              </BotaoAcao>
            )}
            {resumo && (
              <BotaoAcao
                onClick={() => setOpsDrawerOpen(true)}
                title="Ver lotes chegando da Produção e comparar com espaço nos vãos"
              >
                <Factory className="h-3.5 w-3.5" />
                OPs
                {(resumo.opsChegandoCount ?? 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-zinc-100 text-zinc-700 font-mono text-[11px] font-bold">
                    {resumo.opsChegandoCount}
                  </span>
                )}
                {(resumo.opsComAlertaEspaco ?? 0) > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 font-mono text-[11px] font-bold">
                    {resumo.opsComAlertaEspaco}
                  </span>
                )}
              </BotaoAcao>
            )}
            {painel && (
              <BotaoAcao
                onClick={() => setAlertasOpen(true)}
                title={
                  pendenciasCadastroHeader > 0
                    ? `Abrir central de alertas (${alertasOperacionaisHeader} operacionais · ${pendenciasCadastroHeader} pendências de cadastro/trena)`
                    : 'Abrir central única de alertas operacionais (vãos, caixas, OPs, FEFO e linhas)'
                }
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Alertas
                {alertasOperacionaisHeader > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 font-mono text-[11px] font-bold">
                    {alertasOperacionaisHeader}
                  </span>
                )}
              </BotaoAcao>
            )}
            {canEdit && painel && (
              <BotaoAcao
                primario={!emVisaoGeral}
                onClick={() => {
                  if (emVisaoGeral) {
                    avisar(
                      'Selecione uma prateleira específica (não "Geral") para simular e aplicar a organização.',
                      'info',
                    );
                    return;
                  }
                  setSugestaoOpen(true);
                }}
                disabled={emVisaoGeral}
                title={
                  emVisaoGeral
                    ? 'Selecione uma prateleira específica (fora da Visão Geral) para organizar'
                    : 'Simular e aplicar organização automática nos vãos'
                }
              >
                <Sparkles className="h-3.5 w-3.5" />
                Organizar
              </BotaoAcao>
            )}
            <BotaoAcao onClick={exportarExcel} disabled={!painel}>
              <Download className="h-3.5 w-3.5" />
              Exportar .xlsx
            </BotaoAcao>
            <BotaoAcao
              onClick={() => void carregar()}
              disabled={carregando}
              aria-label="Atualizar"
              title="Atualizar"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${carregando ? 'animate-spin' : ''}`} />
            </BotaoAcao>
          </div>
        }
      />

      {carregando && !painel ? (
        <div className="panel-card p-10 text-center text-sm text-zinc-500">
          Carregando alocação multi-galpão, Curva ABC por linha e caixas do ERP...
        </div>
      ) : painel && Array.isArray(painel.estruturas) ? (
        <>
          {aba === 'mapa' && (
            <MapaEstantesTab
              estruturas={painel.estruturas}
              estruturaAtivaId={painel.estruturaAtivaId}
              onChangeEstrutura={setEstruturaId}
              posicoes={painel.posicoes}
              produtos={painel.produtos}
              caixas={painel.caixas}
              linhasConfigs={linhasConfigs}
              onSelectPosicao={handleSelectPosicao}
              onAbrirProduto={handleAbrirProduto}
              onAbrirFichaProduto={handleAbrirFichaProduto}
              onAbrirKit={handleAbrirKit}
            />
          )}

          {aba === 'abc' && (
            <CurvaAbcTab
              produtos={painel.produtos}
              linhasConfigs={linhasConfigs}
              janelaMeses={painel.janelaMeses}
              metaMeses={painel.metaMeses}
              usarMetaLinha={painel.usarMetaLinha}
              incluirInativos={incluirInativos}
              canEdit={canEdit}
              onChangeJanela={setJanelaMeses}
              onChangeMeta={handleChangeMeta}
              onChangeIncluirInativos={setIncluirInativos}
              onAbrirProduto={handleAbrirProduto}
              onAbrirFichaProduto={handleAbrirFichaProduto}
              onAbrirPosicaoCodigo={abrirPosicaoPorCodigo}
              onAbrirSugestao={handleAbrirSugestao}
              onSaved={carregar}
              avisar={avisar}
              pedirPrevia={pedirPrevia}
              onFiltroProdutosChange={setProdutosFiltradosExport}
            />
          )}

          {aba === 'caixas' && (
            <CaixasTab
              caixas={painel.caixas}
              produtos={painel.produtos}
              linhasConfigs={linhasConfigs}
              insumosCaixaErp={painel.insumosCaixaErp}
              canEdit={canEdit}
              onSaved={carregar}
              onAbrirProduto={handleAbrirProduto}
              onAbrirFichaProduto={handleAbrirFichaProduto}
              avisar={avisar}
              pedirPrevia={pedirPrevia}
            />
          )}

          {aba === 'galpoes' && (
            <GalpoesTab
              estruturaAtivaId={painel.estruturaAtivaId}
              onChangeEstrutura={setEstruturaId}
              estruturas={painel.estruturas}
              posicoes={painel.posicoes}
              atacadistas={painel.atacadistas}
              linhasConfigs={linhasConfigs}
              janelaMeses={painel.janelaMeses}
              canEdit={canEdit}
              onSaved={carregar}
              onVerNoMapa={handleVerNoMapa}
              onAbrirImportar={handleAbrirImportar}
              avisar={avisar}
              pedirPrevia={pedirPrevia}
            />
          )}
        </>
      ) : null}

      <PosicaoDrawer
        posicao={posicaoAtiva}
        estruturaAtiva={estruturaAtivaObj}
        linhasConfigs={linhasConfigs}
        posicoes={posicoesPainel}
        produtos={produtosPainel}
        caixas={caixasPainel}
        canEdit={canEdit}
        onClose={() => setPosicaoIdSelecionada(null)}
        onSaved={carregar}
        onMoverAlocacao={executarMovimento}
        onAbrirFichaProduto={handleAbrirFichaProduto}
        onAbrirLoteErp={handleAbrirLoteErp}
        onAbrirKit={handleAbrirKit}
        avisar={avisar}
        pedirPrevia={pedirPrevia}
      />

      <ProdutoAlocacaoDrawer
        produto={produtoAtivo}
        caixas={caixasPainel}
        posicoes={posicoesPainel}
        linhasConfigs={linhasConfigs}
        janelaMeses={painel?.janelaMeses ?? janelaMeses}
        canEdit={canEdit}
        onClose={() => setProdutoCodigoSelecionado(null)}
        onSaved={carregar}
        onAbrirPosicao={(posId) => {
          setProdutoCodigoSelecionado(null);
          setPosicaoIdSelecionada(posId);
        }}
        onAbrirFichaProduto={handleAbrirFichaProduto}
        onAbrirKit={handleAbrirKit}
        avisar={avisar}
      />

      <SugestaoDrawer
        open={sugestaoOpen}
        estruturaId={painel?.estruturaAtivaId ?? ''}
        estruturaAtiva={estruturaAtivaObj}
        janelaMeses={janelaMeses}
        metaMeses={metaMeses}
        usarMetaLinha={usarMetaLinha}
        linhasConfigs={linhasConfigs}
        vaosFixadosComEstouro={vaosFixadosComEstouro}
        onClose={() => setSugestaoOpen(false)}
        onApplied={carregar}
        avisar={avisar}
      />

      <ImportarPlanilhaDrawer
        open={importarOpen}
        estruturaId={painel?.estruturaAtivaId ?? ''}
        estruturaNome={estruturaAtivaObj?.nome ?? painel?.estruturaAtivaId ?? ''}
        onClose={() => setImportarOpen(false)}
        onApplied={carregar}
        avisar={avisar}
      />

      <OpsChegandoDrawer
        open={opsDrawerOpen}
        estruturaId={painel?.estruturaAtivaId ?? ''}
        posicoes={posicoesPainel}
        canEdit={canEdit}
        onClose={() => setOpsDrawerOpen(false)}
        onSaved={carregar}
        onAbrirPosicaoCodigo={handleAbrirPosicaoOps}
        onAbrirProdutoCodigo={handleAbrirProdutoOps}
        onAbrirFichaProduto={handleAbrirFichaProduto}
        onAbrirLoteErp={handleAbrirLoteErp}
        onAbrirSugestao={handleAbrirSugestao}
        avisar={avisar}
      />

      <OperacaoDiariaDrawer
        open={operacaoFefoOpen}
        estruturaId={painel?.estruturaAtivaId ?? ''}
        posicoes={posicoesPainel}
        produtos={produtosPainel}
        canEdit={canEdit}
        onClose={() => setOperacaoFefoOpen(false)}
        onSaved={carregar}
        onAbrirPosicaoId={handleAbrirPosicaoFefo}
        onAbrirProdutoCodigo={handleAbrirProdutoFefo}
        onAbrirFichaProduto={handleAbrirFichaProduto}
        onAbrirLoteErp={handleAbrirLoteErp}
        avisar={avisar}
      />

      <AlertasAlocacaoDrawer
        open={alertasOpen}
        estruturaId={painel?.estruturaAtivaId ?? 'TODAS'}
        onClose={() => setAlertasOpen(false)}
        onAbrirPosicaoId={(posId) => {
          setAba('mapa');
          setPosicaoIdSelecionada(posId);
        }}
        onAbrirProdutoCodigo={(codigo) => {
          setProdutoCodigoSelecionado(codigo);
        }}
        onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
        onIrParaCaixas={() => setAba('caixas')}
        onIrParaGalpoes={() => setAba('galpoes')}
        avisar={avisar}
      />

      <ProductDetailsDrawer
        productCode={fichaProdutoCodigo}
        isOpen={Boolean(fichaProdutoCodigo)}
        onClose={() => setFichaProdutoCodigo(null)}
        onOpenLoteDetails={(lote) => setLoteDetalheNum(lote)}
        onSelectProduct={(code) => setFichaProdutoCodigo(code)}
      />

      <KitCompositionDrawer
        isOpen={Boolean(kitDetalhe)}
        onClose={() => setKitDetalhe(null)}
        kitCodigo={kitDetalhe?.codigo ?? ''}
        kitDescricao={kitDetalhe?.descricao}
      />

      <LoteDetailsDrawer
        open={Boolean(loteDetalheNum)}
        loteNumber={loteDetalheNum}
        onClose={() => setLoteDetalheNum(null)}
        readOnly={true}
      />
    </AppLayout>
  );
}
