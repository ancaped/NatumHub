//! De/para de SKU Tiny ↔ Código Nexus (auto sem pontos + validação GTIN + kits manuais + alertas de duplicado).

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};

use super::models::{SkuDuplicadoAlerta, SkuSemMapaItem};

/// Normaliza SKU ou código Nexus removendo pontos e espaços para comparação (`2.13.063` == `213063`).
pub fn normalizar_codigo_sem_pontos(raw: &str) -> String {
    raw.trim()
        .trim_matches('"')
        .trim_matches('\'')
        .replace('.', "")
        .replace(' ', "")
        .to_ascii_lowercase()
}

pub fn normalizar_gtin(raw: Option<&str>) -> Option<String> {
    raw.map(|s| s.trim().trim_start_matches('0').to_string())
        .filter(|s| !s.is_empty())
}

pub fn eh_kit_suspeito(sku_tiny: &str, descricao: Option<&str>) -> bool {
    let s = sku_tiny.trim().to_ascii_lowercase();
    if s.starts_with("kit") {
        return true;
    }
    descricao
        .map(|d| d.to_ascii_lowercase().contains("kit"))
        .unwrap_or(false)
}

#[derive(Debug, Clone)]
pub struct ProdutoNexusRef {
    pub codigo: String,
    pub codigo_sem_pontos: String,
    pub gtin: Option<String>,
}

