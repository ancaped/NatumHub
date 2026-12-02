-- 136_ficha_administrativo_produtos_e2.sql
-- Ficha da Linha de Produtos: atributos base em `produtos` (Etapa E2). Aditiva e idempotente.

UPDATE mapa_modules SET
    detail = jsonb_set(
        detail,
        '{attention}',
        COALESCE(detail->'attention', '[]'::jsonb) || to_jsonb(
            'Atributos base em produtos (E2, migração 135): `produtos` agora guarda tipo (acabado, base, kit, apoio), familia (shampoo, condicionador, mascara, coloracao, tonalizante, oxidante, po_descolorante, oleo_reparador, sache, bottox_alisante, finalizador, corporal), conteudo_valor, conteudo_unidade (g, kg, ml, l, un), peso_bruto_kg, validade_meses e origem (erp | nexus). Backfill inicial único protegido pela chave `produtos_atributos_e2_backfill` em settings. Leitura via GET /api/admin/produtos-ativos/atributos e edição em 2 passos (?confirmar=true) com auditoria via POST /api/admin/produtos-ativos/atributos (serviço administrativo::classificacao::atualizar_atributos_produto) no <Drawer> de Linha de Produtos'::text
        )
    ),
    updated_at = NOW()
WHERE module_key = 'admin_linha_produtos'
  AND NOT (COALESCE(detail->'attention', '[]'::jsonb) @> to_jsonb('Atributos base em produtos (E2, migração 135): `produtos` agora guarda tipo (acabado, base, kit, apoio), familia (shampoo, condicionador, mascara, coloracao, tonalizante, oxidante, po_descolorante, oleo_reparador, sache, bottox_alisante, finalizador, corporal), conteudo_valor, conteudo_unidade (g, kg, ml, l, un), peso_bruto_kg, validade_meses e origem (erp | nexus). Backfill inicial único protegido pela chave `produtos_atributos_e2_backfill` em settings. Leitura via GET /api/admin/produtos-ativos/atributos e edição em 2 passos (?confirmar=true) com auditoria via POST /api/admin/produtos-ativos/atributos (serviço administrativo::classificacao::atualizar_atributos_produto) no <Drawer> de Linha de Produtos'::text));
