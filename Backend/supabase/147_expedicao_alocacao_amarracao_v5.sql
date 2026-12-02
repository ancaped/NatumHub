-- Migração 147 (Expedição / Alocação): Amarração Obrigatória v5 + Estoque Futuro de Produção
-- Aditiva e idempotente (nunca apaga nem inativa cadastros).
-- Nota sobre o seed 127_expedicao_alocacao_seed_0309.sql:
--   - E12 (`2.12.053`, Cx 132 26,4×26,4, pode_girar=TRUE) possui fileiras_largura=3 e camadas_altura=4 -> promovido para 'amarracao'.
--   - G1 não possui linhas no seed; G11 possui 3 SKUs (2.12.066, 2.12.052, 2.12.055) com fileiras_largura=1 -> preservados com 1 fileira.

UPDATE expedicao_alocacoes a
SET orientacao_modo = 'amarracao',
    updated_at = NOW()
WHERE a.camadas_altura >= 2
  AND a.fileiras_largura >= 2
  AND a.empilhado_sobre IS NULL
  AND COALESCE(a.orientacao_modo, 'auto') IN ('auto', 'normal')
  AND NOT EXISTS (
      SELECT 1
      FROM expedicao_produto_caixa epc
      JOIN expedicao_caixas cx ON cx.id = epc.caixa_id
      WHERE epc.produto_codigo = a.produto_codigo
        AND COALESCE(cx.pode_girar, TRUE) = FALSE
  )
  AND NOT EXISTS (
      SELECT 1
      FROM formulations f
      JOIN expedicao_caixas cx ON COALESCE(TRIM(cx.insumo_erp_codigo), '') <> ''
       AND UPPER(TRIM(f.ingredient_code)) = ANY(
           ARRAY(
               SELECT UPPER(TRIM(tok))
               FROM unnest(regexp_split_to_array(cx.insumo_erp_codigo, '[,;]')) AS tok
               WHERE TRIM(tok) <> ''
           )
       )
      LEFT JOIN expedicao_produto_caixa epc ON epc.produto_codigo = a.produto_codigo
      WHERE epc.caixa_id IS NULL
        AND f.product_code = a.produto_codigo
        AND COALESCE(cx.pode_girar, TRUE) = FALSE
  )
  AND NOT EXISTS (
      SELECT 1
      FROM kit_composicao kc
      JOIN expedicao_caixas cx ON COALESCE(TRIM(cx.insumo_erp_codigo), '') <> ''
       AND UPPER(TRIM(kc.componente_codigo)) = ANY(
           ARRAY(
               SELECT UPPER(TRIM(tok))
               FROM unnest(regexp_split_to_array(cx.insumo_erp_codigo, '[,;]')) AS tok
               WHERE TRIM(tok) <> ''
           )
       )
      LEFT JOIN expedicao_produto_caixa epc ON epc.produto_codigo = a.produto_codigo
      WHERE epc.caixa_id IS NULL
        AND kc.kit_codigo = a.produto_codigo
        AND COALESCE(cx.pode_girar, TRUE) = FALSE
  );

UPDATE mapa_modules
SET detail = COALESCE(detail, '{}'::jsonb) || jsonb_build_object(
    'summary',
    'Mapa multi-galpão com amarração obrigatória (rotação 90° e transpasse/tijolinho em vãos cheios e parciais), estoque futuro consolidado (ERP + Quadro Semanal + Montagem de Kits), FEFO e histórico com desfazer.',
    'regras',
    jsonb_build_array(
        'Hierarquia física: Galpão -> Prateleira (gôndola completa) -> Andar (níveis verticais 1..N ou Pátio) -> Vão (com marcação altura_medida para diferenciar trena real de preset).',
        'Amarração obrigatória v5: toda pilha >= 2 camadas com podeGirar=true aplica amarração cruzada (0°/90° ou transpasse/tijolinho quando quadrada/estreita), inclusive em vãos parciais (>= 2 fileiras). Espaço residual que não amarra limita-se a 1 camada plana.',
        'Estoque futuro consolidado: espaço por SKU considera estoque físico + lotes abertos ERP (com piso estoque_atual.producao) + quadro semanal (producao_planejamento_semanal sem lote_erp) + ordens de montagem de kits (kit_assembly_orders) - vendas em aberto, garantindo reserva para produção chegando mesmo com saldo físico negativo.',
        'Visão 3D unificada: seletor Estoque + Prod. (padrão) | Só Físico | Capacidade e paridade de amarração por transpasse entre Prateleira 3D e Palete 3D.',
        'Toda gravação usa 2 passos (prévia sem confirmar=true), registra histórico/auditoria em expedicao_alocacao_historico e hub_audit_events, permitindo desfazer a última organização em 2 passos.'
    )
)
WHERE module_key = 'expedicao_alocacao';
