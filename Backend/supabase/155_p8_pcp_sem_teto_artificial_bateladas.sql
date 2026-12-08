-- P8a: Remove trava artificial de 8 bateladas/turno por padrao (0 = sem teto artificial; Decisao 37)
UPDATE producao_pcp_parametros
SET valor_num = 0.0
WHERE chave = 'max_bateladas_turno_dia'
  AND valor_num = 8.0
  AND (updated_by IS NULL OR updated_by = 'sistema');

UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'attention',
    'P8a: Sugerir producao unificado (Dia e Semana), transbordo pos-reator multi-dia sem bloquear batelada unica e sem teto artificial de bateladas no turno (Decisao 37).'
)
WHERE module_key = 'planejamento_producao';
