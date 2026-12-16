/**
 * Amostra fictícia para a versão de teste. Nomes, códigos e clientes são
 * inventados. Não há dado, token ou conexão da fábrica aqui.
 */

export const REGISTRY = [
  {
    key: 'estoque',
    label: 'Estoque',
    hubView: 'estoque_hub',
    children: [
      { key: 'estoque_materia_prima', label: 'Matéria-Prima' },
      { key: 'estoque_embalagens', label: 'Embalagens' },
      { key: 'estoque_coloracao', label: 'Coloração' },
      { key: 'estoque_apoio', label: 'Material de Apoio' },
      { key: 'estoque_ordens_manuais', label: 'Ordens Manuais' },
    ],
  },
  {
    key: 'almoxarifado',
    label: 'Almoxarifado',
    hubView: 'almoxarifado_hub',
    children: [
      { key: 'estoque_almoxarifado', label: 'Estoque' },
      { key: 'estoque_equipamentos', label: 'Equipamentos' },
      { key: 'estoque_manutencoes', label: 'Manutenções' },
    ],
  },
  {
    key: 'producao',
    label: 'Produção',
    hubView: 'producao_hub',
    children: [
      { key: 'planejamento_producao', label: 'Planejamento de Produção' },
      { key: 'producao', label: 'Gerenciamento' },
      { key: 'producao_bases', label: 'Gestão de Bases' },
      { key: 'producao_proc', label: 'PROC (Processos)' },
      { key: 'montagem_kits', label: 'Montagem de Kits' },
      { key: 'microbiologia', label: 'Microbiologia' },
      { key: 'fisco_quimica', label: 'Físico-Química' },
    ],
  },
  {
    key: 'compras',
    label: 'Compras',
    hubView: 'compras_hub',
    children: [
      { key: 'compras_materia_prima', label: 'Matéria-Prima' },
      { key: 'compras_embalagens', label: 'Embalagens' },
      { key: 'compras_coloracao', label: 'Coloração' },
      { key: 'compras_apoio', label: 'Material de Apoio' },
      { key: 'compras_categorias', label: 'Categorias (agentes de IA)', soPermissao: true },
      { key: 'compras_quotations', label: 'Cotações' },
      { key: 'compras_pedidos', label: 'Pedidos' },
      { key: 'compras_notas', label: 'Notas Fiscais' },
      { key: 'compras_simulation', label: 'Simulador' },
    ],
  },
  {
    key: 'vendas',
    label: 'Vendas',
    hubView: 'vendas_hub',
    children: [
      { key: 'vendas', label: 'Vendas Geral' },
      { key: 'vendas_online', label: 'Vendas Online' },
    ],
  },
  {
    key: 'qualidade',
    label: 'Qualidade',
    hubView: 'qualidade_hub',
    children: [
      { key: 'controle_qualidade', label: 'Controle de Qualidade' },
      { key: 'qualidade_devolucoes', label: 'Devoluções' },
      { key: 'qualidade_avarias', label: 'Avarias' },
      { key: 'qualidade_pops', label: 'POPs' },
      { key: 'qualidade_treinamentos', label: 'Treinamentos' },
      { key: 'qualidade_temperatura', label: 'Temperatura' },
      { key: 'qualidade_limpeza', label: 'Limpeza' },
      { key: 'qualidade_recebimento_mp', label: 'Recebimento MP' },
      { key: 'qualidade_documentacao', label: 'Documentação' },
    ],
  },
  {
    key: 'administrativo',
    label: 'Administrativo',
    hubView: 'administrativo',
    children: [
      { key: 'admin_linha_produtos', label: 'Linha de Produtos' },
      { key: 'admin_produtos_ativos_relatorios', label: 'Relatórios · Produtos Ativos' },
      { key: 'admin_funcionarios', label: 'Funcionários' },
    ],
  },
  {
    key: 'expedicao',
    label: 'Expedição',
    hubView: 'expedicao_hub',
    children: [
      { key: 'estoque_produtos', label: 'Produtos Acabados' },
      { key: 'expedicao_ecommerce', label: 'E-commerce' },
      { key: 'expedicao_alocacao', label: 'Alocação e Endereços' },
    ],
  },
  {
    key: 'financeiro',
    label: 'Financeiro',
    hubView: 'financeiro',
    children: [{ key: 'financeiro', label: 'Financeiro' }],
  },
  {
    key: 'ferramentas',
    label: 'Ferramentas',
    hubView: 'ferramentas_hub',
    children: [
      { key: 'ferramentas_etiquetas', label: 'Etiquetas' },
      { key: 'ferramentas_editor', label: 'Editor de Etiquetas' },
      { key: 'ferramentas_impressoras', label: 'Central de Impressoras' },
      { key: 'ferramentas_balanca', label: 'Carga da Balança' },
      { key: 'ferramentas_relatorios', label: 'Relatórios' },
    ],
  },
  {
    key: 'sistema',
    label: 'Sistema',
    hubView: 'hub',
    children: [
      { key: 'hub_settings', label: 'Configurações' },
      { key: 'hub_operadores', label: 'Gestão de Operadores' },
    ],
  },
];

