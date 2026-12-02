-- 148_ficha_compras_demandas_a3.sql
-- Ficha técnica de Compras: Etapa A3 (Produção Prevista em 3 camadas no MRP), média sem mês corrente,
-- déficit de vendas em Coloração/Apoio e reserva calculada no detalhe do insumo. Aditiva e idempotente.

UPDATE mapa_modules SET
    detail = jsonb_set(
        detail,
        '{business_rules}',
        COALESCE(detail->'business_rules', '[]'::jsonb)
        || to_jsonb('Produção Prevista no MRP (Etapa A3, 2026-11-27): o consumo simulado de insumos (`simProducao`) passa a usar `producao::prevista::listar` (ordens do quadro sem lote no ERP — planejadas e aprovadas/firmes —, fila manual e sugestão automática, excluindo descartados e sem duplicar produto já planejado no quadro). O estoque D1 já desconta a reserva aberta dos lotes, portanto não há dupla dedução. Média de consumo considera apenas N meses fechados (exclui o mês corrente). Em Coloração/Apoio, déficit de pedidos de venda em aberto sobre compras em aberto abate de `futureStockForecast`. Detalhe do insumo (`GET /api/compras/insumos/:code/detalhes`) usa a reserva calculada (regra 38A) em vez do cache `nqtdeReserva`.'::text)
    ),
    updated_at = NOW()
WHERE module_key = 'compras_materia_prima'
  AND NOT (COALESCE(detail->'business_rules', '[]'::jsonb) @> to_jsonb('Produção Prevista no MRP (Etapa A3, 2026-11-27): o consumo simulado de insumos (`simProducao`) passa a usar `producao::prevista::listar` (ordens do quadro sem lote no ERP — planejadas e aprovadas/firmes —, fila manual e sugestão automática, excluindo descartados e sem duplicar produto já planejado no quadro). O estoque D1 já desconta a reserva aberta dos lotes, portanto não há dupla dedução. Média de consumo considera apenas N meses fechados (exclui o mês corrente). Em Coloração/Apoio, déficit de pedidos de venda em aberto sobre compras em aberto abate de `futureStockForecast`. Detalhe do insumo (`GET /api/compras/insumos/:code/detalhes`) usa a reserva calculada (regra 38A) em vez do cache `nqtdeReserva`.'::text));
