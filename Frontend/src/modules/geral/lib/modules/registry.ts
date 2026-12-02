import { getApiOrigin } from '../connectionConfig';

/** Registry de módulos — fonte única em `Backend/src/modules/geral/auth/modules_registry.rs` (`/api/auth/modules/registry`). */

export interface ModuleLeaf {
  key: string;
  label: string;
  /** Só aparece na grade de permissões: não tem tela nem item de menu. */
  soPermissao?: boolean;
}

export interface ModuleGroup {
  key: string;
  label: string;
  hubView: string;
  children: ModuleLeaf[];
}

export const MODULE_KEYS = {
  ESTOQUE_PRODUTOS: 'estoque_produtos',
  ESTOQUE_MP: 'estoque_materia_prima',
  ESTOQUE_EMB: 'estoque_embalagens',
  ESTOQUE_COLOR: 'estoque_coloracao',
  ESTOQUE_APOIO: 'estoque_apoio',
  ESTOQUE_ORDENS_MANUAIS: 'estoque_ordens_manuais',
  ESTOQUE_ITENS: 'estoque_itens',
  ESTOQUE_ALMOX: 'estoque_almoxarifado',
  ESTOQUE_SUPERMERCADO: 'estoque_supermercado',
  ESTOQUE_PECAS: 'estoque_pecas',
  ESTOQUE_EQUIPAMENTOS: 'estoque_equipamentos',
  ESTOQUE_MANUTENCOES: 'estoque_manutencoes',
  ESTOQUE_MOVIMENTACOES: 'estoque_movimentacoes',
  ADMIN_LINHA_PRODUTOS: 'admin_linha_produtos',
  ADMIN_RELATORIOS: 'admin_relatorios',
  ADMIN_PRODUTOS_ATIVOS_RELATORIOS: 'admin_produtos_ativos_relatorios',
  ADMIN_FUNCIONARIOS: 'admin_funcionarios',
  ADMIN_ACOMPANHAMENTO_PRODUCAO: 'admin_acompanhamento_producao',
  PLANEJAMENTO_PRODUCAO: 'planejamento_producao',
  PRODUCAO: 'producao',
  PRODUCAO_BASES: 'producao_bases',
  PRODUCAO_LOTES: 'producao_lotes',
  PRODUCAO_PROC: 'producao_proc',
  MONTAGEM_KITS: 'montagem_kits',
  MICROBIOLOGIA: 'microbiologia',
  FISCO_QUIMICA: 'fisco_quimica',
  COMPRAS_MP: 'compras_materia_prima',
  COMPRAS_EMB: 'compras_embalagens',
  COMPRAS_COLOR: 'compras_coloracao',
  COMPRAS_APOIO: 'compras_apoio',
  COMPRAS_CATEGORIAS: 'compras_categorias',
  COMPRAS_COT: 'compras_quotations',
  COMPRAS_PEDIDOS: 'compras_pedidos',
  COMPRAS_NOTAS: 'compras_notas',
  COMPRAS_SIMULATION: 'compras_simulation',
  VENDAS: 'vendas',
  VENDAS_ONLINE: 'vendas_online',
  CONTROLE_QUALIDADE: 'controle_qualidade',
  QUALIDADE_POPS: 'qualidade_pops',
  QUALIDADE_TREINAMENTOS: 'qualidade_treinamentos',
  QUALIDADE_TEMPERATURA: 'qualidade_temperatura',
  QUALIDADE_LIMPEZA: 'qualidade_limpeza',
  QUALIDADE_RECEBIMENTO_MP: 'qualidade_recebimento_mp',
  QUALIDADE_DOCUMENTACAO: 'qualidade_documentacao',
  QUALIDADE_DEVOLUCOES: 'qualidade_devolucoes',
  QUALIDADE_AVARIAS: 'qualidade_avarias',
  EXPEDICAO_ECOMMERCE: 'expedicao_ecommerce',
  EXPEDICAO_SEPARACAO: 'expedicao_separacao',
  EXPEDICAO_ALOCACAO: 'expedicao_alocacao',
  FINANCEIRO: 'financeiro',
  FERRAMENTAS_ETIQUETAS: 'ferramentas_etiquetas',
  FERRAMENTAS_EDITOR: 'ferramentas_editor',
  FERRAMENTAS_IMPRESSORAS: 'ferramentas_impressoras',
  FERRAMENTAS_BALANCA: 'ferramentas_balanca',
  FERRAMENTAS_RELATORIOS: 'ferramentas_relatorios',
  CONFIGURACOES: 'hub_settings',
  OPERADORES: 'hub_operadores',
} as const;

let cachedRegistry: ModuleGroup[] = [];
let inflightLoad: Promise<ModuleGroup[]> | null = null;
const listeners = new Set<() => void>();

export function getCachedModuleRegistry(): ModuleGroup[] {
  return cachedRegistry;
}

export function moduleRegistry(): ModuleGroup[] {
  return cachedRegistry;
}

export function setCachedModuleRegistry(groups: ModuleGroup[]): void {
  cachedRegistry = Array.isArray(groups) ? groups : [];
  for (const fn of listeners) fn();
}

export function subscribeModuleRegistry(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function loadModuleRegistry(force = false): Promise<ModuleGroup[]> {
  if (!force && cachedRegistry.length > 0) {
    return cachedRegistry;
  }
  if (!force && inflightLoad) {
    return inflightLoad;
  }
  const req = fetch(`${getApiOrigin()}/api/auth/modules/registry`)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Falha ao carregar registro de módulos (${res.status})`);
      }
      const data = (await res.json()) as ModuleGroup[];
      setCachedModuleRegistry(data);
      return cachedRegistry;
    })
    .finally(() => {
      if (inflightLoad === req) inflightLoad = null;
    });
  inflightLoad = req;
  return req;
}
