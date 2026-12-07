//! Motor puro de Ciclo de Vida e Tendências de Demanda (Etapa P1a).
//!
//! - Ordena corretamente a série circular `historico_faturamento` (meses 1..=12)
//!   em relação a `hoje` (`M-12` até `M-1`), evitando erro clássico de `fat[9..12]`.
//! - Corrige divisor de produtos jovens (`< 12` meses desde `data_cadastro`).
//! - Classifica `acelerando`, `reprimido_por_falta`, `caindo_com_estoque` ou `estavel`.
//! - Tudo determinístico e testado em memória (zero dependência de I/O ou IA).

use chrono::{Datelike, NaiveDate};

pub const STATUS_ACELERANDO: &str = "acelerando";
pub const STATUS_ESTAVEL: &str = "estavel";
pub const STATUS_CAINDO_COM_ESTOQUE: &str = "caindo_com_estoque";
pub const STATUS_REPRIMIDO_POR_FALTA: &str = "reprimido_por_falta";

pub const TETO_PADRAO_MULT: f64 = 2.5;

#[derive(Debug, Clone)]
pub struct TendenciaInput<'a> {
    /// Array de 12 posições de `historico_faturamento` indexado por `(mes - 1)` (0 = Jan .. 11 = Dez).
    pub fat_raw_12m: &'a [i64],
    /// Soma de vendas nos últimos 30 dias corridos (B2B + E-commerce).
    pub vendas_30d_correntes: i64,
    /// Data de início de vida do SKU no ERP/Hub.
    pub data_cadastro: Option<NaiveDate>,
    /// Data de referência (`hoje_brasil()`).
    pub hoje: NaiveDate,
    pub estoque_atual: i64,
    pub pedidos_aberto: i64,
    /// Houve registro recente de falta (`snap_estoque <= 0` nos últimos 90 dias).
    pub ruptura_recente: bool,
    /// Média legada de `produtos.media_levantamento`, usada como fallback quando `fat_raw_12m` estiver todo zerado.
    pub media_levantamento_legada: f64,
    /// Sobrescrita manual do operador (`overrides_produtos.media_manual`).
    pub media_manual: Option<f64>,
    /// Chave `pcp_tendencia_ativa`.
    pub tendencia_ativa: bool,
    /// Chave `pcp_tendencia_teto_mult` (default 2.5).
    pub teto_mult: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TendenciaResultado {
    pub meses_ativos: u8,
    pub media_12m: f64,
    pub media_3m: f64,
    pub media_vida: f64,
    pub vendas_30d: i64,
    pub tendencia_status: &'static str,
    pub tendencia_pct: f64,
    /// Média mensal efetiva para cálculo de cobertura e `producao_prevista`.
    pub demanda_efetiva: f64,
    /// Série cronológica ordenada `M-12..=M-1` (do mais antigo ao mês passado).
    pub serie_ordenada: [i64; 12],
}

/// Índice no array 0..=11 (Jan=0..Dez=11) correspondente a `meses_atras` (`1` = `M-1`, `12` = `M-12`)
/// dado o número do mês calendário atual (`1..=12`).
pub fn indice_mes_fechado(mes_atual: u32, meses_atras: u8) -> usize {
    let m = mes_atual.clamp(1, 12) as i32;
    let back = (meses_atras.clamp(1, 12)) as i32;
    ((m - 1 - back).rem_euclid(12)) as usize
}

/// Ordena `fat_raw[0..12]` (0=Jan..11=Dez) em série cronológica `[M-12, ..., M-3, M-2, M-1]`.
pub fn ordenar_serie_12m(fat_raw: &[i64], mes_atual: u32) -> [i64; 12] {
    let mut serie = [0_i64; 12];
    let m = mes_atual.clamp(1, 12) as i32;
    for (k, slot) in serie.iter_mut().enumerate() {
        let idx = ((m - 12 + k as i32 - 1).rem_euclid(12)) as usize;
        *slot = fat_raw.get(idx).copied().unwrap_or(0).max(0);
    }
    serie
}

/// Meses fechados de vida entre `data_cadastro` e `hoje`, limitado em `1..=12`.
pub fn meses_fechados_desde(data_cadastro: NaiveDate, hoje: NaiveDate) -> u8 {
    let diff = (hoje.year() - data_cadastro.year()) * 12
        + (hoje.month() as i32 - data_cadastro.month() as i32);
    diff.clamp(1, 12) as u8
}

/// Soma os últimos `n` elementos da série ordenada (`M-n..=M-1`).
pub fn soma_ultimos_n(serie: &[i64; 12], n: u8) -> i64 {
    let take = (n.clamp(1, 12)) as usize;
    serie[12 - take..12].iter().sum()
}