#[derive(Debug, Clone)]
pub struct SkuMapaResolvido {
    pub codigo_nexus: Option<String>,
    pub eh_kit: bool,
    pub status_mapeamento: String, // mapeado | kit_mapeado | sem_mapa | duplicado
    pub duplicado_tiny: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KitComponenteInput {
    pub codigo_nexus: String,
    pub quantidade: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapearSkuInput {
    pub sku_tiny: String,
    pub id_produto_tiny: Option<i64>,
    pub codigo_nexus: Option<String>,
    #[serde(default)]
    pub eh_kit: bool,
    #[serde(default)]
    pub componentes: Vec<KitComponenteInput>,
    pub observacao: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkuMapaRowView {
    pub id: i64,
    pub sku_tiny: String,
    pub id_produto_tiny: Option<i64>,
    pub gtin_tiny: Option<String>,
    pub descricao_tiny: Option<String>,
    pub codigo_nexus: Option<String>,
    pub eh_kit: bool,
    pub origem: String,
    pub ativo: bool,
    pub duplicado_tiny: bool,
    pub validado_gtin: Option<bool>,
    pub observacao: Option<String>,
    pub componentes: Vec<KitComponenteView>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitComponenteView {
    pub codigo_nexus: String,
    pub descricao: Option<String>,
    pub quantidade: f64,
}

/// Carrega catálogo `produtos` indexado por código sem pontos.
pub async fn carregar_produtos_nexus(pool: &PgPool) -> Result<HashMap<String, ProdutoNexusRef>, String> {
    let rows = sqlx::query(
        "SELECT codigo, codigo_barras FROM produtos",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao carregar produtos Nexus: {e}"))?;

    let mut map = HashMap::with_capacity(rows.len());
    for r in rows {
        let codigo: String = r.get(0);
        let gtin: Option<String> = r.get(1);
        let sem_pontos = normalizar_codigo_sem_pontos(&codigo);
        if sem_pontos.is_empty() {
            continue;
        }
        map.insert(
            sem_pontos.clone(),
            ProdutoNexusRef {
                codigo,
                codigo_sem_pontos: sem_pontos,
                gtin: normalizar_gtin(gtin.as_deref()),
            },
        );
    }
    Ok(map)
}

/// Resolve um item Tiny contra `ecommerce_sku_map` / `ecommerce_sku_map_kits` / `produtos` e atualiza
/// `ecommerce_sku_map` (somente quando não houver vínculo manual prévio).
pub async fn resolver_e_registrar_sku(
    pool: &PgPool,
    produtos_idx: &HashMap<String, ProdutoNexusRef>,
    sku_tiny: &str,
    id_produto_tiny: Option<i64>,
    gtin_tiny: Option<&str>,
    descricao_tiny: Option<&str>,
) -> Result<SkuMapaResolvido, String> {
    let sku = sku_tiny.trim();
    if sku.is_empty() {
        return Ok(SkuMapaResolvido {
            codigo_nexus: None,
            eh_kit: false,
            status_mapeamento: "sem_mapa".to_string(),
            duplicado_tiny: false,
        });
    }

    // 1. Verifica registro existente exato (sku_tiny, id_produto_tiny) ou por sku_tiny
    let existing = sqlx::query(
        "SELECT id, codigo_nexus, eh_kit, origem, duplicado_tiny
         FROM ecommerce_sku_map
         WHERE sku_tiny = $1
           AND (id_produto_tiny = $2 OR ($2 IS NULL AND id_produto_tiny IS NULL))
         LIMIT 1",
    )
    .bind(sku)
    .bind(id_produto_tiny)
    .fetch_optional(pool)
    .await
    .map_err(|e| format!("Erro ao consultar ecommerce_sku_map: {e}"))?;

    // Fallback: se existir um vínculo manual para o mesmo sku_tiny sem id específico (ou outro id), aproveita
    let existing_by_sku = if existing.is_none() {
        sqlx::query(
            "SELECT id, codigo_nexus, eh_kit, origem, duplicado_tiny
             FROM ecommerce_sku_map
             WHERE sku_tiny = $1 AND ativo = TRUE AND origem = 'manual'
             ORDER BY id ASC
             LIMIT 1",
        )
        .bind(sku)
        .fetch_optional(pool)
        .await
        .map_err(|e| format!("Erro ao consultar ecommerce_sku_map por SKU: {e}"))?
    } else {
        None
    };

    if let Some(row) = existing.as_ref().or(existing_by_sku.as_ref()) {
        let codigo_nexus: Option<String> = row.get(1);
        let eh_kit: bool = row.get(2);
        let origem: String = row.get(3);
        let duplicado_tiny: bool = row.get(4);

        // Se já é manual ou já foi mapeado antes, respeita o vínculo
        if origem == "manual" || codigo_nexus.is_some() || eh_kit {
            if existing.is_none() && existing_by_sku.is_some() {
                // Registra este id_produto_tiny adicional herdando o mesmo de/para manual
                let _ = sqlx::query(
                    "INSERT INTO ecommerce_sku_map
                        (sku_tiny, id_produto_tiny, gtin_tiny, descricao_tiny, codigo_nexus, eh_kit, origem, ativo, duplicado_tiny)
                     VALUES ($1, $2, $3, $4, $5, $6, 'auto', TRUE, TRUE)
                     ON CONFLICT (sku_tiny, COALESCE(id_produto_tiny, 0)) DO NOTHING",
                )
                .bind(sku)
                .bind(id_produto_tiny)
                .bind(gtin_tiny)
                .bind(descricao_tiny)
                .bind(&codigo_nexus)
                .bind(eh_kit)
                .execute(pool)
                .await;
            }
            if eh_kit {
                let comp_count: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM ecommerce_sku_map_kits WHERE sku_tiny = $1",
                )
                .bind(sku)
                .fetch_one(pool)
                .await
                .unwrap_or(0);
                let status = if comp_count > 0 {
                    "kit_mapeado"
                } else {
                    "sem_mapa"
                };
                return Ok(SkuMapaResolvido {
                    codigo_nexus: None,
                    eh_kit: true,
                    status_mapeamento: status.to_string(),
                    duplicado_tiny,
                });
            }
            let status = if codigo_nexus.is_some() {
                if duplicado_tiny { "duplicado" } else { "mapeado" }
            } else {
                "sem_mapa"
            };
            return Ok(SkuMapaResolvido {
                codigo_nexus,
                eh_kit: false,
                status_mapeamento: status.to_string(),
                duplicado_tiny,
            });
        }
    }

    // 2. Tentativa automática: SKU sem pontos → código Nexus (+ validação GTIN quando disponível)
    let sku_prefixo_kit = sku.to_ascii_lowercase().starts_with("kit");
    let sku_norm = normalizar_codigo_sem_pontos(sku);
    let mut codigo_nexus: Option<String> = None;
    let mut validado_gtin: Option<bool> = None;

    if !sku_prefixo_kit {
        if let Some(prod) = produtos_idx.get(&sku_norm) {
            codigo_nexus = Some(prod.codigo.clone());
            if let (Some(g_tiny), Some(g_nexus)) = (normalizar_gtin(gtin_tiny), &prod.gtin) {
                validado_gtin = Some(&g_tiny == g_nexus);
            }
        } else if let Some(g_tiny) = normalizar_gtin(gtin_tiny) {
            // Fallback por GTIN exato se SKU tiver sufixo diferente no Tiny (ex.: 213119b, 11510)
            if let Some(prod) = produtos_idx
                .values()
                .find(|p| p.gtin.as_deref() == Some(g_tiny.as_str()))
            {
                codigo_nexus = Some(prod.codigo.clone());
                validado_gtin = Some(true);
            }
        }
    }

    // Se existe em kit_composicao no ERP/Nexus pelo código, marca como kit
    let eh_kit_cadastrado = if let Some(ref cod) = codigo_nexus {
        sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM kit_composicao WHERE kit_codigo = $1)",
        )
        .bind(cod)
        .fetch_one(pool)
        .await
        .unwrap_or(false)
    } else {
        false
    };
    let eh_kit = if codigo_nexus.is_some() {
        eh_kit_cadastrado
    } else {
        eh_kit_suspeito(sku, descricao_tiny)
    };

    // Se o código casou com um kit já existente em kit_composicao e não tem componentes em ecommerce_sku_map_kits, copia como sugestão inicial
    if eh_kit {
        if let Some(ref cod) = codigo_nexus {
            let _ = sqlx::query(
                "INSERT INTO ecommerce_sku_map_kits (sku_tiny, codigo_nexus, quantidade)
                 SELECT $1, componente_codigo, GREATEST(COALESCE(quantidade, 1), 0.0001)
                 FROM kit_composicao
                 WHERE kit_codigo = $2
                 ON CONFLICT (sku_tiny, codigo_nexus) DO NOTHING",
            )
            .bind(sku)
            .bind(cod)
            .execute(pool)
            .await;
        }
    }

    sqlx::query(
        "INSERT INTO ecommerce_sku_map
            (sku_tiny, id_produto_tiny, gtin_tiny, descricao_tiny, codigo_nexus, eh_kit, origem, ativo, validado_gtin)
         VALUES ($1, $2, $3, $4, $5, $6, 'auto', TRUE, $7)
         ON CONFLICT (sku_tiny, COALESCE(id_produto_tiny, 0)) DO UPDATE SET
            gtin_tiny = COALESCE(EXCLUDED.gtin_tiny, ecommerce_sku_map.gtin_tiny),
            descricao_tiny = COALESCE(EXCLUDED.descricao_tiny, ecommerce_sku_map.descricao_tiny),
            codigo_nexus = CASE
                WHEN ecommerce_sku_map.origem = 'manual' THEN ecommerce_sku_map.codigo_nexus
                ELSE COALESCE(ecommerce_sku_map.codigo_nexus, EXCLUDED.codigo_nexus)
            END,
            validado_gtin = COALESCE(EXCLUDED.validado_gtin, ecommerce_sku_map.validado_gtin),
            atualizado_em = NOW()",
    )
    .bind(sku)
    .bind(id_produto_tiny)
    .bind(gtin_tiny)
    .bind(descricao_tiny)
    .bind(&codigo_nexus)
    .bind(eh_kit)
    .bind(validado_gtin)
    .execute(pool)
    .await
    .map_err(|e| format!("Erro ao gravar ecommerce_sku_map: {e}"))?;

    let status = if eh_kit {
        let comp_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM ecommerce_sku_map_kits WHERE sku_tiny = $1",
        )
        .bind(sku)
        .fetch_one(pool)
        .await
        .unwrap_or(0);
        if comp_count > 0 { "kit_mapeado" } else { "sem_mapa" }
    } else if codigo_nexus.is_some() {
        "mapeado"
    } else {
        "sem_mapa"
    };

    Ok(SkuMapaResolvido {
        codigo_nexus,
        eh_kit,
        status_mapeamento: status.to_string(),
        duplicado_tiny: false,
    })
}

/// Recalcula flags `duplicado_tiny` (ex.: mesmo `sku_tiny` com 2+ `id_produto_tiny`, ou múltiplos SKUs
/// apontando para o mesmo `codigo_nexus`) e propaga status para `ecommerce_pedido_itens`.
pub async fn recalcular_duplicados_e_itens(pool: &PgPool) -> Result<Vec<SkuDuplicadoAlerta>, String> {
    // Reseta flags antes de recomputar
    sqlx::query("UPDATE ecommerce_sku_map SET duplicado_tiny = FALSE")
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao resetar duplicado_tiny: {e}"))?;

    // Caso 1: mesmo sku_tiny com 2+ id_produto_tiny distintos ativos
    let dup_skus = sqlx::query(
        "SELECT sku_tiny, ARRAY_AGG(DISTINCT id_produto_tiny) FILTER (WHERE id_produto_tiny IS NOT NULL) AS ids,
                MAX(codigo_nexus) AS codigo_nexus
         FROM ecommerce_sku_map
         WHERE ativo = TRUE
         GROUP BY sku_tiny
         HAVING COUNT(DISTINCT id_produto_tiny) FILTER (WHERE id_produto_tiny IS NOT NULL) > 1",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao detectar SKUs duplicados: {e}"))?;

