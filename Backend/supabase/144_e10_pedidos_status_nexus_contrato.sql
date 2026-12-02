-- E10: Independência do fluxo Vendas -> Expedição -> Produção (Contrato ponta a ponta).
-- Adiciona `id` canônico, `origem`, `status_nexus` e rastreio de separação/despacho
-- em `sales_orders` e `purchase_orders`, preservando retrocompatibilidade com DGI sync.

CREATE SEQUENCE IF NOT EXISTS seq_sales_orders_id;
CREATE SEQUENCE IF NOT EXISTS seq_sales_orders_nexus START WITH 900000;
CREATE SEQUENCE IF NOT EXISTS seq_purchase_orders_id;

ALTER TABLE sales_orders
    ADD COLUMN IF NOT EXISTS id BIGINT,
    ADD COLUMN IF NOT EXISTS origem TEXT DEFAULT 'erp',
    ADD COLUMN IF NOT EXISTS status_nexus TEXT,
    ADD COLUMN IF NOT EXISTS cliente_codigo TEXT,
    ADD COLUMN IF NOT EXISTS transportadora TEXT,
    ADD COLUMN IF NOT EXISTS codigo_rastreio TEXT,
    ADD COLUMN IF NOT EXISTS volumes INTEGER,
    ADD COLUMN IF NOT EXISTS separado_por TEXT,
    ADD COLUMN IF NOT EXISTS despachado_em TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS despachado_por TEXT;

ALTER TABLE sales_orders
    ALTER COLUMN id SET DEFAULT nextval('seq_sales_orders_id');

UPDATE sales_orders
SET id = nextval('seq_sales_orders_id')
WHERE id IS NULL;

ALTER TABLE sales_orders
    ALTER COLUMN id SET NOT NULL;

UPDATE sales_orders
SET origem = 'erp'
WHERE origem IS NULL OR TRIM(origem) = '';

ALTER TABLE sales_orders
    ALTER COLUMN origem SET DEFAULT 'erp',
    ALTER COLUMN origem SET NOT NULL;

UPDATE sales_orders
SET status_nexus = CASE
    WHEN TRIM(COALESCE(c_status, '')) = 'CA' THEN 'cancelado'
    WHEN TRIM(COALESCE(c_status, '')) = 'FT' THEN 'faturado'
    WHEN TRIM(COALESCE(c_status, '')) IN ('EX', 'CF') THEN 'em_separacao'
    ELSE 'aberto'
END
WHERE status_nexus IS NULL;

ALTER TABLE sales_orders
    ALTER COLUMN status_nexus SET DEFAULT 'aberto',
    ALTER COLUMN status_nexus SET NOT NULL;

UPDATE sales_orders
SET cliente_codigo = n_codigo::TEXT
WHERE cliente_codigo IS NULL
  AND n_codigo IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_orders_id ON sales_orders(id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_status_nexus ON sales_orders(status_nexus);
CREATE INDEX IF NOT EXISTS idx_sales_orders_origem ON sales_orders(origem);

DO $$
BEGIN
    ALTER TABLE sales_orders
        ADD CONSTRAINT chk_sales_orders_origem
        CHECK (origem IN ('erp', 'nexus', 'ecommerce'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE sales_orders
        ADD CONSTRAINT chk_sales_orders_status_nexus
        CHECK (status_nexus IN ('aberto', 'em_separacao', 'faturado', 'despachado', 'cancelado'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE purchase_orders
    ADD COLUMN IF NOT EXISTS id BIGINT,
    ADD COLUMN IF NOT EXISTS origem TEXT DEFAULT 'erp',
    ADD COLUMN IF NOT EXISTS status_nexus TEXT;

ALTER TABLE purchase_orders
    ALTER COLUMN id SET DEFAULT nextval('seq_purchase_orders_id');

UPDATE purchase_orders
SET id = nextval('seq_purchase_orders_id')
WHERE id IS NULL;

ALTER TABLE purchase_orders
    ALTER COLUMN id SET NOT NULL;

UPDATE purchase_orders
SET origem = 'erp'
WHERE origem IS NULL OR TRIM(origem) = '';

ALTER TABLE purchase_orders
    ALTER COLUMN origem SET DEFAULT 'erp',
    ALTER COLUMN origem SET NOT NULL;

UPDATE purchase_orders
SET status_nexus = CASE
    WHEN TRIM(COALESCE(c_status, '')) IN ('T', 'F', 'FECHADO', 'CONCLUIDO') THEN 'despachado'
    WHEN TRIM(COALESCE(c_status, '')) IN ('C', 'CA', 'CANCELADO') THEN 'cancelado'
    ELSE 'aberto'
END
WHERE status_nexus IS NULL;

ALTER TABLE purchase_orders
    ALTER COLUMN status_nexus SET DEFAULT 'aberto',
    ALTER COLUMN status_nexus SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_orders_id ON purchase_orders(id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status_nexus ON purchase_orders(status_nexus);

DO $$
BEGIN
    ALTER TABLE purchase_orders
        ADD CONSTRAINT chk_purchase_orders_origem
        CHECK (origem IN ('erp', 'nexus'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE purchase_orders
        ADD CONSTRAINT chk_purchase_orders_status_nexus
        CHECK (status_nexus IN ('aberto', 'em_separacao', 'faturado', 'despachado', 'cancelado'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
