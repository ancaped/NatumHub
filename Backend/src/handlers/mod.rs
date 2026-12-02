pub mod configs;
pub mod imports;
pub mod kits;
pub mod estoque;
pub mod vendas;
pub mod server_manager;
pub mod vendas_cadastros;
pub mod vendas_pedidos;

pub use configs::*;
pub use imports::*;
pub use kits::*;
pub use estoque::*;
pub use vendas::*;
pub use server_manager::*;

use crate::core::db::Db;

pub struct AppState {
    pub db: Db,
}
