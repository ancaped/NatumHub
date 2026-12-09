use sqlx::{PgPool, Row};
use std::collections::HashMap;

use crate::modules::compras::planejamento::models::*;
use crate::modules::compras::planejamento::commands::get_auto_ignored_ingredients_query;

fn std_dev_from_months(monthly_quantities: &[f64]) -> f64 {
    if monthly_quantities.is_empty() {
        return 0.0;
    }
    let mut vals: Vec<f64> = monthly_quantities.to_vec();
    while vals.len() < 12 {
        vals.push(0.0);
    }
    let count = vals.len() as f64;
    let mean = vals.iter().sum::<f64>() / count;
    let variance = vals.iter().map(|&x| {
        let d = x - mean;
        d * d
    }).sum::<f64>() / count;
    variance.sqrt()
}

fn std_dev_from_monthly_map(
    monthly: &HashMap<String, HashMap<String, f64>>,
    code: &str,
) -> f64 {
    let clean = code.replace('.', "");
    let Some(months_map) = monthly.get(&clean).or_else(|| monthly.get(code)) else {
        return 0.0;
    };
    let vals: Vec<f64> = last_n_year_month_keys(12)
        .iter()
        .map(|k| months_map.get(k).copied().unwrap_or(0.0))
        .collect();
    std_dev_from_months(&vals)
}

#[derive(Clone, Debug)]
struct TempConfig {
    level: String,
    target_id: String,
    dias_start: Option<i32>,
    dias_target: Option<i32>,
    use_lead_time: bool,
    safety_days: i32,
    objetivo_tipo: String,
    objetivo_valor: f64,
    periodo_media: Option<i32>,
}

fn global_config_key_for_category(cat_id: Option<&str>, cat_parent_map: &HashMap<String, String>) -> &'static str {
    let mut current = cat_id.map(|s| s.to_string());
    for _ in 0..5 {
        let Some(ref cid) = current else {
            break;
        };
        if cid == "cat_coloracao" {
            return "compras_coloracao";
        }
        if cid == "cat_apoio" {
            return "compras_apoio";
        }
        if cid == "cat_mp" || cid == "cat_emb" {
            return "compras_main";
        }
        current = cat_parent_map.get(cid).cloned();
    }
    "compras_main"
}

fn resolve_periodo_media(
    code: &str,
    cat_id: Option<&str>,
    item_configs: &HashMap<String, TempConfig>,
    subcat_configs: &HashMap<String, TempConfig>,
    cat_parent_map: &HashMap<String, String>,
    period_by_config_key: &HashMap<String, i32>,
) -> i32 {
    if let Some(cfg) = item_configs.get(code) {
        if let Some(p) = cfg.periodo_media {
            return p;
        }
    }
    if let Some(cid) = cat_id {
        if let Some(cfg) = subcat_configs.get(cid) {
            if let Some(p) = cfg.periodo_media {
                return p;
            }
        }
        if let Some(parent_id) = cat_parent_map.get(cid) {
            if let Some(cfg) = subcat_configs.get(parent_id) {
                if let Some(p) = cfg.periodo_media {
                    return p;
                }
            }
        }
    }
    let cfg_key = global_config_key_for_category(cat_id, cat_parent_map);
    if let Some(&p) = period_by_config_key.get(cfg_key) {
        if p > 0 {
            return p;
        }
    }
    12
}

fn avg_from_faturamento_at(
    fat_map: &HashMap<String, [i64; 12]>,
    code: &str,
    months: i32,
    current_mes: i32,
) -> Option<f64> {
    let months = months.clamp(1, 12);
    let month_qty = fat_map.get(code)?;
    let mut sum = 0i64;
    // Meses fechados apenas (exclui o mês corrente).
    for i in 1..=months {
        let idx = ((current_mes - 1 - i).rem_euclid(12)) as usize;
        sum += month_qty[idx];
    }
    if sum > 0 {
        Some(sum as f64 / months as f64)
    } else {
        None
    }
}

fn avg_from_faturamento_map(
    fat_map: &HashMap<String, [i64; 12]>,
    code: &str,
    months: i32,
) -> Option<f64> {
    use chrono::Datelike;
    let current_mes = chrono::Local::now().date_naive().month() as i32;
    avg_from_faturamento_at(fat_map, code, months, current_mes)
}

fn last_n_closed_year_month_keys_from(today: chrono::NaiveDate, n: i32) -> Vec<String> {
    use chrono::Datelike;
    let mut y = today.year();
    let mut m = (today.month() as i32) - 1;
    if m == 0 {
        m = 12;
        y -= 1;
    }
    let mut out = Vec::with_capacity(n.max(1) as usize);
    for _ in 0..n.max(1) {
        out.push(format!("{:04}-{:02}", y, m));
        m -= 1;
        if m == 0 {
            m = 12;
            y -= 1;
        }
    }
    out
}

