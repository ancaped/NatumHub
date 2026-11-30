-- Etapa E4 (Vendas): tabela única `clientes`, cadastro compartilhado `transportadoras`
-- e unificação `online_stores` -> `ecommerce_platforms`.

CREATE SEQUENCE IF NOT EXISTS seq_clientes_nexus START WITH 100000;

CREATE TABLE IF NOT EXISTS clientes (
    codigo TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    nome_fantasia TEXT,
    cpf_cnpj TEXT,
    parent_id TEXT REFERENCES clientes(codigo) ON DELETE SET NULL,
    perfil TEXT NOT NULL DEFAULT 'padrao' CHECK (perfil IN ('padrao', 'atacadista', 'distribuidor', 'ecommerce')),
    cidade TEXT,
    uf TEXT,
    contato TEXT,
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    origem TEXT NOT NULL DEFAULT 'erp' CHECK (origem IN ('erp', 'nexus')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clientes_parent ON clientes(parent_id);
CREATE INDEX IF NOT EXISTS idx_clientes_perfil ON clientes(perfil);
CREATE INDEX IF NOT EXISTS idx_clientes_nome ON clientes(LOWER(nome));

-- Backfill idempotente dos clientes vindos de sales_orders (ERP)
INSERT INTO clientes (codigo, nome, perfil, ativo, origem)
SELECT DISTINCT ON (so.n_codigo)
    so.n_codigo::TEXT AS codigo,
    COALESCE(NULLIF(TRIM(so.c_nome), ''), 'Cliente ' || so.n_codigo::TEXT) AS nome,
    'padrao' AS perfil,
    TRUE AS ativo,
    'erp' AS origem
FROM sales_orders so
WHERE so.n_codigo IS NOT NULL
ORDER BY so.n_codigo, so.d_pedido DESC NULLS LAST, so.n_pedido DESC NULLS LAST
ON CONFLICT (codigo) DO UPDATE SET
    nome = COALESCE(NULLIF(TRIM(clientes.nome), ''), EXCLUDED.nome)
WHERE COALESCE(clientes.origem, 'erp') <> 'nexus';

-- Marca atacadistas já cadastrados em expedicao_atacadistas
UPDATE clientes c
SET perfil = 'atacadista',
    updated_at = NOW()
FROM expedicao_atacadistas ea
WHERE ea.cliente_codigo IS NOT NULL
  AND ea.cliente_codigo::TEXT = c.codigo
  AND c.perfil = 'padrao';

INSERT INTO clientes (codigo, nome, perfil, ativo, origem)
SELECT
    'AT-' || SUBSTR(MD5(ea.id), 1, 8),
    ea.nome_exibicao,
    'atacadista',
    ea.ativo,
    'nexus'
FROM expedicao_atacadistas ea
WHERE ea.cliente_codigo IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM clientes c WHERE LOWER(TRIM(c.nome)) = LOWER(TRIM(ea.nome_exibicao))
  )
ON CONFLICT (codigo) DO NOTHING;

-- Migra ecommerce_clients sem duplicar clientes já existentes por nome
INSERT INTO clientes (codigo, nome, perfil, ativo, origem)
SELECT
    'EC-' || SUBSTR(REPLACE(ec.id::TEXT, '-', ''), 1, 8),
    TRIM(ec.nome),
    'ecommerce',
    ec.ativo,
    'nexus'
FROM ecommerce_clients ec
WHERE TRIM(ec.nome) <> ''
  AND NOT EXISTS (
      SELECT 1 FROM clientes c WHERE LOWER(TRIM(c.nome)) = LOWER(TRIM(ec.nome))
  )
ON CONFLICT (codigo) DO NOTHING;

-- Promove transportadoras a cadastro compartilhado Vendas <-> Expedição
CREATE TABLE IF NOT EXISTS transportadoras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome VARCHAR(150) NOT NULL UNIQUE,
    cnpj TEXT,
    contato TEXT,
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    origem TEXT NOT NULL DEFAULT 'nexus' CHECK (origem IN ('erp', 'nexus')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

INSERT INTO transportadoras (id, nome, ativo, origem)
SELECT id, nome, ativo, 'nexus'
FROM ecommerce_shipping
ON CONFLICT (nome) DO NOTHING;

-- Unifica online_stores (001) dentro de ecommerce_platforms (014)
ALTER TABLE ecommerce_platforms ADD COLUMN IF NOT EXISTS url TEXT;
ALTER TABLE ecommerce_platforms ADD COLUMN IF NOT EXISTS notes TEXT;

INSERT INTO ecommerce_platforms (nome, url, notes, ativo)
SELECT name, url, notes, TRUE
FROM online_stores
WHERE TRIM(name) <> ''
ON CONFLICT (nome) DO UPDATE SET
    url = COALESCE(ecommerce_platforms.url, EXCLUDED.url),
    notes = COALESCE(ecommerce_platforms.notes, EXCLUDED.notes);
