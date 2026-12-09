import { hubJson, ApiError, apiJson } from './http';
import type {
  Category, Supplier, Item, Invoice, GrupoSugestaoFornecedor, SimulacaoLote, PropostaSubcategoria, ResumoSubcategoria, AcuraciaDuracao,
  DemandResult, Quotation, QuotationItem, QuotationPrice,
  ImportResult, StockImport, PricePoint, SupplierSpend, CategorySpend,
  ComprasAppConfig, MicrobioAppConfig, FiscoAppConfig, Feedback, Product, Report,
  FiscoQuimicaPattern, FiscoQuimicaAgent, FiscoQuimicaAnalysis, LoteLookup,
  FiscoErpLoteItem, FiscoErpLoteInsumo,
  CustomPurchaseConfigRow,
  PurchaseRequestBatch, PurchaseRequestBatchDetail, CreatePurchaseRequestBatchInput, CreatePurchaseRequestItemInput, ActiveRequestedItemSummary,
  ModuloListaCompra, ListaCompraResposta
} from './types';
import type { FeedbackSubmitInput, FeedbackAdminUpdate, FeedbackNote, FeedbackDetail } from './types';

function qs(params: Record<string, string | number | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

function modeToQuery(mode?: string) {
  if (mode === 'embalagens') return 'embalagens';
  if (mode === 'materia_prima') return 'materia_prima';
  if (mode === 'coloracao') return 'coloracao';
  if (mode === 'apoio') return 'apoio';
  return undefined;
}

export const api = {
  // === COMPRAS: IMPORTAÇÃO ===
  importStock(rows: any[], filename: string): Promise<ImportResult> {
    return hubJson('compras/imports/stock', { method: 'POST', body: JSON.stringify({ rows, filename }) });
  },
  importConsumption(rows: any[], year: number, filename: string): Promise<ImportResult> {
    return hubJson('compras/imports/consumption', { method: 'POST', body: JSON.stringify({ rows, year, filename }) });
  },
  importInvoices(rows: any[], filename: string): Promise<ImportResult> {
    return hubJson('compras/imports/invoices', { method: 'POST', body: JSON.stringify({ rows, filename }) });
  },
  getImportHistory(): Promise<StockImport[]> {
    return hubJson('compras/imports/history');
  },
  getNfImportControl(): Promise<{ lastPeriodEnd: string } | null> {
    return hubJson('compras/imports/nf-control');
  },

  // === COMPRAS: ITENS ===
  getItems(categoryId?: string): Promise<Item[]> {
    return hubJson(`compras/items${qs({ categoryId })}`);
  },
  updateItemDetails(code: string, notes: string | null, isIgnored: boolean): Promise<void> {
    return hubJson('compras/items/details', { method: 'POST', body: JSON.stringify({ code, notes, isIgnored }) });
  },
  createItemNexus(
    data: {
      code: string;
      description: string;
      unit: string;
      categoryId?: string | null;
      notes?: string | null;
      controlaEstoque?: boolean;
      larguraCm?: number | null;
      alturaCm?: number | null;
      comprimentoCm?: number | null;
      pesoTaraKg?: number | null;
      podeGirar?: boolean;
    },
    confirmar = false
  ): Promise<any> {
    return hubJson(`compras/items/nexus${confirmar ? '?confirmar=true' : ''}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  updateItemE3(
    code: string,
    data: {
      description?: string;
      unit?: string;
      categoryId?: string | null;
      notes?: string | null;
      controlaEstoque?: boolean;
      larguraCm?: number | null;
      alturaCm?: number | null;
      comprimentoCm?: number | null;
      pesoTaraKg?: number | null;
      podeGirar?: boolean;
    },
    confirmar = false
  ): Promise<any> {
    return hubJson(`compras/items/${encodeURIComponent(code)}${confirmar ? '?confirmar=true' : ''}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
  deleteItemNexus(code: string, motivo: string, confirmar = false): Promise<any> {
    return hubJson(
      `compras/items/${encodeURIComponent(code)}${qs({ motivo, confirmar: confirmar ? 'true' : undefined })}`,
      { method: 'DELETE' }
    );
  },
  getSimilarItems(code: string): Promise<Item[]> {
    return hubJson(`compras/items/similar${qs({ code })}`);
  },
  getSimilarPairs(): Promise<{ codeA: string; codeB: string }[]> {
    return hubJson('compras/items/similar/pairs');
  },
  getSimilarGroups(): Promise<{ groupId: string; stockTotal: number; members: { code: string; description: string; unit: string; stock: number }[] }[]> {
    return hubJson('compras/items/similar/groups');
  },
  linkSimilarGroup(codes: string[], groupId?: string): Promise<void> {
    return hubJson('compras/items/similar/link', { method: 'POST', body: JSON.stringify({ codes, groupId }) });
  },
  unlinkSimilarItem(code: string, motivo: string): Promise<void> {
    return hubJson(`compras/items/similar/item/${encodeURIComponent(code)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  unlinkSimilarGroup(groupId: string, motivo: string): Promise<void> {
    return hubJson(`compras/items/similar/groups/${encodeURIComponent(groupId)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  getStockCalibrations(): Promise<string[]> {
    return hubJson('compras/items/stock-calibrations');
  },
  /** Grava na hora (confirmar=true); a calibração vale como diferença sobre o ERP e acompanha as movimentações. */
  setItemRealStock(code: string, stock: number, motivo = 'Ajuste de estoque real pela tela'): Promise<void> {
    return hubJson('compras/items/stock?confirmar=true', { method: 'POST', body: JSON.stringify({ code, stock, motivo }) });
  },
  removeStockCalibration(code: string, motivo = 'Calibração removida pela tela'): Promise<void> {
    return hubJson('compras/items/stock/remover?confirmar=true', { method: 'POST', body: JSON.stringify({ code, motivo }) });
  },
  addSimilarItem(codeA: string, codeB: string): Promise<void> {
    return hubJson('compras/items/similar', { method: 'POST', body: JSON.stringify({ codeA, codeB }) });
  },
  removeSimilarItem(codeA: string, codeB: string, motivo: string): Promise<void> {
    return hubJson(`compras/items/similar${qs({ codeA, codeB, motivo })}`, { method: 'DELETE' });
  },
  updateItemsCategory(codes: string[], categoryId: string | null): Promise<void> {
    return hubJson('compras/items/category', { method: 'POST', body: JSON.stringify({ codes, categoryId }) });
  },
  importItemObservations(observations: { code: string; notes: string }[]): Promise<void> {
    return hubJson('compras/items/observations', { method: 'POST', body: JSON.stringify({ observations }) });
  },

  // === COMPRAS: DEMANDAS ===
  getDemands(categoryId?: string, targetDays?: number, criterio?: string): Promise<DemandResult[]> {
    return hubJson(`compras/demands${qs({ categoryId, targetDays: targetDays || 90, criterio })}`);
  },
  getCustomPurchaseConfigs(): Promise<CustomPurchaseConfigRow[]> {
    return hubJson('compras/custom-configs');
  },
  saveCustomPurchaseConfig(row: CustomPurchaseConfigRow): Promise<void> {
    return hubJson('compras/custom-configs', { method: 'POST', body: JSON.stringify({ row }) });
  },
  deleteCustomPurchaseConfig(level: string, targetId: string, motivo: string): Promise<void> {
    return hubJson(`compras/custom-configs${qs({ level, targetId, motivo })}`, { method: 'DELETE' });
  },

  // === COMPRAS: LOTES DE SOLICITAÇÃO & LISTAS ===
  getPurchaseLists(params?: { modulo?: string; status?: string; search?: string }): Promise<PurchaseRequestBatch[]> {
    return hubJson(`compras/listas${qs({ modulo: params?.modulo, status: params?.status, search: params?.search })}`);
  },
  getPurchaseListDetail(id: string): Promise<PurchaseRequestBatchDetail> {
    return hubJson(`compras/listas/${encodeURIComponent(id)}`);
  },
  createPurchaseList(payload: CreatePurchaseRequestBatchInput): Promise<PurchaseRequestBatchDetail> {
    return hubJson('compras/listas', { method: 'POST', body: JSON.stringify(payload) });
  },
  updatePurchaseList(id: string, payload: { status?: string; observacoes?: string; titulo?: string; motivo?: string }, confirmar = false): Promise<void> {
    return hubJson(`compras/listas/${encodeURIComponent(id)}${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'PATCH', body: JSON.stringify(payload) });
  },
  incluirItensLista(id: string, body: { itens: CreatePurchaseRequestItemInput[]; motivo: string }, confirmar = false): Promise<unknown> {
    return hubJson(`compras/listas/${encodeURIComponent(id)}/itens${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'POST', body: JSON.stringify(body) });
  },
  retirarItensLista(id: string, body: { codigos: string[]; motivo: string }, confirmar = false): Promise<unknown> {
    return hubJson(`compras/listas/${encodeURIComponent(id)}/itens/retirar${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'POST', body: JSON.stringify(body) });
  },
  deletePurchaseList(id: string, motivo: string): Promise<void> {
    return hubJson(`compras/listas/${encodeURIComponent(id)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  getActiveRequestedItems(): Promise<ActiveRequestedItemSummary[]> {
    return hubJson('compras/itens-solicitados');
  },

  // === COMPRAS: LISTA DE COMPRA (no servidor, uma por módulo) ===
  getListaCompra(modulo: ModuloListaCompra): Promise<ListaCompraResposta> {
    return hubJson(`compras/lista-compra${qs({ modulo })}`);
  },
  adicionarItensListaCompra(modulo: ModuloListaCompra, codigos: string[]): Promise<unknown> {
    return hubJson('compras/lista-compra/adicionar?confirmar=true', { method: 'POST', body: JSON.stringify({ modulo, codigos }) });
  },
  removerItensListaCompra(modulo: ModuloListaCompra, codigos: string[]): Promise<unknown> {
    return hubJson('compras/lista-compra/remover?confirmar=true', { method: 'POST', body: JSON.stringify({ modulo, codigos }) });
  },
  ajustarItemListaCompra(modulo: ModuloListaCompra, codigo: string, ajuste: { quantidadeManual: number | null; mediaManual: number | null }): Promise<unknown> {
    return hubJson('compras/lista-compra/ajustar?confirmar=true', { method: 'POST', body: JSON.stringify({ modulo, codigo, ...ajuste }) });
  },


  // === COMPRAS: COTAÇÕES ===
  createQuotation(title: string, itemCodes: string[], recommendedQtys: number[]): Promise<string> {
    return hubJson('compras/quotations', { method: 'POST', body: JSON.stringify({ title, itemCodes, recommendedQtys }) });
  },
  getQuotations(status?: string): Promise<Quotation[]> {
    return hubJson(`compras/quotations${qs({ status })}`);
  },
  getQuotationDetail(id: string): Promise<{ quotation: Quotation; items: QuotationItem[] }> {
    return hubJson(`compras/quotations/${encodeURIComponent(id)}`);
  },
  updateQuotationStatus(id: string, status: string, notes?: string): Promise<void> {
    return hubJson(`compras/quotations/${encodeURIComponent(id)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, notes: notes || null }),
    });
  },
  addQuotationPrice(price: Omit<QuotationPrice, 'id' | 'supplierName' | 'isSelected'>): Promise<void> {
    return hubJson('compras/quotations/prices', { method: 'POST', body: JSON.stringify({ price }) });
  },
  selectSupplier(quotationItemId: string, priceId: string): Promise<void> {
    return hubJson('compras/quotations/select-supplier', {
      method: 'POST',
      body: JSON.stringify({ quotationItemId, priceId }),
    });
  },
  deleteQuotation(id: string, motivo: string): Promise<void> {
    return hubJson(`compras/quotations/${encodeURIComponent(id)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  updateQuotationItemQty(id: string, field: 'approved' | 'final', qty: number): Promise<void> {
    return hubJson(`compras/quotations/${encodeURIComponent(id)}/qty`, {
      method: 'POST',
      body: JSON.stringify({ field, qty }),
    });
  },

  // === COMPRAS: FORNECEDORES ===
  getSuppliers(mode?: string): Promise<Supplier[]> {
    return hubJson(`compras/suppliers${qs({ mode: modeToQuery(mode) })}`);
  },
  saveSupplier(supplier: Supplier): Promise<void> {
    return hubJson('compras/suppliers', { method: 'POST', body: JSON.stringify(supplier) });
  },
  createSupplierNexus(
    data: { name: string; cnpj?: string | null; contact?: string | null; email?: string | null; notes?: string | null; parentId?: string | null },
    confirmar = false
  ): Promise<any> {
    return hubJson(`compras/suppliers/nexus${confirmar ? '?confirmar=true' : ''}`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  updateSupplierE3(
    id: string,
    data: { name: string; cnpj?: string | null; contact?: string | null; email?: string | null; notes?: string | null; parentId?: string | null },
    confirmar = false
  ): Promise<any> {
    return hubJson(`compras/suppliers/${encodeURIComponent(id)}${confirmar ? '?confirmar=true' : ''}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
  deleteSupplierNexus(id: string, motivo: string, confirmar = false): Promise<any> {
    return hubJson(
      `compras/suppliers/${encodeURIComponent(id)}${qs({ motivo, confirmar: confirmar ? 'true' : undefined })}`,
      { method: 'DELETE' }
    );
  },
  /** Grava na hora (confirmar=true): a tela já pede a confirmação ao operador; o motivo vai para a auditoria. */
  unifySuppliers(parentId: string, childIds: string[], motivo = 'Unificação pela tela Fornecedores'): Promise<void> {
    return hubJson('compras/suppliers/unify?confirmar=true', { method: 'POST', body: JSON.stringify({ parentId, childIds, motivo }) });
  },
  getAcuraciaDuracao(horizonteDias = 30): Promise<AcuraciaDuracao> {
    return hubJson(`compras/duracao/acuracia?horizonte=${horizonteDias}`);
  },
  getSimulacaoDoLote(id: string): Promise<SimulacaoLote> {
    return hubJson(`compras/listas/${encodeURIComponent(id)}/simulacao`);
  },
  getPropostasSubcategoria(status = 'pendente'): Promise<PropostaSubcategoria[]> {
    return hubJson(`compras/categories/propostas?status=${status}`);
  },
  getResumoSubcategorias(): Promise<ResumoSubcategoria[]> {
    return hubJson('compras/categories/resumo');
  },
  aprovarPropostaSubcategoria(id: string, motivo = 'Aprovada pelo supervisor'): Promise<void> {
    return hubJson(`compras/categories/propostas/${encodeURIComponent(id)}/aprovar?confirmar=true`, { method: 'POST', body: JSON.stringify({ motivo }) });
  },
  recusarPropostaSubcategoria(id: string, motivo: string): Promise<void> {
    return hubJson(`compras/categories/propostas/${encodeURIComponent(id)}/recusar?confirmar=true`, { method: 'POST', body: JSON.stringify({ motivo }) });
  },
  getSugestoesUnificacaoFornecedores(): Promise<GrupoSugestaoFornecedor[]> {
    return hubJson('compras/suppliers/unify-suggestions');
  },
  unlinkSupplier(supplierId: string, motivo = 'Desvinculado pela tela Fornecedores'): Promise<void> {
    return hubJson('compras/suppliers/unlink?confirmar=true', { method: 'POST', body: JSON.stringify({ supplierId, motivo }) });
  },
  getSupplierHistory(id: string): Promise<{ invoices: Invoice[]; pricePoints: PricePoint[] }> {
    return hubJson(`compras/suppliers/${encodeURIComponent(id)}/history`);
  },

  // === COMPRAS: RELATÓRIOS ===
  getPriceEvolution(itemCode: string): Promise<PricePoint[]> {
    return hubJson(`compras/price-evolution${qs({ itemCode })}`);
  },
  getSpendingBySupplier(start: string, end: string, mode?: string): Promise<SupplierSpend[]> {
    return hubJson(`compras/spending/supplier${qs({ start, end, mode: modeToQuery(mode) })}`);
  },
  getSpendingByCategory(start: string, end: string, mode?: string): Promise<CategorySpend[]> {
    return hubJson(`compras/spending/category${qs({ start, end, mode: modeToQuery(mode) })}`);
  },

  // === COMPRAS: CATEGORIAS ===
  getCategories(): Promise<Category[]> {
    return hubJson('compras/categories');
  },
  saveCategory(category: Category): Promise<void> {
    return hubJson('compras/categories', { method: 'POST', body: JSON.stringify(category) });
  },
  criarSubcategoria(body: { nome: string; parentId: string; motivo: string; periodo?: number }, confirmar = false): Promise<unknown> {
    return hubJson(`compras/categories${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'POST', body: JSON.stringify(body) });
  },
  ajustarSubcategoria(id: string, body: { nome?: string; periodo?: number; motivo: string; permitirRestrito?: boolean }, confirmar = false): Promise<unknown> {
    return hubJson(`compras/categories/${encodeURIComponent(id)}${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'PATCH', body: JSON.stringify(body) });
  },
  moverItensCategoria(body: { codigos: string[]; categoryId: string; motivo: string }, confirmar = false): Promise<unknown> {
    return hubJson(`compras/items/categoria/bulk${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'POST', body: JSON.stringify(body) });
  },
  alterarStatusItem(code: string, body: { status: 'ativo' | 'suspenso' | 'ignorado'; motivo: string }, confirmar = false): Promise<unknown> {
    return hubJson(`compras/items/${encodeURIComponent(code)}/status${qs({ confirmar: confirmar ? 'true' : undefined })}`, { method: 'POST', body: JSON.stringify(body) });
  },
  deleteCategory(id: string, motivo: string): Promise<void> {
    return hubJson(`compras/categories/${encodeURIComponent(id)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  getPinnedSubcategories(): Promise<string[]> {
    return hubJson('compras/pinned-subcategories');
  },
  savePinnedSubcategories(ids: string[]): Promise<void> {
    return hubJson('compras/pinned-subcategories', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  },

  // === COMPRAS: CONFIG ===
  getComprasConfig(key?: string): Promise<ComprasAppConfig | null> {
    return hubJson(`compras/config${qs({ key })}`);
  },
  saveComprasConfig(config: ComprasAppConfig, key?: string): Promise<void> {
    return hubJson(`compras/config${qs({ key })}`, { method: 'POST', body: JSON.stringify({ config, key }) });
  },

  // === MICROBIOLOGIA ===
  getProducts(): Promise<Product[]> {
    return hubJson('microbio/products');
  },
  saveProduct(product: Product): Promise<void> {
    return hubJson('microbio/products', { method: 'POST', body: JSON.stringify(product) });
  },
  deleteProduct(code: string, motivo: string): Promise<void> {
    return hubJson(`microbio/products/${encodeURIComponent(code)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  deleteAllProducts(motivo: string): Promise<void> {
    return hubJson(`microbio/products${qs({ motivo })}`, { method: 'DELETE' });
  },
  getReports(): Promise<Report[]> {
    return hubJson('microbio/reports');
  },
  saveReports(reports: Report | Report[]): Promise<void> {
    const list = Array.isArray(reports) ? reports : [reports];
    return hubJson('microbio/reports', { method: 'POST', body: JSON.stringify({ reports: list }) });
  },
  markReportsPrinted(ids: string[], printed: boolean = true): Promise<void> {
    return hubJson('microbio/reports/printed', {
      method: 'POST',
      body: JSON.stringify({ ids, printed }),
    });
  },
  deleteReport(id: string, motivo: string): Promise<void> {
    return hubJson(`microbio/reports/${encodeURIComponent(id)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  getMicrobioConfig(): Promise<MicrobioAppConfig | null> {
    return hubJson('microbio/config');
  },
  saveMicrobioConfig(config: MicrobioAppConfig): Promise<void> {
    return hubJson('microbio/config', { method: 'POST', body: JSON.stringify(config) });
  },

  // === ADMIN (PostgreSQL via REST) ===
  resetOperationalData(): Promise<{ status: string; message: string }> {
    return hubJson('admin/db-reset', { method: 'POST' });
  },

  // === FEEDBACKS ===
  submitFeedback(input: FeedbackSubmitInput): Promise<void> {
    return hubJson('feedbacks', { method: 'POST', body: JSON.stringify(input) });
  },
  getFeedbacksManage(): Promise<Feedback[]> {
    return hubJson('feedbacks/manage');
  },
  getFeedbackDetail(id: string): Promise<FeedbackDetail> {
    return hubJson(`feedbacks/${encodeURIComponent(id)}`);
  },
  addFeedbackNote(id: string, body: string): Promise<FeedbackNote> {
    return hubJson(`feedbacks/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
  },
  updateFeedback(id: string, update: FeedbackAdminUpdate): Promise<void> {
    return hubJson(`feedbacks/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(update) });
  },
  reorderFeedbacks(items: { id: string; priority: number }[]): Promise<void> {
    return hubJson('feedbacks/reorder', { method: 'POST', body: JSON.stringify({ items }) });
  },

  // === FÍSICO-QUÍMICA ===
  getFiscoConfig(): Promise<FiscoAppConfig | null> {
    return hubJson('fisco/config');
  },
  saveFiscoConfig(config: FiscoAppConfig): Promise<void> {
    return hubJson('fisco/config', { method: 'POST', body: JSON.stringify(config) });
  },
  getFiscoQuimicaPatterns(): Promise<FiscoQuimicaPattern[]> {
    return hubJson('fisco/patterns');
  },
  saveFiscoQuimicaPattern(pattern: FiscoQuimicaPattern): Promise<void> {
    return hubJson('fisco/patterns', { method: 'POST', body: JSON.stringify(pattern) });
  },
  deleteFiscoQuimicaPattern(code: string, motivo: string): Promise<void> {
    return hubJson(`fisco/patterns/${encodeURIComponent(code)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  getFiscoQuimicaAgents(): Promise<FiscoQuimicaAgent[]> {
    return hubJson('fisco/agents');
  },
  saveFiscoQuimicaAgent(agent: FiscoQuimicaAgent): Promise<void> {
    return hubJson('fisco/agents', { method: 'POST', body: JSON.stringify(agent) });
  },
  deleteFiscoQuimicaAgent(id: string, motivo: string): Promise<void> {
    return hubJson(`fisco/agents/${encodeURIComponent(id)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  /** Sem filtros devolve todas; a tela sempre filtra (`desde`/`ate` AAAA-MM-DD, `busca`, `lote`, `id`, `limite`). */
  getFiscoQuimicaAnalyses(params?: {
    desde?: string;
    ate?: string;
    busca?: string;
    lote?: string;
    id?: string;
    limite?: number;
  }): Promise<FiscoQuimicaAnalysis[]> {
    return hubJson(`fisco/analyses${qs(params ?? {})}`);
  },
  /** `editar=false` só cria (id repetido dá 409 e não altera nada); `editar=true` atualiza um laudo existente. Devolve a linha gravada. */
  async saveFiscoQuimicaAnalysis(analysis: FiscoQuimicaAnalysis, editar = false): Promise<FiscoQuimicaAnalysis> {
    const res = await hubJson<{ analise: FiscoQuimicaAnalysis }>(`fisco/analyses${editar ? '?editar=true' : ''}`, {
      method: 'POST',
      body: JSON.stringify(analysis),
    });
    return res.analise;
  },
  deleteFiscoQuimicaAnalysis(id: string, motivo: string): Promise<void> {
    return hubJson(`fisco/analyses/${encodeURIComponent(id)}${qs({ motivo })}`, { method: 'DELETE' });
  },
  getFiscoErpLotes(params?: {
    search?: string;
    status_laudo?: string;
    status_erp?: string;
    date_from?: string;
    date_to?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    items: FiscoErpLoteItem[];
    total: number;
    page: number;
    limit: number;
    total_pages: number;
    stats: {
      total_lotes: number;
      com_laudo: number;
      sem_laudo: number;
      total_kg: number;
    };
  }> {
    return hubJson(`fisco/erp-lotes${qs(params || {})}`);
  },
  getFiscoErpLoteInsumos(lote: string): Promise<FiscoErpLoteInsumo[]> {
    return hubJson(`fisco/erp-lotes/${encodeURIComponent(lote)}/insumos`);
  },
  /** Lança laudos no ERP. Sem `confirmar` só devolve a prévia (`previa: true`, `qtd`, `lotes`); com `confirmar` grava. */
  pushFiscoLaudosToErp(analysisIds: string[] | undefined, allPending: boolean | undefined, confirmar: boolean): Promise<{ success: boolean; previa?: boolean; qtd?: number; lotes?: string[]; updated_count: number; errors?: string[] }> {
    return hubJson('fisco/push-to-erp', {
      method: 'POST',
      body: JSON.stringify({ analysis_ids: analysisIds, all_pending: allPending, confirmar }),
    });
  },
  getFiscoCorrectiveBatches(): Promise<import('./types').CorrectiveWeekSummary[]> {
    return hubJson('fisco/corrective-batches');
  },
  toggleFiscoCorrectiveBaixa(data: { week_key: string; is_baixa: boolean; observacoes?: string }): Promise<void> {
    return hubJson('fisco/corrective-batches/toggle-baixa', {
      method: 'POST',
      body: JSON.stringify({ ...data, confirmar: true }),
    });
  },

  async getLoteByNumber(loteNumber: string): Promise<LoteLookup | null> {
    const trimmed = loteNumber.trim();
    if (trimmed.length < 1) return null;
    try {
      return await apiJson<LoteLookup>(`/producao/lotes/${encodeURIComponent(trimmed)}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  },

  createFeedback(data: { type: string; description: string; page: string; moduleKey?: string; logs?: string; screenshot?: string }): Promise<void> {
    return apiJson('/api/hub/feedbacks', {
      method: 'POST',
      body: JSON.stringify({
        id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2),
        feedbackType: data.type,
        description: data.description,
        page: data.page,
        moduleKey: data.moduleKey,
        logs: data.logs || '',
        screenshot: data.screenshot || '',
      }),
    });
  },

  // === PRODUÇÃO: PROCS (Processos ANVISA / Fabricação) ===
  getProcs(params?: { search?: string; status?: string; categoria?: string; limit?: number; offset?: number }): Promise<import('./types').ListProcsResponse> {
    return apiJson('/api/producao/proc' + qs(params || {}));
  },
  getProcSummary(): Promise<import('./types').ProcSummaryMetrics> {
    return apiJson('/api/producao/proc/summary');
  },
  getProcMap(): Promise<import('./types').ProcMapResponse> {
    return apiJson('/api/producao/proc/map');
  },
  getProcById(id: string): Promise<import('./types').ProcItem> {
    return apiJson(`/api/producao/proc/${encodeURIComponent(id)}`);
  },
  createProc(payload: Partial<import('./types').ProcItem>): Promise<import('./types').ProcItem> {
    return apiJson('/api/producao/proc', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updateProc(id: string, payload: Partial<import('./types').ProcItem>): Promise<import('./types').ProcItem> {
    return apiJson(`/api/producao/proc/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
  deleteProc(id: string, motivo: string): Promise<{ success: boolean; message: string }> {
    return apiJson(`/api/producao/proc/${encodeURIComponent(id)}${qs({ motivo })}`, {
      method: 'DELETE',
    });
  },
  generateProc(payload: { descricao: string; codigoProduto?: string; categoriaFamilia?: string }): Promise<import('./types').ProcGenerateResponse> {
    return apiJson('/api/producao/proc/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  refreshItemStockLive(code: string): Promise<{ status: string; code: string; stockQty: number; reservedQty: number; inProduction: number; inOrders: number }> {
    return apiJson(`/admin/audit/stock/${encodeURIComponent(code)}/refresh`, {
      method: 'POST',
    });
  },
};


import {
  getAuthUser,
  logoutOperator,
  validateSession,
  type AuthUser,
} from './auth';

export const localAuth = {
  getUser(): AuthUser | null {
    return getAuthUser();
  },
  async signOut(): Promise<void> {
    await logoutOperator();
    window.location.reload();
  },
  async refresh(): Promise<AuthUser | null> {
    return validateSession();
  },
};