fn last_n_year_month_keys(n: i32) -> Vec<String> {
    last_n_closed_year_month_keys_from(chrono::Local::now().date_naive(), n)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AvaliacaoTendenciaInsumo {
    pub consumo_3m: f64,
    pub tendencia_alta_pct: Option<f64>,
    pub media_efetiva: f64,
}

/// Avalia se o consumo dos últimos 3 meses fechados indica aceleração real (>= +35% com saída em >= 2 meses).
pub fn avaliar_tendencia_insumo(
    media_geral: f64,
    ultimos_3m_saidas: &[f64],
) -> AvaliacaoTendenciaInsumo {
    let soma_3m: f64 = ultimos_3m_saidas.iter().copied().filter(|&v| v > 0.0).sum();
    let consumo_3m = soma_3m / 3.0;
    let meses_com_saida = ultimos_3m_saidas.iter().filter(|&&v| v > 0.0).count();

    if media_geral > 0.0 && consumo_3m >= media_geral * 1.35 && meses_com_saida >= 2 {
        let pct = ((consumo_3m / media_geral - 1.0) * 100.0).round();
        let combinada = 0.6 * consumo_3m + 0.4 * media_geral;
        return AvaliacaoTendenciaInsumo {
            consumo_3m,
            tendencia_alta_pct: Some(pct),
            media_efetiva: combinada.max(media_geral),
        };
    }

    AvaliacaoTendenciaInsumo {
        consumo_3m,
        tendencia_alta_pct: None,
        media_efetiva: media_geral.max(0.0),
    }
}

/// Avalia ajuste sazonal futuro (meses próximos do calendário >= +25% sobre a base) para itens
/// diretos (Coloração/Apoio) ou sem vínculo de fórmula. Retorna `(media_planejada, sazonal_alta_pct)`.
pub fn calcular_ajuste_sazonal_direto(
    fat_map: &HashMap<String, [i64; 12]>,
    monthly: &HashMap<String, HashMap<String, f64>>,
    code: &str,
    base: f64,
    horizonte_dias: i32,
    hoje: chrono::NaiveDate,
) -> (f64, Option<f64>) {
    use chrono::Datelike;
    if base <= 0.0 {
        return (0.0, None);
    }
    let clean = code.replace('.', "");
    let fat_arr = fat_map.get(&clean).or_else(|| fat_map.get(code));
    let mov_map = monthly.get(&clean).or_else(|| monthly.get(code));
    let mes_atual = hoje.month() as i32;
    let meses_janela = ((horizonte_dias.max(1) as f64) / 30.0).ceil().clamp(1.0, 4.0) as i32;

    let mut soma = 0.0;
    let mut qtd = 0_i32;
    for m_offset in 0..meses_janela {
        let m_cal = ((mes_atual - 1 + m_offset).rem_euclid(12)) + 1;
        if let Some(arr) = fat_arr {
            soma += (arr[(m_cal - 1) as usize].max(0)) as f64;
            qtd += 1;
        } else if let Some(mm) = mov_map {
            // Usa o último registro fechado desse mês calendário (ex.: ano anterior se >= mês atual).
            let yr = if m_cal >= mes_atual { hoje.year() - 1 } else { hoje.year() };
            let ym = format!("{:04}-{:02}", yr, m_cal);
            if let Some(&v) = mm.get(&ym) {
                soma += v.max(0.0);
                qtd += 1;
            }
        }
    }
    if qtd == 0 {
        return (base, None);
    }
    let media_janela = soma / (qtd as f64);
    if media_janela >= base * 1.25 {
        let planejada = (0.55 * base + 0.45 * media_janela).min(base.max(10.0) * 2.5);
        let pct = ((planejada / base - 1.0) * 100.0).round();
        (planejada, Some(pct))
    } else {
        (base, None)
    }
}

fn ultimos_3m_saidas(
    monthly: &HashMap<String, HashMap<String, f64>>,
    fat_map: &HashMap<String, [i64; 12]>,
    code: &str,
) -> Vec<f64> {
    let clean = code.replace('.', "");
    if let Some(months_map) = monthly.get(&clean).or_else(|| monthly.get(code)) {
        let vals: Vec<f64> = last_n_year_month_keys(3)
            .iter()
            .map(|k| months_map.get(k).copied().unwrap_or(0.0))
            .collect();
        if vals.iter().any(|&v| v > 0.0) {
            return vals;
        }
    }
    if let Some(arr) = fat_map.get(&clean).or_else(|| fat_map.get(code)) {
        use chrono::Datelike;
        let current_mes = chrono::Local::now().date_naive().month() as i32;
        return (1..=3)
            .map(|back| {
                let mut m = current_mes - back;
                if m <= 0 {
                    m += 12;
                }
                let idx = (m - 1).clamp(0, 11) as usize;
                (arr[idx].max(0)) as f64
            })
            .collect();
    }
    vec![0.0; 3]
}

fn sum_movements_for_period(
    monthly: &HashMap<String, HashMap<String, f64>>,
    code: &str,
    period_months: i32,
) -> f64 {
    let clean = code.replace('.', "");
    let months_map = monthly.get(&clean).or_else(|| monthly.get(code));
    let Some(months_map) = months_map else {
        return 0.0;
    };
    last_n_year_month_keys(period_months)
        .iter()
        .filter_map(|k| months_map.get(k).copied())
        .sum()
}

const DEMANDS_SQL_ITEMS: &str = "
             SELECT 
                 i.code, i.description, i.unit, i.category_id, COALESCE(c.name, 'Sem Categoria') as category_name,
                 COALESCE(s.stock_qty, 0) as stock_qty, COALESCE(s.reserved_qty, 0) as reserved_qty, 
                 COALESCE(s.in_production, 0) as in_production,
                 COALESCE((
                     SELECT SUM(poi.n_qtde - poi.n_chegou)
                     FROM purchase_order_items poi
                     JOIN purchase_orders po ON poi.n_pedido_registro = po.n_registro
                     WHERE po.c_status <> 'T' AND (poi.n_qtde > poi.n_chegou)
                       AND poi.c_referencia = i.code
                 ), 0.0) as in_orders,
                 COALESCE(c2024.monthly_avg, 0) as monthly_avg_2024, 
                 COALESCE(c2025.monthly_avg, 0) as monthly_avg_2025, 
                 COALESCE(c2026.monthly_avg, 0) as monthly_avg_2026,
                 i.notes, cal.stock AS cal_stock, cal.erp_base AS cal_base
             FROM items i
             LEFT JOIN categories c ON i.category_id = c.id
             LEFT JOIN (
                 SELECT DISTINCT ON (TRIM(item_code))
                    TRIM(item_code) as item_code, stock_qty, reserved_qty, in_production, in_orders
                 FROM stock_snapshots
                 ORDER BY TRIM(item_code), snapshot_date DESC, id DESC
             ) s ON TRIM(i.code) = s.item_code
             LEFT JOIN consumption c2024 ON i.code = c2024.item_code AND c2024.year = 2024
             LEFT JOIN consumption c2025 ON i.code = c2025.item_code AND c2025.year = 2025
             LEFT JOIN consumption c2026 ON i.code = c2026.item_code AND c2026.year = 2026
             LEFT JOIN item_stock_calibrations cal ON TRIM(cal.item_code) = TRIM(i.code)
             WHERE COALESCE(i.controla_estoque, COALESCE(i.is_ignored, 0) = 0) = TRUE
               AND (i.code NOT IN (SELECT codigo FROM produtos) AND (i.code LIKE '9.%' OR i.code LIKE '08.%'))
";

const DEMANDS_SQL_PRODUCTS: &str = "
             SELECT 
                 p.codigo as code, p.descricao as description, 'UN' as unit, 
                 COALESCE(o.categoria_produto, CASE WHEN p.codigo LIKE '1.34.%' THEN 'cat_coloracao' WHEN p.codigo LIKE '1.30.%' THEN 'cat_apoio' ELSE '' END) as category_id,
                 CASE WHEN p.codigo LIKE '1.34.%' THEN 'Coloração' WHEN p.codigo LIKE '1.30.%' THEN 'Material de Apoio' ELSE 'Sem Categoria' END as category_name,
                 COALESCE(e.estoque, 0) as stock_qty, 0 as reserved_qty, COALESCE(e.producao, 0) as in_production, 
                 (
                     COALESCE((
                         SELECT SUM(poi.n_qtde - poi.n_chegou)
                         FROM purchase_order_items poi
                         JOIN purchase_orders po ON poi.n_pedido_registro = po.n_registro
                         WHERE po.c_status <> 'T' AND (poi.n_qtde > poi.n_chegou)
                           AND poi.c_referencia = p.codigo
                     ), 0.0)
                     -
                     COALESCE(o.pedidos_manual, COALESCE((
                         SELECT SUM(soi.n_qtde - soi.n_qtde_fat)
                         FROM sales_order_items soi
                         JOIN sales_orders so ON soi.n_pedido = so.n_pedido AND soi.d_pedido = so.d_pedido
                         WHERE TRIM(COALESCE(so.c_status, '')) IN ('PP', 'LB', 'EX', 'CF', 'AL')
                           AND (soi.n_qtde > soi.n_qtde_fat)
                           AND soi.c_cod_prod = p.codigo
                           AND (
                                CAST(COALESCE((SELECT value FROM settings WHERE key = 'sales_faltas_days_limit'), '90') AS INTEGER) = 0
                                OR so.d_pedido::date >= CURRENT_DATE - (COALESCE((SELECT value FROM settings WHERE key = 'sales_faltas_days_limit'), '90') || ' days')::interval
                           )
                     ), 0.0))
                 ) as in_orders,
                 COALESCE(o.media_manual, p.media_levantamento) as monthly_avg_2024, 
                 COALESCE(o.media_manual, p.media_levantamento) as monthly_avg_2025, 
                 COALESCE(o.media_manual, p.media_levantamento) as monthly_avg_2026,
                 COALESCE(o.observacao, '') as notes, cal.stock AS cal_stock, cal.erp_base AS cal_base
             FROM produtos p
             LEFT JOIN overrides_produtos o ON p.codigo = o.codigo
             LEFT JOIN estoque_atual e ON p.codigo = e.codigo
             LEFT JOIN config_linhas cl ON cl.linha_prefix = @LINHA_EFETIVA@
             LEFT JOIN item_stock_calibrations cal ON TRIM(cal.item_code) = TRIM(p.codigo)
             WHERE (p.codigo LIKE '1.34.%' OR p.codigo LIKE '1.30.%' OR o.categoria_produto IN (
                       WITH RECURSIVE arvore AS (
                           SELECT id FROM categories WHERE id IN ('cat_coloracao', 'cat_apoio')
                           UNION
                           SELECT c.id FROM categories c JOIN arvore a ON c.parent_id = a.id
                       ) SELECT id FROM arvore))
               AND COALESCE(o.visivel, 1) <> 0
               AND COALESCE(cl.visivel, 1) <> 0
";

fn build_demands_sql(include_products: bool) -> String {
    let demands_products =
        DEMANDS_SQL_PRODUCTS.replace("@LINHA_EFETIVA@", crate::core::regras_produto::LINHA_EFETIVA_SQL);
    if include_products {
        format!(
            "SELECT code, description, unit, category_id, category_name,
                stock_qty, reserved_qty, in_production, in_orders,
                monthly_avg_2024, monthly_avg_2025, monthly_avg_2026,
                notes, cal_stock, cal_base
         FROM (
             {DEMANDS_SQL_ITEMS}
             UNION ALL
             {demands_products}
         ) t
         WHERE 1=1"
        )
    } else {
        format!(
            "SELECT code, description, unit, category_id, category_name,
                stock_qty, reserved_qty, in_production, in_orders,
                monthly_avg_2024, monthly_avg_2025, monthly_avg_2026,
                notes, cal_stock, cal_base
         FROM (
             {DEMANDS_SQL_ITEMS}
         ) t
         WHERE 1=1"
        )
    }
}

#[derive(Debug, Clone)]
pub struct SimProducaoContribution {
    pub ingredient_code: String,
    pub product_code: String,
    pub product_desc: String,
    pub status: String,
    pub status_label: String,
    pub camada: String,
    pub firme: bool,
    pub dia: Option<String>,
    pub unidade_producao: String,
    pub origem_idx: usize,
    pub production_qty: f64,
    pub qty_per_unit: f64,
    pub insumo_qty: f64,
    /// Insumo original quando a previsão foi trocada por decisão do Edson.
    pub trocado_de: Option<String>,
}

/// Contribuições por produto×insumo da Produção Prevista (Etapa A3):
/// 1) `ordem`: ordens do quadro sem `lote_erp` (planejadas ou aprovadas/firmes);
/// 2) `fila_manual`: fila manual de demandas;
/// 3) `fila_automatica`: sugestão da Demanda para o que não tem ordem no horizonte, item manual nem descarte.
/// O consumo vem do motor da Cobertura (`Formulas::necessidades_previstas`).
pub async fn collect_sim_producao_contributions(pool: &PgPool) -> Vec<SimProducaoContribution> {
    use crate::modules::producao::cobertura::store::{canon, carregar_formulas_previstas, Quantidade};
    use crate::modules::producao::prevista::{self, Camada};
    use std::collections::HashSet;

    let db = crate::core::db::Db::new(pool.clone());
    let Ok(prev) = prevista::listar(&db).await else {
        return Vec::new();
    };
    if prev.itens.is_empty() {
        return Vec::new();
    }

    let tem_auto = prev.itens.iter().any(|i| i.camada == Camada::FilaAutomatica);
    let mut sugestao_status: HashMap<String, (String, String)> = HashMap::new();
    if tem_auto {
        if let Ok(sugestao) = prevista::sugestao_automatica(&db).await {
            for s in sugestao {
                sugestao_status.insert(canon(&s.codigo), (s.status, s.status_label));
            }
        }
    }

    let codigos: Vec<String> = prev.itens.iter().map(|i| i.codigo.clone()).collect();
    let Ok(mut formulas) = carregar_formulas_previstas(pool, &codigos).await else {
        return Vec::new();
    };
    // O motor devolve o insumo original; as trocas entram depois para marcar `trocado_de` (o consumo aparece no substituto).
    let trocas = std::mem::take(&mut formulas.trocas);
    let produzidos: HashSet<String> = codigos.iter().map(|c| canon(c)).collect();

    // Descrição dos itens previstos e componentes de kit (produto ou item).
    let mut descs: HashMap<String, String> = prev
        .itens
        .iter()
        .map(|i| (canon(&i.codigo), i.descricao.clone()))
        .collect();
    let faltam: Vec<String> = formulas
        .kits
        .iter()
        .filter(|(k, _)| produzidos.contains(*k))
        .flat_map(|(_, comps)| comps.iter().map(|(c, _)| canon(c)))
        .filter(|c| !descs.contains_key(c))
        .collect();
    if !faltam.is_empty() {
        for sql in [
            "SELECT TRIM(codigo), descricao FROM produtos WHERE TRIM(codigo) = ANY($1)",
            "SELECT TRIM(code), description FROM items WHERE TRIM(code) = ANY($1)",
        ] {
            if let Ok(rows) = sqlx::query(sql).bind(&faltam).fetch_all(pool).await {
                for row in rows {
                    descs.entry(row.get::<String, _>(0)).or_insert(row.get::<String, _>(1));
                }
            }
        }
    }

    let mut out = Vec::new();
    for (idx, item) in prev.itens.iter().enumerate() {
        let chave = canon(&item.codigo);
        let e_kg = item.unidade.trim().eq_ignore_ascii_case("kg");
        let (q, qtd_item, unidade_producao) = if e_kg {
            let Some(kg) = item.kg.filter(|k| *k > 0.0) else { continue };
            (Quantidade::Kg(kg), kg, "kg".to_string())
        } else {
            if item.quantidade <= 0.0 {
                continue;
            }
            (Quantidade::Unidades(item.quantidade), item.quantidade, "un".to_string())
        };
        let Some(contribuicoes) = formulas.necessidades_previstas(&item.codigo, q, item.base_fonte, &produzidos) else {
            continue;
        };

        let camada = match item.camada {
            Camada::Ordem => "ordem",
            Camada::FilaManual => "fila_manual",
            Camada::FilaAutomatica => "fila_automatica",
        };
        let (base_status, base_label) = match item.camada {
            Camada::Ordem => {
                if item.firme {
                    ("ordem_aprovada".to_string(), "Ordem Aprovada".to_string())
                } else {
                    ("ordem_planejada".to_string(), "Ordem Planejada".to_string())
                }
            }
            Camada::FilaManual => ("fila_manual".to_string(), "Fila Manual".to_string()),
            Camada::FilaAutomatica => sugestao_status
                .get(&chave)
                .cloned()
                .unwrap_or_else(|| ("fila_automatica".to_string(), "Sugestão Automática".to_string())),
        };
        let dia = item.dia.map(|d| d.format("%Y-%m-%d").to_string());
        let e_kit = !e_kg && formulas.kits.contains_key(&chave);
        let via_label = format!("via {chave} · {base_label}");

        for c in contribuicoes {
            let direto = c.produto == chave;
            let (product_desc, status_label, production_qty) = if !e_kit {
                (item.descricao.clone(), base_label.clone(), qtd_item)
            } else if direto {
                // item direto do kit (caixa, embalagem sem fórmula)
                (format!("{} (kit)", item.descricao), via_label.clone(), qtd_item)
            } else {
                let por_kit = formulas
                    .kits
                    .get(&chave)
                    .and_then(|cs| cs.iter().find(|(k, _)| canon(k) == c.produto))
                    .map_or(1.0, |(_, q)| *q);
                (
                    descs.get(&c.produto).cloned().unwrap_or_else(|| c.produto.clone()),
                    via_label.clone(),
                    qtd_item * por_kit,
                )
            };
            for n in c.necessidades {
                out.push(SimProducaoContribution {
                    ingredient_code: n.codigo,
                    product_code: c.produto.clone(),
                    product_desc: product_desc.clone(),
                    status: base_status.clone(),
                    status_label: status_label.clone(),
                    camada: camada.to_string(),
                    firme: item.firme,
                    dia: dia.clone(),
                    unidade_producao: unidade_producao.clone(),
                    origem_idx: idx,
                    production_qty,
                    qty_per_unit: if production_qty > 0.0 { n.quantidade / production_qty } else { 0.0 },
                    insumo_qty: n.quantidade,
                    trocado_de: None,
                });
            }
        }
    }
    // Trocas de insumo decididas pelo Edson (não alteram o ERP nem a fórmula): a previsão passa a pedir o substituto.
    aplicar_trocas_contribuicoes(&mut out, &trocas);
    out
}

/// Troca o insumo das contribuições conforme as trocas ativas (a do produto vence a geral; uma etapa só).
pub fn aplicar_trocas_contribuicoes(
    contribuicoes: &mut [SimProducaoContribution],
    trocas: &[crate::modules::producao::cobertura::calc::Troca],
) {
    use crate::modules::producao::cobertura::{calc::codigo_trocado, store::canon};
    for c in contribuicoes.iter_mut() {
        if let Some(novo) = codigo_trocado(trocas, &canon(&c.product_code), &canon(&c.ingredient_code)) {
            c.trocado_de = Some(canon(&c.ingredient_code));
            c.ingredient_code = novo.to_string();
        }
    }
}

/// Agrega o mapa de consumo da simulação prevista por insumo a partir das contribuições já coletadas.
fn sim_producao_map_de_contribuicoes(contribs: &[SimProducaoContribution]) -> HashMap<String, f64> {
    let mut map: HashMap<String, f64> = HashMap::new();
    for c in contribs {
        let key = crate::modules::producao::cobertura::store::canon(&c.ingredient_code);
        *map.entry(key).or_default() += c.insumo_qty;
    }
    map
}

/// Breakdown da simulação da Produção Prevista filtrado por código do insumo (match trimado).
pub async fn get_insumo_simulation_breakdown(
    pool: &PgPool,
    ingredient_code: &str,
) -> crate::models::InsumoSimulationBreakdown {
    use std::collections::HashSet;

    let target = ingredient_code.trim();
    struct Acc {
        prod: crate::models::InsumoSimulationProduct,
        origens: HashSet<usize>,
    }
    let mut by_key: HashMap<(String, String, String), Acc> = HashMap::new();

    let mut trocados: HashMap<String, f64> = HashMap::new();
    let mut total_ordem_qty = 0.0;
    let mut total_fila_manual_qty = 0.0;
    let mut total_sugestao_qty = 0.0;

    for c in collect_sim_producao_contributions(pool).await {
        // o que saiu deste insumo por troca (o consumo aparece no substituto)
        if c.trocado_de.as_deref() == Some(target) {
            *trocados.entry(c.ingredient_code.clone()).or_default() += c.insumo_qty;
        }
        if c.ingredient_code.trim() != target {
            continue;
        }
        match c.camada.as_str() {
            "ordem" => total_ordem_qty += c.insumo_qty,
            "fila_manual" => total_fila_manual_qty += c.insumo_qty,
            _ => total_sugestao_qty += c.insumo_qty,
        }
        let key = (c.camada.clone(), c.product_code.clone(), c.status.clone());
        match by_key.get_mut(&key) {
            Some(existing) => {
                existing.prod.insumo_qty += c.insumo_qty;
                if existing.origens.insert(c.origem_idx) {
                    existing.prod.production_qty += c.production_qty;
                }
                if existing.prod.production_qty > 0.0 {
                    existing.prod.qty_per_unit = existing.prod.insumo_qty / existing.prod.production_qty;
                } else {
                    existing.prod.qty_per_unit += c.qty_per_unit;
                }
                if let (Some(d_novo), d_atual) = (&c.dia, &existing.prod.dia) {
                    if d_atual.as_ref().map_or(true, |a| d_novo < a) {
                        existing.prod.dia = Some(d_novo.clone());
                    }
                }
            }
            None => {
                let mut origens = HashSet::new();
                origens.insert(c.origem_idx);
                by_key.insert(
                    key,
                    Acc {
                        prod: crate::models::InsumoSimulationProduct {
                            product_code: c.product_code,
                            description: c.product_desc,
                            status: c.status,
                            status_label: c.status_label,
                            production_qty: c.production_qty,
                            qty_per_unit: c.qty_per_unit,
                            insumo_qty: c.insumo_qty,
                            camada: c.camada,
                            firme: c.firme,
                            dia: c.dia,
                            unidade_producao: c.unidade_producao,
                        },
                        origens,
                    },
                );
            }
        }
    }

    let mut products: Vec<_> = by_key.into_values().map(|a| a.prod).collect();
    products.sort_by(|a, b| {
        b.insumo_qty
            .partial_cmp(&a.insumo_qty)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let total_insumo_qty: f64 = products.iter().map(|p| p.insumo_qty).sum();
    let product_count = products.len() as i32;

    let mut trocas: Vec<crate::models::InsumoSimulationTroca> = Vec::new();
    if !trocados.is_empty() {
        let codigos: Vec<String> = trocados.keys().cloned().collect();
        let descs: HashMap<String, String> = sqlx::query(
            "SELECT TRIM(code), description FROM items WHERE TRIM(code) = ANY($1)",
        )
        .bind(&codigos)
        .fetch_all(pool)
        .await
        .map(|rows| rows.into_iter().map(|r| (r.get::<String, _>(0), r.get::<String, _>(1))).collect())
        .unwrap_or_default();
        for (cod, quantidade) in trocados {
            trocas.push(crate::models::InsumoSimulationTroca {
                descricao_para: descs.get(&cod).cloned().unwrap_or_default(),
                insumo_para: cod,
                quantidade,
            });
        }
        trocas.sort_by(|a, b| b.quantidade.partial_cmp(&a.quantidade).unwrap_or(std::cmp::Ordering::Equal));
    }

    crate::models::InsumoSimulationBreakdown {
        total_insumo_qty,
        product_count,
        products,
        trocas,
        total_ordem_qty,
        total_fila_manual_qty,
        total_sugestao_qty,
    }
}

/// Fornecedor do último pedido de cada item (não cancelado). Se o cadastro estiver agrupado
/// (`suppliers.parent_id`), vale o fornecedor principal.
async fn fornecedor_do_ultimo_pedido(pool: &PgPool) -> HashMap<String, (String, String)> {
    let mut out = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT DISTINCT ON (poi.c_referencia) poi.c_referencia,
                COALESCE(p.id, s.id, po.n_cod_fornec::text) AS fid,
                TRIM(COALESCE(p.name, s.name, po.c_nome_f, '')) AS fnome
         FROM purchase_order_items poi
         JOIN purchase_orders po ON poi.n_pedido_registro = po.n_registro
         LEFT JOIN suppliers s ON s.id = po.n_cod_fornec::text
         LEFT JOIN suppliers p ON p.id = s.parent_id
         WHERE po.n_cod_fornec IS NOT NULL AND UPPER(COALESCE(po.c_status, '')) NOT IN ('C', 'CANCELADO')
         ORDER BY poi.c_referencia, po.d_pedido DESC NULLS LAST, poi.id DESC",
    )
    .fetch_all(pool)
    .await
    {
        for row in rows {
            if let (Ok(code), Ok(fid), Ok(nome)) = (row.try_get::<String, _>(0), row.try_get::<String, _>(1), row.try_get::<String, _>(2)) {
                if !nome.is_empty() {
                    out.insert(code, (fid, nome));
                }
            }
        }
    }
    out
}

fn calcular_previsao_futura(
    current_stock: f64,
    net_orders_raw: f64,
    manual_in: f64,
    manual_out: f64,
    sim_producao: f64,
) -> f64 {
    current_stock + net_orders_raw + manual_in - manual_out - sim_producao
}

#[allow(clippy::too_many_arguments)]
fn build_demand_result(
    row: sqlx::postgres::PgRow,
    target_days: i32,
    item_configs: &HashMap<String, TempConfig>,
    subcat_configs: &HashMap<String, TempConfig>,
    cat_parent_map: &HashMap<String, String>,
    monthly_movements: &HashMap<String, HashMap<String, f64>>,
    reserva_calculada_map: &HashMap<String, f64>,
    last_supplier_invoice_map: &HashMap<String, String>,
    last_supplier_order_map: &HashMap<String, String>,
    period_by_config_key: &HashMap<String, i32>,
    fat_map: &HashMap<String, [i64; 12]>,
    lead_time_map: &HashMap<String, i32>,
    override_period: Option<i32>,
    manual_pending: &HashMap<String, (f64, f64)>,
    sim_producao_map: &HashMap<String, f64>,
    derivada_map: &HashMap<String, super::demanda_derivada::DemandaInsumoDerivada>,
    criterio: super::demanda_derivada::CriterioDemanda,
) -> Result<DemandResult, String> {
    let code: String = row.get(0);
    let desc: String = row.get(1);
    let unit: String = row.get(2);
    let cat_id: Option<String> = row.get(3);
    let cat_name: String = row.get(4);
    let erp_stock: f64 = row.get(5);
    let reserved_qty_imported: f64 = row.get(6);
    let in_production: f64 = row.get(7);
    // Para Coloração/Apoio, a coluna 8 vem como (compras em aberto - faltas de venda em aberto).
    // `in_orders` (+P) permanece >= 0 na exibição, mas o déficit líquido de vendas abate de `future_stock_forecast`.
    let net_orders_raw: f64 = row.get(8);
    let in_orders: f64 = net_orders_raw.max(0.0);
    let avg24: f64 = row.get(9);
    let avg25: f64 = row.get(10);
    let avg26: f64 = row.get(11);
    let notes: Option<String> = row.get(12);
    // Estoque calibrado vale como diferença sobre o ERP (acompanha as movimentações); calibração antiga é valor fixo.
    let (current_stock, calibracao) = super::estoque_calibrado::efetivo(erp_stock, row.get::<Option<f64>, _>(13), row.get::<Option<f64>, _>(14));

    // Reserva calculada pelos lotes abertos (regra 38A); o valor do ERP fica só como informação.
    let reserva_calculada = reserva_calculada_map
        .get(&crate::modules::producao::cobertura::store::canon(&code))
        .copied()
        .unwrap_or(0.0);

    use chrono::Datelike;
    let now = chrono::Local::now();
    let current_year = now.year();
    let day_of_year = (now.ordinal() as f64).max(1.0);
    let elapsed_months = day_of_year / 30.0;

    let avg24_corrected = if current_year == 2024 {
        if avg24 > 0.0 {
            (avg24 * 12.0) / elapsed_months
        } else {
            0.0
        }
    } else {
        avg24
    };

    let avg25_corrected = if current_year == 2025 {
        if avg25 > 0.0 {
            (avg25 * 12.0) / elapsed_months
        } else {
            0.0
        }
    } else {
        avg25
    };

    let avg26_corrected = if current_year == 2026 {
        if avg26 > 0.0 {
            (avg26 * 12.0) / elapsed_months
        } else {
            0.0
        }
    } else {
        avg26
    };

    let mut avgs = Vec::new();
    if avg24_corrected > 0.1 {
        avgs.push(avg24_corrected);
    }
    if avg25_corrected > 0.1 {
        avgs.push(avg25_corrected);
    }
    if avg26_corrected > 0.1 {
        avgs.push(avg26_corrected);
    }

    let median_monthly = if avgs.is_empty() {
        0.0
    } else {
        avgs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let len = avgs.len();
        if len == 1 {
            avgs[0]
        } else if len == 2 {
            (avgs[0] + avgs[1]) / 2.0
        } else {
            avgs[1]
        }
    };

    let cat_id_ref = cat_id.as_deref();
    let resolved_period = if let Some(op) = override_period {
        op
    } else {
        resolve_periodo_media(
            &code,
            cat_id_ref,
            item_configs,
            subcat_configs,
            cat_parent_map,
            period_by_config_key,
        )
    };
    let sum_qty = sum_movements_for_period(monthly_movements, &code, resolved_period);

    let overall_avg_hist = if sum_qty > 0.0 {
        sum_qty / (resolved_period as f64)
    } else if let Some(fat_avg) = avg_from_faturamento_map(fat_map, &code, resolved_period) {
        fat_avg
    } else {
        median_monthly
    };
    let saidas_3m_hist = ultimos_3m_saidas(monthly_movements, fat_map, &code);
    let tend_hist = avaliar_tendencia_insumo(overall_avg_hist, &saidas_3m_hist);

    let canon_code = crate::modules::producao::cobertura::store::canon(&code);
    let (manual_in, manual_out) = manual_pending
        .get(&code)
        .copied()
        .unwrap_or((0.0, 0.0));
    let sim_producao = sim_producao_map
        .get(&canon_code)
        .or_else(|| sim_producao_map.get(&code))
        .copied()
        .unwrap_or(0.0)
        .max(0.0);
    let disponivel_antes_sim = current_stock + net_orders_raw + manual_in - manual_out;
    let future_stock_forecast =
        calcular_previsao_futura(current_stock, net_orders_raw, manual_in, manual_out, sim_producao);
    let max_forecast = future_stock_forecast.max(0.0);

    // Reserva mostrada = reserva calculada pelos lotes abertos (a mesma da cobertura); a do ERP só informa.
    let reserved_qty_erp = Some(reserved_qty_imported);
    let reserved_display = reserva_calculada;

    let mut active_config = None;
    let mut config_level = "default".to_string();

    if let Some(cfg) = item_configs.get(&code) {
        active_config = Some(cfg);
        config_level = "item".to_string();
    } else if let Some(ref cid) = cat_id {
        if let Some(cfg) = subcat_configs.get(cid) {
            active_config = Some(cfg);
            config_level = "subcategoria".to_string();
        } else if let Some(parent_id) = cat_parent_map.get(cid) {
            if let Some(cfg) = subcat_configs.get(parent_id) {
                active_config = Some(cfg);
                config_level = "subcategoria".to_string();
            }
        }
    }

    let target_days_val = active_config
        .and_then(|cfg| cfg.dias_target)
        .unwrap_or(target_days);

    let mut trigger_days = target_days_val;
    if let Some(cfg) = active_config {
        if cfg.use_lead_time {
            let lead_time = lead_time_map.get(&code).copied().unwrap_or(15);
            trigger_days = lead_time + cfg.safety_days;
        } else if let Some(ds) = cfg.dias_start {
            trigger_days = ds;
        }
    }

    let is_produto_direto = global_config_key_for_category(cat_id_ref, cat_parent_map) != "compras_main"
        || code.starts_with("1.34.")
        || code.starts_with("1.30.");

    let deriv_ativa = if !is_produto_direto
        && criterio != super::demanda_derivada::CriterioDemanda::MediaConsumo
    {
        derivada_map.get(&canon_code).filter(|d| d.tem_vinculo_formula)
    } else {
        None
    };

    let (
        overall_avg,
        consumo_3m,
        tendencia_alta_pct,
        estimated_duration_days,
        trigger_point,
        target_stock,
        recommended_qty,
        qtd_ate_objetivo,
        urgency,
        origem_demanda,
        adicional_alem_sim,
        estoque_pronto_produtos,
        media_baixa_historica,
        desvio_perda_pct,
        sazonal_alta_pct,
    ) = if let Some(deriv) = deriv_ativa {
        use super::demanda_derivada::CriterioDemanda;
        let (obj_tipo, obj_valor) = active_config
            .map(|c| (c.objetivo_tipo.as_str(), c.objetivo_valor))
            .unwrap_or(("padrao", 0.0));
        let std_dev_mensal = if obj_tipo == "desvio_padrao" || obj_tipo == "multiplicador" {
            std_dev_from_monthly_map(monthly_movements, &code)
        } else {
            0.0
        };
        let rec = super::demanda_derivada::calcular_recomendacao_derivada_por(
            deriv,
            disponivel_antes_sim,
            sim_producao,
            trigger_days,
            target_days_val,
            obj_tipo,
            obj_valor,
            std_dev_mensal,
            criterio,
        );
        let media_exibida = match criterio {
            CriterioDemanda::Sazonal => deriv.media_derivada_mensal,
            CriterioDemanda::VendaBase => deriv.media_base_sem_sazonal,
            CriterioDemanda::Venda12m => deriv.media_12m_derivado,
            CriterioDemanda::Ultimos3m => deriv.consumo_3m_derivado,
            CriterioDemanda::MediaConsumo => deriv.media_base_sem_sazonal,
        };
        let media_hist_opt = if overall_avg_hist > 0.0 {
            Some((overall_avg_hist * 100.0).round() / 100.0)
        } else {
            None
        };
        let desvio_pct = if deriv.produtos_ativos_count > 0
            && deriv.media_derivada_mensal > 0.0
            && overall_avg_hist >= 10.0
            && overall_avg_hist > deriv.media_derivada_mensal * 1.25
        {
            Some(((overall_avg_hist / deriv.media_derivada_mensal - 1.0) * 100.0).round())
        } else {
            None
        };
        let c3m = if deriv.consumo_3m_derivado > 0.0 {
            Some((deriv.consumo_3m_derivado * 100.0).round() / 100.0)
        } else {
            None
        };
        (
            media_exibida,
            c3m,
            deriv.tendencia_alta_pct,
            rec.estimated_duration_days,
            rec.trigger_point,
            rec.target_stock,
            rec.recommended_qty,
            rec.qtd_ate_objetivo,
            rec.urgency,
            Some("vendas_produtos".to_string()),
            Some((rec.adicional_alem_sim * 100.0).round() / 100.0),
            Some((deriv.estoque_pronto_insumo_eq * 100.0).round() / 100.0),
            media_hist_opt,
            desvio_pct,
            deriv.sazonal_alta_pct,
        )
    } else {
        use super::demanda_derivada::CriterioDemanda;
        let (media_sazonal_hist, sazonal_pct_hist) = calcular_ajuste_sazonal_direto(
            fat_map,
            monthly_movements,
            &code,
            tend_hist.media_efetiva,
            target_days_val,
            chrono::Local::now().date_naive(),
        );
        let sum_12m = sum_movements_for_period(monthly_movements, &code, 12);
        let avg_12m_hist = if sum_12m > 0.0 {
            sum_12m / 12.0
        } else if let Some(fat_12) = avg_from_faturamento_map(fat_map, &code, 12) {
            fat_12
        } else {
            overall_avg_hist
        };
        let (avg_exibida, avg_calculo) = match criterio {
            CriterioDemanda::Sazonal => (media_sazonal_hist, media_sazonal_hist),
            CriterioDemanda::VendaBase => (tend_hist.media_efetiva, tend_hist.media_efetiva),
            CriterioDemanda::Venda12m => (avg_12m_hist, avg_12m_hist),
            CriterioDemanda::Ultimos3m => {
                let v = if tend_hist.consumo_3m > 0.0 {
                    tend_hist.consumo_3m
                } else {
                    overall_avg_hist
                };
                (v, v)
            }
            CriterioDemanda::MediaConsumo => (overall_avg_hist, overall_avg_hist),
        };
        let daily_avg = avg_calculo / 30.0;
        let est_dur = if daily_avg > 0.0 { (max_forecast / daily_avg).round() } else { 9999.0 };
        let trig_pt = (trigger_days as f64) * daily_avg;
        let tgt_base = (target_days_val as f64) * daily_avg;
        let mut tgt = tgt_base;
        if let Some(cfg) = active_config {
            match cfg.objetivo_tipo.as_str() {
                "porcentagem" => tgt = tgt_base * (1.0 + cfg.objetivo_valor / 100.0),
                "desvio_padrao" => tgt = tgt_base + std_dev_from_monthly_map(monthly_movements, &code),
                "multiplicador" => tgt = tgt_base + cfg.objetivo_valor * std_dev_from_monthly_map(monthly_movements, &code),
                _ => {}
            }
        }
        let rec_q = if daily_avg <= 0.0 || est_dur >= (target_days_val as f64) {
            0.0
        } else {
            (tgt - future_stock_forecast).max(0.0).round()
        };
        let qtd_obj = if daily_avg <= 0.0 {
            0.0
        } else {
            (tgt - future_stock_forecast).max(0.0).round()
        };
        let urg = if est_dur < (trigger_days as f64) {
            "critical".to_string()
        } else if est_dur < (target_days_val as f64) {
            "warning".to_string()
        } else {
            "ok".to_string()
        };
        let c3m = if tend_hist.consumo_3m > 0.0 {
            Some((tend_hist.consumo_3m * 100.0).round() / 100.0)
        } else {
            None
        };
        (
            avg_exibida,
            c3m,
            tend_hist.tendencia_alta_pct,
            est_dur,
            trig_pt,
            tgt,
            rec_q,
            qtd_obj,
            urg,
            Some("historico_baixa".to_string()),
            None,
            None,
            None,
            None,
            sazonal_pct_hist,
        )
    };

    let last_supplier_invoice = last_supplier_invoice_map.get(&code).cloned();
    let last_supplier_order = last_supplier_order_map.get(&code).cloned();

    Ok(DemandResult {
        item_code: code,
        description: desc,
        unit,
        category_id: cat_id,
        category_name: cat_name,
        current_stock,
        reserved_qty: reserved_display,
        reserved_qty_erp,
        reserved_qty_ordens: reserva_calculada,
        in_production,
        in_orders,
        sim_producao,
        avg2024: avg24_corrected,
        avg2025: avg25_corrected,
        avg2026: avg26_corrected,
        overall_avg,
        consumo_3m,
        tendencia_alta_pct,
        future_stock_forecast,
        estimated_duration_days,
        recommended_qty,
        qtd_ate_objetivo,
        urgency,
        notes,
        last_supplier_invoice,
        last_supplier_order,
        fornecedor_id: None,
        calibracao,
        fornecedor: None,
        trigger_point,
        target_stock,
        trigger_days,
        target_days: target_days_val,
        config_level,
        sem_controle: false,
        classificacao: None,
        classificacao_detalhe: None,
        origem_demanda,
        adicional_alem_sim,
        estoque_pronto_produtos,
        media_baixa_historica,
        desvio_perda_pct,
        sazonal_alta_pct,
    })
}

pub async fn get_demands_query(
    pool: PgPool,
    category_id: Option<String>,
    target_days: i32,
    override_period: Option<i32>,
    incluir_subcategorias: bool,
) -> Result<Vec<DemandResult>, String> {
    get_demands_query_com_criterio(
        pool,
        category_id,
        target_days,
        override_period,
        incluir_subcategorias,
        None,
    )
    .await
}

pub async fn get_demands_query_com_criterio(
    pool: PgPool,
    category_id: Option<String>,
    target_days: i32,
    override_period: Option<i32>,
    incluir_subcategorias: bool,
    criterio_raw: Option<String>,
) -> Result<Vec<DemandResult>, String> {
    let criterio = super::demanda_derivada::CriterioDemanda::from_str_opt(criterio_raw.as_deref());
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS item_stock_calibrations (
            item_code TEXT PRIMARY KEY,
            stock DOUBLE PRECISION NOT NULL,
            updated_at TEXT NOT NULL,
            erp_base DOUBLE PRECISION
        )",
    )
    .execute(&pool)
    .await
    .map_err(|e| e.to_string())?;
    sqlx::query("ALTER TABLE item_stock_calibrations ADD COLUMN IF NOT EXISTS erp_base DOUBLE PRECISION")
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;

    let mut custom_configs: Vec<TempConfig> = Vec::new();
    if let Ok(rows) = sqlx::query(
        "SELECT level, target_id, dias_start, dias_target, use_lead_time, safety_days, objetivo_tipo, objetivo_valor, periodo_media 
         FROM compras_config_personalizado",
    )
    .fetch_all(&pool)
    .await
    {
        for row in rows {
            if let (
                Ok(level),
                Ok(target_id),
                Ok(dias_start),
                Ok(dias_target),
                Ok(use_lead_time),
                Ok(safety_days),
                Ok(objetivo_tipo),
                Ok(objetivo_valor),
                Ok(periodo_media),
            ) = (
                row.try_get::<String, _>(0),
                row.try_get::<String, _>(1),
                row.try_get::<Option<i32>, _>(2),
                row.try_get::<Option<i32>, _>(3),
                row.try_get::<i32, _>(4),
                row.try_get::<i32, _>(5),
                row.try_get::<String, _>(6),
                row.try_get::<f64, _>(7),
                row.try_get::<Option<i32>, _>(8),
            ) {
                custom_configs.push(TempConfig {
                    level,
                    target_id,
                    dias_start,
                    dias_target,
                    use_lead_time: use_lead_time != 0,
                    safety_days,
                    objetivo_tipo,
                    objetivo_valor,
                    periodo_media,
                });
            }
        }
    }

    let mut item_configs: HashMap<String, TempConfig> = HashMap::new();
    let mut subcat_configs: HashMap<String, TempConfig> = HashMap::new();
    for cfg in custom_configs {
        if cfg.level == "item" {
            item_configs.insert(cfg.target_id.clone(), cfg);
        } else if cfg.level == "subcategoria" {
            subcat_configs.insert(cfg.target_id.clone(), cfg);
        }
    }

    let mut cat_parent_map: HashMap<String, String> = HashMap::new();
    if let Ok(rows) = sqlx::query("SELECT id, parent_id FROM categories")
        .fetch_all(&pool)
        .await
    {
        for row in rows {
            if let (Ok(id), Ok(Some(parent_id))) = (
                row.try_get::<String, _>(0),
                row.try_get::<Option<String>, _>(1),
            ) {
                cat_parent_map.insert(id, parent_id);
            }
        }
    }

    // Calculada uma vez por requisição; se falhar, segue sem reserva (mostra 0) em vez de derrubar a lista.
    let reserva_calculada_map = crate::modules::producao::cobertura::reserva::calculada_por_insumo(&pool)
        .await
        .unwrap_or_default();
    let manual_pending =
        crate::modules::estoque::ordens_manuais::handlers::pending_net_by_item(&pool).await;

    let include_products = match category_id.as_deref() {
        Some("cat_mp") | Some("cat_emb") => false,
        _ => true,
    };
    let demands_base = build_demands_sql(include_products);
    // Por padrão o filtro é exato: cat_mp/cat_emb = só itens da raiz; subcategoria = só ela (a tela depende disso).
    // Com `incluir_subcategorias` entra a categoria e todas as filhas, em qualquer nível.
    let sql = match (&category_id, incluir_subcategorias) {
        (Some(_), true) => format!(
            "{demands_base} AND t.category_id IN (
                 WITH RECURSIVE arvore AS (
                     SELECT id FROM categories WHERE id = $1
                     UNION
                     SELECT c.id FROM categories c JOIN arvore a ON c.parent_id = a.id
                 ) SELECT id FROM arvore) ORDER BY t.description"
        ),
        (Some(_), false) => format!("{demands_base} AND t.category_id = $1 ORDER BY t.description"),
        (None, _) => format!("{demands_base} ORDER BY t.description"),
    };

    let mut monthly_movements: HashMap<String, HashMap<String, f64>> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT item_code, left(date, 7) as ym, SUM(quantity) as sum_qty
         FROM stock_movements
         WHERE movement_type = 'saida'
           AND item_type IN ('insumo', 'produto')
           AND date >= to_char(date_trunc('month', CURRENT_DATE) - INTERVAL '24 months', 'YYYY-MM-DD')
           AND date < to_char(date_trunc('month', CURRENT_DATE), 'YYYY-MM-DD')
         GROUP BY item_code, ym",
    )
    .fetch_all(&pool)
    .await
    {
        for row in rows {
            if let (Ok(code), Ok(ym), Ok(qty)) = (
                row.try_get::<String, _>(0),
                row.try_get::<String, _>(1),
                row.try_get::<f64, _>(2),
            ) {
                let clean = code.replace('.', "");
                for key in [clean.clone(), code.clone()] {
                    monthly_movements.entry(key).or_default().insert(ym.clone(), qty);
                }
            }
        }
    }

    let mut last_supplier_invoice_map = std::collections::HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT DISTINCT ON (item_code) item_code, invoice_number, supplier_name, invoice_date, unit_price
         FROM invoices
         WHERE invoice_number IS NOT NULL AND invoice_number <> ''
         ORDER BY item_code, invoice_date DESC NULLS LAST, id DESC",
    )
    .fetch_all(&pool)
    .await
    {
        for row in rows {
            if let (Ok(code), Ok(invoice_number)) = (
                row.try_get::<String, _>(0),
                row.try_get::<String, _>(1),
            ) {
                if !invoice_number.is_empty() {
                    let supplier_name = row.try_get::<Option<String>, _>(2).ok().flatten();
                    let invoice_date = row.try_get::<Option<String>, _>(3).ok().flatten();
                    let unit_price = row.try_get::<Option<f64>, _>(4).ok().flatten();

                    let formatted_date = invoice_date.as_deref().map(|d| {
                        if d.len() >= 10 {
                            let parts: Vec<&str> = d[..10].split('-').collect();
                            if parts.len() == 3 {
                                format!("{}/{}/{}", parts[2], parts[1], parts[0])
                            } else {
                                d.to_string()
                            }
                        } else {
                            d.to_string()
                        }
                    }).unwrap_or_else(|| "-".to_string());

                    let formatted_price = unit_price.map(|p| {
                        let s = format!("{:.2}", p);
                        s.replace('.', ",")
                    }).unwrap_or_else(|| "0,00".to_string());

                    let supplier = supplier_name.as_deref().unwrap_or("-").trim();

                    let formatted_invoice = format!(
                        "{} | {} | R$ {} | NF {}",
                        supplier,
                        formatted_date,
                        formatted_price,
                        invoice_number
                    );

                    last_supplier_invoice_map.insert(code, formatted_invoice);
                }
            }
        }
    }

    let mut last_supplier_order_map = std::collections::HashMap::new();
    if let Ok(rows) = sqlx::query(
        // Nº do pedido no ERP = n_registro (n_pedido é só a sequência do dia).
        "SELECT DISTINCT ON (poi.c_referencia) poi.c_referencia, CAST(po.n_registro AS TEXT)
         FROM purchase_order_items poi
         JOIN purchase_orders po ON poi.n_pedido_registro = po.n_registro
         WHERE po.n_registro IS NOT NULL
         ORDER BY poi.c_referencia, po.d_pedido DESC NULLS LAST, poi.id DESC",
    )
    .fetch_all(&pool)
    .await
    {
        for row in rows {
            if let (Ok(code), Ok(n_pedido)) = (
                row.try_get::<String, _>(0),
                row.try_get::<String, _>(1),
            ) {
                if !n_pedido.is_empty() {
                    last_supplier_order_map.insert(code, n_pedido);
                }
            }
        }
    }

    let mut period_by_config_key: HashMap<String, i32> = HashMap::new();
    if let Ok(rows) = sqlx::query(
        "SELECT key, CAST((value::json->>'averagePeriodMonths') AS INTEGER)
         FROM config
         WHERE key IN ('compras_main', 'compras_coloracao', 'compras_apoio')",
    )
    .fetch_all(&pool)
    .await
    {
        for row in rows {
            if let (Ok(key), Ok(Some(p))) = (
                row.try_get::<String, _>(0),
                row.try_get::<Option<i32>, _>(1),
            ) {
                if p > 0 {
                    period_by_config_key.insert(key, p);
                }
            }
        }
    }

    let mut fat_map: HashMap<String, [i64; 12]> = HashMap::new();
    if let Ok(rows) = sqlx::query("SELECT codigo, mes, quantidade::bigint FROM historico_faturamento")
        .fetch_all(&pool)
        .await
    {
        for row in rows {
            let code: String = row.get(0);
            let mes: i32 = row.get(1);
            let qty = crate::core::pg_row::pg_i64(&row, 2);
            if (1..=12).contains(&mes) {
                fat_map.entry(code).or_insert([0; 12])[(mes - 1) as usize] = qty;
            }
        }
    }
    let (ecom_fat_map, _) =
        crate::modules::vendas_online::impacto::fetch_ecommerce_closed_monthly_sales(
            &pool,
            chrono::Local::now().date_naive(),
        )
        .await;
    for (code, meses) in ecom_fat_map {
        let entry = fat_map.entry(code).or_insert([0; 12]);
        for (i, q) in meses.into_iter().enumerate() {
            entry[i] += q;
        }
    }

    let mut lead_time_map: HashMap<String, i32> = HashMap::new();
    if item_configs.values().any(|c| c.use_lead_time)
        || subcat_configs.values().any(|c| c.use_lead_time)
    {
        if let Ok(rows) = sqlx::query(
            "SELECT DISTINCT ON (qi.item_code) qi.item_code, qp.delivery_days
             FROM quotation_prices qp
             JOIN quotation_items qi ON qp.quotation_item_id = qi.id
             WHERE qp.is_selected = 1 AND qp.delivery_days IS NOT NULL
             ORDER BY qi.item_code, qp.id DESC",
        )
        .fetch_all(&pool)
        .await
        {
            for row in rows {
                if let (Ok(code), Ok(Some(days))) = (
                    row.try_get::<String, _>(0),
                    row.try_get::<Option<i32>, _>(1),
                ) {
                    lead_time_map.insert(code, days);
                }
            }
        }
    }

    let rows = if let Some(ref cat_id) = category_id {
        sqlx::query(&sql).bind(cat_id).fetch_all(&pool).await
    } else {
        sqlx::query(&sql).fetch_all(&pool).await
    }
    .map_err(|e| e.to_string())?;

    let auto_ignored = get_auto_ignored_ingredients_query(pool.clone()).await?;
    let sim_contribs = collect_sim_producao_contributions(&pool).await;
    let sim_producao_map = sim_producao_map_de_contribuicoes(&sim_contribs);
    let carregar_derivada = !matches!(category_id.as_deref(), Some("cat_coloracao") | Some("cat_apoio"))
        && criterio != super::demanda_derivada::CriterioDemanda::MediaConsumo;
    let derivada_map = if carregar_derivada {
        super::demanda_derivada::carregar_demanda_derivada_para_insumos(&pool, &sim_contribs, target_days).await
    } else {
        HashMap::new()
    };
    // Decisões do Edson (se falhar, a tabela segue sem esses campos).
    let classes = crate::modules::producao::insumos_classificacao::carregar_por_tipo(&pool).await.unwrap_or_default();
    let mut trocados: HashMap<String, String> = HashMap::new();
    for t in crate::modules::producao::trocas::listar(&pool).await.unwrap_or_default() {
        trocados.entry(t.insumo_de).or_insert(if t.descricao_para.is_empty() { t.insumo_para } else { t.descricao_para });
    }

    let fornecedor_map = fornecedor_do_ultimo_pedido(&pool).await;
    let mut results = Vec::with_capacity(rows.len());
    for row in rows {
        let item = build_demand_result(
            row,
            target_days,
            &item_configs,
            &subcat_configs,
            &cat_parent_map,
            &monthly_movements,
            &reserva_calculada_map,
            &last_supplier_invoice_map,
            &last_supplier_order_map,
            &period_by_config_key,
            &fat_map,
            &lead_time_map,
            override_period,
            &manual_pending,
            &sim_producao_map,
            &derivada_map,
            criterio,
        )?;
        if !auto_ignored.contains_key(&item.item_code) {
            let mut item = item;
            let chave = crate::modules::producao::cobertura::store::canon(&item.item_code);
            if let Some((fid, fnome)) = fornecedor_map.get(&item.item_code) {
                item.fornecedor_id = Some(fid.clone());
                item.fornecedor = Some(fnome.clone());
            }
            if let Some(classe) = classes.get(&chave) {
                // sem controle / não usado mais: continua na tabela com etiqueta, mas não é recomendado para compra
                item.sem_controle = true;
                item.classificacao = Some(classe.clone());
                item.recommended_qty = 0.0;
                item.qtd_ate_objetivo = 0.0;
                if item.adicional_alem_sim.is_some() {
                    item.adicional_alem_sim = Some(0.0);
                }
            } else if let Some(para) = trocados.get(&chave) {
                item.classificacao = Some("trocado".to_string());
                item.classificacao_detalhe = Some(para.clone());
            }
            results.push(item);
        }
    }
    Ok(results)
}

