//! Cálculo de produção: dados de entrada, pós-processamento de kits, lista de produtos e recálculo.

use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Extension, Json, Router,
};
use serde_json::json;
use sqlx::Row;
use std::collections::HashMap;
use std::sync::Arc;

use crate::core::acao::{executar_em_2_passos, Confirmar, ErroApi};
use crate::core::db::Db;
use crate::modules::geral::auth::models::AuthContext;
use crate::modules::producao::{auditoria, permissao};
use crate::core::catalogo::{param, Acao};
use crate::handlers::imports::clean_product_code;
use crate::handlers::AppState;
use crate::models::{LineConfig, Product, ProductCalculationResult, ProductOverride, QueryParams, Stock};
use crate::core::regras_produto::{e_base, produto_ativo};
use crate::modules::producao::gerenciamento::calculations::calculate_products;

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/products", get(list_products))
        .route("/api/producao/tendencias", get(tendencias_handler))
        .route("/api/producao/recalcular/preview", get(preview_recalculation))
        .route("/api/producao/recalcular/ajustar", post(apply_recalculation_adjustment))
}

/// Ações do cadastro/cálculo de produtos descritas para agentes (ver `core::catalogo`).
/// Só a prévia do recálculo entra aqui; o ajuste de estoque (escrita) fica de fora de propósito.
pub fn acoes() -> Vec<Acao> {
    vec![
        Acao::leitura(
        "listar_produtos",
        "producao",
        "Lista produtos com estoque, vendas, cobertura e sugestão de produção calculados na hora. Filtre e pagine para respostas menores.",
        "/api/products",
        vec![
            param("search", "query", "texto", false, "Busca por código ou descrição."),
            param("linha", "query", "texto", false, "Linha de produto (vários prefixos separados por vírgula: a principal e as sublinhas)."),
            param("status", "query", "texto", false, "Status calculado do produto."),
            param("categoria", "query", "texto", false, "Categoria."),
            param("base", "query", "texto", false, "Código da base."),
            param("page", "query", "inteiro", false, "Página."),
            param("limit", "query", "inteiro", false, "Itens por página."),
            param("sort", "query", "texto", false, "Campo de ordenação."),
            param("order", "query", "texto", false, "asc ou desc."),
            param("suspended_only", "query", "booleano", false, "Só os suspensos."),
            param("fixas_only", "query", "booleano", false, "Só produção fixa."),
            param("tendencia", "query", "texto", false, "Filtra por tendência: acelerando, reprimido_por_falta, caindo_com_estoque ou nao_estavel."),
        ],
    ),
        Acao::leitura(
            "listar_tendencias_produtos",
            "producao",
            "Lista os produtos em tendência relevante (`acelerando`, `reprimido_por_falta`, `caindo_com_estoque`), ordenados por magnitude da variação (%) entre média 3 meses e média histórica, com estoque atual, média 12m, média 3m, vendas 30d e meses ativos.",
            "/api/producao/tendencias",
            vec![
                param("status", "query", "texto", false, "acelerando, reprimido_por_falta, caindo_com_estoque (padrão: todos os não-estáveis)."),
                param("limit", "query", "inteiro", false, "Máximo de itens retornados (padrão 60)."),
            ],
        ),
        Acao::leitura(
            "previa_recalculo_estoque_insumo",
            "producao",
            "Calcula quanto de um insumo/embalagem foi consumido pela produção lançada de um produto e qual deveria ser o estoque (só leitura; o ajuste é feito na tela).",
            "/api/producao/recalcular/preview",
            vec![
                param("product_code", "query", "texto", true, "Código do produto acabado."),
                param("ingredient_code", "query", "texto", true, "Código do insumo/embalagem."),
            ],
        ),
    ]
}

/// A venda (pedido em aberto) do produto destino de uma troca fixa também sai do estoque da origem:
/// `origem += pedidos(destino) / fator` (fator = quantas unidades do destino saem de 1 da origem).
/// Usa os pedidos originais (sem encadear trocas). `canon` leva o código limpo ao código como está
/// em `estoque_atual`.
pub fn aplicar_vendas_do_destino(
    pedidos: &mut HashMap<String, i64>,
    pares: &[(String, String, f64)],
    canon: &HashMap<String, String>,
) {
    let originais = pedidos.clone();
    for (de, para, fator) in pares {
        if !fator.is_finite() || *fator <= 0.0 {
            continue;
        }
        let (de_c, para_c) = (clean_product_code(de), clean_product_code(para));
        let (Some(de_k), Some(para_k)) = (canon.get(&de_c), canon.get(&para_c)) else { continue };
        let vendido = originais.get(para_k).copied().unwrap_or(0);
        if vendido <= 0 {
            continue;
        }
        *pedidos.entry(de_k.clone()).or_insert(0) += (vendido as f64 / fator).round() as i64;
    }
}

#[cfg(test)]
mod testes_vendas_do_destino {
    use super::*;

    #[test]
    fn venda_do_destino_baixa_a_origem_pelo_fator() {
        let canon: HashMap<String, String> =
            [("A", "A"), ("B", "B")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        let mut p: HashMap<String, i64> = [("A".to_string(), 10), ("B".to_string(), 50)].into_iter().collect();
        aplicar_vendas_do_destino(&mut p, &[("A".into(), "B".into(), 2.5)], &canon);
        assert_eq!(p["A"], 30); // 10 + 50/2,5
        assert_eq!(p["B"], 50); // o destino não muda
    }

    #[test]
    fn par_desconhecido_ou_fator_invalido_nao_muda_nada() {
        let canon: HashMap<String, String> = [("A".to_string(), "A".to_string())].into_iter().collect();
        let mut p: HashMap<String, i64> = [("A".to_string(), 10)].into_iter().collect();
        aplicar_vendas_do_destino(&mut p, &[("A".into(), "Z".into(), 1.0), ("A".into(), "A".into(), 0.0)], &canon);
        assert_eq!(p["A"], 10);
    }
}

// Helper to query all needed arrays for calculations
pub async fn fetch_calculation_data(state: &Db) -> anyhow::Result<(
    Vec<Product>,
    Vec<Stock>,
    HashMap<String, Vec<i64>>,
    Vec<LineConfig>,
    Vec<ProductOverride>,
    HashMap<String, i64>,
)> {
    let pool = state.pool();

    let tendencia_ativa = state
        .get_setting("pcp_tendencia_ativa")
        .await
        .ok()
        .flatten()
        .map(|v| v.trim().to_lowercase() != "false" && v.trim() != "0")
        .unwrap_or(true);
    let tendencia_teto_mult = state
        .get_setting("pcp_tendencia_teto_mult")
        .await
        .ok()
        .flatten()
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|&v| v.is_finite() && v >= 1.0)
        .unwrap_or(2.5);