export const LINHAS = [
  linha('SH', 'Shampoos'),
  linha('CD', 'Condicionadores'),
  linha('CR', 'Cremes'),
  linha('SR', 'Séruns'),
  linha('MS', 'Máscaras'),
  linha('CL', 'Coloração'),
  linha('KT', 'Kits'),
  linha('BS', 'Bases'),
];

function linha(prefixo: string, nome: string) {
  return {
    linha_prefix: prefixo,
    nome_linha: nome,
    estoque_ideal_mult: 2,
    abrir_ordem_mult: 1.2,
    abrir_prod_mult: 0.6,
    fator_seguranca_z: 1,
    visivel: 1,
    linha_principal: null,
  };
}

type ProdutoDemo = Record<string, unknown>;

function produto(parcial: ProdutoDemo): ProdutoDemo {
  const estoque = Number(parcial.estoque ?? 0);
  const producao = Number(parcial.producao ?? 0);
  const recomendada = Number(parcial.producao_recomendada ?? 0);
  return {
    base: null,
    base_codigo: null,
    fase: null,
    tipo: 'acabado',
    familia: null,
    conteudo_valor: null,
    conteudo_unidade: 'UN',
    pedidos_aberto: 0,
    estoque_ideal_manual: null,
    pedidos_manual: null,
    media_manual: null,
    is_lancamento_manual: 0,
    visivel: 1,
    observacao: null,
    linha_prefix_manual: null,
    status_produto: 'ativo',
    categoria_produto: null,
    produzir_apenas_kit: 0,
    is_lancamento: false,
    desvio_padrao: 12,
    demanda_ajustada: Number(parcial.media_vendas ?? 80) + 12,
    estoque_ideal_meses: 2,
    abrir_ordem_meses: 1.2,
    abrir_prod_meses: 0.6,
    estoque_ideal_qtd: 200,
    abrir_ordem_qtd: 120,
    abrir_prod_qtd: 60,
    duracao_meses: 1.4,
    duracao_dias: 42,
    has_formulation: true,
    missing_ingredients: [],
    is_kit: false,
    is_kit_component: false,
    is_producao_programada: 0,
    media_12m: Number(parcial.media_vendas ?? 80),
    media_3m: Number(parcial.media_vendas ?? 80),
    vendas_30d: Number(parcial.media_vendas ?? 80),
    ...parcial,
    estoque,
    producao,
    producao_recomendada: recomendada,
    estoque_futuro: estoque + producao,
    estoque_futuro_com_producao: estoque + producao + recomendada,
  };
}

