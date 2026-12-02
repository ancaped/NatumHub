-- 137_e6_microbio_fisco_produtos.sql
-- Etapa E6 do roadmap: unifica produtos de Microbiologia (`products`) e atributos de Físico-Química em `produtos`.
-- Aditiva e idempotente: nunca apaga tabelas/colunas legadas.

ALTER TABLE produtos ADD COLUMN IF NOT EXISTS microbio_acompanhado BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS microbio_embalagem TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM settings WHERE key = 'e6_microbio_fisco_produtos_migrado') THEN
        -- Copia produtos acompanhados pela microbiologia (tabela `products`) para `produtos`.
        INSERT INTO produtos (codigo, descricao, linha_prefix, tipo, validade_meses, microbio_acompanhado, microbio_embalagem, origem)
        SELECT
            TRIM(pr.code),
            COALESCE(NULLIF(TRIM(pr.name), ''), TRIM(pr.code)),
            'DEFAULT',
            'acabado',
            CASE
                WHEN pr.validity ~* 'ano' AND (REGEXP_MATCH(pr.validity, '(\d+)')) IS NOT NULL
                    THEN GREATEST(1, LEAST(120, ((REGEXP_MATCH(pr.validity, '(\d+)'))[1]::integer) * 12))
                WHEN (REGEXP_MATCH(pr.validity, '(\d+)')) IS NOT NULL
                    THEN GREATEST(1, LEAST(120, (REGEXP_MATCH(pr.validity, '(\d+)'))[1]::integer))
                ELSE NULL
            END,
            TRUE,
            NULLIF(TRIM(pr.packaging), ''),
            'nexus'
        FROM products pr
        WHERE COALESCE(TRIM(pr.code), '') <> ''
        ON CONFLICT (codigo) DO UPDATE SET
            microbio_acompanhado = TRUE,
            microbio_embalagem = COALESCE(produtos.microbio_embalagem, EXCLUDED.microbio_embalagem),
            validade_meses = COALESCE(produtos.validade_meses, EXCLUDED.validade_meses);

        -- Garante que padrões de Físico-Química gravados antes da E6 também reflitam em `produtos.conteudo_*` se ainda ausentes.
        UPDATE produtos p
        SET
            conteudo_valor = fq.package_volume,
            conteudo_unidade = CASE LOWER(TRIM(fq.package_unit))
                WHEN 'gr' THEN 'g'
                ELSE LOWER(TRIM(fq.package_unit))
            END
        FROM fisco_quimica_patterns fq
        WHERE TRIM(p.codigo) = TRIM(fq.product_code)
          AND p.conteudo_valor IS NULL
          AND fq.package_volume IS NOT NULL
          AND fq.package_volume > 0
          AND LOWER(TRIM(fq.package_unit)) IN ('g', 'gr', 'kg', 'ml', 'l', 'un');

        INSERT INTO settings (key, value)
        VALUES ('e6_microbio_fisco_produtos_migrado', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
        ON CONFLICT (key) DO NOTHING;
    END IF;
END $$;
