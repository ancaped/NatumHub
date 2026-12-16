import {
  CATEGORIAS,
  CLIENTES,
  DEMANDAS,
  FALTAS_LINHA,
  FILA_ECOMMERCE,
  FORNECEDORES,
  HISTORICO,
  ITENS_COMPRA,
  LINHAS,
  LOOKUPS,
  LOTES_ACOMP,
  NOTAS,
  NOTIFICACOES,
  PEDIDOS_COMPRA,
  PEDIDOS_VENDA,
  PRODUTOS,
  REGISTRY,
  SAUDE,
  acharProduto,
} from './dataset';
import { DEMO_TOKEN, DEMO_USER } from './session';

const MENSAGEM_SYNC =
  'Versão de teste: o ERP da fábrica não está ligado. Nenhum dado foi importado.';

/**
 * Resposta JSON da API de exemplo. `rawUrl` pode ser absoluta ou só o caminho.
 * Listas desconhecidas voltam vazias para a tela abrir; os caminhos que a
 * interface trata como objeto estão explícitos.
 */
export function demoResponse(method: string, rawUrl: string): unknown {
  const url = new URL(rawUrl, 'http://demo.local');
  const verbo = method.toUpperCase();
  let path = decodeURIComponent(url.pathname);
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  if (path.startsWith('/api/')) path = path.slice(4);
  else if (path === '/api') path = '/';

  if (verbo !== 'GET' && verbo !== 'HEAD') return gravacao(verbo, path, url);
  return leitura(path, url);
}

function gravacao(verbo: string, path: string, url: URL): unknown {
  if (path === '/auth/login') {
    return {
      token: DEMO_TOKEN,
      user: DEMO_USER,
      expiresAt: '2099-01-01T00:00:00Z',
    };
  }
  if (path === '/auth/logout') return { ok: true };
  if (path === '/import/sync' || path.endsWith('/import/sync')) {
    return { message: MENSAGEM_SYNC };
  }
  const confirmar = url.searchParams.get('confirmar') === 'true';
  if (!confirmar && (verbo === 'POST' || verbo === 'PUT' || verbo === 'PATCH' || verbo === 'DELETE')) {
    return {
      ok: true,
      demo: true,
      previa: true,
      message: 'Prévia da versão de teste. Nada é gravado na fábrica.',
      mudancas: [],
    };
  }
  return {
    ok: true,
    demo: true,
    gravado: false,
    message: 'Confirmado só nesta tela de teste. A fábrica não foi alterada.',
  };
}

