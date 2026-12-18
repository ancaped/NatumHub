# Plano de Desacoplamento do DGI (`refactor/decouple-dgi`)

> Documento vivo da migração incremental do Nexus para independência completa do SQL Server do ERP legado (**DGI**), preservando 100% da operação atual da fábrica durante a convivência.

---

## Checklist Executivo

- [x] **Fase 1** — Mapa completo de dependências DGI, classificação de risco/vazamento e ordem de desacoplamento
- [x] **Fase 2** — Camada única tradutora (`Backend/src/integrations/dgi/`) + proibição de `tiberius`/SQL DGI fora dela + eliminação de vazamentos no domínio/frontend + teste de arquitetura
- [x] **Fase 3** — Leituras operacionais 100% no Postgres do Nexus (sem chamadas bloqueantes em tempo real ao SQL Server) + tolerância à indisponibilidade do DGI
- [x] **Fase 4** — Escritas independentes (`dgi_outbox` com idempotência, retry e log de falhas) para Kits, Conversão e Físico-Química + chaves de desligamento por módulo

---

## Fase 1 — Mapa Completo de Dependências do DGI

### 1.1 Inventário de pontos que acessam SQL Server ou vazam DGI

| # | Módulo Nexus | Arquivo / Ponto | Tipo | Tabelas/Objetos DGI | Vazamento para Domínio / Frontend | Risco & Dependência Operacional |
|---|---|---|---|---|---|---|
| 1 | Núcleo / Integração | `Backend/src/modules/ponte_dgi/mod.rs` | Leitura + Escrita (`tiberius`) | `ENTDEV`, `ENTDEVINS`, `Produtos`, `Insumos`, `Lotes` | Parcial — recebe `kits_erp::Lancamento` com `tabela: "ENTDEV"\|"ENTDEVINS"` e `tipo_es: "E"\|"S"`; monta `UPDATE Lotes` por concatenação (`format!`) | **Alto** (ponto de conexão + escrita ativa de Kits, Conversão e Laudos) |
| 2 | Núcleo / Sync ERP | `Backend/src/core/legacy_db.rs` | Leitura (`tiberius`) + Escrita PG | `Produtos`, `Insumos`, `Materiais`, `Fornecedores`, `Clientes`, `Composicao`, `Kits`, `COMPRAS1/2`, `VENDAS1/2`, `PedidoCpa1/2`, `Pedidos1/2`, `Lotes`, `Lotes_Baixas`, `ENTDEVINS`, `Recebe_Insumos`, `Recebe_Insumos_Rel` | **Alto** — `tiberius::Client`/`Row` e queries `WITH (NOLOCK)` misturados no módulo `core`; status crus (`c_status`, `PP/LB/EX/CF/AL/FT/CA/T`, `PG/PR/RP/EN/EA`) gravados no PG | **Crítico** (alimenta espelho PG e `verify_and_repair_all_stocks`) |
| 3 | Estoque — Contagem | `Backend/src/modules/estoque/estoque_geral/listas.rs` (`saldo_do_erp`) | Leitura síncrona em tempo real (via `legacy_db::refresh_stock_snapshot_from_erp`) | `Insumos`, `Materiais`, `Produtos`, `VENDAS2`, `Lotes`, `Lotes_Baixas` | Usa `saldo_do_erp` direto; **retorna HTTP 502** se o SQL Server estiver offline ao incluir item ou atualizar saldos | **Alto** (trava contagem física se DGI estiver fora/lento) |
| 4 | Estoque — Produtos (Drawer) | `Backend/src/handlers/estoque.rs` (`get_product_detalhes`) | Leitura em tempo real (timeout 2s via `legacy_db::refresh_stock_snapshot_from_erp`) | `Produtos`, `VENDAS2`, `Lotes`, `Lotes_Baixas` | Chama `refresh_stock_snapshot_from_erp` a cada abertura do Drawer | **Baixo-Médio** (degrada silente após 2s, mas gera latência no Drawer quando DGI está offline) |
| 5 | Compras — Item (Drawer) | `Backend/src/modules/compras/planejamento/handlers.rs` (`get_item_details`) | Leitura em tempo real (timeout 2s via `legacy_db::refresh_stock_snapshot_from_erp`) | `Insumos`, `Materiais` | Chama `refresh_stock_snapshot_from_erp` a cada abertura do Drawer | **Baixo-Médio** (gera atraso de 2s quando DGI está inacessível) |
| 6 | Qualidade — Recebimento MP | `Backend/src/modules/qualidade/recebimento_mp/handlers.rs` (`sync_erp_recebimentos`) | Leitura (`legacy_db::sync_recebe_insumos`) | `Recebe_Insumos` | Rota operacional chama `core::legacy_db` diretamente; falha com 500 se DGI estiver offline | **Baixo** (operação sob demanda; leitura diária já usa `erp_recebimentos_insumos` no PG) |
| 7 | Configurações — Sync & Auditoria | `Backend/src/handlers/imports.rs`, `configuracoes/admin_handlers.rs`, `configuracoes/erp_sync_scheduler.rs`, `Backend/src/lib.rs` | Leitura / Orquestração (`legacy_db`) | Todas as tabelas de sync + `STOCK_VERIFY_EPS` | Referenciam `legacy_db::*` diretamente nas rotas HTTP e scheduler | **Médio** (rotas de administração/sync e jobs em background) |
| 8 | Produção — Montagem de Kits | `Backend/src/modules/producao/kits_erp.rs` + `Backend/src/handlers/kits.rs` | Escrita síncrona no DGI (via `ponte_dgi`) | `ENTDEV`, `ENTDEVINS`, `Produtos`, `Insumos` | **Alto** — `LinhaErp` usa `"ENTDEV"` / `"ENTDEVINS"` e `"E"` / `"S"` no domínio e no Drawer (`LancarKitErpDrawer.tsx`); `POST` falha se SQL Server cair | **Médio-Alto** (`movimento_nexus` já atualiza PG na conclusão, mas lançamento ERP depende do SQL Server online) |
| 9 | Produção — Conversão (Vira) | `Backend/src/modules/producao/vira_erp.rs` + `Backend/src/handlers/kits.rs` | Escrita síncrona no DGI (via `ponte_dgi`) | `ENTDEV`, `ENTDEVINS`, `Produtos`, `Insumos` | **Alto** — reutiliza `LinhaErp` com `"ENTDEV"`/`"ENTDEVINS"` e `"E"`/`"S"` no domínio e UI | **Médio-Alto** (mesmo perfil de Kits) |
| 10 | Qualidade — Físico-Química | `Backend/src/modules/hub_api/fisco.rs` (`lancar_laudos_no_erp`) | Escrita síncrona no DGI (via `ponte_dgi::lancar_laudos_lotes`) | `Lotes` | Envia `LaudoLoteDgi` direto do handler HTTP; falha se SQL Server estiver indisponível | **Médio** (laudo já fica no PG, espelho no DGI travava sem fila) |
| 11 | Estoque — Movimentação & UI | `Frontend/src/modules/estoque/components/MovimentacaoInsumoTab.tsx`, `Frontend/src/modules/geral/configuracoes/ImportacoesServidorPanel.tsx` | Somente leitura PG / Config UI | — | Textos de UI mencionam siglas internas do DGI (`ENTDEVINS`, `ENTDEV`) | **Baixo** (cosmético/vazamento semântico na UI) |
| 12 | Scripts / CLIs (`bin/`) | `discover_movimentos_insumos.rs`, `discover_produtos_barcode.rs`, `discover_recebimento_erp.rs`, `run_import_recebimento_mp.rs`, `run_sync.rs` | Leitura (`connect_sql_server` + SQL direto) | `Insumos`, `Produtos`, `Lotes_Baixas`, `Recebe_Insumos`, `Recebe_Insumos_Rel` | Queries DGI e `WITH (NOLOCK)` direto nos binários | **Baixo** (ferramentas CLI fora do fluxo web de produção) |
| 13 | Vendas / Fiscal / NF-e / Tiny | `handlers/vendas.rs`, `handlers/vendas_pedidos.rs`, `core/sales_open.rs`, `modules/vendas_online/*`, `modules/financeiro/*`, `legacy_db.rs` (Passos E, J, K, M, N) | Leitura DGI (`COMPRAS1/2`, `VENDAS1/2`, `Pedidos1/2`, `PedidoCpa1/2`) + API Tiny | `COMPRAS1/2`, `VENDAS1/2`, `Pedidos1/2`, `PedidoCpa1/2` | `sales_orders` e `purchase_orders` já têm `status_nexus` (`144_e10...sql`), mas ainda carregam `c_status` legado (`PP/LB/EX/CF/AL/FT/CA/T`); deduplicação Tiny NF série 2 depende do espelho DGI | **Crítico / Fiscal — ÚLTIMO** (faturamento/NF e relatórios comerciais) |

