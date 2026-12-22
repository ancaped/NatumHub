-- 160_expedicao_alocacao_p4_2andar_120cm.sql
-- Confirma altura real do 2º andar da P4 (g2_prateleira_4, vãos A3–D4) como 120 cm.
-- Estritamente aditiva e idempotente: ZERO DROP/DELETE, preserva observações manuais.

UPDATE expedicao_posicoes
SET altura_cm = 120.0,
    altura_medida = TRUE,
    observacoes = CASE
        WHEN observacoes LIKE '%Confirmar altura do 2º andar (120 cm ou 100 cm).%' THEN
            replace(
                observacoes,
                'Confirmar altura do 2º andar (120 cm ou 100 cm).',
                '2º andar confirmado: 120 cm.'
            )
        ELSE observacoes
    END
WHERE estrutura_id = 'g2_prateleira_4'
  AND andar = 2;

UPDATE expedicao_estruturas
SET descricao = replace(descricao, '2º: pendente (120 ou 100 cm)', '2º: 120 cm'),
    updated_at = NOW()
WHERE id = 'g2_prateleira_4'
  AND descricao LIKE '%pendente (120 ou 100 cm)%';