function leitura(path: string, url: URL): unknown {
  if (path === '/health') {
    return {
      status: 'ok',
      version: 'demo',
      ambiente: 'teste',
      nomeServidor: 'DEMO',
      dbProvider: 'amostra',
    };
  }
  if (path === '/auth/setup-status') return { needsSupervisorSetup: false, hasSupervisor: true };
  if (path === '/auth/me') return DEMO_USER;
  if (path === '/auth/modules/registry') return REGISTRY;
  if (path === '/notifications/unread-count') return { count: NOTIFICACOES.filter((n) => !n.read).length };
  if (path === '/notifications') return { items: NOTIFICACOES };
  if (path === '/import/saude') return SAUDE;
  if (path === '/import/watch-config') {
    return { pasta: 'PlanilhasBase', threshold_levantamento_dias: 7, threshold_faturamento_dias: 30, ativo: false };
  }
  if (path === '/import/sync-lock') return { running: false };
  if (path === '/import/status') {
    return [
      { tipo: 'levantamento', importado_em: '2026-12-16T12:00:00Z', dias_sem_importar: 0 },
      { tipo: 'faturamento', importado_em: '2026-12-16T12:00:00Z', dias_sem_importar: 0 },
    ];
  }
  if (path === '/import/history') return [];
  if (path === '/server-manager/status') return { version: 'demo' };
  if (path === '/producao/cobertura/faltas-por-linha') return FALTAS_LINHA;
  if (path === '/configs') return LINHAS;
  if (path === '/overrides') return [];
  if (path === '/products') return paginaProdutos(url, false);
  if (path === '/kits') return paginaProdutos(url, true);
  if (path.startsWith('/settings/')) {
    return { value: path.endsWith('sales_faltas_days_limit') ? '30' : null };
  }
  if (path === '/expedicao/ecommerce/fila') return fila(url);
  if (path === '/expedicao/lookups/platforms') return LOOKUPS.platforms;
  if (path === '/expedicao/lookups/shipping') return LOOKUPS.shipping;
  if (path === '/expedicao/lookups/clients') return LOOKUPS.clients;
  if (path === '/compras/pedidos') return filtrarPedidosCompra(url);
  const pedidoCompra = path.match(/^\/compras\/pedidos\/(\d+)$/);
  if (pedidoCompra) {
    return PEDIDOS_COMPRA.find((p) => String(p.nRegistro) === pedidoCompra[1]) ?? { items: [] };
  }
  if (path === '/compras/notas') return NOTAS;
  const nota = path.match(/^\/compras\/notas\/([^/]+)$/);
  if (nota) return NOTAS.find((n) => n.invoiceNumber === decodeURIComponent(nota[1])) ?? { items: [] };
  if (path === '/hub/compras/demands') return DEMANDAS;
  if (path === '/hub/compras/categories') return CATEGORIAS;
  if (path === '/hub/compras/pinned-subcategories') return ['cat_mp_tenso', 'cat_emb_frasco'];
  if (path === '/hub/compras/suppliers') return FORNECEDORES;
  if (path === '/hub/compras/items' || path.startsWith('/hub/compras/items/nexus')) return ITENS_COMPRA;
  if (path === '/hub/compras/custom-configs') return [];
  if (path === '/hub/compras/listas' || path === '/hub/compras/lista-compra' || path === '/hub/compras/itens-solicitados') return [];
  if (path === '/hub/compras/categories/propostas') return [];
  if (path === '/hub/compras/categories/resumo') return [];
  if (path === '/vendas/pedidos/resumo') {
    return {
      abertos: PEDIDOS_VENDA.filter((p) => p.aberto).length,
      atrasados: PEDIDOS_VENDA.filter((p) => p.atrasado).length,
      total: PEDIDOS_VENDA.length,
      residual_abertos_un: PEDIDOS_VENDA.reduce((s, p) => s + (p.residual_un || 0), 0),
      prontos: 0,
      parciais: 1,
      sem_estoque: 1,
    };
  }
  if (path === '/vendas/pedidos') return PEDIDOS_VENDA;
  if (path === '/vendas/faltas') {
    return {
      ativas: [
        {
          c_cod_prod: 'DM-SH-010',
          c_nome_prod: 'Shampoo hidratante demonstração 300 ml',
          c_nome_linha: 'Shampoos',
          total_falta: 36,
          estoque: 40,
          producao: 0,
          transit_purchase: 0,
          falta_net: 36,
          pedidos_afetados: [
            {
              n_pedido: 55040,
              d_pedido: '2026-11-18',
              c_nome: 'Cliente Demonstração Loja',
              c_status: 'ABERTO',
              n_qtde: 36,
              n_qtde_fat: 0,
              falta: 36,
              d_previsao: '2026-11-30',
            },
          ],
        },
      ],
      historicas: [],
    };
  }
  if (path === '/vendas/clientes') return CLIENTES;
  if (path === '/vendas/transportadoras') {
    return [{ id: 'trans-1', nome: 'Transporte Exemplo', cnpj: null, contato: null, ativo: true, origem: 'nexus' }];
  }
  if (path === '/vendas/canais') {
    return [{ id: 'canal-1', nome: 'Site demonstração', ativo: true, origem: 'nexus' }];
  }
  if (path === '/vendas/online/resumo') {
    return { dias: Number(url.searchParams.get('dias') || 30), pedidos: 2, faturamento: 285.9, canais: [] };
  }
  if (path === '/producao/lotes' || path === '/historico') return HISTORICO;
  if (path === '/administrativo/acompanhamento-producao') return LOTES_ACOMP;
  if (path === '/administrativo/acompanhamento-producao/quadros-estado') return { estado: {} };
  if (path === '/administrativo/conferencia-lotes') return { lotes: [] };
  if (path === '/administrativo/funcionarios/me') {
    return { fullName: DEMO_USER.displayName, cpf: '', phone: '', email: '' };
  }
  if (path === '/kits/orders' || path === '/kits/composicao') return [];
  if (path === '/kits/next-order-number' || path === '/turnovers/next-order-number') return { nextOrderNumber: 1001 };
  if (path === '/turnovers/orders' || path === '/turnovers/composicao') return [];
  if (path === '/estoque/compras-pendentes') {
    return [
      { code: '9.15.2001', pendente: 80 },
      { code: '9.30.3001', pendente: 2400 },
    ];
  }
  if (path === '/financeiro/status') {
    return {
      isConfigured: true,
      lastSync: '2026-12-16T12:00:00Z',
      receivablesCount: 2,
      payablesCount: 1,
    };
  }
  if (path === '/financeiro/fluxo') return fluxoDemo();
  if (path === '/financeiro/contas') return contasDemo();
  if (path.startsWith('/expedicao/alocacao/painel')) return painelAlocacao();
  if (path === '/lancamento/graduation-check') return [];
  if (path.startsWith('/ferramentas/etiquetas/')) return [];
  if (path.startsWith('/ferramentas/balanca/')) return [];
  if (path.startsWith('/ferramentas/impressoras')) return [];

  const detalhes = path.match(/^\/produtos\/([^/]+)\/detalhes$/);
  if (detalhes) {
    const item = acharProduto(decodeURIComponent(detalhes[1]));
    return item ?? { codigo: detalhes[1], descricao: 'Item de exemplo', producao_recomendada: 0 };
  }
  if (/^\/produtos\/[^/]+\/pedidos-pendentes$/.test(path)) return { pending_sales_orders: [] };
  if (path.includes('/formulacao/')) return [];

  if (path.startsWith('/hub/feedbacks')) return [];
  if (path.startsWith('/hub/microbio') || path.startsWith('/hub/fisco')) return [];

  return [];
}

