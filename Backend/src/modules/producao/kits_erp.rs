//! Lançamento da montagem/desmontagem de kit no ERP legado, SÓ PRÉVIA / espelhamento.
//! Regra: uma entrada do kit acabado e uma saída por componente (desmontagem inverte),
//! reutilizando `integrations::dgi` para tradução e gravação.

use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use std::sync::Arc;
use sqlx::PgPool;

use crate::integrations::dgi::contrato::{
    AlvoEscritaMovimento, CategoriaMovimentoErp, DirecaoMovimento, ErroIntegracaoDgi,
    LinhaMovimentoNexus, SolicitacaoMovimentoNexus,
};
use crate::integrations::dgi::escrita::codigo_item_seguro;
use crate::integrations::dgi::outbox::{despachar_movimento, DespachoMovimentoOutbox};
use crate::integrations::dgi::tradutor::categoria_movimento_por_codigo;
use crate::modules::ponte_dgi::escrita_kits_habilitada;
use crate::modules::geral::audit;
use crate::modules::geral::auth::models::AuthContext;
use axum::Extension;
use axum::http::StatusCode;

use crate::core::acao::ErroApi;
use crate::core::catalogo::{param, Acao};
use crate::handlers::AppState;
use crate::modules::producao::kits::necessidade_componente;

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/api/kits/orders/:id/lancamento-erp", get(previa_lancamento_erp))
        .route("/api/kits/orders/:id/lancamento-erp", post(lancar_no_erp))
}

    pub fn acoes() -> Vec<Acao> {
        vec![Acao::leitura(
            "previa_lancamento_kit_erp",
            "montagem_kits",
            "Prévia dos movimentos gerados por uma ordem de montagem/desmontagem de kit (produto acabado e insumos/embalagens), com observação padrão e número da ordem. Não grava nada no ERP.",
            "/api/kits/orders/:id/lancamento-erp",
            vec![
                param("id", "caminho", "inteiro", true, "Id da ordem de montagem."),
                param("tipo", "query", "texto", false, "montagem (padrão) ou desmontagem."),
            ],
        ),
        Acao::gravacao(
            "lancar_kit_no_erp",
            "montagem_kits",
            "Espelha no ERP a montagem ou desmontagem de uma ordem de kit. Sem confirmar=true devolve só a prévia; com confirmar=true grava uma vez por ordem e tipo, guarda backup do saldo dos itens e marca a ordem como lançada.",
            "POST",
            "/api/kits/orders/:id/lancamento-erp",
            true,
            vec![
                param("id", "caminho", "inteiro", true, "Id da ordem de montagem."),
                param("tipo", "query", "texto", false, "montagem (padrão) ou desmontagem."),
                param("confirmar", "query", "booleano", false, "true grava; sem isso só mostra a prévia."),
            ],
        )]
    }

#[derive(Clone, Copy, PartialEq, Eq, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tipo {
    Montagem,
    Desmontagem,
}

pub type LinhaErp = LinhaMovimentoNexus;
pub type Lancamento = SolicitacaoMovimentoNexus;

pub struct Componente {
    pub codigo: String,
    pub qtd_por_kit: f64,
    pub fator_qtd: Option<f64>,
    pub fator_kits: Option<i32>,
}

/// Monta as linhas do lançamento no modelo limpo do Nexus.
pub fn montar_lancamento(
    tipo: Tipo,
    kit: &str,
    kits: i64,
    componentes: &[Componente],
    numero_ordem: &str,
) -> Lancamento {
    let (rotulo, dir_kit, dir_comp) = match tipo {
        Tipo::Montagem => ("MONTAGEM", DirecaoMovimento::Entrada, DirecaoMovimento::Saida),
        Tipo::Desmontagem => ("DESMONTAGEM", DirecaoMovimento::Saida, DirecaoMovimento::Entrada),
    };
    let mut linhas = vec![LinhaMovimentoNexus {
        categoria: CategoriaMovimentoErp::ProdutoAcabado,
        codigo: kit.to_string(),
        quantidade: kits,
        direcao: dir_kit,
    }];
    for c in componentes {
        let q = necessidade_componente(c.qtd_por_kit, kits, c.fator_qtd, c.fator_kits);
        if q > 0 {
            linhas.push(LinhaMovimentoNexus {
                categoria: categoria_movimento_por_codigo(&c.codigo),
                codigo: c.codigo.clone(),
                quantidade: q,
                direcao: dir_comp,
            });
        }
    }
    SolicitacaoMovimentoNexus {
        observacao: format!("{rotulo} DO KIT {kit} - OM {numero_ordem}"),
        linhas,
    }
}

#[derive(Deserialize)]
struct TipoQuery {
    tipo: Option<Tipo>,
}

struct OrdemCarregada {
    numero: String,
    kit: String,
    kits: i64,
    ja_lancada: bool,
    componentes: Vec<Componente>,
}

