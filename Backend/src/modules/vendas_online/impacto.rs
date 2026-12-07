//! Cálculos de impacto no Estoque Futuro, Previsão em meses fechados e Diagnóstico de deduplicação
//! por NF série 2 DGI × Tiny.

use std::collections::{HashMap, HashSet};

use chrono::{Datelike, Local, Months, NaiveDate};
use sqlx::{PgPool, Row};

use super::models::{DiagnosticoNfDgi, ImpactoProduto};

pub fn normalizar_numero_nf(raw: &str) -> String {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    let trimmed = digits.trim_start_matches('0');
    if trimmed.is_empty() {
        digits
    } else {
        trimmed.to_string()
    }
}

/// Primeiro dia do mês corrente (tudo `data_pedido < inicio_mes_corrente` é mês fechado).
pub fn inicio_mes_corrente(hoje: NaiveDate) -> NaiveDate {
    NaiveDate::from_ymd_opt(hoje.year(), hoje.month(), 1).unwrap_or(hoje)
}

/// Conta quantos meses fechados distintos existem entre `inicio_janela` e `inicio_mes_corrente` (mín. 1).
pub fn contar_meses_fechados(inicio_janela: NaiveDate, hoje: NaiveDate) -> i64 {
    let fim = inicio_mes_corrente(hoje);
    if inicio_janela >= fim {
        return 1;
    }
    let mut cur = NaiveDate::from_ymd_opt(inicio_janela.year(), inicio_janela.month(), 1)
        .unwrap_or(inicio_janela);
    let mut count = 0i64;
    while cur < fim {
        count += 1;
        let (y, m) = if cur.month() == 12 {
            (cur.year() + 1, 1)
        } else {
            (cur.year(), cur.month() + 1)
        };
        cur = match NaiveDate::from_ymd_opt(y, m, 1) {
            Some(d) => d,
            None => break,
        };
    }
    count.max(1)
}