export const PRODUTOS: ProdutoDemo[] = [
  produto({
    codigo: 'DM-SH-010',
    descricao: 'Shampoo hidratante demonstração 300 ml',
    linha_prefix: 'SH',
    nome_linha: 'Shampoos',
    estoque: 40,
    producao: 0,
    pedidos_aberto: 120,
    media_vendas: 180,
    status: 'critico',
    status_label: 'Produzir urgente',
    producao_recomendada: 320,
    duracao_meses: 0.2,
    conteudo_valor: 300,
    conteudo_unidade: 'ml',
  }),
  produto({
    codigo: 'DM-CD-011',
    descricao: 'Condicionador demonstração 300 ml',
    linha_prefix: 'CD',
    nome_linha: 'Condicionadores',
    estoque: 90,
    producao: 80,
    media_vendas: 140,
    status: 'ordem',
    status_label: 'Abrir ordem',
    producao_recomendada: 180,
    duracao_meses: 0.6,
    conteudo_valor: 300,
    conteudo_unidade: 'ml',
  }),
  produto({
    codigo: 'DM-CR-020',
    descricao: 'Creme de pentear demonstração 500 g',
    linha_prefix: 'CR',
    nome_linha: 'Cremes',
    estoque: 260,
    media_vendas: 90,
    status: 'saudavel',
    status_label: 'Saudável',
    producao_recomendada: 0,
    duracao_meses: 2.8,
    conteudo_valor: 500,
    conteudo_unidade: 'g',
  }),
  produto({
    codigo: 'DM-SR-030',
    descricao: 'Sérum capilar demonstração 30 ml',
    linha_prefix: 'SR',
    nome_linha: 'Séruns',
    estoque: 640,
    media_vendas: 40,
    status: 'abundante',
    status_label: 'Abundante',
    producao_recomendada: 0,
    duracao_meses: 8,
    conteudo_valor: 30,
    conteudo_unidade: 'ml',
  }),
  produto({
    codigo: 'DM-MS-040',
    descricao: 'Máscara de tratamento demonstração 250 g',
    linha_prefix: 'MS',
    nome_linha: 'Máscaras',
    estoque: 70,
    media_vendas: 110,
    status: 'ordem',
    status_label: 'Abrir ordem',
    producao_recomendada: 150,
    duracao_meses: 0.6,
    is_producao_programada: 1,
    conteudo_valor: 250,
    conteudo_unidade: 'g',
  }),
  produto({
    codigo: 'DM-CL-050',
    descricao: 'Coloração louro demonstração 60 g',
    linha_prefix: 'CL',
    nome_linha: 'Coloração',
    estoque: 18,
    pedidos_aberto: 40,
    media_vendas: 70,
    status: 'critico',
    status_label: 'Produzir urgente',
    producao_recomendada: 200,
    duracao_meses: 0.25,
    conteudo_valor: 60,
    conteudo_unidade: 'g',
  }),
  produto({
    codigo: 'DM-KT-060',
    descricao: 'Kit hidratação demonstração',
    linha_prefix: 'KT',
    nome_linha: 'Kits',
    estoque: 48,
    media_vendas: 30,
    status: 'saudavel',
    status_label: 'Saudável',
    producao_recomendada: 0,
    duracao_meses: 1.6,
    is_kit: true,
    tipo: 'kit',
  }),
  produto({
    codigo: 'DM-BS-001',
    descricao: 'Base neutra demonstração',
    linha_prefix: 'BS',
    nome_linha: 'Bases',
    estoque: 800,
    media_vendas: 200,
    status: 'saudavel',
    status_label: 'Saudável',
    producao_recomendada: 0,
    duracao_meses: 4,
    tipo: 'base',
    categoria_produto: 'cat_base',
    conteudo_unidade: 'kg',
  }),
];

export const CATEGORIAS = [
  { id: 'cat_mp', name: 'Matéria-prima', parentId: null },
  { id: 'cat_emb', name: 'Embalagens', parentId: null },
  { id: 'cat_coloracao', name: 'Coloração', parentId: null },
  { id: 'cat_apoio', name: 'Material de apoio', parentId: null },
  { id: 'cat_base', name: 'Bases', parentId: null },
  { id: 'cat_mp_tenso', name: 'Tensoativos', parentId: 'cat_mp' },
  { id: 'cat_mp_umect', name: 'Umectantes', parentId: 'cat_mp' },
  { id: 'cat_emb_frasco', name: 'Frascos', parentId: 'cat_emb' },
];

export const DEMANDAS = [
  demanda('9.15.2001', 'Lauril éter sulfato demonstração', 'KG', 'cat_mp_tenso', 'Tensoativos', 12, 80, 'critical', 'Química Aurora Demonstração'),
  demanda('9.15.2002', 'Glicerina vegetal demonstração', 'KG', 'cat_mp_umect', 'Umectantes', 40, 25, 'warning', 'Química Aurora Demonstração'),
  demanda('9.15.2003', 'Óleo vegetal demonstração', 'KG', 'cat_mp', 'Matéria-prima', 90, 0, 'ok', 'Química Aurora Demonstração'),
  demanda('9.30.3001', 'Frasco 300 ml demonstração', 'UN', 'cat_emb_frasco', 'Frascos', 200, 2400, 'critical', 'Embalagens Serra Demonstração'),
  demanda('9.30.3002', 'Tampa flip-top demonstração', 'UN', 'cat_emb', 'Embalagens', 900, 800, 'warning', 'Embalagens Serra Demonstração'),
  demanda('08.4001', 'Pigmento louro demonstração', 'KG', 'cat_coloracao', 'Coloração', 3, 8, 'warning', 'Pigmentos Leste Demonstração'),
];