function filtrarPedidosCompra(url: URL): unknown[] {
  const status = (url.searchParams.get('status') || '').toUpperCase();
  if (status === 'ATRASADO') return PEDIDOS_COMPRA.filter((p) => p.atrasado);
  const q = (url.searchParams.get('search') || '').trim().toLowerCase();
  if (!q) return PEDIDOS_COMPRA;
  return PEDIDOS_COMPRA.filter((p) =>
    String(p.nRegistro).includes(q) ||
    (p.cNomeF || '').toLowerCase().includes(q) ||
    p.items.some((i) => i.cReferencia.toLowerCase().includes(q) || (i.cDescricao || '').toLowerCase().includes(q)),
  );
}

function fila(url: URL): unknown {
  const status = url.searchParams.get('status') || '';
  const canal = (url.searchParams.get('canal') || '').trim().toLowerCase();
  const search = (url.searchParams.get('search') || '').trim().toLowerCase();
  let pedidos = FILA_ECOMMERCE.slice();
  if (status === 'a_separar') pedidos = pedidos.filter((p) => p.statusExpedicao === 'Pendente');
  else if (status === 'em_separacao') pedidos = pedidos.filter((p) => p.statusExpedicao === 'Em Separação');
  else if (status === 'despachado') pedidos = pedidos.filter((p) => p.statusExpedicao === 'Despachado');
  else if (status && status !== 'todos' && status !== 'Todos') {
    pedidos = pedidos.filter((p) => p.statusExpedicao === status);
  }
  if (canal && canal !== 'todos') pedidos = pedidos.filter((p) => p.canal.toLowerCase().includes(canal));
  if (search) {
    pedidos = pedidos.filter((p) =>
      (p.numeroPedido || '').includes(search) ||
      p.clienteNome.toLowerCase().includes(search) ||
      p.itens.some((i) => (i.codigoNexus || '').toLowerCase().includes(search) || i.descricao.toLowerCase().includes(search)),
    );
  }
  return {
    pedidos,
    resumo: {
      aSeparar: FILA_ECOMMERCE.filter((p) => p.statusExpedicao === 'Pendente').length,
      emSeparacao: FILA_ECOMMERCE.filter((p) => p.statusExpedicao === 'Em Separação').length,
      despachados: FILA_ECOMMERCE.filter((p) => p.statusExpedicao === 'Despachado').length,
      todos: FILA_ECOMMERCE.length,
      canais: [...new Set(FILA_ECOMMERCE.map((p) => p.canal))],
    },
  };
}

function fluxoDemo() {
  return {
    totalReceberAberto: 10520,
    totalReceberAtrasado: 1920,
    totalReceberPago: 4300,
    totalPagarAberto: 19240.5,
    totalPagarAtrasado: 12840.5,
    totalPagarPago: 4200,
    posicaoLiquida: -8720.5,
    riscoLiquido: -10920.5,
    receberVencendo7d: 0,
    receberVencendo30d: 8600,
    pagarVencendo7d: 0,
    pagarVencendo30d: 6400,
    qtdReceberAberto: 2,
    qtdReceberAtrasado: 1,
    qtdPagarAberto: 2,
    qtdPagarAtrasado: 1,
    recebidoMesAtual: 4300,
    pagoMesAtual: 4200,
    agingReceber: [{ label: 'Atrasado', minDays: 1, maxDays: null, count: 1, saldo: 1920 }],
    agingPagar: [{ label: 'Atrasado', minDays: 1, maxDays: null, count: 1, saldo: 12840.5 }],
    topClientes: [{ nome: 'Cliente Demonstração Atacado', count: 1, saldo: 8600 }],
    topFornecedores: [{ nome: 'Química Aurora Demonstração', count: 1, saldo: 12840.5 }],
    weeklyProjection: [
      { weekStart: '2026-12-14', weekEnd: '2026-12-20', label: '14–20/12', entradas: 8600, saidas: 0, saldo: 8600, acumulado: 8600 },
    ],
    flow: [
      { period: '2026-12', entradaTotal: 10520, entradaPaga: 4300, saidaTotal: 19240.5, saidaPaga: 4200, saldoPeriodo: -8720.5 },
    ],
  };
}