    // Vendas correntes últimos 30 dias (B2B não cancelado + E-commerce Tiny mapeado).
    let mut vendas_30d_map: HashMap<String, i64> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT TRIM(soi.c_cod_prod) AS cod, SUM(GREATEST(soi.n_qtde, 0))::bigint AS qtd
         FROM sales_order_items soi
         JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
         WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado'
           AND SUBSTRING(so.d_pedido FROM 1 FOR 10) ~ '^\\d{4}-\\d{2}-\\d{2}$'
           AND SUBSTRING(so.d_pedido FROM 1 FOR 10)::date >= (CURRENT_DATE - INTERVAL '30 days')::date
         GROUP BY TRIM(soi.c_cod_prod)",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            let cod: String = row.get(0);
            let q = crate::core::pg_row::pg_i64(&row, 1);
            *vendas_30d_map.entry(clean_product_code(&cod)).or_insert(0) += q;
        }
    }
    if let Ok(rows) = sqlx::query(
        "SELECT CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS cod,
                COALESCE(SUM(CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END), 0)::float8 AS qtd
         FROM ecommerce_pedido_itens it
         JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
         LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
         WHERE p.situacao_grupo <> 'cancelado'
           AND p.dedup_dgi_nf = FALSE
           AND p.data_pedido >= (CURRENT_DATE - INTERVAL '30 days')::date
           AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
           AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
         GROUP BY 1",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            let cod: String = row.get(0);
            let q = crate::core::pg_row::pg_f64(&row, 1).round() as i64;
            *vendas_30d_map.entry(clean_product_code(&cod)).or_insert(0) += q;
        }
    }

    // Sinal de ruptura nos últimos 90d em historico_producao (snap_estoque <= 0)
    let mut ruptura_90d_set: std::collections::HashSet<String> = std::collections::HashSet::new();
    if let Ok(rows) = sqlx::query_scalar::<_, String>(
        "SELECT DISTINCT TRIM(codigo) FROM historico_producao
         WHERE snap_estoque IS NOT NULL AND snap_estoque <= 0
           AND SUBSTRING(data_producao FROM 1 FOR 10) ~ '^\\d{4}-\\d{2}-\\d{2}$'
           AND SUBSTRING(data_producao FROM 1 FOR 10)::date >= (CURRENT_DATE - INTERVAL '90 days')::date",
    )
    .fetch_all(pool)
    .await
    {
        for c in rows {
            ruptura_90d_set.insert(clean_product_code(&c));
        }
    }

    let product_rows = sqlx::query(
        "SELECT codigo, descricao, linha_prefix, base, media_levantamento, base_codigo, \
                tipo, familia, conteudo_valor::float8, conteudo_unidade, data_cadastro::text FROM produtos",
    )
    .fetch_all(pool)
    .await?;

    let mut products = Vec::new();
    let mut known_codes = std::collections::HashSet::new();
    for row in product_rows {
        let code: String = row.get(0);
        let clean = clean_product_code(&code);
        known_codes.insert(clean.clone());
        products.push(Product {
            codigo: code,
            descricao: row.get(1),
            linha_prefix: row.get(2),
            base: row.get(3),
            base_codigo: row.get(5),
            media_levantamento: row.get(4),
            tipo: row.get(6),
            familia: row.get(7),
            conteudo_valor: row.get(8),
            conteudo_unidade: row.get(9),
            data_cadastro: row.get(10),
            vendas_30d: vendas_30d_map.get(&clean).copied().unwrap_or(0),
            ruptura_recente: ruptura_90d_set.contains(&clean),
            tendencia_ativa: Some(tendencia_ativa),
            tendencia_teto_mult: Some(tendencia_teto_mult),
        });
    }

    // Include Kits from kit_composicao and overrides that are not in produtos table
    if let Ok(kit_rows) = sqlx::query(
        "SELECT DISTINCT kit_codigo FROM kit_composicao"
    )
    .fetch_all(pool)
    .await
    {
        for row in kit_rows {
            let raw_kit: String = row.get(0);
            let clean_k = clean_product_code(&raw_kit);
            if !clean_k.is_empty() && !known_codes.contains(&clean_k) {
                known_codes.insert(clean_k.clone());
                let desc = sqlx::query_scalar::<_, String>(
                    "SELECT description FROM items WHERE TRIM(REPLACE(code, '\"', '')) = $1 LIMIT 1"
                )
                .bind(&clean_k)
                .fetch_optional(pool)
                .await
                .ok()
                .flatten()
                .unwrap_or_else(|| format!("Kit {}", clean_k));

                products.push(Product {
                    codigo: raw_kit,
                    descricao: desc,
                    linha_prefix: "".to_string(),
                    base: None,
                    base_codigo: None,
                    media_levantamento: 0.0,
                    tipo: None,
                    familia: None,
                    conteudo_valor: None,
                    conteudo_unidade: None,
                    data_cadastro: None,
                    vendas_30d: vendas_30d_map.get(&clean_k).copied().unwrap_or(0),
                    ruptura_recente: ruptura_90d_set.contains(&clean_k),
                    tendencia_ativa: Some(tendencia_ativa),
                    tendencia_teto_mult: Some(tendencia_teto_mult),
                });
            }
        }
    }

    // Pedidos na Produção = residual M/N (allowlist ERP). Não usar estoque_atual.pedidos_aberto (nPedidos).
    let sales_faltas_days = crate::core::sales_open::resolve_faltas_days(state).await;
    let sales_faltas_map =
        crate::core::sales_open::fetch_residual_map(pool, sales_faltas_days)
            .await
            .unwrap_or_default();

    // Prod = max(nQtdeProducao ERP, soma Unidades dos lotes abertos no Hub).
    // Evita subcontar quando o cadastro ERP atrasa vs OPs PG ainda abertas.
    let open_prod_map =
        crate::core::production_reserve::fetch_open_production_units_map(pool).await;

    let stock_rows = sqlx::query(
        "SELECT codigo, estoque, producao, fase FROM estoque_atual",
    )
    .fetch_all(pool)
    .await?;

    // Troca fixa (ex.: Natum 5 L vendido como Liss Shine 5 L): a venda do destino baixa a origem.
    let mut sales_faltas_map = sales_faltas_map;
    {
        let pares: Vec<(String, String, f64)> = sqlx::query(
            "SELECT de_produto_codigo, para_produto_codigo, quantidade
             FROM vira_composicao WHERE baixa_origem_na_venda",
        )
        .fetch_all(pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| (r.get::<String, _>(0), r.get::<String, _>(1), crate::core::pg_row::pg_f64(&r, 2)))
        .collect();
        if !pares.is_empty() {
            let canon: HashMap<String, String> = stock_rows
                .iter()
                .map(|r| {
                    let c: String = r.get(0);
                    (clean_product_code(&c), c)
                })
                .collect();
            aplicar_vendas_do_destino(&mut sales_faltas_map, &pares, &canon);
        }
    }

    let mut stocks = Vec::new();
    for row in stock_rows {
        let codigo: String = row.get(0);
        let estoque: f64 = row.get(1);
        let erp_producao: f64 = row.get(2);
        let hub_producao = open_prod_map.get(&codigo).copied().unwrap_or(0.0);
        let producao = erp_producao.max(hub_producao);
        stocks.push(Stock {
            codigo: codigo.clone(),
            estoque: estoque.round() as i64,
            producao: producao.round() as i64,
            pedidos_aberto: *sales_faltas_map.get(&codigo).unwrap_or(&0),
            fase: row.get(3),
        });
    }

    let configs = state.get_line_configs().await.map_err(|e| anyhow::anyhow!(e))?;
    let overrides = state.get_all_overrides().await.map_err(|e| anyhow::anyhow!(e))?;

    let mut fat_map = HashMap::new();
    let fat_rows = sqlx::query(
        "SELECT codigo, mes, quantidade::bigint FROM historico_faturamento",
    )
        .fetch_all(pool)
        .await?;
    for row in fat_rows {
        let code: String = row.get(0);
        let mes: i32 = row.get(1);
        let qty = crate::core::pg_row::pg_i64(&row, 2);
        let entry = fat_map.entry(code).or_insert_with(|| vec![0; 12]);
        if mes >= 1 && mes <= 12 {
            entry[(mes - 1) as usize] = qty;
        }
    }

    // E-commerce (Tiny ERP): soma apenas meses fechados nas séries mensais e na média mensal da Produção.
    let (ecom_fat_map, meses_ecom) =
        crate::modules::vendas_online::impacto::fetch_ecommerce_closed_monthly_sales(
            pool,
            chrono::Local::now().date_naive(),
        )
        .await;
    if meses_ecom > 0 && !ecom_fat_map.is_empty() {
        let mut ecom_soma_por_limpo: HashMap<String, i64> = HashMap::with_capacity(ecom_fat_map.len());
        for (codigo, meses) in &ecom_fat_map {
            let entry = fat_map.entry(codigo.clone()).or_insert_with(|| vec![0; 12]);
            let mut soma = 0i64;
            for (i, &q) in meses.iter().enumerate() {
                entry[i] += q;
                soma += q;
            }
            if soma > 0 {
                *ecom_soma_por_limpo
                    .entry(clean_product_code(codigo))
                    .or_insert(0) += soma;
            }
        }
        for prod in &mut products {
            if let Some(&soma_ecom) = ecom_soma_por_limpo.get(&clean_product_code(&prod.codigo)) {
                prod.media_levantamento =
                    crate::modules::vendas_online::impacto::combinar_media_mensal(
                        prod.media_levantamento,
                        soma_ecom,
                        meses_ecom,
                    );
            }
        }
    }

    Ok((products, stocks, fat_map, configs, overrides, sales_faltas_map))
}

pub fn calcular_falta_liquida_kit(
    kit: &ProductCalculationResult,
    kits_em_montagem: i64,
) -> i64 {
    let rec = kit.producao_recomendada.max(0);
    if rec == 0 {
        return 0;
    }
    let em_montagem = kits_em_montagem.max(0);
    if kit.estoque_ideal_manual.is_some() {
        // Quando o objetivo foi definido manualmente, `calculate_products` não abateu estoque/produção.
        (rec - kit.estoque.max(0) - em_montagem).max(0)
    } else {
        // O cálculo automático já descontou `kit.producao` do ERP; abater só montagens ainda não refletidas.
        let em_montagem_extra = (em_montagem - kit.producao.max(0)).max(0);
        (rec - em_montagem_extra).max(0)
    }
}

