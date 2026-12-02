-- Migração 146 (Expedição / Alocação): Diagnóstico e melhorias v4 (A1-A6, B1-B6)
-- Aditiva e idempotente (nunca apaga nem inativa cadastros).

-- A1: Repara `items.pode_girar` zerado pela E3/E7 quando a caixa já tinha `pode_girar = TRUE` em `expedicao_caixas`.
UPDATE items i
SET pode_girar = c.pode_girar
FROM expedicao_caixas c
WHERE COALESCE(TRIM(c.insumo_erp_codigo), '') <> ''
  AND UPPER(TRIM(i.code)) = ANY(
      ARRAY(
          SELECT UPPER(TRIM(tok))
          FROM unnest(regexp_split_to_array(c.insumo_erp_codigo, '[,;]')) AS tok
          WHERE TRIM(tok) <> ''
      )
  )
  AND i.pode_girar IS DISTINCT FROM c.pode_girar;

-- A4 + B1: Limite mínimo no Picking, teto por SKU no Pulmão e controle de alturas conferidas na trena.
ALTER TABLE expedicao_estruturas
    ADD COLUMN IF NOT EXISTS picking_min_caixas INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS teto_caixas_sku INTEGER NOT NULL DEFAULT 240;

ALTER TABLE expedicao_posicoes
    ADD COLUMN IF NOT EXISTS altura_medida BOOLEAN NOT NULL DEFAULT FALSE;

-- B4: Histórico completo e desfazer de organizações/movimentações em 2 passos.
CREATE TABLE IF NOT EXISTS expedicao_alocacao_historico (
    id TEXT PRIMARY KEY,
    estrutura_id TEXT NOT NULL,
    tipo_operacao TEXT NOT NULL,
    usuario_id TEXT,
    usuario_nome TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    parametros JSONB NOT NULL DEFAULT '{}'::jsonb,
    antes JSONB NOT NULL DEFAULT '[]'::jsonb,
    depois JSONB NOT NULL DEFAULT '[]'::jsonb,
    resumo JSONB NOT NULL DEFAULT '{}'::jsonb,
    desfeito_em TIMESTAMPTZ,
    desfeito_por TEXT
);

CREATE INDEX IF NOT EXISTS idx_exp_aloc_hist_est_dt
    ON expedicao_alocacao_historico (estrutura_id, created_at DESC);

-- Atualiza documentação viva do módulo na central Desenvolvimento.
UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'summary',
    'Mapa multi-galpão e visão consolidada de endereços, cubagem/amarração com fallback explicado, dimensionamento por estoque + OPs - vendas em aberto, alertas, FEFO e histórico com desfazer.',
    'regras',
    jsonb_build_array(
        'Hierarquia física: Galpão -> Prateleira (gôndola completa) -> Andar (níveis verticais 1..N ou Pátio) -> Vão (com marcação altura_medida para diferenciar trena real de preset).',
        'Amarração e giro: ordem de tentativa amarracao -> rotacionado -> normal respeitando pode_girar; caixas com pode_girar=false nunca gravam amarracao nem rotacionado.',
        'Dimensionamento v4: espaço por SKU segue estoque físico + OPs chegando - vendas em aberto (com teto por SKU). Itens com estoque <= 0 não reservam vão no Pulmão e respeitam Picking mínimo configurável.',
        'Visão global multi-estrutura: ocupacaoMediaPct real em todas as estruturas, OPs chegando e situação de endereço consideram P1/P2/P3 e separam alocado_outra_estrutura, sem_endereco e linha_sem_estrutura.',
        'Toda gravação usa 2 passos (prévia sem confirmar=true), registra histórico/auditoria em expedicao_alocacao_historico e hub_audit_events, permitindo desfazer a última organização em 2 passos.'
    )
)
WHERE module_key = 'expedicao_alocacao';