    let mut alertas = Vec::new();
    let mut skus_duplicados = HashSet::new();
    for r in dup_skus {
        let sku: String = r.get(0);
        let ids: Vec<i64> = r.try_get(1).unwrap_or_default();
        let codigo_nexus: Option<String> = r.get(2);
        skus_duplicados.insert(sku.clone());
        alertas.push(SkuDuplicadoAlerta {
            chave: sku.clone(),
            motivo: format!("SKU '{sku}' possui {} cadastros ativos no Tiny (IDs distintos)", ids.len()),
            skus_tiny: vec![sku],
            ids_tiny: ids,
            codigo_nexus,
        });
    }

    // Caso 2: 2+ registros ativos (SKUs ou IDs distintos) apontando para o mesmo codigo_nexus
    let dup_nexus = sqlx::query(
        "SELECT codigo_nexus,
                ARRAY_AGG(DISTINCT sku_tiny) AS skus,
                ARRAY_AGG(DISTINCT id_produto_tiny) FILTER (WHERE id_produto_tiny IS NOT NULL) AS ids
         FROM ecommerce_sku_map
         WHERE ativo = TRUE AND eh_kit = FALSE AND codigo_nexus IS NOT NULL
         GROUP BY codigo_nexus
         HAVING COUNT(*) > 1",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao detectar códigos Nexus com múltiplos cadastros Tiny: {e}"))?;

    for r in dup_nexus {
        let codigo: String = r.get(0);
        let skus: Vec<String> = r.try_get(1).unwrap_or_default();
        let ids: Vec<i64> = r.try_get(2).unwrap_or_default();
        if skus.len() == 1 && skus_duplicados.contains(&skus[0]) {
            continue;
        }
        for s in &skus {
            skus_duplicados.insert(s.clone());
        }
        alertas.push(SkuDuplicadoAlerta {
            chave: codigo.clone(),
            motivo: format!("Código Nexus '{codigo}' recebe múltiplos cadastros/SKUs do Tiny"),
            skus_tiny: skus,
            ids_tiny: ids,
            codigo_nexus: Some(codigo),
        });
    }

    if !skus_duplicados.is_empty() {
        let lista: Vec<String> = skus_duplicados.into_iter().collect();
        sqlx::query("UPDATE ecommerce_sku_map SET duplicado_tiny = TRUE WHERE sku_tiny = ANY($1)")
            .bind(&lista)
            .execute(pool)
            .await
            .map_err(|e| format!("Erro ao marcar duplicado_tiny: {e}"))?;
    }

    // Atualiza todos os itens de pedido com base no mapa atual
    sqlx::query(
        "UPDATE ecommerce_pedido_itens it
         SET codigo_nexus = CASE WHEN m.eh_kit THEN NULL ELSE m.codigo_nexus END,
             eh_kit = m.eh_kit,
             status_mapeamento = CASE
                 WHEN m.eh_kit AND EXISTS (SELECT 1 FROM ecommerce_sku_map_kits k WHERE k.sku_tiny = it.sku_tiny)
                     THEN 'kit_mapeado'
                 WHEN m.eh_kit THEN 'sem_mapa'
                 WHEN m.codigo_nexus IS NOT NULL AND m.duplicado_tiny THEN 'duplicado'
                 WHEN m.codigo_nexus IS NOT NULL THEN 'mapeado'
                 ELSE 'sem_mapa'
             END
         FROM ecommerce_sku_map m
         WHERE m.ativo = TRUE
           AND m.sku_tiny = it.sku_tiny
           AND (
               m.id_produto_tiny = it.id_produto_tiny
               OR m.id_produto_tiny IS NULL
               OR it.id_produto_tiny IS NULL
           )",
    )
    .execute(pool)
    .await
    .map_err(|e| format!("Erro ao atualizar itens com mapa de SKUs: {e}"))?;

    Ok(alertas)
}

