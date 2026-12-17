use app_lib::core::pg_db::create_pool;
use app_lib::integrations::dgi::discovery::run_discover_recebimento_erp;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = create_pool().await.map_err(|e| anyhow::anyhow!(e))?;
    run_discover_recebimento_erp(&pool).await?;
    Ok(())
}
