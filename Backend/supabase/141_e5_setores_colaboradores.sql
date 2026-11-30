-- Etapa E5: migra nomes salvos em `settings.kits_pessoas` para `hub_operators`
-- (colaboradores sem login no setor 'kits') e garante setores oficiais ativos.

INSERT INTO pop_sectors (id, name, sort_order, active, modulos_padrao) VALUES
    ('prd', 'Produção', 1, TRUE, ARRAY['producao', 'planejamento_producao', 'producao_lotes']),
    ('env', 'Envase', 2, TRUE, ARRAY['producao']),
    ('rot', 'Rotulagem', 3, TRUE, ARRAY['producao']),
    ('almox', 'Almoxarifado', 4, TRUE, ARRAY['estoque_almoxarifado', 'estoque_pecas', 'estoque_equipamentos', 'estoque_manutencoes']),
    ('exp', 'Expedição', 5, TRUE, ARRAY['expedicao_ecommerce', 'expedicao_alocacao', 'estoque_produtos']),
    ('adm', 'Administrativo', 6, TRUE, ARRAY['administrativo', 'admin_funcionarios']),
    ('fisco', 'Físico-Química', 7, TRUE, ARRAY['fisco_quimica']),
    ('micro', 'Microbiologia', 8, TRUE, ARRAY['microbiologia']),
    ('compras', 'Compras', 9, TRUE, ARRAY['compras_materia_prima', 'compras_embalagens']),
    ('vendas', 'Vendas', 10, TRUE, ARRAY['vendas']),
    ('qualidade', 'Qualidade', 11, TRUE, ARRAY['controle_qualidade', 'qualidade_pops', 'qualidade_avarias']),
    ('kits', 'Montagem de Kits', 12, TRUE, ARRAY['montagem_kits'])
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
    raw_val TEXT;
    nome_elem TEXT;
    limpo TEXT;
BEGIN
    SELECT value INTO raw_val FROM settings WHERE key = 'kits_pessoas' LIMIT 1;
    IF raw_val IS NOT NULL AND raw_val LIKE '[%' THEN
        FOR nome_elem IN SELECT jsonb_array_elements_text(raw_val::jsonb)
        LOOP
            limpo := TRIM(REGEXP_REPLACE(nome_elem, '\s+', ' ', 'g'));
            IF limpo <> '' AND NOT EXISTS (
                SELECT 1 FROM hub_operators WHERE LOWER(TRIM(display_name)) = LOWER(limpo)
            ) THEN
                INSERT INTO hub_operators (
                    id, display_name, role, active, pode_logar, setor_principal_id, setores_atuacao
                ) VALUES (
                    'col_kit_' || SUBSTR(MD5(LOWER(limpo)), 1, 10),
                    limpo,
                    'operador',
                    1,
                    FALSE,
                    'kits',
                    ARRAY['kits']
                );
            END IF;
        END LOOP;
    END IF;
END $$;
