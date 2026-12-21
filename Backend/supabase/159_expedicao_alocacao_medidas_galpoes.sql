-- 159_expedicao_alocacao_medidas_galpoes.sql
-- Aplica o levantamento físico real dos 2 galpões (8 prateleiras · 310 posições):
--   Galpão 1 (190 posições): P1 (A–F × 5, 80 cm), P2 (A–F × 5, 80 cm), P3 (G–A × 5, 82 cm).
--     1º–2º andares = Picking; 3º–5º andares = Pulmão. Módulo interno: 230 cm (2 paletes 100×120 cm).
--     Rampa entre o fim de P2↔P3 (folga ~2,5–3,0 m) levando ao Galpão 2.
--   Galpão 2 (120 posições): P4 (A–D × 3), P5 (E–I × 3 em L), P6 (F→D × 3), P7 (A→C × 3), P8 (M→H sem K × 3).
--     Linhas/marcas e zonas finais de P4–P8 permanecem livres/provisórias até definição do Edson.
--
-- Estritamente aditiva e idempotente: ZERO DROP/DELETE, preserva alocações existentes e
-- nunca sobrescreve vãos já marcados manualmente com altura_medida = TRUE.

-- 1) Galpão 1 — atualiza metadados descritivos sem alterar nome customizado nem linhas_permitidas.
UPDATE expedicao_estruturas
SET descricao = 'Galpão 1 (Esquerda da entrada) · A–F × 5 andares (60 vãos) · Módulo 230 cm (2 paletes 100×120) · Alt. útil 80 cm · 1º–2º Picking, 3º–5º Pulmão.',
    updated_at = NOW()
WHERE id = 'estante_principal';

UPDATE expedicao_estruturas
SET descricao = 'Galpão 1 (Meio) · A–F × 5 andares (60 vãos) · Módulo 230 cm (2 paletes 100×120) · Alt. útil 80 cm · 1º–2º Picking, 3º–5º Pulmão.',
    updated_at = NOW()
WHERE id = 'g1_prateleira_2';

UPDATE expedicao_estruturas
SET descricao = 'Galpão 1 (Direita) · G→A × 5 andares (70 vãos) · Módulo 230 cm (2 paletes 100×120) · Alt. útil 82 cm · 1º–2º Picking, 3º–5º Pulmão. Vão lateral 105×95 (Caixas Vazias) descartado.',
    updated_at = NOW()
WHERE id = 'g1_prateleira_3';

-- 1a) P1 e P2: vãos reais A1–F10 (80 cm, altura_medida = TRUE, apenas se ainda não medidos)
UPDATE expedicao_posicoes
SET altura_cm = 80.0,
    altura_medida = TRUE,
    papel = CASE WHEN nivel <= 4 THEN 'picking' ELSE 'pulmao' END,
    largura_cm = 100.0,
    comprimento_cm = 120.0
WHERE estrutura_id IN ('estante_principal', 'g1_prateleira_2')
  AND coluna IN ('A', 'B', 'C', 'D', 'E', 'F')
  AND andar BETWEEN 1 AND 5
  AND COALESCE(altura_medida, FALSE) = FALSE;

-- 1b) P3: vãos reais G1–A10 (82 cm, ordem visual G→A, apenas se ainda não medidos)
UPDATE expedicao_posicoes
SET altura_cm = 82.0,
    altura_medida = TRUE,
    papel = CASE WHEN nivel <= 4 THEN 'picking' ELSE 'pulmao' END,
    largura_cm = 100.0,
    comprimento_cm = 120.0,
    coluna_ordem = CASE coluna
        WHEN 'G' THEN 1
        WHEN 'F' THEN 2
        WHEN 'E' THEN 3
        WHEN 'D' THEN 4
        WHEN 'C' THEN 5
        WHEN 'B' THEN 6
        WHEN 'A' THEN 7
        ELSE coluna_ordem
    END
WHERE estrutura_id = 'g1_prateleira_3'
  AND coluna IN ('A', 'B', 'C', 'D', 'E', 'F', 'G')
  AND andar BETWEEN 1 AND 5
  AND COALESCE(altura_medida, FALSE) = FALSE;

