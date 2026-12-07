-- 152_p1a_produtos_ciclo_vida_tendencia.sql
-- Etapa P1a: Ciclo de vida (`data_cadastro`), backfill histórico único e parâmetros globais do motor de tendências.

ALTER TABLE produtos
    ADD COLUMN IF NOT EXISTS data_cadastro DATE;

DO $$
DECLARE
    ja_feito TEXT;
BEGIN
    SELECT value INTO ja_feito FROM settings WHERE key = 'p1a_data_cadastro_backfill';
    IF COALESCE(ja_feito, '') <> 'done' THEN
        WITH datas_candidatas AS (
            SELECT item_code AS codigo, SUBSTRING(date FROM 1 FOR 10)::date AS dt
            FROM stock_movements
            WHERE item_code IS NOT NULL
              AND SUBSTRING(date FROM 1 FOR 10) ~ '^\d{4}-\d{2}-\d{2}$'
            UNION ALL
            SELECT soi.c_cod_prod AS codigo, SUBSTRING(so.d_pedido FROM 1 FOR 10)::date AS dt
            FROM sales_order_items soi
            JOIN sales_orders so
              ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
            WHERE soi.c_cod_prod IS NOT NULL
              AND SUBSTRING(so.d_pedido FROM 1 FOR 10) ~ '^\d{4}-\d{2}-\d{2}$'
            UNION ALL
            SELECT codigo, SUBSTRING(data_producao FROM 1 FOR 10)::date AS dt
            FROM historico_producao
            WHERE codigo IS NOT NULL
              AND SUBSTRING(data_producao FROM 1 FOR 10) ~ '^\d{4}-\d{2}-\d{2}$'
            UNION ALL
            SELECT codigo, SUBSTRING(lancamento_data_inicio FROM 1 FOR 10)::date AS dt
            FROM overrides_produtos
            WHERE lancamento_data_inicio IS NOT NULL
              AND SUBSTRING(lancamento_data_inicio FROM 1 FOR 10) ~ '^\d{4}-\d{2}-\d{2}$'
        ),
        minimas AS (
            SELECT TRIM(codigo) AS codigo_limpo, MIN(dt) AS primeira_data
            FROM datas_candidatas
            GROUP BY TRIM(codigo)
        )
        UPDATE produtos p
        SET data_cadastro = COALESCE(m.primeira_data, CURRENT_DATE)
        FROM (
            SELECT p2.codigo, mi.primeira_data
            FROM produtos p2
            LEFT JOIN minimas mi ON mi.codigo_limpo = TRIM(p2.codigo)
            WHERE p2.data_cadastro IS NULL
        ) m
        WHERE p.codigo = m.codigo
          AND p.data_cadastro IS NULL;

        INSERT INTO settings (key, value)
        VALUES ('p1a_data_cadastro_backfill', 'done')
        ON CONFLICT (key) DO UPDATE SET value = 'done';
    END IF;
END $$;

INSERT INTO settings (key, value)
VALUES
    ('pcp_tendencia_ativa', 'true'),
    ('pcp_tendencia_teto_mult', '2.5')
ON CONFLICT (key) DO NOTHING;

UPDATE mapa_modules SET
    detail = jsonb_set(
        detail,
        '{attention}',
        COALESCE(detail->'attention', '[]'::jsonb) || to_jsonb(
            'Motor de Tendências & Ciclo de Vida (P1a, migração 152): `produtos.data_cadastro` divide produtos novos pelos meses ativos reais (1..12); série circular de `historico_faturamento` ordenada cronologicamente do M-12 ao M-1 corrige meses curtos (3m vs 12m + pulso 30d); classifica `acelerando`, `reprimido_por_falta` (proteção contra espiral da morte) e `caindo_com_estoque`. Rotas: GET /api/products?tendencia=... e GET /api/producao/tendencias (`listar_tendencias_produtos`).'::text
        )
    ),
    updated_at = NOW()
WHERE module_key = 'producao'
  AND NOT (COALESCE(detail->'attention', '[]'::jsonb) @> to_jsonb('Motor de Tendências & Ciclo de Vida (P1a, migração 152): `produtos.data_cadastro` divide produtos novos pelos meses ativos reais (1..12); série circular de `historico_faturamento` ordenada cronologicamente do M-12 ao M-1 corrige meses curtos (3m vs 12m + pulso 30d); classifica `acelerando`, `reprimido_por_falta` (proteção contra espiral da morte) e `caindo_com_estoque`. Rotas: GET /api/products?tendencia=... e GET /api/producao/tendencias (`listar_tendencias_produtos`).'::text));