#[cfg(test)]
mod testes_trocas {
    use super::*;
    use crate::modules::producao::cobertura::calc::Troca;

    fn contrib(produto: &str, insumo: &str, qtd: f64) -> SimProducaoContribution {
        SimProducaoContribution {
            ingredient_code: insumo.into(),
            product_code: produto.into(),
            product_desc: String::new(),
            status: String::new(),
            status_label: String::new(),
            camada: "fila_automatica".into(),
            firme: false,
            dia: None,
            unidade_producao: "un".into(),
            origem_idx: 0,
            production_qty: 1.0,
            qty_per_unit: qtd,
            insumo_qty: qtd,
            trocado_de: None,
        }
    }

    #[test]
    fn meses_fechados_excluem_mes_corrente() {
        let hoje = chrono::NaiveDate::from_ymd_opt(2026, 1, 15).unwrap();
        let chaves = last_n_closed_year_month_keys_from(hoje, 3);
        assert_eq!(chaves, vec!["2025-12", "2025-11", "2025-10"]);

        let nov = chrono::NaiveDate::from_ymd_opt(2026, 11, 27).unwrap();
        let chaves12 = last_n_closed_year_month_keys_from(nov, 12);
        assert_eq!(chaves12.len(), 12);
        assert_eq!(chaves12[0], "2026-10");
        assert_eq!(chaves12[11], "2025-11");
        assert!(!chaves12.contains(&"2026-11".to_string()));
    }

