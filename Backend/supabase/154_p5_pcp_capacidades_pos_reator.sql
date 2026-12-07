-- P5: Parametros globais de capacidade pos-reator e folga diaria (Decision 37 respeitada: sem limite kg/dia por reator)
CREATE TABLE IF NOT EXISTS producao_pcp_parametros (
    chave TEXT PRIMARY KEY,
    valor_num DOUBLE PRECISION NOT NULL,
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO producao_pcp_parametros (chave, valor_num, updated_by) VALUES
    ('folga_diaria_pct', 15.0, 'sistema'),
    ('cap_rotulagem_manual_un_dia', 4000.0, 'sistema'),
    ('cap_envase_l1_un_dia', 8000.0, 'sistema'),
    ('cap_envase_l2_un_dia', 5000.0, 'sistema'),
    ('cap_envase_l3_un_dia', 4000.0, 'sistema'),
    ('cap_montagem_kits_un_dia', 1500.0, 'sistema'),
    ('max_bateladas_turno_dia', 8.0, 'sistema'),
    ('dias_ate_envase_padrao', 1.0, 'sistema')
ON CONFLICT (chave) DO NOTHING;

UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'attention',
    'P5: capacidades pos-reator (rotulagem manual, envase L1/L2/L3, kits), folga diaria (padrao 15%) e projecao de chegada de compras (sem cap kg/dia por reator — Decisao 37).'
)
WHERE module_key = 'planejamento_producao';
