-- 157_conferencia_lotes_embalagens.sql
-- Conferência manual de lotes e embalagens no Quadro de Ordens (Acompanhamento de Produção).
-- Idempotente: executada em todo boot via SCHEMA_FILES.

CREATE TABLE IF NOT EXISTS acompanhamento_conferencia_lotes (
    id BIGSERIAL PRIMARY KEY,
    lote_number TEXT NOT NULL,
    product_code TEXT NOT NULL DEFAULT '',
    product_description TEXT NOT NULL DEFAULT '',
    quantity_un DOUBLE PRECISION NOT NULL DEFAULT 0,
    quantity_kg DOUBLE PRECISION NOT NULL DEFAULT 0,
    data_lote DATE,
    erp_status TEXT NOT NULL DEFAULT '',
    status_conferencia TEXT NOT NULL DEFAULT 'pendente'
        CHECK (status_conferencia IN ('pendente', 'ok', 'parado', 'parcial')),
    motivo TEXT,
    quantidade_parcial DOUBLE PRECISION,
    adicionado_por TEXT,
    adicionado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_por TEXT,
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    removido_em TIMESTAMPTZ,
    removido_por TEXT,
    motivo_remocao TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_acomp_conf_lote_prod_ativo
    ON acompanhamento_conferencia_lotes (lote_number, product_code)
    WHERE removido_em IS NULL;

CREATE INDEX IF NOT EXISTS idx_acomp_conf_ativos_data
    ON acompanhamento_conferencia_lotes (data_lote ASC NULLS LAST, lote_number ASC)
    WHERE removido_em IS NULL;

UPDATE mapa_modules
SET detail = jsonb_set(
    COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
        'attention',
        'Quadro de Ordens substituído por Conferência de Lotes e Embalagens (acompanhamento_conferencia_lotes) + Ordens Parciais; eventos reais das etapas em producao_etapa_eventos sem auto-conclusão às 18h (P4).'
    ),
    '{tables}',
    CASE
        WHEN jsonb_typeof(detail->'tables') = 'array' AND NOT (detail->'tables' @> '["acompanhamento_conferencia_lotes"]'::jsonb)
            THEN (detail->'tables') || '["acompanhamento_conferencia_lotes"]'::jsonb
        WHEN jsonb_typeof(detail->'tables') = 'array'
            THEN detail->'tables'
        ELSE '["acompanhamento_conferencia_lotes"]'::jsonb
    END,
    true
)
WHERE module_key = 'admin_acompanhamento_producao';
