use futures_util::future::BoxFuture;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;

use crate::core::acao::ErroApi;

/// Categoria funcional de um item movimentado no estoque do Nexus.
/// A tradução para tabelas legadas do DGI ocorre exclusivamente em `integrations::dgi::tradutor`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CategoriaMovimentoErp {
    ProdutoAcabado,
    InsumoEmbalagem,
}

/// Direção canônica de movimentação no Nexus.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DirecaoMovimento {
    Entrada,
    Saida,
}

/// Linha de movimento no modelo limpo do Nexus (sem termos ou colunas internas do DGI).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinhaMovimentoNexus {
    pub categoria: CategoriaMovimentoErp,
    pub codigo: String,
    pub quantidade: i64,
    pub direcao: DirecaoMovimento,
}

/// Solicitação limpa de gravação de lote de movimentos (ex.: montagem de kit ou conversão).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SolicitacaoMovimentoNexus {
    pub observacao: String,
    pub linhas: Vec<LinhaMovimentoNexus>,
}

/// Alvo funcional da escrita de movimentos no DGI (controlado por chave própria).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlvoEscritaMovimento {
    Kits,
    Conversao,
}

/// Dados de laudo físico-químico aprovados no Nexus para espelhamento no DGI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaudoQualidadeNexus {
    pub analysis_id: String,
    pub batch: String,
    pub ph: f64,
    pub viscosidade: f64,
    pub densidade: f64,
    pub fabricado_por: String,
    pub autorizado_por: String,
    pub responsavel: String,
}

/// Chaves liga/desliga da Ponte DGI persistidas em `settings`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChavesIntegracaoDgi {
    pub leitura_dgi: bool,
    pub escrita_kits: bool,
    pub escrita_conversao: bool,
    pub escrita_fisco: bool,
}

impl Default for ChavesIntegracaoDgi {
    fn default() -> Self {
        Self {
            leitura_dgi: true,
            escrita_kits: true,
            escrita_conversao: true,
            escrita_fisco: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultadoGravacaoDgi {
    pub lancamento_id: i64,
    pub data_registro: String,
    pub n_registro: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultadoLaudosDgi {
    pub updated_count: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ErroIntegracaoDgi {
    Desligada(String),
    Indisponivel(String),
    Falha(String),
}

impl ErroIntegracaoDgi {
    pub fn mensagem(&self) -> &str {
        match self {
            Self::Desligada(m) | Self::Indisponivel(m) | Self::Falha(m) => m,
        }
    }
}

impl From<ErroIntegracaoDgi> for ErroApi {
    fn from(value: ErroIntegracaoDgi) -> Self {
        match value {
            ErroIntegracaoDgi::Desligada(m) => ErroApi::regra(m),
            ErroIntegracaoDgi::Indisponivel(m) | ErroIntegracaoDgi::Falha(m) => ErroApi::interno(m),
        }
    }
}

/// Interface isolada da integração DGI para permitir testes sem SQL Server real.
pub trait DgiGateway: Send + Sync {
    fn gravar_movimentos<'a>(
        &'a self,
        pool: &'a PgPool,
        alvo: AlvoEscritaMovimento,
        solicitacao: &'a SolicitacaoMovimentoNexus,
        tipo_txt: &'a str,
        ordem_id: i64,
        numero: &'a str,
        produto: &'a str,
        tabela_ordem: &'a str,
        operador: &'a str,
    ) -> BoxFuture<'a, Result<ResultadoGravacaoDgi, ErroIntegracaoDgi>>;

    fn lancar_laudos<'a>(
        &'a self,
        pool: &'a PgPool,
        laudos: &'a [LaudoQualidadeNexus],
    ) -> BoxFuture<'a, Result<ResultadoLaudosDgi, ErroIntegracaoDgi>>;

    #[allow(clippy::too_many_arguments)]
    fn gravar_movimentos_com_registro<'a>(
        &'a self,
        pool: &'a PgPool,
        alvo: AlvoEscritaMovimento,
        solicitacao: &'a SolicitacaoMovimentoNexus,
        tipo_txt: &'a str,
        ordem_id: i64,
        numero: &'a str,
        produto: &'a str,
        tabela_ordem: &'a str,
        operador: &'a str,
        _lancamento_id_existente: Option<i64>,
    ) -> BoxFuture<'a, Result<ResultadoGravacaoDgi, ErroIntegracaoDgi>> {
        self.gravar_movimentos(
            pool,
            alvo,
            solicitacao,
            tipo_txt,
            ordem_id,
            numero,
            produto,
            tabela_ordem,
            operador,
        )
    }
}

/// Implementação de produção usando SQL Server via `integrations::dgi`.
pub struct RealDgiGateway;

impl DgiGateway for RealDgiGateway {
    fn gravar_movimentos<'a>(
        &'a self,
        pool: &'a PgPool,
        alvo: AlvoEscritaMovimento,
        solicitacao: &'a SolicitacaoMovimentoNexus,
        tipo_txt: &'a str,
        ordem_id: i64,
        numero: &'a str,
        produto: &'a str,
        tabela_ordem: &'a str,
        operador: &'a str,
    ) -> BoxFuture<'a, Result<ResultadoGravacaoDgi, ErroIntegracaoDgi>> {
        Box::pin(super::escrita::gravar_lancamento_movimentos_com_registro(
            pool,
            alvo,
            solicitacao,
            tipo_txt,
            ordem_id,
            numero,
            produto,
            tabela_ordem,
            operador,
            None,
        ))
    }

    fn gravar_movimentos_com_registro<'a>(
        &'a self,
        pool: &'a PgPool,
        alvo: AlvoEscritaMovimento,
        solicitacao: &'a SolicitacaoMovimentoNexus,
        tipo_txt: &'a str,
        ordem_id: i64,
        numero: &'a str,
        produto: &'a str,
        tabela_ordem: &'a str,
        operador: &'a str,
        lancamento_id_existente: Option<i64>,
    ) -> BoxFuture<'a, Result<ResultadoGravacaoDgi, ErroIntegracaoDgi>> {
        Box::pin(super::escrita::gravar_lancamento_movimentos_com_registro(
            pool,
            alvo,
            solicitacao,
            tipo_txt,
            ordem_id,
            numero,
            produto,
            tabela_ordem,
            operador,
            lancamento_id_existente,
        ))
    }

    fn lancar_laudos<'a>(
        &'a self,
        pool: &'a PgPool,
        laudos: &'a [LaudoQualidadeNexus],
    ) -> BoxFuture<'a, Result<ResultadoLaudosDgi, ErroIntegracaoDgi>> {
        Box::pin(super::escrita::lancar_laudos_lotes(pool, laudos))
    }
}