/// Salva mapeamento manual de SKU simples ou Kit (2 passos no handler).
pub async fn salvar_mapeamento_manual(
    pool: &PgPool,
    input: &MapearSkuInput,
) -> Result<(), String> {
    let sku = input.sku_tiny.trim();
    if sku.is_empty() {
        return Err("sku_tiny é obrigatório.".to_string());
    }
    if input.eh_kit {
        if input.componentes.is_empty() {
            return Err("Informe ao menos um componente Nexus para o kit.".to_string());
        }
        for c in &input.componentes {
            if c.codigo_nexus.trim().is_empty() || c.quantidade <= 0.0 {
                return Err("Todo componente do kit precisa de código Nexus e quantidade > 0.".to_string());
            }
        }
    } else if input
        .codigo_nexus
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_none()
    {
        return Err("Informe o código Nexus para SKU simples.".to_string());
    }

    let mut tx = pool
        .begin()
        .await
        .map_err(|e| format!("Erro ao iniciar transação de de/para: {e}"))?;

    let codigo_nexus = if input.eh_kit {
        None
    } else {
        input
            .codigo_nexus
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };

    // Verifica se já existem linhas para esse sku_tiny (inclusive duplicadas com IDs distintos)
    let updated = sqlx::query(
        "UPDATE ecommerce_sku_map
         SET codigo_nexus = $2,
             eh_kit = $3,
             origem = 'manual',
             ativo = TRUE,
             observacao = COALESCE($4, observacao),
             atualizado_em = NOW()
         WHERE sku_tiny = $1
           AND ($5::bigint IS NULL OR id_produto_tiny = $5)",
    )
    .bind(sku)
    .bind(&codigo_nexus)
    .bind(input.eh_kit)
    .bind(input.observacao.as_deref())
    .bind(input.id_produto_tiny)
    .execute(&mut *tx)
    .await
    .map_err(|e| format!("Erro ao atualizar ecommerce_sku_map: {e}"))?;

    if updated.rows_affected() == 0 {
        sqlx::query(
            "INSERT INTO ecommerce_sku_map
                (sku_tiny, id_produto_tiny, codigo_nexus, eh_kit, origem, ativo, observacao)
             VALUES ($1, $2, $3, $4, 'manual', TRUE, $5)
             ON CONFLICT (sku_tiny, COALESCE(id_produto_tiny, 0)) DO UPDATE SET
                codigo_nexus = EXCLUDED.codigo_nexus,
                eh_kit = EXCLUDED.eh_kit,
                origem = 'manual',
                ativo = TRUE,
                observacao = COALESCE(EXCLUDED.observacao, ecommerce_sku_map.observacao),
                atualizado_em = NOW()",
        )
        .bind(sku)
        .bind(input.id_produto_tiny)
        .bind(&codigo_nexus)
        .bind(input.eh_kit)
        .bind(input.observacao.as_deref())
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("Erro ao inserir ecommerce_sku_map manual: {e}"))?;
    }

    if input.eh_kit {
        sqlx::query("DELETE FROM ecommerce_sku_map_kits WHERE sku_tiny = $1")
            .bind(sku)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("Erro ao limpar componentes antigos do kit: {e}"))?;

        for c in &input.componentes {
            sqlx::query(
                "INSERT INTO ecommerce_sku_map_kits (sku_tiny, codigo_nexus, quantidade)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (sku_tiny, codigo_nexus) DO UPDATE SET quantidade = EXCLUDED.quantidade",
            )
            .bind(sku)
            .bind(c.codigo_nexus.trim())
            .bind(c.quantidade)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("Erro ao salvar componente do kit: {e}"))?;
        }
    }

    tx.commit()
        .await
        .map_err(|e| format!("Erro ao confirmar de/para manual: {e}"))?;

    let _ = recalcular_duplicados_e_itens(pool).await?;
    Ok(())
}

