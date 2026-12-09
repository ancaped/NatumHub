//! Demanda derivada dos produtos ativos + cobertura em cadeia (C-MRP1).
//!
//! Substitui a média histórica de baixa (`stock_movements`) pela venda efetiva e
//! sazonalidade futura dos produtos ativos que utilizam cada insumo, abatendo
//! o estoque acabado líquido já pronto e eliminando dupla contagem com `sim_producao`.

use chrono::{Datelike, NaiveDate};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};

use crate::core::regras_produto::e_base;
use crate::modules::producao::cobertura::calc::{
    aplicar_trocas, codigo_trocado, necessidades_por_unidade, BaseFonte, Necessidade,
};
use crate::modules::producao::cobertura::store::{carregar_formulas_previstas, canon, hoje_brasil, Formulas};

use super::SimProducaoContribution;

/// Produto/kit ativo ou inativo relevante para explodir a demanda derivada nos insumos.
#[derive(Debug, Clone)]
pub struct ProdutoDerivadoInput {
    pub codigo: String,
    pub descricao: String,
    pub visivel: bool,
    pub saindo_de_linha: bool,
    pub is_base: bool,
    pub produzir_apenas_kit: bool,
    pub media_efetiva: f64,
    pub media_12m: f64,
    pub media_3m: f64,
    pub tendencia_acelerando: bool,
    pub media_manual: Option<f64>,
    pub meses_ativos: u8,
    pub data_cadastro: Option<NaiveDate>,
    /// Vendas dos últimos 12 meses fechados indexadas por `mes - 1` (0 = Jan .. 11 = Dez).
    pub historico_faturamento: [i64; 12],
    pub estoque_atual: f64,
    pub producao_lotes_abertos: f64,
    pub pedidos_venda_abertos: f64,
}

impl ProdutoDerivadoInput {
    pub fn pronto_liquido(&self) -> f64 {
        (self.estoque_atual + self.producao_lotes_abertos - self.pedidos_venda_abertos).max(0.0)
    }
}

/// Critério de demanda selecionado pelo comprador na tela de planejamento.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CriterioDemanda {
    /// Demanda derivada dos produtos com sazonalidade futura + tendência + pronto líquido (padrão).
    Sazonal,
    /// Demanda derivada dos produtos pela média efetiva sem ajuste de pico sazonal.
    VendaBase,
    /// Demanda derivada dos produtos pela média anual de 12 meses.
    Venda12m,
    /// Ritmo recente dos últimos 3 meses fechados (produtos ou baixa física).
    Ultimos3m,
    /// Média histórica das baixas físicas do insumo no estoque (`stock_movements`).
    MediaConsumo,
}

impl CriterioDemanda {
    pub fn from_str_opt(s: Option<&str>) -> Self {
        match s.map(str::trim).unwrap_or("") {
            "venda_base" => Self::VendaBase,
            "venda_12m" => Self::Venda12m,
            "ultimos_3m" => Self::Ultimos3m,
            "media_consumo" => Self::MediaConsumo,
            _ => Self::Sazonal,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Sazonal => "sazonal",
            Self::VendaBase => "venda_base",
            Self::Venda12m => "venda_12m",
            Self::Ultimos3m => "ultimos_3m",
            Self::MediaConsumo => "media_consumo",
        }
    }
}

/// Dados do kit pai que puxa um componente.
#[derive(Debug, Clone, Copy)]
pub struct KitPaiConsumo {
    pub venda_sazonal_diaria: f64,
    pub venda_base_diaria: f64,
    pub venda_12m_diaria: f64,
    pub venda_3m_diaria: f64,
    pub pronto_liquido: f64,
    pub qtd_no_kit: f64,
}

impl KitPaiConsumo {
    fn diaria_por(&self, criterio: CriterioDemanda) -> f64 {
        match criterio {
            CriterioDemanda::Sazonal => self.venda_sazonal_diaria,
            CriterioDemanda::VendaBase => self.venda_base_diaria,
            CriterioDemanda::Venda12m => self.venda_12m_diaria,
            CriterioDemanda::Ultimos3m => self.venda_3m_diaria,
            CriterioDemanda::MediaConsumo => self.venda_base_diaria,
        }
    }
}

/// Parcela de necessidade gerada por um produto específico (ou kit pai via componente).
#[derive(Debug, Clone)]
pub struct ProdutoInsumoConsumo {
    pub product_code: String,
    pub description: String,
    pub qty_per_unit: f64,
    pub venda_mensal_planejada: f64,
    pub venda_diaria: f64,
    pub venda_base_diaria: f64,
    pub venda_12m_diaria: f64,
    pub venda_3m_diaria: f64,
    pub pronto_liquido: f64,
    /// Kits pais ativos que puxam este componente.
    pub kits_pais: Vec<KitPaiConsumo>,
    pub sim_insumo: f64,
    pub sim_firme_ou_fila: f64,
    pub ativo_para_compra: bool,
}

impl ProdutoInsumoConsumo {
    fn diaria_por(&self, criterio: CriterioDemanda) -> f64 {
        match criterio {
            CriterioDemanda::Sazonal => self.venda_diaria,
            CriterioDemanda::VendaBase => self.venda_base_diaria,
            CriterioDemanda::Venda12m => self.venda_12m_diaria,
            CriterioDemanda::Ultimos3m => self.venda_3m_diaria,
            CriterioDemanda::MediaConsumo => self.venda_base_diaria,
        }
    }

    /// Unidades do produto que precisam ser produzidas no horizonte de `dias` além do pronto líquido.
    fn necessidade_venda_horizonte_por(&self, dias: f64, criterio: CriterioDemanda) -> f64 {
        if !self.ativo_para_compra || dias <= 0.0 {
            return 0.0;
        }
        let direta = self.diaria_por(criterio) * dias;
        let via_kits: f64 = self
            .kits_pais
            .iter()
            .map(|k| ((k.diaria_por(criterio) * dias - k.pronto_liquido).max(0.0)) * k.qtd_no_kit)
            .sum();
        ((direta + via_kits) - self.pronto_liquido).max(0.0) * self.qty_per_unit
    }
}

#[derive(Debug, Clone, Default)]
pub struct DemandaInsumoDerivada {
    pub tem_vinculo_formula: bool,
    pub produtos_ativos_count: usize,
    pub media_derivada_mensal: f64,
    pub media_base_sem_sazonal: f64,
    pub consumo_3m_derivado: f64,
    pub media_12m_derivado: f64,
    pub tendencia_alta_pct: Option<f64>,
    pub sazonal_alta_pct: Option<f64>,
    pub estoque_pronto_insumo_eq: f64,
    pub contrib_produtos: Vec<ProdutoInsumoConsumo>,
}

#[derive(Debug, Clone)]
pub struct ResultadoRecomendacaoDerivada {
    pub recommended_qty: f64,
    pub qtd_ate_objetivo: f64,
    pub target_stock: f64,
    pub trigger_point: f64,
    pub adicional_alem_sim: f64,
    pub estimated_duration_days: f64,
    pub urgency: String,
}

/// Dados consolidados por produto vinculados a um insumo para o Drawer (`Produtos que Utilizam este Insumo`).
#[derive(Debug, Clone)]
pub struct ProdutoVinculadoInsumo {
    pub product_code: String,
    pub description: String,
    pub quantity: f64,
    pub media_vendas: f64,
    pub estoque_pronto: f64,
}

/// Verifica se o slot `m_cal` (1..=12) no ciclo dos últimos 12 meses fechados pertence a um mês
/// em ou após a `data_cadastro`.
fn slot_calendario_apos_cadastro(m_cal: i32, hoje: NaiveDate, data_cadastro: Option<NaiveDate>) -> bool {
    let Some(cad) = data_cadastro else {
        return true;
    };
    let mes_atual = hoje.month() as i32;
    let slot_year = if m_cal < mes_atual {
        hoje.year()
    } else {
        hoje.year() - 1
    };
    slot_year > cad.year() || (slot_year == cad.year() && m_cal >= cad.month() as i32)
}

