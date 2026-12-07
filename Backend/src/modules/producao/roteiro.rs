//! Roteiro do planejamento para o agente de IA (`GET /api/producao/planejamento/roteiro`).
//!
//! Mesmo modelo de `qualidade/pops/normas.rs`: texto fixo no código + as regras gerais ativas da tabela
//! `producao_regras` + a lista de ações do planejamento gerada do catálogo (`acoes()`), para nunca ficar
//! diferente do código. Só descreve o caminho; não cria regra.

use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use std::sync::Arc;

use crate::core::acao::ErroApi;
use crate::core::catalogo::Acao;
use crate::handlers::AppState;
use crate::modules::administrativo::acompanhamento_producao;
use crate::modules::producao::{
    calculo, cobertura, contexto, fila, kits, otimizador_diario, pcp_parametros, planejamento,
    regras, sequencia, verificacao_pcp,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/api/producao/planejamento/roteiro", get(roteiro_rota))
}

/// Ações do roteiro descritas para agentes (ver `core::catalogo`).
pub fn acoes() -> Vec<Acao> {
    vec![Acao::leitura(
        "roteiro_planejamento_producao",
        "planejamento_producao",
        "Roteiro do agente do planejamento: os passos para preencher um dia da semana, as regras gerais ativas e as ações do planejamento. Comece por aqui.",
        "/api/producao/planejamento/roteiro",
        vec![],
    )]
}

const PASSOS: &[&str] = &[
    "1. Protocolo Diario PCP — Passo 1 (Ontem D-1 e Tempos Reais): chame `metricas_tempos_producao` para verificar o que atrasou, gargalos reais de etapas e se ordens anteriores receberam lote ERP.",
    "2. Protocolo Diario PCP — Passo 2 (Tendencias e Higiene 80/20): chame `listar_tendencias_produtos` para identificar produtos em alta acelerada (ex.: Mascara Red) ou ruptura reprimida, e `verificar_cadastros_pcp` para checar pendencias cadastrais nao bloqueantes nos proximos 30 dias.",
    "3. Protocolo Diario PCP — Passo 3 (Kits Prontos sem Reator): chame `listar_kits_prontos_para_montar` e destaque kits com pedido aberto que ja tem componentes em estoque para montar hoje na Central de Kits.",
    "4. Protocolo Diario PCP — Passo 4 (Simular D+1 com Folga): chame `obter_parametros_pcp`, `listar_regras_producao` e `otimizar_dia_planejamento` (sem confirmar=true) para simular D+1 com folga (15% a 20%) nos tres cenarios (equilibrado, zerar_faltas, minimo_setup), validando gargalos pos-reator (rotulagem manual e envase), chegadas de compras e espaco na Expedicao. Se precisar de contexto especifico, use `contexto_produto_producao`, `obter_cobertura_semana`, `listar_fila_demandas` ou `listar_planejamento_semana`.",
    "5. Protocolo Diario PCP — Passo 5 (Gravar para Conferencia): confirme em 2 passos via `otimizar_dia_planejamento` com confirmar=true e motivo claro (folga deixada, tendencias atendidas e itens aguardando chegada de compra); todas as ordens entram como planejado para revisao e aprovacao humana. Para ajustar produto pontualmente use `gravar_ordens_planejamento`, `sugerir_sequencia_planejamento`, `enviar_para_fila` ou `simular_candidatos_cobertura`, e registre aprendizados qualitativos com `criar_regra_producao` (nunca altere regras gerais sem o Edson).",
];

fn linha_da_acao(a: &Acao) -> String {
    format!("{} — {} ({} {})", a.nome, a.descricao, a.metodo, a.caminho)
}

/// Ações do planejamento, leituras primeiro (do catálogo dos módulos que o agente usa).
fn acoes_do_planejamento() -> Vec<Acao> {
    let mut v = Vec::new();
    v.extend(acoes());
    v.extend(otimizador_diario::acoes());
    v.extend(pcp_parametros::acoes());
    v.extend(verificacao_pcp::acoes());
    v.extend(calculo::acoes());
    v.extend(kits::acoes());
    v.extend(
        acompanhamento_producao::acoes()
            .into_iter()
            .filter(|a| a.nome == "metricas_tempos_producao"),
    );
    v.extend(regras::acoes());
    v.extend(contexto::acoes());
    v.extend(planejamento::acoes());
    v.extend(sequencia::acoes());
    v.extend(fila::acoes());
    v.extend(cobertura::acoes());
    v
}