pub async fn listar_skus_sem_mapa(pool: &PgPool) -> Result<Vec<SkuSemMapaItem>, String> {
    let rows = sqlx::query(
        "SELECT it.sku_tiny,
                MAX(it.id_produto_tiny) AS id_produto_tiny,
                MAX(it.gtin) AS gtin,
                MAX(it.descricao_tiny) AS descricao_tiny,
                COUNT(DISTINCT it.tiny_pedido_id)::bigint AS pedidos,
                COALESCE(SUM(it.quantidade), 0)::float8 AS qtd_total
         FROM ecommerce_pedido_itens it
         WHERE it.status_mapeamento = 'sem_mapa'
         GROUP BY it.sku_tiny
         ORDER BY pedidos DESC, qtd_total DESC, it.sku_tiny ASC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao listar fila de SKUs sem de/para: {e}"))?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let sku_tiny: String = r.get(0);
            let descricao_tiny: Option<String> = r.get(3);
            let eh_kit_suspeito = eh_kit_suspeito(&sku_tiny, descricao_tiny.as_deref());
            SkuSemMapaItem {
                sku_tiny,
                id_produto_tiny: r.get(1),
                gtin_tiny: r.get(2),
                descricao_tiny,
                eh_kit_suspeito,
                ocorrencias_pedidos: r.get(4),
                quantidade_total: r.get(5),
            }
        })
        .collect())
}