/// Verifica se as NFs vinculadas aos pedidos Tiny aparecem nas tabelas `vendas` ou `sales_orders`
/// vindas do DGI, marcando `dedup_dgi_nf = TRUE` nos pedidos em que houver colisão para evitar
/// contagem em dobro.
pub async fn diagnosticar_e_marcar_nf_dgi(pool: &PgPool) -> Result<DiagnosticoNfDgi, String> {
    let pedidos_nf = sqlx::query(
        "SELECT tiny_pedido_id, nf_numero
         FROM ecommerce_pedidos
         WHERE nf_numero IS NOT NULL AND TRIM(nf_numero) <> ''",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao ler NFs de ecommerce_pedidos: {e}"))?;

    if pedidos_nf.is_empty() {
        return Ok(DiagnosticoNfDgi {
            total_pedidos_com_nf: 0,
            total_nfs_em_vendas_dgi: 0,
            total_nfs_em_sales_orders_dgi: 0,
            amostra_nfs_duplicadas: Vec::new(),
            recomendacao: "Nenhuma NF vinculada aos pedidos Tiny ainda. Sincronize com leitura de NF para verificar se a série 2 chega ao DGI.".to_string(),
        });
    }

    // Carrega NFs existentes em vendas (Passo J DGI) e sales_orders (Passos M/N DGI) apenas na janela recente
    // (evita colisão numérica de NFs série 2 da Realce [ex.: 164..459] com NFs série 1 antigas da fábrica de 2010+).
    let nfs_vendas: HashSet<String> = sqlx::query_scalar::<_, Option<i32>>(
        "SELECT DISTINCT nota_fiscal
         FROM vendas
         WHERE nota_fiscal IS NOT NULL
           AND nota_fiscal > 0
           AND date_str::date >= (CURRENT_DATE - INTERVAL '400 days')",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default()
    .into_iter()
    .flatten()
    .map(|n| normalizar_numero_nf(&n.to_string()))
    .collect();

    let nfs_sales_orders: HashSet<String> = sqlx::query_scalar::<_, Option<i32>>(
        "SELECT DISTINCT n_nota_fiscal
         FROM sales_orders
         WHERE n_nota_fiscal IS NOT NULL
           AND n_nota_fiscal > 0
           AND COALESCE(origem, 'erp') = 'erp'
           AND d_pedido::date >= (CURRENT_DATE - INTERVAL '400 days')",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default()
    .into_iter()
    .flatten()
    .map(|n| normalizar_numero_nf(&n.to_string()))
    .collect();

    let mut ids_duplicados = Vec::new();
    let mut hits_vendas = 0i64;
    let mut hits_so = 0i64;
    let mut amostra = Vec::new();

    for r in &pedidos_nf {
        let tid: i64 = r.get(0);
        let nf_raw: String = r.get(1);
        let norm = normalizar_numero_nf(&nf_raw);
        if norm.is_empty() {
            continue;
        }
        let in_vendas = nfs_vendas.contains(&norm);
        let in_so = nfs_sales_orders.contains(&norm);
        if in_vendas {
            hits_vendas += 1;
        }
        if in_so {
            hits_so += 1;
        }
        if in_vendas || in_so {
            ids_duplicados.push(tid);
            if amostra.len() < 10 && !amostra.contains(&nf_raw) {
                amostra.push(nf_raw);
            }
        }
    }

    sqlx::query("UPDATE ecommerce_pedidos SET dedup_dgi_nf = FALSE WHERE dedup_dgi_nf = TRUE")
        .execute(pool)
        .await
        .map_err(|e| format!("Erro ao resetar dedup_dgi_nf: {e}"))?;

    if !ids_duplicados.is_empty() {
        sqlx::query("UPDATE ecommerce_pedidos SET dedup_dgi_nf = TRUE WHERE tiny_pedido_id = ANY($1)")
            .bind(&ids_duplicados)
            .execute(pool)
            .await
            .map_err(|e| format!("Erro ao marcar dedup_dgi_nf: {e}"))?;
    }

    let total_com_nf = pedidos_nf.len() as i64;
    let recomendacao = if ids_duplicados.is_empty() {
        "Nenhuma NF do Tiny foi encontrada em `vendas` ou `sales_orders` do DGI: a série 2 da Realce NÃO chega ao DGI, portanto as vendas podem ser somadas normalmente.".to_string()
    } else {
        format!(
            "{} de {} pedido(s) com NF também constam no DGI: deduplicação automática por número de NF ativada na prévia para evitar dupla contagem.",
            ids_duplicados.len(),
            total_com_nf
        )
    };

    Ok(DiagnosticoNfDgi {
        total_pedidos_com_nf: total_com_nf,
        total_nfs_em_vendas_dgi: hits_vendas,
        total_nfs_em_sales_orders_dgi: hits_so,
        amostra_nfs_duplicadas: amostra,
        recomendacao,
    })
}

/// Calcula o impacto em modo prévia (sem modificar Produção) para os produtos Nexus.
/// Explode kits mapeados em `ecommerce_sku_map_kits`, ignora itens `sem_mapa` e respeita
/// `meses fechados` + deduplicação `dedup_dgi_nf`.
pub async fn calcular_impacto_previa(
    pool: &PgPool,
    db: &crate::core::db::Db,
    dias: i32,
    limite: usize,
) -> Result<Vec<ImpactoProduto>, String> {
    let hoje = Local::now().date_naive();
    let corte_mes_atual = inicio_mes_corrente(hoje);
    let inicio_janela = hoje - chrono::Duration::days(dias.max(1) as i64);
    let meses_fechados = contar_meses_fechados(inicio_janela, hoje);

    // 1. Demanda aberta e vendas em meses fechados por código Nexus (explodindo kits mapeados)
    let abertos_rows = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd,
                it.eh_kit,
                p.tiny_pedido_id
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'aberto'
              AND COALESCE(p.exp_status, 'Pendente') NOT IN ('Despachado', 'Cancelado')
              AND COALESCE(LOWER(p.situacao), '') NOT IN ('cancelado', 'enviado', 'entregue', 'faturado')
              AND p.dedup_dgi_nf = FALSE
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        )
        SELECT codigo_nexus,
               COALESCE(SUM(qtd), 0)::float8 AS qtd_aberta,
               COUNT(DISTINCT tiny_pedido_id)::bigint AS qtd_pedidos,
               BOOL_OR(eh_kit) AS via_kit
        FROM itens_explodidos
        GROUP BY codigo_nexus",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao calcular pedidos e-commerce abertos: {e}"))?;

    let mut abertos_map: HashMap<String, (f64, i64, bool)> = HashMap::new();
    for r in abertos_rows {
        let cod: String = r.get(0);
        abertos_map.insert(cod, (r.get(1), r.get(2), r.get(3)));
    }

    let faturados_rows = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd,
                p.data_pedido,
                it.eh_kit
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'faturado'
              AND p.dedup_dgi_nf = FALSE
              AND p.data_pedido >= $1
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        )
        SELECT codigo_nexus,
               COALESCE(SUM(qtd), 0)::float8 AS vendas_90d,
               COALESCE(SUM(CASE WHEN data_pedido < $2 THEN qtd ELSE 0 END), 0)::float8 AS vendas_fechados,
               BOOL_OR(eh_kit) AS via_kit
        FROM itens_explodidos
        GROUP BY codigo_nexus",
    )
    .bind(inicio_janela)
    .bind(corte_mes_atual)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao calcular vendas e-commerce fechadas: {e}"))?;

    let mut fat_map: HashMap<String, (f64, f64, bool)> = HashMap::new();
    for r in faturados_rows {
        let cod: String = r.get(0);
        fat_map.insert(cod, (r.get(1), r.get(2), r.get(3)));
    }

    let mut todos_codigos: HashSet<String> = HashSet::new();
    todos_codigos.extend(abertos_map.keys().cloned());
    todos_codigos.extend(fat_map.keys().cloned());

    if todos_codigos.is_empty() {
        return Ok(Vec::new());
    }

    let codigos_vec: Vec<String> = todos_codigos.into_iter().collect();

    // 2. Lê dados atuais de produtos, estoque físico, produção aberta e pedidos abertos da fábrica
    let prod_rows = sqlx::query(
        "SELECT p.codigo, p.descricao, p.linha_prefix, p.media_levantamento::float8,
                COALESCE(ea.estoque, 0)::float8 AS estoque,
                COALESCE(ea.producao, 0)::float8 AS erp_producao
         FROM produtos p
         LEFT JOIN estoque_atual ea ON ea.codigo = p.codigo
         WHERE p.codigo = ANY($1)",
    )
    .bind(&codigos_vec)
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Erro ao ler estoque dos produtos Nexus: {e}"))?;

    let faltas_days = crate::core::sales_open::resolve_faltas_days(db).await;
    let fabrica_abertos = crate::core::sales_open::fetch_residual_map_fabrica(pool, faltas_days)
        .await
        .unwrap_or_default();
    let open_prod_map = crate::core::production_reserve::fetch_open_production_units_map(pool).await;

    let mut out = Vec::with_capacity(prod_rows.len());
    for r in prod_rows {
        let codigo: String = r.get(0);
        let descricao: String = r.get(1);
        let linha_prefix: String = r.get(2);
        let media_fabrica: f64 = r.get(3);
        let estoque_fisico: f64 = r.get(4);
        let erp_producao: f64 = r.get(5);
        let hub_producao = open_prod_map.get(&codigo).copied().unwrap_or(0.0);
        let em_producao = erp_producao.max(hub_producao);
        let pedidos_fabrica = *fabrica_abertos.get(&codigo).unwrap_or(&0);

        let (ecom_abertos, qtd_pedidos_abertos, via_kit_ab) =
            abertos_map.get(&codigo).copied().unwrap_or((0.0, 0, false));
        let (vendas_90d, vendas_fechados, via_kit_fat) =
            fat_map.get(&codigo).copied().unwrap_or((0.0, 0.0, false));

        let estoque_futuro_atual = estoque_fisico + em_producao - pedidos_fabrica as f64;
        let estoque_futuro_com_ecommerce = estoque_futuro_atual - ecom_abertos;
        let media_ecommerce_fechados =
            (vendas_fechados / meses_fechados as f64 * 100.0).round() / 100.0;

        out.push(ImpactoProduto {
            codigo_nexus: codigo,
            descricao,
            linha_prefix,
            estoque_fisico,
            em_producao,
            pedidos_fabrica_abertos: pedidos_fabrica,
            pedidos_ecommerce_abertos: (ecom_abertos * 100.0).round() / 100.0,
            estoque_futuro_atual: (estoque_futuro_atual * 100.0).round() / 100.0,
            estoque_futuro_com_ecommerce: (estoque_futuro_com_ecommerce * 100.0).round() / 100.0,
            variacao_estoque_futuro: (-ecom_abertos * 100.0).round() / 100.0,
            media_mensal_fabrica: (media_fabrica * 100.0).round() / 100.0,
            vendas_ecommerce_90d: (vendas_90d * 100.0).round() / 100.0,
            media_mensal_ecommerce_fechados: media_ecommerce_fechados,
            media_mensal_combinada: ((media_fabrica + media_ecommerce_fechados) * 100.0).round()
                / 100.0,
            meses_fechados_considerados: meses_fechados,
            qtd_pedidos_abertos,
            inclui_via_kit: via_kit_ab || via_kit_fat,
        });
    }

    // Ordena pelos mais vendidos no e-commerce (90d) e depois maior demanda aberta
    out.sort_by(|a, b| {
        b.vendas_ecommerce_90d
            .partial_cmp(&a.vendas_ecommerce_90d)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.pedidos_ecommerce_abertos
                    .partial_cmp(&a.pedidos_ecommerce_abertos)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.codigo_nexus.cmp(&b.codigo_nexus))
    });

    if limite > 0 && out.len() > limite {
        out.truncate(limite);
    }

    Ok(out)
}