    #[test]
    fn faturamento_medio_exclui_mes_corrente() {
        let mut fat = HashMap::new();
        // jan..dez -> nov (índice 10) tem 999 (mês corrente em nov), out (9) = 30, set (8) = 60
        let mut arr = [0i64; 12];
        arr[8] = 60;
        arr[9] = 30;
        arr[10] = 999;
        fat.insert("1.30.001".to_string(), arr);
        let media = avg_from_faturamento_at(&fat, "1.30.001", 2, 11).unwrap();
        assert!((media - 45.0).abs() < 1e-9);
    }

    #[test]
    fn previsao_futura_abate_deficit_de_vendas() {
        // Estoque 100, compras em aberto 10, vendas em aberto 35 => net_orders_raw = -25
        let prev = calcular_previsao_futura(100.0, -25.0, 5.0, 2.0, 10.0);
        assert!((prev - 68.0).abs() < 1e-9);
    }

    #[test]
    fn tendencia_insumo_sobe_media_efetiva_com_2_meses_ativos() {
        // média 12m = 100; últimos 3m = [160, 140, 180] => consumo_3m = 160 (>= 135, 3 meses ativos)
        let r = avaliar_tendencia_insumo(100.0, &[160.0, 140.0, 180.0]);
        assert!((r.consumo_3m - 160.0).abs() < 1e-9);
        assert_eq!(r.tendencia_alta_pct, Some(60.0));
        // 0.6 * 160 + 0.4 * 100 = 96 + 40 = 136
        assert!((r.media_efetiva - 136.0).abs() < 1e-9);
    }