pub async fn listar_todos_skus_mapa(pool: &PgPool) -> Result<Vec<SkuMapaRowView>, String> {
    let rows = sqlx::query(
        "SELECT id, sku_tiny, id_produto_tiny, gtin_tiny, descricao_tiny, codigo_nexus,
                eh_kit, origem, ativo, duplicado_tiny, validado_gtin, observacao
         FROM ecommerce_sku_map
         ORDER BY duplicado_tiny DESC, (codigo_nexus IS NULL AND eh_kit = FALSE) DESC, sku_tiny ASC, id ASC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao listar ecommerce_sku_map: {e}"))?;

    let kit_rows = sqlx::query(
        "SELECT k.sku_tiny, k.codigo_nexus, p.descricao, k.quantidade::float8
         FROM ecommerce_sku_map_kits k
         LEFT JOIN produtos p ON p.codigo = k.codigo_nexus
         ORDER BY k.sku_tiny, k.codigo_nexus",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut kit_map: HashMap<String, Vec<KitComponenteView>> = HashMap::new();
    for kr in kit_rows {
        let sku: String = kr.get(0);
        kit_map.entry(sku).or_default().push(KitComponenteView {
            codigo_nexus: kr.get(1),
            descricao: kr.get(2),
            quantidade: kr.get(3),
        });
    }

    Ok(rows
        .into_iter()
        .map(|r| {
            let sku_tiny: String = r.get(1);
            let eh_kit: bool = r.get(6);
            SkuMapaRowView {
                id: r.get(0),
                componentes: if eh_kit {
                    kit_map.get(&sku_tiny).cloned().unwrap_or_default()
                } else {
                    Vec::new()
                },
                sku_tiny,
                id_produto_tiny: r.get(2),
                gtin_tiny: r.get(3),
                descricao_tiny: r.get(4),
                codigo_nexus: r.get(5),
                eh_kit,
                origem: r.get(7),
                ativo: r.get(8),
                duplicado_tiny: r.get(9),
                validado_gtin: r.get(10),
                observacao: r.get(11),
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normaliza_sku_tiny_sem_pontos_para_nexus() {
        assert_eq!(normalizar_codigo_sem_pontos("2.13.063"), "213063");
        assert_eq!(normalizar_codigo_sem_pontos(" 213063 "), "213063");
        assert_eq!(normalizar_gtin(Some("07891234567890")).as_deref(), Some("7891234567890"));
        assert!(eh_kit_suspeito("kit-099", None));
        assert!(eh_kit_suspeito("KIT-103", Some("Kit Completo")));
        assert!(!eh_kit_suspeito("213063", Some("Shampoo Hair Extrattus 300ml")));
    }
}