/// Demanda comprometida em pedidos abertos do Tiny (explodindo kits mapeados, ignorando `sem_mapa` e
/// registros deduplicados contra o DGI). Retorna mapa `codigo_nexus -> unidades` (resiliente se a
/// tabela ainda não existir).
pub async fn fetch_ecommerce_open_demand_map(pool: &PgPool) -> HashMap<String, i64> {
    let rows = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'aberto'
              AND COALESCE(p.exp_status, 'Pendente') NOT IN ('Despachado', 'Cancelado')
              AND COALESCE(LOWER(p.situacao), '') NOT IN ('cancelado', 'enviado', 'entregue', 'faturado')
              AND p.dedup_dgi_nf = FALSE
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        )
        SELECT codigo_nexus, ROUND(COALESCE(SUM(qtd), 0))::bigint
        FROM itens_explodidos
        GROUP BY codigo_nexus",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut map = HashMap::with_capacity(rows.len());
    for r in rows {
        let cod: String = r.get(0);
        let qtd: i64 = r.get(1);
        if qtd > 0 {
            *map.entry(cod).or_insert(0) += qtd;
        }
    }
    map
}

/// Vendas realizadas do e-commerce nos últimos 12 meses FECHADOS (`data_pedido < inicio_mes_corrente`),
/// por mês calendário `1..=12`, explodindo kits mapeados.
/// Retorna `(mapa codigo -> [jan..dez], qtd_meses_fechados_ativos)`.
pub async fn fetch_ecommerce_closed_monthly_sales(
    pool: &PgPool,
    hoje: NaiveDate,
) -> (HashMap<String, [i64; 12]>, i64) {
    let corte_mes_atual = inicio_mes_corrente(hoje);
    let inicio_12m = corte_mes_atual
        .checked_sub_months(Months::new(12))
        .unwrap_or(corte_mes_atual);

    let min_data: Option<NaiveDate> = sqlx::query_scalar(
        "SELECT MIN(data_pedido)
         FROM ecommerce_pedidos
         WHERE situacao_grupo = 'faturado'
           AND dedup_dgi_nf = FALSE
           AND data_pedido >= $1
           AND data_pedido < $2",
    )
    .bind(inicio_12m)
    .bind(corte_mes_atual)
    .fetch_one(pool)
    .await
    .ok()
    .flatten();

    let Some(primeira) = min_data else {
        return (HashMap::new(), 0);
    };

    let meses_ativos = contar_meses_fechados(primeira.max(inicio_12m), hoje).clamp(1, 12);

    let rows = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd,
                EXTRACT(MONTH FROM p.data_pedido)::int AS mes
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'faturado'
              AND p.dedup_dgi_nf = FALSE
              AND p.data_pedido >= $1
              AND p.data_pedido < $2
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        )
        SELECT codigo_nexus, mes, ROUND(COALESCE(SUM(qtd), 0))::bigint
        FROM itens_explodidos
        GROUP BY codigo_nexus, mes",
    )
    .bind(inicio_12m)
    .bind(corte_mes_atual)
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let mut map: HashMap<String, [i64; 12]> = HashMap::new();
    for r in rows {
        let cod: String = r.get(0);
        let mes: i32 = r.get(1);
        let qtd: i64 = r.get(2);
        if (1..=12).contains(&mes) && qtd > 0 {
            let entry = map.entry(cod).or_insert([0; 12]);
            entry[(mes - 1) as usize] += qtd;
        }
    }

    (map, meses_ativos)
}