    #[test]
    fn tendencia_insumo_ignora_outlier_em_mes_unico() {
        // Apenas 1 mês teve saída (outlier 450/3 = 150 >= 135, mas < 2 meses ativos)
        let r = avaliar_tendencia_insumo(100.0, &[0.0, 0.0, 450.0]);
        assert_eq!(r.tendencia_alta_pct, None);
        assert!((r.media_efetiva - 100.0).abs() < 1e-9);
    }

    #[test]
    fn tendencia_insumo_mantem_piso_na_media_geral_quando_cai() {
        let r = avaliar_tendencia_insumo(100.0, &[20.0, 30.0, 10.0]);
        assert_eq!(r.tendencia_alta_pct, None);
        assert!((r.media_efetiva - 100.0).abs() < 1e-9);
    }

    #[test]
    fn sazonalidade_direta_eleva_coloracao_e_apoio_no_pico() {
        let mut fat = HashMap::new();
        fat.insert("1.30.001".to_string(), [60, 60, 60, 60, 60, 60, 60, 60, 60, 180, 180, 180]);
        let mov = HashMap::new();
        let hoje = chrono::NaiveDate::from_ymd_opt(2026, 10, 5).unwrap();
        let (plan, pct) = calcular_ajuste_sazonal_direto(&fat, &mov, "1.30.001", 100.0, 90, hoje);
        assert!((plan - 136.0).abs() < 1e-6);
        assert_eq!(pct, Some(36.0));
    }

