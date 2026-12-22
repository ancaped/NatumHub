import { apiJson } from '../../geral/lib/http';
import { agruparLinhas, prefixosDaLinha, rotuloLinha, type LinhaBase } from '../../geral/lib/linhas';
import { numFinito } from './utils';
import type {
  AlertasAlocacaoResponse,
  AtualizarPosicaoInput,
  ClienteSugestao,
  Estrutura,
  HistoricoAlocacaoItem,
  ImportarMapaItemInput,
  ImportarMapaLoteResultado,
  LoteErpSugestao,
  MoverAlocacaoInput,
  OpsChegandoResponse,
  PainelAlocacaoResponse,
  Posicao,
  ProdutoCaixaLoteInput,
  ProdutoDimensao,
  ReposicaoFefoResponse,
  SugestaoResultado,
} from './types';

export interface GrupoDedicacaoOpcao {
  valor: string;
  rotulo: string;
}

/** Lista compartilhada de opções de dedicação (linhas principais, Coloração, Kits). */
export function opcoesGruposDedicacaoAlocacao(linhasConfigs: LinhaBase[]): GrupoDedicacaoOpcao[] {
  const linhasPrincipais = agruparLinhas(linhasConfigs)
    .filter((g) => g.nivel === 0)
    .map((g) => g.linha);
  const out: GrupoDedicacaoOpcao[] = [];
  for (const l of linhasPrincipais) {
    out.push({ valor: l.linha_prefix, rotulo: l.nome_linha });
  }
  out.push({ valor: 'coloracao', rotulo: 'Coloração' });
  out.push({ valor: 'kits', rotulo: 'Kits (todos)' });
  for (const l of linhasPrincipais) {
    out.push({ valor: `kits:${l.linha_prefix}`, rotulo: `Kits — ${l.nome_linha}` });
  }
  return out;
}

export function rotuloGrupoAlocacao(codigo: string, linhasConfigs: LinhaBase[]): string {
  const c = (codigo ?? '').trim();
  if (c === 'coloracao') return 'Coloração';
  if (c === 'kits') return 'Todos os Kits';
  if (c.startsWith('kits:')) {
    const base = c.slice(5);
    return `Kits — ${rotuloLinha(linhasConfigs, base)}`;
  }
  return rotuloLinha(linhasConfigs, c);
}

export function linhasEfetivasPosicao(
  posicao?: Pick<Posicao, 'linhasPermitidas'> | null,
  estrutura?: Pick<Estrutura, 'linhasPermitidas'> | null,
): string[] {
  const proprias = posicao?.linhasPermitidas ?? [];
  if (proprias.length > 0) return proprias;
  return estrutura?.linhasPermitidas ?? [];
}

export function produtoForaDasLinhasDaEstante(
  prod: ProdutoDimensao,
  estrutura?: Estrutura | null,
  posicao?: Posicao | null,
): boolean {
  const permitidas = linhasEfetivasPosicao(posicao, estrutura);
  if (permitidas.length === 0) return false;
  if (prod.ehColoracao) {
    return !permitidas.includes('coloracao');
  }
  if (prod.ehKit) {
    return !permitidas.some((a) => a === 'kits' || a === prod.grupoAlocacao);
  }
  const prefixoProd = prod.linhaPrefix ?? '';
  return !permitidas.some(
    (allowed) =>
      allowed === prod.grupoAlocacao ||
      prefixoProd === allowed ||
      prod.linhaPrincipal === allowed ||
      prefixoProd.startsWith(`${allowed}.`),
  );
}

/** Verifica se um item/produto pertence ao filtro rápido de Linha do Nexus (incluindo Kits e Coloração). */
export function itemCorrespondeLinhaFiltro(
  _produtoCodigo: string,
  linhaPrefixItem: string,
  prodMeta: ProdutoDimensao | undefined,
  linhaFiltro: string,
  linhasConfigs: LinhaBase[],
): boolean {
  if (!linhaFiltro || linhaFiltro === 'ALL') return true;
  if (linhaFiltro === 'kits') return Boolean(prodMeta?.ehKit);
  if (linhaFiltro === 'coloracao') return Boolean(prodMeta?.ehColoracao);
  if (linhaFiltro.startsWith('kits:')) {
    const base = linhaFiltro.slice(5);
    const pref = prodMeta?.linhaPrefix ?? linhaPrefixItem ?? '';
    return (
      Boolean(prodMeta?.ehKit) &&
      (prodMeta?.grupoAlocacao === linhaFiltro ||
        prodMeta?.linhaPrincipal === base ||
        pref === base ||
        pref.startsWith(`${base}.`))
    );
  }
  if (prodMeta?.ehKit || prodMeta?.ehColoracao) return false;
  const prefixos = new Set(prefixosDaLinha(linhasConfigs, linhaFiltro));
  const pref = prodMeta?.linhaPrefix ?? linhaPrefixItem ?? '';
  return (
    prefixos.has(pref) ||
    prodMeta?.linhaPrincipal === linhaFiltro ||
    prodMeta?.grupoAlocacao === linhaFiltro ||
    pref === linhaFiltro ||
    pref.startsWith(`${linhaFiltro}.`)
  );
}

