-- Código de barras da caixa (DUN-14) sincronizado do ERP SQL Server (Produtos.cCodBarrasCX)
ALTER TABLE produtos
  ADD COLUMN IF NOT EXISTS codigo_barras_caixa TEXT;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'natum_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON produtos TO natum_app;
  END IF;
END $$;