/// Carrega contexto de deduplicação para kits em produção:
/// 1) `kits_em_montagem`: soma aberta em `kit_assembly_orders` por `kit_product_code` limpo;
/// 2) `tiny_explodido_via_kit`: soma aberta no Tiny (`eh_kit = true`) já explodida em `sales_open`
///    por código de componente limpo (evita dupla contagem no componente misto).
pub async fn fetch_kit_dedup_context(
    pool: &sqlx::PgPool,
) -> (HashMap<String, i64>, HashMap<String, i64>) {
    let mut kits_em_montagem: HashMap<String, i64> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT TRIM(kit_product_code) AS cod,
                COALESCE(SUM(GREATEST(quantity - COALESCE(quantity_assembled, 0), 0)), 0)::float8 AS qtd
         FROM kit_assembly_orders
         WHERE UPPER(COALESCE(status, 'PENDING')) NOT IN ('COMPLETED', 'CONCLUIDO', 'CANCELLED', 'CANCELADO')
         GROUP BY TRIM(kit_product_code)",
    )
    .fetch_all(pool)
    .await
    {
        for r in rows {
            let cod: String = r.get(0);
            let qtd = r.get::<f64, _>(1).ceil() as i64;
            if qtd > 0 {
                *kits_em_montagem.entry(clean_product_code(&cod)).or_insert(0) += qtd;
            }
        }
    }

    let mut tiny_explodido_via_kit: HashMap<String, i64> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT TRIM(k.codigo_nexus) AS codigo_nexus,
                ROUND(COALESCE(SUM(it.quantidade * k.quantidade), 0))::bigint AS qtd
         FROM ecommerce_pedido_itens it
         JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
         JOIN ecommerce_sku_map_kits k ON k.sku_tiny = it.sku_tiny
         WHERE p.situacao_grupo = 'aberto'
           AND COALESCE(p.exp_status, 'Pendente') NOT IN ('Despachado', 'Cancelado')
           AND COALESCE(LOWER(p.situacao), '') NOT IN ('cancelado', 'enviado', 'entregue', 'faturado')
           AND p.dedup_dgi_nf = FALSE
           AND it.eh_kit = TRUE
           AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
         GROUP BY TRIM(k.codigo_nexus)",
    )
    .fetch_all(pool)
    .await
    {
        for r in rows {
            let cod: String = r.get(0);
            let qtd: i64 = r.get(1);
            if qtd > 0 {
                *tiny_explodido_via_kit
                    .entry(clean_product_code(&cod))
                    .or_insert(0) += qtd;
            }
        }
    }

    (kits_em_montagem, tiny_explodido_via_kit)
}

pub fn post_process_kit_only_production(
    computed: &mut [ProductCalculationResult],
    kit_composition: &HashMap<String, Vec<(String, f64, Option<f64>, Option<i32>)>>,
) {
    let vazio = HashMap::new();
    post_process_kit_only_production_com_contexto(computed, kit_composition, &vazio, &vazio);
}

pub fn post_process_kit_only_production_com_contexto(
    computed: &mut [ProductCalculationResult],
    kit_composition: &HashMap<String, Vec<(String, f64, Option<f64>, Option<i32>)>>,
    kits_em_montagem: &HashMap<String, i64>,
    tiny_explodido_via_kit: &HashMap<String, i64>,
) {
    let mut kit_codes_set = std::collections::HashSet::new();
    for k in kit_composition.keys() {
        kit_codes_set.insert(clean_product_code(k));
        kit_codes_set.insert(k.trim().to_string());
        kit_codes_set.insert(k.replace('.', "").trim().to_string());
    }
    for p in computed.iter_mut() {
        let clean = clean_product_code(&p.codigo);
        let norm = p.codigo.replace('.', "").trim().to_string();
        if kit_codes_set.contains(&clean) || kit_codes_set.contains(p.codigo.trim()) || kit_codes_set.contains(&norm) || p.categoria_produto.as_deref() == Some("kit") {
            p.is_kit = Some(true);
            if p.categoria_produto.is_none() {
                p.categoria_produto = Some("kit".to_string());
            }
        }
    }

    // 1. Build a map of clean product code -> index in computed slice
    let mut code_to_idx = HashMap::new();
    for (i, p) in computed.iter().enumerate() {
        code_to_idx.insert(clean_product_code(&p.codigo), i);
        code_to_idx.insert(p.codigo.trim().to_string(), i);
        code_to_idx.insert(p.codigo.replace('.', "").trim().to_string(), i);
    }

    // 2. Build a map of component -> list of (parent_kit_code, qty_per_kit)
    let mut component_to_kits: HashMap<String, Vec<(String, f64)>> = HashMap::new();
    for (kit_code, components) in kit_composition {
        let clean_kit = clean_product_code(kit_code);
        for (comp, qty, _fq, _fk) in components {
            let clean_comp = clean_product_code(comp);
            let comp_trim = comp.trim().to_string();
            let comp_dotless = comp.replace('.', "").trim().to_string();
            component_to_kits.entry(clean_comp).or_default().push((clean_kit.clone(), *qty));
            component_to_kits.entry(comp_trim).or_default().push((clean_kit.clone(), *qty));
            component_to_kits.entry(comp_dotless).or_default().push((clean_kit.clone(), *qty));
        }
    }

    // 3. For each computed product, if it's a component of kits, propagate demand
    for i in 0..computed.len() {
        let comp_code = clean_product_code(&computed[i].codigo);
        if let Some(kits) = component_to_kits.get(&comp_code) {
            let mut total_kit_demand: f64 = 0.0;
            let mut parent_kit_labels: Vec<String> = Vec::new();
            let mut seen_parent_kits = std::collections::HashSet::new();

            for (kit_code, qty_per_kit) in kits {
                if seen_parent_kits.contains(kit_code) {
                    continue;
                }
                seen_parent_kits.insert(kit_code.clone());

                if let Some(&kit_idx) = code_to_idx.get(kit_code) {
                    let em_montagem = kits_em_montagem.get(kit_code).copied().unwrap_or(0);
                    let falta_liquida_kit =
                        calcular_falta_liquida_kit(&computed[kit_idx], em_montagem);
                    if falta_liquida_kit > 0 {
                        let demand_from_kit = falta_liquida_kit as f64 * (*qty_per_kit);
                        total_kit_demand += demand_from_kit;
                        parent_kit_labels.push(format!("{} ({} un)", kit_code, demand_from_kit.round() as i64));
                    } else {
                        parent_kit_labels.push(kit_code.clone());
                    }
                } else {
                    parent_kit_labels.push(kit_code.clone());
                }
            }

            if !parent_kit_labels.is_empty() {
                computed[i].is_kit_component = Some(true);
                computed[i].parent_kits = Some(parent_kit_labels);
            }

            let apenas_kit = computed[i].produzir_apenas_kit.unwrap_or(0) == 1;

            if apenas_kit {
                let total_needed = total_kit_demand.round() as i64;
                let efp = computed[i].estoque_futuro_com_producao;
                let deficit = (total_needed - efp).max(0);

                if deficit > 0 {
                    computed[i].producao_recomendada = deficit;
                    computed[i].status = "critico".to_string();
                    computed[i].status_label = "Produzir para Kit".to_string();
                } else {
                    computed[i].producao_recomendada = 0;
                    computed[i].status = "saudavel".to_string();
                    computed[i].status_label = "Estoque OK (Apenas Kit)".to_string();
                }
            } else if total_kit_demand > 0.0 {
                // Item is sold individually AND used in kits (produzir_apenas_kit == 0).
                // Evita dupla contagem de kits abertos do Tiny que já vieram explodidos em `sales_open`.
                let ja_em_sales_open = tiny_explodido_via_kit
                    .get(&comp_code)
                    .copied()
                    .unwrap_or(0)
                    .max(0) as f64;
                let extra_kit_demand = (total_kit_demand - ja_em_sales_open).max(0.0);
                if extra_kit_demand > 0.0 {
                    let total_target = computed[i].estoque_ideal_qtd + extra_kit_demand;
                    let efp = computed[i].estoque_futuro_com_producao;
                    let deficit = (total_target.round() as i64 - efp).max(0);

                    if deficit > computed[i].producao_recomendada {
                        computed[i].producao_recomendada = deficit;
                        if computed[i].status == "saudavel" || computed[i].status == "abundante" {
                            computed[i].status = "critico".to_string();
                            computed[i].status_label = "Demanda de Kits".to_string();
                        }
                    }
                }
            }
        }
    }
}

// 6. GET /api/products (List products, calculate stock metrics in real-time, filter and paginate)
pub async fn list_products(
    State(state): State<Arc<AppState>>,
    Query(params): Query<QueryParams>,
) -> impl IntoResponse {
    match listar_produtos(&state.db, &params).await {
        Ok(corpo) => (StatusCode::OK, Json(corpo)).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": e }))).into_response(),
    }
}

