import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '../..');
const OUT_DIR = path.resolve(FRONTEND_DIR, 'test-results/visual');

function findBrowser() {
  const candidates = [
    process.env.NEXUS_CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/brave-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(typeof addr === 'object' && addr ? addr.port : 4185));
    });
    srv.on('error', reject);
  });
}

function getMondayIso() {
  const d = new Date();
  const day = d.getDay() || 7;
  d.setDate(d.getDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

function mockPayload(url) {
  const p = new URL(url).pathname;
  if (p === '/api/auth/setup-status') return { needsSupervisorSetup: false, hasSupervisor: true };
  if (p === '/api/auth/me') {
    return {
      id: '1',
      displayName: 'Operador Teste',
      role: 'supervisor',
      photoURL: '',
      podeLogar: true,
      setorPrincipalId: null,
      setoresAtuacao: [],
      modules: ['*'],
      isSupervisor: true,
    };
  }
  if (p === '/api/auth/config-acesso') return { registro_aberto: false, google_client_id: null };
  if (p === '/api/auth/modules/registry') {
    return [
      { key: 'estoque', label: 'Estoque', hubView: 'estoque_hub', children: [
        { key: 'estoque_materia_prima', label: 'Matéria-Prima' },
        { key: 'estoque_embalagens', label: 'Embalagens' },
        { key: 'estoque_coloracao', label: 'Coloração' },
        { key: 'estoque_apoio', label: 'Material de Apoio' },
        { key: 'estoque_ordens_manuais', label: 'Ordens Manuais' },
      ]},
      { key: 'almoxarifado', label: 'Almoxarifado', hubView: 'almoxarifado_hub', children: [
        { key: 'estoque_almoxarifado', label: 'Estoque' },
        { key: 'estoque_equipamentos', label: 'Equipamentos' },
        { key: 'estoque_manutencoes', label: 'Manutenções' },
      ]},
      { key: 'producao', label: 'Produção', hubView: 'producao_hub', children: [
        { key: 'planejamento_producao', label: 'Planejamento de Produção' },
        { key: 'producao', label: 'Gerenciamento' },
        { key: 'producao_bases', label: 'Gestão de Bases' },
        { key: 'producao_proc', label: 'PROC (Processos)' },
        { key: 'montagem_kits', label: 'Montagem de Kits' },
        { key: 'microbiologia', label: 'Microbiologia' },
        { key: 'fisco_quimica', label: 'Físico-Química' },
      ]},
      { key: 'compras', label: 'Compras', hubView: 'compras_hub', children: [
        { key: 'compras_materia_prima', label: 'Matéria-Prima' },
        { key: 'compras_embalagens', label: 'Embalagens' },
        { key: 'compras_coloracao', label: 'Coloração' },
        { key: 'compras_apoio', label: 'Material de Apoio' },
        { key: 'compras_quotations', label: 'Cotações' },
        { key: 'compras_pedidos', label: 'Pedidos' },
        { key: 'compras_notas', label: 'Notas Fiscais' },
        { key: 'compras_simulation', label: 'Simulador' },
      ]},
      { key: 'vendas', label: 'Vendas', hubView: 'vendas_hub', children: [
        { key: 'vendas', label: 'Vendas Geral' },
        { key: 'vendas_online', label: 'Vendas Online' },
      ]},
      { key: 'qualidade', label: 'Qualidade', hubView: 'qualidade_hub', children: [
        { key: 'controle_qualidade', label: 'Controle de Qualidade' },
        { key: 'qualidade_devolucoes', label: 'Devoluções' },
        { key: 'qualidade_avarias', label: 'Avarias' },
        { key: 'qualidade_pops', label: 'POPs' },
        { key: 'qualidade_treinamentos', label: 'Treinamentos' },
        { key: 'qualidade_temperatura', label: 'Temperatura' },
        { key: 'qualidade_limpeza', label: 'Limpeza' },
        { key: 'qualidade_recebimento_mp', label: 'Recebimento MP' },
        { key: 'qualidade_documentacao', label: 'Documentação' },
      ]},
      { key: 'administrativo', label: 'Administrativo', hubView: 'administrativo', children: [
        { key: 'admin_linha_produtos', label: 'Linha de Produtos' },
        { key: 'admin_produtos_ativos_relatorios', label: 'Relatórios · Produtos Ativos' },
        { key: 'admin_funcionarios', label: 'Funcionários' },
      ]},
      { key: 'expedicao', label: 'Expedição', hubView: 'expedicao_hub', children: [
        { key: 'estoque_produtos', label: 'Produtos Acabados' },
        { key: 'expedicao_ecommerce', label: 'E-commerce' },
        { key: 'expedicao_alocacao', label: 'Alocação e Endereços' },
      ]},
      { key: 'financeiro', label: 'Financeiro', hubView: 'financeiro', children: [
        { key: 'financeiro', label: 'Financeiro' },
      ]},
      { key: 'ferramentas', label: 'Ferramentas', hubView: 'ferramentas_hub', children: [
        { key: 'ferramentas_etiquetas', label: 'Etiquetas' },
        { key: 'ferramentas_editor', label: 'Editor de Etiquetas' },
        { key: 'ferramentas_impressoras', label: 'Central de Impressoras' },
        { key: 'ferramentas_balanca', label: 'Carga da Balança' },
        { key: 'ferramentas_relatorios', label: 'Relatórios' },
      ]},
      { key: 'sistema', label: 'Sistema', hubView: 'hub', children: [
        { key: 'hub_settings', label: 'Configurações' },
        { key: 'hub_operadores', label: 'Gestão de Operadores' },
      ]},
    ];
  }
  if (p === '/api/producao/produtos-sem-peso') {
    return {
      itens: [
        { codigo: '1004', descricao: 'CREME HIDRATANTE NUTRIÇÃO PROFUNDA', linha: 'Natum' },
        { codigo: '1005', descricao: 'SÉRUM CAPILAR REPARADOR DE PONTAS', linha: 'Natum' },
      ],
    };
  }
  if (p.includes('/api/producao/planejamento-semanal')) {
    const mon = getMondayIso();
    return [
      {
        id: 1,
        semana: '2026-W51',
        dia: mon,
        reator_id: 'R-2000',
        produto_codigo: '1001',
        produto_nome: 'Shampoo Detox 500ml',
        quantidade_kg: 1000,
        status: 'agendado',
        ordem_status: 'ativo',
        prioridade: 1,
      },
    ];
  }
  if (p === '/api/producao/reatores' || p === '/api/reatores') {
    return [
      { id: 'R-2000', nome: 'Reator 2000 kg', capacidade_kg: 2000, processo: 'quente', ativo: true },
      { id: 'R-1000', nome: 'Reator 1000 kg', capacidade_kg: 1000, processo: 'frio', ativo: true },
    ];
  }
  if (p === '/api/almox/familias') {
    return {
      familias: [
        { id: 'supermercado', label: 'Supermercado', sortOrder: 1 },
        { id: 'limpeza', label: 'Limpeza', sortOrder: 2 },
        { id: 'pecas', label: 'Peças & Manutenção', sortOrder: 3 },
      ],
    };
  }
  if (p === '/api/almox/items') {
    return {
      items: [
        {
          code: 'ALM-001',
          description: 'Papel Toalha Interfolha 1000 fls',
          unit: 'PCT',
          active: true,
          minQty: 10,
          idealQty: 30,
          location: 'Corredor A · Prateleira 2',
          qtyOnHand: 4,
          avgUnitCost: 18.5,
          belowMin: true,
          section: 'supermercado',
          source: 'local',
        },
        {
          code: 'ALM-002',
          description: 'Fita Adesiva Transparente 48x100m',
          unit: 'ROLO',
          active: true,
          minQty: 0,
          idealQty: 24,
          location: 'Corredor B · Gaveta 1',
          qtyOnHand: 0,
          avgUnitCost: 6.2,
          belowMin: false,
          section: 'outros',
          source: 'local',
        },
        {
          code: 'ALM-003',
          description: 'Detergente Neutro Concentrado 5L',
          unit: 'GL',
          active: true,
          minQty: 3,
          idealQty: 10,
          location: 'Corredor C · Piso',
          qtyOnHand: 8,
          avgUnitCost: 24,
          belowMin: false,
          section: 'limpeza',
          source: 'local',
        },
      ],
    };
  }
  if (p === '/api/almox/movements') {
    return {
      movements: [
        {
          id: 'm1',
          itemCode: 'ALM-001',
          itemDescription: 'Papel Toalha Interfolha 1000 fls',
          movementType: 'saida',
          quantity: 2,
          sector: 'Envase',
          reason: 'Reposição semanal',
          occurredAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        },
        {
          id: 'm2',
          itemCode: 'ALM-003',
          itemDescription: 'Detergente Neutro Concentrado 5L',
          movementType: 'entrada',
          quantity: 5,
          sector: 'Limpeza',
          occurredAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        },
      ],
    };
  }
  if (p === '/api/almox/counts/latest') {
    return { lastCountedAt: '2026-12-10', nextCountedAt: '2026-12-17', due: true };
  }
  if (p === '/api/almox/equipments') {
    return {
      equipments: [
        {
          id: 'eq1',
          code: 'ENV-01',
          name: 'Envasadora Automática 4 Bicos',
          equipFamily: 'envase_producao',
          sector: 'Envase',
          status: 'em_operacao',
          pecaCodes: [],
        },
      ],
    };
  }
  if (p === '/api/almox/maintenances') return { maintenances: [] };
  if (p === '/api/almox/demands') return { demands: [] };
  if (p === '/api/estoque/ordens-manuais/pendencias/por-item') {
    return [{ itemCode: '9.15.001', entrada: 50, saida: 10, net: 40 }];
  }
  if (p === '/api/estoque/ordens-manuais/tipos') {
    return [{ id: 1, name: 'Uso Interno', createdAt: '2026-12-01T10:00:00Z' }];
  }
  if (p === '/api/estoque/ordens-manuais/registros') {
    return [
      {
        id: 1,
        registerNumber: 'CSI-2026-0001',
        kind: 'saida',
        status: 'retirada',
        createdBy: 'Operador Teste',
        createdAt: '2026-12-17T10:00:00Z',
      },
    ];
  }
  if (p === '/api/estoque/ordens-manuais') {
    return [
      {
        id: 1,
        orderNumber: 'CSI-2026-0001',
        kind: 'saida',
        recordType: 'Uso Interno',
        partnerName: 'Envase',
        orderDate: '2026-12-17',
        status: 'OPEN',
        notes: 'Amostra de lote',
        createdBy: 'Operador Teste',
        createdAt: '2026-12-17T10:00:00Z',
        items: [{ id: 1, itemCode: '9.15.001', description: 'Ácido Cítrico Anidro', unit: 'KG', qty: 10 }],
      },
    ];
  }
  if (p.includes('demands')) {
    return [
      {
        itemCode: '9.15.001',
        description: 'Lauril Éter Sulfato de Sódio',
        unit: 'KG',
        currentStock: 120,
        reservedQty: 30,
        reservedQtyOrdens: 30,
        inProduction: 0,
        inOrders: 200,
        avg2024: 400,
        avg2025: 420,
        avg2026: 450,
        overallAvg: 450,
        futureStockForecast: -180,
        estimatedDurationDays: 8,
        triggerDays: 30,
        targetDays: 90,
        recommendedQty: 1200,
        urgency: 'critical',
        lastSupplierInvoice: 'OXITENO',
      },
    ];
  }
  if (p.includes('lista-compra')) return { itens: [] };
  if (p.includes('compras/config')) return { averagePeriodMonths: 12 };
  if (p.includes('/api/printers')) {
    return [
      {
        id: 'p1',
        name: 'Zebra Expedição 100x50',
        system_printer_name: 'ZDesigner ZD220',
        printer_type: 'thermal_label',
        connection_type: 'local_spooler',
        status: 'online',
        default_width_mm: 100,
        default_height_mm: 50,
        default_orientation: 'landscape',
        dpi: 203,
        is_default: true,
      },
    ];
  }
  if (p.includes('/api/notifications')) return { items: [], unread: 0 };
  if (p === '/api/import/saude') return { ultima: null };
  if (p === '/api/import/ponte-dgi') {
    return {
      chaves: { leituraDgi: true, escritaKits: true, escritaConversao: true, escritaFisco: true },
      conexaoConfigurada: true,
    };
  }
  if (p === '/api/import/ponte-dgi/resumo') {
    return {
      chaves: { leituraDgi: true, escritaKits: true, escritaConversao: true, escritaFisco: true },
      conexaoConfigurada: true,
      conexao: {
        status: 'online',
        latenciaMs: 14,
        mensagem: 'Conectado ao banco legado com sucesso.',
      },
      ultimaSincronizacao: {
        concluidaEm: '2026-12-17 18:30:00',
        lotesEm: '2026-12-17 18:45:00',
        totalRegistros: 12450,
        detalhes: '[incremental] sincronização completa',
      },
      fluxosImportacao: [
        {
          id: 'produtos',
          passo: 'Passos A + D7',
          fluxo: 'Catálogo de Produtos, Faturamento Mensal e Saldo',
          origemLegado: 'Produtos, VENDAS2',
          destinoNexus: 'produtos, estoque_atual, historico_faturamento',
          frequencia: 'Agendado + Manual',
          modulosConsumidores: 'Produção, Vendas, Expedição, Administrativo',
          regrasConversao: ['Recalcula saldo vivo pelos movimentos (D7-estoque-produtos.sql).'],
          ultimaExecucao: '2026-12-17 18:30:00',
          volume: 842,
          status: 'ativo',
          dependencia: 'independente',
          observacao: 'Telas e drawers operam 100% no Postgres.',
        },
        {
          id: 'lotes',
          passo: 'Passos H + I + Sync Leve',
          fluxo: 'Lotes, Ordens de Produção e Reservas',
          origemLegado: 'Lotes, Lotes_Baixas',
          destinoNexus: 'erp_lotes_laudos, lotes_baixas, stock_movements',
          frequencia: 'Contínuo (5 min) + Sync Geral',
          modulosConsumidores: 'Produção, Físico-Química, Microbiologia, Estoque',
          regrasConversao: ['Laudos aprovados no Físico-Químico são espelhados via Outbox.'],
          ultimaExecucao: '2026-12-17 18:45:00',
          volume: 1320,
          status: 'ativo',
          dependencia: 'hibrido',
          observacao: 'Leitura 100% PG; aprovação físico-química envia via Outbox.',
        },
        {
          id: 'fiscal',
          passo: 'Passos J, M, N',
          fluxo: 'Vendas, Pedidos e Fiscal / NF-e',
          origemLegado: 'VENDAS1/2, Pedidos1/2',
          destinoNexus: 'sales_orders, sales_order_items, erp_vendas_nf',
          frequencia: 'Agendado + Manual',
          modulosConsumidores: 'Vendas, Vendas Online (Tiny), Expedição, Financeiro',
          regrasConversao: ['Traduz c_status legado para status_nexus canônico (144_e10).'],
          ultimaExecucao: '2026-12-17 18:30:00',
          volume: 5190,
          status: 'ativo',
          dependencia: 'dependencia_fiscal',
          observacao: 'Faturamento/NF-e permanece vinculado ao legado até validação fiscal.',
        },
      ],
    };
  }
  if (p === '/api/import/ponte-dgi/outbox') {
    return {
      itens: [
        {
          id: 12,
          chaveIdempotencia: 'mov:kits:45:montagem',
          modulo: 'producao',
          alvo: 'kits',
          status: 'concluido',
          tentativas: 0,
          maxTentativas: 8,
          ultimoErro: null,
          historicoErros: [],
          proximaTentativaEm: '2026-12-17 18:10:00',
          criadoEm: '2026-12-17 18:10:00',
          processadoEm: '2026-12-17 18:10:02',
        },
        {
          id: 11,
          chaveIdempotencia: 'fisco_laudo:ana-88',
          modulo: 'qualidade',
          alvo: 'fisco',
          status: 'falha_temporaria',
          tentativas: 2,
          maxTentativas: 8,
          ultimoErro: 'Sem conexão com o ERP: timeout 1.8s',
          historicoErros: [
            { tentativa: 1, em: '2026-12-17 18:02:00', tipoErro: 'indisponivel', erro: 'Conexão recusada' },
            { tentativa: 2, em: '2026-12-17 18:03:00', tipoErro: 'indisponivel', erro: 'Sem conexão com o ERP: timeout 1.8s' },
          ],
          proximaTentativaEm: '2026-12-17 18:05:00',
          criadoEm: '2026-12-17 18:01:55',
          processadoEm: null,
        },
      ],
    };
  }
  if (p === '/api/import/sync-lock') return { running: false, ageSeconds: 0, status: null };
  if (p === '/api/import/erp-sync-schedule') {
    return { ativo: true, horarios: ['06:00', '12:30'], auto_audit_interval_minutes: 15 };
  }
  if (p === '/api/import/history') return [];
  if (p === '/api/producao/cobertura/faltas-por-linha') {
    return { semana: '2026-W51', ordens: [], fila: [] };
  }
  if (p.includes('/api/products')) return { items: [] };
  if (p.includes('/api/configuracoes/aparencia') || p.includes('/api/geral/config')) return {};
  return [];
}

async function waitDevtools(cdpPort, stderrLogs) {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  const extra = stderrLogs.length > 0 ? `\nStderr navegador:\n${stderrLogs.join('')}` : '';
  throw new Error(`Navegador headless não iniciou CDP a tempo.${extra}`);
}

async function run() {
  const browserBin = findBrowser();
  if (!browserBin) {
    console.error('Nenhum binário Chromium/Chrome/Brave encontrado para o teste visual.');
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const appPort = await freePort();
  const cdpPort = await freePort();
  const userDataDir = `/tmp/nexus-visual-test-${Date.now()}`;
  fs.mkdirSync(userDataDir, { recursive: true });

  const viteBin = path.resolve(FRONTEND_DIR, 'node_modules/vite/bin/vite.js');
  const preview = spawn(process.execPath, [viteBin, 'preview', '--port', String(appPort), '--host', '127.0.0.1'], {
    cwd: FRONTEND_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('vite preview timeout')), 12000);
    preview.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(String(appPort))) {
        clearTimeout(t);
        resolve();
      }
    });
  });

  const browserStderr = [];
  const browser = spawn(
    browserBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-address=127.0.0.1',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  browser.stderr?.on('data', (chunk) => {
    if (browserStderr.length < 30) browserStderr.push(chunk.toString());
  });

  let wsUrl;
  try {
    wsUrl = await waitDevtools(cdpPort, browserStderr);
  } catch (err) {
    browser.stderr?.destroy();
    browser.kill('SIGKILL');
    preview.stdout?.destroy();
    preview.stderr?.destroy();
    preview.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
    throw err;
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

  let msgId = 0;
  const pending = new Map();
  const errors = [];

  ws.addEventListener('message', async (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    } else if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params;
      const body = Buffer.from(JSON.stringify(mockPayload(request.url))).toString('base64');
      ws.send(
        JSON.stringify({
          id: ++msgId,
          method: 'Fetch.fulfillRequest',
          params: {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
            body,
          },
        }),
      );
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
    } else if (m.method === 'Runtime.exceptionThrown') {
      const det = m.params.exceptionDetails || {};
      errors.push(det.exception?.description || det.text || 'Exceção JS não tratada');
    }
  });

  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++msgId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Fetch.enable', { patterns: [{ urlPattern: `*127.0.0.1:${appPort}/api/*` }] });

  const checks = [
    // Resoluções base (desktop 1366x768 e mobile 390x844)
    { name: 'login-desktop', path: '/', width: 1366, height: 768, auth: false },
    { name: 'login-mobile', path: '/', width: 390, height: 844, auth: false },
    { name: 'hub-desktop', path: '/?module=hub', width: 1366, height: 768, auth: true },
    { name: 'planejamento-desktop', path: '/?module=planejamento_producao', width: 1366, height: 768, auth: true, expectText: 'sem peso' },
    { name: 'planejamento-mobile', path: '/?module=planejamento_producao', width: 390, height: 844, auth: true, expectText: 'sem peso' },
    { name: 'compras-desktop', path: '/?module=compras_materia_prima', width: 1366, height: 768, auth: true },
    { name: 'compras-mobile', path: '/?module=compras_materia_prima', width: 390, height: 844, auth: true },
    { name: 'estoque-desktop', path: '/?module=estoque_materia_prima', width: 1366, height: 768, auth: true, expectText: 'Lauril' },
    { name: 'estoque-mobile', path: '/?module=estoque_materia_prima', width: 390, height: 844, auth: true, expectText: 'Lauril' },
    { name: 'ordens-manuais-desktop', path: '/?module=estoque_ordens_manuais', width: 1366, height: 768, auth: true, expectText: 'CSI-2026-0001' },
    { name: 'ordens-manuais-mobile', path: '/?module=estoque_ordens_manuais', width: 390, height: 844, auth: true, expectText: 'CSI-2026-0001' },
    { name: 'almox-desktop', path: '/?module=estoque_almoxarifado', width: 1366, height: 768, auth: true, expectText: 'Papel Toalha' },
    { name: 'almox-mobile', path: '/?module=estoque_almoxarifado', width: 390, height: 844, auth: true, expectText: 'Papel Toalha' },
    { name: 'equipamentos-desktop', path: '/?module=estoque_equipamentos', width: 1366, height: 768, auth: true, expectText: 'Envasadora' },
    { name: 'impressoras-desktop', path: '/?module=ferramentas_impressoras', width: 1366, height: 768, auth: true },
    { name: 'ponte-dgi-desktop', path: '/?module=hub_supervisor&tab=ponte_dgi', width: 1366, height: 768, auth: true, expectText: 'Saúde e Chaves da Ponte' },
    { name: 'ponte-dgi-mobile', path: '/?module=hub_supervisor&tab=ponte_dgi', width: 390, height: 844, auth: true, expectText: 'O que o Nexus envia' },

    // Resoluções menores / tablet / notebook 768p e 720p
    { name: 'hub-768x1024', path: '/?module=hub', width: 768, height: 1024, auth: true },
    { name: 'hub-1024x768', path: '/?module=hub', width: 1024, height: 768, auth: true },
    { name: 'planejamento-768x1024', path: '/?module=planejamento_producao', width: 768, height: 1024, auth: true, expectText: 'sem peso' },
    { name: 'planejamento-1024x768', path: '/?module=planejamento_producao', width: 1024, height: 768, auth: true, expectText: 'sem peso' },
    { name: 'compras-768x1024', path: '/?module=compras_materia_prima', width: 768, height: 1024, auth: true },
    { name: 'compras-1024x768', path: '/?module=compras_materia_prima', width: 1024, height: 768, auth: true },
    { name: 'estoque-768x1024', path: '/?module=estoque_materia_prima', width: 768, height: 1024, auth: true, expectText: 'Lauril' },
    { name: 'estoque-1024x768', path: '/?module=estoque_materia_prima', width: 1024, height: 768, auth: true, expectText: 'Lauril' },
    { name: 'almox-768x1024', path: '/?module=estoque_almoxarifado', width: 768, height: 1024, auth: true, expectText: 'Papel Toalha' },
    { name: 'almox-1024x768', path: '/?module=estoque_almoxarifado', width: 1024, height: 768, auth: true, expectText: 'Papel Toalha' },
    { name: 'ordens-manuais-1024x768', path: '/?module=estoque_ordens_manuais', width: 1024, height: 768, auth: true, expectText: 'CSI-2026-0001' },
    { name: 'ponte-dgi-768x1024', path: '/?module=hub_supervisor&tab=ponte_dgi', width: 768, height: 1024, auth: true, expectText: 'Saúde e Chaves da Ponte' },
    { name: 'ponte-dgi-1024x768', path: '/?module=hub_supervisor&tab=ponte_dgi', width: 1024, height: 768, auth: true, expectText: 'Saúde e Chaves da Ponte' },
    { name: 'compras-1280x720', path: '/?module=compras_materia_prima', width: 1280, height: 720, auth: true },
    { name: 'planejamento-1280x720', path: '/?module=planejamento_producao', width: 1280, height: 720, auth: true, expectText: 'sem peso' },
    { name: 'ponte-dgi-1280x720', path: '/?module=hub_supervisor&tab=ponte_dgi', width: 1280, height: 720, auth: true, expectText: 'Saúde e Chaves da Ponte' },
    // Rodada 2 — cobertura de Produção, Qualidade, Vendas, Expedição, Ferramentas e Administrativo em 768p/1024p/mobile
    { name: 'kits-768x1024', path: '/?module=montagem_kits', width: 768, height: 1024, auth: true },
    { name: 'kits-1024x768', path: '/?module=montagem_kits', width: 1024, height: 768, auth: true },
    { name: 'kits-mobile', path: '/?module=montagem_kits', width: 390, height: 844, auth: true },
    { name: 'fisco-768x1024', path: '/?module=fisco_quimica', width: 768, height: 1024, auth: true },
    { name: 'fisco-1024x768', path: '/?module=fisco_quimica', width: 1024, height: 768, auth: true },
    { name: 'microbio-768x1024', path: '/?module=microbiologia', width: 768, height: 1024, auth: true },
    { name: 'microbio-1024x768', path: '/?module=microbiologia', width: 1024, height: 768, auth: true },
    { name: 'pops-768x1024', path: '/?module=qualidade_pops', width: 768, height: 1024, auth: true },
    { name: 'pops-1024x768', path: '/?module=qualidade_pops', width: 1024, height: 768, auth: true },
    { name: 'pops-mobile', path: '/?module=qualidade_pops', width: 390, height: 844, auth: true },
    { name: 'recebimento-mp-768x1024', path: '/?module=qualidade_recebimento_mp', width: 768, height: 1024, auth: true },
    { name: 'recebimento-mp-1024x768', path: '/?module=qualidade_recebimento_mp', width: 1024, height: 768, auth: true },
    { name: 'avarias-768x1024', path: '/?module=qualidade_avarias', width: 768, height: 1024, auth: true },
    { name: 'avarias-1024x768', path: '/?module=qualidade_avarias', width: 1024, height: 768, auth: true },
    { name: 'devolucoes-768x1024', path: '/?module=qualidade_devolucoes', width: 768, height: 1024, auth: true },
    { name: 'devolucoes-1024x768', path: '/?module=qualidade_devolucoes', width: 1024, height: 768, auth: true },
    { name: 'vendas-768x1024', path: '/?module=vendas', width: 768, height: 1024, auth: true },
    { name: 'vendas-1024x768', path: '/?module=vendas', width: 1024, height: 768, auth: true },
    { name: 'vendas-online-768x1024', path: '/?module=vendas_online', width: 768, height: 1024, auth: true },
    { name: 'vendas-online-1024x768', path: '/?module=vendas_online', width: 1024, height: 768, auth: true },
    { name: 'alocacao-768x1024', path: '/?module=expedicao_alocacao', width: 768, height: 1024, auth: true },
    { name: 'alocacao-1024x768', path: '/?module=expedicao_alocacao', width: 1024, height: 768, auth: true },
    { name: 'etiquetas-768x1024', path: '/?module=ferramentas_etiquetas', width: 768, height: 1024, auth: true },
    { name: 'etiquetas-1024x768', path: '/?module=ferramentas_etiquetas', width: 1024, height: 768, auth: true },
    { name: 'etiquetas-mobile', path: '/?module=ferramentas_etiquetas', width: 390, height: 844, auth: true },
    { name: 'manutencoes-768x1024', path: '/?module=estoque_manutencoes', width: 768, height: 1024, auth: true },
    { name: 'manutencoes-1024x768', path: '/?module=estoque_manutencoes', width: 1024, height: 768, auth: true },
    { name: 'linha-produtos-768x1024', path: '/?module=admin_linha_produtos', width: 768, height: 1024, auth: true },
    { name: 'linha-produtos-1024x768', path: '/?module=admin_linha_produtos', width: 1024, height: 768, auth: true },
    { name: 'mapa-768x1024', path: '/?module=mapa_arquitetura', width: 768, height: 1024, auth: true },
    { name: 'mapa-1024x768', path: '/?module=mapa_arquitetura', width: 1024, height: 768, auth: true },
    // Rodada 3 — módulos restantes (Produção, Admin, Qualidade, Ferramentas, Financeiro)
    { name: 'producao-1024x768', path: '/?module=producao', width: 1024, height: 768, auth: true },
    { name: 'bases-1024x768', path: '/?module=producao_bases', width: 1024, height: 768, auth: true },
    { name: 'proc-1024x768', path: '/?module=producao_proc', width: 1024, height: 768, auth: true },
    { name: 'funcionarios-1024x768', path: '/?module=admin_funcionarios', width: 1024, height: 768, auth: true },
    { name: 'acomp-prod-1024x768', path: '/?module=admin_acompanhamento_producao', width: 1024, height: 768, auth: true },
    { name: 'treinamentos-1024x768', path: '/?module=qualidade_treinamentos', width: 1024, height: 768, auth: true },
    { name: 'temperatura-1024x768', path: '/?module=qualidade_temperatura', width: 1024, height: 768, auth: true },
    { name: 'limpeza-1024x768', path: '/?module=qualidade_limpeza', width: 1024, height: 768, auth: true },
    { name: 'documentacao-1024x768', path: '/?module=qualidade_documentacao', width: 1024, height: 768, auth: true },
    { name: 'balanca-1024x768', path: '/?module=ferramentas_balanca', width: 1024, height: 768, auth: true },
    { name: 'relatorios-1024x768', path: '/?module=ferramentas_relatorios', width: 1024, height: 768, auth: true },
    { name: 'financeiro-1024x768', path: '/?module=financeiro', width: 1024, height: 768, auth: true },
    // Rodada 4 — últimos módulos descobertos + mobile/768p adicionais
    { name: 'cotacoes-768x1024', path: '/?module=compras_quotations', width: 768, height: 1024, auth: true },
    { name: 'pedidos-compra-768x1024', path: '/?module=compras_pedidos', width: 768, height: 1024, auth: true },
    { name: 'notas-compra-768x1024', path: '/?module=compras_notas', width: 768, height: 1024, auth: true },
    { name: 'simulador-compra-768x1024', path: '/?module=compras_simulation', width: 768, height: 1024, auth: true },
    { name: 'acabados-768x1024', path: '/?module=estoque_produtos', width: 768, height: 1024, auth: true },
    { name: 'ecommerce-768x1024', path: '/?module=expedicao_ecommerce', width: 768, height: 1024, auth: true },
    { name: 'ecommerce-mobile', path: '/?module=expedicao_ecommerce', width: 390, height: 844, auth: true },
    { name: 'admin-rel-768x1024', path: '/?module=admin_produtos_ativos_relatorios', width: 768, height: 1024, auth: true },
    { name: 'producao-768x1024', path: '/?module=producao', width: 768, height: 1024, auth: true },
    { name: 'financeiro-768x1024', path: '/?module=financeiro', width: 768, height: 1024, auth: true },
    { name: 'financeiro-mobile', path: '/?module=financeiro', width: 390, height: 844, auth: true },
    { name: 'fisco-mobile', path: '/?module=fisco_quimica', width: 390, height: 844, auth: true },
    { name: 'vendas-mobile', path: '/?module=vendas', width: 390, height: 844, auth: true },
    { name: 'avarias-mobile', path: '/?module=qualidade_avarias', width: 390, height: 844, auth: true },
  ];

  const failures = [];

  try {
    for (const item of checks) {
      await cdp('Emulation.setDeviceMetricsOverride', {
        width: item.width,
        height: item.height,
        deviceScaleFactor: 1,
        mobile: item.width < 500,
      });

      await cdp('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
      await new Promise((r) => setTimeout(r, 300));

      if (item.auth) {
        const userJson = JSON.stringify({
          id: '1',
          displayName: 'Operador Teste',
          role: 'supervisor',
          photoURL: '',
          podeLogar: true,
          setorPrincipalId: null,
          setoresAtuacao: [],
          modules: ['*'],
          isSupervisor: true,
        });
        await cdp('Runtime.evaluate', {
          expression: `localStorage.setItem('natum_auth_token', 'visual-test'); localStorage.setItem('natum_auth_user', ${JSON.stringify(userJson)});`,
        });
      } else {
        await cdp('Runtime.evaluate', {
          expression: `localStorage.removeItem('natum_auth_token'); localStorage.removeItem('natum_auth_user');`,
        });
      }

      await cdp('Page.navigate', { url: `http://127.0.0.1:${appPort}${item.path}` });
      await new Promise((r) => setTimeout(r, 1500));
      for (let w = 0; w < 10; w++) {
        const probe = await cdp('Runtime.evaluate', {
          expression: `(document.body.innerText || '').trim()`,
          returnByValue: true,
        });
        const t = probe.result.value || '';
        if (t && !t.endsWith('Carregando...') && (!item.expectText || t.includes(item.expectText))) break;
        await new Promise((r) => setTimeout(r, 300));
      }

      const metrics = await cdp('Runtime.evaluate', {
        expression: `(() => {
          const header = document.querySelector('header');
          const nav = header ? header.querySelector('nav') : null;
          const main = document.querySelector('main');
          const aside = document.querySelector('aside');
          const mainRect = main ? main.getBoundingClientRect() : null;
          const headerRect = header ? header.getBoundingClientRect() : null;
          const scrollContainers = [...document.querySelectorAll('div, section, main')]
            .filter((el) => {
              const s = getComputedStyle(el);
              return (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 4;
            })
            .map((el) => ({
              cls: (el.className || '').toString().slice(0, 60),
              sw: el.scrollWidth,
              cw: el.clientWidth,
            }));
          return {
            scrollW: document.documentElement.scrollWidth,
            innerW: window.innerWidth,
            headerH: headerRect ? Math.round(headerRect.height) : 0,
            headerOverflow: header ? header.scrollWidth > header.clientWidth + 1 : false,
            navScrollOverflow: nav ? nav.scrollWidth - nav.clientWidth : 0,
            asideW: aside ? Math.round(aside.getBoundingClientRect().width) : 0,
            mainW: mainRect ? Math.round(mainRect.width) : Math.round(window.innerWidth),
            mainOverflow: main ? main.scrollWidth > main.clientWidth + 2 : false,
            scrollContainersCount: scrollContainers.length,
            scrollContainers: scrollContainers.slice(0, 3),
            text: (document.body.innerText || '').trim(),
            mainTextLen: main ? (main.innerText || '').trim().length : (document.body.innerText || '').trim().length,
          };
        })()`,
        returnByValue: true,
      });

      const {
        scrollW,
        innerW,
        headerH,
        headerOverflow,
        navScrollOverflow,
        asideW,
        mainW,
        mainOverflow,
        scrollContainersCount,
        scrollContainers,
        text,
        mainTextLen,
      } = metrics.result.value;
      const shot = await cdp('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(OUT_DIR, `${item.name}.png`), Buffer.from(shot.data, 'base64'));

      if (scrollW > innerW) {
        failures.push(`${item.name}: estouro horizontal (${scrollW}px > ${innerW}px)`);
      }
      if (headerOverflow) {
        failures.push(`${item.name}: header com estouro horizontal`);
      }
      if (navScrollOverflow > 0) {
        failures.push(`${item.name}: menu superior (nav) cortado (+${navScrollOverflow}px)`);
      }
      if (headerH > 84) {
        failures.push(`${item.name}: header alto demais (${headerH}px > 84px)`);
      }
      if (text.length < 25) {
        failures.push(`${item.name}: conteúdo vazio/tela branca (${text.length} chars)`);
      }
      if (item.auth && mainTextLen < 15) {
        failures.push(`${item.name}: área principal (<main>) vazia/tela branca (${mainTextLen} chars)`);
      }
      if (text.includes('Ocorreu um erro inesperado')) {
        failures.push(`${item.name}: ErrorBoundary disparado`);
      }
      if (/\bNaN\b/.test(text) || /\bundefined\b/.test(text)) {
        failures.push(`${item.name}: texto com NaN ou undefined visível na tela`);
      }
      if (item.expectText && !text.includes(item.expectText)) {
        failures.push(`${item.name}: texto esperado ausente ("${item.expectText}")`);
      }

      if (item.name === 'almox-desktop') {
        const clicked = await cdp('Runtime.evaluate', {
          expression: `(() => {
            const retBtn = [...document.querySelectorAll('button')].find(b => b.offsetParent !== null && b.textContent && b.textContent.trim() === 'Retirar');
            if (retBtn) retBtn.click();
            return !!retBtn;
          })()`,
          returnByValue: true,
        });
        await new Promise((r) => setTimeout(r, 350));
        const hasModal = await cdp('Runtime.evaluate', {
          expression: `Boolean(document.querySelector('[role="dialog"]')) && (document.body.innerText || '').includes('Registrar retirada')`,
          returnByValue: true,
        });
        if (!clicked.result.value || !hasModal.result.value) {
          failures.push('almox-desktop: modal de retirada rápida não abriu ao clicar em "Retirar"');
        }
      }
      if (item.name === 'planejamento-desktop') {
        const opened = await cdp('Runtime.evaluate', {
          expression: `(() => {
            const btn = [...document.querySelectorAll('button')].find(b => b.textContent && b.textContent.includes('Ver lista'));
            if (btn) btn.click();
            return !!btn;
          })()`,
          returnByValue: true,
        });
        await new Promise((r) => setTimeout(r, 350));
        const hasDrawer = await cdp('Runtime.evaluate', {
          expression: `Boolean(document.querySelector('[role="dialog"], aside')) && (document.body.innerText || '').includes('CREME HIDRATANTE')`,
          returnByValue: true,
        });
        if (!opened.result.value || !hasDrawer.result.value) {
          failures.push('planejamento-desktop: drawer de produtos sem peso não abriu ao clicar em "Ver lista"');
        }
      }
      if (item.name === 'ponte-dgi-desktop' || item.name === 'ponte-dgi-mobile') {
        const modo = item.name.endsWith('mobile') ? 'mobile' : 'desktop';
        for (const sub of [
          { label: 'Importações & Agendamento', slug: `ponte-dgi-importacoes-${modo}`, expect: 'Agendamento Automático' },
          { label: 'Auditoria Hub × ERP', slug: `ponte-dgi-auditoria-${modo}`, expect: 'Auditoria de Estoque' },
        ]) {
          const clickedSub = await cdp('Runtime.evaluate', {
            expression: `(() => {
              const b = [...document.querySelectorAll('button')].find(x => x.textContent && x.textContent.includes(${JSON.stringify(sub.label)}));
              if (b) b.click();
              return !!b;
            })()`,
            returnByValue: true,
          });
          await new Promise((r) => setTimeout(r, 450));
          const subMetrics = await cdp('Runtime.evaluate', {
            expression: `({
              scrollW: document.documentElement.scrollWidth,
              innerW: window.innerWidth,
              text: (document.body.innerText || '').trim(),
            })`,
            returnByValue: true,
          });
          const subShot = await cdp('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(OUT_DIR, `${sub.slug}.png`), Buffer.from(subShot.data, 'base64'));
          if (!clickedSub.result.value || !subMetrics.result.value.text.includes(sub.expect)) {
            failures.push(`${sub.slug}: conteúdo esperado ausente ("${sub.expect}")`);
          }
          if (subMetrics.result.value.scrollW > subMetrics.result.value.innerW) {
            failures.push(`${sub.slug}: estouro horizontal (${subMetrics.result.value.scrollW}px > ${subMetrics.result.value.innerW}px)`);
          }
        }
      }
      const notes = [];
      if (asideW > 0) notes.push(`aside=${asideW}px`);
      if (mainW) notes.push(`main=${mainW}px`);
      if (navScrollOverflow > 4) notes.push(`navOverflow=+${navScrollOverflow}px`);
      if (mainOverflow) notes.push('mainOverflow');
      if (scrollContainersCount > 0) {
        notes.push(
          `hScroll=${scrollContainersCount}(${scrollContainers.map((c) => `${c.cw}/${c.sw}`).join(',')})`,
        );
      }
      console.log(`✔ ${item.name} (${scrollW}/${innerW}px, hdr=${headerH}px${notes.length ? ', ' + notes.join(', ') : ''})`);
    }

    if (errors.length > 0) {
      failures.push(`Erros no console do navegador: ${errors.join(' | ')}`);
    }

    if (failures.length > 0) {
      console.error('\nFalhas visuais/layout detectadas:');
      failures.forEach((f) => console.error(` - ${f}`));
      process.exitCode = 1;
    } else {
      console.log(`\ntest:visual concluído (${checks.length} visões OK, 0 erros de console, 0 estouros).`);
    }
  } finally {
    ws.close();
    browser.stderr?.destroy();
    browser.kill('SIGKILL');
    preview.stdout?.destroy();
    preview.stderr?.destroy();
    preview.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
  process.exit(process.exitCode ?? 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
