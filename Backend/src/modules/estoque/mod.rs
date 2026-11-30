pub mod almoxarifado;
pub mod escrita;
pub mod estoque_diario;
pub mod estoque_geral;
pub mod movimento_nexus;
pub mod movimentos;
pub mod ordens_manuais;

pub fn router() -> axum::Router<std::sync::Arc<crate::handlers::AppState>> {
    axum::Router::new()
        .merge(almoxarifado::router())
        .merge(estoque_geral::router())
        .merge(movimentos::router())
        .merge(ordens_manuais::router())
}
