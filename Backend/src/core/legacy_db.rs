//! Fachada de compatibilidade para rotinas de sincronização legada (implementadas em `integrations::dgi::sync_legado`).
//! Nenhum acesso direto ao SQL Server (`tiberius` ou T-SQL) vive aqui.

pub use crate::integrations::dgi::sync_legado::{
    create_database_dump, fetch_erp_stock_live, lotes_sync_ultima,
    refresh_stock_snapshot_from_erp, resync_all_insumo_snapshots_from_erp,
    resync_all_produto_stocks_from_erp, sync_from_sql_server, sync_lotes_leve,
    sync_recebe_insumos, verify_and_repair_all_stocks, verify_and_repair_insumo_stocks,
    ErpStockLive, LotesSyncResult, StockVerifyProgressEvent, StockVerifySample, SyncMode,
    SyncResult, VerifyRepairBySource, VerifyRepairResult, LOTES_SYNC_LAST_KEY, STOCK_VERIFY_EPS,
};
