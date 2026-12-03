//! Sincronização SOMENTE LEITURA Tiny ERP → PostgreSQL (`ecommerce_pedidos`, `ecommerce_pedido_itens`,
//! `ecommerce_sku_map`, `ecommerce_sync_runs`), com job a cada 15 min e processamento de webhook.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use chrono::{Duration, Local};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::{PgPool, Row};

use crate::core::db::Db;
use crate::handlers::AppState;

use super::impacto::{calcular_impacto_previa, diagnosticar_e_marcar_nf_dgi};
use super::models::{
    classificar_situacao_tiny, exp_status_inicial_tiny, CanalContagem, DiagnosticoNfDgi,
    ImpactoProduto, SkuDuplicadoAlerta, SkuSemMapaItem, TinyNotaFiscal,
};
use super::sku_map::{
    carregar_produtos_nexus, listar_skus_sem_mapa, recalcular_duplicados_e_itens,
    resolver_e_registrar_sku,
};
use super::tiny_client::{resolver_token_tiny, TinyEcommerceClient};

static SYNC_TINY_RUNNING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone)]
pub struct SyncOptions {
    pub tipo: &'static str, // previa_90d | job_15m | manual | webhook
    pub dias: i32,
    pub modo_previa: bool,
    pub forcar_detalhe: bool,
    pub tiny_pedido_id_unico: Option<i64>,
}

