-- Integração Vendas Online (Tiny ERP) <-> Expedição E-commerce (somente leitura no Tiny).
-- Campos de envio/rastreio lidos do Tiny + controle operacional local da separação e despacho no Nexus.

ALTER TABLE ecommerce_pedidos
    ADD COLUMN IF NOT EXISTS forma_envio TEXT,
    ADD COLUMN IF NOT EXISTS transportadora_tiny TEXT,
    ADD COLUMN IF NOT EXISTS codigo_rastreio TEXT,
    ADD COLUMN IF NOT EXISTS url_rastreamento TEXT,
    ADD COLUMN IF NOT EXISTS exp_status TEXT NOT NULL DEFAULT 'Pendente',
    ADD COLUMN IF NOT EXISTS exp_quem_separou TEXT,
    ADD COLUMN IF NOT EXISTS exp_transportadora TEXT,
    ADD COLUMN IF NOT EXISTS exp_rastreio TEXT,
    ADD COLUMN IF NOT EXISTS exp_volumes INTEGER,
    ADD COLUMN IF NOT EXISTS exp_observacoes TEXT,
    ADD COLUMN IF NOT EXISTS exp_conferido_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS exp_despachado_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS exp_despachado_por TEXT;

DO $$ BEGIN
    ALTER TABLE ecommerce_pedidos
        ADD CONSTRAINT chk_ecommerce_pedidos_exp_status
        CHECK (exp_status IN ('Pendente', 'Em Separação', 'Despachado', 'Cancelado'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_ecom_pedidos_exp_status
    ON ecommerce_pedidos (exp_status, data_pedido DESC);

-- Backfill inicial para pedidos já sincronizados antes desta migração (sem sobrescrever conferências manuais):
-- pedidos já marcados como Enviado/Entregue/Concluído no Tiny entram como 'Despachado',
-- cancelados como 'Cancelado' e demais permanecem 'Pendente' na fila de separação.
UPDATE ecommerce_pedidos
SET exp_status = CASE
    WHEN situacao_grupo = 'cancelado' THEN 'Cancelado'
    WHEN LOWER(situacao) LIKE '%enviad%'
      OR LOWER(situacao) LIKE '%entreg%'
      OR LOWER(situacao) LIKE '%conclu%'
      OR LOWER(situacao) LIKE '%atendid%' THEN 'Despachado'
    ELSE 'Pendente'
END
WHERE exp_conferido_em IS NULL
  AND exp_despachado_em IS NULL
  AND exp_quem_separou IS NULL
  AND exp_status = 'Pendente'
  AND (
    situacao_grupo = 'cancelado'
    OR LOWER(situacao) LIKE '%enviad%'
    OR LOWER(situacao) LIKE '%entreg%'
    OR LOWER(situacao) LIKE '%conclu%'
    OR LOWER(situacao) LIKE '%atendid%'
  );

-- Atualiza conexões do mapa arquitetural entre Vendas Online (Tiny) e Expedição E-commerce.
INSERT INTO mapa_edges (id, source_key, target_key, edge_type, description)
VALUES
    ('edge_vendas_online_exp_ecom', 'vendas_online', 'expedicao_ecommerce', 'flow', 'Pedidos Tiny importados alimentam a fila de separação e despacho da Expedição'),
    ('edge_exp_aloc_exp_ecom', 'expedicao_alocacao', 'expedicao_ecommerce', 'data', 'Endereços de picking do galpão orientam a separação de pedidos e-commerce')
ON CONFLICT (id) DO NOTHING;

UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'resumo', 'Fila integrada de separação e despacho do E-commerce (pedidos automáticos do Tiny ERP com kits explodidos e endereço de picking, além de pedidos avulsos e Ordens de Separação de Vendas), operando apenas como controle operacional local sem alterar o Tiny nem baixar estoque automaticamente.',
    'regra_estoque', 'Controle operacional de separação/despacho para pedidos Tiny sem movimentar estoque_atual automaticamente.'
)
WHERE module_key = 'expedicao_ecommerce';
