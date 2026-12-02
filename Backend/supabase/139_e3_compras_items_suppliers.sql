-- E3: Compras — medidas físicas nas caixas/embalagens em `items`, `controla_estoque` booleano limpo
-- e `origem` ('erp' | 'nexus') + CRUD local para `items` e `suppliers`.
-- Migração aditiva e idempotente (sem DROP/DELETE destrutivo).

ALTER TABLE items
    ADD COLUMN IF NOT EXISTS controla_estoque BOOLEAN,
    ADD COLUMN IF NOT EXISTS largura_cm DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS altura_cm DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS comprimento_cm DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS peso_tara_kg DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS pode_girar BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'erp';

UPDATE items
SET controla_estoque = (COALESCE(is_ignored, 0) = 0)
WHERE controla_estoque IS NULL;

ALTER TABLE items
    ALTER COLUMN controla_estoque SET DEFAULT TRUE,
    ALTER COLUMN controla_estoque SET NOT NULL;

-- Copia medidas já cadastradas em `expedicao_caixas` vinculadas a `items.code` quando ainda ausentes.
UPDATE items i
SET largura_cm = COALESCE(i.largura_cm, c.largura_cm),
    altura_cm = COALESCE(i.altura_cm, c.altura_cm),
    comprimento_cm = COALESCE(i.comprimento_cm, c.comprimento_cm)
FROM expedicao_caixas c
WHERE COALESCE(TRIM(c.insumo_erp_codigo), '') <> ''
  AND TRIM(c.insumo_erp_codigo) = TRIM(i.code)
  AND (i.largura_cm IS NULL OR i.altura_cm IS NULL OR i.comprimento_cm IS NULL);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_items_origem') THEN
        ALTER TABLE items ADD CONSTRAINT chk_items_origem CHECK (origem IN ('erp', 'nexus'));
    END IF;
END $$;

ALTER TABLE suppliers
    ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'erp';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_suppliers_origem') THEN
        ALTER TABLE suppliers ADD CONSTRAINT chk_suppliers_origem CHECK (origem IN ('erp', 'nexus'));
    END IF;
END $$;