function demanda(
  itemCode: string,
  description: string,
  unit: string,
  categoryId: string,
  categoryName: string,
  currentStock: number,
  recommendedQty: number,
  urgency: 'critical' | 'warning' | 'ok',
  fornecedor: string,
) {
  return {
    itemCode,
    description,
    unit,
    categoryId,
    categoryName,
    currentStock,
    reservedQty: 0,
    inProduction: 0,
    inOrders: urgency === 'ok' ? 20 : 0,
    avg2024: 30,
    avg2025: 34,
    avg2026: 36,
    overallAvg: 34,
    consumo3m: 36,
    futureStockForecast: currentStock,
    estimatedDurationDays: urgency === 'critical' ? 8 : urgency === 'warning' ? 25 : 90,
    recommendedQty,
    qtdAteObjetivo: recommendedQty,
    urgency,
    notes: null,
    fornecedor,
    triggerDays: 21,
    targetDays: 60,
  };
}

export const FORNECEDORES = [
  { id: 'forn-aurora', name: 'Química Aurora Demonstração', contact: 'Comercial', email: 'contato@exemplo-teste.invalid', notes: 'Amostra', cnpj: null, origem: 'nexus' },
  { id: 'forn-serra', name: 'Embalagens Serra Demonstração', contact: 'Comercial', email: 'contato@exemplo-teste.invalid', notes: 'Amostra', cnpj: null, origem: 'nexus' },
  { id: 'forn-leste', name: 'Pigmentos Leste Demonstração', contact: 'Comercial', email: 'contato@exemplo-teste.invalid', notes: 'Amostra', cnpj: null, origem: 'nexus' },
];

export const ITENS_COMPRA = DEMANDAS.map((d) => ({
  code: d.itemCode,
  description: d.description,
  unit: d.unit,
  categoryId: d.categoryId,
  line: '',
  typeCode: '',
}));

export const PEDIDOS_COMPRA = [
  {
    nRegistro: 91021,
    nPedido: 91021,
    dPedido: '2026-10-02',
    nCodFornec: 1,
    cNomeF: 'Química Aurora Demonstração',
    cUsuario: 'teste',
    cStatus: 'ABERTO',
    cPrazoPgto: '28 dias',
    cPrevEntrega: '2026-11-20',
    nValor: 12840.5,
    dPrevisao: '2026-11-20',
    cEmail: null,
    mObservac: 'Pedido de exemplo, atrasado de propósito.',
    atrasado: true,
    items: [
      { id: 1, nPedidoRegistro: 91021, nPedido: 91021, cReferencia: '9.15.2001', nQtde: 80, nPreco: 18.5, nChegou: 0, cDescricao: 'Lauril éter sulfato demonstração', cUnidade: 'KG' },
    ],
  },
  {
    nRegistro: 91044,
    nPedido: 91044,
    dPedido: '2026-12-01',
    nCodFornec: 2,
    cNomeF: 'Embalagens Serra Demonstração',
    cUsuario: 'teste',
    cStatus: 'ABERTO',
    cPrazoPgto: '21 dias',
    cPrevEntrega: '2026-12-28',
    nValor: 6400,
    dPrevisao: '2026-12-28',
    cEmail: null,
    mObservac: 'Pedido de exemplo, dentro do prazo.',
    atrasado: false,
    items: [
      { id: 2, nPedidoRegistro: 91044, nPedido: 91044, cReferencia: '9.30.3001', nQtde: 2400, nPreco: 1.8, nChegou: 0, cDescricao: 'Frasco 300 ml demonstração', cUnidade: 'UN' },
    ],
  },
];