/// Passo B: calcula a venda mensal planejada do produto com ajuste de sazonalidade futura.
///
/// Retorna `(venda_mensal_planejada, sazonal_alta_pct)`.
pub fn calcular_venda_mensal_com_sazonalidade(
    prod: &ProdutoDerivadoInput,
    horizonte_dias: i32,
    hoje: NaiveDate,
) -> (f64, Option<f64>) {
    let base = prod.media_efetiva.max(0.0);
    if base <= 0.0 || !prod.visivel || prod.saindo_de_linha || prod.is_base {
        return (if prod.visivel && !prod.saindo_de_linha && !prod.is_base { base } else { 0.0 }, None);
    }
    if prod.media_manual.is_some() || prod.meses_ativos < 10 {
        return (base, None);
    }

    let mes_atual = hoje.month() as i32;
    let meses_janela = ((horizonte_dias.max(1) as f64) / 30.0).ceil().clamp(1.0, 4.0) as i32;

    let mut soma = 0.0;
    let mut qtd_meses = 0_i32;
    for m_offset in 0..meses_janela {
        let m_cal = ((mes_atual - 1 + m_offset).rem_euclid(12)) + 1;
        if !slot_calendario_apos_cadastro(m_cal, hoje, prod.data_cadastro) {
            continue;
        }
        let val = prod.historico_faturamento[(m_cal - 1) as usize].max(0) as f64;
        soma += val;
        qtd_meses += 1;
    }

    if qtd_meses == 0 {
        return (base, None);
    }

    let media_janela_sazonal = soma / (qtd_meses as f64);
    if media_janela_sazonal >= base * 1.25 {
        let planejada = (0.55 * base + 0.45 * media_janela_sazonal).min(base.max(10.0) * 2.5);
        let pct = ((planejada / base - 1.0) * 100.0).round();
        (planejada, Some(pct))
    } else {
        (base, None)
    }
}

fn chave_busca_produto(mapa: &HashMap<String, usize>, code: &str) -> Option<usize> {
    let c = canon(code);
    if let Some(&idx) = mapa.get(&c) {
        return Some(idx);
    }
    let sem_zero = c.trim_start_matches('0');
    if let Some(&idx) = mapa.get(sem_zero) {
        return Some(idx);
    }
    let com_zero = format!("0{c}");
    mapa.get(&com_zero).copied()
}

fn formula_do_produto<'a>(formulas: &'a Formulas, code: &str) -> Option<&'a Vec<crate::modules::producao::cobertura::calc::LinhaFormula>> {
    let c = canon(code);
    if let Some(f) = formulas.por_produto.get(&c) {
        return Some(f);
    }
    let sem_zero = c.trim_start_matches('0');
    if let Some(f) = formulas.por_produto.get(sem_zero) {
        return Some(f);
    }
    formulas.por_produto.get(&format!("0{c}"))
}

fn kit_do_produto<'a>(formulas: &'a Formulas, code: &str) -> Option<&'a Vec<(String, f64)>> {
    let c = canon(code);
    if let Some(k) = formulas.kits.get(&c) {
        return Some(k);
    }
    let sem_zero = c.trim_start_matches('0');
    if let Some(k) = formulas.kits.get(sem_zero) {
        return Some(k);
    }
    formulas.kits.get(&format!("0{c}"))
}