-- 1c) Posições excedentes do preset antigo (coluna G em P1/P2 e 6º andar em P1/P2/P3):
--     desativa apenas se estiverem vazias; se houver alocação real, mantém ativa e avisa em observacoes.
UPDATE expedicao_posicoes p
SET ativo = FALSE,
    observacoes = CASE
        WHEN COALESCE(p.observacoes, '') LIKE '%fora da medição real%' THEN p.observacoes
        WHEN COALESCE(TRIM(p.observacoes), '') = '' THEN 'Desativada: fora da medição real (G1: P1/P2 A–F × 5; P3 G–A × 5).'
        ELSE p.observacoes || ' | Desativada: fora da medição real.'
    END
WHERE (
        (p.estrutura_id IN ('estante_principal', 'g1_prateleira_2') AND (p.coluna = 'G' OR p.andar = 6))
        OR (p.estrutura_id = 'g1_prateleira_3' AND p.andar = 6)
      )
  AND p.ativo = TRUE
  AND NOT EXISTS (SELECT 1 FROM expedicao_alocacoes a WHERE a.posicao_id = p.id);

UPDATE expedicao_posicoes p
SET observacoes = CASE
        WHEN COALESCE(p.observacoes, '') LIKE '%fora da medição real%' THEN p.observacoes
        WHEN COALESCE(TRIM(p.observacoes), '') = '' THEN 'ATENÇÃO: fora da medição real — realocar itens antes de desativar.'
        ELSE p.observacoes || ' | ATENÇÃO: fora da medição real — realocar itens antes de desativar.'
    END
WHERE (
        (p.estrutura_id IN ('estante_principal', 'g1_prateleira_2') AND (p.coluna = 'G' OR p.andar = 6))
        OR (p.estrutura_id = 'g1_prateleira_3' AND p.andar = 6)
      )
  AND EXISTS (SELECT 1 FROM expedicao_alocacoes a WHERE a.posicao_id = p.id);

-- 2) Galpão 2 — 5 novas prateleiras reais (120 posições). Linhas/zonas finais pendentes de definição.
INSERT INTO expedicao_estruturas (
    id, nome, descricao, galpao, zona, linhas_permitidas,
    estrado_largura_cm, estrado_comprimento_cm, folga_largura_palete_cm,
    picking_min_caixas, teto_caixas_sku, ordem, ativo
)
VALUES
    (
        'g2_prateleira_4',
        'Prateleira 4 — Esq. após rampa',
        'Galpão 2 (nível acima, após rampa de ~2,5–3,0 m do fim de P2↔P3) · A–D × 3 andares (24 vãos) · Módulo 230 cm · 1º: 120 cm; 2º: pendente (120 ou 100 cm); 3º topo: 100 cm padrão palete. Linhas e zonas pendentes.',
        'Galpão 2 (Área Secundária)',
        'afastado',
        '{}'::TEXT[],
        100.0, 120.0, 5.0, 1, 240, 5, TRUE
    ),
    (
        'g2_prateleira_5',
        'Prateleira 5 — Em L após P4',
        'Galpão 2 (em L logo após P4) · E–I × 3 andares (30 vãos) · Módulo 230 cm · 1º: 98 cm; 2º: 87 cm (E–G) e 124 cm (H–I); 3º topo livre: 100 cm padrão palete. Linhas e zonas pendentes.',
        'Galpão 2 (Área Secundária)',
        'afastado',
        '{}'::TEXT[],
        100.0, 120.0, 5.0, 1, 240, 6, TRUE
    ),
    (
        'g2_prateleira_6',
        'Prateleira 6 — F→D (lado de P7)',
        'Galpão 2 (costa com costa com P7) · F→D × 3 andares (18 vãos) · Módulo 230 cm · 1º–2º: 124 cm; 3º topo livre: 100 cm padrão palete. Linhas e zonas pendentes.',
        'Galpão 2 (Área Secundária)',
        'afastado',
        '{}'::TEXT[],
        100.0, 120.0, 5.0, 1, 240, 7, TRUE
    ),
    (
        'g2_prateleira_7',
        'Prateleira 7 — Meio A→C (lado de P6)',
        'Galpão 2 (costa com costa com P6) · A→C × 3 andares (18 vãos) · Módulo 230 cm · 1º–2º: 122 cm; 3º topo livre: 100 cm padrão palete. Linhas e zonas pendentes.',
        'Galpão 2 (Área Secundária)',
        'afastado',
        '{}'::TEXT[],
        100.0, 120.0, 5.0, 1, 240, 8, TRUE
    ),
    (
        'g2_prateleira_8',
        'Prateleira 8 — Canto (M→H, sem K)',
        'Galpão 2 (canto direito) · M, L, J, I, H (pula letra K) × 3 andares (30 vãos) · Módulo 230 cm · 1º: 120 cm; 2º: 78 cm; 3º topo livre: 100 cm padrão palete. Linhas e zonas pendentes.',
        'Galpão 2 (Área Secundária)',
        'afastado',
        '{}'::TEXT[],
        100.0, 120.0, 5.0, 1, 240, 9, TRUE
    )