    #[test]
    fn previsao_do_mrp_pede_o_substituto_da_troca() {
        let trocas = vec![
            Troca { de: "245".into(), para: "242".into(), produto: None },
            Troca { de: "300".into(), para: "301".into(), produto: Some("P1".into()) },
        ];
        let mut v = vec![contrib("P1", "245", 2.0), contrib("P2", "245", 3.0), contrib("P1", "300", 1.0), contrib("P2", "300", 1.0)];
        aplicar_trocas_contribuicoes(&mut v, &trocas);
        let cods: Vec<&str> = v.iter().map(|c| c.ingredient_code.as_str()).collect();
        assert_eq!(cods, vec!["242", "242", "301", "300"], "a troca de produto só vale para P1");
        assert!((v[0].insumo_qty - 2.0).abs() < 1e-9, "a quantidade não muda");
        assert_eq!(v[0].trocado_de.as_deref(), Some("245"), "guarda o insumo original para a nota do MRP");
        assert_eq!(v[3].trocado_de, None);
    }

    #[test]
    fn sem_trocas_a_previsao_nao_muda() {
        let mut v = vec![contrib("P1", "245", 2.0)];
        aplicar_trocas_contribuicoes(&mut v, &[]);
        assert_eq!(v[0].ingredient_code, "245");
    }