/// Passo A + Passo B: explode fórmulas unitárias e kits dos produtos, aplica `trocas`
/// e agrega a demanda derivada e a sazonalidade por código canônico do insumo.
pub fn explodir_formulas_para_produtos(
    formulas: &Formulas,
    produtos: &[ProdutoDerivadoInput],
    hoje: NaiveDate,
    horizonte_dias: i32,
    sim_contribs: &[SimProducaoContribution],
) -> HashMap<String, DemandaInsumoDerivada> {
    let mut prod_idx: HashMap<String, usize> = HashMap::new();
    for (idx, p) in produtos.iter().enumerate() {
        let c = canon(&p.codigo);
        prod_idx.insert(c.clone(), idx);
        let sem_zero = c.trim_start_matches('0').to_string();
        prod_idx.entry(sem_zero).or_insert(idx);
    }

    // Planejamento sazonal individual de cada produto/kit ativo.
    let mut venda_plan: Vec<(f64, Option<f64>)> = Vec::with_capacity(produtos.len());
    for p in produtos {
        venda_plan.push(calcular_venda_mensal_com_sazonalidade(p, horizonte_dias, hoje));
    }

    // Mapeia componente -> kits pais ativos `(kit_venda_diaria, kit_pronto_liquido, qtd_no_kit)`
    // e coleta também itens diretos de kit (sem fórmula própria).
    let mut comp_kits_pais: HashMap<usize, Vec<(f64, f64, f64, f64, f64, f64, bool)>> = HashMap::new();
    let mut itens_diretos_kit: Vec<(usize, Vec<Necessidade>)> = Vec::new();

    for (k_idx, prod) in produtos.iter().enumerate() {
        if prod.is_base {
            continue;
        }
        let Some(comps) = kit_do_produto(formulas, &prod.codigo) else {
            continue;
        };
        let k_canon = canon(&prod.codigo);
        let k_ativo = prod.visivel && !prod.saindo_de_linha;
        let k_venda_mensal = if k_ativo { venda_plan[k_idx].0 } else { 0.0 };
        let k_base_sem_saz = if k_ativo { prod.media_efetiva.max(0.0) } else { 0.0 };
        let k_media_3m = if k_ativo { prod.media_3m.max(0.0) } else { 0.0 };
        let k_media_12m = if k_ativo {
            if prod.media_12m > 0.0 { prod.media_12m } else { prod.media_efetiva.max(0.0) }
        } else {
            0.0
        };
        let k_pronto = prod.pronto_liquido();

        let mut diretos: Vec<Necessidade> = Vec::new();
        for (comp_raw, q_no_kit) in comps {
            if *q_no_kit <= 0.0 {
                continue;
            }
            let comp_c = canon(comp_raw);
            if formula_do_produto(formulas, &comp_c).is_some() {
                if let Some(c_idx) = chave_busca_produto(&prod_idx, &comp_c) {
                    comp_kits_pais.entry(c_idx).or_default().push((
                        k_venda_mensal / 30.0,
                        k_pronto,
                        *q_no_kit,
                        k_base_sem_saz,
                        k_media_3m,
                        k_media_12m,
                        prod.tendencia_acelerando,
                    ));
                }
            } else {
                // Evita contar item direto do kit se já faz parte da fórmula de um componente do kit.
                let ja_na_formula = comps.iter().any(|(outro, _)| {
                    formula_do_produto(formulas, outro)
                        .map_or(false, |f| f.iter().any(|l| canon(&l.codigo) == comp_c))
                });
                if !ja_na_formula {
                    diretos.push(Necessidade {
                        codigo: comp_c,
                        descricao: String::new(),
                        unidade: None,
                        quantidade: *q_no_kit,
                    });
                }
            }
        }
        if !diretos.is_empty() {
            let com_trocas = aplicar_trocas(diretos, &k_canon, &formulas.trocas);
            itens_diretos_kit.push((k_idx, com_trocas));
        }
    }

    // Indexa simulação prevista por `(canon(produto), canon(insumo))`.
    let mut sim_map: HashMap<(String, String), (f64, f64, String)> = HashMap::new();
    for s in sim_contribs {
        if s.insumo_qty <= 0.0 {
            continue;
        }
        let pk = canon(&s.product_code);
        let ik = canon(&s.ingredient_code);
        let e = sim_map
            .entry((pk, ik))
            .or_insert_with(|| (0.0, 0.0, s.product_desc.clone()));
        e.0 += s.insumo_qty;
        if s.firme || s.camada != "fila_automatica" {
            e.1 += s.insumo_qty;
        }
    }

    // Conjunto dos trocados originais que migraram (caso `trocado_de` exista nas trocas),
    // para preservar `tem_vinculo_formula = true` no insumo antigo sem puxar fallback histórico.
    let mut insumos_desviados_por_troca: HashSet<String> = HashSet::new();

    #[derive(Default)]
    struct Acc {
        tem_vinculo: bool,
        ativos: usize,
        media_plan: f64,
        media_base: f64,
        c3m: f64,
        m12m: f64,
        tem_acelerando: bool,
        tem_sazonal: bool,
        pronto_eq: f64,
        contribs: Vec<ProdutoInsumoConsumo>,
        seen_prods: HashSet<String>,
    }

    #[allow(clippy::too_many_arguments)]
    fn registrar(
        out_acc: &mut HashMap<String, Acc>,
        insumo_canon: String,
        prod_code: String,
        prod_desc: String,
        q_p_i: f64,
        ativo: bool,
        v_mensal_exibicao: f64,
        v_mensal_direta: f64,
        v_base: f64,
        v_base_direta: f64,
        v_3m: f64,
        v_3m_direta: f64,
        v_12m: f64,
        v_12m_direta: f64,
        acel: bool,
        sazonal: bool,
        pronto_liq: f64,
        kits_pais: Vec<KitPaiConsumo>,
        sim_total: f64,
        sim_firme_fila: f64,
    ) {
        let acc = out_acc.entry(insumo_canon).or_default();
        acc.tem_vinculo = true;
        if ativo {
            acc.ativos += 1;
            acc.media_plan += v_mensal_exibicao * q_p_i;
            acc.media_base += v_base * q_p_i;
            acc.c3m += v_3m * q_p_i;
            acc.m12m += v_12m * q_p_i;
            if acel {
                acc.tem_acelerando = true;
            }
            if sazonal {
                acc.tem_sazonal = true;
            }
            acc.pronto_eq += pronto_liq * q_p_i;
        }
        acc.seen_prods.insert(prod_code.clone());
        acc.contribs.push(ProdutoInsumoConsumo {
            product_code: prod_code,
            description: prod_desc,
            qty_per_unit: q_p_i,
            venda_mensal_planejada: if ativo { v_mensal_direta } else { 0.0 },
            venda_diaria: if ativo { v_mensal_direta / 30.0 } else { 0.0 },
            venda_base_diaria: if ativo { v_base_direta / 30.0 } else { 0.0 },
            venda_12m_diaria: if ativo { v_12m_direta / 30.0 } else { 0.0 },
            venda_3m_diaria: if ativo { v_3m_direta / 30.0 } else { 0.0 },
            pronto_liquido: pronto_liq,
            kits_pais,
            sim_insumo: sim_total,
            sim_firme_ou_fila: sim_firme_fila,
            ativo_para_compra: ativo,
        });
    }

    let mut out_acc: HashMap<String, Acc> = HashMap::new();

    // 1) Produtos com fórmula própria (não bases, não kits que só têm composição)
    for (idx, p) in produtos.iter().enumerate() {
        if p.is_base {
            continue;
        }
        let Some(formula) = formula_do_produto(formulas, &p.codigo) else {
            continue;
        };
        let p_canon = canon(&p.codigo);
        let Some(mut nec_unit) =
            necessidades_por_unidade(formula, 1.0, &formulas.bases, BaseFonte::Explodir)
        else {
            continue;
        };
        for n in &nec_unit {
            let ic = canon(&n.codigo);
            if codigo_trocado(&formulas.trocas, &p_canon, &ic).is_some() {
                insumos_desviados_por_troca.insert(ic);
            }
        }
        nec_unit = aplicar_trocas(nec_unit, &p_canon, &formulas.trocas);

        let ativo_proprio = p.visivel && !p.saindo_de_linha;
        let (v_plan_propria, saz_p) = if ativo_proprio && !p.produzir_apenas_kit {
            venda_plan[idx]
        } else {
            (0.0, None)
        };
        let v_base_propria = if ativo_proprio && !p.produzir_apenas_kit {
            p.media_efetiva.max(0.0)
        } else {
            0.0
        };
        let v_3m_propria = if ativo_proprio && !p.produzir_apenas_kit {
            p.media_3m.max(0.0)
        } else {
            0.0
        };
        let v_12m_propria = if ativo_proprio && !p.produzir_apenas_kit {
            if p.media_12m > 0.0 { p.media_12m } else { p.media_efetiva.max(0.0) }
        } else {
            0.0
        };

        let kits_vec = comp_kits_pais.get(&idx);
        let kits_pais_tuples: Vec<KitPaiConsumo> = kits_vec
            .map(|ks| {
                ks.iter()
                    .map(|x| KitPaiConsumo {
                        venda_sazonal_diaria: x.0,
                        venda_base_diaria: x.3 / 30.0,
                        venda_12m_diaria: x.5 / 30.0,
                        venda_3m_diaria: x.4 / 30.0,
                        pronto_liquido: x.1,
                        qtd_no_kit: x.2,
                    })
                    .collect()
            })
            .unwrap_or_default();
        let via_kits_mensal: f64 = kits_vec
            .map(|ks| ks.iter().map(|x| (x.0 * 30.0) * x.2).sum())
            .unwrap_or(0.0);
        let via_kits_base: f64 = kits_vec
            .map(|ks| ks.iter().map(|x| x.3 * x.2).sum())
            .unwrap_or(0.0);
        let via_kits_3m: f64 = kits_vec
            .map(|ks| ks.iter().map(|x| x.4 * x.2).sum())
            .unwrap_or(0.0);
        let via_kits_12m: f64 = kits_vec
            .map(|ks| ks.iter().map(|x| x.5 * x.2).sum())
            .unwrap_or(0.0);
        let kits_acel = kits_vec.map_or(false, |ks| ks.iter().any(|x| x.6));

        let v_mensal_total = if ativo_proprio {
            v_plan_propria + via_kits_mensal
        } else {
            0.0
        };
        let v_base_total = if ativo_proprio {
            v_base_propria + via_kits_base
        } else {
            0.0
        };
        let v_3m_total = if ativo_proprio {
            v_3m_propria + via_kits_3m
        } else {
            0.0
        };
        let v_12m_total = if ativo_proprio {
            v_12m_propria + via_kits_12m
        } else {
            0.0
        };
        let acel = ativo_proprio && (p.tendencia_acelerando || kits_acel);
        let sazonal = ativo_proprio && saz_p.is_some();
        let pronto = p.pronto_liquido();

        for n in nec_unit {
            let ic = canon(&n.codigo);
            let q_p_i = n.quantidade;
            if q_p_i <= 0.0 {
                continue;
            }
            let (sim_tot, sim_ff) = sim_map
                .remove(&(p_canon.clone(), ic.clone()))
                .map(|(t, ff, _)| (t, ff))
                .unwrap_or((0.0, 0.0));

            registrar(
                &mut out_acc,
                ic,
                p_canon.clone(),
                p.descricao.clone(),
                q_p_i,
                ativo_proprio,
                v_mensal_total,
                v_plan_propria,
                v_base_total,
                v_base_propria,
                v_3m_total,
                v_3m_propria,
                v_12m_total,
                v_12m_propria,
                acel,
                sazonal,
                pronto,
                if ativo_proprio { kits_pais_tuples.clone() } else { Vec::new() },
                sim_tot,
                sim_ff,
            );
        }
    }

    // 2) Itens diretos de kits (ex.: caixas/berços de `kit_composicao` sem fórmula própria)
    for (k_idx, diretos) in itens_diretos_kit {
        let p = &produtos[k_idx];
        let k_canon = canon(&p.codigo);
        let k_ativo = p.visivel && !p.saindo_de_linha;
        let (k_plan, saz_k) = if k_ativo { venda_plan[k_idx] } else { (0.0, None) };
        let k_base = if k_ativo { p.media_efetiva.max(0.0) } else { 0.0 };
        let k_3m = if k_ativo { p.media_3m.max(0.0) } else { 0.0 };
        let k_12m = if k_ativo {
            if p.media_12m > 0.0 { p.media_12m } else { p.media_efetiva.max(0.0) }
        } else {
            0.0
        };
        let k_pronto = p.pronto_liquido();

        for d in diretos {
            let ic = canon(&d.codigo);
            let q_k_i = d.quantidade;
            if q_k_i <= 0.0 {
                continue;
            }
            let (sim_tot, sim_ff) = sim_map
                .remove(&(k_canon.clone(), ic.clone()))
                .map(|(t, ff, _)| (t, ff))
                .unwrap_or((0.0, 0.0));
            registrar(
                &mut out_acc,
                ic,
                k_canon.clone(),
                p.descricao.clone(),
                q_k_i,
                k_ativo,
                k_plan,
                k_plan,
                k_base,
                k_base,
                k_3m,
                k_3m,
                k_12m,
                k_12m,
                k_ativo && p.tendencia_acelerando,
                k_ativo && saz_k.is_some(),
                k_pronto,
                Vec::new(),
                sim_tot,
                sim_ff,
            );
        }
    }

    // 3) Insumos desviados por troca (guardam `tem_vinculo_formula = true` para nunca puxar baixa histórica do item substituído)
    for ic in insumos_desviados_por_troca {
        out_acc.entry(ic).or_default().tem_vinculo = true;
    }

    // 4) Eventuais contribuições residuais de simulação (ex.: ordem direta de base)
    for ((pk, ik), (sim_tot, sim_ff, pdesc)) in sim_map {
        let acc = out_acc.entry(ik).or_default();
        acc.tem_vinculo = true;
        if !acc.seen_prods.contains(&pk) {
            acc.seen_prods.insert(pk.clone());
            acc.contribs.push(ProdutoInsumoConsumo {
                product_code: pk,
                description: pdesc,
                qty_per_unit: 0.0,
                venda_mensal_planejada: 0.0,
                venda_diaria: 0.0,
                venda_base_diaria: 0.0,
                venda_12m_diaria: 0.0,
                venda_3m_diaria: 0.0,
                pronto_liquido: 0.0,
                kits_pais: Vec::new(),
                sim_insumo: sim_tot,
                sim_firme_ou_fila: sim_ff,
                ativo_para_compra: false,
            });
        } else if let Some(c) = acc.contribs.iter_mut().find(|c| c.product_code == pk) {
            c.sim_insumo += sim_tot;
            c.sim_firme_ou_fila += sim_ff;
        }
    }

    // Consolida tendência e sazonalidade em nível de insumo
    let mut res = HashMap::with_capacity(out_acc.len());
    for (ic, acc) in out_acc {
        let sazonal_alta_pct = if acc.tem_sazonal && acc.media_base > 0.0 && acc.media_plan >= acc.media_base * 1.05 {
            Some(((acc.media_plan / acc.media_base - 1.0) * 100.0).round())
        } else {
            None
        };
        let tendencia_alta_pct = if acc.tem_acelerando && acc.m12m > 0.0 && acc.c3m >= acc.m12m * 1.25 {
            Some(((acc.c3m / acc.m12m - 1.0) * 100.0).round())
        } else {
            None
        };
        res.insert(
            ic,
            DemandaInsumoDerivada {
                tem_vinculo_formula: acc.tem_vinculo,
                produtos_ativos_count: acc.ativos,
                media_derivada_mensal: acc.media_plan,
                media_base_sem_sazonal: acc.media_base,
                consumo_3m_derivado: acc.c3m,
                media_12m_derivado: acc.m12m,
                tendencia_alta_pct,
                sazonal_alta_pct,
                estoque_pronto_insumo_eq: acc.pronto_eq,
                contrib_produtos: acc.contribs,
            },
        );
    }

    res
}

