-- 135_produtos_atributos_base.sql
-- Etapa E2 do roadmap (Administrativo > Linha de Produtos): atributos base na tabela `produtos`.
-- Aditiva e idempotente: acrescenta colunas, constraints e executa backfill inicial único (protegido por settings).

ALTER TABLE produtos ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'acabado';
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS familia TEXT;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS conteudo_valor DOUBLE PRECISION;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS conteudo_unidade TEXT;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS peso_bruto_kg DOUBLE PRECISION;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS validade_meses INTEGER;
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT 'erp';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_produtos_tipo') THEN
        ALTER TABLE produtos ADD CONSTRAINT chk_produtos_tipo
            CHECK (tipo IN ('acabado', 'base', 'kit', 'apoio'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_produtos_origem') THEN
        ALTER TABLE produtos ADD CONSTRAINT chk_produtos_origem
            CHECK (origem IN ('erp', 'nexus'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_produtos_conteudo_unidade') THEN
        ALTER TABLE produtos ADD CONSTRAINT chk_produtos_conteudo_unidade
            CHECK (conteudo_unidade IS NULL OR conteudo_unidade IN ('g', 'kg', 'ml', 'l', 'un'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_produtos_conteudo_valor') THEN
        ALTER TABLE produtos ADD CONSTRAINT chk_produtos_conteudo_valor
            CHECK (conteudo_valor IS NULL OR conteudo_valor > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_produtos_peso_bruto_kg') THEN
        ALTER TABLE produtos ADD CONSTRAINT chk_produtos_peso_bruto_kg
            CHECK (peso_bruto_kg IS NULL OR peso_bruto_kg > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_produtos_validade_meses') THEN
        ALTER TABLE produtos ADD CONSTRAINT chk_produtos_validade_meses
            CHECK (validade_meses IS NULL OR validade_meses > 0);
    END IF;
END $$;

-- Backfill inicial único: executado uma vez só para não sobrescrever edições manuais em reboots futuros.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM settings WHERE key = 'produtos_atributos_e2_backfill') THEN
        -- 1) Tipo: base | kit | apoio | acabado
        UPDATE produtos p
        SET tipo = calc.tipo_calc
        FROM (
            SELECT
                p2.codigo,
                CASE
                    WHEN o.categoria_produto = 'cat_base'
                        OR EXISTS (SELECT 1 FROM categories c WHERE c.id = o.categoria_produto AND c.parent_id = 'cat_base')
                        OR o.status_produto = 'bases'
                        OR p2.codigo LIKE '%.36.%'
                    THEN 'base'
                    WHEN EXISTS (SELECT 1 FROM kit_composicao kc WHERE kc.kit_codigo = p2.codigo)
                        OR o.categoria_produto = 'kit'
                    THEN 'kit'
                    WHEN o.categoria_produto = 'cat_apoio'
                        OR EXISTS (SELECT 1 FROM categories c WHERE c.id = o.categoria_produto AND c.parent_id = 'cat_apoio')
                        OR p2.codigo LIKE '1.30.%'
                        OR p2.codigo LIKE '2.30.%'
                        OR p2.codigo LIKE '1.29.%'
                        OR p2.codigo LIKE '2.29.%'
                        OR p2.descricao ~* '\y(sacolas?|brindes?|amostras?|displays?|catalogos?|folders?|panfletos?|testers?|provadores?|expositores?|cartaz(es)?|banners?|necessaires?|bolsas?|camisas?|camisetas?|uniformes?|aventais?)\y'
                    THEN 'apoio'
                    ELSE 'acabado'
                END AS tipo_calc
            FROM produtos p2
            LEFT JOIN overrides_produtos o ON o.codigo = p2.codigo
        ) calc
        WHERE p.codigo = calc.codigo
          AND p.tipo <> calc.tipo_calc;

        -- 2) Família (apenas para produtos acabados, priorizando categoria explícita sobre descrição)
        UPDATE produtos p
        SET familia = calc.fam_calc
        FROM (
            SELECT
                p2.codigo,
                CASE
                    WHEN p2.descricao ~* 'tonaliz' OR COALESCE(cc.name, '') ~* 'tonaliz|totaliz' THEN 'tonalizante'
                    WHEN o.categoria_produto = 'cat_coloracao'
                        OR COALESCE(cc.parent_id, '') = 'cat_coloracao'
                        OR p2.codigo LIKE '1.34.%'
                        OR p2.descricao ~* '\y(coloracao|coloração|tintura)\y'
                    THEN 'coloracao'
                    WHEN p2.descricao ~* 'descolorante' THEN 'po_descolorante'
                    WHEN p2.descricao ~* '\y(aox|oxidante)\y|agua oxigenada|água oxigenada' THEN 'oxidante'
                    WHEN p2.descricao ~* 'sach[eê]|ampola' THEN 'sache'
                    WHEN p2.descricao ~* '[oó]leo|\yoil\y|reparador|s[eé]rum|elixir|\ygotas\y' THEN 'oleo_reparador'
                    WHEN p2.descricao ~* '^sh[\s.]|shampoo' THEN 'shampoo'
                    WHEN p2.descricao ~* '^cond[\s.]|condicionador' THEN 'condicionador'
                    WHEN p2.descricao ~* '^masc[\s.]|m[aá]scara' THEN 'mascara'
                    WHEN p2.descricao ~* 'bottox|botox|selante|alisante|progressiva|btox|selagem' THEN 'bottox_alisante'
                    WHEN p2.descricao ~* 'leave-?in|finaliz|bb cream|flu[ií]do|spray|protetor|ativador|pomada|perfume|\ygel\y|t[oô]nico|mousse|^creme\s' THEN 'finalizador'
                    WHEN p2.descricao ~* 'sabonete|hidratante|lo[cç][aã]o|esfoliante|desodorante' THEN 'corporal'
                    ELSE NULL
                END AS fam_calc
            FROM produtos p2
            LEFT JOIN overrides_produtos o ON o.codigo = p2.codigo
            LEFT JOIN categories cc ON cc.id = NULLIF(o.categoria_produto, '')
            WHERE p2.tipo = 'acabado'
        ) calc
        WHERE p.codigo = calc.codigo
          AND p.familia IS NULL
          AND calc.fam_calc IS NOT NULL;

        -- 3) Conteúdo líquido (fisco_quimica_patterns primeiro, depois regex na descrição; apenas acabados sem conteúdo)
        UPDATE produtos p
        SET
            conteudo_valor = calc.val_calc,
            conteudo_unidade = calc.un_calc
        FROM (
            SELECT
                p2.codigo,
                COALESCE(
                    CASE
                        WHEN fq.package_volume IS NOT NULL
                            AND fq.package_volume > 0
                            AND LOWER(TRIM(fq.package_unit)) IN ('g', 'gr', 'kg', 'ml', 'l', 'un')
                        THEN fq.package_volume
                    END,
                    CASE
                        WHEN m.m IS NOT NULL AND REPLACE(m.m[1], ',', '.')::double precision > 0
                        THEN REPLACE(m.m[1], ',', '.')::double precision
                    END
                ) AS val_calc,
                COALESCE(
                    CASE
                        WHEN fq.package_volume IS NOT NULL
                            AND fq.package_volume > 0
                            AND LOWER(TRIM(fq.package_unit)) IN ('g', 'gr', 'kg', 'ml', 'l', 'un')
                        THEN CASE LOWER(TRIM(fq.package_unit)) WHEN 'gr' THEN 'g' ELSE LOWER(TRIM(fq.package_unit)) END
                    END,
                    CASE
                        WHEN m.m IS NOT NULL AND REPLACE(m.m[1], ',', '.')::double precision > 0
                        THEN CASE LOWER(m.m[2]) WHEN 'gr' THEN 'g' ELSE LOWER(m.m[2]) END
                    END
                ) AS un_calc
            FROM produtos p2
            LEFT JOIN fisco_quimica_patterns fq ON fq.product_code = p2.codigo
            LEFT JOIN LATERAL (
                SELECT REGEXP_MATCH(UPPER(p2.descricao), '(\d+(?:[.,]\d+)?)\s*(ML|L|GR|G|KG)\y') AS m
            ) m ON TRUE
            WHERE p2.tipo = 'acabado' OR fq.package_volume IS NOT NULL
        ) calc
        WHERE p.codigo = calc.codigo
          AND p.conteudo_valor IS NULL
          AND calc.val_calc IS NOT NULL
          AND calc.un_calc IS NOT NULL;

        -- 4) Validade em meses quando já existir registro numérico em `products.validity` (Microbiologia)
        UPDATE produtos p
        SET validade_meses = calc.val_meses
        FROM (
            SELECT
                pr.code AS codigo,
                (REGEXP_MATCH(pr.validity, '(\d+)'))[1]::integer AS val_meses
            FROM products pr
            WHERE pr.validity ~ '\d+'
        ) calc
        WHERE p.codigo = calc.codigo
          AND p.validade_meses IS NULL
          AND calc.val_meses BETWEEN 1 AND 120;

        INSERT INTO settings (key, value)
        VALUES ('produtos_atributos_e2_backfill', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
        ON CONFLICT (key) DO NOTHING;
    END IF;
END $$;