/// Serviço da lista de produtos (a mesma de `GET /api/products`): cálculo na hora, filtros, segmento e paginação.
/// Outros serviços (fila automática do planejamento) usam este para não recalcular a "Demanda de Produção" à parte.
pub async fn listar_produtos(db: &Db, params: &QueryParams) -> Result<serde_json::Value, String> {
    let (products, stocks, fat_map, configs, overrides, sales_faltas_map) =
        match fetch_calculation_data(db).await {
        Ok(data) => data,
        Err(e) => return Err(format!("Erro ao ler dados para cálculos: {}", e)),
    };

    // Calculate all items in real time
    let mut computed = calculate_products(&products, &stocks, &fat_map, &configs, &overrides);

    // Fetch kit composition and apply kit-only + deduplicated mixed-component overrides
    let kit_composition = db.get_kit_composition().await.unwrap_or_default();
    let (kits_em_montagem, tiny_explodido_via_kit) = fetch_kit_dedup_context(db.pool()).await;
    post_process_kit_only_production_com_contexto(
        &mut computed,
        &kit_composition,
        &kits_em_montagem,
        &tiny_explodido_via_kit,
    );
    // Saindo de linha: a sugestão passa a ser o que a embalagem exclusiva que sobrou permite produzir.
    crate::modules::producao::saindo_de_linha::aplicar_na_demanda(db, &mut computed).await;

    let mut kit_components_set = std::collections::HashSet::new();
    for components in kit_composition.values() {
        for (comp, _qty, _fq, _fk) in components {
            kit_components_set.insert(comp.clone());
        }
    }

    // Fetch formulation and latest stock levels for error decoration
    let pool = db.pool();

    let target_days_coloracao = {
        let mut target = 90.0;
        if let Ok(Some(val)) = sqlx::query_scalar::<_, String>(
            "SELECT value FROM config WHERE key = 'compras_coloracao'",
        )
        .fetch_optional(pool)
        .await
        {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&val) {
                if let Some(days) = json.get("targetDays").and_then(|d| d.as_f64()) {
                    target = days;
                }
            }
        }
        target
    };

    let target_days_apoio = {
        let mut target = 90.0;
        if let Ok(Some(val)) = sqlx::query_scalar::<_, String>(
            "SELECT value FROM config WHERE key = 'compras_apoio'",
        )
        .fetch_optional(pool)
        .await
        {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&val) {
                if let Some(days) = json.get("targetDays").and_then(|d| d.as_f64()) {
                    target = days;
                }
            }
        }
        target
    };

    let mut category_parent_map: HashMap<String, String> = HashMap::new();
    if let Ok(rows) = sqlx::query("SELECT id, parent_id FROM categories")
        .fetch_all(pool)
        .await
    {
        for row in rows {
            if let Some(p_id) = row.get::<Option<String>, _>(1) {
                category_parent_map.insert(row.get(0), p_id);
            }
        }
    }

    let resolve_root_category = |cat_id: &str, parent_map: &HashMap<String, String>| -> String {
        let mut current = cat_id.to_string();
        let mut visited = std::collections::HashSet::new();
        visited.insert(current.clone());
        while let Some(parent) = parent_map.get(&current) {
            if visited.contains(parent) {
                break;
            }
            current = parent.clone();
            visited.insert(current.clone());
        }
        current
    };

    let mut formulations_map: HashMap<String, Vec<(String, String, f64)>> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT product_code, ingredient_code, description, quantity FROM formulations",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            let p_code: String = row.get(0);
            let ing_code: String = row.get(1);
            let desc: String = row.get::<Option<String>, _>(2).unwrap_or_default();
            let qty: f64 = row.get(3);
            let ingredients = formulations_map.entry(p_code).or_default();
            if let Some(existing) = ingredients.iter_mut().find(|(code, _, _)| code == &ing_code) {
                existing.2 += qty;
            } else {
                ingredients.push((ing_code, desc, qty));
            }
        }
    }

    let mut item_stock_map: HashMap<String, f64> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT DISTINCT ON (item_code) item_code, stock_qty
         FROM stock_snapshots
         ORDER BY item_code, snapshot_date DESC, id DESC",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            item_stock_map.insert(row.get(0), row.get(1));
        }
    }

    let mut purchase_transit_map: HashMap<String, i64> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT poi.c_referencia, SUM(poi.n_qtde - poi.n_chegou)
         FROM purchase_order_items poi
         JOIN purchase_orders po ON poi.n_pedido_registro = po.n_registro
         WHERE COALESCE(po.status_nexus, 'aberto') NOT IN ('despachado', 'cancelado')
           AND COALESCE(po.c_status, '') <> 'T'
           AND (poi.n_qtde > poi.n_chegou)
         GROUP BY poi.c_referencia",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            let code: String = row.get(0);
            let qty: f64 = row.get(1);
            purchase_transit_map.insert(code, qty.round() as i64);
        }
    }

    let mut component_to_kits: HashMap<String, Vec<String>> = HashMap::new();
    for (kit_code, components) in &kit_composition {
        let clean_kit = clean_product_code(kit_code);
        for (comp, _qty, _fq, _fk) in components {
            let clean_comp = clean_product_code(comp);
            let entry = component_to_kits.entry(clean_comp).or_default();
            if !entry.contains(&clean_kit) {
                entry.push(clean_kit.clone());
            }
        }
    }

    // Fila de demandas e Planejamento ativo
    let mut fila_set = std::collections::HashSet::new();
    if let Ok(rows) = sqlx::query("SELECT codigo_produto FROM producao_fila_demandas")
        .fetch_all(pool)
        .await
    {
        for r in rows {
            let c: String = r.get(0);
            fila_set.insert(clean_product_code(&c));
            fila_set.insert(c.trim().to_string());
        }
    }

    let mut planejado_set = std::collections::HashSet::new();
    if let Ok(rows) = sqlx::query(
        "SELECT codigo_produto FROM producao_planejamento_semanal pp WHERE pp.ordem_status IN ('planejado', 'aprovado') AND NOT EXISTS (SELECT 1 FROM lote_custom_status c WHERE c.lote_number = COALESCE(NULLIF(TRIM(pp.lote_erp), ''), pp.id) AND c.custom_status IN ('Finalizada', 'Ordem Finalizada')) AND NOT EXISTS (SELECT 1 FROM stock_movements sm WHERE pp.lote_erp IS NOT NULL AND TRIM(pp.lote_erp) <> '' AND sm.document_number = TRIM(pp.lote_erp) AND sm.item_type = 'produto' AND sm.movement_type = 'entrada')"
    )
    .fetch_all(pool)
    .await
    {
        for r in rows {
            let c: String = r.get(0);
            planejado_set.insert(clean_product_code(&c));
            planejado_set.insert(c.trim().to_string());
        }
    }

    // Decorate computed items with formulation and missing ingredients info
    for p in &mut computed {
        let clean_code = clean_product_code(&p.codigo);
        let trimmed_code = p.codigo.trim().to_string();

        let in_queue = fila_set.contains(&clean_code) || fila_set.contains(&trimmed_code);
        p.na_fila = Some(in_queue);

        let in_plan = planejado_set.contains(&clean_code) || planejado_set.contains(&trimmed_code);
        p.planejado_semana = Some(in_plan);

        let has_conflict = (p.is_producao_programada == Some(1) && p.is_lancamento)
            || (p.producao_programada_disparo.is_some() && p.producao_programada_objetivo.is_some()
                && p.producao_programada_disparo.unwrap_or(0) >= p.producao_programada_objetivo.unwrap_or(0));
        p.conflito_regra = Some(has_conflict);
        let clean_code = clean_product_code(&p.codigo);
        let is_kit = kit_composition.contains_key(&p.codigo) || kit_composition.contains_key(&clean_code) || p.is_kit == Some(true);
        p.is_kit = Some(is_kit);
        if is_kit && p.categoria_produto.is_none() {
            p.categoria_produto = Some("kit".to_string());
        }
        if p.is_kit_component.is_none() || p.is_kit_component == Some(false) {
            p.is_kit_component = Some(kit_components_set.contains(&p.codigo) || kit_components_set.contains(&clean_code));
        }
        if p.parent_kits.is_none() {
            p.parent_kits = component_to_kits.get(&clean_code).cloned();
        }

        let has_form = formulations_map.contains_key(&p.codigo);
        let mut missing = Vec::new();
        if has_form && p.producao_recomendada > 0 {
            if let Some(ingredients) = formulations_map.get(&p.codigo) {
                for (ing_code, desc, qty) in ingredients {
                    let req = p.producao_recomendada as f64 * qty;
                    let stock = *item_stock_map.get(ing_code).unwrap_or(&0.0);
                    if stock < req {
                        missing.push(desc.clone());
                    }
                }
            }
        }
        p.has_formulation = has_form;
        p.missing_ingredients = missing;

        // Populate sales order faltas and purchase transit
        let active_faltas = *sales_faltas_map.get(&p.codigo).unwrap_or(&0);
        let transit_purchase = *purchase_transit_map.get(&p.codigo).unwrap_or(&0);
        p.faltas_ativas = Some(active_faltas);
        p.pedidos_compra_aberto = Some(transit_purchase);

        // Calculate sugestao_compra if the category resolves to coloracao or apoio
        let cat_p = p.categoria_produto.as_deref().unwrap_or("");
        let root_cat = if !cat_p.is_empty() {
            resolve_root_category(cat_p, &category_parent_map)
        } else {
            "".to_string()
        };
        let is_coloracao = root_cat == "cat_coloracao";
        let is_apoio = root_cat == "cat_apoio";

        if is_coloracao || is_apoio {
            let target_days = if is_coloracao { target_days_coloracao } else { target_days_apoio };
            let media_vendas = p.media_vendas;
            // Recalculate ideal quantity: (target_days / 30) * media_vendas (respect manual override if present)
            let ideal_qty = if let Some(manual_ideal) = p.estoque_ideal_manual {
                manual_ideal as f64
            } else {
                (target_days / 30.0) * media_vendas
            };
            p.estoque_ideal_qtd = ideal_qty;

            let current_stock = p.estoque as f64;
            let faltas = active_faltas as f64;
            let in_transit = transit_purchase as f64;
            let suggestion = ideal_qty + faltas - current_stock - in_transit;
            p.sugestao_compra = Some(if suggestion > 0.0 { suggestion.round() as i64 } else { 0 });
        }
    }

    // Lista geral: sem kit, coloração, apoio e base.
    // Base só entra quando o filtro pede Gestão de Bases.
    computed.retain(|p| {
        let clean_code = clean_product_code(&p.codigo);
        let is_kit = kit_composition.contains_key(&p.codigo) || kit_composition.contains_key(&clean_code);
        let cat_p = p.categoria_produto.as_deref().unwrap_or("");
        let root_cat = if !cat_p.is_empty() {
            resolve_root_category(cat_p, &category_parent_map)
        } else {
            "".to_string()
        };
        let is_coloracao = root_cat == "cat_coloracao";
        let is_apoio = root_cat == "cat_apoio";
        let is_base = e_base(p.tipo.as_deref(), &root_cat, p.status_produto.as_deref().unwrap_or(""));

        if params.programadas_only == Some(true) || params.status.as_deref() == Some("programadas") {
            return p.is_producao_programada == Some(1);
        }

        if params.fixas_only == Some(true) {
            if is_base {
                return false;
            }
            let marcado = p.is_lancamento_manual == Some(1);
            let tem_teto = p.lancamento_gatilho.filter(|n| *n > 0).is_some()
                || p.lancamento_estoque_maximo.filter(|n| *n > 0).is_some();
            return marcado || tem_teto;
        }

        if let Some(ref status) = params.status {
            if (status == "kit" || status == "kits") && is_kit {
                return true;
            }
            if status == "coloracao" && is_coloracao {
                return true;
            }
            if status == "apoio" && is_apoio {
                return true;
            }
            if (status == "base" || status == "bases") && is_base {
                return true;
            }
        }
        if let Some(ref cat) = params.categoria {
            if (cat == "kit" || cat == "kits" || cat == "cat_kit" || cat == "cat_kits") && is_kit {
                return true;
            }
            if cat == "cat_base" && is_base {
                return true;
            }
            if cat == "cat_coloracao" && is_coloracao {
                return true;
            }
            if cat == "cat_apoio" && is_apoio {
                return true;
            }
        }

        if params.include_bases == Some(true) && is_base {
            return true;
        }

        if params.include_kits == Some(true) {
            if params.include_programadas != Some(true) && params.show_hidden != Some(true) && p.is_producao_programada == Some(1) {
                return false;
            }
            return true;
        }

        let is_prog = p.is_producao_programada == Some(1);
        let em_fixa = p.is_lancamento_manual == Some(1)
            || p.lancamento_gatilho.filter(|n| *n > 0).is_some()
            || p.lancamento_estoque_maximo.filter(|n| *n > 0).is_some();

        if params.include_all_regimes == Some(true) {
            if !is_base && (is_prog || em_fixa) {
                return true;
            }
        } else {
            if params.include_programadas != Some(true) && params.show_hidden != Some(true) && is_prog {
                return false;
            }
            if params.include_fixas != Some(true) && em_fixa {
                return false;
            }
        }

        !is_kit && !is_coloracao && !is_apoio && !is_base
    });

    // Extract stats for metadata based on visible products (excluding hidden ones and ignored statuses)
    let ignored_statuses = crate::core::regras_produto::status_ignorados_padrao();
    let visible_products: Vec<&crate::models::ProductCalculationResult> = computed
        .iter()
        .filter(|p| {
            let cat_p = p.categoria_produto.as_deref().unwrap_or("");
            let root_cat = if !cat_p.is_empty() {
                resolve_root_category(cat_p, &category_parent_map)
            } else {
                "".to_string()
            };
            let is_base = e_base(p.tipo.as_deref(), &root_cat, p.status_produto.as_deref().unwrap_or(""));

            if is_base && (params.include_bases == Some(true) || params.categoria.as_deref() == Some("cat_base") || params.status.as_deref() == Some("bases") || params.status.as_deref() == Some("base")) {
                return p.visivel.unwrap_or(1) != 0;
            }

            produto_ativo(p.status_produto.as_deref().unwrap_or("ativo"), p.visivel, &ignored_statuses)
        })
        .collect();
    let count_critico = visible_products.iter().filter(|p| p.status == "critico").count();
    let count_ordem = visible_products.iter().filter(|p| p.status == "ordem").count();
    let count_saudavel = visible_products.iter().filter(|p| p.status == "saudavel").count();
    let count_abundante = visible_products.iter().filter(|p| p.status == "abundante").count();
    let count_lancamentos = visible_products.iter().filter(|p| p.is_lancamento).count();
    let total_visible = visible_products.len();

    // Apply visibility filter (skip for programadas_only — items programados devem aparecer mesmo que ocultos)
    let is_programadas_view = params.programadas_only == Some(true)
        || params.status.as_deref() == Some("programadas")
        || params.segment.as_deref() == Some("programadas");
    let show_hidden = params.show_hidden.unwrap_or(false);
    if !show_hidden && !params.suspended_only.unwrap_or(false) && !is_programadas_view {
        computed.retain(|p| {
            let cat_p = p.categoria_produto.as_deref().unwrap_or("");
            let root_cat = if !cat_p.is_empty() {
                resolve_root_category(cat_p, &category_parent_map)
            } else {
                "".to_string()
            };
            let is_base = e_base(p.tipo.as_deref(), &root_cat, p.status_produto.as_deref().unwrap_or(""));

            if is_base && (params.include_bases == Some(true) || params.categoria.as_deref() == Some("cat_base") || params.status.as_deref() == Some("bases") || params.status.as_deref() == Some("base")) {
                return p.visivel.unwrap_or(1) != 0;
            }

            let status = p.status_produto.as_deref().unwrap_or("ativo");
            if ignored_statuses.contains(&status.to_string()) {
                return false;
            }
            if params.include_all_regimes == Some(true) && p.is_producao_programada == Some(1) {
                return true;
            }
            p.visivel.unwrap_or(1) != 0
        });
    }

    // Apply suspended filter if requested
    if params.suspended_only.unwrap_or(false) {
        computed.retain(|p| {
            let status = p.status_produto.as_deref().unwrap_or("ativo");
            ignored_statuses.contains(&status.to_string()) || p.visivel.unwrap_or(1) == 0
        });
    }

    // Apply filtering
    if let Some(ref search) = params.search {
        if !search.trim().is_empty() {
            let term = search.trim().to_lowercase();
            computed.retain(|p| {
                p.codigo.to_lowercase().contains(&term) || p.descricao.to_lowercase().contains(&term)
            });
        }
    }

    if let Some(ref line) = params.linha {
        if !line.is_empty() && line != "ALL" {
            // Aceita vários prefixos separados por vírgula (a principal mais as sublinhas dela).
            let prefixos: Vec<&str> = line.split(',').map(str::trim).collect();
            computed.retain(|p| prefixos.contains(&p.linha_prefix.as_str()));
        }
    }

    if let Some(ref status) = params.status {
        if !status.is_empty() && status != "ALL" {
            match status.as_str() {
                "ERR_NO_FORMULA" => {
                    computed.retain(|p| !p.has_formulation);
                }
                "ERR_MISSING_MATS" => {
                    computed.retain(|p| !p.missing_ingredients.is_empty());
                }
                "ERR_ANY" => {
                    computed.retain(|p| !p.has_formulation || !p.missing_ingredients.is_empty());
                }
                "coloracao" => {
                    computed.retain(|p| {
                        let cat_p = p.categoria_produto.as_deref().unwrap_or("");
                        let root_cat = if !cat_p.is_empty() {
                            resolve_root_category(cat_p, &category_parent_map)
                        } else {
                            "".to_string()
                        };
                        root_cat == "cat_coloracao"
                    });
                }
                "apoio" => {
                    computed.retain(|p| {
                        let cat_p = p.categoria_produto.as_deref().unwrap_or("");
                        let root_cat = if !cat_p.is_empty() {
                            resolve_root_category(cat_p, &category_parent_map)
                        } else {
                            "".to_string()
                        };
                        root_cat == "cat_apoio"
                    });
                }
                "base" | "bases" => {
                    computed.retain(|p| {
                        let cat_p = p.categoria_produto.as_deref().unwrap_or("");
                        let root_cat = if !cat_p.is_empty() {
                            resolve_root_category(cat_p, &category_parent_map)
                        } else {
                            "".to_string()
                        };
                        e_base(p.tipo.as_deref(), &root_cat, p.status_produto.as_deref().unwrap_or(""))
                    });
                }
                _ => {
                    computed.retain(|p| p.status == *status);
                }
            }
        }
    }

    if let Some(ref cat) = params.categoria {
        if !cat.is_empty() && cat != "ALL" {
            computed.retain(|p| {
                let cat_p = p.categoria_produto.as_deref().unwrap_or("");
                let root_cat = if !cat_p.is_empty() {
                    resolve_root_category(cat_p, &category_parent_map)
                } else {
                    "".to_string()
                };
                root_cat == *cat
                    || (cat == "cat_base"
                        && e_base(p.tipo.as_deref(), "", p.status_produto.as_deref().unwrap_or("")))
            });
        }
    }

    if let Some(ref base_filter) = params.base {
        if !base_filter.is_empty() && base_filter != "ALL" {
            if base_filter == "HAS_BASE" {
                computed.retain(|p| p.base.is_some() && !p.base.as_ref().unwrap().trim().is_empty());
            } else if base_filter == "NO_BASE" {
                computed.retain(|p| p.base.is_none() || p.base.as_ref().unwrap().trim().is_empty());
            } else {
                computed.retain(|p| {
                    p.base.as_ref().map(|b| b.trim() == base_filter).unwrap_or(false)
                });
            }
        }
    }

    if let Some(ref tend_filter) = params.tendencia {
        let t = tend_filter.trim();
        if !t.is_empty() && t != "ALL" {
            if t == "nao_estavel" {
                computed.retain(|p| p.tendencia_status != "estavel" && !p.tendencia_status.is_empty());
            } else {
                let allowed: Vec<&str> = t.split(',').map(str::trim).collect();
                computed.retain(|p| allowed.contains(&p.tendencia_status.as_str()));
            }
        }
    }

    // Apply sorting
    if let Some(ref sort_field) = params.sort {
        let is_desc = params.order.as_deref().unwrap_or("asc") == "desc";
        match sort_field.as_str() {
            "codigo" => {
                computed.sort_by(|a, b| {
                    let res = a.codigo.cmp(&b.codigo);
                    if is_desc { res.reverse() } else { res }
                });
            }
            "descricao" => {
                computed.sort_by(|a, b| {
                    let res = a.descricao.to_lowercase().cmp(&b.descricao.to_lowercase());
                    if is_desc { res.reverse() } else { res }
                });
            }
            "estoque_futuro_com_producao" | "efp" => {
                computed.sort_by(|a, b| {
                    let res = a.estoque_futuro_com_producao.cmp(&b.estoque_futuro_com_producao);
                    if is_desc { res.reverse() } else { res }
                });
            }
            "duracao_meses" => {
                computed.sort_by(|a, b| {
                    let res = a.duracao_meses.partial_cmp(&b.duracao_meses).unwrap_or(std::cmp::Ordering::Equal);
                    if is_desc { res.reverse() } else { res }
                });
            }
            "status" => {
                computed.sort_by(|a, b| {
                    let res = a.status.cmp(&b.status);
                    if is_desc { res.reverse() } else { res }
                });
            }
            "producao_recomendada" => {
                computed.sort_by(|a, b| {
                    let res = a.producao_recomendada.cmp(&b.producao_recomendada);
                    if is_desc { res.reverse() } else { res }
                });
            }
            _ => {}
        }
    }

    // Compute segment counts across all visible products before segment filter
    let count_needed = computed.iter().filter(|p| {
        p.producao_recomendada > 0 || p.na_fila == Some(true) || p.planejado_semana == Some(true)
    }).count();
    let count_normal = computed.iter().filter(|p| {
        let is_prog = p.is_producao_programada == Some(1);
        let is_fixa = p.is_lancamento_manual == Some(1)
            || p.lancamento_gatilho.filter(|n| *n > 0).is_some()
            || p.lancamento_estoque_maximo.filter(|n| *n > 0).is_some();
        let is_kit_comp = p.is_kit_component == Some(true);
        !is_kit_comp && !is_prog && !is_fixa
    }).count();
    let count_kit_mixed = computed.iter().filter(|p| {
        p.is_kit_component == Some(true) && p.produzir_apenas_kit != Some(1)
    }).count();
    let count_kit_only = computed.iter().filter(|p| {
        p.is_kit_component == Some(true) && p.produzir_apenas_kit == Some(1)
    }).count();
    let count_programadas = computed.iter().filter(|p| {
        p.is_producao_programada == Some(1)
    }).count();
    let count_fixas = computed.iter().filter(|p| {
        p.is_lancamento_manual == Some(1)
            || p.lancamento_gatilho.filter(|n| *n > 0).is_some()
            || p.lancamento_estoque_maximo.filter(|n| *n > 0).is_some()
    }).count();

    // Apply segment filter if provided
    if let Some(ref seg) = params.segment {
        match seg.as_str() {
            "needed" => {
                computed.retain(|p| p.producao_recomendada > 0 || p.na_fila == Some(true) || p.planejado_semana == Some(true));
            }
            "normal" => {
                computed.retain(|p| {
                    let is_prog = p.is_producao_programada == Some(1);
                    let is_fixa = p.is_lancamento_manual == Some(1)
                        || p.lancamento_gatilho.filter(|n| *n > 0).is_some()
                        || p.lancamento_estoque_maximo.filter(|n| *n > 0).is_some();
                    let is_kit_comp = p.is_kit_component == Some(true);
                    !is_kit_comp && !is_prog && !is_fixa
                });
            }
            "kit_mixed" => {
                computed.retain(|p| {
                    p.is_kit_component == Some(true) && p.produzir_apenas_kit != Some(1)
                });
            }
            "kit_only" => {
                computed.retain(|p| {
                    p.is_kit_component == Some(true) && p.produzir_apenas_kit == Some(1)
                });
            }
            "programadas" => {
                computed.retain(|p| p.is_producao_programada == Some(1));
            }
            "fixas" => {
                computed.retain(|p| {
                    p.is_lancamento_manual == Some(1)
                        || p.lancamento_gatilho.filter(|n| *n > 0).is_some()
                        || p.lancamento_estoque_maximo.filter(|n| *n > 0).is_some()
                });
            }
            _ => {}
        }
    }

    let total_items = computed.len();

    // Get unique base names for filter dropdown
    let mut bases_set = HashMap::new();
    for p in &products {
        if let Some(ref b) = p.base {
            let b_trimmed = b.trim();
            if !b_trimmed.is_empty() {
                bases_set.insert(b_trimmed.to_string(), true);
            }
        }
    }
    let mut unique_bases: Vec<String> = bases_set.into_keys().collect();
    unique_bases.sort();

    // Paginate
    let page = params.page.unwrap_or(1);
    let limit = params.limit.unwrap_or(50);
    let total_pages = (total_items + limit - 1) / limit;
    
    let start = (page - 1) * limit;
    let items_slice = if start < total_items {
        let end = std::cmp::min(start + limit, total_items);
        computed[start..end].to_vec()
    } else {
        Vec::new()
    };

    Ok(json!({
        "items": items_slice,
        "total": total_items,
        "page": page,
        "limit": limit,
        "total_pages": total_pages,
        "stats": {
            "critico": count_critico,
            "ordem": count_ordem,
            "saudavel": count_saudavel,
            "abundante": count_abundante,
            "lancamentos": count_lancamentos,
            "total_visible": total_visible,
        },
        "segment_counts": {
            "needed": count_needed,
            "normal": count_normal,
            "kit_mixed": count_kit_mixed,
            "kit_only": count_kit_only,
            "programadas": count_programadas,
            "fixas": count_fixas,
        },
        "bases": unique_bases,
    }))
}