async fn carregar_ordem(pool: &PgPool, id: i64) -> Result<OrdemCarregada, ErroApi> {
    let ordem = sqlx::query(
        "SELECT order_number, kit_product_code, quantity, quantity_assembled, erp_launched
         FROM kit_assembly_orders WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao ler a ordem: {e}")))?
    .ok_or_else(|| ErroApi::nao_encontrado("Ordem de montagem não encontrada."))?;
    let numero: String = ordem.get(0);
    let kit: String = ordem.get(1);
    let pedida: f64 = ordem.get(2);
    let montada: Option<f64> = ordem.get(3);
    let ja_lancada: i32 = ordem.try_get(4).unwrap_or(0);
    let kits = montada.filter(|m| *m > 0.0).unwrap_or(pedida).round() as i64;
    let rows = sqlx::query(
        "SELECT componente_codigo, quantidade::float8, fator_proporcao_qtd::float8, fator_proporcao_kits
         FROM kit_composicao WHERE kit_codigo = $1 ORDER BY componente_codigo",
    )
    .bind(&kit)
    .fetch_all(pool)
    .await
    .map_err(|e| ErroApi::interno(format!("Erro ao ler a composição: {e}")))?;
    let componentes: Vec<Componente> = rows
        .iter()
        .map(|r| Componente { codigo: r.get(0), qtd_por_kit: r.get(1), fator_qtd: r.get(2), fator_kits: r.get(3) })
        .collect();
    if componentes.is_empty() {
        return Err(ErroApi::regra(format!("O kit {kit} não tem composição no ERP; não há o que lançar.")));
    }
    Ok(OrdemCarregada { numero, kit, kits, ja_lancada: ja_lancada != 0, componentes })
}

fn texto_tipo(t: Tipo) -> &'static str {
    match t {
        Tipo::Montagem => "montagem",
        Tipo::Desmontagem => "desmontagem",
    }
}