    async fn limpar_demanda_zz(pool: &sqlx::PgPool) {
        for sql in [
            "DELETE FROM overrides_produtos WHERE codigo = 'ZZ.DEM.PROD'",
            "DELETE FROM produtos WHERE codigo = 'ZZ.DEM.PROD'",
            "DELETE FROM items WHERE code = '9.99.ZZDEM'",
            "DELETE FROM categories WHERE id IN ('zz_dem_apoio_neta', 'zz_dem_apoio', 'zz_dem_mp')",
        ] {
            sqlx::query(sql).execute(pool).await.unwrap();
        }
    }

    /// Item movido para subcategoria não pode sumir da demanda: produto de Apoio fora do prefixo 1.30 e insumo de MP.
    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn demanda_inclui_itens_em_subcategorias() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = sqlx::PgPool::connect(&url).await.unwrap();
        limpar_demanda_zz(&pool).await;
        sqlx::query("INSERT INTO categories (id, name, parent_id) VALUES ('zz_dem_apoio', 'ZZ apoio', 'cat_apoio'), ('zz_dem_apoio_neta', 'ZZ apoio neta', 'zz_dem_apoio'), ('zz_dem_mp', 'ZZ mp', 'cat_mp')")
            .execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('ZZDEM', 'teste') ON CONFLICT DO NOTHING").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO produtos (codigo, descricao, linha_prefix) VALUES ('ZZ.DEM.PROD', 'ZZ produto de apoio', 'ZZDEM')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO overrides_produtos (codigo, categoria_produto) VALUES ('ZZ.DEM.PROD', 'zz_dem_apoio_neta')").execute(&pool).await.unwrap();
        sqlx::query("INSERT INTO items (code, description, unit, category_id) VALUES ('9.99.ZZDEM', 'ZZ insumo', 'KG', 'zz_dem_mp')").execute(&pool).await.unwrap();

        let tem = |lista: &[DemandResult], code: &str| lista.iter().any(|d| d.item_code == code);
        // sem categoria: tudo, inclusive o produto cuja categoria é neta de Apoio
        let todos = get_demands_query(pool.clone(), None, 90, None, false).await.unwrap();
        assert!(tem(&todos, "ZZ.DEM.PROD") && tem(&todos, "9.99.ZZDEM"));
        // filtro exato segue exato (a tela e o Estoque dependem disso)
        let raiz_apoio = get_demands_query(pool.clone(), Some("cat_apoio".into()), 90, None, false).await.unwrap();
        assert!(!tem(&raiz_apoio, "ZZ.DEM.PROD"));
        let raiz_mp = get_demands_query(pool.clone(), Some("cat_mp".into()), 90, None, false).await.unwrap();
        assert!(!tem(&raiz_mp, "9.99.ZZDEM"));
        let exata = get_demands_query(pool.clone(), Some("zz_dem_apoio_neta".into()), 90, None, false).await.unwrap();
        assert!(tem(&exata, "ZZ.DEM.PROD"));
        // com subcategorias, a raiz traz as filhas em qualquer nível
        let arvore_apoio = get_demands_query(pool.clone(), Some("cat_apoio".into()), 90, None, true).await.unwrap();
        assert!(tem(&arvore_apoio, "ZZ.DEM.PROD"));
        let filha_apoio = get_demands_query(pool.clone(), Some("zz_dem_apoio".into()), 90, None, true).await.unwrap();
        assert!(tem(&filha_apoio, "ZZ.DEM.PROD"));
        let arvore_mp = get_demands_query(pool.clone(), Some("cat_mp".into()), 90, None, true).await.unwrap();
        assert!(tem(&arvore_mp, "9.99.ZZDEM"));
        // e não puxa o que é de outra família
        assert!(!tem(&arvore_mp, "ZZ.DEM.PROD"));

        limpar_demanda_zz(&pool).await;
    }
}
