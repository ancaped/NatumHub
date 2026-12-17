//! Discovery: coluna de código de barras em Produtos (delegado a `integrations::dgi::discovery`).

use app_lib::core::pg_db;
use app_lib::integrations::dgi::discovery::run_discover_produtos_barcode;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = pg_db::create_pool().await?;
    run_discover_produtos_barcode(&pool).await?;
    Ok(())
}