### 1.2 O que já é independente (base aproveitada sem duplicação)
- `Backend/src/modules/estoque/movimento_nexus.rs`: já grava movimentos locais Nexus-first em `stock_movements` (`origem = 'nexus'`, `sincronizado_erp = FALSE`, idempotente por `referencia_chave`).
- `Backend/src/core/sales_open.rs` e `Backend/src/handlers/vendas_pedidos.rs`: já usam contrato canônico `status_nexus` (`aberto`, `em_separacao`, `faturado`, `despachado`, `cancelado`) com `origem = 'erp' | 'nexus' | 'ecommerce'`.
- `Backend/src/modules/ponte_dgi/mod.rs`: já concentra `connect_sql_server` e as chaves liga/desliga (`leitura_dgi`, `escrita_kits`, `escrita_conversao`, `escrita_fisco`).

---

## Ordem de Desacoplamento (Menor Risco → Fiscal por Último)

1. **Infraestrutura e Camada Tradutora (`integrations/dgi`) + Guarda de Arquitetura**:
   Mover 100% de `tiberius`, strings SQL de SQL Server e tradução de tabelas/status DGI para `Backend/src/integrations/dgi/`. Manter `ponte_dgi` e `core::legacy_db` como adaptadores finos sem acesso direto ao SQL Server.