pub fn avaliar_tendencia(input: &TendenciaInput<'_>) -> TendenciaResultado {
    let mes_atual = input.hoje.month();
    let serie = ordenar_serie_12m(input.fat_raw_12m, mes_atual);
    let soma_12m: i64 = serie.iter().sum();

    let meses_vida = input
        .data_cadastro
        .map(|d| meses_fechados_desde(d, input.hoje))
        .unwrap_or(12);

    let media_12m = if soma_12m > 0 {
        soma_12m as f64 / 12.0
    } else {
        input.media_levantamento_legada.max(0.0)
    };

    let media_vida = if soma_12m > 0 {
        soma_ultimos_n(&serie, meses_vida) as f64 / f64::from(meses_vida)
    } else {
        input.media_levantamento_legada.max(0.0)
    };

    let janela_curta = meses_vida.min(3);
    let media_3m = if soma_12m > 0 {
        soma_ultimos_n(&serie, janela_curta) as f64 / f64::from(janela_curta)
    } else {
        input.media_levantamento_legada.max(0.0)
    };

    let pulso_30d = (input.vendas_30d_correntes.max(0)) as f64;
    let [m3, m2, m1] = [serie[9], serie[10], serie[11]];

    let estoque_futuro = input.estoque_atual - input.pedidos_aberto;
    let houve_ruptura =
        input.estoque_atual <= 0 || estoque_futuro < 0 || input.ruptura_recente;

    let acima_115 = [m3, m2, m1]
        .iter()
        .filter(|&&v| (v as f64) > media_vida * 1.15)
        .count();
    let subida_sequencial = m1 > m2 && m2 > m3;

    let eh_acelerando = meses_vida >= 3
        && media_3m >= 20.0
        && media_vida > 0.0
        && ((media_3m >= media_vida * 1.30 && (acima_115 >= 2 || subida_sequencial))
            || (pulso_30d >= media_vida * 1.60 && (m1 as f64) >= media_vida * 1.20));

    let eh_reprimido =
        media_vida >= 15.0 && media_3m <= media_vida * 0.70 && houve_ruptura;

    let eh_caindo = !eh_reprimido
        && !houve_ruptura
        && meses_vida >= 4
        && media_vida >= 15.0
        && media_3m <= media_vida * 0.65
        && input.estoque_atual > media_vida.round() as i64;

    let tendencia_status = if eh_acelerando {
        STATUS_ACELERANDO
    } else if eh_reprimido {
        STATUS_REPRIMIDO_POR_FALTA
    } else if eh_caindo {
        STATUS_CAINDO_COM_ESTOQUE
    } else {
        STATUS_ESTAVEL
    };

    let teto_mult = if input.teto_mult.is_finite() && input.teto_mult >= 1.0 {
        input.teto_mult
    } else {
        TETO_PADRAO_MULT
    };

    let demanda_efetiva = if let Some(manual) = input.media_manual {
        manual.max(0.0)
    } else if !input.tendencia_ativa {
        media_vida
    } else {
        match tendencia_status {
            STATUS_ACELERANDO => (0.65 * media_3m + 0.35 * media_vida.max(pulso_30d * 0.5))
                .min(media_vida.max(10.0) * teto_mult),
            STATUS_REPRIMIDO_POR_FALTA => {
                // Média dos meses ativos sem zero (limitada a 1.5x da media_vida) para evitar espiral da morte.
                let ativos = &serie[12 - meses_vida as usize..12];
                let nao_zero: Vec<i64> = ativos.iter().copied().filter(|&v| v > 0).collect();
                if nao_zero.is_empty() {
                    media_vida
                } else {
                    let media_sem_zero = nao_zero.iter().sum::<i64>() as f64 / nao_zero.len() as f64;
                    media_vida.max(media_sem_zero).min(media_vida * 1.5)
                }
            }
            _ => media_vida,
        }
    };

    let tendencia_pct = if media_vida > 0.01 {
        ((media_3m - media_vida) / media_vida) * 100.0
    } else {
        0.0
    };

    TendenciaResultado {
        meses_ativos: meses_vida,
        media_12m,
        media_3m,
        media_vida,
        vendas_30d: input.vendas_30d_correntes.max(0),
        tendencia_status,
        tendencia_pct,
        demanda_efetiva,
        serie_ordenada: serie,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn serie_circular_dezembro_ordena_nov_out_set_e_dez_anterior() {
        let mut raw = [0_i64; 12];
        for i in 0..12 {
            raw[i] = (i as i64 + 1) * 10; // Jan=10 ... Nov=110, Dez=120
        }
        // Em Dezembro (12): M-1=Nov(10)=110, M-2=Out(9)=100, M-3=Set(8)=90, M-12=Dez_ant(11)=120.
        assert_eq!(indice_mes_fechado(12, 1), 10);
        assert_eq!(indice_mes_fechado(12, 2), 9);
        assert_eq!(indice_mes_fechado(12, 3), 8);
        assert_eq!(indice_mes_fechado(12, 12), 11);

        let ord = ordenar_serie_12m(&raw, 12);
        assert_eq!(ord[11], 110); // M-1 = Nov
        assert_eq!(ord[10], 100); // M-2 = Out
        assert_eq!(ord[9], 90);   // M-3 = Set
        assert_eq!(ord[0], 120);  // M-12 = Dez anterior
    }

    #[test]
    fn mascara_red_set_out_nov_acelera_e_sobe_demanda_efetiva() {
        // Caso real: produto antigo com base baixa (10 un/mês) que explodiu em Set/Out/Nov
        // Estamos em Dezembro/2026
        let mut raw = [10_i64; 12];
        raw[8] = 40;  // Set (M-3)
        raw[9] = 80;  // Out (M-2)
        raw[10] = 150; // Nov (M-1)
        let r = avaliar_tendencia(&TendenciaInput {
            fat_raw_12m: &raw,
            vendas_30d_correntes: 160,
            data_cadastro: Some(d(2024, 1, 1)),
            hoje: d(2026, 12, 7),
            estoque_atual: 35,
            pedidos_aberto: 10,
            ruptura_recente: false,
            media_levantamento_legada: 30.0,
            media_manual: None,
            tendencia_ativa: true,
            teto_mult: 2.5,
        });
        assert_eq!(r.meses_ativos, 12);
        assert_eq!(r.tendencia_status, STATUS_ACELERANDO);
        assert!((r.media_3m - 90.0).abs() < 0.01);
        assert!(r.media_12m < 35.0);
        // Com média 12m ~30 e média 3m 90, teto 2.5x = ~75
        assert!(r.demanda_efetiva > 70.0 && r.demanda_efetiva <= 76.0);
    }

    #[test]
    fn produto_novo_divide_apenas_pelos_meses_ativos() {
        // Produto cadastrado em Set/2026 -> em Dez/2026 tem 3 meses ativos
        let mut raw = [0_i64; 12];
        raw[8] = 30;  // Set
        raw[9] = 60;  // Out
        raw[10] = 90; // Nov
        let r = avaliar_tendencia(&TendenciaInput {
            fat_raw_12m: &raw,
            vendas_30d_correntes: 90,
            data_cadastro: Some(d(2026, 9, 10)),
            hoje: d(2026, 12, 7),
            estoque_atual: 40,
            pedidos_aberto: 0,
            ruptura_recente: false,
            media_levantamento_legada: 15.0,
            media_manual: None,
            tendencia_ativa: true,
            teto_mult: 2.5,
        });
        assert_eq!(r.meses_ativos, 3);
        assert!((r.media_vida - 60.0).abs() < 0.01);
        assert!((r.media_3m - 60.0).abs() < 0.01);
        // Não diluiu por 12!
        assert!(r.demanda_efetiva >= 59.9);
    }

    #[test]
    fn ruptura_nao_reprime_media_e_classifica_corretamente() {
        // Vendia 60/mês, zerou estoque nos últimos 2 meses por ruptura
        let mut raw = [60_i64; 12];
        raw[9] = 0;  // Out zerado por falta
        raw[10] = 5; // Nov quase zerado por falta
        raw[11] = 60;
        let r = avaliar_tendencia(&TendenciaInput {
            fat_raw_12m: &raw,
            vendas_30d_correntes: 0,
            data_cadastro: Some(d(2024, 1, 1)),
            hoje: d(2026, 12, 7),
            estoque_atual: 0,
            pedidos_aberto: 12,
            ruptura_recente: true,
            media_levantamento_legada: 45.0,
            media_manual: None,
            tendencia_ativa: true,
            teto_mult: 2.5,
        });
        assert_eq!(r.tendencia_status, STATUS_REPRIMIDO_POR_FALTA);
        assert!(r.demanda_efetiva > r.media_vida);
    }

    #[test]
    fn caindo_com_estoque_sinaliza_queda_real() {
        let mut raw = [80_i64; 12];
        raw[8] = 20;
        raw[9] = 15;
        raw[10] = 10;
        let r = avaliar_tendencia(&TendenciaInput {
            fat_raw_12m: &raw,
            vendas_30d_correntes: 10,
            data_cadastro: Some(d(2024, 1, 1)),
            hoje: d(2026, 12, 7),
            estoque_atual: 250,
            pedidos_aberto: 0,
            ruptura_recente: false,
            media_levantamento_legada: 65.0,
            media_manual: None,
            tendencia_ativa: true,
            teto_mult: 2.5,
        });
        assert_eq!(r.tendencia_status, STATUS_CAINDO_COM_ESTOQUE);
        assert!(r.tendencia_pct < -50.0);
    }

    #[test]
    fn media_manual_respeitada_mas_alerta_tendencia_visivel() {
        let mut raw = [10_i64; 12];
        raw[8] = 40;
        raw[9] = 80;
        raw[10] = 150;
        let r = avaliar_tendencia(&TendenciaInput {
            fat_raw_12m: &raw,
            vendas_30d_correntes: 150,
            data_cadastro: Some(d(2024, 1, 1)),
            hoje: d(2026, 12, 7),
            estoque_atual: 20,
            pedidos_aberto: 0,
            ruptura_recente: false,
            media_levantamento_legada: 30.0,
            media_manual: Some(42.0),
            tendencia_ativa: true,
            teto_mult: 2.5,
        });
        assert_eq!(r.tendencia_status, STATUS_ACELERANDO);
        assert!((r.demanda_efetiva - 42.0).abs() < 0.001);
    }

    #[tokio::test]
    #[ignore = "requer NEXUS_TEST_DATABASE_URL"]
    async fn p1a_migracao_152_backfill_e_tendencia_no_postgres() {
        let Ok(url) = std::env::var("NEXUS_TEST_DATABASE_URL") else {
            return;
        };
        let pool = sqlx::PgPool::connect(&url).await.expect("conecta Postgres");
        crate::modules::geral::postgres_bootstrap::commands::run_schema_migrations(&pool)
            .await
            .expect("migrações até 152");

        // Idempotência: segunda execução não falha nem altera data_cadastro preenchida
        crate::modules::geral::postgres_bootstrap::commands::run_schema_migrations(&pool)
            .await
            .expect("migrações idempotentes");

        let db = crate::core::db::Db::new(pool.clone());
        let _ = sqlx::query("DELETE FROM historico_faturamento WHERE codigo = 'P1A-MASCARA-RED'")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo = 'P1A-MASCARA-RED'")
            .execute(&pool)
            .await;

        sqlx::query(
            "INSERT INTO config_linhas (linha_prefix, nome_linha) VALUES ('1', 'Natum') \
             ON CONFLICT (linha_prefix) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix, media_levantamento, data_cadastro, tipo) \
             VALUES ('P1A-MASCARA-RED', 'Máscara Red 250g', '1', 25.0, '2024-01-01', 'acabado')",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO estoque_atual (codigo, estoque, producao, fase) \
             VALUES ('P1A-MASCARA-RED', 30.0, 0.0, 'acabado') \
             ON CONFLICT (codigo) DO UPDATE SET estoque = 30.0",
        )
        .execute(&pool)
        .await
        .unwrap();

        let hoje = crate::modules::producao::cobertura::store::hoje_brasil();
        let m1 = indice_mes_fechado(hoje.month(), 1) as i32 + 1;
        let m2 = indice_mes_fechado(hoje.month(), 2) as i32 + 1;
        let m3 = indice_mes_fechado(hoje.month(), 3) as i32 + 1;

        for mes in 1..=12 {
            let qtd = if mes == m1 {
                180
            } else if mes == m2 {
                95
            } else if mes == m3 {
                55
            } else {
                15
            };
            sqlx::query(
                "INSERT INTO historico_faturamento (codigo, mes, quantidade) VALUES ($1, $2, $3)",
            )
            .bind("P1A-MASCARA-RED")
            .bind(mes)
            .bind(qtd)
            .execute(&pool)
            .await
            .unwrap();
        }

        let val = crate::modules::producao::calculo::listar_produtos(
            &db,
            &crate::models::QueryParams {
                tendencia: Some("acelerando".to_string()),
                include_all_regimes: Some(true),
                ..Default::default()
            },
        )
        .await
        .expect("listar_produtos acelerando");

        let itens = val["items"].as_array().unwrap();
        let red = itens
            .iter()
            .find(|x| x["codigo"] == "P1A-MASCARA-RED")
            .expect("Máscara Red detectada como acelerando");
        assert_eq!(red["tendencia_status"], "acelerando");
        assert!(red["media_3m"].as_f64().unwrap() > 100.0);
        assert!(red["media_vendas"].as_f64().unwrap() > red["media_12m"].as_f64().unwrap());

        let _ = sqlx::query("DELETE FROM historico_faturamento WHERE codigo = 'P1A-MASCARA-RED'")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo = 'P1A-MASCARA-RED'")
            .execute(&pool)
            .await;
    }
}