/** Nome limpo da linha do produto usando `config_linhas` (`rotuloLinha`). */
export function rotuloLinhaLimpo(
  linhaPrefix: string | null | undefined,
  prodMeta: ProdutoDimensao | undefined,
  linhasConfigs: LinhaBase[],
): string {
  if (prodMeta?.ehColoracao) return 'Coloração';
  const pref = prodMeta?.linhaPrefix || linhaPrefix || '';
  const base = prodMeta?.linhaPrincipal || pref;
  if (prodMeta?.ehKit) {
    const rot = base ? rotuloLinha(linhasConfigs, base) : '';
    return rot && rot !== base ? `Kits · ${rot}` : 'Kits';
  }
  const rot = pref ? rotuloLinha(linhasConfigs, pref) : '';
  if (!rot || rot === pref) return prodMeta?.nomeLinha || pref || 'Linha';
  return rot;
}

export interface PainelParams {
  estruturaId?: string;
  janelaMeses: number;
  metaMeses: number;
  usarMetaLinha: boolean;
  incluirInativos: boolean;
}

export function fetchPainelAlocacao(params: PainelParams): Promise<PainelAlocacaoResponse> {
  const qs = new URLSearchParams();
  if (params.estruturaId) qs.set('estruturaId', params.estruturaId);
  qs.set('janelaMeses', String(numFinito(params.janelaMeses, 12)));
  qs.set('metaMeses', String(numFinito(params.metaMeses, 2)));
  qs.set('usarMetaLinha', String(Boolean(params.usarMetaLinha)));
  qs.set('incluirInativos', String(Boolean(params.incluirInativos)));
  return apiJson<PainelAlocacaoResponse>(`/expedicao/alocacao/painel?${qs.toString()}`);
}

export function fetchOpsChegando(params: {
  estruturaId?: string;
  etapa?: string;
  apenasAlertas?: boolean;
}): Promise<OpsChegandoResponse> {
  const qs = new URLSearchParams();
  if (params.estruturaId) qs.set('estruturaId', params.estruturaId);
  if (params.etapa) qs.set('etapa', params.etapa);
  if (params.apenasAlertas) qs.set('apenasAlertas', 'true');
  const s = qs.toString();
  return apiJson<OpsChegandoResponse>(`/expedicao/alocacao/ops-chegando${s ? `?${s}` : ''}`);
}

export function fetchReposicaoFefo(estruturaId?: string): Promise<ReposicaoFefoResponse> {
  const qs = new URLSearchParams();
  if (estruturaId) qs.set('estruturaId', estruturaId);
  const s = qs.toString();
  return apiJson<ReposicaoFefoResponse>(`/expedicao/alocacao/reposicao-fefo${s ? `?${s}` : ''}`);
}

export function fetchLotesErpProduto(codigo: string): Promise<LoteErpSugestao[]> {
  return apiJson<LoteErpSugestao[]>(
    `/expedicao/alocacao/produtos/${encodeURIComponent(codigo)}/lotes-erp`,
  );
}

