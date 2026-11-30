-- E1: Promove pop_sectors (+ modulos_padrao) e adiciona multi-setor / pode_logar em hub_operators.
-- Migração aditiva e idempotente (sem DROP/DELETE destrutivo).

ALTER TABLE pop_sectors
    ADD COLUMN IF NOT EXISTS modulos_padrao TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

-- Completa setores oficiais faltantes evitando conflito tanto de id quanto de nome.
INSERT INTO pop_sectors (id, name, sort_order, active, modulos_padrao)
SELECT v.id, v.name, v.sort_order, TRUE, v.modulos_padrao
FROM (
    VALUES
        ('adm', 'Administração', 10, ARRAY['admin_linha_produtos','admin_produtos_ativos_relatorios','admin_funcionarios','admin_acompanhamento_producao']::TEXT[]),
        ('almox', 'Almoxarifado', 20, ARRAY['estoque_materia_prima','estoque_embalagens','estoque_coloracao','estoque_apoio','estoque_ordens_manuais','estoque_itens','estoque_almoxarifado','estoque_supermercado','estoque_pecas','estoque_equipamentos','estoque_manutencoes']::TEXT[]),
        ('atd', 'Atendimento', 30, ARRAY['vendas']::TEXT[]),
        ('elab', 'Elaboração de POPs', 40, ARRAY['qualidade_pops','qualidade_documentacao']::TEXT[]),
        ('exp', 'Expedição', 50, ARRAY['expedicao_ecommerce','expedicao_alocacao','estoque_produtos']::TEXT[]),
        ('prd', 'Produção', 60, ARRAY['planejamento_producao','producao','producao_bases','producao_lotes','producao_proc','montagem_kits','admin_acompanhamento_producao']::TEXT[]),
        ('kits', 'Montagem de Kits', 65, ARRAY['montagem_kits']::TEXT[]),
        ('cql', 'Controle de Qualidade', 70, ARRAY['controle_qualidade','qualidade_pops','qualidade_recebimento_mp']::TEXT[]),
        ('qualidade', 'Qualidade', 75, ARRAY['controle_qualidade','qualidade_devolucoes','qualidade_avarias','qualidade_pops','qualidade_treinamentos','qualidade_temperatura','qualidade_limpeza','qualidade_recebimento_mp','qualidade_documentacao']::TEXT[]),
        ('fisco', 'Físico-Química', 80, ARRAY['fisco_quimica']::TEXT[]),
        ('micro', 'Microbiologia', 90, ARRAY['microbiologia']::TEXT[]),
        ('compras', 'Compras', 100, ARRAY['compras_materia_prima','compras_embalagens','compras_coloracao','compras_apoio','compras_quotations','compras_pedidos','compras_notas','compras_simulation']::TEXT[]),
        ('vendas', 'Vendas', 110, ARRAY['vendas','vendas_online']::TEXT[])
) AS v(id, name, sort_order, modulos_padrao)
WHERE NOT EXISTS (SELECT 1 FROM pop_sectors s WHERE s.id = v.id)
  AND NOT EXISTS (SELECT 1 FROM pop_sectors s WHERE LOWER(TRIM(s.name)) = LOWER(TRIM(v.name)));

-- Preenche modulos_padrao apenas nos setores que ainda estão vazios.
UPDATE pop_sectors AS p
SET modulos_padrao = v.modulos_padrao
FROM (
    VALUES
        ('adm', ARRAY['admin_linha_produtos','admin_produtos_ativos_relatorios','admin_funcionarios','admin_acompanhamento_producao']::TEXT[]),
        ('almox', ARRAY['estoque_materia_prima','estoque_embalagens','estoque_coloracao','estoque_apoio','estoque_ordens_manuais','estoque_itens','estoque_almoxarifado','estoque_supermercado','estoque_pecas','estoque_equipamentos','estoque_manutencoes']::TEXT[]),
        ('atd', ARRAY['vendas']::TEXT[]),
        ('elab', ARRAY['qualidade_pops','qualidade_documentacao']::TEXT[]),
        ('exp', ARRAY['expedicao_ecommerce','expedicao_alocacao','estoque_produtos']::TEXT[]),
        ('prd', ARRAY['planejamento_producao','producao','producao_bases','producao_lotes','producao_proc','montagem_kits','admin_acompanhamento_producao']::TEXT[]),
        ('kits', ARRAY['montagem_kits']::TEXT[]),
        ('cql', ARRAY['controle_qualidade','qualidade_pops','qualidade_recebimento_mp']::TEXT[]),
        ('qualidade', ARRAY['controle_qualidade','qualidade_devolucoes','qualidade_avarias','qualidade_pops','qualidade_treinamentos','qualidade_temperatura','qualidade_limpeza','qualidade_recebimento_mp','qualidade_documentacao']::TEXT[]),
        ('fisco', ARRAY['fisco_quimica']::TEXT[]),
        ('micro', ARRAY['microbiologia']::TEXT[]),
        ('compras', ARRAY['compras_materia_prima','compras_embalagens','compras_coloracao','compras_apoio','compras_quotations','compras_pedidos','compras_notas','compras_simulation']::TEXT[]),
        ('vendas', ARRAY['vendas','vendas_online']::TEXT[])
) AS v(id, modulos_padrao)
WHERE p.id = v.id
  AND COALESCE(cardinality(p.modulos_padrao), 0) = 0;

-- Garante que exp já inclua estoque_produtos caso tenha sido semeado antes sem ele.
UPDATE pop_sectors
SET modulos_padrao = array_append(modulos_padrao, 'estoque_produtos')
WHERE id = 'exp'
  AND NOT ('estoque_produtos' = ANY(modulos_padrao));

ALTER TABLE hub_operators
    ADD COLUMN IF NOT EXISTS pode_logar BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS setor_principal_id TEXT REFERENCES pop_sectors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS setores_atuacao TEXT[] NOT NULL DEFAULT '{}'::TEXT[];

CREATE INDEX IF NOT EXISTS idx_hub_operators_setor_principal ON hub_operators (setor_principal_id);

-- Backfill único de setor principal para operadores existentes segundo role legado, somente quando ainda nulo.
UPDATE hub_operators o
SET setor_principal_id = m.sector_id,
    setores_atuacao = CASE
        WHEN COALESCE(cardinality(o.setores_atuacao), 0) = 0 THEN ARRAY[m.sector_id]
        WHEN m.sector_id = ANY(o.setores_atuacao) THEN o.setores_atuacao
        ELSE array_prepend(m.sector_id, o.setores_atuacao)
    END
FROM (
    VALUES
        ('estoque', 'almox'),
        ('producao', 'prd'),
        ('produção', 'prd'),
        ('micro', 'micro'),
        ('microbiologia', 'micro'),
        ('fisco', 'fisco'),
        ('fisico-quimica', 'fisco'),
        ('físico-química', 'fisco'),
        ('compras', 'compras'),
        ('vendas', 'vendas'),
        ('qualidade', 'qualidade'),
        ('administrativo', 'adm'),
        ('expedicao', 'exp')
) AS m(role_val, sector_id)
WHERE o.setor_principal_id IS NULL
  AND LOWER(o.role) = m.role_val
  AND EXISTS (SELECT 1 FROM pop_sectors s WHERE s.id = m.sector_id);