2. **Eliminação de vazamentos no Domínio & Frontend (`kits_erp`, `vira_erp`, `fisco`, `LancarKitErpDrawer`, UI)**:
   Substituir `"ENTDEV"` / `"ENTDEVINS"` / `"E"` / `"S"` por enums/tipos do domínio Nexus (`DestinoEstoqueErp::ProdutoAcabado | Insumo`, `DirecaoMovimento::Entrada | Saida`).
3. **Estoque — Contagem (`listas.rs`) & Detalhes de Produto/Insumo (`estoque.rs`, `compras/planejamento/handlers.rs`)**:
   Remover consultas síncronas ao SQL Server no caminho crítico da UI; ler exclusivamente do Postgres do Nexus (`stock_snapshots`, `estoque_atual`, `movimentos_estoque`) com tolerância total à indisponibilidade do DGI.
4. **Qualidade — Recebimento MP (`recebimento_mp/handlers.rs`) & Config/Sync (`imports.rs`, `admin_handlers.rs`, `erp_sync_scheduler.rs`)**:
   Consumir somente a interface do adaptador `integrations/dgi`, degradando graciosamente quando a ponte estiver desligada ou o SQL Server indisponível.
5. **Escritas Assíncronas com Outbox (`dgi_outbox`) — Kits, Conversão e Físico-Química**:
   Gravar o estado/intenção primeiro no Postgres do Nexus (`dgi_outbox`), espelhar para o DGI de forma idempotente com retry/backoff e log de falhas via worker em background (mantendo execução imediata opcional quando online e enfileiramento automático ou sob flag sem quebrar a operação).
6. **Fiscal / NF-e e Comercial Legado (ÚLTIMA FASE — NÃO DESLIGAR AGORA)**:
   `VENDAS1/2`, `COMPRAS1/2`, `Pedidos1/2`, deduplicação de NF série 2 (`vendas_online`) e faturamento (`n_nota_fiscal`) permanecem isolados por trás de `integrations/dgi` / Tiny para revisão humana específica antes de qualquer corte fiscal.

---

## Decisões de Arquitetura Tomadas