export function salvarLotePosicao(
  body: {
    posicaoId: string;
    produtoCodigo: string;
    lote: string;
    caixas: number;
    dataFabricacao?: string | null;
    dataValidade?: string | null;
    observacoes?: string | null;
    garantirAlocacao?: boolean;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/lotes${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function moverLotePosicao(
  body: {
    loteId: string;
    destinoPosicaoId: string;
    caixas?: number;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson<{
    loteId: string;
    lote: string;
    produtoCodigo: string;
    origemPosicaoCodigo: string;
    destinoPosicaoCodigo: string;
    caixasMovidas: number;
    restanteOrigem: number;
  }>(`/expedicao/alocacao/lotes/mover${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function fetchClientesSugestao(search: string, janelaMeses: number): Promise<ClienteSugestao[]> {
  const qs = new URLSearchParams();
  const termo = (search ?? '').trim();
  if (termo) qs.set('search', termo);
  qs.set('janelaMeses', String(numFinito(janelaMeses, 12)));
  return apiJson<ClienteSugestao[]>(`/expedicao/alocacao/clientes-sugestao?${qs.toString()}`);
}

export function sugerirAlocacao(
  body: {
    estruturaId: string;
    janelaMeses: number;
    metaMeses: number;
    usarMetaLinha: boolean;
    linhaPrefix?: string;
    incluirSaindoDeLinha: boolean;
    manterFixados: boolean;
    limparNaoFixados: boolean;
    considerarOpsChegando?: boolean;
    pickingMinCaixas?: number;
    tetoCaixasSku?: number;
  },
  confirmar: boolean,
): Promise<SugestaoResultado> {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson<SugestaoResultado>(`/expedicao/alocacao/sugerir${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function salvarVinculoProdutoCaixa(
  codigo: string,
  body: {
    caixaId: string | null;
    qtdeCxManual: number | null;
    camadasOverride: number | null;
    observacoes: string | null;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/produtos/${encodeURIComponent(codigo)}/caixa${qs}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export function salvarAlocacaoPosicao(
  body: {
    posicaoId: string;
    produtoCodigo: string;
    fileirasLargura: number;
    camadasAltura: number;
    fixado: boolean;
    observacoes: string | null;
    orientacaoModo?: 'auto' | 'normal' | 'rotacionado' | 'amarracao' | string;
    empilhadoSobre?: string | null;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/alocacoes${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function atualizarPosicao(
  id: string,
  body: AtualizarPosicaoInput,
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/posicoes/${encodeURIComponent(id)}${qs}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export function salvarCaixa(
  id: string | null,
  body: {
    codigo: string;
    nome: string;
    alturaCm: number;
    comprimentoCm: number;
    larguraCm: number;
    empilhamentoMax: number;
    insumoErpCodigo: string | null;
    podeGirar?: boolean;
    pesoBrutoKg?: number | null;
    pesoTaraKg?: number | null;
    ativo: boolean;
    observacoes: string | null;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  if (id) {
    return apiJson(`/expedicao/alocacao/caixas/${encodeURIComponent(id)}${qs}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }
  return apiJson(`/expedicao/alocacao/caixas${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function salvarAtacadista(
  id: string | null,
  body: {
    nomeExibicao: string;
    termoBusca: string;
    clienteCodigo: number | null;
    ativo: boolean;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  if (id) {
    return apiJson(`/expedicao/alocacao/atacadistas/${encodeURIComponent(id)}${qs}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }
  return apiJson(`/expedicao/alocacao/atacadistas${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function salvarEstrutura(
  id: string | null,
  body: {
    nome: string;
    descricao: string | null;
    galpao?: string;
    zona?: string;
    linhasPermitidas?: string[];
    estradoLarguraCm: number;
    estradoComprimentoCm: number;
    folgaLarguraPaleteCm?: number;
    pickingMinCaixas?: number;
    tetoCaixasSku?: number;
    ordem: number;
    ativo: boolean;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  if (id) {
    return apiJson(`/expedicao/alocacao/estruturas/${encodeURIComponent(id)}${qs}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }
  return apiJson(`/expedicao/alocacao/estruturas${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function gerarGradeEstrutura(
  id: string,
  body: {
    colunas: string[];
    andares: Array<{ andar: number; alturaCm: number; papel: string; lados: number; alturaMedida?: boolean }>;
    larguraCm: number;
    comprimentoCm: number;
    substituirNaoFixadas: boolean;
  },
  confirmar = true,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/estruturas/${encodeURIComponent(id)}/gerar-grade${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function moverAlocacao(body: MoverAlocacaoInput, confirmar = false) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/mover${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function buscarAlertasAlocacao(params?: {
  estruturaId?: string;
  tipo?: string;
}): Promise<AlertasAlocacaoResponse> {
  const qs = new URLSearchParams();
  if (params?.estruturaId) qs.set('estruturaId', params.estruturaId);
  if (params?.tipo) qs.set('tipo', params.tipo);
  const s = qs.toString();
  return apiJson<AlertasAlocacaoResponse>(`/expedicao/alocacao/alertas${s ? `?${s}` : ''}`);
}

export function buscarHistoricoAlocacao(params?: {
  estruturaId?: string;
  limit?: number;
}): Promise<HistoricoAlocacaoItem[]> {
  const qs = new URLSearchParams();
  if (params?.estruturaId) qs.set('estruturaId', params.estruturaId);
  if (params?.limit != null && Number.isFinite(params.limit)) qs.set('limit', String(params.limit));
  const s = qs.toString();
  return apiJson<HistoricoAlocacaoItem[]>(`/expedicao/alocacao/historico${s ? `?${s}` : ''}`);
}

export function desfazerUltimaOrganizacao(
  body: { estruturaId: string; historicoId?: string },
  confirmar = false,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson<{
    previa?: boolean;
    historicoId?: string;
    estruturaId?: string;
    organizacaoDesfeita?: Record<string, unknown>;
    removidas?: number;
    restauradas?: number;
    resultado?: {
      historicoId?: string;
      estruturaId?: string;
      organizacaoDesfeita?: Record<string, unknown>;
      removidas?: number;
      restauradas?: number;
    };
  }>(`/expedicao/alocacao/historico/desfazer${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function vincularProdutosCaixaLote(body: ProdutoCaixaLoteInput, confirmar = false) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson(`/expedicao/alocacao/produtos-lote${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function atualizarAbcLote(
  body: { produtoCodigos: string[]; incluirAbc: boolean | null },
  confirmar = false,
) {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson<{
    atualizadosCount: number;
    ignoradosCount: number;
    incluirAbc: boolean | null;
  }>(`/expedicao/alocacao/abc-lote${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function importarMapaLote(
  body: {
    estruturaId: string;
    substituirEstrutura: boolean;
    itens: ImportarMapaItemInput[];
  },
  confirmar = false,
): Promise<ImportarMapaLoteResultado> {
  const qs = confirmar ? '?confirmar=true' : '';
  return apiJson<ImportarMapaLoteResultado>(`/expedicao/alocacao/importar-lote${qs}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