// GET /api/producao/tendencias?status=&limit=
#[derive(Debug, serde::Deserialize)]
pub struct TendenciasQuery {
    pub status: Option<String>,
    pub limit: Option<usize>,
}

pub async fn tendencias_handler(
    State(state): State<Arc<AppState>>,
    Query(q): Query<TendenciasQuery>,
) -> impl IntoResponse {
    let params = QueryParams {
        include_kits: Some(true),
        include_all_regimes: Some(true),
        tendencia: Some(
            q.status
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("nao_estavel")
                .to_string(),
        ),
        limit: Some(q.limit.unwrap_or(60).clamp(1, 300)),
        page: Some(1),
        ..Default::default()
    };
    match listar_produtos(&state.db, &params).await {
        Ok(val) => {
            let mut itens: Vec<ProductCalculationResult> = val
                .get("items")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            itens.sort_by(|a, b| {
                let imp_a = a.tendencia_pct.abs() * a.media_3m.max(a.media_12m).max(1.0);
                let imp_b = b.tendencia_pct.abs() * b.media_3m.max(b.media_12m).max(1.0);
                imp_b
                    .partial_cmp(&imp_a)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            let resumidos: Vec<serde_json::Value> = itens
                .into_iter()
                .map(|p| {
                    json!({
                        "codigo": p.codigo,
                        "descricao": p.descricao,
                        "nomeLinha": p.nome_linha,
                        "dataCadastro": p.data_cadastro,
                        "mesesAtivos": p.meses_ativos,
                        "media12m": (p.media_12m * 10.0).round() / 10.0,
                        "media3m": (p.media_3m * 10.0).round() / 10.0,
                        "mediaEfetiva": (p.media_vendas * 10.0).round() / 10.0,
                        "vendas30d": p.vendas_30d,
                        "tendenciaStatus": p.tendencia_status,
                        "tendenciaPct": (p.tendencia_pct * 10.0).round() / 10.0,
                        "estoque": p.estoque,
                        "estoqueFuturo": p.estoque_futuro_com_producao,
                        "status": p.status,
                        "producaoRecomendada": p.producao_recomendada,
                    })
                })
                .collect();
            (
                StatusCode::OK,
                Json(json!({
                    "total": resumidos.len(),
                    "itens": resumidos,
                })),
            )
                .into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e })),
        )
            .into_response(),
    }
}