ON CONFLICT (id) DO NOTHING;

-- 2a) P4: A–D × 3 andares (24 vãos)
INSERT INTO expedicao_posicoes (
    id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel,
    largura_cm, comprimento_cm, altura_cm, altura_medida, ativo, observacoes
)
SELECT
    'g2_prateleira_4:' || col || nv::text,
    'g2_prateleira_4',
    col || nv::text,
    col,
    col_ord,
    nv,
    ((nv - 1) / 2) + 1,
    CASE WHEN nv % 2 = 1 THEN 1 ELSE 2 END,
    CASE WHEN nv <= 4 THEN 'picking' ELSE 'pulmao' END,
    100.0,
    120.0,
    CASE ((nv - 1) / 2) + 1
        WHEN 1 THEN 120.0
        WHEN 2 THEN 120.0
        ELSE 100.0
    END,
    CASE ((nv - 1) / 2) + 1
        WHEN 1 THEN TRUE
        ELSE FALSE
    END,
    TRUE,
    CASE ((nv - 1) / 2) + 1
        WHEN 2 THEN 'Confirmar altura do 2º andar (120 cm ou 100 cm). Zona provisória.'
        WHEN 3 THEN 'Topo utilizável — padrão palete 100 cm. Zona provisória.'
        ELSE 'Zona provisória (definir Picking/Pulmão).'
    END
FROM (VALUES ('A', 1), ('B', 2), ('C', 3), ('D', 4)) AS cols(col, col_ord)
CROSS JOIN generate_series(1, 6) AS nv
ON CONFLICT (estrutura_id, codigo) DO NOTHING;

-- 2b) P5: E–I × 3 andares (30 vãos)
INSERT INTO expedicao_posicoes (
    id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel,
    largura_cm, comprimento_cm, altura_cm, altura_medida, ativo, observacoes
)
SELECT
    'g2_prateleira_5:' || col || nv::text,
    'g2_prateleira_5',
    col || nv::text,
    col,
    col_ord,
    nv,
    ((nv - 1) / 2) + 1,
    CASE WHEN nv % 2 = 1 THEN 1 ELSE 2 END,
    CASE WHEN nv <= 4 THEN 'picking' ELSE 'pulmao' END,
    100.0,
    120.0,
    CASE
        WHEN ((nv - 1) / 2) + 1 = 1 THEN 98.0
        WHEN ((nv - 1) / 2) + 1 = 2 AND col IN ('H', 'I') THEN 124.0
        WHEN ((nv - 1) / 2) + 1 = 2 THEN 87.0
        ELSE 100.0
    END,
    CASE WHEN ((nv - 1) / 2) + 1 IN (1, 2) THEN TRUE ELSE FALSE END,
    TRUE,
    CASE ((nv - 1) / 2) + 1
        WHEN 3 THEN 'Topo utilizável — padrão palete 100 cm. Zona provisória.'
        ELSE 'Zona provisória (definir Picking/Pulmão).'
    END
FROM (VALUES ('E', 1), ('F', 2), ('G', 3), ('H', 4), ('I', 5)) AS cols(col, col_ord)
CROSS JOIN generate_series(1, 6) AS nv
ON CONFLICT (estrutura_id, codigo) DO NOTHING;

-- 2c) P6: F→D × 3 andares (18 vãos)
INSERT INTO expedicao_posicoes (
    id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel,
    largura_cm, comprimento_cm, altura_cm, altura_medida, ativo, observacoes
)
SELECT
    'g2_prateleira_6:' || col || nv::text,
    'g2_prateleira_6',
    col || nv::text,
    col,
    col_ord,
    nv,
    ((nv - 1) / 2) + 1,
    CASE WHEN nv % 2 = 1 THEN 1 ELSE 2 END,
    CASE WHEN nv <= 4 THEN 'picking' ELSE 'pulmao' END,
    100.0,
    120.0,
    CASE WHEN ((nv - 1) / 2) + 1 IN (1, 2) THEN 124.0 ELSE 100.0 END,
    CASE WHEN ((nv - 1) / 2) + 1 IN (1, 2) THEN TRUE ELSE FALSE END,
    TRUE,
    CASE ((nv - 1) / 2) + 1
        WHEN 3 THEN 'Topo utilizável — padrão palete 100 cm. Zona provisória.'
        ELSE 'Zona provisória (definir Picking/Pulmão).'
    END
