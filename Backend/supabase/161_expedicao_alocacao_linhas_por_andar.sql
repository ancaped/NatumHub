-- 161_expedicao_alocacao_linhas_por_andar.sql
-- Permite dedicação de linhas, kits e coloração por andar/vão (vazio = herda a regra da prateleira).
-- Estritamente aditiva e idempotente: ZERO DROP/DELETE.

ALTER TABLE expedicao_posicoes
    ADD COLUMN IF NOT EXISTS linhas_permitidas TEXT[] NOT NULL DEFAULT '{}'::TEXT[];
