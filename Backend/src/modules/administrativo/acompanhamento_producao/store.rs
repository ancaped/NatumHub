use serde::Serialize;
use sqlx::{PgPool, Postgres, Row, Transaction};
use crate::core::acao::{executar_em_2_passos, ErroApi, RespostaAcao};
use super::models::{
    valor_novo, Campo,
    AcompanhamentoLoteItem, SaveLoteCustomStatusPayload, AcompanhamentoQueryParams, 
    StatusHistoryEntry, TerceirizadoSolicitacaoItem, CreateTerceirizadoSolicitacaoPayload,
    ProgramacaoEnvaseItem, SaveProgramacaoEnvasePayload, ReorderProgramacaoEnvasePayload,
    ProgramacaoRotulagemItem, SaveProgramacaoRotulagemPayload, ReorderProgramacaoRotulagemPayload,
    SaveFichaOrdemPayload, SaveLoteTimestampsPayload, SaveLoteEtapaStatusPayload
};

pub async fn list_acompanhamento(
    pool: &PgPool,
    params: &AcompanhamentoQueryParams,
) -> Result<Vec<AcompanhamentoLoteItem>, String> {
    let has_search = params.search.as_ref().map(|s| !s.trim().is_empty()).unwrap_or(false);
    let search_open = if has_search { "TRUE" } else { "FALSE" };

    let search_union = if has_search {
        r#"
            UNION ALL
            SELECT 
                sm.document_number,
                NULL::text AS planning_id,
                sm.item_code,
                sm.quantity,
                sm.date,
                NULL::text AS data_planejada,
                sm.details,
                'Produção' AS default_category,
                NULL::text AS planning_descricao,
                NULL::int4 AS planning_ordem,
                NULL::text AS reator_id
            FROM stock_movements sm
            WHERE sm.item_type = 'produto' AND sm.movement_type = 'entrada'
              AND NOT EXISTS (
                  SELECT 1 FROM producao_planejamento_semanal pp3
                  WHERE (pp3.lote_erp IS NOT NULL AND TRIM(pp3.lote_erp) = sm.document_number)
                     OR pp3.id = sm.document_number
              )
              AND NOT EXISTS (
                  SELECT 1 FROM lote_custom_status c3
                  WHERE c3.lote_number = sm.document_number
              )
            UNION ALL
            SELECT
                ell.lote,
                NULL::text AS planning_id,
                ell.product_code,
                COALESCE(ell.quantidade_kg, 0)::float8,
                SUBSTRING(COALESCE(ell.data_lote, '') FROM 1 FOR 10),
                NULL::text AS data_planejada,
                'Laudo ERP',
                'Produção' AS default_category,
                p_ell.descricao AS planning_descricao,
                NULL::int4 AS planning_ordem,
                NULL::text AS reator_id
            FROM erp_lotes_laudos ell
            LEFT JOIN produtos p_ell ON ell.product_code = p_ell.codigo
            WHERE NOT EXISTS (
                  SELECT 1 FROM lote_custom_status c4
                  WHERE c4.lote_number = ell.lote
              )
              AND NOT EXISTS (
                  SELECT 1 FROM producao_planejamento_semanal pp4
                  WHERE (pp4.lote_erp IS NOT NULL AND TRIM(pp4.lote_erp) = ell.lote)
                     OR pp4.id = ell.lote
              )
        "#
    } else {
        ""
    };

    let sql = format!(
        r#"
        SELECT 
            m.document_number AS lote_number,
            m.item_code,
            COALESCE(p.descricao, m.planning_descricao, m.item_code) AS descricao,
            m.quantity AS kg,
            m.date,
            m.details,
            m.planning_ordem,
            m.reator_id,
            m.planning_id,
            CASE
                WHEN m.planning_id IS NOT NULL AND (c.custom_status IS NULL OR c.custom_status IN ('Aberto', 'Pendente', 'Produzido', 'Finalizada', 'Ordem Finalizada')) THEN 'Pesagem'
                ELSE COALESCE(c.custom_status, 'Pesagem')
            END AS custom_status,
            CASE 
                WHEN m.default_category = 'Caldeira' THEN 'Caldeira'
                ELSE COALESCE(c.category, m.default_category, 'Produção')
            END AS category,
            c.updated_by,
            to_char(c.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
            c.notes,
            COALESCE(
                to_char(c.data_pesagem AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"'),
                m.data_planejada || 'T08:00:00Z',
                m.date || 'T08:00:00Z'
            ) AS data_pesagem,
            COALESCE(
                to_char(c.data_producao AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"'),
                m.data_planejada || 'T08:00:00Z',
                m.date || 'T08:00:00Z'
            ) AS data_producao,
            to_char(c.data_liberado_envase AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS data_liberado_envase,
            to_char(c.data_envase AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS data_envase,
            to_char(c.data_rotulagem AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS data_rotulagem,
            to_char(c.data_finalizada AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS data_finalizada,
            to_char(c.data_em_espera AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"') AS data_em_espera,
            COALESCE(
                to_char(c.data_previsao AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS"-03:00"'),
                m.data_planejada || 'T08:00:00Z',
                m.date || 'T08:00:00Z'
            ) AS data_previsao,
            c.motivo_espera,
            c.ficha_ordem,
            c.quantidade_envasada_parcial::float8 AS quantidade_envasada_parcial,
            c.insumo_faltante_codigo,
            c.insumo_faltante_descricao,
            c.fornecedor_terceirizado,
            c.historico_reagendamentos,
            c.quadros_ocultos,
            c.etapas_status,
            COALESCE(c.is_terceirizado, FALSE) OR EXISTS (
                SELECT 1 FROM terceirizados_solicitacoes ts 
                WHERE ts.status != 'CANCELADO' 
                AND ts.lote_number = m.document_number
            ) AS is_terceirizado,
            (lap.lote IS NOT NULL) AS liberado_envase_laudo,
            p.tipo,
            p.conteudo_valor::float8 AS conteudo_valor,
            p.conteudo_unidade
        FROM (
            SELECT 
                COALESCE(NULLIF(TRIM(pp.lote_erp), ''), pp.id) AS document_number,
                pp.id AS planning_id,
                COALESCE(sm.item_code, pp.codigo_produto) AS item_code,
                COALESCE(sm.quantity, pp.quantidade_planejada::float8) AS quantity,
                COALESCE(
                    to_char(pp.data_planejada, 'YYYY-MM-DD'),
                    SUBSTRING(sm.date FROM 1 FOR 10),
                    SUBSTRING(ell.data_lote FROM 1 FOR 10),
                    to_char(pp.created_at, 'YYYY-MM-DD')
                ) AS date,
                to_char(pp.data_planejada, 'YYYY-MM-DD') AS data_planejada,
                COALESCE(
                    sm.details || ' | Planejamento Semanal | Reator: ' || COALESCE(pp.reator_id, '') || ' | Processo: ' || COALESCE(pp.processo_termico, ''),
                    'Status: PG | ' || 
                    CASE 
                        WHEN pp.observacoes ~* '~[0-9.,]+\s*un' THEN 
                            'Unidades: ' || REPLACE(REPLACE(substring(pp.observacoes from '~([0-9.,]+)\s*un'), '.', ''), ',', '.') || ' | '
                        ELSE
                            -- sem conteúdo cadastrado (ou base): não estima unidades sem medida cadastrada
                            COALESCE('Unidades: ' || ROUND(COALESCE(sm.quantity, pp.quantidade_planejada::float8) / NULLIF(
                                CASE
                                    WHEN LOWER(TRIM(COALESCE(p_calc.tipo, ''))) = 'base' THEN 1.0
                                    WHEN p_calc.conteudo_valor IS NOT NULL AND p_calc.conteudo_valor > 0 THEN
                                        p_calc.conteudo_valor::float8 * (
                                            CASE
                                                WHEN UPPER(TRIM(COALESCE(p_calc.conteudo_unidade, ''))) IN ('KG', 'L') THEN 1.0
                                                WHEN UPPER(TRIM(COALESCE(p_calc.conteudo_unidade, ''))) IN ('G', 'GR', 'ML') THEN 0.001
                                                ELSE NULL
                                            END
                                        )
                                    ELSE NULL
                                END, 0
                            ))::text || ' | ', '')
                    END ||
                    'Planejamento Semanal | Reator: ' || COALESCE(pp.reator_id, '') || ' | Processo: ' || COALESCE(pp.processo_termico, '') || ' | Ordem: ' || COALESCE(pp.ordem_sequencia, 1)::text
                ) AS details,
                CASE 
                    WHEN pp.processo_termico IN ('caldeira', 'agua_caldeira', 'quente') OR pp.reator_id ILIKE '%caldeira%' THEN 'Caldeira'
                    ELSE 'Produção'
                END AS default_category,
                COALESCE(sm.item_descricao, pp.descricao) AS planning_descricao,
                COALESCE(pp.ordem_sequencia, 1)::int4 AS planning_ordem,
                NULLIF(TRIM(pp.reator_id), '') AS reator_id
            FROM producao_planejamento_semanal pp
            LEFT JOIN produtos p_calc ON pp.codigo_produto = p_calc.codigo
            LEFT JOIN erp_lotes_laudos ell ON (pp.lote_erp IS NOT NULL AND TRIM(pp.lote_erp) != '' AND ell.lote = TRIM(pp.lote_erp) AND (ell.product_code = pp.codigo_produto OR ell.product_code IS NULL))
            LEFT JOIN (
                SELECT sm2.document_number, sm2.item_code, sm2.quantity, sm2.date, sm2.details, p2.descricao AS item_descricao
                FROM stock_movements sm2
                LEFT JOIN produtos p2 ON sm2.item_code = p2.codigo
                WHERE sm2.item_type = 'produto' AND sm2.movement_type = 'entrada'
            ) sm ON (pp.lote_erp IS NOT NULL AND TRIM(pp.lote_erp) != '' AND sm.document_number = TRIM(pp.lote_erp) AND (sm.item_code = pp.codigo_produto OR sm.item_code IS NULL))
            WHERE (pp.ordem_status IS NULL OR pp.ordem_status != 'cancelado')

            UNION ALL

            SELECT 
                c.lote_number AS document_number,
                NULL::text AS planning_id,
                COALESCE(sm.item_code, ell.product_code, '') AS item_code,
                COALESCE(sm.quantity, ell.quantidade_kg, 0)::float8 AS quantity,
                COALESCE(SUBSTRING(sm.date FROM 1 FOR 10), SUBSTRING(ell.data_lote FROM 1 FOR 10), to_char(c.updated_at, 'YYYY-MM-DD')) AS date,
                NULL::text AS data_planejada,
                COALESCE(sm.details, 'Status: PG') AS details,
                COALESCE(c.category, 'Produção') AS default_category,
                COALESCE(sm.item_descricao, p_ell.descricao) AS planning_descricao,
                NULL::int4 AS planning_ordem,
                NULL::text AS reator_id
            FROM lote_custom_status c
            LEFT JOIN (
                SELECT sm2.document_number, sm2.item_code, sm2.quantity, sm2.date, sm2.details, p2.descricao AS item_descricao
                FROM stock_movements sm2
                LEFT JOIN produtos p2 ON sm2.item_code = p2.codigo
                WHERE sm2.item_type = 'produto' AND sm2.movement_type = 'entrada'
            ) sm ON (sm.document_number = c.lote_number)
            LEFT JOIN erp_lotes_laudos ell ON (ell.lote = c.lote_number)
            LEFT JOIN produtos p_ell ON (ell.product_code = p_ell.codigo)
            WHERE c.custom_status NOT IN ('Finalizada', 'Ordem Finalizada')
              AND (
                {}
                OR (
                -- 1. Lotes pausados / em espera (permanecem ativos nas filas)
                (c.motivo_espera IS NOT NULL AND TRIM(c.motivo_espera) != '')
                OR c.custom_status IN ('Em Espera', 'Pausado', 'Ordem Parcial')
                OR (c.etapas_status IS NOT NULL AND (c.etapas_status::text ILIKE '%"isEspera":true%' OR c.etapas_status::text ILIKE '%"isEspera": true%'))

                -- 2. Lotes liberados para envase ou com etapa em andamento/programada
                OR (c.data_liberado_envase IS NOT NULL)
                OR (c.custom_status = 'Liberado para Envase')
                OR (c.custom_status IN ('Produzido', 'Envase', 'Rotulagem', 'Pesagem', 'Produção'))
                OR EXISTS (SELECT 1 FROM programacao_envase pe WHERE pe.lote_number = c.lote_number)
                OR EXISTS (SELECT 1 FROM programacao_rotulagem pr WHERE pr.lote_number = c.lote_number)

                -- 3. Lotes adicionados manualmente para hoje ou no futuro
                OR (c.adicionado_manualmente_em IS NOT NULL AND c.adicionado_manualmente_em >= CURRENT_DATE)
                )
              )
              AND NOT EXISTS (
                  SELECT 1 FROM producao_planejamento_semanal pp2
                  WHERE (pp2.lote_erp IS NOT NULL AND TRIM(pp2.lote_erp) = c.lote_number)
                     OR pp2.id = c.lote_number
              )
            {}
        ) m
        LEFT JOIN produtos p ON m.item_code = p.codigo
        -- lotes com laudo aprovado (AP) no ERP, sem zeros à esquerda (decisão 23)
        LEFT JOIN (
            SELECT DISTINCT LTRIM(TRIM(lote), '0') AS lote
            FROM erp_lotes_laudos
            WHERE UPPER(TRIM(resultado)) = 'AP'
        ) lap ON lap.lote = LTRIM(TRIM(m.document_number), '0')
        LEFT JOIN LATERAL (
            SELECT c.*
            FROM lote_custom_status c
            WHERE c.lote_number = m.document_number
               OR (m.planning_id IS NOT NULL AND c.lote_number = m.planning_id)
            ORDER BY (CASE WHEN c.lote_number = m.document_number THEN 0 ELSE 1 END) ASC
            LIMIT 1
        ) c ON TRUE
        WHERE 1=1
        "#,
        search_open,
        search_union
    );

    let mut qb = sqlx::QueryBuilder::new(sql);

    if params.apenas_terceirizados == Some(true) {
        qb.push(" AND (COALESCE(c.is_terceirizado, FALSE) = TRUE OR c.category ILIKE '%terceir%' OR EXISTS (SELECT 1 FROM terceirizados_solicitacoes ts WHERE ts.status != 'CANCELADO' AND ts.lote_number = m.document_number))");
    }

    if let Some(ref search) = params.search {
        if !search.trim().is_empty() {
            let pattern = format!("%{}%", search.trim());
            qb.push(" AND (m.document_number ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR m.item_code ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR p.descricao ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR c.updated_by ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR c.motivo_espera ILIKE ");
            qb.push_bind(pattern);
            qb.push(")");
        }
    }

    if let Some(ref cat) = params.categoria {
        if !cat.trim().is_empty() && cat != "ALL" {
            qb.push(" AND (CASE WHEN m.default_category = 'Caldeira' THEN 'Caldeira' ELSE COALESCE(c.category, m.default_category, 'Produção') END) = ");
            qb.push_bind(cat.trim().to_string());
        }
    }

    if let Some(ref st) = params.status_nosso {
        if !st.trim().is_empty() && st != "ALL" {
            if st == "PENDENTE" {
                qb.push(" AND c.custom_status IS NULL");
            } else {
                qb.push(" AND c.custom_status = ");
                qb.push_bind(st.trim().to_string());
            }
        }
    }

    if let Some(ref start) = params.date_start {
        if !start.trim().is_empty() {
            qb.push(" AND m.date >= ");
            qb.push_bind(start.trim().to_string());
        }
    }

    if let Some(ref end) = params.date_end {
        if !end.trim().is_empty() {
            qb.push(" AND m.date <= ");
            qb.push_bind(end.trim().to_string());
        }
    }

    qb.push(" ORDER BY CASE WHEN (c.custom_status IS NOT NULL AND c.custom_status != 'Ordem Finalizada' AND c.custom_status != 'Finalizada') OR c.data_previsao IS NOT NULL THEN 0 ELSE 1 END, m.date DESC");
    let limit = params.limit.unwrap_or(2500).clamp(1, 5000);
    qb.push(format!(" LIMIT {}", limit));

    let rows = qb.build().fetch_all(pool).await
        .map_err(|e| format!("Erro ao consultar acompanhamento de produção: {e}"))?;

    // Base de produção é medida em kg (1 un = 1 kg): não tem medida unitária e nem por isso o peso é desconhecido.
    let codigos: Vec<String> = rows
        .iter()
        .filter_map(|r| r.try_get::<Option<String>, _>("item_code").ok().flatten())
        .filter(|c| !c.is_empty())
        .collect();
    let unidades_info = crate::core::regras_produto::info_unidade_por_codigo(pool, &codigos)
        .await
        .map_err(|e| format!("Erro ao identificar unidades dos produtos: {e}"))?;

    let mut items = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in rows {
        let lote_number: String = row.try_get::<Option<String>, _>("lote_number").ok().flatten().unwrap_or_default();
        let product_code: String = row.try_get::<Option<String>, _>("item_code").ok().flatten().unwrap_or_default();
        if !lote_number.is_empty() && !product_code.is_empty() && !seen.insert((lote_number.clone(), product_code.clone())) {
            continue;
        }
        let product_description: String = row.try_get::<Option<String>, _>("descricao").ok().flatten().unwrap_or_default();
        let kg: f64 = row.try_get::<Option<f64>, _>("kg").ok().flatten().unwrap_or(0.0);
        let date: String = row.try_get::<Option<String>, _>("date").ok().flatten().unwrap_or_default();
        let details: String = row.try_get::<Option<String>, _>("details").ok().flatten().unwrap_or_default();
        let mut custom_status: Option<String> = row.try_get::<Option<String>, _>("custom_status").ok().flatten();
        if let Some(ref s) = custom_status {
            if s == "Produção" {
                custom_status = Some("Produzido".to_string());
            } else if s == "Finalizada" {
                custom_status = Some("Ordem Finalizada".to_string());
            }
        }
        let category: Option<String> = row.try_get::<Option<String>, _>("category").ok().flatten();
        let updated_by: Option<String> = row.try_get::<Option<String>, _>("updated_by").ok().flatten();
        let updated_at: Option<String> = row.try_get::<Option<String>, _>("updated_at").ok().flatten();
        let notes: Option<String> = row.try_get::<Option<String>, _>("notes").ok().flatten();
        let data_pesagem: Option<String> = row.try_get::<Option<String>, _>("data_pesagem").ok().flatten();
        let data_producao: Option<String> = row.try_get::<Option<String>, _>("data_producao").ok().flatten();
        let data_liberado_envase: Option<String> = row.try_get::<Option<String>, _>("data_liberado_envase").ok().flatten();
        let data_envase: Option<String> = row.try_get::<Option<String>, _>("data_envase").ok().flatten();
        let data_rotulagem: Option<String> = row.try_get::<Option<String>, _>("data_rotulagem").ok().flatten();
        let data_finalizada: Option<String> = row.try_get::<Option<String>, _>("data_finalizada").ok().flatten();
        let data_em_espera: Option<String> = row.try_get::<Option<String>, _>("data_em_espera").ok().flatten();
        let data_previsao: Option<String> = row.try_get::<Option<String>, _>("data_previsao").ok().flatten();
        let motivo_espera: Option<String> = row.try_get::<Option<String>, _>("motivo_espera").ok().flatten();
        let is_terceirizado: bool = row.try_get::<Option<bool>, _>("is_terceirizado").ok().flatten().unwrap_or(false);
        let liberado_envase_laudo: bool = row.try_get::<Option<bool>, _>("liberado_envase_laudo").ok().flatten().unwrap_or(false);
        let ficha_ordem: Option<serde_json::Value> = row.try_get::<Option<serde_json::Value>, _>("ficha_ordem").ok().flatten();
        let quantidade_envasada_parcial: Option<f64> = row.try_get::<Option<f64>, _>("quantidade_envasada_parcial").ok().flatten();
        let insumo_faltante_codigo: Option<String> = row.try_get::<Option<String>, _>("insumo_faltante_codigo").ok().flatten();
        let insumo_faltante_descricao: Option<String> = row.try_get::<Option<String>, _>("insumo_faltante_descricao").ok().flatten();
        let fornecedor_terceirizado: Option<String> = row.try_get::<Option<String>, _>("fornecedor_terceirizado").ok().flatten();
        let historico_reagendamentos: Option<serde_json::Value> = row.try_get::<Option<serde_json::Value>, _>("historico_reagendamentos").ok().flatten();
        let quadros_ocultos: Option<serde_json::Value> = row.try_get::<Option<serde_json::Value>, _>("quadros_ocultos").ok().flatten();
        let etapas_status: Option<serde_json::Value> = row.try_get::<Option<serde_json::Value>, _>("etapas_status").ok().flatten();
        let planning_ordem: Option<i32> = row.try_get::<Option<i32>, _>("planning_ordem").ok().flatten();
        let reator_id: Option<String> = row.try_get::<Option<String>, _>("reator_id").ok().flatten()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let planning_id: Option<String> = row.try_get::<Option<String>, _>("planning_id").ok().flatten();
        let tipo: Option<String> = row.try_get::<Option<String>, _>("tipo").ok().flatten();
        let conteudo_valor: Option<f64> = row.try_get::<Option<f64>, _>("conteudo_valor").ok().flatten();
        let conteudo_unidade: Option<String> = row.try_get::<Option<String>, _>("conteudo_unidade").ok().flatten();

        // Extrai Unidades de details (se presente)
        let mut unidades: Option<f64> = None;
        let mut erp_code = if details.contains("Planejamento Semanal") || custom_status.as_deref() == Some("Pesagem") {
            "PG".to_string()
        } else {
            "EA".to_string()
        };

        for part in details.split('|') {
            let part = part.trim();
            if part.starts_with("Status:") {
                erp_code = part.trim_start_matches("Status:").trim().to_string();
            } else if part.starts_with("Unidades:") {
                if let Ok(u) = part.trim_start_matches("Unidades:").trim().parse::<f64>() {
                    if u > 0.0 {
                        unidades = Some(u);
                    }
                }
            }
        }

        if details.contains("Planejamento Semanal") && erp_code == "EA" {
            erp_code = "PG".to_string();
        }

        let erp_label = match erp_code.as_str() {
            "EA" => "Concluído (EA)".to_string(),
            "CA" => "Cancelado (CA)".to_string(),
            "PG" => "Pesagem (PG)".to_string(),
            "PP" => "Produção (PP)".to_string(),
            "PR" => "Produzido (PR)".to_string(),
            "EN" => "Envase (EN)".to_string(),
            "CF" => "Conferido (CF)".to_string(),
            _ => erp_code.clone(),
        };

        // "Unidades:" dos detalhes do ERP vale quando passa de 1; o ERP manda 1 em lotes de vários kg (ex.: 170 kg de
        // produto de 5 L), e aí as unidades saem de kg / peso unitário cadastrado em `produtos`.
        let peso_unit = unidades_info.get(&product_code).and_then(|(_, w)| *w);
        let (final_unidades, peso_desconhecido) = unidades_do_lote(unidades, kg, peso_unit);

        items.push(AcompanhamentoLoteItem {
            lote_number,
            product_code,
            product_description,
            quantity: final_unidades,
            quantity_kg: kg,
            date,
            details: Some(details),
            erp_status: erp_code,
            erp_status_label: erp_label,
            custom_status,
            category,
            updated_by,
            updated_at,
            notes,
            data_pesagem,
            data_producao,
            data_liberado_envase,
            data_envase,
            data_rotulagem,
            data_finalizada,
            data_em_espera,
            data_previsao,
            motivo_espera,
            is_terceirizado,
            liberado_envase_laudo,
            ficha_ordem,
            quantidade_envasada_parcial,
            insumo_faltante_codigo,
            insumo_faltante_descricao,
            fornecedor_terceirizado,
            historico_reagendamentos,
            quadros_ocultos,
            etapas_status,
            planning_ordem,
            reator_id,
            planning_id,
            etapas_efetivas: Default::default(),
            peso_desconhecido,
            tipo,
            conteudo_valor,
            conteudo_unidade,
        });
    }

    let (hoje, hora) = super::etapas_efetivas::agora_sp();
    for item in items.iter_mut() {
        item.etapas_efetivas = super::etapas_efetivas::calcular(item, &hoje, hora);
    }

    Ok(items)
}

use crate::core::regras_produto::unidades_do_lote;
type Tx<'a> = Transaction<'a, Postgres>;

fn normalizar_status(s: &str) -> String {
    match s.trim() {
        "Produção" => "Produzido".to_string(),
        "Finalizada" => "Ordem Finalizada".to_string(),
        outro => outro.to_string(),
    }
}

/// Registra uma transição no histórico do lote. Falha aqui desfaz a gravação inteira (não se ignora mais o erro).
async fn gravar_historico(
    tx: &mut Tx<'_>,
    lote: &str,
    status: &str,
    category: Option<&str>,
    autor: Option<&str>,
    notes: Option<&str>,
) -> Result<(), ErroApi> {
    sqlx::query(
        r#"
        INSERT INTO lote_status_history (lote_number, status, category, changed_by, changed_at, notes)
        VALUES ($1, $2, $3, $4, NOW(), $5)
        "#,
    )
    .bind(lote)
    .bind(status)
    .bind(category)
    .bind(autor)
    .bind(notes)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Grava o status do lote. Campos ausentes preservam o que já está gravado (`category`, `motivoEspera`, insumo
/// faltante); `null` explícito limpa. Escreve o histórico (com o status anterior) na mesma transação.
pub async fn upsert_status_tx(tx: &mut Tx<'_>, payload: &SaveLoteCustomStatusPayload) -> Result<(), ErroApi> {
    if payload.lote_number.trim().is_empty() {
        return Err(ErroApi::invalido("Informe o lote."));
    }
    let is_terceirizado_val = payload.is_terceirizado.unwrap_or(false);

    let anterior: Option<String> = sqlx::query_scalar(
        "SELECT custom_status FROM lote_custom_status WHERE lote_number = $1 FOR UPDATE",
    )
    .bind(&payload.lote_number)
    .fetch_optional(&mut **tx)
    .await?;
    let mut normalized_status = normalizar_status(&payload.custom_status);
    if normalized_status.is_empty() {
        normalized_status = anterior.clone().unwrap_or_else(|| "Aberto".to_string());
    }

    let category_efetiva: Option<String> = sqlx::query_scalar(
        r#"
        INSERT INTO lote_custom_status (
            lote_number, custom_status, category, updated_by, updated_at, notes,
            data_pesagem, data_producao, data_liberado_envase, data_envase, data_rotulagem, data_finalizada, data_em_espera,
            motivo_espera, is_terceirizado, ficha_ordem, quantidade_envasada_parcial,
            insumo_faltante_codigo, insumo_faltante_descricao, fornecedor_terceirizado
        )
        VALUES (
            $1, $2, $3, $4, NOW(), $5,
            CASE WHEN $2 IN ('Pesagem', 'Produção', 'Produzido', 'Liberado para Envase', 'Envase', 'Rotulagem') THEN NOW() ELSE NULL END,
            CASE WHEN $2 IN ('Produção', 'Produzido') THEN NOW() ELSE NULL END,
            CASE WHEN $2 = 'Liberado para Envase' THEN NOW() ELSE NULL END,
            CASE WHEN $2 IN ('Envase', 'Ordem Parcial') THEN NOW() ELSE NULL END,
            CASE WHEN $2 = 'Rotulagem' THEN NOW() ELSE NULL END,
            CASE WHEN $2 IN ('Finalizada', 'Ordem Finalizada') THEN NOW() ELSE NULL END,
            CASE WHEN $6 IS NOT NULL THEN NOW() ELSE NULL END,
            $6, $7, $8, $9,
            $10, $11, $12
        )
        ON CONFLICT (lote_number) DO UPDATE SET
            custom_status = EXCLUDED.custom_status,
            category = CASE WHEN $13 THEN EXCLUDED.category ELSE lote_custom_status.category END,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW(),
            notes = COALESCE(EXCLUDED.notes, lote_custom_status.notes),
            data_pesagem = CASE WHEN EXCLUDED.custom_status IN ('Pesagem', 'Produção', 'Produzido', 'Liberado para Envase', 'Envase', 'Rotulagem') THEN COALESCE(lote_custom_status.data_pesagem, NOW()) ELSE lote_custom_status.data_pesagem END,
            data_producao = CASE WHEN EXCLUDED.custom_status IN ('Produção', 'Produzido') THEN COALESCE(lote_custom_status.data_producao, NOW()) ELSE lote_custom_status.data_producao END,
            data_liberado_envase = CASE WHEN EXCLUDED.custom_status = 'Liberado para Envase' THEN COALESCE(lote_custom_status.data_liberado_envase, NOW()) ELSE lote_custom_status.data_liberado_envase END,
            data_envase = CASE WHEN EXCLUDED.custom_status IN ('Envase', 'Ordem Parcial') THEN COALESCE(lote_custom_status.data_envase, NOW()) ELSE lote_custom_status.data_envase END,
            data_rotulagem = CASE WHEN EXCLUDED.custom_status = 'Rotulagem' THEN COALESCE(lote_custom_status.data_rotulagem, NOW()) ELSE lote_custom_status.data_rotulagem END,
            data_finalizada = CASE WHEN EXCLUDED.custom_status IN ('Finalizada', 'Ordem Finalizada') THEN COALESCE(lote_custom_status.data_finalizada, NOW()) ELSE lote_custom_status.data_finalizada END,
            data_em_espera = CASE WHEN $14
                THEN (CASE WHEN EXCLUDED.motivo_espera IS NOT NULL THEN COALESCE(lote_custom_status.data_em_espera, NOW()) ELSE NULL END)
                ELSE lote_custom_status.data_em_espera END,
            motivo_espera = CASE WHEN $14 THEN EXCLUDED.motivo_espera ELSE lote_custom_status.motivo_espera END,
            is_terceirizado = CASE WHEN $7 THEN TRUE ELSE lote_custom_status.is_terceirizado END,
            ficha_ordem = COALESCE(EXCLUDED.ficha_ordem, lote_custom_status.ficha_ordem),
            quantidade_envasada_parcial = COALESCE(EXCLUDED.quantidade_envasada_parcial, lote_custom_status.quantidade_envasada_parcial),
            insumo_faltante_codigo = CASE WHEN $15 THEN EXCLUDED.insumo_faltante_codigo ELSE lote_custom_status.insumo_faltante_codigo END,
            insumo_faltante_descricao = CASE WHEN $16 THEN EXCLUDED.insumo_faltante_descricao ELSE lote_custom_status.insumo_faltante_descricao END,
            fornecedor_terceirizado = COALESCE(EXCLUDED.fornecedor_terceirizado, lote_custom_status.fornecedor_terceirizado)
        RETURNING category
        "#
    )
    .bind(&payload.lote_number)
    .bind(&normalized_status)
    .bind(valor_novo(&payload.category))
    .bind(&payload.updated_by)
    .bind(&payload.notes)
    .bind(valor_novo(&payload.motivo_espera))
    .bind(is_terceirizado_val)
    .bind(&payload.ficha_ordem)
    .bind(payload.quantidade_envasada_parcial)
    .bind(valor_novo(&payload.insumo_faltante_codigo))
    .bind(valor_novo(&payload.insumo_faltante_descricao))
    .bind(&payload.fornecedor_terceirizado)
    .bind(payload.category.is_some())
    .bind(payload.motivo_espera.is_some())
    .bind(payload.insumo_faltante_codigo.is_some())
    .bind(payload.insumo_faltante_descricao.is_some())
    .fetch_one(&mut **tx)
    .await?;

    if normalized_status == "Ordem Finalizada" {
        // Finalizar o lote tira das duas programações, na mesma transação do status.
        for tabela in ["programacao_envase", "programacao_rotulagem"] {
            sqlx::query(&format!("DELETE FROM {tabela} WHERE lote_number = $1"))
                .bind(&payload.lote_number)
                .execute(&mut **tx)
                .await?;
        }
    }

    // Histórico de transições, com o status anterior
    let mut partes: Vec<String> = Vec::new();
    if let Some(ref a) = anterior {
        partes.push(format!("Anterior: {a}"));
    }
    if let Some(n) = valor_novo(&payload.motivo_espera).or_else(|| payload.notes.clone()) {
        partes.push(n);
    }
    let history_notes = if partes.is_empty() { None } else { Some(partes.join(" | ")) };
    gravar_historico(
        tx,
        &payload.lote_number,
        &normalized_status,
        category_efetiva.as_deref(),
        payload.updated_by.as_deref(),
        history_notes.as_deref(),
    )
    .await?;

    let motivo_evt = valor_novo(&payload.motivo_espera);
    let insumo_evt = valor_novo(&payload.insumo_faltante_codigo);
    let detalhe_evt = valor_novo(&payload.insumo_faltante_descricao).or_else(|| payload.notes.clone());
    let etapa_evt = super::eventos::inferir_etapa_de_status(&normalized_status);
    let acao_evt = super::eventos::mapear_evento_etapa(&normalized_status, motivo_evt.is_some());
    let _ = super::eventos::registrar_evento_conn(
        &mut **tx,
        &super::eventos::EventoEtapaInput {
            lote_number: &payload.lote_number,
            codigo_produto: None,
            etapa: etapa_evt,
            evento: acao_evt,
            motivo_codigo: motivo_evt.as_deref().or(insumo_evt.as_deref()),
            detalhe: detalhe_evt.as_deref(),
            operador: payload.updated_by.as_deref(),
        },
    )
    .await;

    Ok(())
}

pub async fn upsert_status(pool: &PgPool, payload: &SaveLoteCustomStatusPayload) -> Result<(), ErroApi> {
    let mut tx = pool.begin().await?;
    upsert_status_tx(&mut tx, payload).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn save_ficha_ordem(
    pool: &PgPool,
    payload: &SaveFichaOrdemPayload,
) -> Result<(), ErroApi> {
    if payload.lote_number.trim().is_empty() {
        return Err(ErroApi::invalido("Informe o lote."));
    }
    let normalized_status = payload.custom_status.as_deref().map(normalizar_status).filter(|s| !s.is_empty());

    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO lote_custom_status (
            lote_number, custom_status, updated_by, updated_at,
            ficha_ordem, quantidade_envasada_parcial,
            data_finalizada, data_envase
        )
        VALUES (
            $1, COALESCE($2, 'Pendente'), $3, NOW(),
            $4, $5,
            CASE WHEN $2 IN ('Finalizada', 'Ordem Finalizada') THEN NOW() ELSE NULL END,
            CASE WHEN $2 IN ('Envase', 'Ordem Parcial') THEN NOW() ELSE NULL END
        )
        ON CONFLICT (lote_number) DO UPDATE SET
            ficha_ordem = EXCLUDED.ficha_ordem,
            quantidade_envasada_parcial = COALESCE(EXCLUDED.quantidade_envasada_parcial, lote_custom_status.quantidade_envasada_parcial),
            updated_by = COALESCE(EXCLUDED.updated_by, lote_custom_status.updated_by),
            updated_at = NOW(),
            custom_status = CASE 
                WHEN EXCLUDED.custom_status IS NOT NULL AND EXCLUDED.custom_status != 'Pendente' THEN EXCLUDED.custom_status 
                ELSE lote_custom_status.custom_status 
            END,
            data_finalizada = CASE 
                WHEN EXCLUDED.custom_status IN ('Finalizada', 'Ordem Finalizada') THEN COALESCE(lote_custom_status.data_finalizada, NOW()) 
                ELSE lote_custom_status.data_finalizada 
            END,
            data_envase = CASE 
                WHEN EXCLUDED.custom_status IN ('Envase', 'Ordem Parcial') THEN COALESCE(lote_custom_status.data_envase, NOW()) 
                ELSE lote_custom_status.data_envase 
            END
        "#
    )
    .bind(&payload.lote_number)
    .bind(&normalized_status)
    .bind(&payload.updated_by)
    .bind(&payload.ficha_ordem)
    .bind(payload.quantidade_envasada_parcial)
    .execute(&mut *tx)
    .await?;

    if let Some(ref st) = normalized_status {
        gravar_historico(
            &mut tx,
            &payload.lote_number,
            st,
            Some("Ficha da Ordem"),
            payload.updated_by.as_deref(),
            Some("Apontamento via Ficha da Ordem"),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Aplica o mesmo status a vários lotes, tudo ou nada. Só para status preenchido; o reset (apagar a linha do lote)
/// é `apagar_status_lotes`, em 2 passos.
pub async fn save_batch_lote_custom_status(
    pool: &PgPool,
    payload: &super::models::BatchLoteCustomStatusPayload,
) -> Result<usize, ErroApi> {
    let Some(ref new_status) = payload.custom_status else { return Ok(0) };
    let mut tx = pool.begin().await?;
    let mut feitos = 0usize;
    for lote in &payload.lote_numbers {
        let single_payload = SaveLoteCustomStatusPayload {
            lote_number: lote.clone(),
            custom_status: new_status.clone(),
            category: payload.category.clone(),
            updated_by: payload.updated_by.clone(),
            notes: payload.notes.clone(),
            motivo_espera: payload.motivo_espera.clone(),
            is_terceirizado: None,
            ficha_ordem: None,
            quantidade_envasada_parcial: None,
            insumo_faltante_codigo: None,
            insumo_faltante_descricao: None,
            fornecedor_terceirizado: None,
            etapas_status: None,
        };
        upsert_status_tx(&mut tx, &single_payload).await?;
        feitos += 1;
    }
    tx.commit().await?;
    Ok(feitos)
}

/// O que será (ou foi) apagado ao redefinir o status de um lote.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusApagado {
    pub lote_number: String,
    pub status_anterior: String,
    pub category: Option<String>,
    pub motivo_espera: Option<String>,
    /// Cópia completa da linha apagada (vai para a auditoria).
    pub copia: Option<serde_json::Value>,
}

/// Apaga a linha inteira do lote em `lote_custom_status` (volta ao status padrão), registrando antes no histórico
/// o status que existia. `None` = o lote não tinha linha.
async fn apagar_status_tx(tx: &mut Tx<'_>, lote: &str, autor: &str) -> Result<Option<StatusApagado>, ErroApi> {
    let row = sqlx::query(
        "SELECT custom_status, category, motivo_espera, to_jsonb(lote_custom_status) AS copia FROM lote_custom_status WHERE lote_number = $1 FOR UPDATE",
    )
    .bind(lote)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(row) = row else { return Ok(None) };
    let apagado = StatusApagado {
        copia: row.try_get::<Option<serde_json::Value>, _>("copia").ok().flatten(),
        lote_number: lote.to_string(),
        status_anterior: row.try_get::<Option<String>, _>("custom_status").ok().flatten().unwrap_or_default(),
        category: row.try_get::<Option<String>, _>("category").ok().flatten(),
        motivo_espera: row.try_get::<Option<String>, _>("motivo_espera").ok().flatten(),
    };
    gravar_historico(
        tx,
        lote,
        "Status Removido",
        apagado.category.as_deref(),
        Some(autor),
        Some(&format!("Anterior: {}. Lote redefinido para o status padrão.", apagado.status_anterior)),
    )
    .await?;
    sqlx::query("DELETE FROM lote_custom_status WHERE lote_number = $1")
        .bind(lote)
        .execute(&mut **tx)
        .await?;
    Ok(Some(apagado))
}

/// Redefine o status de um ou mais lotes (apaga a linha). Escrita em 2 passos: sem `confirmar` só devolve o que
/// seria apagado; com `confirmar` apaga, grava o histórico e a auditoria.
pub async fn apagar_status_lotes(
    pool: &PgPool,
    lotes: &[String],
    motivo: Option<&str>,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<Vec<StatusApagado>>, ErroApi> {
    let motivo = crate::core::acao::exigir_motivo(confirmar, motivo, "o status do lote")?;
    let mut unicos: Vec<String> = Vec::new();
    for l in lotes {
        if !l.trim().is_empty() && !unicos.contains(l) {
            unicos.push(l.clone());
        }
    }
    if unicos.is_empty() {
        return Err(ErroApi::invalido("Informe ao menos um lote."));
    }
    let autor_tx = autor.to_string();
    let lista = unicos.clone();
    let resposta = executar_em_2_passos(pool, "redefinir_status_lote", confirmar, move |tx| {
        Box::pin(async move {
            let mut apagados = Vec::new();
            for l in &lista {
                if let Some(a) = apagar_status_tx(tx, l, &autor_tx).await? {
                    apagados.push(a);
                }
            }
            Ok(apagados)
        })
    })
    .await?;
    if confirmar && !resposta.resultado.is_empty() {
        crate::modules::producao::auditoria::registrar(
            pool,
            autor,
            "redefinir_status_lote",
            &unicos.join(","),
            serde_json::json!({ "motivo": motivo, "apagados": resposta.resultado }),
        )
        .await;
    }
    Ok(resposta)
}

const ETAPAS_VALIDAS: [&str; 4] = ["pesagem", "producao", "envase", "rotulagem"];

/// Fuso fixo da fábrica (Brasil sem horário de verão): data/hora sem fuso é lida como America/Sao_Paulo.
fn fuso_sp() -> chrono::FixedOffset {
    chrono::FixedOffset::west_opt(3 * 3600).expect("fuso")
}

/// Data/hora de agendamento da etapa → RFC 3339. `AAAA-MM-DD` vira 08:00; sem fuso vira America/Sao_Paulo.
fn normalizar_data_agendada(d: &str) -> Result<String, ErroApi> {
    use chrono::TimeZone;
    let t = d.trim();
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(t) {
        return Ok(dt.to_rfc3339());
    }
    if let Ok(dia) = chrono::NaiveDate::parse_from_str(t, "%Y-%m-%d") {
        let ndt = dia.and_hms_opt(8, 0, 0).expect("hora");
        return Ok(fuso_sp().from_local_datetime(&ndt).single().expect("fuso fixo").to_rfc3339());
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"] {
        if let Ok(ndt) = chrono::NaiveDateTime::parse_from_str(t, fmt) {
            return Ok(fuso_sp().from_local_datetime(&ndt).single().expect("fuso fixo").to_rfc3339());
        }
    }
    Err(ErroApi::regra(format!("Data de agendamento inválida: \"{t}\". Use AAAA-MM-DD ou AAAA-MM-DDTHH:MM.")))
}

pub async fn save_lote_etapa_status(
    pool: &PgPool,
    payload: &SaveLoteEtapaStatusPayload,
    lote_number: &str,
) -> Result<(), ErroApi> {
    let etapa = payload.etapa.trim().to_lowercase();
    if !ETAPAS_VALIDAS.contains(&etapa.as_str()) {
        return Err(ErroApi::regra(format!(
            "Etapa inválida: \"{}\". Use: {}.",
            payload.etapa.trim(),
            ETAPAS_VALIDAS.join(", ")
        )));
    }
    let status = payload.status.trim().to_string();
    if status.is_empty() {
        return Err(ErroApi::regra("Informe o status da etapa."));
    }
    let dt_agendada_str: Option<String> = match payload.data_agendada.as_deref().map(str::trim) {
        Some(d) if !d.is_empty() => Some(normalizar_data_agendada(d)?),
        _ => None,
    };
    let motivo = payload.motivo_espera.clone();
    let insumo_cod = payload.insumo_faltante_codigo.clone();
    let insumo_desc = payload.insumo_faltante_descricao.clone();
    let updated_by = payload.updated_by.clone().unwrap_or_else(|| "Operador".to_string());
    let now_iso = chrono::Utc::now().to_rfc3339();

    let etapa_obj = serde_json::json!({
        "status": status,
        "motivoEspera": motivo,
        "insumoFaltanteCodigo": insumo_cod,
        "insumoFaltanteDescricao": insumo_desc,
        "updatedBy": updated_by,
        "updatedAt": now_iso
    });

    let patch = serde_json::json!({
        etapa.clone(): etapa_obj
    });

    sqlx::query(
        r#"
        INSERT INTO lote_custom_status (
            lote_number, custom_status, etapas_status, updated_by, updated_at,
            data_pesagem, data_producao, data_rotulagem, data_envase
        ) VALUES (
            $1, 'Pendente', $2, $3, NOW(),
            CASE 
                WHEN $4 = 'pesagem' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'pesagem' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN NOW() 
                ELSE NULL 
            END,
            CASE 
                WHEN $4 = 'producao' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'producao' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN NOW() 
                ELSE NULL 
            END,
            CASE 
                WHEN $4 = 'rotulagem' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'rotulagem' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN NOW() 
                ELSE NULL 
            END,
            CASE 
                WHEN $4 = 'envase' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'envase' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN NOW() 
                ELSE NULL 
            END
        )
        ON CONFLICT (lote_number) DO UPDATE SET
            etapas_status = COALESCE(lote_custom_status.etapas_status, '{}'::jsonb) || $2,
            updated_by = EXCLUDED.updated_by,
            updated_at = NOW(),
            data_pesagem = CASE 
                WHEN $4 = 'pesagem' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'pesagem' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN COALESCE(lote_custom_status.data_pesagem, NOW()) 
                ELSE lote_custom_status.data_pesagem 
            END,
            data_producao = CASE 
                WHEN $4 = 'producao' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'producao' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN COALESCE(lote_custom_status.data_producao, NOW()) 
                ELSE lote_custom_status.data_producao 
            END,
            data_rotulagem = CASE 
                WHEN $4 = 'rotulagem' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'rotulagem' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN COALESCE(lote_custom_status.data_rotulagem, NOW()) 
                ELSE lote_custom_status.data_rotulagem 
            END,
            data_envase = CASE 
                WHEN $4 = 'envase' AND $6::text IS NOT NULL THEN ($6 || '')::timestamptz
                WHEN $4 = 'envase' AND ($5 = 'concluido' OR $5 = 'Concluído') THEN COALESCE(lote_custom_status.data_envase, NOW()) 
                ELSE lote_custom_status.data_envase 
            END,
            quadros_ocultos = CASE
                WHEN ($5 = 'ativo' OR $5 = 'concluido' OR $5 = 'Concluído' OR $5 = 'fila') AND lote_custom_status.quadros_ocultos IS NOT NULL
                THEN (
                    SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
                    FROM jsonb_array_elements_text(lote_custom_status.quadros_ocultos) AS elem
                    WHERE elem <> $4
                )
                ELSE lote_custom_status.quadros_ocultos
            END
        "#
    )
    .bind(lote_number)
    .bind(&patch)
    .bind(&updated_by)
    .bind(&etapa)
    .bind(&status)
    .bind(&dt_agendada_str)
    .execute(pool)
    .await?;

    let acao_evt = super::eventos::mapear_evento_etapa(&status, motivo.is_some());
    super::eventos::registrar_evento_pool(
        pool,
        &super::eventos::EventoEtapaInput {
            lote_number,
            codigo_produto: None,
            etapa: &etapa,
            evento: acao_evt,
            motivo_codigo: motivo.as_deref().or(insumo_cod.as_deref()),
            detalhe: insumo_desc.as_deref(),
            operador: Some(&updated_by),
        },
    )
    .await;

    Ok(())
}

/// Interpreta uma data/hora enviada pela tela. Sem fuso, vale como UTC (comportamento antigo); só a data vira 12:00.
fn parse_data(campo: &str, s: &str) -> Result<chrono::DateTime<chrono::Utc>, ErroApi> {
    let trimmed = s.trim();
    chrono::DateTime::parse_from_rfc3339(trimmed)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .or_else(|_| chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S").map(|ndt| ndt.and_utc()))
        .or_else(|_| chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M").map(|ndt| ndt.and_utc()))
        .or_else(|_| {
            chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map(|d| d.and_hms_opt(12, 0, 0).unwrap().and_utc())
        })
        .map_err(|_| ErroApi::regra(format!("Data inválida em {campo}: \"{trimmed}\".")))
}

/// `(enviado, valor)`: ausente = (false, None) preserva; `null` ou vazio = (true, None) limpa; texto = (true, Some).
fn data_campo(campo: &str, c: &Campo<String>) -> Result<(bool, Option<chrono::DateTime<chrono::Utc>>), ErroApi> {
    match c {
        None => Ok((false, None)),
        Some(None) => Ok((true, None)),
        Some(Some(s)) if s.trim().is_empty() => Ok((true, None)),
        Some(Some(s)) => Ok((true, Some(parse_data(campo, s)?))),
    }
}

/// Data de previsão atual do lote (ou a data do ERP) para detectar reagendamento.
async fn previsao_anterior(tx: &mut Tx<'_>, lote: &str) -> Result<Option<String>, ErroApi> {
    let atual: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT data_previsao FROM lote_custom_status WHERE lote_number = $1")
            .bind(lote)
            .fetch_optional(&mut **tx)
            .await?
            .flatten();
    if let Some(cp) = atual {
        return Ok(Some(cp.format("%Y-%m-%d").to_string()));
    }
    let erp_dt: Option<String> = sqlx::query_scalar(
        "SELECT date::text FROM stock_movements WHERE document_number = $1 AND item_type = 'produto' AND movement_type = 'entrada' LIMIT 1",
    )
    .bind(lote)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(erp_dt.map(|d| d.chars().take(10).collect::<String>()))
}

/// Entrada do histórico de reagendamentos (adiamento/antecipação), se a data mudou.
fn entrada_reagendamento(
    antiga: Option<&str>,
    nova: chrono::DateTime<chrono::Utc>,
    agora: chrono::DateTime<chrono::Utc>,
    autor: &str,
) -> Option<serde_json::Value> {
    let old_str = antiga?;
    let new_date_str = nova.format("%Y-%m-%d").to_string();
    if old_str == new_date_str {
        return None;
    }
    let is_adiamento = new_date_str.as_str() > old_str;
    let motivo = if is_adiamento {
        format!("Adiado de {} para {}", old_str, new_date_str)
    } else {
        format!("Antecipado de {} para {}", old_str, new_date_str)
    };
    Some(serde_json::json!([{
        "dataAnterior": old_str,
        "novaData": new_date_str,
        "motivo": motivo,
        "tipo": if is_adiamento { "adiamento" } else { "antecipacao" },
        "etapa": "pcp",
        "alteradoEm": agora.to_rfc3339(),
        "alteradoPor": autor
    }]))
}

pub async fn save_lote_previsao(
    pool: &PgPool,
    lote_number: &str,
    data_previsao: Option<&str>,
    updated_by: Option<&str>,
    fornecedor_terceirizado: Option<&str>,
) -> Result<(), ErroApi> {
    let now = chrono::Utc::now();
    let prev_dt = match data_previsao.map(str::trim) {
        Some(d) if !d.is_empty() => Some(parse_data("previsão", d)?),
        _ => None,
    };

    let mut tx = pool.begin().await?;
    let new_entry_json = match prev_dt {
        Some(new_dt) => {
            let antiga = previsao_anterior(&mut tx, lote_number).await?;
            entrada_reagendamento(antiga.as_deref(), new_dt, now, updated_by.unwrap_or("Operador"))
        }
        None => None,
    };

    sqlx::query(
        r#"
        INSERT INTO lote_custom_status (
            lote_number, custom_status, data_previsao, updated_by, updated_at, fornecedor_terceirizado,
            historico_reagendamentos
        )
        VALUES ($1, 'Aberto', $2, $3, $4, $5, COALESCE($6, '[]'::jsonb))
        ON CONFLICT (lote_number) DO UPDATE SET
            data_previsao = EXCLUDED.data_previsao,
            updated_by = COALESCE(EXCLUDED.updated_by, lote_custom_status.updated_by),
            updated_at = EXCLUDED.updated_at,
            fornecedor_terceirizado = COALESCE(EXCLUDED.fornecedor_terceirizado, lote_custom_status.fornecedor_terceirizado),
            historico_reagendamentos = CASE 
                WHEN $6 IS NOT NULL THEN COALESCE(lote_custom_status.historico_reagendamentos, '[]'::jsonb) || $6
                ELSE COALESCE(lote_custom_status.historico_reagendamentos, '[]'::jsonb)
            END
        "#
    )
    .bind(lote_number)
    .bind(prev_dt)
    .bind(updated_by)
    .bind(now)
    .bind(fornecedor_terceirizado)
    .bind(new_entry_json)
    .execute(&mut *tx)
    .await?;

    let note_text = match prev_dt {
        Some(dt) => format!("Previsão de produção definida/alterada para {}", dt.format("%d/%m/%Y")),
        None => "Previsão de produção atualizada".to_string(),
    };
    gravar_historico(&mut tx, lote_number, "Previsão Alterada", None, updated_by, Some(&note_text)).await?;
    tx.commit().await?;
    Ok(())
}

/// Ajuste manual das datas das etapas. Só os campos enviados mudam: ausente preserva; `null` (ou vazio) limpa.
pub async fn save_lote_timestamps(
    pool: &PgPool,
    payload: &SaveLoteTimestampsPayload,
) -> Result<(), ErroApi> {
    if payload.lote_number.trim().is_empty() {
        return Err(ErroApi::invalido("Informe o lote."));
    }
    let now = chrono::Utc::now();
    let (set_pesagem, dt_pesagem) = data_campo("dataPesagem", &payload.data_pesagem)?;
    let (set_producao, dt_producao) = data_campo("dataProducao", &payload.data_producao)?;
    let (set_lib, dt_lib_envase) = data_campo("dataLiberadoEnvase", &payload.data_liberado_envase)?;
    let (set_envase, dt_envase) = data_campo("dataEnvase", &payload.data_envase)?;
    let (set_rotulagem, dt_rotulagem) = data_campo("dataRotulagem", &payload.data_rotulagem)?;
    let (set_finalizada, dt_finalizada) = data_campo("dataFinalizada", &payload.data_finalizada)?;
    let (set_previsao, dt_previsao) = data_campo("dataPrevisao", &payload.data_previsao)?;

    let enviados: Vec<&str> = [
        (set_pesagem, "pesagem"),
        (set_producao, "produção"),
        (set_lib, "liberado p/ envase"),
        (set_envase, "envase"),
        (set_rotulagem, "rotulagem"),
        (set_finalizada, "finalizada"),
        (set_previsao, "previsão"),
    ]
    .iter()
    .filter(|(on, _)| *on)
    .map(|(_, n)| *n)
    .collect();
    if enviados.is_empty() {
        return Err(ErroApi::regra("Informe ao menos uma data para ajustar."));
    }

    let autor = payload.updated_by.as_deref().unwrap_or("Operador");
    let mut tx = pool.begin().await?;
    let new_entry_json = match (set_previsao, dt_previsao) {
        (true, Some(new_dt)) => {
            let antiga = previsao_anterior(&mut tx, &payload.lote_number).await?;
            entrada_reagendamento(antiga.as_deref(), new_dt, now, autor)
        }
        _ => None,
    };

    sqlx::query(
        r#"
        INSERT INTO lote_custom_status (
            lote_number, custom_status, updated_by, updated_at,
            data_pesagem, data_producao, data_liberado_envase, data_envase, data_rotulagem, data_finalizada, data_previsao,
            historico_reagendamentos
        )
        VALUES ($1, 'Aberto', $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11, '[]'::jsonb))
        ON CONFLICT (lote_number) DO UPDATE SET
            data_pesagem = CASE WHEN $12 THEN EXCLUDED.data_pesagem ELSE lote_custom_status.data_pesagem END,
            data_producao = CASE WHEN $13 THEN EXCLUDED.data_producao ELSE lote_custom_status.data_producao END,
            data_liberado_envase = CASE WHEN $14 THEN EXCLUDED.data_liberado_envase ELSE lote_custom_status.data_liberado_envase END,
            data_envase = CASE WHEN $15 THEN EXCLUDED.data_envase ELSE lote_custom_status.data_envase END,
            data_rotulagem = CASE WHEN $16 THEN EXCLUDED.data_rotulagem ELSE lote_custom_status.data_rotulagem END,
            data_finalizada = CASE WHEN $17 THEN EXCLUDED.data_finalizada ELSE lote_custom_status.data_finalizada END,
            data_previsao = CASE WHEN $18 THEN EXCLUDED.data_previsao ELSE lote_custom_status.data_previsao END,
            updated_by = COALESCE(EXCLUDED.updated_by, lote_custom_status.updated_by),
            updated_at = EXCLUDED.updated_at,
            historico_reagendamentos = CASE 
                WHEN $11 IS NOT NULL THEN COALESCE(lote_custom_status.historico_reagendamentos, '[]'::jsonb) || $11
                ELSE COALESCE(lote_custom_status.historico_reagendamentos, '[]'::jsonb)
            END
        "#
    )
    .bind(&payload.lote_number)
    .bind(&payload.updated_by)
    .bind(now)
    .bind(dt_pesagem)
    .bind(dt_producao)
    .bind(dt_lib_envase)
    .bind(dt_envase)
    .bind(dt_rotulagem)
    .bind(dt_finalizada)
    .bind(dt_previsao)
    .bind(new_entry_json)
    .bind(set_pesagem)
    .bind(set_producao)
    .bind(set_lib)
    .bind(set_envase)
    .bind(set_rotulagem)
    .bind(set_finalizada)
    .bind(set_previsao)
    .execute(&mut *tx)
    .await?;

    gravar_historico(
        &mut tx,
        &payload.lote_number,
        "Datas Ajustadas",
        None,
        payload.updated_by.as_deref(),
        Some(&format!("Ajuste manual de datas e horários das etapas ({})", enviados.join(", "))),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn get_lote_history(
    pool: &PgPool,
    lote_number: &str,
) -> Result<Vec<StatusHistoryEntry>, String> {
    let rows = sqlx::query(
        r#"
        SELECT id, lote_number, status, category, changed_by,
               to_char(changed_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS changed_at,
               notes
        FROM lote_status_history
        WHERE lote_number = $1
        ORDER BY changed_at DESC, id DESC
        "#
    )
    .bind(lote_number)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao buscar histórico: {e}"))?;

    let mut list = Vec::new();
    for row in rows {
        list.push(StatusHistoryEntry {
            id: row.try_get::<i64, _>("id").unwrap_or(0),
            lote_number: row.try_get::<Option<String>, _>("lote_number").ok().flatten().unwrap_or_default(),
            status: row.try_get::<Option<String>, _>("status").ok().flatten().unwrap_or_default(),
            category: row.try_get::<Option<String>, _>("category").ok().flatten(),
            changed_by: row.try_get::<Option<String>, _>("changed_by").ok().flatten(),
            changed_at: row.try_get::<Option<String>, _>("changed_at").ok().flatten().unwrap_or_default(),
            notes: row.try_get::<Option<String>, _>("notes").ok().flatten(),
        });
    }
    Ok(list)
}

// -------------------------------------------------------------
// Terceirizados: Solicitações
// -------------------------------------------------------------

/// Ciclo de status da solicitação (a regra mora aqui; a tela só mostra).
/// `CANCELADO` vale a partir de qualquer um, menos `FINALIZADO` e `CANCELADO`.
pub const STATUS_TERCEIRIZADO: [&str; 7] =
    ["SOLICITADO", "APROVADO", "VINCULADO", "EM_FABRICACAO", "ENTREGUE", "FINALIZADO", "CANCELADO"];

/// Dá para ir de `de` para `para`? Só o passo seguinte do ciclo, ou cancelar.
pub fn transicao_permitida(de: &str, para: &str) -> bool {
    let pos = |s: &str| STATUS_TERCEIRIZADO[..6].iter().position(|x| *x == s);
    if para == "CANCELADO" {
        return pos(de).is_some() && de != "FINALIZADO";
    }
    match (pos(de), pos(para)) {
        (Some(a), Some(b)) => b == a + 1,
        _ => false,
    }
}

/// Já saiu da fase de aprovação/vínculo: aprovar, vincular e desvincular são recusados.
fn status_travado(s: &str) -> bool {
    matches!(s, "EM_FABRICACAO" | "ENTREGUE" | "FINALIZADO" | "CANCELADO")
}

fn rotulo_status(s: &str) -> &str {
    match s {
        "SOLICITADO" => "solicitada",
        "APROVADO" => "aprovada",
        "VINCULADO" => "vinculada a um lote",
        "EM_FABRICACAO" => "em fabricação externa",
        "ENTREGUE" => "entregue",
        "FINALIZADO" => "finalizada",
        "CANCELADO" => "cancelada",
        outro => outro,
    }
}

fn recusar_se_travada(status: &str, o_que: &str) -> Result<(), ErroApi> {
    if status_travado(status) {
        Err(ErroApi::conflito(format!(
            "Não é possível {o_que}: a solicitação está {}.",
            rotulo_status(status)
        )))
    } else {
        Ok(())
    }
}

const SQL_SOLICITACOES: &str = r#"
        SELECT 
            s.id,
            s.product_code,
            COALESCE(s.product_description, p.descricao, s.product_code) AS product_description,
            s.quantity::float8 AS quantity,
            COALESCE(s.unit, 'UN') AS unit,
            s.quantity_kg::float8 AS quantity_kg,
            s.quantity_un::float8 AS quantity_un,
            s.status,
            s.lote_number,
            s.fornecedor,
            to_char(s.previsao_entrega, 'YYYY-MM-DD') AS previsao_entrega,
            s.observacoes,
            s.solicitado_por,
            COALESCE(s.aprovacao_embalagem, false) AS aprovacao_embalagem,
            s.aprovacao_embalagem_por,
            to_char(s.aprovacao_embalagem_em, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS aprovacao_embalagem_em,
            COALESCE(s.aprovacao_materia_prima, false) AS aprovacao_materia_prima,
            s.aprovacao_materia_prima_por,
            to_char(s.aprovacao_materia_prima_em, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS aprovacao_materia_prima_em,
            to_char(s.created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(s.vinculado_em, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS vinculado_em,
            to_char(s.status_em, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS status_em,
            to_char(s.cancelado_em, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS cancelado_em,
            s.cancelado_por,
            to_char(s.finalizado_em, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS finalizado_em
        FROM terceirizados_solicitacoes s
        LEFT JOIN produtos p ON s.product_code = p.codigo
        WHERE ($1::bigint IS NULL OR s.id = $1)
        ORDER BY s.created_at DESC, s.id DESC
"#;

async fn ler_solicitacoes(
    conn: &mut sqlx::PgConnection,
    id: Option<i64>,
) -> Result<Vec<TerceirizadoSolicitacaoItem>, String> {
    let rows = sqlx::query(SQL_SOLICITACOES)
        .bind(id)
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| format!("Erro ao consultar solicitações de terceirizados: {e}"))?;

    let mut items = Vec::new();
    for row in rows {
        items.push(TerceirizadoSolicitacaoItem {
            id: row.get("id"),
            product_code: row.get("product_code"),
            product_description: row.get("product_description"),
            quantity: row.try_get::<f64, _>("quantity").unwrap_or(0.0),
            unit: row.get("unit"),
            quantity_kg: row.try_get::<Option<f64>, _>("quantity_kg").ok().flatten(),
            quantity_un: row.try_get::<Option<f64>, _>("quantity_un").ok().flatten(),
            status: row.get("status"),
            lote_number: row.get("lote_number"),
            fornecedor: row.get("fornecedor"),
            previsao_entrega: row.get("previsao_entrega"),
            observacoes: row.get("observacoes"),
            solicitado_por: row.get("solicitado_por"),
            aprovacao_embalagem: row.get("aprovacao_embalagem"),
            aprovacao_embalagem_por: row.get("aprovacao_embalagem_por"),
            aprovacao_embalagem_em: row.get("aprovacao_embalagem_em"),
            aprovacao_materia_prima: row.get("aprovacao_materia_prima"),
            aprovacao_materia_prima_por: row.get("aprovacao_materia_prima_por"),
            aprovacao_materia_prima_em: row.get("aprovacao_materia_prima_em"),
            created_at: row.get("created_at"),
            vinculado_em: row.get("vinculado_em"),
            status_em: row.get("status_em"),
            cancelado_em: row.get("cancelado_em"),
            cancelado_por: row.get("cancelado_por"),
            finalizado_em: row.get("finalizado_em"),
        });
    }
    Ok(items)
}

pub async fn list_terceirizados_solicitacoes(pool: &PgPool) -> Result<Vec<TerceirizadoSolicitacaoItem>, String> {
    let mut conn = pool.acquire().await.map_err(|e| format!("Erro ao abrir conexão: {e}"))?;
    ler_solicitacoes(&mut conn, None).await
}

/// A solicitação como a tela a vê, lida dentro da transação (enxerga o que ainda não foi confirmado).
async fn item_tx(tx: &mut Tx<'_>, id: i64) -> Result<serde_json::Value, ErroApi> {
    let item = ler_solicitacoes(&mut **tx, Some(id))
        .await
        .map_err(ErroApi::interno)?
        .into_iter()
        .next()
        .ok_or_else(|| ErroApi::nao_encontrado("Solicitação não encontrada."))?;
    serde_json::to_value(item).map_err(|e| ErroApi::interno(e.to_string()))
}

/// Trava a linha e devolve `(status, lote_number)`.
async fn travar_solicitacao(tx: &mut Tx<'_>, id: i64) -> Result<(String, Option<String>), ErroApi> {
    sqlx::query_as::<_, (String, Option<String>)>(
        "SELECT status, lote_number FROM terceirizados_solicitacoes WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| ErroApi::nao_encontrado("Solicitação não encontrada."))
}

async fn marcar_lote_terceirizado_tx(tx: &mut Tx<'_>, lote: &str) -> Result<(), ErroApi> {
    sqlx::query(
        r#"
        INSERT INTO lote_custom_status (lote_number, custom_status, is_terceirizado, updated_at)
        VALUES ($1, 'Aberto', TRUE, NOW())
        ON CONFLICT (lote_number) DO UPDATE SET is_terceirizado = TRUE, updated_at = NOW()
        "#,
    )
    .bind(lote)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Desmarca "terceirizado" só desse lote, e só se nenhuma outra solicitação ativa continuar apontando para ele.
async fn desmarcar_lote_terceirizado_tx(tx: &mut Tx<'_>, lote: &str, id: i64) -> Result<(), ErroApi> {
    sqlx::query(
        r#"
        UPDATE lote_custom_status
        SET is_terceirizado = FALSE, updated_at = NOW()
        WHERE lote_number = $1
        AND NOT EXISTS (
            SELECT 1 FROM terceirizados_solicitacoes ts
            WHERE ts.id != $2 AND ts.status != 'CANCELADO' AND ts.lote_number = $1
        )
        "#,
    )
    .bind(lote)
    .bind(id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn auditar_terceirizado(
    pool: &PgPool,
    confirmar: bool,
    autor: &str,
    acao: &str,
    alvo: &str,
    detalhe: serde_json::Value,
) {
    if confirmar {
        crate::modules::producao::auditoria::registrar(pool, autor, acao, alvo, detalhe).await;
    }
}

pub async fn criar_solicitacao_terceirizado(
    pool: &PgPool,
    payload: &CreateTerceirizadoSolicitacaoPayload,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    if payload.product_code.trim().is_empty() {
        return Err(ErroApi::invalido("Informe o produto da solicitação."));
    }
    let p = payload.clone();
    let resposta = executar_em_2_passos(pool, "criar_solicitacao_terceirizado", confirmar, move |tx| {
        Box::pin(async move {
            let prev_date = p
                .previsao_entrega
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .and_then(|s| chrono::NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok());
            let lote = p.lote_number.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
            let status = if lote.is_some() { "VINCULADO" } else { "SOLICITADO" };

            let id: i64 = sqlx::query_scalar(
                r#"
                INSERT INTO terceirizados_solicitacoes (
                    product_code, product_description, quantity, unit,
                    quantity_kg, quantity_un,
                    fornecedor, previsao_entrega, observacoes, solicitado_por,
                    status, lote_number, vinculado_em, status_em, created_at
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                        CASE WHEN $12::text IS NOT NULL THEN NOW() ELSE NULL END, NOW(), NOW())
                RETURNING id
                "#,
            )
            .bind(&p.product_code)
            .bind(&p.product_description)
            .bind(p.quantity)
            .bind(p.unit.as_deref().unwrap_or("UN"))
            .bind(p.quantity_kg)
            .bind(p.quantity_un)
            .bind(&p.fornecedor)
            .bind(prev_date)
            .bind(&p.observacoes)
            .bind(&p.solicitado_por)
            .bind(status)
            .bind(lote.as_deref())
            .fetch_one(&mut **tx)
            .await?;

            // Só marca quando há lote vinculado (sem lote não se marcam lotes históricos do produto).
            if let Some(l) = lote.as_deref() {
                marcar_lote_terceirizado_tx(tx, l).await?;
            }

            // A solicitação entra na fila do Planejamento.
            let fila_id = uuid::Uuid::new_v4().to_string();
            let descricao = p
                .product_description
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(p.product_code.as_str())
                .to_string();
            let quantidade = p.quantity_un.filter(|q| *q > 0.0).unwrap_or(p.quantity);
            sqlx::query(
                r#"
                INSERT INTO producao_fila_demandas (
                    id, codigo_produto, descricao, quantidade, unidade, quantidade_kg,
                    origem_demanda, observacoes, terceirizado_solicitacao_id
                ) VALUES ($1, $2, $3, $4, $5, $6, 'terceirizado', $7, $8)
                "#,
            )
            .bind(&fila_id)
            .bind(p.product_code.trim())
            .bind(&descricao)
            .bind(quantidade)
            .bind(p.unit.as_deref().unwrap_or("un"))
            .bind(p.quantity_kg)
            .bind(format!("Solicitação de terceirizado #{id}"))
            .bind(id)
            .execute(&mut **tx)
            .await?;

            Ok(serde_json::json!({
                "id": id,
                "status": status,
                "loteNumber": lote,
                "fila": {
                    "id": fila_id,
                    "origemDemanda": "terceirizado",
                    "aviso": "O item entrará na fila do Planejamento.",
                },
                "message": "Solicitação criada com sucesso!",
            }))
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        "criar_solicitacao_terceirizado",
        &resposta.resultado["id"].to_string(),
        serde_json::json!({ "produto": payload.product_code, "quantidade": payload.quantity, "resultado": resposta.resultado }),
    )
    .await;
    Ok(resposta)
}

pub async fn aprovar_terceirizado_solicitacao(
    pool: &PgPool,
    id: i64,
    tipo: &str,
    aprovado: bool,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    let (col, col_por, col_em) = match tipo {
        "embalagem" => ("aprovacao_embalagem", "aprovacao_embalagem_por", "aprovacao_embalagem_em"),
        "materia_prima" => ("aprovacao_materia_prima", "aprovacao_materia_prima_por", "aprovacao_materia_prima_em"),
        outro => return Err(ErroApi::invalido(format!("Tipo de aprovação inválido: {outro}"))),
    };
    let quem = autor.to_string();
    let resposta = executar_em_2_passos(pool, "aprovar_terceirizado", confirmar, move |tx| {
        Box::pin(async move {
            let (status, _) = travar_solicitacao(tx, id).await?;
            recusar_se_travada(&status, "alterar as aprovações")?;
            if aprovado {
                sqlx::query(&format!(
                    "UPDATE terceirizados_solicitacoes SET {col} = TRUE, {col_por} = $1, {col_em} = NOW() WHERE id = $2"
                ))
                .bind(&quem)
                .bind(id)
                .execute(&mut **tx)
                .await?;
            } else {
                sqlx::query(&format!(
                    "UPDATE terceirizados_solicitacoes SET {col} = FALSE, {col_por} = NULL, {col_em} = NULL WHERE id = $1"
                ))
                .bind(id)
                .execute(&mut **tx)
                .await?;
            }

            // Com as duas aprovações a solicitação sobe para APROVADO; se uma sai, volta para SOLICITADO.
            let (emb, mat, lote): (bool, bool, Option<String>) = sqlx::query_as(
                "SELECT COALESCE(aprovacao_embalagem, false), COALESCE(aprovacao_materia_prima, false), lote_number \
                 FROM terceirizados_solicitacoes WHERE id = $1",
            )
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
            let novo = if lote.is_some() {
                None // já vinculado: preserva VINCULADO
            } else if emb && mat {
                Some("APROVADO")
            } else if status == "APROVADO" {
                Some("SOLICITADO")
            } else {
                None
            };
            if let Some(novo) = novo {
                if novo != status {
                    sqlx::query("UPDATE terceirizados_solicitacoes SET status = $2, status_em = NOW() WHERE id = $1")
                        .bind(id)
                        .bind(novo)
                        .execute(&mut **tx)
                        .await?;
                }
            }
            item_tx(tx, id).await
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        "aprovar_terceirizado",
        &id.to_string(),
        serde_json::json!({ "tipo": tipo, "aprovado": aprovado, "status": resposta.resultado["status"] }),
    )
    .await;
    Ok(resposta)
}

pub async fn update_terceirizado_previsao(
    pool: &PgPool,
    id: i64,
    previsao_entrega: Option<&str>,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    let prev_date = previsao_entrega
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());
    let resposta = executar_em_2_passos(pool, "alterar_previsao_terceirizado", confirmar, move |tx| {
        Box::pin(async move {
            travar_solicitacao(tx, id).await?;
            let lote_number: Option<String> = sqlx::query_scalar(
                "UPDATE terceirizados_solicitacoes SET previsao_entrega = $1 WHERE id = $2 RETURNING lote_number",
            )
            .bind(prev_date)
            .bind(id)
            .fetch_one(&mut **tx)
            .await?;
            if let Some(lote) = lote_number {
                if let Some(date_val) = prev_date {
                    sqlx::query(
                        r#"
                        INSERT INTO lote_custom_status (lote_number, data_previsao, updated_at)
                        VALUES ($1, $2, NOW())
                        ON CONFLICT (lote_number) DO UPDATE
                        SET data_previsao = $2, updated_at = NOW()
                        "#,
                    )
                    .bind(&lote)
                    .bind(date_val.format("%Y-%m-%d").to_string())
                    .execute(&mut **tx)
                    .await?;
                } else {
                    sqlx::query("UPDATE lote_custom_status SET data_previsao = NULL, updated_at = NOW() WHERE lote_number = $1")
                        .bind(&lote)
                        .execute(&mut **tx)
                        .await?;
                }
            }
            item_tx(tx, id).await
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        "alterar_previsao_terceirizado",
        &id.to_string(),
        serde_json::json!({ "previsaoEntrega": prev_date.map(|d| d.format("%Y-%m-%d").to_string()) }),
    )
    .await;
    Ok(resposta)
}

pub async fn lookup_produto_terceirizado(
    pool: &PgPool,
    code: &str,
) -> Result<Option<super::models::ProdutoTerceirizadoLookup>, String> {
    let clean = code.trim();
    if clean.is_empty() {
        return Ok(None);
    }

    let row = sqlx::query(
        r#"
        SELECT p.codigo, p.descricao, p.conteudo_valor::float8 AS conteudo_valor, p.conteudo_unidade,
               (
                   SELECT ROUND((AVG(quantidade_kg / NULLIF(unidades, 0)))::numeric, 4)::float8
                   FROM erp_lotes_laudos
                   WHERE product_code = p.codigo AND unidades > 0
               ) AS peso_historico
        FROM produtos p
        WHERE p.codigo = $1 OR p.codigo ILIKE $1
        LIMIT 1
        "#
    )
    .bind(clean)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Erro ao buscar produto: {e}"))?;

    let Some(row) = row else {
        return Ok(None);
    };

    let codigo: String = row.get("codigo");
    let descricao: String = row.get("descricao");
    let cv: Option<f64> = row.try_get::<Option<f64>, _>("conteudo_valor").ok().flatten();
    let cu: Option<String> = row.try_get::<Option<String>, _>("conteudo_unidade").ok().flatten();
    let peso_historico: Option<f64> = row.try_get::<Option<f64>, _>("peso_historico").ok().flatten();

    let peso_cadastro = crate::core::regras_produto::peso_kg_de_conteudo(cv, cu.as_deref());
    let peso_unitario_kg = peso_cadastro.or(peso_historico);

    Ok(Some(super::models::ProdutoTerceirizadoLookup {
        codigo,
        descricao,
        peso_unitario_kg,
    }))
}

pub async fn vincular_terceirizado_lote(
    pool: &PgPool,
    id: i64,
    lote_number: &str,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    let lote = lote_number.trim().to_string();
    if lote.is_empty() {
        return Err(ErroApi::invalido("Informe o lote."));
    }
    let lote_tx = lote.clone();
    let resposta = executar_em_2_passos(pool, "vincular_terceirizado_lote", confirmar, move |tx| {
        Box::pin(async move {
            let (status, _) = travar_solicitacao(tx, id).await?;
            recusar_se_travada(&status, "vincular o lote")?;
            sqlx::query(
                "UPDATE terceirizados_solicitacoes SET lote_number = $1, status = 'VINCULADO', vinculado_em = NOW(), status_em = NOW() WHERE id = $2",
            )
            .bind(&lote_tx)
            .bind(id)
            .execute(&mut **tx)
            .await?;
            marcar_lote_terceirizado_tx(tx, &lote_tx).await?;
            item_tx(tx, id).await
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        "vincular_terceirizado_lote",
        &id.to_string(),
        serde_json::json!({ "lote": lote }),
    )
    .await;
    Ok(resposta)
}

pub async fn desvincular_terceirizado_lote(
    pool: &PgPool,
    id: i64,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    let resposta = executar_em_2_passos(pool, "desvincular_terceirizado_lote", confirmar, move |tx| {
        Box::pin(async move {
            let (status, old_lote) = travar_solicitacao(tx, id).await?;
            recusar_se_travada(&status, "desvincular o lote")?;
            sqlx::query(
                r#"
                UPDATE terceirizados_solicitacoes
                SET lote_number = NULL, vinculado_em = NULL, status_em = NOW(),
                    status = CASE WHEN COALESCE(aprovacao_embalagem, false) AND COALESCE(aprovacao_materia_prima, false)
                                  THEN 'APROVADO' ELSE 'SOLICITADO' END
                WHERE id = $1
                "#,
            )
            .bind(id)
            .execute(&mut **tx)
            .await?;
            if let Some(lote) = old_lote.as_deref() {
                desmarcar_lote_terceirizado_tx(tx, lote, id).await?;
            }
            let mut item = item_tx(tx, id).await?;
            item["loteAnterior"] = serde_json::json!(old_lote);
            Ok(item)
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        "desvincular_terceirizado_lote",
        &id.to_string(),
        serde_json::json!({ "lote": resposta.resultado["loteAnterior"] }),
    )
    .await;
    Ok(resposta)
}

/// Muda o status da solicitação (EM_FABRICACAO, ENTREGUE, FINALIZADO ou CANCELADO) respeitando
/// `transicao_permitida`. Cancelar desmarca só o lote vinculado e tira da fila do Planejamento o item pendente.
pub async fn mudar_status_terceirizado(
    pool: &PgPool,
    id: i64,
    novo_status: &str,
    motivo: Option<&str>,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    let acao: &'static str = match novo_status {
        "EM_FABRICACAO" | "ENTREGUE" | "FINALIZADO" => "alterar_status_terceirizado",
        "CANCELADO" => "cancelar_solicitacao_terceirizado",
        outro => {
            return Err(ErroApi::invalido(format!(
                "Status inválido para esta ação: {outro}. Use EM_FABRICACAO, ENTREGUE, FINALIZADO ou CANCELADO \
                 (aprovar e vincular têm ação própria)."
            )))
        }
    };
    let novo = novo_status.to_string();
    let motivo_txt = motivo.map(str::trim).unwrap_or("").to_string();
    let quem = autor.to_string();
    let (novo_tx, motivo_tx) = (novo.clone(), motivo_txt.clone());
    let resposta = executar_em_2_passos(pool, acao, confirmar, move |tx| {
        Box::pin(async move {
            let (atual, lote) = travar_solicitacao(tx, id).await?;
            if !transicao_permitida(&atual, &novo_tx) {
                return Err(ErroApi::conflito(format!(
                    "Transição inválida: a solicitação está {} e não pode ir para {}.",
                    rotulo_status(&atual),
                    rotulo_status(&novo_tx)
                )));
            }
            sqlx::query(
                r#"
                UPDATE terceirizados_solicitacoes SET
                    status = $2::text,
                    status_em = NOW(),
                    finalizado_em = CASE WHEN $2::text = 'FINALIZADO' THEN NOW() ELSE finalizado_em END,
                    cancelado_em = CASE WHEN $2::text = 'CANCELADO' THEN NOW() ELSE cancelado_em END,
                    cancelado_por = CASE WHEN $2::text = 'CANCELADO' THEN $3::text ELSE cancelado_por END,
                    observacoes = CASE WHEN $2::text = 'CANCELADO' AND $4::text <> ''
                                       THEN CONCAT_WS(E'\n', NULLIF(observacoes, ''), 'Cancelado: ' || $4::text)
                                       ELSE observacoes END
                WHERE id = $1
                "#,
            )
            .bind(id)
            .bind(&novo_tx)
            .bind(&quem)
            .bind(&motivo_tx)
            .execute(&mut **tx)
            .await?;

            let mut retirados: Vec<String> = Vec::new();
            if novo_tx == "CANCELADO" {
                if let Some(l) = lote.as_deref() {
                    desmarcar_lote_terceirizado_tx(tx, l, id).await?;
                }
                retirados = sqlx::query_scalar(
                    "DELETE FROM producao_fila_demandas WHERE terceirizado_solicitacao_id = $1 RETURNING id",
                )
                .bind(id)
                .fetch_all(&mut **tx)
                .await?;
            }
            let mut item = item_tx(tx, id).await?;
            item["statusAnterior"] = serde_json::json!(atual);
            item["filaRetirados"] = serde_json::json!(retirados);
            Ok(item)
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        acao,
        &id.to_string(),
        serde_json::json!({
            "de": resposta.resultado["statusAnterior"], "para": novo,
            "motivo": motivo_txt, "filaRetirados": resposta.resultado["filaRetirados"],
        }),
    )
    .await;
    Ok(resposta)
}

/// Cancelar não apaga: a solicitação fica como CANCELADO (é o que `DELETE` na rota passa a fazer).
pub async fn cancelar_solicitacao_terceirizado(
    pool: &PgPool,
    id: i64,
    motivo: Option<&str>,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    mudar_status_terceirizado(pool, id, "CANCELADO", motivo, autor, confirmar).await
}

/// Marca ou desmarca um lote como terceirizado (2 passos + auditoria).
pub async fn alterar_lote_terceirizado(
    pool: &PgPool,
    lote_number: &str,
    is_terceirizado: bool,
    autor: &str,
    confirmar: bool,
) -> Result<RespostaAcao<serde_json::Value>, ErroApi> {
    let lote = lote_number.trim().to_string();
    if lote.is_empty() {
        return Err(ErroApi::invalido("Informe o lote."));
    }
    let lote_tx = lote.clone();
    let resposta = executar_em_2_passos(pool, "marcar_lote_terceirizado", confirmar, move |tx| {
        Box::pin(async move {
            let antes: Option<bool> =
                sqlx::query_scalar("SELECT is_terceirizado FROM lote_custom_status WHERE lote_number = $1")
                    .bind(&lote_tx)
                    .fetch_optional(&mut **tx)
                    .await?
                    .flatten();
            sqlx::query(
                r#"
                INSERT INTO lote_custom_status (lote_number, custom_status, is_terceirizado, updated_at)
                VALUES ($1, 'Aberto', $2, NOW())
                ON CONFLICT (lote_number) DO UPDATE SET
                    is_terceirizado = EXCLUDED.is_terceirizado,
                    updated_at = NOW()
                "#,
            )
            .bind(&lote_tx)
            .bind(is_terceirizado)
            .execute(&mut **tx)
            .await?;
            Ok(serde_json::json!({
                "lote": lote_tx,
                "antes": antes.unwrap_or(false),
                "depois": is_terceirizado,
            }))
        })
    })
    .await?;
    auditar_terceirizado(
        pool,
        confirmar,
        autor,
        "marcar_lote_terceirizado",
        &lote,
        serde_json::json!({ "antes": resposta.resultado["antes"], "depois": is_terceirizado }),
    )
    .await;
    Ok(resposta)
}

// -------------------------------------------------------------
// Sincronização com Google Sheets
// -------------------------------------------------------------

const SHEETS_CONFIG_KEY: &str = "acompanhamento_sheets_config";

pub async fn get_sheets_config(pool: &PgPool) -> Result<super::models::SheetsSyncConfig, String> {
    let row_val: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = $1")
        .bind(SHEETS_CONFIG_KEY)
        .fetch_optional(pool)
        .await
        .unwrap_or(None);

    if let Some(json_str) = row_val {
        if let Ok(cfg) = serde_json::from_str::<super::models::SheetsSyncConfig>(&json_str) {
            return Ok(cfg);
        }
    }

    Ok(super::models::SheetsSyncConfig {
        webhook_url: None,
        spreadsheet_url: None,
        auto_sync: false,
        last_sync_at: None,
        last_sync_status: None,
        last_sync_count: None,
        last_sync_error: None,
    })
}

pub async fn save_sheets_config(
    pool: &PgPool,
    payload: &super::models::SaveSheetsConfigPayload,
) -> Result<super::models::SheetsSyncConfig, String> {
    let mut current = get_sheets_config(pool).await?;

    if let Some(ref url) = payload.webhook_url {
        let trimmed = url.trim();
        current.webhook_url = if trimmed.is_empty() { None } else { Some(trimmed.to_string()) };
    }
    if let Some(ref url) = payload.spreadsheet_url {
        let trimmed = url.trim();
        current.spreadsheet_url = if trimmed.is_empty() { None } else { Some(trimmed.to_string()) };
    }
    if let Some(auto) = payload.auto_sync {
        current.auto_sync = auto;
    }
    if payload.clear_error == Some(true) {
        current.last_sync_error = None;
        current.last_sync_status = None;
    }

    let json_val = serde_json::to_string(&current).map_err(|e| e.to_string())?;

    sqlx::query(
        r#"
        INSERT INTO settings (key, value)
        VALUES ($1, $2)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
        "#
    )
    .bind(SHEETS_CONFIG_KEY)
    .bind(&json_val)
    .execute(pool)
    .await
    .map_err(|e| format!("Erro ao salvar configuração do Google Sheets: {e}"))?;

    Ok(current)
}

pub async fn trigger_sheets_sync(pool: &PgPool) -> Result<serde_json::Value, String> {
    let mut cfg = get_sheets_config(pool).await?;
    let webhook_url = cfg.webhook_url.as_deref().unwrap_or("").trim();
    if webhook_url.is_empty() {
        return Err("A URL do Webhook do Google Apps Script não foi configurada.".to_string());
    }

    let params = super::models::AcompanhamentoQueryParams::default();
    let lotes = list_acompanhamento(pool, &params).await?;
    let solicitacoes = list_terceirizados_solicitacoes(pool).await.unwrap_or_default();
    let kits = crate::handlers::kits::fetch_kit_orders(pool).await.unwrap_or_default();

    let lotes_internos: Vec<_> = lotes.iter().filter(|l| !l.is_terceirizado).cloned().collect();
    let lotes_terceirizados: Vec<_> = lotes.iter().filter(|l| l.is_terceirizado).cloned().collect();

    let payload = serde_json::json!({
        "lotes": lotes,
        "lotesInternos": lotes_internos,
        "lotesTerceirizados": lotes_terceirizados,
        "solicitacoes": solicitacoes,
        "kits": kits,
        "timestamp": chrono::Utc::now().to_rfc3339()
    });

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(10))
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Erro ao inicializar cliente HTTP: {e}"))?;

    let now_str = chrono::Utc::now().to_rfc3339();
    let res = match client.post(webhook_url).json(&payload).send().await {
        Ok(r) => r,
        Err(e) => {
            cfg.last_sync_at = Some(now_str);
            cfg.last_sync_status = Some("error".to_string());
            cfg.last_sync_error = Some(format!("Falha de conexão: {e}"));
            let _ = save_sheets_config_internal(pool, &cfg).await;
            return Err(format!("Falha ao conectar com o Google Sheets: {e}"));
        }
    };

    let status = res.status();
    let text = res.text().await.unwrap_or_default();

    if status.is_success() {
        let total_synced = lotes.len() + solicitacoes.len() + kits.len();
        cfg.last_sync_at = Some(now_str);
        cfg.last_sync_status = Some("success".to_string());
        cfg.last_sync_count = Some(total_synced);
        cfg.last_sync_error = None;
        let _ = save_sheets_config_internal(pool, &cfg).await;

        Ok(serde_json::json!({
            "success": true,
            "totalLotes": lotes.len(),
            "totalTerceirizados": lotes_terceirizados.len() + solicitacoes.len(),
            "totalKits": kits.len(),
            "response": text
        }))
    } else {
        cfg.last_sync_at = Some(now_str);
        cfg.last_sync_status = Some("error".to_string());
        let err_msg = if status.as_u16() == 401 {
            "HTTP 401 Não Autorizado: O Google bloqueou o acesso ao Webhook. No Apps Script, configure 'Quem pode acessar' como 'Qualquer pessoa' (Anyone). Se a planilha for apenas para visualização, basta usar o link direto.".to_string()
        } else {
            let clean = text.replace('\n', " ").replace('\r', "");
            let truncated = clean.chars().take(180).collect::<String>();
            format!("HTTP {status}: {truncated}")
        };
        cfg.last_sync_error = Some(err_msg.clone());
        let _ = save_sheets_config_internal(pool, &cfg).await;

        Err(err_msg)
    }
}

async fn save_sheets_config_internal(pool: &PgPool, cfg: &super::models::SheetsSyncConfig) -> Result<(), String> {
    let json_val = serde_json::to_string(cfg).map_err(|e| e.to_string())?;
    let _ = sqlx::query(
        r#"
        INSERT INTO settings (key, value)
        VALUES ($1, $2)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
        "#
    )
    .bind(SHEETS_CONFIG_KEY)
    .bind(&json_val)
    .execute(pool)
    .await;
    Ok(())
}

pub fn spawn_auto_sheets_sync(_pool: PgPool) {
    // Sincronização automática com Google Sheets desativada por solicitação do usuário
}

// =========================================================================
// PROGRAMAÇÃO DE ENVASE
// =========================================================================

pub async fn list_programacao_envase(
    pool: &PgPool,
    data: &str,
) -> Result<Vec<ProgramacaoEnvaseItem>, String> {
    let is_all = data.trim().is_empty() || data.eq_ignore_ascii_case("todos") || data.eq_ignore_ascii_case("all");
    let rows = if is_all {
        sqlx::query(
            r#"
            SELECT
                id,
                to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
                linha,
                ordem,
                lote_number,
                product_code,
                product_description,
                quantity,
                quantity_kg,
                categoria_envase,
                COALESCE(is_colorido, FALSE) AS is_colorido,
                cor,
                status_envase,
                observacoes,
                created_by,
                to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
            FROM programacao_envase
            WHERE status_envase != 'CANCELADO'
            ORDER BY linha ASC, ordem ASC, id ASC
            "#
        )
        .fetch_all(pool)
        .await
        .map_err(|e| format!("Erro ao listar programação de envase: {e}"))?
    } else {
        sqlx::query(
            r#"
            SELECT
                id,
                to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
                linha,
                ordem,
                lote_number,
                product_code,
                product_description,
                quantity,
                quantity_kg,
                categoria_envase,
                COALESCE(is_colorido, FALSE) AS is_colorido,
                cor,
                status_envase,
                observacoes,
                created_by,
                to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
            FROM programacao_envase
            WHERE data_programada = $1::date
            ORDER BY linha ASC, ordem ASC, id ASC
            "#
        )
        .bind(data)
        .fetch_all(pool)
        .await
        .map_err(|e| format!("Erro ao listar programação de envase: {e}"))?
    };

    let mut items = Vec::new();
    for row in rows {
        items.push(ProgramacaoEnvaseItem {
            id: row.try_get::<i64, _>("id").or_else(|_| row.try_get::<i32, _>("id").map(|v| v as i64)).unwrap_or(0),
            data_programada: row.try_get("data_programada").unwrap_or_default(),
            linha: row.try_get("linha").unwrap_or_default(),
            ordem: row.try_get("ordem").unwrap_or(1),
            lote_number: row.try_get("lote_number").unwrap_or_default(),
            product_code: row.try_get("product_code").unwrap_or_default(),
            product_description: row.try_get("product_description").unwrap_or_default(),
            quantity: row.try_get("quantity").unwrap_or(0.0),
            quantity_kg: row.try_get("quantity_kg").unwrap_or(0.0),
            categoria_envase: row.try_get("categoria_envase").unwrap_or_default(),
            is_colorido: row.try_get("is_colorido").unwrap_or(false),
            cor: row.try_get("cor").ok(),
            status_envase: row.try_get("status_envase").unwrap_or_default(),
            observacoes: row.try_get("observacoes").ok(),
            created_by: row.try_get("created_by").ok(),
            created_at: row.try_get("created_at").unwrap_or_default(),
            updated_at: row.try_get("updated_at").unwrap_or_default(),
        });
    }

    Ok(items)
}

pub async fn save_programacao_envase(
    pool: &PgPool,
    payload: &SaveProgramacaoEnvasePayload,
) -> Result<ProgramacaoEnvaseItem, String> {
    let status_envase = payload.status_envase.as_deref().unwrap_or("PROGRAMADO");
    let is_colorido = payload.is_colorido.unwrap_or(false);

    if let Some(id) = payload.id {
        if id > 0 {
            let row = sqlx::query(
                r#"
                UPDATE programacao_envase
                SET
                    data_programada = $1::date,
                    linha = $2,
                    ordem = COALESCE($3, ordem),
                    lote_number = $4,
                    product_code = $5,
                    product_description = $6,
                    quantity = $7,
                    quantity_kg = $8,
                    categoria_envase = $9,
                    is_colorido = COALESCE($10, is_colorido),
                    cor = COALESCE($11, cor),
                    status_envase = COALESCE($12, status_envase),
                    observacoes = COALESCE($13, observacoes),
                    updated_at = NOW()
                WHERE id = $14
                RETURNING
                    id,
                    to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
                    linha,
                    ordem,
                    lote_number,
                    product_code,
                    product_description,
                    quantity,
                    quantity_kg,
                    categoria_envase,
                    is_colorido,
                    cor,
                    status_envase,
                    observacoes,
                    created_by,
                    to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                    to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
                "#
            )
            .bind(&payload.data_programada)
            .bind(&payload.linha)
            .bind(payload.ordem)
            .bind(&payload.lote_number)
            .bind(&payload.product_code)
            .bind(&payload.product_description)
            .bind(payload.quantity)
            .bind(payload.quantity_kg)
            .bind(&payload.categoria_envase)
            .bind(payload.is_colorido)
            .bind(&payload.cor)
            .bind(payload.status_envase.as_deref())
            .bind(&payload.observacoes)
            .bind(id)
            .fetch_one(pool)
            .await
            .map_err(|e| format!("Erro ao atualizar programação de envase: {e}"))?;

            let st_envase: String = row.try_get("status_envase").unwrap_or_default();
            if payload.status_envase.is_some() {
                let acao_evt = super::eventos::mapear_evento_etapa(&st_envase, st_envase == "EM_ESPERA");
                super::eventos::registrar_evento_pool(
                    pool,
                    &super::eventos::EventoEtapaInput {
                        lote_number: &payload.lote_number,
                        codigo_produto: Some(&payload.product_code),
                        etapa: "envase",
                        evento: acao_evt,
                        motivo_codigo: payload.observacoes.as_deref(),
                        detalhe: Some(&payload.linha),
                        operador: payload.created_by.as_deref(),
                    },
                )
                .await;
            }

            return Ok(ProgramacaoEnvaseItem {
                id: row.try_get::<i64, _>("id").or_else(|_| row.try_get::<i32, _>("id").map(|v| v as i64)).unwrap_or(0),
                data_programada: row.try_get("data_programada").unwrap_or_default(),
                linha: row.try_get("linha").unwrap_or_default(),
                ordem: row.try_get("ordem").unwrap_or(1),
                lote_number: row.try_get("lote_number").unwrap_or_default(),
                product_code: row.try_get("product_code").unwrap_or_default(),
                product_description: row.try_get("product_description").unwrap_or_default(),
                quantity: row.try_get("quantity").unwrap_or(0.0),
                quantity_kg: row.try_get("quantity_kg").unwrap_or(0.0),
                categoria_envase: row.try_get("categoria_envase").unwrap_or_default(),
                is_colorido: row.try_get("is_colorido").unwrap_or(false),
                cor: row.try_get("cor").ok(),
                status_envase: row.try_get("status_envase").unwrap_or_default(),
                observacoes: row.try_get("observacoes").ok(),
                created_by: row.try_get("created_by").ok(),
                created_at: row.try_get("created_at").unwrap_or_default(),
                updated_at: row.try_get("updated_at").unwrap_or_default(),
            });
        }
    }

    // Caso novo item: calcular ordem caso não informada. Transação + trava por dia/linha: duas gravações
    // simultâneas não pegam a mesma ordem.
    let mut tx = pool.begin().await.map_err(|e| format!("Erro ao iniciar a gravação: {e}"))?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("programacao_envase:{}:{}", payload.data_programada, payload.linha))
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Erro ao travar a programação de envase: {e}"))?;
    let ordem = match payload.ordem {
        Some(o) if o > 0 => o,
        _ => {
            let r = sqlx::query(
                "SELECT COALESCE(MAX(ordem), 0) + 1 AS next_ordem FROM programacao_envase WHERE data_programada = $1::date AND linha = $2"
            )
            .bind(&payload.data_programada)
            .bind(&payload.linha)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| format!("Erro ao calcular a ordem do envase: {e}"))?;
            r.try_get::<i32, _>("next_ordem").unwrap_or(1)
        }
    };

    let row = sqlx::query(
        r#"
        INSERT INTO programacao_envase (
            data_programada, linha, ordem, lote_number, product_code,
            product_description, quantity, quantity_kg, categoria_envase,
            is_colorido, cor,
            status_envase, observacoes, created_by, created_at, updated_at
        )
        VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW(), NOW())
        RETURNING
            id,
            to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
            linha,
            ordem,
            lote_number,
            product_code,
            product_description,
            quantity,
            quantity_kg,
            categoria_envase,
            is_colorido,
            cor,
            status_envase,
            observacoes,
            created_by,
            to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        "#
    )
    .bind(&payload.data_programada)
    .bind(&payload.linha)
    .bind(ordem)
    .bind(&payload.lote_number)
    .bind(&payload.product_code)
    .bind(&payload.product_description)
    .bind(payload.quantity)
    .bind(payload.quantity_kg)
    .bind(&payload.categoria_envase)
    .bind(is_colorido)
    .bind(&payload.cor)
    .bind(status_envase)
    .bind(&payload.observacoes)
    .bind(&payload.created_by)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Erro ao inserir programação de envase: {e}"))?;
    tx.commit().await.map_err(|e| format!("Erro ao confirmar a programação de envase: {e}"))?;

    let acao_evt = super::eventos::mapear_evento_etapa(status_envase, status_envase == "EM_ESPERA");
    super::eventos::registrar_evento_pool(
        pool,
        &super::eventos::EventoEtapaInput {
            lote_number: &payload.lote_number,
            codigo_produto: Some(&payload.product_code),
            etapa: "envase",
            evento: acao_evt,
            motivo_codigo: payload.observacoes.as_deref(),
            detalhe: Some(&payload.linha),
            operador: payload.created_by.as_deref(),
        },
    )
    .await;

    Ok(ProgramacaoEnvaseItem {
        id: row.try_get::<i64, _>("id").or_else(|_| row.try_get::<i32, _>("id").map(|v| v as i64)).unwrap_or(0),
        data_programada: row.try_get("data_programada").unwrap_or_default(),
        linha: row.try_get("linha").unwrap_or_default(),
        ordem: row.try_get("ordem").unwrap_or(1),
        lote_number: row.try_get("lote_number").unwrap_or_default(),
        product_code: row.try_get("product_code").unwrap_or_default(),
        product_description: row.try_get("product_description").unwrap_or_default(),
        quantity: row.try_get("quantity").unwrap_or(0.0),
        quantity_kg: row.try_get("quantity_kg").unwrap_or(0.0),
        categoria_envase: row.try_get("categoria_envase").unwrap_or_default(),
        is_colorido: row.try_get("is_colorido").unwrap_or(false),
        cor: row.try_get("cor").ok(),
        status_envase: row.try_get("status_envase").unwrap_or_default(),
        observacoes: row.try_get("observacoes").ok(),
        created_by: row.try_get("created_by").ok(),
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
    })
}

pub async fn delete_programacao_envase(pool: &PgPool, id: i64) -> Result<(), String> {
    sqlx::query("DELETE FROM programacao_envase WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao remover programação de envase: {e}"))?;
    Ok(())
}

pub async fn delete_programacao_envase_by_lote(pool: &PgPool, lote_number: &str) -> Result<(), String> {
    sqlx::query("DELETE FROM programacao_envase WHERE lote_number = $1")
        .bind(lote_number)
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao remover programação de envase do lote: {e}"))?;
    Ok(())
}

pub async fn reorder_programacao_envase(
    pool: &PgPool,
    payload: &ReorderProgramacaoEnvasePayload,
) -> Result<(), String> {
    // Tudo ou nada: uma falha no meio não deixa a fila meio reordenada.
    let mut tx = pool.begin().await.map_err(|e| format!("Erro ao iniciar a reordenação: {e}"))?;
    for item in &payload.items {
        sqlx::query(
            "UPDATE programacao_envase SET ordem = $1, linha = $2, updated_at = NOW() WHERE id = $3"
        )
        .bind(item.ordem)
        .bind(&item.linha)
        .bind(item.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Erro ao reordenar item {}: {e}", item.id))?;
    }
    tx.commit().await.map_err(|e| format!("Erro ao confirmar a reordenação: {e}"))?;
    Ok(())
}

pub async fn ocultar_quadro_lote(
    pool: &PgPool,
    lote_number: &str,
    quadro: &str,
    updated_by: Option<&str>,
) -> Result<(), String> {
    let q_norm = quadro.trim().to_lowercase();
    let quadro_json = serde_json::json!([q_norm]);

    sqlx::query(
        r#"
        INSERT INTO lote_custom_status (lote_number, custom_status, quadros_ocultos, updated_by, updated_at)
        VALUES ($1, 'Aberto', $2, $3, NOW())
        ON CONFLICT (lote_number) DO UPDATE SET
            quadros_ocultos = CASE
                WHEN lote_custom_status.quadros_ocultos IS NULL OR jsonb_typeof(lote_custom_status.quadros_ocultos) != 'array' THEN $2
                WHEN NOT (lote_custom_status.quadros_ocultos @> $2) THEN lote_custom_status.quadros_ocultos || $2
                ELSE lote_custom_status.quadros_ocultos
            END,
            custom_status = CASE 
                WHEN $4 = 'envase' AND lote_custom_status.custom_status = 'Liberado para Envase' THEN 'Produzido'
                ELSE lote_custom_status.custom_status
            END,
            data_liberado_envase = CASE 
                WHEN $4 = 'envase' THEN NULL 
                ELSE lote_custom_status.data_liberado_envase 
            END,
            adicionado_manualmente_em = CASE
                WHEN $4 IN ('pesagem', 'producao', 'envase', 'rotulagem') THEN NULL
                ELSE lote_custom_status.adicionado_manualmente_em
            END,
            updated_by = COALESCE($3, lote_custom_status.updated_by),
            updated_at = NOW()
        "#
    )
    .bind(lote_number)
    .bind(&quadro_json)
    .bind(updated_by)
    .bind(&q_norm)
    .execute(pool)
    .await
    .map_err(|e| format!("Erro ao ocultar lote do quadro: {e}"))?;

    // Also sync quadros_ocultos to linked planning ID if lote_number is ERP lote or planning ID
    let _ = sqlx::query(
        r#"
        UPDATE lote_custom_status
        SET quadros_ocultos = CASE
                WHEN quadros_ocultos IS NULL OR jsonb_typeof(quadros_ocultos) != 'array' THEN $2
                WHEN NOT (quadros_ocultos @> $2) THEN quadros_ocultos || $2
                ELSE quadros_ocultos
            END
        WHERE lote_number IN (
            SELECT pp.id FROM producao_planejamento_semanal pp WHERE pp.lote_erp = $1
            UNION
            SELECT pp.lote_erp FROM producao_planejamento_semanal pp WHERE pp.id = $1 AND pp.lote_erp IS NOT NULL
        )
        "#
    )
    .bind(lote_number)
    .bind(&quadro_json)
    .execute(pool)
    .await;

    if q_norm == "envase" {
        let _ = delete_programacao_envase_by_lote(pool, lote_number).await;
    }

    Ok(())
}

pub async fn restaurar_quadro_lote(
    pool: &PgPool,
    lote_number: &str,
    quadro: &str,
    updated_by: Option<&str>,
) -> Result<(), String> {
    let q_norm = quadro.trim().to_lowercase();
    let initial_status = match q_norm.as_str() {
        "pesagem" => "Pesagem",
        "producao" => "Produção",
        "envase" => "Liberado para Envase",
        "rotulagem" => "Rotulagem",
        _ => "Pesagem",
    };

    if q_norm == "todos" || q_norm == "all" {
        sqlx::query(
            r#"
            INSERT INTO lote_custom_status (lote_number, custom_status, quadros_ocultos, adicionado_manualmente_em, updated_by, updated_at)
            VALUES ($1, $2, '[]'::jsonb, CURRENT_DATE, $3, NOW())
            ON CONFLICT (lote_number) DO UPDATE SET
                quadros_ocultos = '[]'::jsonb,
                adicionado_manualmente_em = CURRENT_DATE,
                updated_by = COALESCE($3, lote_custom_status.updated_by),
                updated_at = NOW()
            "#
        )
        .bind(lote_number)
        .bind(initial_status)
        .bind(updated_by)
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao restaurar todos os quadros do lote: {e}"))?;
    } else {
        sqlx::query(
            r#"
            INSERT INTO lote_custom_status (lote_number, custom_status, quadros_ocultos, adicionado_manualmente_em, updated_by, updated_at)
            VALUES ($1, $2, '[]'::jsonb, CURRENT_DATE, $3, NOW())
            ON CONFLICT (lote_number) DO UPDATE SET
                adicionado_manualmente_em = CURRENT_DATE,
                quadros_ocultos = CASE
                    WHEN lote_custom_status.quadros_ocultos IS NOT NULL AND jsonb_typeof(lote_custom_status.quadros_ocultos) = 'array' 
                    THEN (
                        SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
                        FROM jsonb_array_elements_text(lote_custom_status.quadros_ocultos) AS elem
                        WHERE elem != $4
                    )
                    ELSE '[]'::jsonb
                END,
                updated_by = COALESCE($3, lote_custom_status.updated_by),
                updated_at = NOW()
            "#
        )
        .bind(lote_number)
        .bind(initial_status)
        .bind(updated_by)
        .bind(&q_norm)
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao restaurar quadro do lote: {e}"))?;
    }

    Ok(())
}

// -------------------------------------------------------------
// Programação de Rotulagem (Máquina e Manual)
// -------------------------------------------------------------

pub async fn list_programacao_rotulagem(
    pool: &PgPool,
    data: &str,
) -> Result<Vec<ProgramacaoRotulagemItem>, String> {
    let is_all = data.trim().is_empty() || data.eq_ignore_ascii_case("todos") || data.eq_ignore_ascii_case("all");
    let rows = if is_all {
        sqlx::query(
            r#"
            SELECT
                id,
                to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
                tipo,
                ordem,
                lote_number,
                product_code,
                product_description,
                quantity,
                quantity_kg,
                status_rotulagem,
                observacoes,
                created_by,
                to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
            FROM programacao_rotulagem
            WHERE status_rotulagem != 'CANCELADO'
            ORDER BY tipo ASC, ordem ASC, id ASC
            "#
        )
        .fetch_all(pool)
        .await
        .map_err(|e| format!("Erro ao listar programação de rotulagem: {e}"))?
    } else {
        sqlx::query(
            r#"
            SELECT
                id,
                to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
                tipo,
                ordem,
                lote_number,
                product_code,
                product_description,
                quantity,
                quantity_kg,
                status_rotulagem,
                observacoes,
                created_by,
                to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
            FROM programacao_rotulagem
            WHERE data_programada = $1::date
            ORDER BY tipo ASC, ordem ASC, id ASC
            "#
        )
        .bind(data)
        .fetch_all(pool)
        .await
        .map_err(|e| format!("Erro ao listar programação de rotulagem: {e}"))?
    };

    let mut items = Vec::new();
    for row in rows {
        items.push(ProgramacaoRotulagemItem {
            id: row.try_get::<i64, _>("id").or_else(|_| row.try_get::<i32, _>("id").map(|v| v as i64)).unwrap_or(0),
            data_programada: row.try_get("data_programada").unwrap_or_default(),
            tipo: row.try_get("tipo").unwrap_or_default(),
            ordem: row.try_get("ordem").unwrap_or(1),
            lote_number: row.try_get("lote_number").unwrap_or_default(),
            product_code: row.try_get("product_code").unwrap_or_default(),
            product_description: row.try_get("product_description").unwrap_or_default(),
            quantity: row.try_get("quantity").unwrap_or(0.0),
            quantity_kg: row.try_get("quantity_kg").unwrap_or(0.0),
            status_rotulagem: row.try_get("status_rotulagem").unwrap_or_default(),
            observacoes: row.try_get("observacoes").ok(),
            created_by: row.try_get("created_by").ok(),
            created_at: row.try_get("created_at").unwrap_or_default(),
            updated_at: row.try_get("updated_at").unwrap_or_default(),
        });
    }

    Ok(items)
}

pub async fn save_programacao_rotulagem(
    pool: &PgPool,
    payload: &SaveProgramacaoRotulagemPayload,
) -> Result<ProgramacaoRotulagemItem, String> {
    let status_rotulagem = payload.status_rotulagem.as_deref().unwrap_or("PROGRAMADO");

    if let Some(id) = payload.id {
        if id > 0 {
            let row = sqlx::query(
                r#"
                UPDATE programacao_rotulagem
                SET
                    data_programada = $1::date,
                    tipo = $2,
                    ordem = COALESCE($3, ordem),
                    lote_number = $4,
                    product_code = $5,
                    product_description = $6,
                    quantity = $7,
                    quantity_kg = $8,
                    status_rotulagem = $9,
                    observacoes = $10,
                    updated_at = NOW()
                WHERE id = $11
                RETURNING
                    id,
                    to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
                    tipo,
                    ordem,
                    lote_number,
                    product_code,
                    product_description,
                    quantity,
                    quantity_kg,
                    status_rotulagem,
                    observacoes,
                    created_by,
                    to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
                    to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
                "#
            )
            .bind(&payload.data_programada)
            .bind(&payload.tipo)
            .bind(payload.ordem)
            .bind(&payload.lote_number)
            .bind(&payload.product_code)
            .bind(&payload.product_description)
            .bind(payload.quantity)
            .bind(payload.quantity_kg)
            .bind(status_rotulagem)
            .bind(&payload.observacoes)
            .bind(id)
            .fetch_one(pool)
            .await
            .map_err(|e| format!("Erro ao atualizar programação de rotulagem: {e}"))?;

            if payload.status_rotulagem.is_some() {
                let acao_evt = super::eventos::mapear_evento_etapa(status_rotulagem, status_rotulagem == "EM_ESPERA");
                super::eventos::registrar_evento_pool(
                    pool,
                    &super::eventos::EventoEtapaInput {
                        lote_number: &payload.lote_number,
                        codigo_produto: Some(&payload.product_code),
                        etapa: "rotulagem",
                        evento: acao_evt,
                        motivo_codigo: payload.observacoes.as_deref(),
                        detalhe: Some(&payload.tipo),
                        operador: payload.created_by.as_deref(),
                    },
                )
                .await;
            }

            return Ok(ProgramacaoRotulagemItem {
                id: row.try_get::<i64, _>("id").or_else(|_| row.try_get::<i32, _>("id").map(|v| v as i64)).unwrap_or(0),
                data_programada: row.try_get("data_programada").unwrap_or_default(),
                tipo: row.try_get("tipo").unwrap_or_default(),
                ordem: row.try_get("ordem").unwrap_or(1),
                lote_number: row.try_get("lote_number").unwrap_or_default(),
                product_code: row.try_get("product_code").unwrap_or_default(),
                product_description: row.try_get("product_description").unwrap_or_default(),
                quantity: row.try_get("quantity").unwrap_or(0.0),
                quantity_kg: row.try_get("quantity_kg").unwrap_or(0.0),
                status_rotulagem: row.try_get("status_rotulagem").unwrap_or_default(),
                observacoes: row.try_get("observacoes").ok(),
                created_by: row.try_get("created_by").ok(),
                created_at: row.try_get("created_at").unwrap_or_default(),
                updated_at: row.try_get("updated_at").unwrap_or_default(),
            });
        }
    }

    // Caso novo item: calcular ordem caso não informada (transação + trava por dia/tipo, como no envase)
    let mut tx = pool.begin().await.map_err(|e| format!("Erro ao iniciar a gravação: {e}"))?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(format!("programacao_rotulagem:{}:{}", payload.data_programada, payload.tipo))
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Erro ao travar a programação de rotulagem: {e}"))?;
    let ordem = match payload.ordem {
        Some(o) if o > 0 => o,
        _ => {
            let r = sqlx::query(
                "SELECT COALESCE(MAX(ordem), 0) + 1 AS next_ordem FROM programacao_rotulagem WHERE data_programada = $1::date AND tipo = $2"
            )
            .bind(&payload.data_programada)
            .bind(&payload.tipo)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| format!("Erro ao calcular a ordem da rotulagem: {e}"))?;
            r.try_get::<i32, _>("next_ordem").unwrap_or(1)
        }
    };

    let row = sqlx::query(
        r#"
        INSERT INTO programacao_rotulagem (
            data_programada, tipo, ordem, lote_number, product_code,
            product_description, quantity, quantity_kg,
            status_rotulagem, observacoes, created_by, created_at, updated_at
        )
        VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())
        RETURNING
            id,
            to_char(data_programada, 'YYYY-MM-DD') AS data_programada,
            tipo,
            ordem,
            lote_number,
            product_code,
            product_description,
            quantity,
            quantity_kg,
            status_rotulagem,
            observacoes,
            created_by,
            to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at,
            to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
        "#
    )
    .bind(&payload.data_programada)
    .bind(&payload.tipo)
    .bind(ordem)
    .bind(&payload.lote_number)
    .bind(&payload.product_code)
    .bind(&payload.product_description)
    .bind(payload.quantity)
    .bind(payload.quantity_kg)
    .bind(status_rotulagem)
    .bind(&payload.observacoes)
    .bind(&payload.created_by)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| format!("Erro ao criar programação de rotulagem: {e}"))?;
    tx.commit().await.map_err(|e| format!("Erro ao confirmar a programação de rotulagem: {e}"))?;

    let acao_evt = super::eventos::mapear_evento_etapa(status_rotulagem, status_rotulagem == "EM_ESPERA");
    super::eventos::registrar_evento_pool(
        pool,
        &super::eventos::EventoEtapaInput {
            lote_number: &payload.lote_number,
            codigo_produto: Some(&payload.product_code),
            etapa: "rotulagem",
            evento: acao_evt,
            motivo_codigo: payload.observacoes.as_deref(),
            detalhe: Some(&payload.tipo),
            operador: payload.created_by.as_deref(),
        },
    )
    .await;

    Ok(ProgramacaoRotulagemItem {
        id: row.try_get::<i64, _>("id").or_else(|_| row.try_get::<i32, _>("id").map(|v| v as i64)).unwrap_or(0),
        data_programada: row.try_get("data_programada").unwrap_or_default(),
        tipo: row.try_get("tipo").unwrap_or_default(),
        ordem: row.try_get("ordem").unwrap_or(1),
        lote_number: row.try_get("lote_number").unwrap_or_default(),
        product_code: row.try_get("product_code").unwrap_or_default(),
        product_description: row.try_get("product_description").unwrap_or_default(),
        quantity: row.try_get("quantity").unwrap_or(0.0),
        quantity_kg: row.try_get("quantity_kg").unwrap_or(0.0),
        status_rotulagem: row.try_get("status_rotulagem").unwrap_or_default(),
        observacoes: row.try_get("observacoes").ok(),
        created_by: row.try_get("created_by").ok(),
        created_at: row.try_get("created_at").unwrap_or_default(),
        updated_at: row.try_get("updated_at").unwrap_or_default(),
    })
}

pub async fn delete_programacao_rotulagem(pool: &PgPool, id: i64) -> Result<(), String> {
    sqlx::query("DELETE FROM programacao_rotulagem WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao remover programação de rotulagem: {e}"))?;
    Ok(())
}

pub async fn delete_programacao_rotulagem_by_lote(pool: &PgPool, lote_number: &str) -> Result<(), String> {
    sqlx::query("DELETE FROM programacao_rotulagem WHERE lote_number = $1")
        .bind(lote_number)
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao remover programação de rotulagem do lote: {e}"))?;
    Ok(())
}

pub async fn reorder_programacao_rotulagem(
    pool: &PgPool,
    payload: &ReorderProgramacaoRotulagemPayload,
) -> Result<(), String> {
    let mut tx = pool.begin().await.map_err(|e| format!("Erro ao iniciar a reordenação: {e}"))?;
    for item in &payload.items {
        sqlx::query(
            "UPDATE programacao_rotulagem SET ordem = $1, tipo = $2, updated_at = NOW() WHERE id = $3"
        )
        .bind(item.ordem)
        .bind(&item.tipo)
        .bind(item.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Erro ao reordenar item de rotulagem {}: {e}", item.id))?;
    }
    tx.commit().await.map_err(|e| format!("Erro ao confirmar a reordenação: {e}"))?;
    Ok(())
}

/// Peso unitário (kg) pelo conteúdo cadastrado em `produtos` (regra única `peso_kg_de_conteudo`).
pub fn peso_unitario_conteudo_kg(conteudo_valor: Option<f64>, conteudo_unidade: Option<&str>) -> Option<f64> {
    crate::core::regras_produto::peso_kg_de_conteudo(conteudo_valor, conteudo_unidade)
}

/// Auditoria somente leitura dos lotes: aponta onde a mesma ordem pode estar aparecendo duas vezes
/// (planejamento sem lote ERP x lote ERP já mexido nos quadros), lotes ERP digitados que não existem
/// e o mesmo lote + produto em mais de uma ordem do planejamento. Não corrige nada.
pub async fn auditoria_lotes(pool: &PgPool) -> Result<serde_json::Value, String> {
    use serde_json::json;

    let pares = sqlx::query(
        r#"
        SELECT DISTINCT
            c.lote_number AS lote_erp,
            pp.id AS planning_id,
            pp.codigo_produto,
            pp.descricao,
            to_char(pp.data_planejada, 'YYYY-MM-DD') AS data_planejada,
            pp.quantidade_planejada::float8 AS kg,
            to_char((COALESCE(c.data_producao, c.updated_at) AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS data_lote
        FROM lote_custom_status c
        JOIN stock_movements sm
          ON sm.document_number = c.lote_number AND sm.item_type = 'produto' AND sm.movement_type = 'entrada'
        JOIN producao_planejamento_semanal pp ON pp.codigo_produto = sm.item_code
        WHERE c.lote_number !~* '^(PLAN_|PL-)'
          AND (pp.lote_erp IS NULL OR TRIM(pp.lote_erp) = '')
          AND (pp.ordem_status IS NULL OR pp.ordem_status <> 'cancelado')
          AND NOT EXISTS (
              SELECT 1 FROM producao_planejamento_semanal pq WHERE TRIM(pq.lote_erp) = c.lote_number
          )
          AND ABS(pp.data_planejada - (COALESCE(c.data_producao, c.updated_at) AT TIME ZONE 'America/Sao_Paulo')::date) <= 7
        ORDER BY data_planejada DESC
        LIMIT 200
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro na auditoria (pares PLAN x ERP): {e}"))?;

    let inexistentes = sqlx::query(
        r#"
        SELECT pp.id AS planning_id,
               TRIM(pp.lote_erp) AS lote_erp,
               pp.codigo_produto,
               pp.descricao,
               to_char(pp.data_planejada, 'YYYY-MM-DD') AS data_planejada
        FROM producao_planejamento_semanal pp
        WHERE pp.lote_erp IS NOT NULL AND TRIM(pp.lote_erp) <> ''
          AND (pp.ordem_status IS NULL OR pp.ordem_status <> 'cancelado')
          AND pp.updated_at < NOW() - INTERVAL '6 hours'
          AND NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE sm.document_number = TRIM(pp.lote_erp))
          AND NOT EXISTS (SELECT 1 FROM erp_lotes_laudos ell WHERE ell.lote = TRIM(pp.lote_erp))
        ORDER BY pp.data_planejada DESC
        LIMIT 200
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro na auditoria (lote ERP inexistente): {e}"))?;

    let repetidos = sqlx::query(
        r#"
        SELECT TRIM(pp.lote_erp) AS lote_erp,
               pp.codigo_produto,
               COUNT(*)::int8 AS ordens,
               array_agg(pp.id ORDER BY pp.created_at) AS planning_ids,
               SUM(pp.quantidade_planejada)::float8 AS kg_total
        FROM producao_planejamento_semanal pp
        WHERE pp.lote_erp IS NOT NULL AND TRIM(pp.lote_erp) <> ''
          AND (pp.ordem_status IS NULL OR pp.ordem_status <> 'cancelado')
        GROUP BY TRIM(pp.lote_erp), pp.codigo_produto
        HAVING COUNT(*) > 1
        ORDER BY COUNT(*) DESC
        LIMIT 200
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro na auditoria (lote repetido): {e}"))?;

    let txt = |r: &sqlx::postgres::PgRow, c: &str| r.try_get::<Option<String>, _>(c).ok().flatten();
    let num = |r: &sqlx::postgres::PgRow, c: &str| r.try_get::<Option<f64>, _>(c).ok().flatten();

    let pares_json: Vec<serde_json::Value> = pares
        .iter()
        .map(|r| {
            json!({
                "loteErp": txt(r, "lote_erp"),
                "planningId": txt(r, "planning_id"),
                "codigoProduto": txt(r, "codigo_produto"),
                "descricao": txt(r, "descricao"),
                "dataPlanejada": txt(r, "data_planejada"),
                "dataLote": txt(r, "data_lote"),
                "kg": num(r, "kg"),
            })
        })
        .collect();

    let inexistentes_json: Vec<serde_json::Value> = inexistentes
        .iter()
        .map(|r| {
            json!({
                "planningId": txt(r, "planning_id"),
                "loteErp": txt(r, "lote_erp"),
                "codigoProduto": txt(r, "codigo_produto"),
                "descricao": txt(r, "descricao"),
                "dataPlanejada": txt(r, "data_planejada"),
            })
        })
        .collect();

    let repetidos_json: Vec<serde_json::Value> = repetidos
        .iter()
        .map(|r| {
            json!({
                "loteErp": txt(r, "lote_erp"),
                "codigoProduto": txt(r, "codigo_produto"),
                "ordens": r.try_get::<Option<i64>, _>("ordens").ok().flatten().unwrap_or(0),
                "planningIds": r.try_get::<Option<Vec<String>>, _>("planning_ids").ok().flatten().unwrap_or_default(),
                "kgTotal": num(r, "kg_total"),
            })
        })
        .collect();

    Ok(json!({
        "paresPlanErp": pares_json,
        "loteErpInexistente": inexistentes_json,
        "loteRepetido": repetidos_json,
        "total": pares_json.len() + inexistentes_json.len() + repetidos_json.len(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn peso_unitario_le_conteudo_cadastrado() {
        let casos: [(Option<f64>, Option<&str>, Option<f64>); 8] = [
            (Some(350.0), Some("ml"), Some(0.35)),
            (Some(2.5), Some("l"), Some(2.5)),
            (Some(15.0), Some("l"), Some(15.0)),
            (Some(500.0), Some("g"), Some(0.5)),
            (Some(1.0), Some("kg"), Some(1.0)),
            (Some(905.0), Some("g"), Some(0.905)),
            (None, None, None),
            (Some(0.0), Some("ml"), None),
        ];
        for (cv, cu, esperado) in casos {
            let v = peso_unitario_conteudo_kg(cv, cu);
            match (v, esperado) {
                (Some(v), Some(e)) => assert!((v - e).abs() < 1e-9, "{cv:?} {cu:?}: {v} != {e}"),
                (None, None) => {}
                _ => panic!("{cv:?} {cu:?}: {v:?} != {esperado:?}"),
            }
        }
    }

    #[test]
    fn data_agendada_sem_fuso_vale_sao_paulo() {
        assert_eq!(normalizar_data_agendada("2026-10-24").unwrap(), "2026-10-24T08:00:00-03:00");
        assert_eq!(normalizar_data_agendada("2026-10-24T14:30").unwrap(), "2026-10-24T14:30:00-03:00");
        assert_eq!(normalizar_data_agendada("2026-10-24 14:30:15").unwrap(), "2026-10-24T14:30:15-03:00");
        assert_eq!(normalizar_data_agendada("2026-10-24T14:30:00+00:00").unwrap(), "2026-10-24T14:30:00+00:00");
        assert_eq!(normalizar_data_agendada("amanhã").unwrap_err().status, axum::http::StatusCode::UNPROCESSABLE_ENTITY);
    }

    #[test]
    fn campo_distingue_ausente_de_null() {
        let p: SaveLoteTimestampsPayload = serde_json::from_value(json!({ "dataProducao": null, "dataEnvase": "2026-10-24" })).unwrap();
        assert!(p.data_pesagem.is_none(), "ausente");
        assert_eq!(p.data_producao, Some(None), "null explícito");
        assert_eq!(p.data_envase, Some(Some("2026-10-24".to_string())));
    }

    async fn pool_de_teste() -> PgPool {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        for ddl in [
            "CREATE TABLE IF NOT EXISTS lote_custom_status (lote_number TEXT PRIMARY KEY, custom_status TEXT NOT NULL)",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS category TEXT",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS updated_by TEXT",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS notes TEXT",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_pesagem TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_producao TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_liberado_envase TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_envase TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_rotulagem TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_finalizada TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_em_espera TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS data_previsao TIMESTAMPTZ",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS motivo_espera TEXT",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS is_terceirizado BOOLEAN DEFAULT FALSE",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS ficha_ordem JSONB DEFAULT '{}'::jsonb",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS quantidade_envasada_parcial NUMERIC(15, 4) DEFAULT 0",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS historico_reagendamentos JSONB DEFAULT '[]'::jsonb",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS quadros_ocultos JSONB DEFAULT '[]'::jsonb",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS etapas_status JSONB DEFAULT '{}'::jsonb",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS insumo_faltante_codigo TEXT",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS insumo_faltante_descricao TEXT",
            "ALTER TABLE lote_custom_status ADD COLUMN IF NOT EXISTS fornecedor_terceirizado TEXT",
            "CREATE TABLE IF NOT EXISTS lote_status_history (id BIGSERIAL PRIMARY KEY, lote_number TEXT NOT NULL, status TEXT NOT NULL, \
             category TEXT, changed_by TEXT, changed_at TIMESTAMPTZ DEFAULT NOW(), notes TEXT)",
            "ALTER TABLE lote_status_history ADD COLUMN IF NOT EXISTS category TEXT",
            "ALTER TABLE lote_status_history ADD COLUMN IF NOT EXISTS changed_by TEXT",
            "ALTER TABLE lote_status_history ADD COLUMN IF NOT EXISTS changed_at TIMESTAMPTZ DEFAULT NOW()",
            "ALTER TABLE lote_status_history ADD COLUMN IF NOT EXISTS notes TEXT",
            "CREATE TABLE IF NOT EXISTS programacao_envase (id BIGSERIAL PRIMARY KEY, lote_number TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS terceirizados_solicitacoes (id BIGSERIAL PRIMARY KEY, product_code TEXT NOT NULL, \
             quantity NUMERIC NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'SOLICITADO', lote_number TEXT)",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS vinculado_em TIMESTAMPTZ",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_embalagem BOOLEAN DEFAULT FALSE",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_materia_prima BOOLEAN DEFAULT FALSE",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS status_em TIMESTAMPTZ",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS cancelado_em TIMESTAMPTZ",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS cancelado_por TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS finalizado_em TIMESTAMPTZ",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS quantity_kg NUMERIC",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS quantity_un NUMERIC",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS unit TEXT DEFAULT 'UN'",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS product_description TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS fornecedor TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS previsao_entrega DATE",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS observacoes TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS solicitado_por TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_embalagem_por TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_embalagem_em TIMESTAMPTZ",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_materia_prima_por TEXT",
            "ALTER TABLE terceirizados_solicitacoes ADD COLUMN IF NOT EXISTS aprovacao_materia_prima_em TIMESTAMPTZ",
            "CREATE TABLE IF NOT EXISTS producao_fila_demandas (id TEXT PRIMARY KEY, codigo_produto TEXT NOT NULL, descricao TEXT NOT NULL, \
             quantidade NUMERIC(12, 3) NOT NULL, unidade TEXT NOT NULL DEFAULT 'un', quantidade_kg NUMERIC(12, 3), origem_demanda TEXT NOT NULL, \
             linha_envase TEXT, base_codigo TEXT, base_nome TEXT, observacoes TEXT, prioridade INTEGER DEFAULT 1, \
             created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP)",
            "ALTER TABLE producao_fila_demandas ADD COLUMN IF NOT EXISTS terceirizado_solicitacao_id BIGINT",
            "CREATE TABLE IF NOT EXISTS producao_auditoria (id BIGSERIAL PRIMARY KEY, quando TIMESTAMPTZ NOT NULL DEFAULT NOW(), \
             usuario TEXT NOT NULL, acao TEXT NOT NULL, alvo TEXT NOT NULL DEFAULT '', detalhe JSONB NOT NULL DEFAULT '{}'::jsonb)",
        ] {
            sqlx::query(ddl).execute(&pool).await.unwrap();
        }
        pool
    }

    async fn limpar_lotes(pool: &PgPool, lotes: &[&str]) {
        for l in lotes {
            sqlx::query("DELETE FROM lote_custom_status WHERE lote_number = $1").bind(l).execute(pool).await.unwrap();
            sqlx::query("DELETE FROM lote_status_history WHERE lote_number = $1").bind(l).execute(pool).await.unwrap();
        }
    }

    /// A expressão de peso unitário do SQL da listagem dá o mesmo resultado que a função em Rust.
    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn peso_unitario_do_sql_igual_ao_do_rust() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        for (cv, cu) in [
            (Some(350.0), Some("ml")),
            (Some(2.5), Some("l")),
            (Some(500.0), Some("g")),
            (Some(1.0), Some("kg")),
            (Some(905.0), Some("g")),
            (None, None),
            (Some(500.0), Some("un")),
        ] {
            let sql: Option<f64> = sqlx::query_scalar(
                r#"SELECT CASE
                       WHEN $1::float8 IS NOT NULL AND $1::float8 > 0 THEN
                           $1::float8 * (
                               CASE
                                   WHEN UPPER(TRIM(COALESCE($2::text, ''))) IN ('KG', 'L') THEN 1.0
                                   WHEN UPPER(TRIM(COALESCE($2::text, ''))) IN ('G', 'GR', 'ML') THEN 0.001
                                   ELSE NULL
                               END
                           )
                       ELSE NULL
                   END::float8"#,
            )
            .bind(cv)
            .bind(cu)
            .fetch_one(&pool)
            .await
            .unwrap();
            let rust = peso_unitario_conteudo_kg(cv, cu);
            match (sql, rust) {
                (Some(a), Some(b)) => assert!((a - b).abs() < 1e-9, "{cv:?} {cu:?}: sql {a} != rust {b}"),
                (None, None) => {}
                _ => panic!("{cv:?} {cu:?}: sql {sql:?} != rust {rust:?}"),
            }
        }
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn timestamps_so_muda_o_que_foi_enviado() {
        let pool = pool_de_teste().await;
        limpar_lotes(&pool, &["TST-ACP-TS"]).await;
        let completo: SaveLoteTimestampsPayload = serde_json::from_value(json!({
            "loteNumber": "TST-ACP-TS", "updatedBy": "t",
            "dataPesagem": "2026-10-20T10:00:00Z", "dataProducao": "2026-10-21T10:00:00Z", "dataEnvase": "2026-10-22T10:00:00Z"
        })).unwrap();
        save_lote_timestamps(&pool, &completo).await.unwrap();

        // só a produção muda: pesagem e envase ficam
        let so_producao: SaveLoteTimestampsPayload = serde_json::from_value(json!({
            "loteNumber": "TST-ACP-TS", "updatedBy": "t", "dataProducao": "2026-10-25T10:00:00Z"
        })).unwrap();
        save_lote_timestamps(&pool, &so_producao).await.unwrap();
        let r = sqlx::query("SELECT to_char(data_pesagem AT TIME ZONE 'UTC','YYYY-MM-DD') AS p, to_char(data_producao AT TIME ZONE 'UTC','YYYY-MM-DD') AS d, \
                             to_char(data_envase AT TIME ZONE 'UTC','YYYY-MM-DD') AS e FROM lote_custom_status WHERE lote_number = 'TST-ACP-TS'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!(r.get::<Option<String>, _>("p").as_deref(), Some("2026-10-20"), "pesagem preservada");
        assert_eq!(r.get::<Option<String>, _>("d").as_deref(), Some("2026-10-25"));
        assert_eq!(r.get::<Option<String>, _>("e").as_deref(), Some("2026-10-22"), "envase preservado");

        // null explícito limpa só aquele campo
        let limpa: SaveLoteTimestampsPayload = serde_json::from_value(json!({ "loteNumber": "TST-ACP-TS", "dataEnvase": null })).unwrap();
        save_lote_timestamps(&pool, &limpa).await.unwrap();
        let r = sqlx::query("SELECT data_pesagem IS NOT NULL AS p, data_envase IS NULL AS e FROM lote_custom_status WHERE lote_number = 'TST-ACP-TS'")
            .fetch_one(&pool).await.unwrap();
        assert!(r.get::<bool, _>("p") && r.get::<bool, _>("e"));

        // data inválida e corpo vazio: 422, nada muda
        let ruim: SaveLoteTimestampsPayload = serde_json::from_value(json!({ "loteNumber": "TST-ACP-TS", "dataPesagem": "ontem" })).unwrap();
        assert_eq!(save_lote_timestamps(&pool, &ruim).await.unwrap_err().status, axum::http::StatusCode::UNPROCESSABLE_ENTITY);
        let vazio: SaveLoteTimestampsPayload = serde_json::from_value(json!({ "loteNumber": "TST-ACP-TS" })).unwrap();
        assert!(save_lote_timestamps(&pool, &vazio).await.is_err());
        limpar_lotes(&pool, &["TST-ACP-TS"]).await;
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn upsert_status_preserva_o_que_nao_veio() {
        let pool = pool_de_teste().await;
        limpar_lotes(&pool, &["TST-ACP-UP"]).await;
        let esp: SaveLoteCustomStatusPayload = serde_json::from_value(json!({
            "loteNumber": "TST-ACP-UP", "customStatus": "Em Espera", "category": "Caldeira", "updatedBy": "t",
            "motivoEspera": "Falta de frasco", "insumoFaltanteCodigo": "9.1", "insumoFaltanteDescricao": "Frasco"
        })).unwrap();
        upsert_status(&pool, &esp).await.unwrap();

        // só o status: categoria, motivo e insumo continuam
        let so_status: SaveLoteCustomStatusPayload = serde_json::from_value(json!({
            "loteNumber": "TST-ACP-UP", "customStatus": "Produzido", "updatedBy": "t"
        })).unwrap();
        upsert_status(&pool, &so_status).await.unwrap();
        let r = sqlx::query("SELECT custom_status, category, motivo_espera, insumo_faltante_codigo, insumo_faltante_descricao, data_em_espera IS NOT NULL AS espera \
                             FROM lote_custom_status WHERE lote_number = 'TST-ACP-UP'").fetch_one(&pool).await.unwrap();
        assert_eq!(r.get::<String, _>("custom_status"), "Produzido");
        assert_eq!(r.get::<Option<String>, _>("category").as_deref(), Some("Caldeira"));
        assert_eq!(r.get::<Option<String>, _>("motivo_espera").as_deref(), Some("Falta de frasco"));
        assert_eq!(r.get::<Option<String>, _>("insumo_faltante_codigo").as_deref(), Some("9.1"));
        assert_eq!(r.get::<Option<String>, _>("insumo_faltante_descricao").as_deref(), Some("Frasco"));
        assert!(r.get::<bool, _>("espera"));

        // sem customStatus: o status do lote fica; só a categoria muda
        let so_categoria: SaveLoteCustomStatusPayload = serde_json::from_value(json!({ "loteNumber": "TST-ACP-UP", "category": "Outra" })).unwrap();
        upsert_status(&pool, &so_categoria).await.unwrap();
        let (st, cat): (String, Option<String>) = sqlx::query_as("SELECT custom_status, category FROM lote_custom_status WHERE lote_number = 'TST-ACP-UP'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!((st.as_str(), cat.as_deref()), ("Produzido", Some("Outra")));

        // null explícito limpa
        let limpa: SaveLoteCustomStatusPayload = serde_json::from_value(json!({
            "loteNumber": "TST-ACP-UP", "customStatus": "Produzido", "updatedBy": "t",
            "category": null, "motivoEspera": null, "insumoFaltanteCodigo": null, "insumoFaltanteDescricao": null
        })).unwrap();
        upsert_status(&pool, &limpa).await.unwrap();
        let r = sqlx::query("SELECT category, motivo_espera, insumo_faltante_codigo, data_em_espera FROM lote_custom_status WHERE lote_number = 'TST-ACP-UP'")
            .fetch_one(&pool).await.unwrap();
        assert!(r.get::<Option<String>, _>("category").is_none());
        assert!(r.get::<Option<String>, _>("motivo_espera").is_none());
        assert!(r.get::<Option<String>, _>("insumo_faltante_codigo").is_none());
        assert!(r.get::<Option<chrono::DateTime<chrono::Utc>>, _>("data_em_espera").is_none());

        // histórico traz o status anterior
        let notas: Vec<Option<String>> = sqlx::query_scalar("SELECT notes FROM lote_status_history WHERE lote_number = 'TST-ACP-UP' ORDER BY id")
            .fetch_all(&pool).await.unwrap();
        assert_eq!(notas.len(), 4);
        assert!(notas[1].as_deref().unwrap_or("").contains("Anterior: Em Espera"));
        limpar_lotes(&pool, &["TST-ACP-UP"]).await;
    }

    async fn garantir_programacoes(pool: &PgPool) {
        for ddl in [
            "CREATE TABLE IF NOT EXISTS programacao_envase (id BIGSERIAL PRIMARY KEY, lote_number TEXT NOT NULL)",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS is_colorido BOOLEAN NOT NULL DEFAULT FALSE",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS cor VARCHAR(50)",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS data_programada DATE",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS linha VARCHAR(20)",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS ordem INTEGER DEFAULT 1",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS product_code VARCHAR(100)",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS product_description TEXT",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS quantity DOUBLE PRECISION DEFAULT 0",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS quantity_kg DOUBLE PRECISION DEFAULT 0",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS categoria_envase VARCHAR(50)",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS status_envase VARCHAR(50) DEFAULT 'PROGRAMADO'",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS observacoes TEXT",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS created_by VARCHAR(100)",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW()",
            "ALTER TABLE programacao_envase ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()",
            "CREATE TABLE IF NOT EXISTS programacao_rotulagem (id BIGSERIAL PRIMARY KEY, lote_number TEXT NOT NULL)",
        ] {
            sqlx::query(ddl).execute(pool).await.unwrap();
        }
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn finalizar_lote_tira_das_duas_programacoes() {
        let pool = pool_de_teste().await;
        garantir_programacoes(&pool).await;
        limpar_lotes(&pool, &["TST-ACP-FIN"]).await;
        for t in ["programacao_envase", "programacao_rotulagem"] {
            sqlx::query(&format!("DELETE FROM {t} WHERE lote_number IN ('TST-ACP-FIN', 'TST-ACP-OUTRO')")).execute(&pool).await.unwrap();
            for l in ["TST-ACP-FIN", "TST-ACP-OUTRO"] {
                // Colunas obrigatórias no esquema da migração 064 (banco novo / CI).
                let (cols, vals) = if t == "programacao_envase" {
                    ("linha, categoria_envase", "'L1', 'TESTE'")
                } else {
                    ("tipo", "'MANUAL'")
                };
                sqlx::query(&format!(
                    "INSERT INTO {t} (lote_number, data_programada, {cols}, product_code, product_description) \
                     VALUES ($1, CURRENT_DATE, {vals}, 'TST', 'teste')"
                ))
                .bind(l)
                .execute(&pool)
                .await
                .unwrap();
            }
        }
        let fin: SaveLoteCustomStatusPayload = serde_json::from_value(json!({
            "loteNumber": "TST-ACP-FIN", "customStatus": "Ordem Finalizada", "updatedBy": "t"
        })).unwrap();
        upsert_status(&pool, &fin).await.unwrap();
        for t in ["programacao_envase", "programacao_rotulagem"] {
            let n: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {t} WHERE lote_number = 'TST-ACP-FIN'")).fetch_one(&pool).await.unwrap();
            assert_eq!(n, 0, "{t}: lote finalizado sai da programação");
            let outro: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {t} WHERE lote_number = 'TST-ACP-OUTRO'")).fetch_one(&pool).await.unwrap();
            assert_eq!(outro, 1, "{t}: outro lote não é mexido");
            sqlx::query(&format!("DELETE FROM {t} WHERE lote_number = 'TST-ACP-OUTRO'")).execute(&pool).await.unwrap();
        }
        limpar_lotes(&pool, &["TST-ACP-FIN"]).await;
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn laudo_aprovado_libera_envase_sem_zeros_a_esquerda() {
        let pool = pool_de_teste().await;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS erp_lotes_laudos (lote TEXT NOT NULL, product_code TEXT NOT NULL, ph FLOAT8, viscosidade FLOAT8, \
             densidade FLOAT8, viscosidade_24h FLOAT8, fabricado_por TEXT, autorizado_por TEXT, responsavel TEXT, resultado TEXT, \
             data_inspecao TEXT, data_lote TEXT, data_pesado TEXT, data_envase TEXT, quantidade_kg FLOAT8, unidades FLOAT8, \
             observacoes TEXT, updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (lote, product_code))",
        ).execute(&pool).await.unwrap();
        let lotes = ["987654321", "987654322"];
        let laudos = ["00987654321", "00987654322"];
        limpar_lotes(&pool, &lotes).await;
        sqlx::query("DELETE FROM erp_lotes_laudos WHERE lote = ANY($1)").bind(&laudos[..]).execute(&pool).await.unwrap();
        for (l, ld, res) in [(lotes[0], laudos[0], "AP"), (lotes[1], laudos[1], "RP")] {
            sqlx::query("INSERT INTO lote_custom_status (lote_number, custom_status) VALUES ($1, 'Produzido')")
                .bind(l).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO erp_lotes_laudos (lote, product_code, resultado) VALUES ($1, 'TST-LAUDO', $2)")
                .bind(ld).bind(res).execute(&pool).await.unwrap();
        }
        let params: AcompanhamentoQueryParams = serde_json::from_value(json!({ "search": "98765432" })).unwrap();
        let itens = list_acompanhamento(&pool, &params).await.unwrap();
        let achou = |n: &str| itens.iter().find(|i| i.lote_number == n).map(|i| i.liberado_envase_laudo);
        assert_eq!(achou("987654321"), Some(true), "laudo AP gravado com zeros libera o lote");
        assert_eq!(achou("987654322"), Some(false), "laudo RP não libera");
        limpar_lotes(&pool, &lotes).await;
        sqlx::query("DELETE FROM erp_lotes_laudos WHERE lote = ANY($1)").bind(&laudos[..]).execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn atualizar_envase_sem_cor_nem_status_preserva_o_gravado() {
        let pool = pool_de_teste().await;
        garantir_programacoes(&pool).await;
        sqlx::query("DELETE FROM programacao_envase WHERE lote_number = 'TST-ACP-ENV'").execute(&pool).await.unwrap();
        let novo: SaveProgramacaoEnvasePayload = serde_json::from_value(json!({
            "dataProgramada": "2026-10-26", "linha": "Linha 1", "loteNumber": "TST-ACP-ENV", "categoriaEnvase": "Shampoo",
            "isColorido": true, "cor": "Azul", "statusEnvase": "EM_ENVASE", "observacoes": "obs"
        })).unwrap();
        let criado = save_programacao_envase(&pool, &novo).await.unwrap();
        // muda só a linha: nenhum dos campos opcionais é enviado
        let move_linha: SaveProgramacaoEnvasePayload = serde_json::from_value(json!({
            "id": criado.id, "dataProgramada": "2026-10-26", "linha": "Linha 2", "loteNumber": "TST-ACP-ENV", "categoriaEnvase": "Shampoo"
        })).unwrap();
        let r = save_programacao_envase(&pool, &move_linha).await.unwrap();
        assert_eq!(r.linha, "Linha 2");
        assert!(r.is_colorido, "is_colorido preservado");
        assert_eq!(r.cor.as_deref(), Some("Azul"));
        assert_eq!(r.status_envase, "EM_ENVASE");
        assert_eq!(r.observacoes.as_deref(), Some("obs"));
        sqlx::query("DELETE FROM programacao_envase WHERE lote_number = 'TST-ACP-ENV'").execute(&pool).await.unwrap();
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn redefinir_status_e_em_2_passos_e_deixa_historico() {
        let pool = pool_de_teste().await;
        limpar_lotes(&pool, &["TST-ACP-DEL"]).await;
        sqlx::query("INSERT INTO lote_custom_status (lote_number, custom_status, category) VALUES ('TST-ACP-DEL', 'Envase', 'Produção')")
            .execute(&pool).await.unwrap();
        let lotes = vec!["TST-ACP-DEL".to_string(), "TST-ACP-NAO-EXISTE".to_string()];

        let previa = apagar_status_lotes(&pool, &lotes, None, "t", false).await.unwrap();
        assert!(previa.previa);
        assert_eq!(previa.resultado.len(), 1);
        assert_eq!(previa.resultado[0].status_anterior, "Envase");
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM lote_custom_status WHERE lote_number = 'TST-ACP-DEL'").fetch_one(&pool).await.unwrap();
        assert_eq!(n, 1, "a prévia não apaga");

        let sem_motivo = apagar_status_lotes(&pool, &lotes, Some(" "), "t", true).await.unwrap_err();
        assert_eq!(sem_motivo.codigo, "invalido");
        let feito = apagar_status_lotes(&pool, &lotes, Some("lote criado por engano"), "t", true).await.unwrap();
        assert!(!feito.previa);
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM lote_custom_status WHERE lote_number = 'TST-ACP-DEL'").fetch_one(&pool).await.unwrap();
        assert_eq!(n, 0);
        let nota: String = sqlx::query_scalar("SELECT notes FROM lote_status_history WHERE lote_number = 'TST-ACP-DEL' AND status = 'Status Removido'")
            .fetch_one(&pool).await.unwrap();
        assert!(nota.contains("Anterior: Envase"));
        assert!(apagar_status_lotes(&pool, &[], Some("x"), "t", true).await.is_err());
        limpar_lotes(&pool, &["TST-ACP-DEL"]).await;
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn cancelar_solicitacao_so_desmarca_o_lote_vinculado() {
        let pool = pool_de_teste().await;
        limpar_lotes(&pool, &["TST-ACP-T1", "TST-ACP-T2", "TST-ACP-T3"]).await;
        sqlx::query("DELETE FROM terceirizados_solicitacoes WHERE product_code = 'TST-ACP-PROD'").execute(&pool).await.unwrap();
        for l in ["TST-ACP-T1", "TST-ACP-T2", "TST-ACP-T3"] {
            sqlx::query("INSERT INTO lote_custom_status (lote_number, custom_status, is_terceirizado) VALUES ($1, 'Aberto', TRUE)")
                .bind(l).execute(&pool).await.unwrap();
        }
        // T1: solicitação própria; T2: marcado à mão; T3: tem outra solicitação ativa além da que será excluída
        let s1: i64 = sqlx::query_scalar("INSERT INTO terceirizados_solicitacoes (product_code, quantity, lote_number, status) VALUES ('TST-ACP-PROD', 1, 'TST-ACP-T1', 'VINCULADO') RETURNING id")
            .fetch_one(&pool).await.unwrap();
        let s3a: i64 = sqlx::query_scalar("INSERT INTO terceirizados_solicitacoes (product_code, quantity, lote_number, status) VALUES ('TST-ACP-PROD', 1, 'TST-ACP-T3', 'VINCULADO') RETURNING id")
            .fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO terceirizados_solicitacoes (product_code, quantity, lote_number, status) VALUES ('TST-ACP-PROD', 1, 'TST-ACP-T3', 'VINCULADO')")
            .execute(&pool).await.unwrap();

        cancelar_solicitacao_terceirizado(&pool, s1, None, "t", true).await.unwrap();
        cancelar_solicitacao_terceirizado(&pool, s3a, None, "t", true).await.unwrap();
        let marca = |l: &'static str| {
            let pool = pool.clone();
            async move {
                sqlx::query_scalar::<_, Option<bool>>("SELECT is_terceirizado FROM lote_custom_status WHERE lote_number = $1")
                    .bind(l).fetch_one(&pool).await.unwrap().unwrap_or(false)
            }
        };
        assert!(!marca("TST-ACP-T1").await, "o lote da solicitação cancelada é desmarcado");
        assert!(marca("TST-ACP-T2").await, "outro lote do mesmo produto não é tocado");
        assert!(marca("TST-ACP-T3").await, "lote com outra solicitação ativa continua marcado");
        sqlx::query("DELETE FROM terceirizados_solicitacoes WHERE product_code = 'TST-ACP-PROD'").execute(&pool).await.unwrap();
        limpar_lotes(&pool, &["TST-ACP-T1", "TST-ACP-T2", "TST-ACP-T3"]).await;
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn desvincular_volta_para_aprovado_quando_as_duas_aprovacoes_estao_marcadas() {
        let pool = pool_de_teste().await;
        sqlx::query("DELETE FROM terceirizados_solicitacoes WHERE product_code LIKE 'TST-DESV-%'").execute(&pool).await.unwrap();
        let mut ids = Vec::new();
        for (cod, emb, mat) in [("TST-DESV-A", true, true), ("TST-DESV-B", true, false)] {
            let id: i64 = sqlx::query_scalar(
                "INSERT INTO terceirizados_solicitacoes (product_code, quantity, status, lote_number, aprovacao_embalagem, aprovacao_materia_prima, vinculado_em) \
                 VALUES ($1, 1, 'VINCULADO', 'TST-DESV-LOTE', $2, $3, NOW()) RETURNING id",
            )
            .bind(cod).bind(emb).bind(mat)
            .fetch_one(&pool).await.unwrap();
            ids.push(id);
        }
        for id in &ids {
            desvincular_terceirizado_lote(&pool, *id, "t", true).await.unwrap();
        }
        let st: Vec<(String, Option<String>)> = sqlx::query_as(
            "SELECT status, lote_number FROM terceirizados_solicitacoes WHERE id = ANY($1) ORDER BY product_code",
        )
        .bind(&ids).fetch_all(&pool).await.unwrap();
        assert_eq!(st[0], ("APROVADO".to_string(), None));
        assert_eq!(st[1], ("SOLICITADO".to_string(), None));
        sqlx::query("DELETE FROM terceirizados_solicitacoes WHERE product_code LIKE 'TST-DESV-%'").execute(&pool).await.unwrap();
        limpar_lotes(&pool, &["TST-DESV-LOTE"]).await;
    }

    fn payload_terc(cod: &str, lote: Option<&str>) -> CreateTerceirizadoSolicitacaoPayload {
        serde_json::from_value(json!({
            "productCode": cod, "productDescription": "TESTE TERC 500ML", "quantity": 10, "unit": "UN",
            "quantityKg": 5.0, "quantityUn": 10.0, "loteNumber": lote
        }))
        .unwrap()
    }

    async fn limpar_terc(pool: &PgPool, prefixo: &str) {
        sqlx::query("DELETE FROM producao_fila_demandas WHERE terceirizado_solicitacao_id IN (SELECT id FROM terceirizados_solicitacoes WHERE product_code LIKE $1)")
            .bind(format!("{prefixo}%")).execute(pool).await.unwrap();
        sqlx::query("DELETE FROM terceirizados_solicitacoes WHERE product_code LIKE $1")
            .bind(format!("{prefixo}%")).execute(pool).await.unwrap();
    }

    #[test]
    fn transicoes_de_status_do_terceirizado() {
        let ciclo = ["SOLICITADO", "APROVADO", "VINCULADO", "EM_FABRICACAO", "ENTREGUE", "FINALIZADO"];
        for w in ciclo.windows(2) {
            assert!(transicao_permitida(w[0], w[1]), "{} -> {}", w[0], w[1]);
            assert!(!transicao_permitida(w[1], w[0]), "{} -> {} não volta", w[1], w[0]);
        }
        assert!(!transicao_permitida("VINCULADO", "ENTREGUE"), "não pula etapa");
        assert!(!transicao_permitida("SOLICITADO", "FINALIZADO"));
        for de in &ciclo[..5] {
            assert!(transicao_permitida(de, "CANCELADO"), "{de} -> CANCELADO");
        }
        assert!(!transicao_permitida("FINALIZADO", "CANCELADO"));
        assert!(!transicao_permitida("CANCELADO", "CANCELADO"));
        assert!(!transicao_permitida("CANCELADO", "SOLICITADO"));
        assert!(!transicao_permitida("XYZ", "CANCELADO"));
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn criar_terceirizado_so_grava_com_confirmar_e_entra_na_fila() {
        let pool = pool_de_teste().await;
        limpar_terc(&pool, "TST-TF-").await;
        let contar = |pool: PgPool| async move {
            let s: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM terceirizados_solicitacoes WHERE product_code = 'TST-TF-A'")
                .fetch_one(&pool).await.unwrap();
            let f: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_fila_demandas WHERE codigo_produto = 'TST-TF-A' AND origem_demanda = 'terceirizado'")
                .fetch_one(&pool).await.unwrap();
            (s, f)
        };
        let previa = criar_solicitacao_terceirizado(&pool, &payload_terc("TST-TF-A", None), "t", false).await.unwrap();
        assert!(previa.previa);
        assert!(previa.resultado["fila"]["aviso"].as_str().unwrap().contains("fila do Planejamento"));
        assert_eq!(contar(pool.clone()).await, (0, 0), "sem confirmar não grava nada");

        let r = criar_solicitacao_terceirizado(&pool, &payload_terc("TST-TF-A", None), "t", true).await.unwrap();
        let id = r.resultado["id"].as_i64().unwrap();
        assert_eq!(contar(pool.clone()).await, (1, 1));
        let (obs, sol, qtd): (String, i64, f64) = sqlx::query_as(
            "SELECT observacoes, terceirizado_solicitacao_id, quantidade::float8 FROM producao_fila_demandas WHERE codigo_produto = 'TST-TF-A'",
        ).fetch_one(&pool).await.unwrap();
        assert_eq!((obs, sol, qtd), (format!("Solicitação de terceirizado #{id}"), id, 10.0));
        let aud: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_auditoria WHERE acao = 'criar_solicitacao_terceirizado' AND alvo = $1")
            .bind(id.to_string()).fetch_one(&pool).await.unwrap();
        assert_eq!(aud, 1);
        limpar_terc(&pool, "TST-TF-").await;
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn cancelar_terceirizado_nao_apaga_e_tira_da_fila() {
        let pool = pool_de_teste().await;
        limpar_terc(&pool, "TST-TC-").await;
        limpar_lotes(&pool, &["TST-TC-LOTE"]).await;
        let r = criar_solicitacao_terceirizado(&pool, &payload_terc("TST-TC-A", Some("TST-TC-LOTE")), "t", true).await.unwrap();
        let id = r.resultado["id"].as_i64().unwrap();

        let previa = cancelar_solicitacao_terceirizado(&pool, id, Some("desistiu"), "t", false).await.unwrap();
        assert!(previa.previa);
        let st: String = sqlx::query_scalar("SELECT status FROM terceirizados_solicitacoes WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap();
        assert_eq!(st, "VINCULADO", "prévia não grava");

        cancelar_solicitacao_terceirizado(&pool, id, Some("desistiu"), "t", true).await.unwrap();
        let (st, obs, por): (String, Option<String>, Option<String>) = sqlx::query_as(
            "SELECT status, observacoes, cancelado_por FROM terceirizados_solicitacoes WHERE id = $1",
        ).bind(id).fetch_one(&pool).await.unwrap();
        assert_eq!(st, "CANCELADO", "a linha continua, como cancelada");
        assert_eq!(obs.as_deref(), Some("Cancelado: desistiu"));
        assert_eq!(por.as_deref(), Some("t"));
        let na_fila: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM producao_fila_demandas WHERE terceirizado_solicitacao_id = $1")
            .bind(id).fetch_one(&pool).await.unwrap();
        assert_eq!(na_fila, 0);
        let marca: Option<bool> = sqlx::query_scalar("SELECT is_terceirizado FROM lote_custom_status WHERE lote_number = 'TST-TC-LOTE'")
            .fetch_one(&pool).await.unwrap();
        assert_eq!(marca, Some(false));

        let e = cancelar_solicitacao_terceirizado(&pool, id, None, "t", true).await.unwrap_err();
        assert_eq!(e.status, axum::http::StatusCode::CONFLICT, "cancelar de novo é recusado");
        limpar_terc(&pool, "TST-TC-").await;
        limpar_lotes(&pool, &["TST-TC-LOTE"]).await;
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn status_do_terceirizado_recusa_pular_etapa_e_trava_vinculo() {
        let pool = pool_de_teste().await;
        limpar_terc(&pool, "TST-TS-").await;
        limpar_lotes(&pool, &["TST-TS-LOTE"]).await;
        let r = criar_solicitacao_terceirizado(&pool, &payload_terc("TST-TS-A", Some("TST-TS-LOTE")), "t", true).await.unwrap();
        let id = r.resultado["id"].as_i64().unwrap();

        let e = mudar_status_terceirizado(&pool, id, "ENTREGUE", None, "t", true).await.unwrap_err();
        assert_eq!(e.status, axum::http::StatusCode::CONFLICT, "VINCULADO -> ENTREGUE é recusado");
        mudar_status_terceirizado(&pool, id, "EM_FABRICACAO", None, "t", true).await.unwrap();

        let e = desvincular_terceirizado_lote(&pool, id, "t", true).await.unwrap_err();
        assert_eq!(e.status, axum::http::StatusCode::CONFLICT, "em fabricação não desvincula");
        let e = vincular_terceirizado_lote(&pool, id, "OUTRO", "t", true).await.unwrap_err();
        assert_eq!(e.status, axum::http::StatusCode::CONFLICT);
        let e = aprovar_terceirizado_solicitacao(&pool, id, "embalagem", true, "t", true).await.unwrap_err();
        assert_eq!(e.status, axum::http::StatusCode::CONFLICT);

        mudar_status_terceirizado(&pool, id, "ENTREGUE", None, "t", true).await.unwrap();
        mudar_status_terceirizado(&pool, id, "FINALIZADO", None, "t", true).await.unwrap();
        let fim: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar("SELECT finalizado_em FROM terceirizados_solicitacoes WHERE id = $1")
            .bind(id).fetch_one(&pool).await.unwrap();
        assert!(fim.is_some());
        limpar_terc(&pool, "TST-TS-").await;
        limpar_lotes(&pool, &["TST-TS-LOTE"]).await;
    }
}

#[cfg(test)]
mod tests_unidades {
    use super::unidades_do_lote;

    #[test]
    fn um_do_erp_vira_kg_por_peso_unitario() {
        // lote 15869: 170 kg de produto de 5 L, ERP mandou "Unidades: 1"
        assert_eq!(unidades_do_lote(Some(1.0), 170.0, Some(5.0)), (34.0, false));
        assert_eq!(unidades_do_lote(None, 60.0, Some(0.06)), (1000.0, false));
        // quando o ERP manda as unidades de verdade, valem as dele
        assert_eq!(unidades_do_lote(Some(990.0), 60.0, Some(0.06)), (990.0, false));
    }

    #[test]
    fn sem_peso_unitario_nao_mostra_um_falso() {
        assert_eq!(unidades_do_lote(Some(1.0), 170.0, None), (0.0, true));
        assert_eq!(unidades_do_lote(None, 170.0, None), (0.0, true));
        assert_eq!(unidades_do_lote(Some(12.0), 170.0, None), (12.0, false));
        assert_eq!(unidades_do_lote(None, 0.0, None), (0.0, false));
    }
}