/// Monta o roteiro a partir das regras gerais ativas (texto) e do catálogo.
pub fn montar(regras_gerais: &[String]) -> Value {
    let todas = acoes_do_planejamento();
    let mut itens_acoes: Vec<String> = todas.iter().filter(|a| !a.escrita).map(linha_da_acao).collect();
    itens_acoes.extend(todas.iter().filter(|a| a.escrita).map(linha_da_acao));
    json!({
        "titulo": "Roteiro do planejamento semanal da produção",
        "blocos": [
            { "titulo": "Passos", "itens": PASSOS },
            { "titulo": "Regras gerais (ativas)", "itens": regras_gerais },
            {
                "titulo": "Como escrever",
                "itens": [
                    "Toda escrita é em 2 passos: sem confirmar=true a rota só devolve a prévia do que mudaria; com confirmar=true grava.",
                    "Toda gravação registra quem fez (operador ou agente) na auditoria. Regra e anotação não se apagam: arquivam-se.",
                    "Agentes não excluem registros (excluir_*, limpar_*): essas ações respondem 403 para agentes. Para tirar um item da fila use retirar_da_fila (com motivo); para o resto, peça a um operador. Quando um operador exclui, o motivo é obrigatório e a cópia do que foi apagado fica na auditoria.",
                    "Anotação é contexto do produto (o que o histórico ensinou); regra é o que o planejamento deve seguir.",
                ],
            },
            { "titulo": "Ações", "itens": itens_acoes },
        ],
    })
}

/// Serviço: o roteiro com as regras gerais que estão ativas agora.
pub async fn roteiro(pool: &sqlx::PgPool) -> Result<Value, ErroApi> {
    let gerais: Vec<String> = regras::listar(pool, Some("geral"), None, false)
        .await?
        .into_iter()
        .map(|r| if r.tipo == "regra" { r.texto } else { format!("(anotação) {}", r.texto) })
        .collect();
    Ok(montar(&gerais))
}

async fn roteiro_rota(State(state): State<Arc<AppState>>) -> Result<Response, ErroApi> {
    Ok((StatusCode::OK, Json(roteiro(state.db.pool()).await?)).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roteiro_tem_passos_regras_e_acoes_do_catalogo() {
        let v = montar(&["Regra um.".to_string()]);
        let blocos = v["blocos"].as_array().unwrap();
        assert!(blocos.iter().all(|b| !b["itens"].as_array().unwrap().is_empty()));
        assert_eq!(blocos[0]["titulo"], "Passos");
        assert_eq!(blocos[1]["itens"][0], "Regra um.");
        let txt = blocos.last().unwrap()["itens"].to_string();
        for esperado in [
            "/api/producao/planejamento/roteiro",
            "/api/producao/planejamento/otimizar-dia",
            "/api/producao/pcp/parametros",
            "/api/producao/pcp/verificacao-cadastros",
            "/api/producao/tendencias",
            "/api/producao/kits/prontos-para-montar",
            "/api/administrativo/acompanhamento-producao/metricas-etapas",
            "/api/producao/regras",
            "/api/producao/produtos/:codigo/contexto",
            "/api/producao/planejamento-semanal/bulk",
            "/api/producao/fila-demandas",
            "/api/producao/cobertura/simular",
            "/api/producao/planejamento/sugerir-sequencia",
        ] {
            assert!(txt.contains(esperado), "falta {esperado}");
        }
    }

    #[test]
    fn passos_citam_so_acoes_que_existem_no_catalogo() {
        let nomes: Vec<&str> = crate::core::catalogo::todas().iter().map(|a| a.nome).collect();
        let texto = PASSOS.join(" ");
        for parte in texto.split('`').skip(1).step_by(2) {
            assert!(nomes.contains(&parte), "o roteiro cita `{parte}`, que não está no catálogo");
        }
    }
}
