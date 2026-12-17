//! Discovery Passo O — tabelas/tipos de movimento de insumos (delegado a `integrations::dgi::discovery`).

use app_lib::core::pg_db;
use app_lib::integrations::dgi::discovery::run_discover_movimentos_insumos;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = pg_db::create_pool().await?;
    run_discover_movimentos_insumos(&pool).await?;
    Ok(())
}