export const NOTAS = [
  {
    invoiceNumber: 'NF-44021',
    invoiceDate: '2026-12-04',
    supplierId: 'forn-aurora',
    supplierName: 'Química Aurora Demonstração',
    totalValue: 4200,
    itemsCount: 1,
    pedidos: [91021],
    origem: 'nf',
    items: [
      {
        id: 'nf-1',
        invoiceNumber: 'NF-44021',
        itemCode: '9.15.2002',
        description: 'Glicerina vegetal demonstração',
        unit: 'KG',
        quantity: 100,
        unitPrice: 42,
        totalValue: 4200,
        supplierName: 'Química Aurora Demonstração',
        supplierId: 'forn-aurora',
        invoiceDate: '2026-12-04',
        cfop: '1101',
        icmsValue: 0,
        ipiValue: 0,
        freightValue: 180,
        entryDate: '2026-12-05',
        carrierName: 'Transporte Exemplo',
        supplierCnpj: null,
        paymentInstallments: '28 dias',
      },
    ],
    cfop: '1101',
    icmsValue: 0,
    ipiValue: 0,
    freightValue: 180,
    entryDate: '2026-12-05',
    carrierName: 'Transporte Exemplo',
    supplierCnpj: null,
    paymentInstallments: '28 dias',
  },
];

export const PEDIDOS_VENDA = [
  {
    n_pedido: 55012,
    d_pedido: '2026-12-10',
    n_codigo: 1001,
    c_nome: 'Cliente Demonstração Atacado',
    n_valor_tot: 8600,
    c_status: 'ABERTO',
    n_nota_fiscal: 0,
    d_previsao: '2026-12-20',
    d_entrega: null,
    m_observac: 'Pedido de exemplo.',
    items: [],
    residual_un: 240,
    aberto: true,
    atrasado: false,
    atendimento: 'parcial',
    cliente_codigo: 'CLI-1001',
    origem: 'nexus',
  },
  {
    n_pedido: 55040,
    d_pedido: '2026-11-18',
    n_codigo: 1002,
    c_nome: 'Cliente Demonstração Loja',
    n_valor_tot: 1920,
    c_status: 'ABERTO',
    n_nota_fiscal: 0,
    d_previsao: '2026-11-30',
    d_entrega: null,
    m_observac: 'Pedido de exemplo, previsão vencida.',
    items: [],
    residual_un: 36,
    aberto: true,
    atrasado: true,
    atendimento: 'sem_estoque',
    cliente_codigo: 'CLI-1002',
    origem: 'nexus',
  },
];

export const CLIENTES = [
  {
    codigo: 'CLI-1001',
    n_codigo: 1001,
    c_nome: 'Cliente Demonstração Atacado',
    perfil: 'atacadista',
    cidade: 'Cidade Exemplo',
    uf: 'SP',
    ativo: true,
    origem: 'nexus',
    pedidos_total: 4,
    pedidos_abertos: 1,
    valor_abertos: 8600,
  },
  {
    codigo: 'CLI-1002',
    n_codigo: 1002,
    c_nome: 'Cliente Demonstração Loja',
    perfil: 'padrao',
    cidade: 'Cidade Exemplo',
    uf: 'RJ',
    ativo: true,
    origem: 'nexus',
    pedidos_total: 2,
    pedidos_abertos: 1,
    valor_abertos: 1920,
  },
];

export const FILA_ECOMMERCE = [
  {
    origem: 'manual',
    id: 'eco-88001',
    tinyPedidoId: null,
    numeroPedido: '88001',
    numeroLoja: 'LJ-88001',
    dataPedido: '2026-12-15',
    canal: 'Site demonstração',
    clienteNome: 'Cliente Demonstração 1',
    situacaoTiny: null,
    situacaoGrupo: 'aberto',
    nfNumero: null,
    nfSerie: null,
    valorTotal: 189.9,
    statusExpedicao: 'Pendente',
    quemSeparou: null,
    transportadora: null,
    codigoRastreio: null,
    volumes: 1,
    observacoes: 'Pedido de exemplo.',
    despachadoEm: null,
    despachadoPor: null,
    itens: [
      {
        skuTiny: null,
        codigoNexus: 'DM-SH-010',
        descricao: 'Shampoo hidratante demonstração 300 ml',
        quantidade: 2,
        ehKit: false,
        kitComponentes: [],
        enderecoGalpao: 'A-01-03',
        statusMapeamento: 'ok',
      },
    ],
  },
  {
    origem: 'manual',
    id: 'eco-88018',
    tinyPedidoId: null,
    numeroPedido: '88018',
    numeroLoja: 'LJ-88018',
    dataPedido: '2026-12-16',
    canal: 'Marketplace demonstração',
    clienteNome: 'Cliente Demonstração 2',
    situacaoTiny: null,
    situacaoGrupo: 'separacao',
    nfNumero: null,
    nfSerie: null,
    valorTotal: 96,
    statusExpedicao: 'Em Separação',
    quemSeparou: 'Visitante de teste',
    transportadora: 'Transporte Exemplo',
    codigoRastreio: null,
    volumes: 1,
    observacoes: null,
    despachadoEm: null,
    despachadoPor: null,
    itens: [
      {
        skuTiny: null,
        codigoNexus: 'DM-SR-030',
        descricao: 'Sérum capilar demonstração 30 ml',
        quantidade: 1,
        ehKit: false,
        kitComponentes: [],
        enderecoGalpao: 'B-02-01',
        statusMapeamento: 'ok',
      },
    ],
  },
];

