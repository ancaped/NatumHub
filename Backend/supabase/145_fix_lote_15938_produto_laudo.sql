-- Repara eventual laudo (Físico-Química ou Microbiologia) do lote 15938 gravado com o
-- produto 1.11.042 (SH BOTTOX PREMIUM POS PROGRES 300 ML NATUM., que pertence ao lote 1593)
-- por condição de corrida ao digitar `1593` -> `15938`.
-- Migração estritamente aditiva/idempotente (sem DELETE ou DROP) e segura em banco vazio (CI).

DO $$
DECLARE
    v_codigo TEXT;
    v_nome TEXT;
    v_qtd INTEGER := 0;
    v_tem_lotes_laudos BOOLEAN := to_regclass('public.erp_lotes_laudos') IS NOT NULL AND to_regclass('public.produtos') IS NOT NULL;
    v_tem_stock_movements BOOLEAN := to_regclass('public.stock_movements') IS NOT NULL AND to_regclass('public.produtos') IS NOT NULL;
BEGIN
    IF v_tem_lotes_laudos THEN
        SELECT COUNT(*), MIN(cod), MIN(descr)
        INTO v_qtd, v_codigo, v_nome
        FROM (
            SELECT DISTINCT
                TRIM(el.product_code) AS cod,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(el.product_code)) AS descr
            FROM erp_lotes_laudos el
            LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(el.product_code)
            WHERE TRIM(el.lote) = '15938'
              AND TRIM(el.product_code) <> ''
              AND TRIM(el.product_code) <> '1.11.042'
        ) cand;
    END IF;

    IF COALESCE(v_qtd, 0) = 0 AND v_tem_stock_movements THEN
        SELECT COUNT(*), MIN(cod), MIN(descr)
        INTO v_qtd, v_codigo, v_nome
        FROM (
            SELECT DISTINCT
                TRIM(sm.item_code) AS cod,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(sm.item_code)) AS descr
            FROM stock_movements sm
            LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(sm.item_code)
            WHERE TRIM(sm.document_number) = '15938'
              AND sm.item_type = 'produto'
              AND sm.movement_type = 'entrada'
              AND COALESCE(sm.origem, 'erp') = 'erp'
              AND TRIM(sm.item_code) <> ''
              AND TRIM(sm.item_code) <> '1.11.042'
        ) cand_mov;
    END IF;

    IF COALESCE(v_qtd, 0) > 1 AND v_tem_lotes_laudos THEN
        SELECT COUNT(*), MIN(cod), MIN(descr)
        INTO v_qtd, v_codigo, v_nome
        FROM (
            SELECT DISTINCT
                TRIM(el.product_code) AS cod,
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(el.product_code)) AS descr
            FROM erp_lotes_laudos el
            LEFT JOIN produtos p ON TRIM(p.codigo) = TRIM(el.product_code)
            WHERE TRIM(el.lote) = '15938'
              AND TRIM(el.product_code) <> ''
              AND TRIM(el.product_code) <> '1.11.042'
              AND COALESCE(p.descricao, '') ILIKE '%BOTTOX%'
              AND (
                  p.conteudo_valor IN (1, 1000)
                  OR COALESCE(p.descricao, '') ~* '(^|[^0-9])(1\s*(L|KG)|1000\s*(ML|G))([^A-Z0-9]|$)'
              )
        ) cand_1l;
    END IF;

    IF COALESCE(v_qtd, 0) = 1 AND v_codigo IS NOT NULL THEN
        IF to_regclass('public.fisco_quimica_analyses') IS NOT NULL THEN
            UPDATE fisco_quimica_analyses
            SET
                product_code = v_codigo,
                product_name = v_nome
            WHERE TRIM(batch) = '15938'
              AND (
                  TRIM(product_code) = '1.11.042'
                  OR product_name ILIKE '%SH BOTTOX PREMIUM POS PROGRES 300 ML%'
              );
        END IF;

        IF to_regclass('public.reports') IS NOT NULL THEN
            UPDATE reports
            SET
                "productCode" = v_codigo,
                "productName" = v_nome
            WHERE TRIM(batch) = '15938'
              AND (
                  TRIM("productCode") = '1.11.042'
                  OR "productName" ILIKE '%SH BOTTOX PREMIUM POS PROGRES 300 ML%'
              );
        END IF;

        IF to_regclass('public.stock_movements') IS NOT NULL THEN
            UPDATE stock_movements
            SET
                quantity = 0,
                details = COALESCE(details, '') || ' [corrigido: lote 15938 pertence a ' || v_codigo || ']'
            WHERE referencia_chave = 'CQ:15938:1.11.042'
              AND quantity <> 0;
        END IF;
    END IF;
END $$;
