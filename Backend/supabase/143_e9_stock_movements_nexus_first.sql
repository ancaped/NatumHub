-- Etapa E9 (Virada Nexus-first no Estoque):
--   1) Rastreabilidade de movimentos locais (`origem`, `sincronizado_erp`, `referencia_chave` idempotente).
--   2) Vínculo opcional `item_code` em `fisco_quimica_corrective_agents` para baixa de corretivos em insumo.
--   3) Lista opcional `itens_json` em `ecommerce_orders` para baixa automática no despacho.
-- Migração estritamente aditiva e idempotente.

ALTER TABLE stock_movements
    ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'erp',
    ADD COLUMN IF NOT EXISTS sincronizado_erp BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS referencia_chave TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_movements_origem') THEN
        ALTER TABLE stock_movements ADD CONSTRAINT chk_stock_movements_origem
            CHECK (origem IN ('erp', 'nexus'));
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_movements_referencia_chave
    ON stock_movements(referencia_chave)
    WHERE referencia_chave IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_pendentes_sync
    ON stock_movements(item_code, item_type)
    WHERE origem = 'nexus' AND sincronizado_erp = FALSE;

ALTER TABLE fisco_quimica_corrective_agents
    ADD COLUMN IF NOT EXISTS item_code TEXT REFERENCES items(code) ON DELETE SET NULL;

ALTER TABLE ecommerce_orders
    ADD COLUMN IF NOT EXISTS itens_json JSONB NOT NULL DEFAULT '[]'::jsonb;