// GET /api/producao/recalcular/preview
pub async fn preview_recalculation(
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
) -> impl IntoResponse {
    let product_code = match params.get("product_code") {
        Some(code) => code,
        None => return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Falta product_code" }))).into_response(),
    };
    let ingredient_code = match params.get("ingredient_code") {
        Some(code) => code,
        None => return (StatusCode::BAD_REQUEST, Json(json!({ "error": "Falta ingredient_code" }))).into_response(),
    };
    
    let pool = state.db.pool();

    let product_desc: String = sqlx::query_scalar(
        "SELECT descricao FROM produtos WHERE codigo = $1",
    )
    .bind(product_code)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "Produto não encontrado".to_string());

    let ingredient_desc: String = sqlx::query_scalar(
        "SELECT description FROM items WHERE code = $1",
    )
    .bind(ingredient_code)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .unwrap_or_else(|| "Insumo não encontrado".to_string());

    let qty_per_unit: f64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantity), 0.0) FROM formulations WHERE product_code = $1 AND ingredient_code = $2",
    )
    .bind(product_code)
    .bind(ingredient_code)
    .fetch_one(pool)
    .await
    .unwrap_or(0.0);

    let total_produced: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(quantidade), 0)::bigint FROM historico_producao WHERE codigo = $1",
    )
    .bind(product_code)
    .fetch_one(pool)
    .await
    .unwrap_or(0);

    let current_stock: f64 = sqlx::query_scalar(
        "SELECT stock_qty FROM stock_snapshots ss
         WHERE ss.item_code = $1
         ORDER BY ss.snapshot_date DESC, ss.id DESC LIMIT 1",
    )
    .bind(ingredient_code)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten()
    .unwrap_or(0.0);
    
    let total_consumption = total_produced as f64 * qty_per_unit;
    let expected_stock = current_stock - total_consumption;
    
    (
        StatusCode::OK,
        Json(crate::models::RecalculationPreviewResponse {
            product_code: product_code.clone(),
            product_description: product_desc,
            ingredient_code: ingredient_code.clone(),
            ingredient_description: ingredient_desc,
            total_produced,
            qty_per_unit,
            total_consumption,
            current_stock,
            expected_stock,
        })
    ).into_response()
}