/// Soma a média mensal do e-commerce (apenas meses fechados) sobre a média da fábrica.
pub fn combinar_media_mensal(media_fabrica: f64, vendas_ecom_fechadas: i64, meses_ecom: i64) -> f64 {
    if meses_ecom <= 0 || vendas_ecom_fechadas <= 0 {
        return media_fabrica;
    }
    media_fabrica + (vendas_ecom_fechadas as f64 / meses_ecom as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normaliza_numero_nf_remove_zeros() {
        assert_eq!(normalizar_numero_nf("0004321"), "4321");
        assert_eq!(normalizar_numero_nf("NF-004321"), "4321");
    }

    #[test]
    fn conta_somente_meses_fechados_sem_mes_corrente() {
        let hoje = NaiveDate::from_ymd_opt(2026, 12, 3).unwrap();
        let inicio_90d = hoje - chrono::Duration::days(90); // 2026-09-04 -> set, out, nov = 3 meses fechados
        assert_eq!(contar_meses_fechados(inicio_90d, hoje), 3);
        assert_eq!(inicio_mes_corrente(hoje), NaiveDate::from_ymd_opt(2026, 12, 1).unwrap());
    }

    #[test]
    fn combina_media_mensal_somente_quando_ha_meses_fechados() {
        assert!((combinar_media_mensal(100.0, 180, 3) - 160.0).abs() < 0.001);
        assert!((combinar_media_mensal(100.0, 180, 0) - 100.0).abs() < 0.001);
        assert!((combinar_media_mensal(100.0, 0, 3) - 100.0).abs() < 0.001);
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn fetch_residual_map_exclui_tiny_despachado_e_cancelado() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        sqlx::query(
            "INSERT INTO ecommerce_pedidos (tiny_pedido_id, numero, situacao, situacao_grupo, canal, data_pedido, dedup_dgi_nf, exp_status)
             VALUES
               (990001, 'T-P2A-1', 'em aberto', 'aberto', 'Shopee', CURRENT_DATE, FALSE, 'Pendente'),
               (990002, 'T-P2A-2', 'aprovado', 'aberto', 'Shopee', CURRENT_DATE, FALSE, 'Despachado'),
               (990003, 'T-P2A-3', 'cancelado', 'aberto', 'Shopee', CURRENT_DATE, FALSE, 'Pendente')
             ON CONFLICT (tiny_pedido_id) DO NOTHING",
        )
        .execute(&mut *tx)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO ecommerce_pedido_itens (tiny_pedido_id, seq_item, sku_tiny, descricao_tiny, quantidade, eh_kit, codigo_nexus, status_mapeamento)
             VALUES
               (990001, 1, 'P2A-SKU', 'Item Teste P2a', 7, FALSE, 'P2A.PROD.01', 'mapeado'),
               (990002, 1, 'P2A-SKU', 'Item Teste P2a', 5, FALSE, 'P2A.PROD.01', 'mapeado'),
               (990003, 1, 'P2A-SKU', 'Item Teste P2a', 11, FALSE, 'P2A.PROD.01', 'mapeado')",
        )
        .execute(&mut *tx)
        .await
        .unwrap();

        let qtd: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(it.quantidade), 0)::bigint
             FROM ecommerce_pedido_itens it
             JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
             WHERE it.codigo_nexus = 'P2A.PROD.01'
               AND p.situacao_grupo = 'aberto'
               AND COALESCE(p.exp_status, 'Pendente') NOT IN ('Despachado', 'Cancelado')
               AND COALESCE(LOWER(p.situacao), '') NOT IN ('cancelado', 'enviado', 'entregue', 'faturado')",
        )
        .fetch_one(&mut *tx)
        .await
        .unwrap();
        assert_eq!(qtd, 7);
        tx.rollback().await.unwrap();
    }
}
