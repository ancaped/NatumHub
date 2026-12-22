import { useCallback, useEffect, useRef, useState } from 'react';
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
import type { PainelAlocacaoResponse, ProdutoDimensao } from './types';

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
        if (!cancelado) setLinhasConfigs(lista);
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

  const posicaoAtiva =
    painel?.posicoes?.find((p) => p.id === posicaoIdSelecionada) ?? null;
  const produtoAtivo =
    painel?.produtos?.find((p) => p.codigo === produtoCodigoSelecionado) ?? null;
  const estruturaAtivaObj = painel?.estruturas?.find((e) => e.id === painel.estruturaAtivaId) ?? null;

  const pendenciasCaixas = painel?.resumo ? (painel.resumo.semCaixa ?? 0) + (painel.resumo.semQtdeCx ?? 0) : 0;

  const sidebarItems: SidebarItem[] = [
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
  ];

  const exportarExcel = () => {
    if (!painel) return;
    try {
      const arquivo = baixarPlanilhaAlocacao(painel, produtosFiltradosExport);
      avisar(`Planilha ${arquivo} gerada.`, 'sucesso');
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'Erro ao exportar planilha.', 'erro');
    }
  };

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
    ? (resumo.produtosSemEstoqueAlocados ?? 0) +
      (resumo.opsComAlertaEspaco ?? 0) +
      (resumo.alertasFefoCount ?? 0) +
      (resumo.linhaSemEstrutura ?? 0)
    : 0;
  const pendenciasCadastroHeader = resumo
    ? (resumo.vaosAlturaNaoMedidaCount ?? 0) +
      (resumo.caixasErpNaoCadastradasCount ?? 0) +
      (resumo.semCaixaAcabadosKits ?? 0) +
      (resumo.caixasIncompletasCount ?? 0)
    : 0;
  const emVisaoGeral = (painel?.estruturaAtivaId ?? estruturaId) === 'TODAS';

  const abrirPosicaoPorCodigo = useCallback(
    (codigo: string) => {
      const alvo = painel?.posicoes?.find(
        (p) => p.codigo.toUpperCase() === codigo.toUpperCase(),
      );
      if (!alvo) {
        avisar(`Vão ${codigo} não pertence à estrutura ativa.`, 'erro');
        return;
      }
      setPosicaoIdSelecionada(alvo.id);
    },
    [painel?.posicoes, avisar],
  );

  const posOcupHeader =
    !emVisaoGeral && estruturaAtivaObj
      ? estruturaAtivaObj.posicoesOcupadas
      : (resumo?.posicoesOcupadas ?? 0);
  const posTotalHeader =
    !emVisaoGeral && estruturaAtivaObj
      ? estruturaAtivaObj.totalPosicoes
      : (resumo?.totalPosicoes ?? 0);
  const posPctHeader =
    !emVisaoGeral && estruturaAtivaObj
      ? Math.round(estruturaAtivaObj.ocupacaoMediaPct ?? 0)
      : Math.round(resumo?.ocupacaoMediaPct ?? 0);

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
              onSelectPosicao={(pos) => setPosicaoIdSelecionada(pos.id)}
              onAbrirProduto={(p) => setProdutoCodigoSelecionado(p.codigo)}
              onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
              onAbrirKit={(codigo, descricao) => setKitDetalhe({ codigo, descricao })}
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
              onChangeMeta={(m, usarLinha) => {
                setMetaMeses(m);
                setUsarMetaLinha(usarLinha);
              }}
              onChangeIncluirInativos={setIncluirInativos}
              onAbrirProduto={(p) => setProdutoCodigoSelecionado(p.codigo)}
              onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
              onAbrirPosicaoCodigo={abrirPosicaoPorCodigo}
              onAbrirSugestao={() => setSugestaoOpen(true)}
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
              onAbrirProduto={(p) => setProdutoCodigoSelecionado(p.codigo)}
              onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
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
              onVerNoMapa={(estId) => {
                setEstruturaId(estId);
                setAba('mapa');
              }}
              onAbrirImportar={() => setImportarOpen(true)}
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
        posicoes={painel?.posicoes ?? []}
        produtos={painel?.produtos ?? []}
        caixas={painel?.caixas ?? []}
        canEdit={canEdit}
        onClose={() => setPosicaoIdSelecionada(null)}
        onSaved={carregar}
        onMoverAlocacao={executarMovimento}
        onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
        onAbrirLoteErp={(lote) => setLoteDetalheNum(lote)}
        onAbrirKit={(codigo, descricao) => setKitDetalhe({ codigo, descricao })}
        avisar={avisar}
        pedirPrevia={pedirPrevia}
      />

      <ProdutoAlocacaoDrawer
        produto={produtoAtivo}
        caixas={painel?.caixas ?? []}
        posicoes={painel?.posicoes ?? []}
        linhasConfigs={linhasConfigs}
        janelaMeses={painel?.janelaMeses ?? janelaMeses}
        canEdit={canEdit}
        onClose={() => setProdutoCodigoSelecionado(null)}
        onSaved={carregar}
        onAbrirPosicao={(posId) => {
          setProdutoCodigoSelecionado(null);
          setPosicaoIdSelecionada(posId);
        }}
        onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
        onAbrirKit={(codigo, descricao) => setKitDetalhe({ codigo, descricao })}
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
        vaosFixadosComEstouro={
          painel?.posicoes?.filter((p) => p.temEstouro && p.itens?.some((i) => i.fixado)).length ?? 0
        }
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
        posicoes={painel?.posicoes ?? []}
        canEdit={canEdit}
        onClose={() => setOpsDrawerOpen(false)}
        onSaved={carregar}
        onAbrirPosicaoCodigo={(codigo) => {
          const alvo = painel?.posicoes?.find(
            (p) => p.codigo.toUpperCase() === codigo.toUpperCase(),
          );
          if (!alvo) {
            avisar(`Vão ${codigo} não pertence à estrutura ativa.`, 'erro');
            return;
          }
          setOpsDrawerOpen(false);
          setAba('mapa');
          setPosicaoIdSelecionada(alvo.id);
        }}
        onAbrirProdutoCodigo={(codigo) => {
          setOpsDrawerOpen(false);
          setProdutoCodigoSelecionado(codigo);
        }}
        onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
        onAbrirLoteErp={(lote) => setLoteDetalheNum(lote)}
        onAbrirSugestao={() => setSugestaoOpen(true)}
        avisar={avisar}
      />

      <OperacaoDiariaDrawer
        open={operacaoFefoOpen}
        estruturaId={painel?.estruturaAtivaId ?? ''}
        posicoes={painel?.posicoes ?? []}
        produtos={painel?.produtos ?? []}
        canEdit={canEdit}
        onClose={() => setOperacaoFefoOpen(false)}
        onSaved={carregar}
        onAbrirPosicaoId={(posId) => {
          setOperacaoFefoOpen(false);
          setAba('mapa');
          setPosicaoIdSelecionada(posId);
        }}
        onAbrirProdutoCodigo={(codigo) => {
          setOperacaoFefoOpen(false);
          setProdutoCodigoSelecionado(codigo);
        }}
        onAbrirFichaProduto={(codigo) => setFichaProdutoCodigo(codigo)}
        onAbrirLoteErp={(lote) => setLoteDetalheNum(lote)}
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