/// Ajuste manual do estoque de um insumo/embalagem (recálculo retrospectivo): grava um snapshot `MANUAL_ADJUST`
/// com o estoque atual menos `adjustment_qty` (nunca abaixo de zero). Roda na transação de quem chama.
/// Devolve o insumo, o estoque de antes e o de depois.
async fn ajustar_estoque_insumo(
    conn: &mut sqlx::PgConnection,
    payload: &crate::models::RecalculationAdjustmentRequest,
) -> Result<serde_json::Value, ErroApi> {
    let codigo = payload.ingredient_code.trim();
    if codigo.is_empty() {
        return Err(ErroApi::invalido("Informe o código do insumo."));
    }
    if !payload.adjustment_qty.is_finite() || payload.adjustment_qty < 0.0 {
        return Err(ErroApi::invalido("O valor do ajuste deve ser um número maior ou igual a zero."));
    }
    let atual = sqlx::query(
        "SELECT stock_qty, reserved_qty, in_production, in_orders FROM stock_snapshots ss
         WHERE ss.item_code = $1
         ORDER BY ss.snapshot_date DESC, ss.id DESC LIMIT 1",
    )
    .bind(codigo)
    .fetch_optional(&mut *conn)
    .await?;
    let (current_stock, reserved_qty, in_production, in_orders): (f64, f64, f64, f64) = match atual {
        Some(row) => (row.get(0), row.get(1), row.get(2), row.get(3)),
        None => (0.0, 0.0, 0.0, 0.0),
    };
    let new_stock = (current_stock - payload.adjustment_qty).max(0.0);

    sqlx::query(
        "INSERT INTO stock_imports (id, filename, source, imported_at, item_count)
         VALUES ('MANUAL_ADJUST', 'Ajuste Manual', 'AJUSTE', NOW(), 1)
         ON CONFLICT(id) DO NOTHING",
    )
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "INSERT INTO stock_snapshots (id, import_id, item_code, stock_qty, reserved_qty, in_production, in_orders, snapshot_date)
         VALUES ($1, 'MANUAL_ADJUST', $2, $3, $4, $5, $6, NOW())",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(codigo)
    .bind(new_stock)
    .bind(reserved_qty)
    .bind(in_production)
    .bind(in_orders)
    .execute(&mut *conn)
    .await?;
    Ok(json!({
        "ingredientCode": codigo,
        "estoqueAtual": current_stock,
        "estoqueNovo": new_stock,
        "ajuste": payload.adjustment_qty,
        "motivo": payload.reason,
    }))
}

