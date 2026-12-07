-- P4: Log real de timestamps de etapas de produção + remoção de auto-conclusão às 18h
CREATE TABLE IF NOT EXISTS producao_etapa_eventos (
    id BIGSERIAL PRIMARY KEY,
    lote_key TEXT NOT NULL,
    planning_id TEXT,
    lote_erp TEXT,
    codigo_produto TEXT,
    etapa TEXT NOT NULL,
    evento TEXT NOT NULL,
    motivo_codigo TEXT,
    detalhe TEXT,
    operador TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_producao_etapa_eventos_created
    ON producao_etapa_eventos (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_producao_etapa_eventos_lote_key
    ON producao_etapa_eventos (lote_key, etapa);

CREATE INDEX IF NOT EXISTS idx_producao_etapa_eventos_lote_erp
    ON producao_etapa_eventos (lote_erp) WHERE lote_erp IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_producao_etapa_eventos_planning
    ON producao_etapa_eventos (planning_id) WHERE planning_id IS NOT NULL;

UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'attention',
    'P4: eventos reais das etapas em producao_etapa_eventos e status atrasado sem auto-conclusão às 18h.'
)
WHERE module_key = 'admin_acompanhamento_producao';
