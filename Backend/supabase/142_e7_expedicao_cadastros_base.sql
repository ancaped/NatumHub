-- Etapa E7 (Expedição / Vendas):
--   1) Unifica `expedicao_atacadistas` e `ecommerce_clients` dentro da tabela única `clientes` (`perfil`).
--   2) Sincroniza medidas físicas de caixas `9.04.xxx` entre `items` e `expedicao_caixas`.
--   3) Garante `produtos.tipo = 'apoio'` nos códigos/categorias de apoio restantes sem heurística de texto em Rust.
-- Migração estritamente aditiva e idempotente.

-- 1a) Preserva clientes atacadistas do histórico (`expedicao_atacadistas`) em `clientes`.
UPDATE clientes c
SET perfil = 'atacadista',
    nome_fantasia = COALESCE(NULLIF(TRIM(c.nome_fantasia), ''), NULLIF(TRIM(ea.termo_busca), '')),
    updated_at = NOW()
FROM expedicao_atacadistas ea
WHERE ea.cliente_codigo IS NOT NULL
  AND ea.cliente_codigo::TEXT = c.codigo
  AND ea.ativo = TRUE;

INSERT INTO clientes (codigo, nome, nome_fantasia, perfil, ativo, origem)
SELECT
    COALESCE(ea.cliente_codigo::TEXT, 'AT-' || SUBSTR(MD5(ea.id), 1, 8)),
    ea.nome_exibicao,
    NULLIF(TRIM(ea.termo_busca), ''),
    'atacadista',
    ea.ativo,
    'nexus'
FROM expedicao_atacadistas ea
WHERE NOT EXISTS (
    SELECT 1
    FROM clientes c
    WHERE (ea.cliente_codigo IS NOT NULL AND c.codigo = ea.cliente_codigo::TEXT)
       OR (ea.cliente_codigo IS NULL AND LOWER(TRIM(c.nome)) = LOWER(TRIM(ea.nome_exibicao)))
)
ON CONFLICT (codigo) DO NOTHING;

-- 1b) Garante sincronia dos clientes de e-commerce (`ecommerce_clients`) em `clientes`.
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

-- 2) Sincroniza medidas físicas bidirecionalmente entre `expedicao_caixas` e `items` (`9.04.xxx`).
UPDATE items i
SET largura_cm = COALESCE(NULLIF(i.largura_cm, 0), c.largura_cm),
    altura_cm = COALESCE(NULLIF(i.altura_cm, 0), c.altura_cm),
    comprimento_cm = COALESCE(NULLIF(i.comprimento_cm, 0), c.comprimento_cm),
    pode_girar = CASE
        WHEN i.largura_cm IS NULL OR i.altura_cm IS NULL OR i.comprimento_cm IS NULL THEN c.pode_girar
        ELSE i.pode_girar
    END
FROM expedicao_caixas c
WHERE COALESCE(TRIM(c.insumo_erp_codigo), '') <> ''
  AND UPPER(TRIM(i.code)) = ANY(
      ARRAY(
          SELECT UPPER(TRIM(tok))
          FROM unnest(regexp_split_to_array(c.insumo_erp_codigo, '[,;]')) AS tok
          WHERE TRIM(tok) <> ''
      )
  )
  AND (
      NULLIF(i.largura_cm, 0) IS NULL
      OR NULLIF(i.altura_cm, 0) IS NULL
      OR NULLIF(i.comprimento_cm, 0) IS NULL
  );

-- 3) Produtos marcados como apoio por categoria/prefixo recebem `tipo = 'apoio'` explícito.
UPDATE produtos p
SET tipo = 'apoio'
FROM (
    SELECT p2.codigo
    FROM produtos p2
    LEFT JOIN overrides_produtos o ON o.codigo = p2.codigo
    WHERE p2.tipo = 'acabado'
      AND (
          o.categoria_produto = 'cat_apoio'
          OR EXISTS (SELECT 1 FROM categories cat WHERE cat.id = o.categoria_produto AND cat.parent_id = 'cat_apoio')
          OR p2.codigo LIKE '1.30.%'
          OR p2.codigo LIKE '2.30.%'
          OR p2.codigo LIKE '1.29.%'
          OR p2.codigo LIKE '2.29.%'
      )
) alvo
WHERE p.codigo = alvo.codigo;