// POST /api/producao/recalcular/ajustar
// Escrita em 2 passos: sem `confirmar=true` só devolve a prévia (estoque atual -> novo).
pub async fn apply_recalculation_adjustment(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Query(q): Query<Confirmar>,
    Json(payload): Json<crate::models::RecalculationAdjustmentRequest>,
) -> impl IntoResponse {
    if let Err(r) = permissao::exigir_edicao_em(&ctx, crate::modules::geral::auth::store::modulos_da_rota("/api/producao/recalcular/ajustar").unwrap_or(&[])) {
        return r;
    }
    let pool = state.db.pool();
    let r = executar_em_2_passos(pool, "ajustar_estoque_recalculo", q.confirmar, |tx| {
        Box::pin(async move { ajustar_estoque_insumo(&mut **tx, &payload).await })
    })
    .await;
    match r {
        Ok(r) if r.previa => (
            StatusCode::OK,
            Json(json!({
                "previa": true, "acao": "ajustar_estoque_recalculo", "item": r.resultado,
                "confirmar": "repita com confirmar=true para gravar"
            })),
        )
            .into_response(),
        Ok(r) => {
            let item = r.resultado;
            let codigo = item["ingredientCode"].as_str().unwrap_or_default().to_string();
            auditoria::registrar(pool, &ctx.display_name, "ajustar_estoque_recalculo", &codigo, item.clone()).await;
            (
                StatusCode::OK,
                Json(json!({
                    "status": "success",
                    "message": format!(
                        "Estoque da embalagem/insumo {} ajustado de {} para {} com sucesso!",
                        codigo, item["estoqueAtual"], item["estoqueNovo"]
                    ),
                    "item": item,
                })),
            )
                .into_response()
        }
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod testes_status_fixo {
    use super::*;
    use crate::models::QueryParams;

    /// A lista de status ignorados é regra fixa: gravar outra lista em `ignored_product_statuses` não muda
    /// a Demanda nem os suspensos. Roda contra um Postgres de teste: `NEXUS_TEST_DATABASE_URL=... cargo test -- --ignored`.
    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn setting_fora_do_padrao_nao_muda_a_demanda() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = sqlx::PgPool::connect(&url).await.unwrap();
        let db = Db::new(pool.clone());
        sqlx::query("INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('ZZSF', 'teste') ON CONFLICT DO NOTHING")
            .execute(&pool).await.unwrap();
        for (cod, status) in [("ZZSF1", "ativo"), ("ZZSF2", "descontinuado"), ("ZZSF3", "terceirizado")] {
            sqlx::query("DELETE FROM overrides_produtos WHERE codigo = $1").bind(cod).execute(&pool).await.unwrap();
            sqlx::query("DELETE FROM produtos WHERE codigo = $1").bind(cod).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO produtos (codigo, descricao, linha_prefix, media_levantamento) VALUES ($1, 'teste', 'ZZSF', 0)")
                .bind(cod).execute(&pool).await.unwrap();
            sqlx::query("INSERT INTO overrides_produtos (codigo, status_produto) VALUES ($1, $2)")
                .bind(cod).bind(status).execute(&pool).await.unwrap();
        }
        let anterior: Option<String> = sqlx::query_scalar("SELECT value FROM settings WHERE key = 'ignored_product_statuses'")
            .fetch_optional(&pool).await.unwrap().flatten();

        let codigos = |v: &serde_json::Value| -> Vec<String> {
            let mut c: Vec<String> = v["items"].as_array().unwrap().iter()
                .map(|i| i["codigo"].as_str().unwrap().to_string()).filter(|c| c.starts_with("ZZSF")).collect();
            c.sort();
            c
        };
        let rodar = || async {
            let visiveis = listar_produtos(&db, &QueryParams { linha: Some("ZZSF".into()), limit: Some(1000), ..Default::default() }).await.unwrap();
            let suspensos = listar_produtos(&db, &QueryParams { linha: Some("ZZSF".into()), suspended_only: Some(true), limit: Some(1000), ..Default::default() }).await.unwrap();
            (codigos(&visiveis), codigos(&suspensos))
        };

        let mut resultados = Vec::new();
        for valor in [None, Some(r#"["descontinuado","terceirizado"]"#), Some(r#"["ativo","lancamento"]"#), Some("[]")] {
            match valor {
                Some(v) => { sqlx::query("INSERT INTO settings (key, value) VALUES ('ignored_product_statuses', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value")
                    .bind(v).execute(&pool).await.unwrap(); }
                None => { sqlx::query("DELETE FROM settings WHERE key = 'ignored_product_statuses'").execute(&pool).await.unwrap(); }
            }
            resultados.push(rodar().await);
        }
        // restaura a setting
        match anterior {
            Some(v) => { sqlx::query("INSERT INTO settings (key, value) VALUES ('ignored_product_statuses', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value").bind(v).execute(&pool).await.unwrap(); }
            None => { sqlx::query("DELETE FROM settings WHERE key = 'ignored_product_statuses'").execute(&pool).await.unwrap(); }
        }
        let (visiveis, suspensos) = &resultados[0];
        assert_eq!(visiveis, &vec!["ZZSF1".to_string()]);
        assert_eq!(suspensos, &vec!["ZZSF2".to_string(), "ZZSF3".to_string()]);
        for r in &resultados {
            assert_eq!(r, &resultados[0], "a setting não pode mudar o resultado");
        }
    }

    fn item_calc_teste(codigo: &str, estoque: i64, pedidos_aberto: i64, producao_recomendada: i64) -> ProductCalculationResult {
        ProductCalculationResult {
            codigo: codigo.into(),
            descricao: codigo.into(),
            linha_prefix: "1.01".into(),
            nome_linha: "Linha".into(),
            base: None,
            base_codigo: None,
            fase: None,
            tipo: None,
            familia: None,
            conteudo_valor: None,
            conteudo_unidade: None,
            estoque,
            producao: 0,
            pedidos_aberto,
            estoque_futuro: estoque - pedidos_aberto,
            estoque_futuro_com_producao: estoque - pedidos_aberto,
            estoque_ideal_manual: None,
            pedidos_manual: None,
            media_manual: None,
            is_lancamento_manual: None,
            visivel: Some(1),
            observacao: None,
            linha_prefix_manual: None,
            status_produto: Some("ativo".into()),
            categoria_produto: Some("cat_acabado".into()),
            produzir_apenas_kit: Some(0),
            lancamento_meta_meses: None,
            lancamento_data_inicio: None,
            terceirizado_modo: None,
            is_kit_component: None,
            is_producao_programada: None,
            producao_programada_disparo: None,
            producao_programada_objetivo: None,
            lancamento_gatilho: None,
            lancamento_estoque_maximo: None,
            familia_produto: None,
            processo_termico: None,
            exclusivo_no_dia: None,
            permite_bombona: None,
            dias_ate_envase: None,
            producao_minima_kg: None,
            rotulagem_manual: None,
            media_vendas: 0.0,
            desvio_padrao: 0.0,
            demanda_ajustada: 0.0,
            is_lancamento: false,
            estoque_ideal_meses: 0.0,
            abrir_ordem_meses: 0.0,
            abrir_prod_meses: 0.0,
            estoque_ideal_qtd: 0.0,
            abrir_ordem_qtd: 0.0,
            abrir_prod_qtd: 0.0,
            duracao_meses: 0.0,
            duracao_dias: 0.0,
            status: "critico".into(),
            status_label: "Produzir Urgente".into(),
            producao_recomendada,
            has_formulation: false,
            missing_ingredients: Vec::new(),
            faltas_ativas: None,
            pedidos_compra_aberto: None,
            sugestao_compra: None,
            is_kit: None,
            parent_kits: None,
            na_fila: None,
            planejado_semana: None,
            conflito_regra: Some(false),
            ate_acabar_embalagem: None,
            embalagem_limitante: None,
            saindo_sem_embalagem: None,
            saindo_teto_meses: None,
            saindo_limite: None,
            data_cadastro: None,
            meses_ativos: 12,
            media_12m: 0.0,
            media_3m: 0.0,
            vendas_30d: 0,
            tendencia_status: "estavel".into(),
            tendencia_pct: 0.0,
        }
    }

    #[test]
    fn tiny_kits_explodidos_nao_duplicam_demanda_no_componente_misto() {
        // P2b: 10 pedidos abertos de kit no Tiny já explodidos em `sales_open` do componente misto
        // não podem ser contados duas vezes quando o kit também pede 10 unidades.
        let mut computed = vec![
            item_calc_teste("KIT.01", 0, 10, 10),
            item_calc_teste("COMP.01", 0, 10, 10),
        ];
        let mut kit_comp = HashMap::new();
        kit_comp.insert("KIT.01".into(), vec![("COMP.01".into(), 1.0, None, None)]);
        let kits_em_montagem = HashMap::new();
        let mut tiny_explodido = HashMap::new();
        tiny_explodido.insert("COMP.01".into(), 10);

        post_process_kit_only_production_com_contexto(
            &mut computed,
            &kit_comp,
            &kits_em_montagem,
            &tiny_explodido,
        );
        assert_eq!(computed[1].producao_recomendada, 10, "não deve dobrar para 20");
    }

    #[test]
    fn falta_liquida_kit_abate_estoque_e_montagem() {
        let mut kit = item_calc_teste("KIT.02", 4, 0, 10);
        kit.estoque_ideal_manual = Some(10);
        let mut computed = vec![kit, item_calc_teste("COMP.02", 0, 0, 0)];
        computed[1].status = "saudavel".into();
        let mut kit_comp = HashMap::new();
        kit_comp.insert("KIT.02".into(), vec![("COMP.02".into(), 1.0, None, None)]);
        let mut kits_em_montagem = HashMap::new();
        kits_em_montagem.insert("KIT.02".into(), 2);

        post_process_kit_only_production_com_contexto(
            &mut computed,
            &kit_comp,
            &kits_em_montagem,
            &HashMap::new(),
        );
        // 10 (necessidade) - 4 (estoque kit) - 2 (kits em montagem) = 4 unidades líquidas
        assert_eq!(computed[1].producao_recomendada, 4);
    }
}
