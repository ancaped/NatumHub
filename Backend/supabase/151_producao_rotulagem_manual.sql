-- Classificação de rotulagem por produto em overrides_produtos:
-- NULL = a definir, TRUE = rotulagem manual, FALSE = automática.
ALTER TABLE overrides_produtos
  ADD COLUMN IF NOT EXISTS rotulagem_manual BOOLEAN;