FROM (VALUES ('F', 1), ('E', 2), ('D', 3)) AS cols(col, col_ord)
CROSS JOIN generate_series(1, 6) AS nv
ON CONFLICT (estrutura_id, codigo) DO NOTHING;

-- 2d) P7: A→C × 3 andares (18 vãos)
INSERT INTO expedicao_posicoes (
    id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel,
    largura_cm, comprimento_cm, altura_cm, altura_medida, ativo, observacoes
)
SELECT
    'g2_prateleira_7:' || col || nv::text,
    'g2_prateleira_7',
    col || nv::text,
    col,
    col_ord,
    nv,
    ((nv - 1) / 2) + 1,
    CASE WHEN nv % 2 = 1 THEN 1 ELSE 2 END,
    CASE WHEN nv <= 4 THEN 'picking' ELSE 'pulmao' END,
    100.0,
    120.0,
    CASE WHEN ((nv - 1) / 2) + 1 IN (1, 2) THEN 122.0 ELSE 100.0 END,
    CASE WHEN ((nv - 1) / 2) + 1 IN (1, 2) THEN TRUE ELSE FALSE END,
    TRUE,
    CASE ((nv - 1) / 2) + 1
        WHEN 3 THEN 'Topo utilizável — padrão palete 100 cm. Zona provisória.'
        ELSE 'Zona provisória (definir Picking/Pulmão).'
    END
FROM (VALUES ('A', 1), ('B', 2), ('C', 3)) AS cols(col, col_ord)
CROSS JOIN generate_series(1, 6) AS nv
ON CONFLICT (estrutura_id, codigo) DO NOTHING;

-- 2e) P8: M→H (pula K) × 3 andares (30 vãos)
INSERT INTO expedicao_posicoes (
    id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel,
    largura_cm, comprimento_cm, altura_cm, altura_medida, ativo, observacoes
)
SELECT
    'g2_prateleira_8:' || col || nv::text,
    'g2_prateleira_8',
    col || nv::text,
    col,
    col_ord,
    nv,
    ((nv - 1) / 2) + 1,
    CASE WHEN nv % 2 = 1 THEN 1 ELSE 2 END,
    CASE WHEN nv <= 4 THEN 'picking' ELSE 'pulmao' END,
    100.0,
    120.0,
    CASE ((nv - 1) / 2) + 1
        WHEN 1 THEN 120.0
        WHEN 2 THEN 78.0
        ELSE 100.0
    END,
    CASE WHEN ((nv - 1) / 2) + 1 IN (1, 2) THEN TRUE ELSE FALSE END,
    TRUE,
    CASE ((nv - 1) / 2) + 1
        WHEN 3 THEN 'Topo utilizável — padrão palete 100 cm. Zona provisória.'
        ELSE 'Zona provisória (definir Picking/Pulmão).'
    END
FROM (VALUES ('M', 1), ('L', 2), ('J', 3), ('I', 4), ('H', 5)) AS cols(col, col_ord)
CROSS JOIN generate_series(1, 6) AS nv
ON CONFLICT (estrutura_id, codigo) DO NOTHING;

-- 3) Atualiza nota de layout na ficha do módulo (Desenvolvimento).
UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'layoutFisico',
    jsonb_build_object(
        'resumo', 'Galpão 1 (P1–P3: 190 vãos) + rampa ~2,5–3,0 m no fim de P2↔P3 + Galpão 2 (P4–P8: 120 vãos) = 310 vãos reais; módulos de 230 cm (2 paletes 100×120 cm), ímpares à esquerda.',
        'pendencias', jsonb_build_array(
            'Definir linha/marca permitida em cada prateleira (P1–P8).',
            'Confirmar altura real do 2º andar de P4 (A3–D4: 120 cm ou 100 cm).',
            'Definir zonas definitivas (Picking vs Pulmão) no Galpão 2 (P4–P8).'
        )
    )
)
WHERE module_key = 'expedicao_alocacao';