function contasDemo() {
  const items = [
    {
      id: 1,
      nomeCliente: 'Cliente Demonstração Atacado',
      historico: 'Pedido 55012',
      numeroDoc: '55012',
      dataEmissao: '2026-12-10',
      dataVencimento: '2026-12-20',
      valor: 8600,
      saldo: 8600,
      situacao: 'aberto',
    },
    {
      id: 2,
      nomeCliente: 'Química Aurora Demonstração',
      historico: 'Pedido 91021',
      numeroDoc: '91021',
      dataEmissao: '2026-10-02',
      dataVencimento: '2026-11-20',
      valor: 12840.5,
      saldo: 12840.5,
      situacao: 'aberto',
    },
  ];
  return {
    items,
    total: items.length,
    page: 1,
    limit: 50,
    totalPages: 1,
    totalValor: items.reduce((s, i) => s + i.valor, 0),
    totalSaldo: items.reduce((s, i) => s + i.saldo, 0),
  };
}

function painelAlocacao() {
  return {
    janelaMeses: 12,
    metaMeses: 2,
    usarMetaLinha: true,
    estruturaAtivaId: 'est-demo',
    estruturas: [
      {
        id: 'est-demo',
        nome: 'Galpão demonstração',
        descricao: 'Mapa de exemplo',
        galpao: 'Galpão 1',
        zona: 'nobre',
        linhasPermitidas: ['SH', 'CD'],
        estradoLarguraCm: 100,
        estradoComprimentoCm: 120,
        ordem: 1,
        ativo: true,
        totalPosicoes: 1,
        posicoesOcupadas: 1,
        ocupacaoMediaPct: 40,
      },
    ],
    posicoes: [],
    caixas: [],
    atacadistas: [],
    produtos: [],
    insumosCaixaErp: [],
    resumo: {
      totalProdutos: 8,
      alocados: 1,
      semEndereco: 7,
      semCaixa: 0,
      semQtdeCx: 0,
      estoqueAcimaCapacidade: 0,
      totalPosicoes: 1,
      posicoesOcupadas: 1,
      ocupacaoMediaPct: 40,
      opsChegandoCount: 0,
      opsComAlertaEspaco: 0,
      lotesAlocadosCount: 1,
      alertasFefoCount: 0,
    },
  };
}

function paginaProdutos(url: URL, soKits: boolean): unknown {
  const q = (url.searchParams.get('search') || '').trim().toLowerCase();
  const linha = url.searchParams.get('linha');
  const status = url.searchParams.get('status');
  const prefixos = new Set((linha || '').split(',').map((s) => s.trim()).filter(Boolean));
  let base = PRODUTOS.filter((p) => (soKits ? p.is_kit === true : true));
  if (q) {
    base = base.filter((p) =>
      String(p.codigo).toLowerCase().includes(q) || String(p.descricao).toLowerCase().includes(q),
    );
  }
  if (prefixos.size) base = base.filter((p) => prefixos.has(String(p.linha_prefix)));
  if (status && status !== 'ALL') base = base.filter((p) => p.status === status);

  const segmentCounts = {
    needed: base.filter((p) => p.status === 'critico' || p.status === 'ordem').length,
    normal: base.filter((p) => p.status === 'saudavel' || p.status === 'abundante').length,
    kit_mixed: base.filter((p) => p.is_kit_component === true).length,
    kit_only: base.filter((p) => p.is_kit === true).length,
    programadas: base.filter((p) => p.is_producao_programada === 1).length,
    fixas: 0,
  };

  let items = base;
  const segment = url.searchParams.get('segment');
  if (segment === 'needed') items = items.filter((p) => p.status === 'critico' || p.status === 'ordem');
  else if (segment === 'normal') items = items.filter((p) => p.status === 'saudavel' || p.status === 'abundante');
  else if (segment === 'kit_only') items = items.filter((p) => p.is_kit === true);
  else if (segment === 'kit_mixed') items = items.filter((p) => p.is_kit_component === true);
  else if (segment === 'programadas' || url.searchParams.get('programadas_only') === 'true') {
    items = items.filter((p) => p.is_producao_programada === 1);
  }

  const stats = {
    critico: items.filter((p) => p.status === 'critico').length,
    ordem: items.filter((p) => p.status === 'ordem').length,
    saudavel: items.filter((p) => p.status === 'saudavel').length,
    abundante: items.filter((p) => p.status === 'abundante').length,
    lancamentos: 0,
    total_visible: items.length,
  };

  const page = Math.max(1, Number(url.searchParams.get('page') || '1') || 1);
  const limit = Math.max(1, Number(url.searchParams.get('limit') || '50') || 50);
  const total = items.length;
  const start = (page - 1) * limit;
  return {
    items: items.slice(start, start + limit),
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
    stats,
    segment_counts: segmentCounts,
    bases: ['Base neutra demonstração'],
  };
}