fn consumo_derivado_em_dias_por(demanda: &DemandaInsumoDerivada, dias: f64, criterio: CriterioDemanda) -> f64 {
    demanda
        .contrib_produtos
        .iter()
        .map(|c| c.necessidade_venda_horizonte_por(dias, criterio))
        .sum()
}

/// Calcula recomendação, gatilho, duração real e adicional além da simulação conforme o `criterio`.
#[allow(clippy::too_many_arguments)]
pub fn calcular_recomendacao_derivada_por(
    demanda: &DemandaInsumoDerivada,
    disponivel_antes_sim: f64,
    sim_producao: f64,
    trigger_days: i32,
    target_days: i32,
    objetivo_tipo: &str,
    objetivo_valor: f64,
    std_dev_mensal: f64,
    criterio: CriterioDemanda,
) -> ResultadoRecomendacaoDerivada {
    let future_stock_forecast = disponivel_antes_sim - sim_producao;
    let d_target = target_days.max(0) as f64;
    let d_trigger = trigger_days.max(0) as f64;
    let media_mensal_ref = match criterio {
        CriterioDemanda::Sazonal => demanda.media_derivada_mensal,
        CriterioDemanda::VendaBase => demanda.media_base_sem_sazonal,
        CriterioDemanda::Venda12m => demanda.media_12m_derivado,
        CriterioDemanda::Ultimos3m => demanda.consumo_3m_derivado,
        CriterioDemanda::MediaConsumo => demanda.media_base_sem_sazonal,
    };

    let pct_mult = if objetivo_tipo == "porcentagem" {
        1.0 + objetivo_valor / 100.0
    } else {
        1.0
    };
    let seguranca_extra = match objetivo_tipo {
        "desvio_padrao" if media_mensal_ref > 0.0 => std_dev_mensal.max(0.0),
        "multiplicador" if media_mensal_ref > 0.0 => (objetivo_valor * std_dev_mensal).max(0.0),
        _ => 0.0,
    };

    let soma_alvo = |dias: f64, usar_sim_total: bool| -> f64 {
        let base: f64 = demanda
            .contrib_produtos
            .iter()
            .map(|c| {
                let venda_h = c.necessidade_venda_horizonte_por(dias, criterio) * pct_mult;
                let sim_h = if usar_sim_total { c.sim_insumo } else { c.sim_firme_ou_fila };
                sim_h.max(venda_h)
            })
            .sum();
        base + seguranca_extra
    };

    let alvo_horizonte = soma_alvo(d_target, true).max(sim_producao);
    let alvo_gatilho = soma_alvo(d_trigger, false);
    let adicional_alem_sim = (alvo_horizonte - sim_producao).max(0.0);

    // Duração real estimada por busca binária monotônica 0..=3650 dias.
    let estimated_duration_days = if media_mensal_ref <= 0.0 && sim_producao <= 0.0 {
        9999.0
    } else if future_stock_forecast < 0.0 && sim_producao > 0.0 {
        let ratio = (disponivel_antes_sim.max(0.0) / sim_producao).clamp(0.0, 1.0);
        let teto = (trigger_days - 1).max(0) as f64;
        (ratio * teto).floor()
    } else if media_mensal_ref <= 0.0 {
        9999.0
    } else if disponivel_antes_sim <= 0.0 && demanda.estoque_pronto_insumo_eq <= 0.0 {
        0.0
    } else if consumo_derivado_em_dias_por(demanda, 3650.0, criterio) <= disponivel_antes_sim {
        3650.0
    } else {
        let mut lo = 0_i32;
        let mut hi = 3650_i32;
        while lo < hi {
            let mid = lo + (hi - lo + 1) / 2;
            if consumo_derivado_em_dias_por(demanda, mid as f64, criterio) <= disponivel_antes_sim {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        lo as f64
    };

    let qtd_ate_objetivo = (alvo_horizonte - disponivel_antes_sim).max(0.0).round();

    let eh_critico = disponivel_antes_sim < alvo_gatilho || future_stock_forecast < 0.0;
    let eh_atencao = !eh_critico && disponivel_antes_sim < alvo_horizonte;

    let (urgency, recommended_qty) = if eh_critico {
        ("critical".to_string(), qtd_ate_objetivo)
    } else if eh_atencao {
        ("warning".to_string(), 0.0)
    } else {
        ("ok".to_string(), 0.0)
    };

    ResultadoRecomendacaoDerivada {
        recommended_qty,
        qtd_ate_objetivo,
        target_stock: alvo_horizonte,
        trigger_point: alvo_gatilho,
        adicional_alem_sim,
        estimated_duration_days,
        urgency,
    }
}

/// Passo C (padrão Sazonal): calcula recomendação, gatilho, duração real e adicional além da simulação.
pub fn calcular_recomendacao_derivada(
    demanda: &DemandaInsumoDerivada,
    disponivel_antes_sim: f64,
    sim_producao: f64,
    trigger_days: i32,
    target_days: i32,
    objetivo_tipo: &str,
    objetivo_valor: f64,
    std_dev_mensal: f64,
) -> ResultadoRecomendacaoDerivada {
    calcular_recomendacao_derivada_por(
        demanda,
        disponivel_antes_sim,
        sim_producao,
        trigger_days,
        target_days,
        objetivo_tipo,
        objetivo_valor,
        std_dev_mensal,
        CriterioDemanda::Sazonal,
    )
}

/// Carrega produtos calculados (via motor da Produção) e fórmulas + kits + trocas do banco.
pub async fn carregar_produtos_calc_e_formulas(
    pool: &PgPool,
) -> Result<(Vec<ProdutoDerivadoInput>, Formulas), String> {
    let db = crate::core::db::Db::new(pool.clone());
    let (products, stocks, fat_raw, configs, overrides, _faltas) =
        crate::modules::producao::calculo::fetch_calculation_data(&db)
            .await
            .map_err(|e| format!("Erro ao carregar cálculo de produtos: {e}"))?;

    let computed = crate::modules::producao::gerenciamento::calculations::calculate_products(
        &products,
        &stocks,
        &fat_raw,
        &configs,
        &overrides,
    );

    let codigos: Vec<String> = computed.iter().map(|c| c.codigo.clone()).collect();
    let formulas = carregar_formulas_previstas(pool, &codigos).await?;

    let mut inputs = Vec::with_capacity(computed.len());
    for c in computed {
        let mut hist = [0_i64; 12];
        if let Some(vals) = fat_raw
            .get(&c.codigo)
            .or_else(|| fat_raw.get(c.codigo.trim()))
            .or_else(|| fat_raw.get(&c.codigo.replace('.', "").trim().to_lowercase()))
        {
            for (i, v) in vals.iter().take(12).enumerate() {
                hist[i] = *v;
            }
        }
        let data_cad = c
            .data_cadastro
            .as_deref()
            .and_then(|s| s.get(..10))
            .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());
        let is_base = e_base(
            c.tipo.as_deref(),
            c.categoria_produto.as_deref().unwrap_or(""),
            c.status_produto.as_deref().unwrap_or(""),
        );
        inputs.push(ProdutoDerivadoInput {
            codigo: c.codigo,
            descricao: c.descricao,
            visivel: c.visivel != Some(0),
            saindo_de_linha: c.status_produto.as_deref() == Some("saindo_de_linha"),
            is_base,
            produzir_apenas_kit: c.produzir_apenas_kit == Some(1),
            media_efetiva: c.media_vendas,
            media_12m: c.media_12m,
            media_3m: c.media_3m,
            tendencia_acelerando: c.tendencia_status == "acelerando",
            media_manual: c.media_manual,
            meses_ativos: c.meses_ativos,
            data_cadastro: data_cad,
            historico_faturamento: hist,
            estoque_atual: (c.estoque.max(0)) as f64,
            producao_lotes_abertos: (c.producao.max(0)) as f64,
            pedidos_venda_abertos: (c.pedidos_aberto.max(0)) as f64,
        });
    }

    Ok((inputs, formulas))
}

/// Carrega e calcula a demanda derivada indexada pelo código canônico de cada insumo.
pub async fn carregar_demanda_derivada_para_insumos(
    pool: &PgPool,
    sim_contribs: &[SimProducaoContribution],
    target_days: i32,
) -> HashMap<String, DemandaInsumoDerivada> {
    let Ok((produtos, formulas)) = carregar_produtos_calc_e_formulas(pool).await else {
        return HashMap::new();
    };
    explodir_formulas_para_produtos(&formulas, &produtos, hoje_brasil(), target_days, sim_contribs)
}

/// Resumo histórico de saídas/vendas dos produtos vinculados a um insumo para a aba Consumo.
#[derive(Debug, Clone, Default)]
pub struct ResumoVendasProdutosInsumo {
    pub yoy: Vec<crate::models::ProductSalesYoYItem>,
    pub monthly_units: Vec<crate::models::MonthlyConsumptionItem>,
    pub monthly_equiv: Vec<crate::models::MonthlyConsumptionItem>,
    pub by_year: Vec<crate::models::ProductSalesBreakdownItem>,
}

#[derive(Debug, Clone)]
struct SkuInsumoFator {
    display_code: String,
    description: String,
    qty_per_unit: f64,
    units_per_sale: f64,
}

fn registrar_variantes_codigo(
    variants_set: &mut HashSet<String>,
    lookup: &mut HashMap<String, SkuInsumoFator>,
    code: &str,
    fator: SkuInsumoFator,
) {
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return;
    }
    let c = canon(trimmed);
    let sem_zero = c.trim_start_matches('0').to_string();
    let com_zero = if sem_zero.is_empty() {
        c.clone()
    } else {
        format!("0{sem_zero}")
    };
    for v in [trimmed.to_string(), c.clone(), sem_zero.clone(), com_zero] {
        if !v.is_empty() {
            variants_set.insert(v);
        }
    }
    lookup.entry(c).or_insert_with(|| fator.clone());
    if !sem_zero.is_empty() {
        lookup.entry(sem_zero).or_insert(fator);
    }
}