impl Default for SyncOptions {
    fn default() -> Self {
        Self {
            tipo: "manual",
            dias: 90,
            modo_previa: false,
            forcar_detalhe: false,
            tiny_pedido_id_unico: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResumo {
    pub run_id: i64,
    pub tipo: String,
    pub modo_previa: bool,
    pub status: String,
    pub pedidos_lidos: i64,
    pub pedidos_gravados: i64,
    pub nfs_vinculadas: i64,
    pub erros_count: i64,
    pub ultimo_erro: Option<String>,
    pub por_canal: Vec<CanalContagem>,
    pub total_skus_distintos: i64,
    pub skus_mapeados: i64,
    pub pct_skus_mapeados: f64,
    pub skus_nao_mapeados: Vec<SkuSemMapaItem>,
    pub alertas_duplicados: Vec<SkuDuplicadoAlerta>,
    pub diagnostico_nf_dgi: DiagnosticoNfDgi,
    pub impacto_top10: Vec<ImpactoProduto>,
}

struct SyncLockGuard;
impl Drop for SyncLockGuard {
    fn drop(&mut self) {
        SYNC_TINY_RUNNING.store(false, Ordering::SeqCst);
    }
}

pub async fn executar_sync_tiny(db: &Db, opts: SyncOptions) -> Result<SyncResumo, String> {
    if SYNC_TINY_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("Já existe uma sincronização do Tiny E-commerce em andamento.".to_string());
    }
    let _guard = SyncLockGuard;

    let client = TinyEcommerceClient::from_db(db).await?;
    let pool = db.pool();

    let run_id: i64 = sqlx::query_scalar(
        "INSERT INTO ecommerce_sync_runs (tipo, modo_previa, status)
         VALUES ($1, $2, 'em_andamento')
         RETURNING id",
    )
    .bind(opts.tipo)
    .bind(opts.modo_previa)
    .fetch_one(pool)
    .await
    .map_err(|e| format!("Erro ao registrar execução em ecommerce_sync_runs: {e}"))?;

    finalizar_execucao_run(pool, db, &client, &opts, run_id).await
}

/// Inicia sincronização em segundo plano e retorna `run_id` imediatamente (evita timeout HTTP em cargas de 90d).
pub async fn iniciar_sync_tiny_background(pool: PgPool, opts: SyncOptions) -> Result<i64, String> {
    if SYNC_TINY_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("Já existe uma sincronização do Tiny E-commerce em andamento.".to_string());
    }

    let db = Db::new(pool.clone());
    let client = match TinyEcommerceClient::from_db(&db).await {
        Ok(c) => c,
        Err(e) => {
            SYNC_TINY_RUNNING.store(false, Ordering::SeqCst);
            return Err(e);
        }
    };

    let run_id: i64 = match sqlx::query_scalar(
        "INSERT INTO ecommerce_sync_runs (tipo, modo_previa, status)
         VALUES ($1, $2, 'em_andamento')
         RETURNING id",
    )
    .bind(opts.tipo)
    .bind(opts.modo_previa)
    .fetch_one(&pool)
    .await
    {
        Ok(id) => id,
        Err(e) => {
            SYNC_TINY_RUNNING.store(false, Ordering::SeqCst);
            return Err(format!("Erro ao registrar execução em ecommerce_sync_runs: {e}"));
        }
    };

    tokio::spawn(async move {
        let _guard = SyncLockGuard;
        if let Err(e) = finalizar_execucao_run(&pool, &db, &client, &opts, run_id).await {
            eprintln!("[Tiny E-commerce] Falha na carga em segundo plano (run={run_id}): {e}");
        }
    });

    Ok(run_id)
}

async fn finalizar_execucao_run(
    pool: &PgPool,
    db: &Db,
    client: &TinyEcommerceClient,
    opts: &SyncOptions,
    run_id: i64,
) -> Result<SyncResumo, String> {
    let resultado = executar_sync_interno(pool, db, client, opts, run_id).await;

    match resultado {
        Ok(resumo) => {
            let resumo_json = serde_json::to_value(&resumo).unwrap_or_else(|_| json!({}));
            let _ = sqlx::query(
                "UPDATE ecommerce_sync_runs
                 SET status = $2,
                     finalizado_em = NOW(),
                     pedidos_lidos = $3,
                     pedidos_gravados = $4,
                     nfs_vinculadas = $5,
                     erros_count = $6,
                     ultimo_erro = $7,
                     resumo = $8
                 WHERE id = $1",
            )
            .bind(run_id)
            .bind(&resumo.status)
            .bind(resumo.pedidos_lidos as i32)
            .bind(resumo.pedidos_gravados as i32)
            .bind(resumo.nfs_vinculadas as i32)
            .bind(resumo.erros_count as i32)
            .bind(&resumo.ultimo_erro)
            .bind(resumo_json)
            .execute(pool)
            .await;
            Ok(resumo)
        }
        Err(e) => {
            let _ = sqlx::query(
                "UPDATE ecommerce_sync_runs
                 SET status = 'erro',
                     finalizado_em = NOW(),
                     erros_count = erros_count + 1,
                     ultimo_erro = $2
                 WHERE id = $1",
            )
            .bind(run_id)
            .bind(&e)
            .execute(pool)
            .await;
            Err(e)
        }
    }
}

async fn executar_sync_interno(
    pool: &PgPool,
    db: &Db,
    client: &TinyEcommerceClient,
    opts: &SyncOptions,
    run_id: i64,
) -> Result<SyncResumo, String> {
    let produtos_idx = carregar_produtos_nexus(pool).await?;

    // Cache local de GTIN já conhecidos em ecommerce_sku_map por id_produto_tiny para poupar chamadas
    let mut gtin_cache: HashMap<i64, Option<String>> = sqlx::query(
        "SELECT id_produto_tiny, gtin_tiny FROM ecommerce_sku_map WHERE id_produto_tiny IS NOT NULL",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default()
    .into_iter()
    .filter_map(|r| Some((r.get::<Option<i64>, _>(0)?, r.get::<Option<String>, _>(1))))
    .collect();

    // Cache local de pedidos já detalhados para evitar rechamar pedido.obter em fechados inalterados
    let existentes: HashMap<i64, (String, bool, bool)> = sqlx::query(
        "SELECT tiny_pedido_id, situacao, (detalhe_sincronizado_em IS NOT NULL), (nf_numero IS NOT NULL)
         FROM ecommerce_pedidos",
    )
    .fetch_all(pool)
    .await
    .unwrap_or_default()
    .into_iter()
    .map(|r| (r.get(0), (r.get(1), r.get(2), r.get(3))))
    .collect();

    let hoje = Local::now().date_naive();
    let dias = opts.dias.max(1);
    let data_inicial = (hoje - Duration::days(dias as i64)).format("%d/%m/%Y").to_string();
    let data_final = hoje.format("%d/%m/%Y").to_string();

    let usa_incremental = (opts.tipo == "job_15m" || opts.dias <= 7) && !existentes.is_empty() && !opts.forcar_detalhe;
    let pedido_ids: Vec<i64> = if let Some(unico) = opts.tiny_pedido_id_unico {
        vec![unico]
    } else if usa_incremental {
        let desde_br = (hoje - Duration::days(2)).format("%d/%m/%Y").to_string();
        let resumos = client
            .pesquisar_pedidos(None, None, Some(&desde_br))
            .await?;
        resumos.into_iter().map(|r| r.tiny_pedido_id).collect()
    } else {
        let resumos = client
            .pesquisar_pedidos(Some(&data_inicial), Some(&data_final), None)
            .await?;
        resumos
            .into_iter()
            .filter(|r| {
                if opts.forcar_detalhe {
                    return true;
                }
                if let Some((sit, tem_det, tem_nf)) = existentes.get(&r.tiny_pedido_id) {
                    let grupo = classificar_situacao_tiny(sit);
                    let mesmo_status = sit.eq_ignore_ascii_case(&r.situacao);
                    if mesmo_status && *tem_det && (grupo.as_str() != "aberto" || *tem_nf) {
                        return false;
                    }
                }
                true
            })
            .map(|r| r.tiny_pedido_id)
            .collect()
    };

    // Cache opcional de NFs do período para vincular por id_nota_fiscal / numero_ecommerce / id_venda
    // sem precisar chamar nota.fiscal.obter pedido a pedido.
    let mut nfs_por_id: HashMap<i64, TinyNotaFiscal> = HashMap::new();
    let mut nfs_por_numero_ecom: HashMap<String, TinyNotaFiscal> = HashMap::new();
    let mut nfs_por_id_venda: HashMap<i64, TinyNotaFiscal> = HashMap::new();
    if opts.tiny_pedido_id_unico.is_none() && !pedido_ids.is_empty() {
        let nf_inicio = if usa_incremental {
            (hoje - Duration::days(3)).format("%d/%m/%Y").to_string()
        } else {
            data_inicial.clone()
        };
        if let Ok(nfs) = client
            .pesquisar_notas_fiscais(Some(&nf_inicio), Some(&data_final), None)
            .await
        {
            for nf in nfs {
                nfs_por_id.insert(nf.tiny_nf_id, nf.clone());
                if let Some(idv) = nf.id_venda {
                    nfs_por_id_venda.insert(idv, nf.clone());
                }
                if let Some(ref ne) = nf.numero_ecommerce {
                    if !ne.trim().is_empty() {
                        nfs_por_numero_ecom.insert(ne.trim().to_string(), nf);
                    }
                }
            }
        }
        // Pré-carrega catálogo de produtos do Tiny (~15 req) quando cache de GTIN está vazio/pequeno
        if gtin_cache.len() < 50 {
            if let Ok(prods) = client.pesquisar_produtos().await {
                for pr in prods {
                    gtin_cache.insert(pr.id_produto_tiny, pr.gtin);
                }
            }
        }
    }

    let pedidos_lidos = pedido_ids.len() as i64;
    let _ = sqlx::query(
        "UPDATE ecommerce_sync_runs SET pedidos_lidos = $2 WHERE id = $1",
    )
    .bind(run_id)
    .bind(pedidos_lidos as i32)
    .execute(pool)
    .await;

    let mut pedidos_gravados = 0i64;
    let mut nfs_vinculadas = 0i64;
    let mut erros_count = 0i64;
    let mut ultimo_erro: Option<String> = None;

    for (pos_idx, tid) in pedido_ids.into_iter().enumerate() {
        let detalhe = match client.obter_pedido(tid).await {
            Ok(d) => d,
            Err(e) => {
                erros_count += 1;
                ultimo_erro = Some(format!("Pedido {tid}: {e}"));
                continue;
            }
        };

        // Resolve NF associada (usa cache de notas.fiscais.pesquisa primeiro; só chama nota.fiscal.obter se faltar)
        let mut nf_info: Option<TinyNotaFiscal> = None;
        if let Some(nf_id) = detalhe.tiny_nf_id {
            if let Some(cached_nf) = nfs_por_id.get(&nf_id) {
                nf_info = Some(cached_nf.clone());
            } else {
                match client.obter_nota_fiscal(nf_id).await {
                    Ok(nf) => nf_info = Some(nf),
                    Err(e) => {
                        erros_count += 1;
                        ultimo_erro = Some(format!("NF {nf_id} do pedido {tid}: {e}"));
                    }
                }
            }
        } else if let Some(nf) = nfs_por_id_venda.get(&detalhe.tiny_pedido_id) {
            nf_info = Some(nf.clone());
        } else if let Some(ref ne) = detalhe.numero_ecommerce {
            if let Some(nf) = nfs_por_numero_ecom.get(ne.trim()) {
                nf_info = Some(nf.clone());
            }
        }

        // Enriquecimento eventual de GTIN via produto.obter somente na 1ª vez que o id_produto_tiny aparece sem GTIN
        let mut itens_resolvidos = Vec::with_capacity(detalhe.itens.len());
        for (idx, it) in detalhe.itens.iter().enumerate() {
            let mut gtin = it.gtin.clone();
            if gtin.is_none() {
                if let Some(id_prod) = it.id_produto_tiny {
                    if let Some(cached) = gtin_cache.get(&id_prod) {
                        gtin = cached.clone();
                    } else if let Ok(pinfo) = client.obter_produto(id_prod).await {
                        gtin_cache.insert(id_prod, pinfo.gtin.clone());
                        gtin = pinfo.gtin;
                    } else {
                        gtin_cache.insert(id_prod, None);
                    }
                }
            }
            let res = resolver_e_registrar_sku(
                pool,
                &produtos_idx,
                &it.sku_tiny,
                it.id_produto_tiny,
                gtin.as_deref(),
                it.descricao_tiny.as_deref(),
            )
            .await;

            match res {
                Ok(mapa) => itens_resolvidos.push((idx as i32 + 1, it, gtin, mapa)),
                Err(e) => {
                    erros_count += 1;
                    ultimo_erro = Some(e);
                }
            }
        }

        let grupo = classificar_situacao_tiny(&detalhe.situacao);
        let exp_inicial = exp_status_inicial_tiny(&detalhe.situacao);
        let nf_id_final = nf_info.as_ref().map(|n| n.tiny_nf_id).or(detalhe.tiny_nf_id);
        let nf_num_final = nf_info
            .as_ref()
            .and_then(|n| n.numero.clone())
            .or_else(|| detalhe.nf_numero.clone());
        if nf_num_final.is_some() || nf_id_final.is_some() {
            nfs_vinculadas += 1;
        }

        let mut tx = match pool.begin().await {
            Ok(t) => t,
            Err(e) => {
                erros_count += 1;
                ultimo_erro = Some(format!("Tx pedido {tid}: {e}"));
                continue;
            }
        };

        let upsert_ped = sqlx::query(
            "INSERT INTO ecommerce_pedidos (
                tiny_pedido_id, numero, numero_ordem_compra, numero_ecommerce, canal,
                data_pedido, data_atualizacao_tiny, situacao, situacao_grupo, cliente_nome,
                valor_total, tiny_nf_id, nf_numero, nf_serie, nf_chave_acesso, nf_data_emissao,
                nf_valor, nf_situacao, forma_envio, transportadora_tiny, codigo_rastreio,
                url_rastreamento, exp_status, detalhe_sincronizado_em, sincronizado_em, atualizado_em
            )
            VALUES (
                $1, $2, $3, $4, $5,
                $6::date, $7::timestamptz, $8, $9, $10,
                $11, $12, $13, $14, $15, $16::date,
                $17, $18, $19, $20, $21,
                $22, $23, NOW(), NOW(), NOW()
            )
            ON CONFLICT (tiny_pedido_id) DO UPDATE SET
                numero = COALESCE(EXCLUDED.numero, ecommerce_pedidos.numero),
                numero_ordem_compra = COALESCE(EXCLUDED.numero_ordem_compra, ecommerce_pedidos.numero_ordem_compra),
                numero_ecommerce = COALESCE(EXCLUDED.numero_ecommerce, ecommerce_pedidos.numero_ecommerce),
                canal = EXCLUDED.canal,
                data_pedido = COALESCE(EXCLUDED.data_pedido, ecommerce_pedidos.data_pedido),
                data_atualizacao_tiny = COALESCE(EXCLUDED.data_atualizacao_tiny, ecommerce_pedidos.data_atualizacao_tiny),
                situacao = EXCLUDED.situacao,
                situacao_grupo = EXCLUDED.situacao_grupo,
                cliente_nome = COALESCE(EXCLUDED.cliente_nome, ecommerce_pedidos.cliente_nome),
                valor_total = EXCLUDED.valor_total,
                tiny_nf_id = COALESCE(EXCLUDED.tiny_nf_id, ecommerce_pedidos.tiny_nf_id),
                nf_numero = COALESCE(EXCLUDED.nf_numero, ecommerce_pedidos.nf_numero),
                nf_serie = COALESCE(EXCLUDED.nf_serie, ecommerce_pedidos.nf_serie),
                nf_chave_acesso = COALESCE(EXCLUDED.nf_chave_acesso, ecommerce_pedidos.nf_chave_acesso),
                nf_data_emissao = COALESCE(EXCLUDED.nf_data_emissao, ecommerce_pedidos.nf_data_emissao),
                nf_valor = COALESCE(EXCLUDED.nf_valor, ecommerce_pedidos.nf_valor),
                nf_situacao = COALESCE(EXCLUDED.nf_situacao, ecommerce_pedidos.nf_situacao),
                forma_envio = COALESCE(EXCLUDED.forma_envio, ecommerce_pedidos.forma_envio),
                transportadora_tiny = COALESCE(EXCLUDED.transportadora_tiny, ecommerce_pedidos.transportadora_tiny),
                codigo_rastreio = COALESCE(EXCLUDED.codigo_rastreio, ecommerce_pedidos.codigo_rastreio),
                url_rastreamento = COALESCE(EXCLUDED.url_rastreamento, ecommerce_pedidos.url_rastreamento),
                exp_status = CASE
                    WHEN EXCLUDED.situacao_grupo = 'cancelado' THEN 'Cancelado'
                    WHEN EXCLUDED.exp_status = 'Despachado' AND ecommerce_pedidos.exp_status = 'Pendente' THEN 'Despachado'
                    ELSE ecommerce_pedidos.exp_status
                END,
                detalhe_sincronizado_em = NOW(),
                sincronizado_em = NOW(),
                atualizado_em = NOW()",
        )
        .bind(detalhe.tiny_pedido_id)
        .bind(&detalhe.numero)
        .bind(&detalhe.numero_ordem_compra)
        .bind(&detalhe.numero_ecommerce)
        .bind(&detalhe.canal)
        .bind(&detalhe.data_pedido)
        .bind(&detalhe.data_atualizacao_tiny)
        .bind(&detalhe.situacao)
        .bind(grupo.as_str())
        .bind(&detalhe.cliente_nome)
        .bind(detalhe.valor_total)
        .bind(nf_id_final)
        .bind(&nf_num_final)
        .bind(nf_info.as_ref().and_then(|n| n.serie.as_deref()))
        .bind(nf_info.as_ref().and_then(|n| n.chave_acesso.as_deref()))
        .bind(nf_info.as_ref().and_then(|n| n.data_emissao.as_deref()))
        .bind(nf_info.as_ref().and_then(|n| n.valor))
        .bind(nf_info.as_ref().and_then(|n| n.situacao.as_deref()))
        .bind(&detalhe.forma_envio)
        .bind(&detalhe.transportadora_tiny)
        .bind(&detalhe.codigo_rastreio)
        .bind(&detalhe.url_rastreamento)
        .bind(exp_inicial)
        .execute(&mut *tx)
        .await;

        if let Err(e) = upsert_ped {
            erros_count += 1;
            ultimo_erro = Some(format!("Gravar pedido {tid}: {e}"));
            let _ = tx.rollback().await;
            continue;
        }

        let max_seq = itens_resolvidos.len() as i32;
        let _ = sqlx::query(
            "DELETE FROM ecommerce_pedido_itens WHERE tiny_pedido_id = $1 AND seq_item > $2",
        )
        .bind(detalhe.tiny_pedido_id)
        .bind(max_seq)
        .execute(&mut *tx)
        .await;

        for (seq, it, gtin, mapa) in &itens_resolvidos {
            if let Err(e) = sqlx::query(
                "INSERT INTO ecommerce_pedido_itens (
                    tiny_pedido_id, seq_item, id_produto_tiny, sku_tiny, gtin,
                    descricao_tiny, quantidade, valor_unitario, valor_total,
                    codigo_nexus, eh_kit, status_mapeamento
                 )
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                 ON CONFLICT (tiny_pedido_id, seq_item) DO UPDATE SET
                    id_produto_tiny = EXCLUDED.id_produto_tiny,
                    sku_tiny = EXCLUDED.sku_tiny,
                    gtin = COALESCE(EXCLUDED.gtin, ecommerce_pedido_itens.gtin),
                    descricao_tiny = EXCLUDED.descricao_tiny,
                    quantidade = EXCLUDED.quantidade,
                    valor_unitario = EXCLUDED.valor_unitario,
                    valor_total = EXCLUDED.valor_total,
                    codigo_nexus = EXCLUDED.codigo_nexus,
                    eh_kit = EXCLUDED.eh_kit,
                    status_mapeamento = EXCLUDED.status_mapeamento",
            )
            .bind(detalhe.tiny_pedido_id)
            .bind(*seq)
            .bind(it.id_produto_tiny)
            .bind(&it.sku_tiny)
            .bind(gtin.as_deref())
            .bind(&it.descricao_tiny)
            .bind(it.quantidade)
            .bind(it.valor_unitario)
            .bind(it.valor_total)
            .bind(&mapa.codigo_nexus)
            .bind(mapa.eh_kit)
            .bind(&mapa.status_mapeamento)
            .execute(&mut *tx)
            .await
            {
                erros_count += 1;
                ultimo_erro = Some(format!("Gravar item pedido {tid}: {e}"));
            }
        }

        if let Err(e) = tx.commit().await {
            erros_count += 1;
            ultimo_erro = Some(format!("Commit pedido {tid}: {e}"));
        } else {
            pedidos_gravados += 1;
        }

        if (pos_idx + 1) % 10 == 0 {
            let _ = sqlx::query(
                "UPDATE ecommerce_sync_runs
                 SET pedidos_gravados = $2,
                     nfs_vinculadas = $3,
                     erros_count = $4,
                     ultimo_erro = $5
                 WHERE id = $1",
            )
            .bind(run_id)
            .bind(pedidos_gravados as i32)
            .bind(nfs_vinculadas as i32)
            .bind(erros_count as i32)
            .bind(&ultimo_erro)
            .execute(pool)
            .await;
        }
    }