async fn previa_lancamento_erp(
    State(state): State<Arc<AppState>>,
    Path(id): Path<i64>,
    Query(q): Query<TipoQuery>,
) -> impl IntoResponse {
    let o = match carregar_ordem(state.db.pool(), id).await {
        Ok(o) => o,
        Err(e) => return e.into_response(),
    };
    let lanc = montar_lancamento(q.tipo.unwrap_or(Tipo::Montagem), &o.kit, o.kits, &o.componentes, &o.numero);
    let ponte_ativa = escrita_kits_habilitada(state.db.pool()).await;
    Json(json!({
        "ordem": { "id": id, "numero": o.numero, "kit": o.kit, "kits": o.kits, "jaLancadaNoErp": o.ja_lancada },
        "lancamento": lanc,
        "gravaNoErp": false,
        "ponteDgiAtiva": ponte_ativa,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct LancarQuery {
    tipo: Option<Tipo>,
    confirmar: Option<bool>,
}

pub(crate) fn codigo_seguro(c: &str) -> bool {
    codigo_item_seguro(c)
}

async fn lancar_no_erp(
    State(state): State<Arc<AppState>>,
    Extension(ctx): Extension<AuthContext>,
    Path(id): Path<i64>,
    Query(q): Query<LancarQuery>,
) -> impl IntoResponse {
    if !ctx.can_edit_module("montagem_kits") {
        return ErroApi::sem_permissao("Sem permissão para alterar a Montagem de Kits.").into_response();
    }
    let pool = state.db.pool();
    let tipo = q.tipo.unwrap_or(Tipo::Montagem);
    let o = match carregar_ordem(pool, id).await {
        Ok(o) => o,
        Err(e) => return e.into_response(),
    };
    let lanc = montar_lancamento(tipo, &o.kit, o.kits, &o.componentes, &o.numero);
    if lanc.linhas.iter().any(|l| !codigo_seguro(&l.codigo)) {
        return ErroApi::invalido("Há código de item fora do padrão; o lançamento foi recusado.").into_response();
    }
    if !q.confirmar.unwrap_or(false) {
        let ponte_ativa = escrita_kits_habilitada(pool).await;
        return Json(json!({
            "previa": true,
            "ordem": { "id": id, "numero": o.numero, "kit": o.kit, "kits": o.kits, "jaLancadaNoErp": o.ja_lancada },
            "lancamento": lanc,
            "ponteDgiAtiva": ponte_ativa,
            "confirmar": "repita com confirmar=true para gravar no ERP",
        }))
        .into_response();
    }
    let ja: Option<i64> = sqlx::query_scalar(
        "SELECT id FROM kit_erp_lancamentos WHERE ordem_id = $1 AND tipo = $2 AND status = 'gravado'",
    )
    .bind(id)
    .bind(texto_tipo(tipo))
    .fetch_optional(pool)
    .await
    .unwrap_or(None);
    if ja.is_some() {
        return ErroApi::conflito(format!("A ordem {} já foi lançada no ERP como {}.", o.numero, texto_tipo(tipo)))
            .into_response();
    }
    match despachar_movimento(
        pool,
        AlvoEscritaMovimento::Kits,
        &lanc,
        texto_tipo(tipo),
        id,
        &o.numero,
        &o.kit,
        "kit_assembly_orders",
        &ctx.display_name,
    )
    .await
    {
        Ok(DespachoMovimentoOutbox::Gravado { outbox_id, resultado: res }) => {
            audit::record_domain(
                pool,
                Some(&ctx),
                "montagem_kits",
                "lancar_kit_no_erp",
                "kit_erp_lancamentos",
                &res.lancamento_id.to_string(),
                &format!("Ordem {} lançada no ERP ({}): registro {} de {}", o.numero, texto_tipo(tipo), res.n_registro, res.data_registro),
                None,
                Some(json!({ "linhas": lanc.linhas, "observacao": lanc.observacao, "outboxId": outbox_id })),
            )
            .await;
            Json(json!({
                "gravado": true,
                "enfileirado": false,
                "outboxId": outbox_id,
                "lancamentoId": res.lancamento_id,
                "dataRegistro": res.data_registro,
                "nRegistro": res.n_registro,
                "lancamento": lanc,
            }))
            .into_response()
        }
        Ok(DespachoMovimentoOutbox::Enfileirado { outbox_id, lancamento_id, motivo }) => {
            audit::record_domain(
                pool,
                Some(&ctx),
                "montagem_kits",
                "lancar_kit_no_erp",
                "kit_erp_lancamentos",
                &lancamento_id.to_string(),
                &format!("Ordem {} salva no Nexus e enfileirada na outbox DGI (#{outbox_id}): {motivo}", o.numero),
                None,
                Some(json!({ "linhas": lanc.linhas, "observacao": lanc.observacao, "outboxId": outbox_id, "enfileirado": true })),
            )
            .await;
            (
                StatusCode::ACCEPTED,
                Json(json!({
                    "gravado": false,
                    "enfileirado": true,
                    "outboxId": outbox_id,
                    "lancamentoId": lancamento_id,
                    "message": format!("Ordem {} salva no Nexus e enfileirada para sincronização externa (#{outbox_id}).", o.numero),
                    "lancamento": lanc,
                })),
            )
                .into_response()
        }
        Err(ErroIntegracaoDgi::Desligada(msg)) => ErroApi::regra(msg).into_response(),
        Err(ErroIntegracaoDgi::Indisponivel(msg) | ErroIntegracaoDgi::Falha(msg)) => {
            (StatusCode::BAD_GATEWAY, Json(json!({ "error": msg, "gravado": false }))).into_response()
        }
    }
}

#[cfg(test)]
mod testes {
    use super::*;

    fn c(cod: &str, q: f64) -> Componente {
        Componente { codigo: cod.into(), qtd_por_kit: q, fator_qtd: None, fator_kits: None }
    }

    #[test]
    fn montagem_entra_o_kit_e_saem_os_componentes() {
        let l = montar_lancamento(
            Tipo::Montagem,
            "2.11.064",
            12,
            &[c("2.13.107", 1.0), c("2.12.022", 1.0), c("9.04.083", 1.0), c("9.04.064", 0.1667)],
            "269026",
        );
        assert_eq!(l.observacao, "MONTAGEM DO KIT 2.11.064 - OM 269026");
        assert_eq!(
            l.linhas[0],
            LinhaMovimentoNexus {
                categoria: CategoriaMovimentoErp::ProdutoAcabado,
                codigo: "2.11.064".into(),
                quantidade: 12,
                direcao: DirecaoMovimento::Entrada,
            }
        );
        assert_eq!(l.linhas[1].categoria, CategoriaMovimentoErp::ProdutoAcabado);
        assert_eq!(l.linhas[1].direcao, DirecaoMovimento::Saida);
        assert_eq!(l.linhas[3].categoria, CategoriaMovimentoErp::InsumoEmbalagem);
        assert_eq!(l.linhas[4].quantidade, 3, "0,1667 x 12 = 2,0004 sobe para 3 (mesma regra da tela)");
    }

    #[test]
    fn desmontagem_inverte_entrada_e_saida() {
        let l = montar_lancamento(Tipo::Desmontagem, "10.13.003", 1, &[c("10.12.004", 1.0), c("10.11.004", 1.0)], "7");
        assert_eq!(l.observacao, "DESMONTAGEM DO KIT 10.13.003 - OM 7");
        assert_eq!(l.linhas[0].direcao, DirecaoMovimento::Saida);
        assert!(l.linhas[1..].iter().all(|x| x.direcao == DirecaoMovimento::Entrada));
    }

    #[test]
    fn fator_de_proporcao_vale_por_grupo_de_kits() {
        let comp = Componente { codigo: "9.04.064".into(), qtd_por_kit: 0.0, fator_qtd: Some(1.0), fator_kits: Some(6) };
        let l = montar_lancamento(Tipo::Montagem, "2.11.064", 12, &[comp], "1");
        assert_eq!(l.linhas[1].quantidade, 2);
    }
}