/// Carrega produtos vinculados + histórico mensal/anual real de saídas/vendas (ERP + e-commerce deduplicado)
/// usando uma única carga de produtos/fórmulas.
pub async fn detalhes_produtos_do_insumo(
    pool: &PgPool,
    ingredient_code: &str,
) -> (Vec<ProdutoVinculadoInsumo>, ResumoVendasProdutosInsumo) {
    let target = canon(ingredient_code);
    let Ok((produtos, formulas)) = carregar_produtos_calc_e_formulas(pool).await else {
        return (Vec::new(), ResumoVendasProdutosInsumo::default());
    };
    let map = explodir_formulas_para_produtos(&formulas, &produtos, hoje_brasil(), 90, &[]);

    let vinculados: Vec<ProdutoVinculadoInsumo> = if let Some(dem) = map.get(&target) {
        let mut lista: Vec<ProdutoVinculadoInsumo> = dem
            .contrib_produtos
            .iter()
            .filter(|c| c.qty_per_unit > 0.0)
            .map(|c| {
                let via_kits: f64 = c.kits_pais.iter().map(|k| (k.venda_sazonal_diaria * 30.0) * k.qtd_no_kit).sum();
                ProdutoVinculadoInsumo {
                    product_code: c.product_code.clone(),
                    description: c.description.clone(),
                    quantity: c.qty_per_unit,
                    media_vendas: ((c.venda_mensal_planejada + via_kits) * 100.0).round() / 100.0,
                    estoque_pronto: c.pronto_liquido.round(),
                }
            })
            .collect();
        lista.sort_by(|a, b| {
            b.media_vendas
                .partial_cmp(&a.media_vendas)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.product_code.cmp(&b.product_code))
        });
        lista
    } else {
        Vec::new()
    };

    // Mapa SKU vendável -> fator de unidades de produto e equivalente do insumo
    let mut variants_set: HashSet<String> = HashSet::new();
    let mut sku_lookup: HashMap<String, SkuInsumoFator> = HashMap::new();
    let mut comp_qty_no_insumo: HashMap<String, f64> = HashMap::new();

    for p in &produtos {
        if p.is_base {
            continue;
        }
        let Some(formula) = formula_do_produto(&formulas, &p.codigo) else {
            continue;
        };
        let Some(mut nec_unit) =
            necessidades_por_unidade(formula, 1.0, &formulas.bases, BaseFonte::Explodir)
        else {
            continue;
        };
        let p_canon = canon(&p.codigo);
        nec_unit = aplicar_trocas(nec_unit, &p_canon, &formulas.trocas);
        let q_i: f64 = nec_unit
            .iter()
            .filter(|n| canon(&n.codigo) == target)
            .map(|n| n.quantidade)
            .sum();
        if q_i > 0.0 {
            comp_qty_no_insumo.insert(p_canon.clone(), q_i);
            registrar_variantes_codigo(
                &mut variants_set,
                &mut sku_lookup,
                &p.codigo,
                SkuInsumoFator {
                    display_code: p_canon,
                    description: p.descricao.clone(),
                    qty_per_unit: q_i,
                    units_per_sale: 1.0,
                },
            );
        }
    }

    for p in &produtos {
        if p.is_base {
            continue;
        }
        let Some(comps) = kit_do_produto(&formulas, &p.codigo) else {
            continue;
        };
        let k_canon = canon(&p.codigo);
        let mut q_kit_insumo = 0.0;
        let mut un_kit_comp = 0.0;
        let mut diretos = Vec::new();
        for (comp_raw, q_no_kit) in comps {
            if *q_no_kit <= 0.0 {
                continue;
            }
            let comp_c = canon(comp_raw);
            if let Some(&q_comp) = comp_qty_no_insumo.get(&comp_c) {
                q_kit_insumo += q_comp * (*q_no_kit);
                un_kit_comp += *q_no_kit;
            } else if formula_do_produto(&formulas, &comp_c).is_none() {
                let ja_na_formula = comps.iter().any(|(outro, _)| {
                    formula_do_produto(&formulas, outro)
                        .map_or(false, |f| f.iter().any(|l| canon(&l.codigo) == comp_c))
                });
                if !ja_na_formula {
                    diretos.push(Necessidade {
                        codigo: comp_c,
                        descricao: String::new(),
                        unidade: None,
                        quantidade: *q_no_kit,
                    });
                }
            }
        }
        if !diretos.is_empty() {
            let com_trocas = aplicar_trocas(diretos, &k_canon, &formulas.trocas);
            q_kit_insumo += com_trocas
                .iter()
                .filter(|n| canon(&n.codigo) == target)
                .map(|n| n.quantidade)
                .sum::<f64>();
        }
        if q_kit_insumo > 0.0 {
            registrar_variantes_codigo(
                &mut variants_set,
                &mut sku_lookup,
                &p.codigo,
                SkuInsumoFator {
                    display_code: k_canon,
                    description: p.descricao.clone(),
                    qty_per_unit: q_kit_insumo,
                    units_per_sale: if un_kit_comp > 0.0 { un_kit_comp } else { 1.0 },
                },
            );
        }
    }

    // Fallback direto para formulações sem produto carregado
    if sku_lookup.is_empty() {
        if let Ok(rows) = sqlx::query(
            "SELECT f.product_code, COALESCE(p.descricao, f.product_code), SUM(f.quantity)::float8
             FROM formulations f
             LEFT JOIN produtos p ON (
                 f.product_code = p.codigo OR
                 (f.product_code LIKE '0%' AND SUBSTR(f.product_code, 2) = p.codigo) OR
                 (p.codigo LIKE '0%' AND f.product_code = SUBSTR(p.codigo, 2))
             )
             WHERE f.ingredient_code = $1
             GROUP BY f.product_code, COALESCE(p.descricao, f.product_code)",
        )
        .bind(ingredient_code)
        .fetch_all(pool)
        .await
        {
            for r in rows {
                use sqlx::Row;
                let pc: String = r.get(0);
                let desc: String = r.get(1);
                let q: f64 = r.get(2);
                if q > 0.0 {
                    registrar_variantes_codigo(
                        &mut variants_set,
                        &mut sku_lookup,
                        &pc,
                        SkuInsumoFator {
                            display_code: canon(&pc),
                            description: desc,
                            qty_per_unit: q,
                            units_per_sale: 1.0,
                        },
                    );
                }
            }
        }
    }

    if variants_set.is_empty() {
        return (vinculados, ResumoVendasProdutosInsumo::default());
    }

    let variants_vec: Vec<String> = variants_set.into_iter().collect();
    let mut mov_rows: Vec<(String, String, f64)> = Vec::new();

    if let Ok(rows) = sqlx::query(
        "SELECT TRIM(item_code), to_char(date::date, 'YYYY-MM'), COALESCE(SUM(quantity), 0)::float8
         FROM stock_movements
         WHERE item_type = 'produto' AND movement_type = 'saida'
           AND date::date <= CURRENT_DATE
           AND TRIM(item_code) = ANY($1)
         GROUP BY TRIM(item_code), to_char(date::date, 'YYYY-MM')",
    )
    .bind(&variants_vec)
    .fetch_all(pool)
    .await
    {
        use sqlx::Row;
        for r in rows {
            mov_rows.push((r.get(0), r.get(1), r.get(2)));
        }
    }

    if let Ok(rows) = sqlx::query(
        "WITH itens_explodidos AS (
            SELECT
                CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END AS codigo_nexus,
                CASE WHEN it.eh_kit THEN it.quantidade * k.quantidade ELSE it.quantidade END AS qtd,
                to_char(p.data_pedido, 'YYYY-MM') AS ym
            FROM ecommerce_pedido_itens it
            JOIN ecommerce_pedidos p ON p.tiny_pedido_id = it.tiny_pedido_id
            LEFT JOIN ecommerce_sku_map_kits k ON it.eh_kit AND k.sku_tiny = it.sku_tiny
            WHERE p.situacao_grupo = 'faturado'
              AND p.dedup_dgi_nf = FALSE
              AND p.data_pedido <= CURRENT_DATE
              AND it.status_mapeamento IN ('mapeado', 'kit_mapeado', 'duplicado')
              AND (CASE WHEN it.eh_kit THEN k.codigo_nexus ELSE it.codigo_nexus END) IS NOT NULL
        )
        SELECT TRIM(codigo_nexus), ym, COALESCE(SUM(qtd), 0)::float8
        FROM itens_explodidos
        WHERE TRIM(codigo_nexus) = ANY($1)
        GROUP BY TRIM(codigo_nexus), ym",
    )
    .bind(&variants_vec)
    .fetch_all(pool)
    .await
    {
        use sqlx::Row;
        for r in rows {
            mov_rows.push((r.get(0), r.get(1), r.get(2)));
        }
    }

    let mut monthly_units_map: HashMap<String, f64> = HashMap::new();
    let mut monthly_equiv_map: HashMap<String, f64> = HashMap::new();
    let mut yoy_map: HashMap<i32, (f64, f64)> = HashMap::new();
    let mut by_year_map: HashMap<(i32, String), (String, f64, f64, f64, HashSet<String>)> = HashMap::new();

    for (raw_code, ym, qty_raw) in mov_rows {
        if qty_raw <= 0.0 || ym.len() < 7 {
            continue;
        }
        let Ok(yr) = ym[..4].parse::<i32>() else {
            continue;
        };
        let c = canon(&raw_code);
        let sem_zero = c.trim_start_matches('0');
        let Some(fator) = sku_lookup.get(&c).or_else(|| sku_lookup.get(sem_zero)) else {
            continue;
        };
        let units = qty_raw * fator.units_per_sale;
        let equiv = qty_raw * fator.qty_per_unit;

        *monthly_units_map.entry(ym.clone()).or_insert(0.0) += units;
        *monthly_equiv_map.entry(ym.clone()).or_insert(0.0) += equiv;

        let yoy_entry = yoy_map.entry(yr).or_insert((0.0, 0.0));
        yoy_entry.0 += units;
        yoy_entry.1 += equiv;

        let prod_entry = by_year_map
            .entry((yr, fator.display_code.clone()))
            .or_insert_with(|| (fator.description.clone(), fator.qty_per_unit, 0.0, 0.0, HashSet::new()));
        prod_entry.2 += units;
        prod_entry.3 += equiv;
        prod_entry.4.insert(ym);
    }

    let hoje = hoje_brasil();
    let current_year = hoje.year();
    let months_current_year = hoje.month().max(1) as f64;

    let mut yoy: Vec<crate::models::ProductSalesYoYItem> = yoy_map
        .into_iter()
        .map(|(year, (tot_p, tot_e))| {
            let div = if year == current_year { months_current_year } else { 12.0 };
            crate::models::ProductSalesYoYItem {
                year,
                total_products_qty: (tot_p * 100.0).round() / 100.0,
                monthly_avg_products: ((tot_p / div) * 100.0).round() / 100.0,
                total_equiv_qty: (tot_e * 100.0).round() / 100.0,
                monthly_avg_equiv: ((tot_e / div) * 100.0).round() / 100.0,
            }
        })
        .collect();
    yoy.sort_by(|a, b| b.year.cmp(&a.year));

    let mut monthly_units: Vec<crate::models::MonthlyConsumptionItem> = monthly_units_map
        .into_iter()
        .map(|(month, qty)| crate::models::MonthlyConsumptionItem {
            month,
            qty: (qty * 100.0).round() / 100.0,
        })
        .collect();
    monthly_units.sort_by(|a, b| a.month.cmp(&b.month));

    let mut monthly_equiv: Vec<crate::models::MonthlyConsumptionItem> = monthly_equiv_map
        .into_iter()
        .map(|(month, qty)| crate::models::MonthlyConsumptionItem {
            month,
            qty: (qty * 100.0).round() / 100.0,
        })
        .collect();
    monthly_equiv.sort_by(|a, b| a.month.cmp(&b.month));

    let mut by_year: Vec<crate::models::ProductSalesBreakdownItem> = by_year_map
        .into_iter()
        .map(|((year, product_code), (description, qty_per_unit, sold_qty, equiv_qty, months))| {
            let active_months = if year == current_year {
                hoje.month().max(1) as i32
            } else {
                months.len().max(1) as i32
            };
            crate::models::ProductSalesBreakdownItem {
                year,
                product_code,
                description,
                qty_per_unit,
                sold_qty: (sold_qty * 100.0).round() / 100.0,
                equiv_qty: (equiv_qty * 100.0).round() / 100.0,
                active_months,
            }
        })
        .collect();
    by_year.sort_by(|a, b| {
        b.year
            .cmp(&a.year)
            .then_with(|| {
                b.equiv_qty
                    .partial_cmp(&a.equiv_qty)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.product_code.cmp(&b.product_code))
    });

    (
        vinculados,
        ResumoVendasProdutosInsumo {
            yoy,
            monthly_units,
            monthly_equiv,
            by_year,
        },
    )
}

