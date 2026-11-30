/** Títulos legíveis por view — usado no Header e no contexto do FeedbackWidget. */
export function getModuleTitle(view: string): string {
  switch (view) {
    case 'hub':
      return '';
    case 'producao_hub':
      return 'Produção';
    case 'producao':
      return 'Produção > Gerenciamento';
    case 'producao_bases':
      return 'Produção > Gestão de Bases';
    case 'producao_lotes':
      return 'Produção > Lotes de Produção';
    case 'producao_proc':
      return 'Produção > Processos (PROC)';
    case 'microbiologia':
      return 'Produção > Microbiologia';
    case 'fisco_quimica':
      return 'Produção > Físico-Química';
    case 'montagem_kits':
      return 'Produção > Kits';
    case 'compras_hub':
      return 'Compras';
    case 'compras_materia_prima':
      return 'Compras > Matéria-Prima';
    case 'compras_embalagens':
      return 'Compras > Embalagens';
    case 'compras_coloracao':
      return 'Compras > Coloração';
    case 'compras_apoio':
      return 'Compras > Material de Apoio';
    case 'compras_quotations':
      return 'Compras > Cotações';
    case 'compras_simulation':
      return 'Compras > Simulador';
    case 'compras_pedidos':
      return 'Compras > Pedidos';
    case 'compras_notas':
      return 'Compras > Notas Fiscais';
    case 'estoque_hub':
      return 'Estoque';
    case 'almoxarifado_hub':
      return 'Almoxarifado';
    case 'estoque_insumos':
      return 'Estoque > Insumos (legado)';
    case 'estoque_produtos':
      return 'Expedição > Produtos Acabados';
    case 'estoque_materia_prima':
      return 'Estoque > Matéria-Prima';
    case 'estoque_embalagens':
      return 'Estoque > Embalagens';
    case 'estoque_coloracao':
      return 'Estoque > Coloração';
    case 'estoque_apoio':
      return 'Estoque > Material de Apoio';
    case 'estoque_ordens_manuais':
      return 'Estoque > Ordens Manuais';
    case 'estoque_itens':
      return 'Almoxarifado > Itens';
    case 'estoque_almoxarifado':
      return 'Almoxarifado > Almoxarifado';
    case 'estoque_supermercado':
      return 'Almoxarifado > Supermercado';
    case 'estoque_pecas':
      return 'Almoxarifado > Peças de Reposição';
    case 'estoque_equipamentos':
    case 'estoque_manutencoes':
      return 'Almoxarifado > Equipamentos';
    case 'admin_linha_produtos':
    case 'estoque_ativos':
      return 'Administrativo > Linha de Produtos';
    case 'admin_relatorios':
      return 'Administrativo > Relatórios';
    case 'admin_produtos_ativos_relatorios':
      return 'Administrativo > Relatórios · Produtos Ativos';
    case 'admin_faltas_linha':
      return 'Administrativo > Relatórios · Faltas de Insumos';
    case 'admin_funcionarios':
      return 'Administrativo > Funcionários';
    case 'vendas':
      return 'Vendas > Vendas Geral';
    case 'vendas_hub':
      return 'Vendas';
    case 'vendas_online':
      return 'Vendas > Vendas Online';
    case 'qualidade_hub':
      return 'Qualidade';
    case 'controle_qualidade':
      return 'Qualidade > Controle de Qualidade';
    case 'qualidade_devolucoes':
      return 'Qualidade > Devoluções';
    case 'qualidade_avarias':
      return 'Qualidade > Avarias';
    case 'qualidade_pops':
      return 'Qualidade > POPs';
    case 'qualidade_treinamentos':
      return 'Qualidade > Treinamentos';
    case 'qualidade_temperatura':
      return 'Qualidade > Temperatura';
    case 'qualidade_limpeza':
      return 'Qualidade > Limpeza';
    case 'qualidade_recebimento_mp':
      return 'Qualidade > Recebimento MP';
    case 'qualidade_documentacao':
      return 'Qualidade > Documentação';
    case 'administrativo':
      return 'Administrativo';
    case 'expedicao_hub':
      return 'Expedição';
    case 'expedicao_ecommerce':
    case 'expedicao':
      return 'Expedição > E-commerce';
    case 'expedicao_alocacao':
      return 'Expedição > Alocação e Endereços';
    case 'linha_produtos':
      return 'Administrativo > Linha de Produtos';
    case 'financeiro':
      return 'Financeiro';
    case 'ferramentas_hub':
      return 'Ferramentas';
    case 'ferramentas_etiquetas':
      return 'Ferramentas > Etiquetas';
    case 'ferramentas_editor':
      return 'Ferramentas > Editor de Etiquetas';
    case 'ferramentas_impressoras':
      return 'Ferramentas > Central de Impressoras';
    case 'ferramentas_relatorios':
      return 'Ferramentas > Relatórios';
    case 'ferramentas_balanca':
      return 'Ferramentas > Carga da Balança';
    case 'hub_settings':
      return 'Configurações Gerais';
    case 'hub_supervisor':
      return 'Painel Supervisor';
    case 'hub_feedbacks':
      return 'Gestão de Feedbacks';
    case 'mapa_arquitetura':
      return 'Mapa operacional';
    default:
      return '';
  }
}

/** View id usado no App.tsx por mode do EstoqueView. */
export const ESTOQUE_MODE_VIEW: Record<string, string> = {
  materia_prima: 'estoque_materia_prima',
  embalagens: 'estoque_embalagens',
  coloracao: 'estoque_coloracao',
  apoio: 'estoque_apoio',
  insumos: 'estoque_insumos',
  produtos: 'estoque_produtos',
};

/** View id usado no App.tsx por mode do ComprasView. */
export const COMPRAS_MODE_VIEW: Record<string, string> = {
  materia_prima: 'compras_materia_prima',
  embalagens: 'compras_embalagens',
  coloracao: 'compras_coloracao',
  apoio: 'compras_apoio',
  quotations: 'compras_quotations',
};

/** Atualiza __current_page__ ao trocar de view (evita tab obsoleta de módulo anterior). */
export function syncCurrentPageForView(view: string, tabLabel?: string): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { __current_page__?: string };
  const base = getModuleTitle(view);
  if (tabLabel && base) {
    w.__current_page__ = base.includes(tabLabel) ? base : `${base} > ${tabLabel}`;
  } else if (base) {
    w.__current_page__ = base;
  } else {
    w.__current_page__ = view === 'hub' ? '' : tabLabel || '';
  }
}

/** Monta o caminho Geral > Módulo > Aba para envio de feedback. */
export function buildFeedbackPagePath(currentView?: string): string {
  const title = getModuleTitle(currentView || 'hub');
  const tab =
    typeof window !== 'undefined'
      ? ((window as unknown as { __current_page__?: string }).__current_page__ || '')
      : '';

  if (tab && title && tab.startsWith(title)) return tab;
  if (tab && !title && tab.includes('>')) return tab;
  if (title && tab && !title.includes(tab)) return `${title} > ${tab}`;
  if (title) return title;
  if (tab) return tab.includes('>') ? tab : `Geral > ${tab}`;
  return 'Geral';
}

/** Separa módulo e subpágina para o formulário do widget. */
export function splitFeedbackPagePath(path: string): { module: string; subPage: string } {
  const parts = path.split(' > ').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return { module: 'Geral', subPage: '' };
  if (parts.length === 1) return { module: parts[0], subPage: '' };
  return { module: parts[0], subPage: parts.slice(1).join(' > ') };
}
