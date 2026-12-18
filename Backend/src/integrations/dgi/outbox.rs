use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};

use super::client::{
    carregar_chaves, conexao_configurada, connect_sql_server, escrita_conversao_habilitada,
    escrita_fisco_habilitada, escrita_kits_habilitada,
};
use super::contrato::{
    AlvoEscritaMovimento, ChavesIntegracaoDgi, DgiGateway, ErroIntegracaoDgi,
    LaudoQualidadeNexus, RealDgiGateway, ResultadoGravacaoDgi, SolicitacaoMovimentoNexus,
};
use super::escrita::codigo_item_seguro;
use super::sync_legado::lotes_sync_ultima;

pub const DEFAULT_MAX_TENTATIVAS: i32 = 8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OutboxPayload {
    MovimentoEstoque {
        alvo: AlvoEscritaMovimento,
        solicitacao: SolicitacaoMovimentoNexus,
        tipo_txt: String,
        ordem_id: i64,
        numero: String,
        produto: String,
        tabela_ordem: String,
        operador: String,
        lancamento_id: i64,
    },
    LaudosQualidade {
        laudo: LaudoQualidadeNexus,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxItemResumo {
    pub id: i64,
    pub chave_idempotencia: String,
    pub modulo: String,
    pub alvo: String,
    pub status: String,
    pub tentativas: i32,
    pub max_tentativas: i32,
    pub ultimo_erro: Option<String>,
    pub historico_erros: Value,
    pub proxima_tentativa_em: String,
    pub criado_em: String,
    pub processado_em: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumoProcessamentoOutbox {
    pub analisados: usize,
    pub concluidos: usize,
    pub falhas_temporarias: usize,
    pub esgotados: usize,
    pub pulados_desligados: usize,
    pub erros: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DespachoMovimentoOutbox {
    Gravado {
        outbox_id: i64,
        resultado: ResultadoGravacaoDgi,
    },
    Enfileirado {
        outbox_id: i64,
        lancamento_id: i64,
        motivo: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DespachoLaudosOutbox {
    pub updated_count: usize,
    pub queued_count: usize,
    pub outbox_ids: Vec<i64>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecisaoErroOutbox {
    ManterPendente,
    Reagendar {
        nova_tentativa: i32,
        atraso_segundos: i64,
    },
    Esgotado {
        nova_tentativa: i32,
    },
}

pub fn alvo_str(alvo: AlvoEscritaMovimento) -> &'static str {
    match alvo {
        AlvoEscritaMovimento::Kits => "kits",
        AlvoEscritaMovimento::Conversao => "conversao",
    }
}

pub fn chave_idempotencia_movimento(
    alvo: AlvoEscritaMovimento,
    ordem_id: i64,
    tipo_txt: &str,
) -> String {
    format!("mov:{}:{}:{}", alvo_str(alvo), ordem_id, tipo_txt.trim())
}

pub fn chave_idempotencia_laudo(analysis_id: &str) -> String {
    format!("fisco_laudo:{}", analysis_id.trim())
}

pub fn proximo_backoff_segundos(tentativa_que_falhou: i32) -> i64 {
    const TABELA: &[i64] = &[30, 60, 120, 300, 600, 1200, 2400, 3600];
    let idx = tentativa_que_falhou.saturating_sub(1).max(0) as usize;
    *TABELA.get(idx).unwrap_or(&3600)
}

pub fn decidir_estado_apos_erro(
    tentativas_atuais: i32,
    max_tentativas: i32,
    erro: &ErroIntegracaoDgi,
) -> DecisaoErroOutbox {
    if matches!(erro, ErroIntegracaoDgi::Desligada(_)) {
        return DecisaoErroOutbox::ManterPendente;
    }
    let nova = tentativas_atuais.saturating_add(1);
    if nova >= max_tentativas.max(1) {
        DecisaoErroOutbox::Esgotado {
            nova_tentativa: nova,
        }
    } else {
        DecisaoErroOutbox::Reagendar {
            nova_tentativa: nova,
            atraso_segundos: proximo_backoff_segundos(nova),
        }
    }
}

async fn garantir_chave_movimento_ativa(
    pool: &PgPool,
    alvo: AlvoEscritaMovimento,
) -> Result<(), ErroIntegracaoDgi> {
    let ativa = match alvo {
        AlvoEscritaMovimento::Kits => escrita_kits_habilitada(pool).await,
        AlvoEscritaMovimento::Conversao => escrita_conversao_habilitada(pool).await,
    };
    if ativa {
        return Ok(());
    }
    let nome = match alvo {
        AlvoEscritaMovimento::Kits => "escrita de kits",
        AlvoEscritaMovimento::Conversao => "escrita de conversão",
    };
    Err(ErroIntegracaoDgi::Desligada(format!(
        "Ponte DGI: a {nome} no DGI está desligada nas Configurações Gerais."
    )))
}

async fn upsert_outbox(
    pool: &PgPool,
    chave_idempotencia: &str,
    modulo: &str,
    alvo: &str,
    payload: &OutboxPayload,
) -> Result<(i64, String, Option<Value>), ErroIntegracaoDgi> {
    let payload_json =
        serde_json::to_value(payload).map_err(|e| ErroIntegracaoDgi::Falha(e.to_string()))?;

    let row = sqlx::query(
        r#"
        INSERT INTO dgi_outbox (chave_idempotencia, modulo, alvo, payload, status, max_tentativas)
        VALUES ($1, $2, $3, $4, 'pendente', $5)
        ON CONFLICT (chave_idempotencia) DO UPDATE SET
            payload = CASE
                WHEN dgi_outbox.status = 'concluido' THEN dgi_outbox.payload
                ELSE EXCLUDED.payload
            END,
            status = CASE
                WHEN dgi_outbox.status = 'concluido' THEN 'concluido'
                ELSE 'pendente'
            END,
            proxima_tentativa_em = CASE
                WHEN dgi_outbox.status = 'concluido' THEN dgi_outbox.proxima_tentativa_em
                ELSE NOW()
            END,
            atualizado_em = NOW()
        RETURNING id, status, resultado
        "#,
    )
    .bind(chave_idempotencia)
    .bind(modulo)
    .bind(alvo)
    .bind(payload_json)
    .bind(DEFAULT_MAX_TENTATIVAS)
    .fetch_one(pool)
    .await
    .map_err(|e| ErroIntegracaoDgi::Falha(format!("Erro ao enfileirar na dgi_outbox: {e}")))?;

    Ok((row.get(0), row.get(1), row.get(2)))
}

async fn marcar_concluido_outbox(pool: &PgPool, outbox_id: i64, resultado: Value) {
    let _ = sqlx::query(
        "UPDATE dgi_outbox
         SET status = 'concluido',
             resultado = $2,
             ultimo_erro = NULL,
             processado_em = NOW(),
             atualizado_em = NOW()
         WHERE id = $1",
    )
    .bind(outbox_id)
    .bind(resultado)
    .execute(pool)
    .await;
}

async fn registrar_falha_outbox(
    pool: &PgPool,
    outbox_id: i64,
    tentativas_atuais: i32,
    max_tentativas: i32,
    erro: &ErroIntegracaoDgi,
) -> DecisaoErroOutbox {
    let decisao = decidir_estado_apos_erro(tentativas_atuais, max_tentativas, erro);
    let evento = json!({
        "tentativa": tentativas_atuais + 1,
        "em": chrono::Utc::now().to_rfc3339(),
        "tipoErro": match erro {
            ErroIntegracaoDgi::Desligada(_) => "desligada",
            ErroIntegracaoDgi::Indisponivel(_) => "indisponivel",
            ErroIntegracaoDgi::Falha(_) => "falha",
        },
        "erro": erro.mensagem(),
    });

    match decisao {
        DecisaoErroOutbox::ManterPendente => {
            let _ = sqlx::query(
                "UPDATE dgi_outbox
                 SET proxima_tentativa_em = NOW() + INTERVAL '60 seconds',
                     atualizado_em = NOW()
                 WHERE id = $1",
            )
            .bind(outbox_id)
            .execute(pool)
            .await;
        }
        DecisaoErroOutbox::Reagendar {
            nova_tentativa,
            atraso_segundos,
        } => {
            let _ = sqlx::query(
                "UPDATE dgi_outbox
                 SET status = 'falha_temporaria',
                     tentativas = $2,
                     ultimo_erro = $3,
                     historico_erros = historico_erros || jsonb_build_array($4::jsonb),
                     proxima_tentativa_em = NOW() + ($5 * INTERVAL '1 second'),
                     atualizado_em = NOW()
                 WHERE id = $1",
            )
            .bind(outbox_id)
            .bind(nova_tentativa)
            .bind(erro.mensagem())
            .bind(evento)
            .bind(atraso_segundos as f64)
            .execute(pool)
            .await;
        }
        DecisaoErroOutbox::Esgotado { nova_tentativa } => {
            let _ = sqlx::query(
                "UPDATE dgi_outbox
                 SET status = 'erro',
                     tentativas = $2,
                     ultimo_erro = $3,
                     historico_erros = historico_erros || jsonb_build_array($4::jsonb),
                     atualizado_em = NOW()
                 WHERE id = $1",
            )
            .bind(outbox_id)
            .bind(nova_tentativa)
            .bind(erro.mensagem())
            .bind(evento)
            .execute(pool)
            .await;
        }
    }

    decisao
}

async fn garantir_registro_lancamento_pg(
    pool: &PgPool,
    ordem_id: i64,
    numero: &str,
    tipo_txt: &str,
    produto: &str,
    solicitacao: &SolicitacaoMovimentoNexus,
    operador: &str,
) -> Result<i64, ErroIntegracaoDgi> {
    if let Ok(Some(existente)) = sqlx::query_scalar::<_, i64>(
        "SELECT id FROM kit_erp_lancamentos
         WHERE ordem_id = $1 AND tipo = $2 AND status IN ('preparando', 'erro')
         ORDER BY id DESC LIMIT 1",
    )
    .bind(ordem_id)
    .bind(tipo_txt)
    .fetch_optional(pool)
    .await
    {
        return Ok(existente);
    }

    sqlx::query_scalar(
        "INSERT INTO kit_erp_lancamentos
            (ordem_id, ordem_numero, tipo, kit_codigo, observacao, linhas, backup_antes, criado_por)
         VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7)
         RETURNING id",
    )
    .bind(ordem_id)
    .bind(numero)
    .bind(tipo_txt)
    .bind(produto)
    .bind(&solicitacao.observacao)
    .bind(json!(&solicitacao.linhas))
    .bind(operador)
    .fetch_one(pool)
    .await
    .map_err(|e| ErroIntegracaoDgi::Falha(format!("Erro ao preparar registro local: {e}")))
}

/// Fluxo Nexus-first para Kits/Conversão:
/// 1) Valida e salva intenção/registro no Postgres (`kit_erp_lancamentos` + `dgi_outbox`).
/// 2) Tenta espelhar imediatamente no DGI via `DgiGateway`.
/// 3) Se DGI estiver indisponível ou lento, mantém na fila com retry automático.
#[allow(clippy::too_many_arguments)]
pub async fn despachar_movimento_com_gateway(
    pool: &PgPool,
    gateway: &dyn DgiGateway,
    alvo: AlvoEscritaMovimento,
    solicitacao: &SolicitacaoMovimentoNexus,
    tipo_txt: &str,
    ordem_id: i64,
    numero: &str,
    produto: &str,
    tabela_ordem: &str,
    operador: &str,
) -> Result<DespachoMovimentoOutbox, ErroIntegracaoDgi> {
    if solicitacao.linhas.iter().any(|l| !codigo_item_seguro(&l.codigo)) {
        return Err(ErroIntegracaoDgi::Falha(
            "Há código de item fora do padrão; o lançamento foi recusado.".into(),
        ));
    }

    garantir_chave_movimento_ativa(pool, alvo).await?;

    let lancamento_id = garantir_registro_lancamento_pg(
        pool,
        ordem_id,
        numero,
        tipo_txt,
        produto,
        solicitacao,
        operador,
    )
    .await?;

    let chave = chave_idempotencia_movimento(alvo, ordem_id, tipo_txt);
    let payload = OutboxPayload::MovimentoEstoque {
        alvo,
        solicitacao: solicitacao.clone(),
        tipo_txt: tipo_txt.to_string(),
        ordem_id,
        numero: numero.to_string(),
        produto: produto.to_string(),
        tabela_ordem: tabela_ordem.to_string(),
        operador: operador.to_string(),
        lancamento_id,
    };

    let (outbox_id, status_atual, resultado_existente) = upsert_outbox(
        pool,
        &chave,
        "producao",
        alvo_str(alvo),
        &payload,
    )
    .await?;

    if status_atual == "concluido" {
        if let Some(res_val) = resultado_existente {
            if let Ok(res) = serde_json::from_value::<ResultadoGravacaoDgi>(res_val) {
                return Ok(DespachoMovimentoOutbox::Gravado {
                    outbox_id,
                    resultado: res,
                });
            }
        }
    }

    match gateway
        .gravar_movimentos_com_registro(
            pool,
            alvo,
            solicitacao,
            tipo_txt,
            ordem_id,
            numero,
            produto,
            tabela_ordem,
            operador,
            Some(lancamento_id),
        )
        .await
    {
        Ok(res) => {
            marcar_concluido_outbox(pool, outbox_id, json!(&res)).await;
            Ok(DespachoMovimentoOutbox::Gravado {
                outbox_id,
                resultado: res,
            })
        }
        Err(ErroIntegracaoDgi::Desligada(msg)) => {
            let _ = registrar_falha_outbox(
                pool,
                outbox_id,
                0,
                DEFAULT_MAX_TENTATIVAS,
                &ErroIntegracaoDgi::Desligada(msg.clone()),
            )
            .await;
            Err(ErroIntegracaoDgi::Desligada(msg))
        }
        Err(err_gw) => {
            let _ =
                registrar_falha_outbox(pool, outbox_id, 0, DEFAULT_MAX_TENTATIVAS, &err_gw).await;
            Ok(DespachoMovimentoOutbox::Enfileirado {
                outbox_id,
                lancamento_id,
                motivo: err_gw.mensagem().to_string(),
            })
        }
    }
}

pub async fn despachar_movimento(
    pool: &PgPool,
    alvo: AlvoEscritaMovimento,
    solicitacao: &SolicitacaoMovimentoNexus,
    tipo_txt: &str,
    ordem_id: i64,
    numero: &str,
    produto: &str,
    tabela_ordem: &str,
    operador: &str,
) -> Result<DespachoMovimentoOutbox, ErroIntegracaoDgi> {
    despachar_movimento_com_gateway(
        pool,
        &RealDgiGateway,
        alvo,
        solicitacao,
        tipo_txt,
        ordem_id,
        numero,
        produto,
        tabela_ordem,
        operador,
    )
    .await
}

/// Fluxo Nexus-first para Físico-Química:
/// Enfileira cada laudo aprovado em `dgi_outbox` e tenta espelhar imediatamente via `DgiGateway`.
/// Se DGI falhar ou estiver offline, os itens ficam na fila com retry automático.
pub async fn despachar_laudos_com_gateway(
    pool: &PgPool,
    gateway: &dyn DgiGateway,
    laudos: &[LaudoQualidadeNexus],
) -> Result<DespachoLaudosOutbox, ErroIntegracaoDgi> {
    if !escrita_fisco_habilitada(pool).await {
        return Err(ErroIntegracaoDgi::Desligada(
            "Ponte DGI: a escrita de laudos do Físico-Químico no DGI está desligada nas Configurações Gerais."
                .into(),
        ));
    }

    let mut outbox_ids = Vec::with_capacity(laudos.len());
    let mut updated_count = 0usize;
    let mut queued_count = 0usize;
    let mut errors = Vec::new();

    for l in laudos {
        let chave = chave_idempotencia_laudo(&l.analysis_id);
        let payload = OutboxPayload::LaudosQualidade { laudo: l.clone() };
        let (outbox_id, status_atual, _) =
            upsert_outbox(pool, &chave, "qualidade", "fisco", &payload).await?;
        outbox_ids.push(outbox_id);

        if status_atual == "concluido" {
            updated_count += 1;
            continue;
        }

        match gateway.lancar_laudos(pool, std::slice::from_ref(l)).await {
            Ok(res) if res.updated_count > 0 && res.errors.is_empty() => {
                marcar_concluido_outbox(pool, outbox_id, json!(&res)).await;
                updated_count += res.updated_count;
            }
            Ok(res) => {
                let motivo = if res.errors.is_empty() {
                    format!("Nenhum lote atualizado para {}", l.batch)
                } else {
                    res.errors.join("; ")
                };
                let erro = ErroIntegracaoDgi::Falha(motivo.clone());
                let _ =
                    registrar_falha_outbox(pool, outbox_id, 0, DEFAULT_MAX_TENTATIVAS, &erro).await;
                queued_count += 1;
                errors.push(motivo);
            }
            Err(ErroIntegracaoDgi::Desligada(msg)) => {
                return Err(ErroIntegracaoDgi::Desligada(msg));
            }
            Err(err_gw) => {
                let _ = registrar_falha_outbox(
                    pool,
                    outbox_id,
                    0,
                    DEFAULT_MAX_TENTATIVAS,
                    &err_gw,
                )
                .await;
                queued_count += 1;
                errors.push(format!("Lote {}: {}", l.batch, err_gw.mensagem()));
            }
        }
    }

    Ok(DespachoLaudosOutbox {
        updated_count,
        queued_count,
        outbox_ids,
        errors,
    })
}

pub async fn despachar_laudos(
    pool: &PgPool,
    laudos: &[LaudoQualidadeNexus],
) -> Result<DespachoLaudosOutbox, ErroIntegracaoDgi> {
    despachar_laudos_com_gateway(pool, &RealDgiGateway, laudos).await
}

/// Processa um lote de itens elegíveis (`pendente` ou `falha_temporaria`) da `dgi_outbox`.
pub async fn processar_pendentes_com_gateway(
    pool: &PgPool,
    gateway: &dyn DgiGateway,
    limite: i64,
) -> Result<ResumoProcessamentoOutbox, String> {
    let rows = sqlx::query(
        r#"
        SELECT id, payload, tentativas, max_tentativas
        FROM dgi_outbox
        WHERE status IN ('pendente', 'falha_temporaria')
          AND proxima_tentativa_em <= NOW()
        ORDER BY id ASC
        LIMIT $1
        "#,
    )
    .bind(limite.clamp(1, 200))
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut resumo = ResumoProcessamentoOutbox {
        analisados: rows.len(),
        concluidos: 0,
        falhas_temporarias: 0,
        esgotados: 0,
        pulados_desligados: 0,
        erros: Vec::new(),
    };

    for row in rows {
        let id: i64 = row.get(0);
        let payload_val: Value = row.get(1);
        let tentativas: i32 = row.get(2);
        let max_tentativas: i32 = row.get(3);

        let payload: OutboxPayload = match serde_json::from_value(payload_val) {
            Ok(p) => p,
            Err(e) => {
                let err_parse = ErroIntegracaoDgi::Falha(format!("Payload inválido: {e}"));
                let _ = registrar_falha_outbox(pool, id, max_tentativas, max_tentativas, &err_parse)
                    .await;
                resumo.esgotados += 1;
                resumo.erros.push(format!("#{id}: {e}"));
                continue;
            }
        };

        let ativa = match &payload {
            OutboxPayload::MovimentoEstoque { alvo, .. } => match alvo {
                AlvoEscritaMovimento::Kits => escrita_kits_habilitada(pool).await,
                AlvoEscritaMovimento::Conversao => escrita_conversao_habilitada(pool).await,
            },
            OutboxPayload::LaudosQualidade { .. } => escrita_fisco_habilitada(pool).await,
        };
        if !ativa {
            resumo.pulados_desligados += 1;
            continue;
        }

        let exec_res: Result<Value, ErroIntegracaoDgi> = match &payload {
            OutboxPayload::MovimentoEstoque {
                alvo,
                solicitacao,
                tipo_txt,
                ordem_id,
                numero,
                produto,
                tabela_ordem,
                operador,
                lancamento_id,
            } => gateway
                .gravar_movimentos_com_registro(
                    pool,
                    *alvo,
                    solicitacao,
                    tipo_txt,
                    *ordem_id,
                    numero,
                    produto,
                    tabela_ordem,
                    operador,
                    Some(*lancamento_id),
                )
                .await
                .map(|r| json!(r)),
            OutboxPayload::LaudosQualidade { laudo } => gateway
                .lancar_laudos(pool, std::slice::from_ref(laudo))
                .await
                .and_then(|r| {
                    if r.errors.is_empty() && r.updated_count > 0 {
                        Ok(json!(r))
                    } else {
                        Err(ErroIntegracaoDgi::Falha(if r.errors.is_empty() {
                            format!("Nenhum lote atualizado para {}", laudo.batch)
                        } else {
                            r.errors.join("; ")
                        }))
                    }
                }),
        };

        match exec_res {
            Ok(res_val) => {
                marcar_concluido_outbox(pool, id, res_val).await;
                resumo.concluidos += 1;
            }
            Err(err_gw) => {
                match registrar_falha_outbox(pool, id, tentativas, max_tentativas, &err_gw).await {
                    DecisaoErroOutbox::ManterPendente => resumo.pulados_desligados += 1,
                    DecisaoErroOutbox::Reagendar { .. } => {
                        resumo.falhas_temporarias += 1;
                        resumo.erros.push(format!("#{id}: {}", err_gw.mensagem()));
                    }
                    DecisaoErroOutbox::Esgotado { .. } => {
                        resumo.esgotados += 1;
                        resumo.erros.push(format!("#{id} (esgotado): {}", err_gw.mensagem()));
                    }
                }
            }
        }
    }

    Ok(resumo)
}

pub async fn listar_outbox(pool: &PgPool, limite: i64) -> Result<Vec<OutboxItemResumo>, String> {
    let rows = sqlx::query(
        r#"
        SELECT id, chave_idempotencia, modulo, alvo, status, tentativas, max_tentativas,
               ultimo_erro, historico_erros,
               proxima_tentativa_em::text, criado_em::text, processado_em::text
        FROM dgi_outbox
        ORDER BY id DESC
        LIMIT $1
        "#,
    )
    .bind(limite.clamp(1, 200))
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    Ok(rows
        .into_iter()
        .map(|r| OutboxItemResumo {
            id: r.get(0),
            chave_idempotencia: r.get(1),
            modulo: r.get(2),
            alvo: r.get(3),
            status: r.get(4),
            tentativas: r.get(5),
            max_tentativas: r.get(6),
            ultimo_erro: r.get(7),
            historico_erros: r.get(8),
            proxima_tentativa_em: r.get(9),
            criado_em: r.get(10),
            processado_em: r.get(11),
        })
        .collect())
}

pub async fn start_dgi_outbox_worker(pool: PgPool) {
    let mut ticker = tokio::time::interval(Duration::from_secs(30));
    ticker.tick().await;

    loop {
        ticker.tick().await;
        match processar_pendentes_com_gateway(&pool, &RealDgiGateway, 25).await {
            Ok(res) if res.concluidos > 0 || res.esgotados > 0 => {
                eprintln!(
                    "[DGI Outbox] analisados={} concluidos={} reagendados={} esgotados={} desligados={}",
                    res.analisados,
                    res.concluidos,
                    res.falhas_temporarias,
                    res.esgotados,
                    res.pulados_desligados
                );
            }
            Ok(_) => {}
            Err(e) => {
                if !e.contains("does not exist") {
                    eprintln!("[DGI Outbox] erro no worker: {e}");
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumoConexaoDgi {
    pub status: String,
    pub latencia_ms: Option<u64>,
    pub mensagem: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UltimaSincronizacaoDgi {
    pub concluida_em: Option<String>,
    pub lotes_em: Option<String>,
    pub total_registros: i64,
    pub detalhes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FluxoImportacaoResumo {
    pub id: &'static str,
    pub passo: &'static str,
    pub fluxo: &'static str,
    pub origem_legado: &'static str,
    pub destino_nexus: &'static str,
    pub frequencia: &'static str,
    pub modulos_consumidores: &'static str,
    pub regras_conversao: Vec<&'static str>,
    pub ultima_execucao: Option<String>,
    pub volume: i64,
    pub status: &'static str,
    pub dependencia: &'static str,
    pub observacao: &'static str,
}

#[derive(Debug, Clone, Default)]
pub struct VolumesImportacaoPg {
    pub produtos: i64,
    pub insumos_materiais: i64,
    pub receitas_kits: i64,
    pub parceiros: i64,
    pub lotes: i64,
    pub recebimentos_mp: i64,
    pub movimentos_insumos: i64,
    pub consumo_anual: i64,
    pub compras_notas: i64,
    pub vendas_fiscal: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumoIntegracaoPonteDgi {
    pub chaves: ChavesIntegracaoDgi,
    pub conexao_configurada: bool,
    pub conexao: ResumoConexaoDgi,
    pub ultima_sincronizacao: UltimaSincronizacaoDgi,
    pub fluxos_importacao: Vec<FluxoImportacaoResumo>,
}

async fn contar_tabela_seguro(pool: &PgPool, sql: &str) -> i64 {
    sqlx::query_scalar::<_, i64>(sql)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
        .unwrap_or(0)
}

pub fn construir_fluxos_importacao(
    ultima_sync: Option<&str>,
    ultima_lotes: Option<&str>,
    vol: &VolumesImportacaoPg,
    leitura_ativa: bool,
) -> Vec<FluxoImportacaoResumo> {
    let status_sync = if leitura_ativa { "ativo" } else { "pausado" };
    let sync_ts = ultima_sync.map(str::to_string);
    let lotes_ts = ultima_lotes.map(str::to_string).or_else(|| sync_ts.clone());

    vec![
        FluxoImportacaoResumo {
            id: "produtos",
            passo: "Passos A + D7",
            fluxo: "Catálogo de Produtos, Faturamento Mensal e Saldo",
            origem_legado: "Produtos, VENDAS2",
            destino_nexus: "produtos, estoque_atual, historico_faturamento",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Produção, Vendas, Expedição, Administrativo",
            regras_conversao: vec![
                "Recalcula saldo vivo pelos movimentos (D7-estoque-produtos.sql), ignorando cache defasado.",
                "Extrai série mensal de vendas para giro e projeção de atendimento.",
                "Preserva SKUs cadastrados com origem = 'nexus' e atributos locais de envase/peso.",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.produtos,
            status: status_sync,
            dependencia: "independente",
            observacao: "Telas e drawers operam 100% no Postgres.",
        },
        FluxoImportacaoResumo {
            id: "insumos",
            passo: "Passos C, D, D1, D2",
            fluxo: "Insumos, Materiais e Snapshots de Estoque",
            origem_legado: "Insumos, Materiais",
            destino_nexus: "items, stock_snapshots, stock_imports",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Compras (MRP), Estoque, Contagem Física, Almoxarifado",
            regras_conversao: vec![
                "Unifica insumos químicos (Insumos) e embalagens/materiais (Materiais).",
                "Grava saldo físico oficial (D1/D2), produção em curso e pedidos de compra sem cache inflado.",
                "Mantém calibrações manuais e família configurada no Nexus.",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.insumos_materiais,
            status: status_sync,
            dependencia: "independente",
            observacao: "Compras, contagens e consulta de estoque leem só o Postgres.",
        },
        FluxoImportacaoResumo {
            id: "formulas_kits",
            passo: "Passos G + P",
            fluxo: "Fórmulas (Receitas) e Composição de Kits",
            origem_legado: "Composicao, Kits",
            destino_nexus: "formulations, kit_composicao",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Compras (MRP), Montagem de Kits, Produção",
            regras_conversao: vec![
                "Explosão percentual de ingredientes filtrada por produtos/insumos válidos no PG.",
                "Normaliza fator de proporção de kits e preserva regras criadas manualmente (origem = 'manual').",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.receitas_kits,
            status: status_sync,
            dependencia: "independente",
            observacao: "Explosão MRP e montagem de kits leem apenas do Postgres.",
        },
        FluxoImportacaoResumo {
            id: "parceiros",
            passo: "Passo B + Clientes",
            fluxo: "Fornecedores e Clientes",
            origem_legado: "Fornecedores, Clientes",
            destino_nexus: "suppliers, clientes",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Compras, Qualidade, Vendas",
            regras_conversao: vec![
                "Importa razão social, CNPJ, contato e observações com upsert idempotente.",
                "Preserva cadastros próprios criados no Nexus (origem = 'nexus').",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.parceiros,
            status: status_sync,
            dependencia: "independente",
            observacao: "Cadastros locais não dependem do servidor legado.",
        },
        FluxoImportacaoResumo {
            id: "lotes",
            passo: "Passos H + I + Sync Leve",
            fluxo: "Lotes, Ordens de Produção e Reservas",
            origem_legado: "Lotes, Lotes_Baixas",
            destino_nexus: "erp_lotes_laudos, lotes_baixas, stock_movements",
            frequencia: "Contínuo (5 min) + Sync Geral",
            modulos_consumidores: "Produção, Físico-Química, Microbiologia, Estoque",
            regras_conversao: vec![
                "Sync leve a cada 5 minutos mantém programação, envase e status atualizados.",
                "Reconcilia baixas de matéria-prima por lote sem duplicar estornos/lançamentos do Nexus.",
                "Laudos aprovados no Físico-Químico são espelhados de volta via Outbox.",
            ],
            ultima_execucao: lotes_ts,
            volume: vol.lotes,
            status: status_sync,
            dependencia: "hibrido",
            observacao: "Leitura 100% PG; aprovação físico-química envia via Outbox.",
        },
        FluxoImportacaoResumo {
            id: "recebimento_mp",
            passo: "Passo Q",
            fluxo: "Recebimentos de Matéria-Prima (CQ)",
            origem_legado: "Recebe_Insumos, Recebe_Insumos_Rel",
            destino_nexus: "erp_recebimentos_insumos",
            frequencia: "Sync Geral + Botão CQ",
            modulos_consumidores: "Qualidade (Recebimento MP)",
            regras_conversao: vec![
                "Importa recebimentos em aberto e janela incremental dos últimos 90 dias.",
                "Preserva vínculos de amostras e inspeções de qualidade registradas no Nexus.",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.recebimentos_mp,
            status: status_sync,
            dependencia: "independente",
            observacao: "Qualidade consulta somente o espelho em Postgres.",
        },
        FluxoImportacaoResumo {
            id: "movimentos",
            passo: "Passo O",
            fluxo: "Movimentações e Acertos de Insumos",
            origem_legado: "ENTDEVINS",
            destino_nexus: "erp_movimentos_insumos, stock_movements",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Estoque (Aba Movimentações), Auditoria",
            regras_conversao: vec![
                "Importa acertos, ajustes e saídas manuais desde a data de corte configurada.",
                "Movimentos de Kits e Conversão são gravados primeiro no Postgres e enviados pela Outbox.",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.movimentos_insumos,
            status: status_sync,
            dependencia: "hibrido",
            observacao: "Histórico espelhado no PG; envios usam fila idempotente Outbox.",
        },
        FluxoImportacaoResumo {
            id: "consumo",
            passo: "Passo F",
            fluxo: "Consumo Histórico e Média Mensal",
            origem_legado: "Lotes_Baixas",
            destino_nexus: "consumption",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Compras (Simulador MRP), Saúde do Estoque",
            regras_conversao: vec![
                "Agrupa saídas reais por insumo e ano para calcular consumo total e média mensal.",
                "Evita distorções na projeção de compra quando há troca de embalagens.",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.consumo_anual,
            status: status_sync,
            dependencia: "independente",
            observacao: "Base histórica consolidada no Postgres para simulações offline.",
        },
        FluxoImportacaoResumo {
            id: "compras_notas",
            passo: "Passos E, K, L",
            fluxo: "Compras: Notas Fiscais e Pedidos de Compra",
            origem_legado: "COMPRAS1/2, PedidoCpa1/2",
            destino_nexus: "invoices, purchase_orders, purchase_order_items",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Compras (Notas e Pedidos), Simulador MRP",
            regras_conversao: vec![
                "Importa notas de entrada desde a janela histórica (erp_sync_history_floor).",
                "Abate pedidos em trânsito e traduz status do pedido de compra para contrato Nexus.",
            ],
            ultima_execucao: sync_ts.clone(),
            volume: vol.compras_notas,
            status: status_sync,
            dependencia: "independente",
            observacao: "Simulação de compra e recepção consultam exclusivamente o PG.",
        },
        FluxoImportacaoResumo {
            id: "fiscal",
            passo: "Passos J, M, N",
            fluxo: "Vendas, Pedidos e Fiscal / NF-e",
            origem_legado: "VENDAS1/2, Pedidos1/2",
            destino_nexus: "sales_orders, sales_order_items, erp_vendas_nf",
            frequencia: "Agendado + Manual",
            modulos_consumidores: "Vendas, Vendas Online (Tiny), Expedição, Financeiro",
            regras_conversao: vec![
                "Traduz c_status legado (PP/LB/EX/CF/AL/FT/CA/T) para status_nexus canônico (144_e10).",
                "Mantém número da NF-e (n_nota_fiscal) para deduplicação da série 2 com o Tiny.",
                "Pedidos criados diretamente no Nexus (origem = 'nexus') não são sobrescritos.",
            ],
            ultima_execucao: sync_ts,
            volume: vol.vendas_fiscal,
            status: status_sync,
            dependencia: "dependencia_fiscal",
            observacao: "Faturamento/NF-e permanece vinculado ao legado até validação fiscal.",
        },
    ]
}

/// Resumo administrativo centralizado para a tela Ponte DGI.
pub async fn obter_resumo_integracao(pool: &PgPool) -> Result<ResumoIntegracaoPonteDgi, String> {
    let chaves = carregar_chaves(pool).await;
    let configurada = conexao_configurada(pool).await;
    let alguma_ativa = chaves.leitura_dgi
        || chaves.escrita_kits
        || chaves.escrita_conversao
        || chaves.escrita_fisco;

    let conexao = if !configurada {
        ResumoConexaoDgi {
            status: "nao_configurado".into(),
            latencia_ms: None,
            mensagem: "Credenciais do servidor legado não configuradas.".into(),
        }
    } else if !alguma_ativa {
        ResumoConexaoDgi {
            status: "desligado".into(),
            latencia_ms: None,
            mensagem: "Todas as chaves de leitura e escrita da ponte estão desligadas.".into(),
        }
    } else {
        let inicio = std::time::Instant::now();
        match tokio::time::timeout(Duration::from_millis(1800), connect_sql_server(pool)).await {
            Ok(Ok(_client)) => ResumoConexaoDgi {
                status: "online".into(),
                latencia_ms: Some(inicio.elapsed().as_millis() as u64),
                mensagem: "Conectado ao banco legado com sucesso.".into(),
            },
            Ok(Err(e)) => ResumoConexaoDgi {
                status: "offline".into(),
                latencia_ms: None,
                mensagem: format!("Falha ao conectar no servidor legado: {e}"),
            },
            Err(_) => ResumoConexaoDgi {
                status: "offline".into(),
                latencia_ms: None,
                mensagem: "Tempo limite (1,8s) ao conectar no servidor legado.".into(),
            },
        }
    };

    let ultima_sync_row = sqlx::query(
        "SELECT importado_em::text, registros, mensagem
         FROM historico_importacoes
         WHERE tipo = 'sync' AND status = 'success'
         ORDER BY importado_em DESC LIMIT 1",
    )
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();

    let (concluida_em, total_registros, detalhes) = match ultima_sync_row {
        Some(r) => (
            r.get::<Option<String>, _>(0),
            r.try_get::<i64, _>(1).unwrap_or(0),
            r.get::<Option<String>, _>(2),
        ),
        None => (None, 0, None),
    };
    let lotes_em = lotes_sync_ultima(pool).await;

    let (
        produtos,
        insumos_materiais,
        receitas_kits,
        parceiros,
        lotes,
        recebimentos_mp,
        movimentos_insumos,
        consumo_anual,
        compras_notas,
        vendas_fiscal,
    ) = tokio::join!(
        contar_tabela_seguro(pool, "SELECT COUNT(*)::bigint FROM produtos"),
        contar_tabela_seguro(pool, "SELECT COUNT(*)::bigint FROM items"),
        contar_tabela_seguro(
            pool,
            "SELECT (SELECT COUNT(*)::bigint FROM formulations) + (SELECT COUNT(*)::bigint FROM kit_composicao)"
        ),
        contar_tabela_seguro(
            pool,
            "SELECT (SELECT COUNT(*)::bigint FROM suppliers) + (SELECT COUNT(*)::bigint FROM clientes)"
        ),
        contar_tabela_seguro(pool, "SELECT COUNT(*)::bigint FROM erp_lotes_laudos"),
        contar_tabela_seguro(pool, "SELECT COUNT(*)::bigint FROM erp_recebimentos_insumos"),
        contar_tabela_seguro(pool, "SELECT COUNT(*)::bigint FROM erp_movimentos_insumos"),
        contar_tabela_seguro(pool, "SELECT COUNT(*)::bigint FROM consumption"),
        contar_tabela_seguro(
            pool,
            "SELECT (SELECT COUNT(*)::bigint FROM invoices) + (SELECT COUNT(*)::bigint FROM purchase_orders)"
        ),
        contar_tabela_seguro(
            pool,
            "SELECT (SELECT COUNT(*)::bigint FROM sales_orders) + (SELECT COUNT(*)::bigint FROM erp_vendas_nf)"
        ),
    );

    let vol = VolumesImportacaoPg {
        produtos,
        insumos_materiais,
        receitas_kits,
        parceiros,
        lotes,
        recebimentos_mp,
        movimentos_insumos,
        consumo_anual,
        compras_notas,
        vendas_fiscal,
    };

    let fluxos_importacao = construir_fluxos_importacao(
        concluida_em.as_deref(),
        lotes_em.as_deref(),
        &vol,
        chaves.leitura_dgi,
    );

    Ok(ResumoIntegracaoPonteDgi {
        chaves,
        conexao_configurada: configurada,
        conexao,
        ultima_sincronizacao: UltimaSincronizacaoDgi {
            concluida_em,
            lotes_em,
            total_registros,
            detalhes,
        },
        fluxos_importacao,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::integrations::dgi::contrato::{
        CategoriaMovimentoErp, DirecaoMovimento, LinhaMovimentoNexus, ResultadoLaudosDgi,
    };
    use futures_util::future::BoxFuture;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    struct FakeDgiGateway {
        disponivel: AtomicBool,
        chamadas_mov: AtomicUsize,
        chamadas_laudo: AtomicUsize,
    }

    impl FakeDgiGateway {
        fn new(disponivel: bool) -> Self {
            Self {
                disponivel: AtomicBool::new(disponivel),
                chamadas_mov: AtomicUsize::new(0),
                chamadas_laudo: AtomicUsize::new(0),
            }
        }
    }

    impl DgiGateway for FakeDgiGateway {
        fn gravar_movimentos<'a>(
            &'a self,
            _pool: &'a PgPool,
            _alvo: AlvoEscritaMovimento,
            _solicitacao: &'a SolicitacaoMovimentoNexus,
            _tipo_txt: &'a str,
            ordem_id: i64,
            _numero: &'a str,
            _produto: &'a str,
            _tabela_ordem: &'a str,
            _operador: &'a str,
        ) -> BoxFuture<'a, Result<ResultadoGravacaoDgi, ErroIntegracaoDgi>> {
            Box::pin(async move {
                self.chamadas_mov.fetch_add(1, Ordering::SeqCst);
                if self.disponivel.load(Ordering::SeqCst) {
                    Ok(ResultadoGravacaoDgi {
                        lancamento_id: ordem_id,
                        data_registro: "20261217".into(),
                        n_registro: 9901,
                    })
                } else {
                    Err(ErroIntegracaoDgi::Indisponivel(
                        "SQL Server simulado offline".into(),
                    ))
                }
            })
        }

        fn lancar_laudos<'a>(
            &'a self,
            _pool: &'a PgPool,
            laudos: &'a [LaudoQualidadeNexus],
        ) -> BoxFuture<'a, Result<ResultadoLaudosDgi, ErroIntegracaoDgi>> {
            Box::pin(async move {
                self.chamadas_laudo.fetch_add(1, Ordering::SeqCst);
                if self.disponivel.load(Ordering::SeqCst) {
                    Ok(ResultadoLaudosDgi {
                        updated_count: laudos.len(),
                        errors: vec![],
                    })
                } else {
                    Err(ErroIntegracaoDgi::Indisponivel(
                        "SQL Server simulado offline".into(),
                    ))
                }
            })
        }
    }

    #[test]
    fn chaves_idempotencia_e_backoff_seguem_contrato() {
        assert_eq!(
            chave_idempotencia_movimento(AlvoEscritaMovimento::Kits, 42, "montagem"),
            "mov:kits:42:montagem"
        );
        assert_eq!(
            chave_idempotencia_movimento(AlvoEscritaMovimento::Conversao, 17, "reversao"),
            "mov:conversao:17:reversao"
        );
        assert_eq!(
            chave_idempotencia_laudo("ana-99"),
            "fisco_laudo:ana-99"
        );

        assert_eq!(proximo_backoff_segundos(1), 30);
        assert_eq!(proximo_backoff_segundos(2), 60);
        assert_eq!(proximo_backoff_segundos(3), 120);
        assert_eq!(proximo_backoff_segundos(8), 3600);
        assert_eq!(proximo_backoff_segundos(20), 3600);
    }

    #[test]
    fn maquina_de_estados_outbox_respeita_chave_desligada_e_limite_de_tentativas() {
        assert_eq!(
            decidir_estado_apos_erro(0, 8, &ErroIntegracaoDgi::Desligada("off".into())),
            DecisaoErroOutbox::ManterPendente
        );
        assert_eq!(
            decidir_estado_apos_erro(0, 8, &ErroIntegracaoDgi::Indisponivel("offline".into())),
            DecisaoErroOutbox::Reagendar {
                nova_tentativa: 1,
                atraso_segundos: 30,
            }
        );
        assert_eq!(
            decidir_estado_apos_erro(7, 8, &ErroIntegracaoDgi::Falha("timeout".into())),
            DecisaoErroOutbox::Esgotado { nova_tentativa: 8 }
        );
    }

    #[test]
    fn payload_outbox_roundtrip_json_sem_perda() {
        let p = OutboxPayload::MovimentoEstoque {
            alvo: AlvoEscritaMovimento::Kits,
            solicitacao: SolicitacaoMovimentoNexus {
                observacao: "MONTAGEM DO KIT 2.11.064 - OM 10".into(),
                linhas: vec![LinhaMovimentoNexus {
                    categoria: CategoriaMovimentoErp::ProdutoAcabado,
                    codigo: "2.11.064".into(),
                    quantidade: 5,
                    direcao: DirecaoMovimento::Entrada,
                }],
            },
            tipo_txt: "montagem".into(),
            ordem_id: 10,
            numero: "10".into(),
            produto: "2.11.064".into(),
            tabela_ordem: "kit_assembly_orders".into(),
            operador: "TESTE".into(),
            lancamento_id: 123,
        };
        let v = serde_json::to_value(&p).unwrap();
        let back: OutboxPayload = serde_json::from_value(v).unwrap();
        assert_eq!(back, p);
    }

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn outbox_enfileira_quando_dgi_offline_e_conclui_no_retry_com_fake_gateway() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        crate::modules::geral::postgres_bootstrap::commands::run_schema_migrations(&pool)
            .await
            .unwrap();

        let _ = sqlx::query("DELETE FROM dgi_outbox WHERE chave_idempotencia = 'mov:kits:999991:montagem'")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM kit_erp_lancamentos WHERE ordem_id = 999991")
            .execute(&pool)
            .await;

        let fake = FakeDgiGateway::new(false);
        let sol = SolicitacaoMovimentoNexus {
            observacao: "TESTE OUTBOX".into(),
            linhas: vec![LinhaMovimentoNexus {
                categoria: CategoriaMovimentoErp::ProdutoAcabado,
                codigo: "9.99.999".into(),
                quantidade: 1,
                direcao: DirecaoMovimento::Entrada,
            }],
        };

        let d1 = despachar_movimento_com_gateway(
            &pool,
            &fake,
            AlvoEscritaMovimento::Kits,
            &sol,
            "montagem",
            999991,
            "999991",
            "9.99.999",
            "kit_assembly_orders",
            "Teste",
        )
        .await
        .unwrap();
        let outbox_id = match d1 {
            DespachoMovimentoOutbox::Enfileirado { outbox_id, .. } => outbox_id,
            other => panic!("esperado Enfileirado, veio {other:?}"),
        };

        fake.disponivel.store(true, Ordering::SeqCst);
        let _ = sqlx::query("UPDATE dgi_outbox SET proxima_tentativa_em = NOW() - INTERVAL '1 second' WHERE id = $1")
            .bind(outbox_id)
            .execute(&pool)
            .await;

        let resumo = processar_pendentes_com_gateway(&pool, &fake, 10)
            .await
            .unwrap();
        assert!(resumo.concluidos >= 1);
        assert_eq!(fake.chamadas_mov.load(Ordering::SeqCst), 2);

        // Idempotência: reenvio com a mesma chave retorna Gravado sem chamar o gateway outra vez.
        let d2 = despachar_movimento_com_gateway(
            &pool,
            &fake,
            AlvoEscritaMovimento::Kits,
            &sol,
            "montagem",
            999991,
            "999991",
            "9.99.999",
            "kit_assembly_orders",
            "Teste",
        )
        .await
        .unwrap();
        assert!(matches!(d2, DespachoMovimentoOutbox::Gravado { .. }));
        assert_eq!(fake.chamadas_mov.load(Ordering::SeqCst), 2);

        let _ = sqlx::query("DELETE FROM dgi_outbox WHERE chave_idempotencia = 'mov:kits:999991:montagem'")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM kit_erp_lancamentos WHERE ordem_id = 999991")
            .execute(&pool)
            .await;
    }

    #[test]
    fn construir_fluxos_importacao_cobre_todos_os_modulos_e_fiscal() {
        let vol = VolumesImportacaoPg {
            produtos: 100,
            insumos_materiais: 200,
            receitas_kits: 150,
            parceiros: 80,
            lotes: 300,
            recebimentos_mp: 50,
            movimentos_insumos: 400,
            consumo_anual: 600,
            compras_notas: 250,
            vendas_fiscal: 500,
        };
        let fluxos = construir_fluxos_importacao(
            Some("2026-12-17 18:00:00"),
            None,
            &vol,
            true,
        );
        assert_eq!(fluxos.len(), 10);
        assert!(fluxos.iter().all(|f| f.status == "ativo"));
        assert!(fluxos.iter().all(|f| !f.regras_conversao.is_empty()));
        let fiscal = fluxos.iter().find(|f| f.id == "fiscal").unwrap();
        assert_eq!(fiscal.dependencia, "dependencia_fiscal");
        assert_eq!(fiscal.volume, 500);

        let pausados = construir_fluxos_importacao(None, None, &VolumesImportacaoPg::default(), false);
        assert!(pausados.iter().all(|f| f.status == "pausado"));
    }
}