/// Produtos vinculados a um insumo (diretos, via base explodida, via kit ou via troca) com `Venda/mês` e `Estoque Pronto`.
pub async fn listar_produtos_vinculados_ao_insumo(
    pool: &PgPool,
    ingredient_code: &str,
) -> Vec<ProdutoVinculadoInsumo> {
    let target = canon(ingredient_code);
    let Ok((produtos, formulas)) = carregar_produtos_calc_e_formulas(pool).await else {
        return Vec::new();
    };
    let map = explodir_formulas_para_produtos(&formulas, &produtos, hoje_brasil(), 90, &[]);
    let Some(dem) = map.get(&target) else {
        return Vec::new();
    };

    // Indexa totais dos kits para compor a venda exibida quando `produzir_apenas_kit`
    let mut lista: Vec<ProdutoVinculadoInsumo> = dem
        .contrib_produtos
        .iter()
        .filter(|c| c.qty_per_unit > 0.0)
        .map(|c| {
            let via_kits: f64 = c.kits_pais.iter().map(|k| (k.venda_sazonal_diaria * 30.0) * k.qtd_no_kit).sum();
            ProdutoVinculadoInsumo {
                product_code: c.product_code.clone(),
                description: c.description.clone(),
                quantity: c.qty_per_unit,
                media_vendas: ((c.venda_mensal_planejada + via_kits) * 100.0).round() / 100.0,
                estoque_pronto: c.pronto_liquido.round(),
            }
        })
        .collect();

    lista.sort_by(|a, b| {
        b.media_vendas
            .partial_cmp(&a.media_vendas)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.product_code.cmp(&b.product_code))
    });
    lista
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::producao::cobertura::calc::{LinhaFormula, Troca};

    fn formulas_com(
        por_produto: Vec<(&str, Vec<(&str, f64)>)>,
        bases: Vec<(&str, Vec<(&str, f64)>)>,
        kits: Vec<(&str, Vec<(&str, f64)>)>,
        trocas: Vec<Troca>,
    ) -> Formulas {
        let map_l = |itens: Vec<(&str, f64)>| -> Vec<LinhaFormula> {
            itens
                .into_iter()
                .map(|(codigo, quantidade)| LinhaFormula {
                    codigo: codigo.to_string(),
                    descricao: String::new(),
                    unidade: Some("UN".to_string()),
                    quantidade,
                })
                .collect()
        };
        Formulas {
            por_produto: por_produto.into_iter().map(|(k, v)| (k.to_string(), map_l(v))).collect(),
            bases: bases.into_iter().map(|(k, v)| (k.to_string(), map_l(v))).collect(),
            itens: HashMap::new(),
            trocas,
            kits: kits
                .into_iter()
                .map(|(k, v)| (k.to_string(), v.into_iter().map(|(c, q)| (c.to_string(), q)).collect()))
                .collect(),
        }
    }

    fn prod(code: &str, venda: f64, estoque: f64) -> ProdutoDerivadoInput {
        ProdutoDerivadoInput {
            codigo: code.to_string(),
            descricao: format!("Prod {code}"),
            visivel: true,
            saindo_de_linha: false,
            is_base: false,
            produzir_apenas_kit: false,
            media_efetiva: venda,
            media_12m: venda,
            media_3m: venda,
            tendencia_acelerando: false,
            media_manual: None,
            meses_ativos: 12,
            data_cadastro: None,
            historico_faturamento: [venda.round() as i64; 12],
            estoque_atual: estoque,
            producao_lotes_abertos: 0.0,
            pedidos_venda_abertos: 0.0,
        }
    }

    fn sim(produto: &str, insumo: &str, qtd: f64) -> SimProducaoContribution {
        SimProducaoContribution {
            ingredient_code: insumo.to_string(),
            product_code: produto.to_string(),
            product_desc: format!("Prod {produto}"),
            status: "critico".to_string(),
            status_label: "Produzir Urgente".to_string(),
            camada: "fila_automatica".to_string(),
            firme: false,
            dia: None,
            unidade_producao: "un".to_string(),
            origem_idx: 0,
            production_qty: qtd,
            qty_per_unit: 1.0,
            insumo_qty: qtd,
            trocado_de: None,
        }
    }

    /// Caso A: Zero dupla contagem — Produto zerado, venda 1.000/mês, simulação 2.000 un,
    /// horizonte 90d (3.000 un), 0 potes vazios -> recomenda 3.000 (nunca 5.000).
    #[test]
    fn caso_a_zero_dupla_contagem() {
        let f = formulas_com(vec![("P1", vec![("POTE", 1.0)])], vec![], vec![], vec![]);
        let p = vec![prod("P1", 1000.0, 0.0)];
        let s = vec![sim("P1", "POTE", 2000.0)];
        let hoje = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();

        let map = explodir_formulas_para_produtos(&f, &p, hoje, 90, &s);
        let d = &map["POTE"];
        let r = calcular_recomendacao_derivada(d, 0.0, 2000.0, 30, 90, "padrao", 0.0, 0.0);

        assert!((r.recommended_qty - 3000.0).abs() < 1e-6);
        assert!((r.adicional_alem_sim - 1000.0).abs() < 1e-6);
        assert_eq!(r.urgency, "critical");
    }

    /// Caso B: Objetivo de linha maior que target_days — Produto zerado, venda 1.000/mês,
    /// simulação 4.000 un (objetivo 4m da linha), horizonte 90d -> recomenda 4.000.
    #[test]
    fn caso_b_objetivo_linha_maior_que_target_days() {
        let f = formulas_com(vec![("P1", vec![("POTE", 1.0)])], vec![], vec![], vec![]);
        let p = vec![prod("P1", 1000.0, 0.0)];
        let s = vec![sim("P1", "POTE", 4000.0)];
        let hoje = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();

        let map = explodir_formulas_para_produtos(&f, &p, hoje, 90, &s);
        let d = &map["POTE"];
        let r = calcular_recomendacao_derivada(d, 0.0, 4000.0, 30, 90, "padrao", 0.0, 0.0);

        assert!((r.recommended_qty - 4000.0).abs() < 1e-6);
        assert!((r.adicional_alem_sim - 0.0).abs() < 1e-6);
        assert_eq!(r.urgency, "critical");
    }

    /// Caso C: Prateleira cheia — Produto com 3.500 un prontas, venda 1.000/mês,
    /// sim = 0, 0 potes vazios, horizonte 90d -> recomenda 0 (`ok`).
    #[test]
    fn caso_c_prateleira_cheia() {
        let f = formulas_com(vec![("P1", vec![("POTE", 1.0)])], vec![], vec![], vec![]);
        let p = vec![prod("P1", 1000.0, 3500.0)];
        let hoje = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();

        let map = explodir_formulas_para_produtos(&f, &p, hoje, 90, &[]);
        let d = &map["POTE"];
        let r = calcular_recomendacao_derivada(d, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0);

        assert!((r.recommended_qty - 0.0).abs() < 1e-6);
        assert!((r.qtd_ate_objetivo - 0.0).abs() < 1e-6);
        assert_eq!(r.urgency, "ok");
    }

    /// Caso E: Insumo compartilhado — Pote usado por Produto A (5.000 prontos, venda 1.000/mês)
    /// e Produto B (0 prontos, venda 1.000/mês, sim = 2.000), horizonte 90d -> recomenda 3.000.
    #[test]
    fn caso_e_insumo_compartilhado() {
        let f = formulas_com(
            vec![("PA", vec![("POTE", 1.0)]), ("PB", vec![("POTE", 1.0)])],
            vec![],
            vec![],
            vec![],
        );
        let p = vec![prod("PA", 1000.0, 5000.0), prod("PB", 1000.0, 0.0)];
        let s = vec![sim("PB", "POTE", 2000.0)];
        let hoje = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();

        let map = explodir_formulas_para_produtos(&f, &p, hoje, 90, &s);
        let d = &map["POTE"];
        let r = calcular_recomendacao_derivada(d, 0.0, 2000.0, 30, 90, "padrao", 0.0, 0.0);

        assert!((r.recommended_qty - 3000.0).abs() < 1e-6);
        assert_eq!(r.urgency, "critical");
    }

    /// Caso 5: Produto suspenso / saindo de linha — Rótulo exclusivo tem demanda futura 0 e recomendação 0.
    #[test]
    fn produto_suspenso_ou_saindo_de_linha_zera_demanda() {
        let f = formulas_com(
            vec![("P_SAINDO", vec![("ROTULO_S", 1.0)]), ("P_SUSP", vec![("ROTULO_D", 1.0)])],
            vec![],
            vec![],
            vec![],
        );
        let mut p_saindo = prod("P_SAINDO", 800.0, 0.0);
        p_saindo.saindo_de_linha = true;
        let mut p_susp = prod("P_SUSP", 500.0, 0.0);
        p_susp.visivel = false;
        let hoje = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();

        let map = explodir_formulas_para_produtos(&f, &[p_saindo, p_susp], hoje, 90, &[]);

        for ic in ["ROTULO_S", "ROTULO_D"] {
            let d = &map[ic];
            assert!(d.tem_vinculo_formula, "tem vínculo em fórmula para não cair no fallback histórico");
            assert_eq!(d.produtos_ativos_count, 0);
            assert!((d.media_derivada_mensal - 0.0).abs() < 1e-9);
            let r = calcular_recomendacao_derivada(d, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0);
            assert!((r.recommended_qty - 0.0).abs() < 1e-9);
            assert_eq!(r.estimated_duration_days, 9999.0);
        }
    }

    /// Caso 6: Sazonalidade >= +25% nos próximos meses eleva projeção com selo Sazonal,
    /// e troca ativa transfere a demanda para o insumo substituto.
    #[test]
    fn sazonalidade_e_troca_de_insumo() {
        let trocas = vec![Troca {
            de: "FRASCO_ANTIGO".into(),
            para: "FRASCO_NOVO".into(),
            produto: None,
        }];
        let f = formulas_com(vec![("P1", vec![("FRASCO_ANTIGO", 1.0)])], vec![], vec![], trocas);

        // Em 2026-10 (outubro): janela de 90d = out(9), nov(10), dez(11) = 180/mês vs média base 100/mês (+80% >= +25%)
        let hoje = NaiveDate::from_ymd_opt(2026, 10, 5).unwrap();
        let mut p = prod("P1", 100.0, 0.0);
        p.historico_faturamento = [60, 60, 60, 60, 60, 60, 60, 60, 60, 180, 180, 180];

        let map = explodir_formulas_para_produtos(&f, &[p], hoje, 90, &[]);

        // Antigo recebe 0 e mantém vínculo para não recomendar compra via histórico
        let antigo = &map["FRASCO_ANTIGO"];
        assert!(antigo.tem_vinculo_formula);
        assert!((antigo.media_derivada_mensal - 0.0).abs() < 1e-9);

        // Novo recebe 0.55*100 + 0.45*180 = 136/mês (+36%)
        let novo = &map["FRASCO_NOVO"];
        assert!((novo.media_derivada_mensal - 136.0).abs() < 1e-6);
        assert_eq!(novo.sazonal_alta_pct, Some(36.0));
        let r = calcular_recomendacao_derivada(novo, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0);
        assert!((r.recommended_qty - 408.0).abs() < 1e-6);
    }

    /// Garante ausência de dupla contagem em kits (`produzir_apenas_kit` e misto).
    #[test]
    fn kit_nao_duplica_demanda_entre_kit_e_componente() {
        let f = formulas_com(
            vec![("COMP_MISTO", vec![("POTE", 1.0)]), ("COMP_KIT", vec![("TAMPA", 1.0)])],
            vec![],
            vec![("KIT1", vec![("COMP_MISTO", 1.0), ("COMP_KIT", 2.0), ("CAIXA", 1.0)])],
            vec![],
        );
        let mut comp_misto = prod("COMP_MISTO", 200.0, 0.0);
        comp_misto.produzir_apenas_kit = false;
        let mut comp_kit = prod("COMP_KIT", 999.0, 0.0); // venda própria ignorada quando produzir_apenas_kit
        comp_kit.produzir_apenas_kit = true;
        let kit = prod("KIT1", 100.0, 20.0);

        let hoje = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();
        let map = explodir_formulas_para_produtos(&f, &[comp_misto, comp_kit, kit], hoje, 90, &[]);

        // CAIXA (exclusiva do kit): 100/mês * 90d = 300 - 20 prontos = 280
        let r_caixa = calcular_recomendacao_derivada(&map["CAIXA"], 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0);
        assert!((r_caixa.recommended_qty - 280.0).abs() < 1e-6);

        // POTE (misto: 200/mês direto + 100/mês kit = 300/mês -> 600 + (300 - 20) = 880 em 90d)
        let r_pote = calcular_recomendacao_derivada(&map["POTE"], 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0);
        assert!((r_pote.recommended_qty - 880.0).abs() < 1e-6);

        // TAMPA (apenas kit: ignora 999 próprio, conta só 2 * (300 - 20) = 560)
        let r_tampa = calcular_recomendacao_derivada(&map["TAMPA"], 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0);
        assert!((r_tampa.recommended_qty - 560.0).abs() < 1e-6);
    }

    /// Garante que alternar entre Sazonal, VendaBase, Venda12m e Ultimos3m calcula recomendações distintas e consistentes.
    #[test]
    fn criterios_alternativos_calculam_sem_sazonal_e_por_janela() {
        let f = formulas_com(vec![("P1", vec![("INS1", 1.0)])], vec![], vec![], vec![]);
        let hoje = NaiveDate::from_ymd_opt(2026, 10, 5).unwrap();
        let mut p = prod("P1", 100.0, 0.0);
        p.media_12m = 80.0;
        p.media_3m = 120.0;
        p.historico_faturamento = [60, 60, 60, 60, 60, 60, 60, 60, 60, 180, 180, 180];

        let map = explodir_formulas_para_produtos(&f, &[p], hoje, 90, &[]);
        let d = &map["INS1"];

        let r_saz = calcular_recomendacao_derivada_por(d, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0, CriterioDemanda::Sazonal);
        let r_base = calcular_recomendacao_derivada_por(d, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0, CriterioDemanda::VendaBase);
        let r_12m = calcular_recomendacao_derivada_por(d, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0, CriterioDemanda::Venda12m);
        let r_3m = calcular_recomendacao_derivada_por(d, 0.0, 0.0, 30, 90, "padrao", 0.0, 0.0, CriterioDemanda::Ultimos3m);

        assert!((r_saz.recommended_qty - 408.0).abs() < 1e-6);
        assert!((r_base.recommended_qty - 300.0).abs() < 1e-6);
        assert!((r_12m.recommended_qty - 240.0).abs() < 1e-6);
        assert!((r_3m.recommended_qty - 360.0).abs() < 1e-6);
    }
}
