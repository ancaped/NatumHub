-- Integração somente leitura Tiny ERP (API v2 — Realce Cosméticos / Hair Extrattus).
-- Pedidos, itens, leitura de NF para conferência, de/para de SKUs/kits e histórico de sincronização.

CREATE TABLE IF NOT EXISTS ecommerce_pedidos (
    id BIGSERIAL PRIMARY KEY,
    tiny_pedido_id BIGINT NOT NULL UNIQUE,
    numero TEXT,
    numero_ordem_compra TEXT,
    numero_ecommerce TEXT,
    canal TEXT NOT NULL DEFAULT 'Outros',
    data_pedido DATE,
    data_atualizacao_tiny TIMESTAMPTZ,
    situacao TEXT NOT NULL DEFAULT 'aberto',
    situacao_grupo TEXT NOT NULL DEFAULT 'aberto'
        CHECK (situacao_grupo IN ('aberto', 'faturado', 'cancelado')),
    cliente_nome TEXT,
    valor_total NUMERIC(14,2) NOT NULL DEFAULT 0,
    tiny_nf_id BIGINT,
    nf_numero TEXT,
    nf_serie TEXT,
    nf_chave_acesso TEXT,
    nf_data_emissao DATE,
    nf_valor NUMERIC(14,2),
    nf_situacao TEXT,
    dedup_dgi_nf BOOLEAN NOT NULL DEFAULT FALSE,
    detalhe_sincronizado_em TIMESTAMPTZ,
    sincronizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ecom_pedidos_grupo_data
    ON ecommerce_pedidos (situacao_grupo, data_pedido DESC);
CREATE INDEX IF NOT EXISTS idx_ecom_pedidos_canal
    ON ecommerce_pedidos (canal);
CREATE INDEX IF NOT EXISTS idx_ecom_pedidos_nf_numero
    ON ecommerce_pedidos (nf_numero)
    WHERE nf_numero IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ecom_pedidos_atualizacao
    ON ecommerce_pedidos (data_atualizacao_tiny DESC);

CREATE TABLE IF NOT EXISTS ecommerce_pedido_itens (
    id BIGSERIAL PRIMARY KEY,
    tiny_pedido_id BIGINT NOT NULL REFERENCES ecommerce_pedidos(tiny_pedido_id) ON DELETE CASCADE,
    seq_item INTEGER NOT NULL,
    id_produto_tiny BIGINT,
    sku_tiny TEXT NOT NULL,
    gtin TEXT,
    descricao_tiny TEXT,
    quantidade NUMERIC(14,4) NOT NULL DEFAULT 0,
    valor_unitario NUMERIC(14,4) NOT NULL DEFAULT 0,
    valor_total NUMERIC(14,2) NOT NULL DEFAULT 0,
    codigo_nexus TEXT,
    eh_kit BOOLEAN NOT NULL DEFAULT FALSE,
    status_mapeamento TEXT NOT NULL DEFAULT 'sem_mapa'
        CHECK (status_mapeamento IN ('mapeado', 'kit_mapeado', 'sem_mapa', 'duplicado')),
    UNIQUE (tiny_pedido_id, seq_item)
);

CREATE INDEX IF NOT EXISTS idx_ecom_itens_sku
    ON ecommerce_pedido_itens (sku_tiny);
CREATE INDEX IF NOT EXISTS idx_ecom_itens_codigo_nexus
    ON ecommerce_pedido_itens (codigo_nexus)
    WHERE codigo_nexus IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ecom_itens_status_mapa
    ON ecommerce_pedido_itens (status_mapeamento);

CREATE TABLE IF NOT EXISTS ecommerce_sku_map (
    id BIGSERIAL PRIMARY KEY,
    sku_tiny TEXT NOT NULL,
    id_produto_tiny BIGINT,
    gtin_tiny TEXT,
    descricao_tiny TEXT,
    codigo_nexus TEXT,
    eh_kit BOOLEAN NOT NULL DEFAULT FALSE,
    origem TEXT NOT NULL DEFAULT 'auto'
        CHECK (origem IN ('auto', 'manual')),
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    duplicado_tiny BOOLEAN NOT NULL DEFAULT FALSE,
    validado_gtin BOOLEAN,
    observacao TEXT,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ecommerce_sku_map_tiny
    ON ecommerce_sku_map (sku_tiny, COALESCE(id_produto_tiny, 0));
CREATE INDEX IF NOT EXISTS idx_ecommerce_sku_map_nexus
    ON ecommerce_sku_map (codigo_nexus)
    WHERE codigo_nexus IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ecommerce_sku_map_sem_mapa
    ON ecommerce_sku_map (ativo, codigo_nexus, eh_kit);

CREATE TABLE IF NOT EXISTS ecommerce_sku_map_kits (
    id BIGSERIAL PRIMARY KEY,
    sku_tiny TEXT NOT NULL,
    codigo_nexus TEXT NOT NULL,
    quantidade NUMERIC(12,4) NOT NULL DEFAULT 1.0 CHECK (quantidade > 0),
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (sku_tiny, codigo_nexus)
);

CREATE INDEX IF NOT EXISTS idx_ecommerce_sku_map_kits_comp
    ON ecommerce_sku_map_kits (codigo_nexus);

CREATE TABLE IF NOT EXISTS ecommerce_sync_runs (
    id BIGSERIAL PRIMARY KEY,
    tipo TEXT NOT NULL,
    modo_previa BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'em_andamento',
    iniciado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finalizado_em TIMESTAMPTZ,
    pedidos_lidos INTEGER NOT NULL DEFAULT 0,
    pedidos_gravados INTEGER NOT NULL DEFAULT 0,
    nfs_vinculadas INTEGER NOT NULL DEFAULT 0,
    erros_count INTEGER NOT NULL DEFAULT 0,
    ultimo_erro TEXT,
    resumo JSONB
);

CREATE INDEX IF NOT EXISTS idx_ecommerce_sync_runs_inicio
    ON ecommerce_sync_runs (iniciado_em DESC);