    let alertas_duplicados = recalcular_duplicados_e_itens(pool).await?;
    let diagnostico_nf_dgi = diagnosticar_e_marcar_nf_dgi(pool).await?;

    montar_resumo_sync(
        pool,
        db,
        run_id,
        opts,
        pedidos_lidos,
        pedidos_gravados,
        nfs_vinculadas,
        erros_count,
        ultimo_erro,
        alertas_duplicados,
        diagnostico_nf_dgi,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn montar_resumo_sync(
    pool: &PgPool,
    db: &Db,
    run_id: i64,
    opts: &SyncOptions,
    pedidos_lidos: i64,
    pedidos_gravados: i64,
    nfs_vinculadas: i64,
    erros_count: i64,
    ultimo_erro: Option<String>,
    alertas_duplicados: Vec<SkuDuplicadoAlerta>,
    diagnostico_nf_dgi: DiagnosticoNfDgi,
) -> Result<SyncResumo, String> {
    let canal_rows = sqlx::query(
        "SELECT canal,
                COUNT(*)::bigint AS total,
                COUNT(*) FILTER (WHERE situacao_grupo = 'aberto')::bigint AS abertos,
                COUNT(*) FILTER (WHERE situacao_grupo = 'faturado')::bigint AS faturados,
                COUNT(*) FILTER (WHERE situacao_grupo = 'cancelado')::bigint AS cancelados,
                COALESCE(SUM(valor_total) FILTER (WHERE situacao_grupo <> 'cancelado'), 0)::float8 AS valor
         FROM ecommerce_pedidos
         WHERE data_pedido >= (CURRENT_DATE - ($1::int * INTERVAL '1 day'))
         GROUP BY canal
         ORDER BY total DESC, canal ASC",
    )
    .bind(opts.dias.max(1))
    .fetch_all(pool)
    .await
    .unwrap_or_default();

    let por_canal: Vec<CanalContagem> = canal_rows
        .into_iter()
        .map(|r| CanalContagem {
            canal: r.get(0),
            total_pedidos: r.get(1),
            pedidos_abertos: r.get(2),
            pedidos_faturados: r.get(3),
            pedidos_cancelados: r.get(4),
            valor_total: r.get(5),
        })
        .collect();

    let sku_stats = sqlx::query(
        "SELECT COUNT(DISTINCT sku_tiny)::bigint AS total_skus,
                COUNT(DISTINCT sku_tiny) FILTER (WHERE status_mapeamento <> 'sem_mapa')::bigint AS mapeados
         FROM ecommerce_pedido_itens",
    )
    .fetch_one(pool)
    .await
    .ok();

    let (total_skus_distintos, skus_mapeados) = sku_stats
        .map(|r| (r.get::<i64, _>(0), r.get::<i64, _>(1)))
        .unwrap_or((0, 0));

    let pct_skus_mapeados = if total_skus_distintos > 0 {
        ((skus_mapeados as f64 / total_skus_distintos as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    let skus_nao_mapeados = listar_skus_sem_mapa(pool).await?;
    let impacto_top10 = calcular_impacto_previa(pool, db, opts.dias, 10).await?;

    let status = if erros_count > 0 {
        "concluido_com_erros"
    } else {
        "concluido"
    }
    .to_string();

    Ok(SyncResumo {
        run_id,
        tipo: opts.tipo.to_string(),
        modo_previa: opts.modo_previa,
        status,
        pedidos_lidos,
        pedidos_gravados,
        nfs_vinculadas,
        erros_count,
        ultimo_erro,
        por_canal,
        total_skus_distintos,
        skus_mapeados,
        pct_skus_mapeados,
        skus_nao_mapeados,
        alertas_duplicados,
        diagnostico_nf_dgi,
        impacto_top10,
    })
}

/// Processa notificação do webhook `atualizacao_situacao_pedido` sem gravar nada no Tiny.
pub async fn processar_webhook_tiny(db: &Db, payload: &Value) -> Result<Value, String> {
    let pedido_id = payload
        .get("dados")
        .and_then(|d| d.get("id").or_else(|| d.get("idPedido")))
        .or_else(|| payload.get("idPedido"))
        .or_else(|| payload.get("id"))
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())));

    let Some(tid) = pedido_id else {
        return Ok(json!({
            "aceito": true,
            "processado": false,
            "motivo": "Payload sem id do pedido para consulta."
        }));
    };

    if resolver_token_tiny(db).await.is_none() {
        return Ok(json!({
            "aceito": false,
            "processado": false,
            "motivo": "Token da API Tiny (E-commerce) não configurado no servidor."
        }));
    }

    let resumo = executar_sync_tiny(
        db,
        SyncOptions {
            tipo: "webhook",
            dias: 90,
            modo_previa: false,
            forcar_detalhe: true,
            tiny_pedido_id_unico: Some(tid),
        },
    )
    .await?;

    Ok(json!({
        "aceito": true,
        "processado": true,
        "tinyPedidoId": tid,
        "runId": resumo.run_id,
        "pedidosGravados": resumo.pedidos_gravados
    }))
}

/// Job em background: sincroniza alterações do Tiny a cada 15 minutos quando houver token configurado.
/// Na subida, se a base estiver vazia e o token existir, dispara a primeira carga de 90d após 15s.
pub async fn start_tiny_ecommerce_scheduler(state: Arc<AppState>) {
    // Limpa eventuais runs que ficaram 'em_andamento' se o container reiniciou no meio
    let _ = sqlx::query(
        "UPDATE ecommerce_sync_runs
         SET status = 'erro',
             finalizado_em = NOW(),
             ultimo_erro = COALESCE(ultimo_erro, 'Interrompido por reinício do servidor')
         WHERE status = 'em_andamento'",
    )
    .execute(state.db.pool())
    .await;

    tokio::time::sleep(std::time::Duration::from_secs(15)).await;
    if resolver_token_tiny(&state.db).await.is_some() {
        let qtd: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ecommerce_pedidos")
            .fetch_one(state.db.pool())
            .await
            .unwrap_or(0);
        if qtd == 0 {
            if let Err(e) = executar_sync_tiny(
                &state.db,
                SyncOptions {
                    tipo: "previa_90d",
                    dias: 90,
                    modo_previa: false,
                    forcar_detalhe: false,
                    tiny_pedido_id_unico: None,
                },
            )
            .await
            {
                eprintln!("[Tiny E-commerce] Falha na carga inicial automática: {e}");
            }
        }
    }

    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(15 * 60));
    ticker.tick().await;

    loop {
        ticker.tick().await;
        if resolver_token_tiny(&state.db).await.is_none() {
            continue;
        }
        if let Err(e) = executar_sync_tiny(
            &state.db,
            SyncOptions {
                tipo: "job_15m",
                dias: 90,
                modo_previa: false,
                forcar_detalhe: false,
                tiny_pedido_id_unico: None,
            },
        )
        .await
        {
            eprintln!("[Tiny E-commerce Scheduler] Falha no ciclo de 15 min: {e}");
        }
    }
}