export const LOTES_ACOMP = [
  lote('D-2601', 'DM-SH-010', 'Shampoo hidratante demonstração 300 ml', 'PG', 'Pesagem', 'Fila Pesagem', 1200, 360),
  lote('D-2602', 'DM-CD-011', 'Condicionador demonstração 300 ml', 'PR', 'Produção', 'Produção', 800, 240),
  lote('D-2603', 'DM-CR-020', 'Creme de pentear demonstração 500 g', 'EN', 'Envase', null, 500, 250),
];

function lote(
  loteNumber: string,
  productCode: string,
  productDescription: string,
  erpStatus: string,
  erpStatusLabel: string,
  customStatus: string | null,
  quantity: number,
  quantityKg: number,
) {
  return {
    loteNumber,
    productCode,
    productDescription,
    quantity,
    quantityKg,
    date: '2026-12-16',
    erpStatus,
    erpStatusLabel,
    customStatus,
    isTerceirizado: false,
    liberadoEnvaseLaudo: erpStatus === 'EN',
  };
}

export const NOTIFICACOES = [
  {
    id: 'demo-aviso-1',
    moduleKey: 'producao',
    kind: 'warning',
    title: 'Dados de exemplo',
    message: 'Esta cópia online não lê o ERP da fábrica. Os números são fictícios.',
    read: false,
    createdAt: '2026-12-16T12:00:00Z',
  },
];

export const SAUDE = {
  ultima: {
    executadoEm: '2026-12-16T12:00:00Z',
    resultado: {
      checagens: [
        { chave: 'amostra', titulo: 'Base de exemplo carregada', severidade: 'ok', quantidade: 8 },
        { chave: 'erp', titulo: 'ERP da fábrica desligado nesta cópia', severidade: 'aviso', quantidade: 1 },
      ],
    },
  },
};

export const FALTAS_LINHA = {
  semana: '2026-W51',
  ordens: [
    {
      linha: 'Shampoos',
      produtos: [
        {
          semFormula: false,
          embalagem: [{ codigo: '9.30.3001', descricao: 'Frasco 300 ml demonstração', status: 'falta' }],
          materiaPrima: [{ codigo: '9.15.2001', descricao: 'Lauril éter sulfato demonstração', status: 'falta' }],
        },
      ],
    },
  ],
};

export const LOOKUPS = {
  platforms: [
    { id: 'plat-site', nome: 'Site demonstração', ativo: true },
    { id: 'plat-mkt', nome: 'Marketplace demonstração', ativo: true },
  ],
  shipping: [{ id: 'trans-1', nome: 'Transporte Exemplo', ativo: true }],
  clients: [{ id: 'cli-1', nome: 'Cliente Demonstração 1', ativo: true }],
};

export const HISTORICO = [
  {
    codigo: 'DM-SH-010',
    descricao: 'Shampoo hidratante demonstração 300 ml',
    lote: 'D-2590',
    quantidade: 600,
    data: '2026-12-02',
    nome_linha: 'Shampoos',
    linha_prefix: 'SH',
  },
];

export function acharProduto(codigo: string): ProdutoDemo | undefined {
  return PRODUTOS.find((p) => String(p.codigo).toLowerCase() === codigo.toLowerCase());
}
