-- Fila persistente (Outbox) para espelhamento assíncrono de escritas no DGI.
-- Aditiva e idempotente: garante que o Postgres do Nexus seja a fonte da verdade
-- e permite retentativas com backoff e desligamento por módulo sem perder dados.
CREATE TABLE IF NOT EXISTS dgi_outbox (
    id BIGSERIAL PRIMARY KEY,
    chave_idempotencia TEXT NOT NULL UNIQUE,
    modulo TEXT NOT NULL,
    alvo TEXT NOT NULL,
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente'
        CHECK (status IN ('pendente', 'falha_temporaria', 'concluido', 'erro')),
    tentativas INTEGER NOT NULL DEFAULT 0,
    max_tentativas INTEGER NOT NULL DEFAULT 8,
    proxima_tentativa_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ultimo_erro TEXT,
    historico_erros JSONB NOT NULL DEFAULT '[]'::jsonb,
    resultado JSONB,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processado_em TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dgi_outbox_fila_pendentes
    ON dgi_outbox (proxima_tentativa_em, id)
    WHERE status IN ('pendente', 'falha_temporaria');

CREATE INDEX IF NOT EXISTS idx_dgi_outbox_modulo_criado
    ON dgi_outbox (modulo, criado_em DESC);