- **Compatibilidade da API durante a transição:** Endpoints existentes (`/api/kits/orders/:id/lancamento-erp`, `/api/turnovers/orders/:id/lancamento-erp`, `/api/hub/fisco/lancar-erp`, `/api/import/ponte-dgi`) preservam o contrato esperado pelo frontend, evoluindo os campos internos para o modelo limpo do Nexus (`categoriaItem`, `direcao`, `enfileirado`) sem quebrar fluxos em uso.
- **Unificação de `ponte_dgi` e `integrations/dgi`:** Em vez de duplicar dois conectores, `Backend/src/integrations/dgi/` passa a ser o **único** diretório autorizado a importar `tiberius` e montar queries T-SQL do DGI. `modules::ponte_dgi` reexporta/expõe o router HTTP `/api/import/ponte-dgi` e o catálogo de ações delegando a `integrations::dgi`.
- **Segurança em `lancar_laudos_lotes`:** Substituição de interpolação SQL (`format!`) em `UPDATE Lotes` por parâmetros vinculados (`@P1..@P7`) no `tiberius`.
- **Migração SQL aditiva:** `158_dgi_outbox.sql` cria apenas a nova tabela `dgi_outbox` e índices (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`), sem alterar ou remover dados legados.

---

## Log de Execução por Fase

### Fase 2 (Concluída)
- Criado `Backend/src/integrations/dgi/` (`mod.rs`, `contrato.rs`, `tradutor.rs`, `client.rs`, `escrita.rs`, `discovery.rs`, `sync_legado.rs`, `arquitetura_tests.rs`).
- `Backend/src/core/legacy_db.rs` e `Backend/src/modules/ponte_dgi/mod.rs` reduzidos a fachadas finas delegando a `integrations::dgi`.
- `kits_erp.rs`, `vira_erp.rs`, `handlers/kits.rs`, `hub_api/fisco.rs` e UI (`LancarKitErpDrawer.tsx`, `MovimentacaoInsumoTab.tsx`, `ImportacoesServidorPanel.tsx`) migrados para o contrato limpo do Nexus (`CategoriaMovimentoErp`, `DirecaoMovimento`, `LaudoQualidadeNexus`), sem `ENTDEV`/`ENTDEVINS`.
- Scripts CLI (`bin/discover_*.rs`, `bin/run_import_recebimento_mp.rs`) migrados para `integrations::dgi::discovery`.
- Testes de arquitetura em `arquitetura_tests.rs` bloqueiam `tiberius`, `connect_sql_server`, `conectar_leitura`, hints/SQL DGI fora de `integrations/dgi/` e vazamento de `ENTDEV`/`ENTDEVINS` no domínio/UI.

### Fase 3 (Concluída)
- `Backend/src/modules/estoque/estoque_geral/listas.rs`: contagem física (`inserir_itens`, `atualizar_saldos`) agora lê saldos diretamente do Postgres (`stock_snapshots` para insumos/embalagens e `estoque_atual` para produtos, com fallback seguro), eliminando dependência do SQL Server e HTTP 502; testes unitários adicionados (`contagem_de_produtos_prioriza_estoque_atual_e_faz_fallback`, `contagem_de_insumos_prioriza_stock_snapshots_e_usa_fallback_seguro`).
- `Backend/src/handlers/estoque.rs` (`get_product_detalhes`) e `Backend/src/modules/compras/planejamento/handlers.rs` (`get_item_details`): removidas as chamadas síncronas bloqueantes (`tokio::time::timeout(2s, refresh_stock_snapshot_from_erp)`) na abertura de Drawers — leitura 100% instantânea do Postgres alimentado pelo sync em background.
- `Backend/src/modules/qualidade/recebimento_mp/handlers.rs` (`sync_erp_recebimentos`): agora respeita `integrations::dgi::client::leitura_habilitada` e devolve `503 Service Unavailable` amigável se a ponte estiver desligada ou o DGI inacessível.
- Teste de arquitetura `modulos_operacionais_nao_fazem_leitura_ao_vivo_no_dgi` impede reintrodução de consultas síncronas ao DGI em `handlers/estoque.rs`, `estoque/`, `compras/`, `producao/` e `expedicao/`.

### Fase 4 (Concluída)
- Criada migração aditiva `Backend/supabase/158_dgi_outbox.sql` (`dgi_outbox` com `chave_idempotencia` única, `tentativas`, `max_tentativas`, `proxima_tentativa_em`, `ultimo_erro`, `historico_erros`, `resultado`, `processado_em`) e registrada em `postgres_bootstrap/commands.rs`.
- Criado `Backend/src/integrations/dgi/outbox.rs`:
  - `despachar_movimento_com_gateway` e `despachar_laudos_com_gateway`: gravam estado/intenção primeiro no Postgres (`kit_erp_lancamentos` + `dgi_outbox`) com idempotência, tentam espelhar imediatamente via `&dyn DgiGateway`, e em indisponibilidade do SQL Server deixam na fila com backoff exponencial (30s → 60s → 120s → ... → 3600s) e log em `historico_erros`.
  - Worker em background (`start_dgi_outbox_worker`, ciclo de 30s) registrado em `Backend/src/server.rs`, respeitando as chaves `escrita_kits`, `escrita_conversao` e `escrita_fisco` (se desligadas, não chama DGI nem consome tentativas).
- Endpoints de supervisão e diagnóstico em `modules/ponte_dgi/mod.rs` (com ações cadastradas no `core::catalogo`): `GET /api/import/ponte-dgi/resumo`, `GET /api/import/ponte-dgi/outbox` e `POST /api/import/ponte-dgi/outbox/processar?confirmar=true`.
- `LancarKitErpDrawer.tsx` exibe confirmação neutra sem citar DGI ou Ponte DGI.

### Fechamento & Centralização Administrativa (Concluído)
- **Validação em PostgreSQL local/temporário:** migração `158_dgi_outbox.sql` aplicada em base limpa e reexecutada com idempotência total; os testes `outbox_enfileira_quando_dgi_offline_e_conclui_no_retry_com_fake_gateway` e `chaves_ponte_dgi_persistem_e_bloqueiam_leitura_e_escrita` passaram integralmente em PostgreSQL isolado (`NEXUS_TEST_DATABASE_URL`).
- **Limpeza das telas operacionais:** removidas menções a `Ponte DGI` e `SQL Server` em `estoque`, `producao`, `qualidade` e `vendas` (`LancarKitErpDrawer.tsx`, `QualidadeRecebimentoMpView.tsx`, `ClientesTab.tsx`), protegidas por novo teste em `arquitetura_tests.rs` (`telas_operacionais_nao_citam_ponte_dgi_ou_sql_server`).
- **Tela administrativa centralizada (`Configurações → Integrações → Ponte DGI`):** criado `PonteDgiPanel.tsx` (+ `AuditoriaEstoquePanel.tsx` e `ponteDgiHelpers.ts`) unificando em uma só tela:
  1. **Saúde e Chaves da Ponte** (online/offline/desligado, última sincronização geral/lotes e switches em 2 passos).
  2. **O que o Nexus envia (Fila Outbox)** (contadores, filtros `pendente`/`enviado`/`erro`, histórico de falhas em `<Drawer>` e reprocessamento manual).
  3. **O que o Nexus importa e converte para o Postgres** (fluxos, origem legado → tabelas Postgres, volume e selo de independência vs dependência fiscal), além das sub-abas unificadas de **Importações & Agendamento** e **Auditoria Hub × ERP**.
- Conferência visual no navegador headless aprovada em desktop (`1366×768`) e celular (`390×844`) sem estouro horizontal (screenshots salvos em `.screens/`).

---

## O que permanece acoplado para revisão humana (Fiscal / NF-e e Sync de Retorno)
- **Fiscal / NF-e / Faturamento (`VENDAS1/2`, `COMPRAS1/2`, `Pedidos1/2`, `n_nota_fiscal`, série 2 do Tiny):** leitura isolada por trás de `integrations::dgi::sync_legado`, mantida ativa para não impactar emissão de NF-e, conciliação e histórico comercial até validação contábil/fiscal explícita.
- **Sync de retorno e auditoria (`sync_from_sql_server`, `sync_lotes_leve`, `verify_and_repair_all_stocks`):** permanecem em background via `erp_sync_scheduler` / Configurações → Integrações → Ponte DGI, controláveis pela chave `leitura_dgi`. Desligar `leitura_dgi` desativa syncs agendados sem quebrar a operação das telas do Nexus.
- **Migração `158_dgi_outbox.sql`:** aditiva e idempotente (`CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`); aplicada automaticamente pelo `postgres_bootstrap` no startup.
