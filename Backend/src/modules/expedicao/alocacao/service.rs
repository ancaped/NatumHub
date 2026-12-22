use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use chrono::{Local, NaiveDate};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool, Row};

use crate::core::acao::{corpo_acao, executar_em_2_passos, exigir_motivo, ErroApi, RespostaAcao};
use crate::core::regras_produto::{
    atendimento_efetivo, carregar_pais_categorias, categoria_raiz, e_base, peso_unitario_kg,
    situacao_do_status_legado,
};
use crate::core::sales_open::{fetch_residual_map, DEFAULT_SALES_FALTAS_DAYS};
use crate::modules::geral::audit;
use crate::modules::geral::auth::models::AuthContext;

use super::calculo::{
    acesso_equipamento_por_cota, agrupar_insumos_caixa_nao_vinculados, aplicar_curva_abc, arred2,
    avaliar_estabilidade_vao, calcular_alvo_estoque_caixas, calcular_camadas_compat_vao,
    calcular_cotas_base_andares, calcular_necessidades_caixas, calcular_peso_caixa_com_tara_kg,
    calcular_tarefas_reposicao_fefo, calcular_unidades_op, classificar_empilhamento,
    classificar_espaco_op, classificar_estabilidade_picking, classificar_validade_fefo,
    definir_grupo_alocacao, diagnosticar_completude_caixa, e_cliente_atacadista,
    eh_vao_fora_medicao_real, elegibilidade_abc_efetiva, extrair_campo_details_erp,
    linhas_efetivas_vao,
    normalizar_orientacao_modo, parse_unidades_details_erp, produto_pertence_a_linhas,
    resolver_geometria_leitura, rotulo_e_ordem_status_erp, situacao_alocacao_produto_global,
    status_erp_op_aberto, sugerir_alocacao_com_config, sugerir_validade_padrao_24m,
    AlocacaoExistente, GeometriaAlocacao, SugerirConfig, FOLGA_LARGURA_PALETE_PADRAO_CM,
    TARA_PALETE_PBR_KG,
};
use super::models::*;

fn normalizar_zona(raw: Option<&str>) -> String {
    match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
        Some("afastado") | Some("secundario") | Some("secundário") => "afastado".to_string(),
        _ => "nobre".to_string(),
    }
}

fn normalizar_linhas_permitidas(raw: Option<Vec<String>>) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for item in raw.unwrap_or_default() {
        let t = item.trim().to_string();
        if !t.is_empty() && seen.insert(t.clone()) {
            out.push(t);
        }
    }
    out
}

fn pos_finito(v: f64) -> bool {
    v.is_finite() && v > 0.0
}

fn nao_neg_finito(v: f64) -> bool {
    v.is_finite() && v >= 0.0
}

fn str_trim(s: Option<&str>) -> Option<String> {
    s.map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_string)
}

fn validar_papel(papel: &str) -> Result<String, ErroApi> {
    let p = papel.trim().to_ascii_lowercase();
    match p.as_str() {
        "picking" | "pulmao" => Ok(p),
        _ => Err(ErroApi::invalido("Papel da posição deve ser 'picking' ou 'pulmao'.")),
    }
}

fn validar_tipo_ocupacao(raw: &str) -> Result<String, ErroApi> {
    let t = raw.trim().to_ascii_lowercase();
    match t.as_str() {
        "padrao" | "misto" | "reservado" => Ok(t),
        _ => Err(ErroApi::invalido(
            "Tipo do vão deve ser 'padrao', 'misto' ou 'reservado'.",
        )),
    }
}

fn slug_id(prefix: &str) -> String {
    format!("{prefix}_{}", uuid::Uuid::new_v4().simple())
}

async fn registrar_auditoria(
    pool: &PgPool,
    ctx: &AuthContext,
    acao: &str,
    entidade: &str,
    entidade_id: &str,
    resumo: &str,
    antes: Option<Value>,
    depois: Option<Value>,
) {
    audit::record_domain(
        pool,
        Some(ctx),
        "expedicao_alocacao",
        acao,
        entidade,
        entidade_id,
        resumo,
        antes,
        depois,
    )
    .await;
}

/// Helper genérico para exclusão em 2 passos: prévia sem exigir motivo; confirmação exige motivo, apaga e audita cópia completa.
async fn excluir_em_2_passos(
    pool: &PgPool,
    ctx: &AuthContext,
    acao: &'static str,
    entidade: &str,
    o_que: &str,
    resumo: &str,
    id: &str,
    copia_sql: &'static str,
    delete_sql: &'static str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let motivo_limpo = exigir_motivo(confirmar, motivo, o_que)?;
    let id_owned = id.to_string();
    let o_que_owned = o_que.to_string();

    let r = executar_em_2_passos(pool, acao, confirmar, move |tx| {
        Box::pin(async move {
            let copia: Option<Value> = sqlx::query_scalar(copia_sql)
                .bind(&id_owned)
                .fetch_optional(&mut **tx)
                .await?
                .flatten();
            let Some(copia) = copia else {
                return Err(ErroApi::nao_encontrado(format!("Não encontrei {o_que_owned}.")));
            };
            sqlx::query(delete_sql).bind(&id_owned).execute(&mut **tx).await?;
            Ok(json!({ "id": id_owned, "item": copia }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            acao,
            entidade,
            id,
            &format!("{resumo}: {motivo_limpo}"),
            Some(json!({ "motivo": motivo_limpo, "copia": r.resultado["item"] })),
            None,
        )
        .await;
    }
    Ok(r)
}

struct EstruturaBaseRow {
    id: String,
    nome: String,
    descricao: Option<String>,
    galpao: String,
    zona: String,
    linhas_permitidas: Vec<String>,
    estrado_largura_cm: f64,
    estrado_comprimento_cm: f64,
    folga_largura_palete_cm: f64,
    picking_min_caixas: i32,
    teto_caixas_sku: i32,
    ordem: i32,
    ativo: bool,
}

async fn carregar_estruturas_base(pool: &PgPool) -> Result<Vec<EstruturaBaseRow>, ErroApi> {
    let rows = sqlx::query(
        "SELECT id, nome, descricao, galpao, zona, linhas_permitidas, \
                estrado_largura_cm, estrado_comprimento_cm, \
                COALESCE(folga_largura_palete_cm, 5.0)::double precision AS folga_largura_palete_cm, \
                COALESCE(picking_min_caixas, 2)::int AS picking_min_caixas, \
                COALESCE(teto_caixas_sku, 400)::int AS teto_caixas_sku, \
                ordem, ativo \
         FROM expedicao_estruturas ORDER BY ordem ASC, nome ASC",
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| EstruturaBaseRow {
            id: r.get("id"),
            nome: r.get("nome"),
            descricao: r.get("descricao"),
            galpao: r.get("galpao"),
            zona: r.get("zona"),
            linhas_permitidas: r.get::<Option<Vec<String>>, _>("linhas_permitidas").unwrap_or_default(),
            estrado_largura_cm: r.get("estrado_largura_cm"),
            estrado_comprimento_cm: r.get("estrado_comprimento_cm"),
            folga_largura_palete_cm: r.get("folga_largura_palete_cm"),
            picking_min_caixas: r.get("picking_min_caixas"),
            teto_caixas_sku: r.get("teto_caixas_sku"),
            ordem: r.get("ordem"),
            ativo: r.get("ativo"),
        })
        .collect())
}

fn montar_estruturas_com_ocupacao(
    est_rows: Vec<EstruturaBaseRow>,
    todas_posicoes: &[Posicao],
    itens_por_pos_global: &HashMap<String, Vec<AlocacaoItemView>>,
) -> Vec<Estrutura> {
    let mut stats: HashMap<String, (usize, usize, f64, usize)> = HashMap::new();
    for pos in todas_posicoes {
        if !pos.ativo || eh_vao_fora_medicao_real(pos) {
            continue;
        }
        let itens = itens_por_pos_global.get(&pos.id);
        let itens_count = itens.map_or(0, Vec::len);
        let larg_ocupada: f64 = itens.map_or(0.0, |v| {
            v.iter()
                .filter(|i| i.empilhado_sobre.is_none())
                .map(|i| i.largura_ocupada_cm)
                .sum()
        });
        let pct = if itens_count == 0 && pos.tipo_ocupacao == "misto" {
            pos.ocupacao_manual_pct.unwrap_or(50.0).clamp(0.0, 100.0)
        } else if itens_count == 0 && pos.tipo_ocupacao == "reservado" {
            0.0
        } else if pos.largura_cm > 0.0 {
            ((larg_ocupada / pos.largura_cm) * 100.0).min(100.0)
        } else {
            0.0
        };
        let entry = stats.entry(pos.estrutura_id.clone()).or_insert((0, 0, 0.0, 0));
        entry.0 += 1;
        if itens_count > 0 || pos.tipo_ocupacao == "misto" || pos.tipo_ocupacao == "reservado" {
            entry.1 += 1;
        }
        entry.2 += pct;
        if !pos.altura_medida {
            entry.3 += 1;
        }
    }

    est_rows
        .into_iter()
        .map(|r| {
            let (total_posicoes, posicoes_ocupadas, soma_pct, posicoes_altura_nao_medida) =
                stats.get(&r.id).copied().unwrap_or((0, 0, 0.0, 0));
            let ocupacao_media_pct = if total_posicoes > 0 {
                arred2(soma_pct / (total_posicoes as f64))
            } else {
                0.0
            };
            Estrutura {
                id: r.id,
                nome: r.nome,
                descricao: r.descricao,
                galpao: r.galpao,
                zona: r.zona,
                linhas_permitidas: r.linhas_permitidas,
                estrado_largura_cm: r.estrado_largura_cm,
                estrado_comprimento_cm: r.estrado_comprimento_cm,
                folga_largura_palete_cm: r.folga_largura_palete_cm,
                picking_min_caixas: r.picking_min_caixas,
                teto_caixas_sku: r.teto_caixas_sku,
                ordem: r.ordem,
                ativo: r.ativo,
                total_posicoes,
                posicoes_ocupadas,
                ocupacao_media_pct,
                posicoes_altura_nao_medida,
            }
        })
        .collect()
}

fn pos_from_row(r: &sqlx::postgres::PgRow) -> Posicao {
    Posicao {
        id: r.get("id"),
        estrutura_id: r.get("estrutura_id"),
        codigo: r.get("codigo"),
        coluna: r.get("coluna"),
        coluna_ordem: r.get("coluna_ordem"),
        nivel: r.get("nivel"),
        andar: r.get("andar"),
        lado: r.get("lado"),
        papel: r.get("papel"),
        largura_cm: r.get("largura_cm"),
        comprimento_cm: r.get("comprimento_cm"),
        altura_cm: r.get("altura_cm"),
        altura_medida: r.get("altura_medida"),
        ativo: r.get("ativo"),
        observacoes: r.get("observacoes"),
        tipo_ocupacao: r.get("tipo_ocupacao"),
        ocupacao_manual_pct: r.get("ocupacao_manual_pct"),
        etiqueta_livre: r.get("etiqueta_livre"),
        reserva_motivo: r.get("reserva_motivo"),
        reserva_ate: r.get("reserva_ate"),
        compartilhado_fracionado: r.get("compartilhado_fracionado"),
        linhas_permitidas: r
            .get::<Option<Vec<String>>, _>("linhas_permitidas")
            .unwrap_or_default(),
    }
}

async fn carregar_posicoes(pool: &PgPool, estrutura_id: &str) -> Result<Vec<Posicao>, ErroApi> {
    let rows = sqlx::query(
        "SELECT id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel, \
                largura_cm, comprimento_cm, altura_cm, COALESCE(altura_medida, FALSE) AS altura_medida, \
                ativo, observacoes, \
                COALESCE(tipo_ocupacao, 'padrao') AS tipo_ocupacao, \
                ocupacao_manual_pct, etiqueta_livre, reserva_motivo, reserva_ate, \
                COALESCE(compartilhado_fracionado, FALSE) AS compartilhado_fracionado, \
                COALESCE(linhas_permitidas, '{}'::TEXT[]) AS linhas_permitidas \
         FROM expedicao_posicoes \
         WHERE ($1 = 'TODAS' OR estrutura_id = $1) \
           AND (ativo = TRUE OR EXISTS (SELECT 1 FROM expedicao_alocacoes a WHERE a.posicao_id = expedicao_posicoes.id)) \
         ORDER BY estrutura_id ASC, andar ASC, coluna_ordem ASC, lado ASC, nivel ASC",
    )
    .bind(estrutura_id)
    .fetch_all(pool)
    .await?;
    Ok(rows.iter().map(pos_from_row).collect())
}

async fn carregar_posicao_e_folga_tx(
    tx: &mut PgConnection,
    posicao_id: &str,
) -> Result<Option<(Posicao, f64)>, ErroApi> {
    let row = sqlx::query(
        "SELECT p.id, p.estrutura_id, p.codigo, p.coluna, p.coluna_ordem, p.nivel, p.andar, p.lado, p.papel, \
                p.largura_cm, p.comprimento_cm, p.altura_cm, COALESCE(p.altura_medida, FALSE) AS altura_medida, \
                p.ativo, p.observacoes, \
                COALESCE(p.tipo_ocupacao, 'padrao') AS tipo_ocupacao, \
                p.ocupacao_manual_pct, p.etiqueta_livre, p.reserva_motivo, p.reserva_ate, \
                COALESCE(p.compartilhado_fracionado, FALSE) AS compartilhado_fracionado, \
                COALESCE(p.linhas_permitidas, '{}'::TEXT[]) AS linhas_permitidas, \
                COALESCE(e.folga_largura_palete_cm, $2)::double precision AS folga_largura_palete_cm \
         FROM expedicao_posicoes p \
         LEFT JOIN expedicao_estruturas e ON e.id = p.estrutura_id \
         WHERE p.id = $1",
    )
    .bind(posicao_id)
    .bind(FOLGA_LARGURA_PALETE_PADRAO_CM)
    .fetch_optional(&mut *tx)
    .await?;
    Ok(row.map(|r| {
        let folga: f64 = r.get("folga_largura_palete_cm");
        (pos_from_row(&r), folga)
    }))
}

async fn carregar_caixas(pool: &PgPool) -> Result<Vec<Caixa>, ErroApi> {
    // Bug A1 fix: c.pode_girar de expedicao_caixas é a fonte oficial da tela (não sobrescrever por items.pode_girar)
    let rows = sqlx::query(
        "SELECT c.id, c.codigo, c.nome, \
                COALESCE(NULLIF(i.altura_cm, 0), c.altura_cm) AS altura_cm, \
                COALESCE(NULLIF(i.comprimento_cm, 0), c.comprimento_cm) AS comprimento_cm, \
                COALESCE(NULLIF(i.largura_cm, 0), c.largura_cm) AS largura_cm, \
                c.empilhamento_max, c.insumo_erp_codigo, \
                c.pode_girar AS pode_girar, \
                c.peso_bruto_kg, i.peso_tara_kg::float8 AS peso_tara_kg, \
                c.ativo, c.observacoes \
         FROM expedicao_caixas c \
         LEFT JOIN items i ON UPPER(TRIM(i.code)) = UPPER(TRIM(SPLIT_PART(REPLACE(COALESCE(c.insumo_erp_codigo, ''), ';', ','), ',', 1))) \
         ORDER BY c.codigo ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let mut cx = Caixa {
                id: r.get("id"),
                codigo: r.get("codigo"),
                nome: r.get("nome"),
                altura_cm: r.get("altura_cm"),
                comprimento_cm: r.get("comprimento_cm"),
                largura_cm: r.get("largura_cm"),
                empilhamento_max: r.get("empilhamento_max"),
                insumo_erp_codigo: r.get("insumo_erp_codigo"),
                pode_girar: r.get("pode_girar"),
                peso_bruto_kg: r.get("peso_bruto_kg"),
                peso_tara_kg: r.get("peso_tara_kg"),
                ativo: r.get("ativo"),
                observacoes: r.get("observacoes"),
                cadastro_incompleto: false,
                campos_pendentes: Vec::new(),
            };
            let (inc, pend) = diagnosticar_completude_caixa(&cx);
            cx.cadastro_incompleto = inc;
            cx.campos_pendentes = pend;
            cx
        })
        .collect())
}

async fn carregar_atacadistas(pool: &PgPool) -> Result<Vec<Atacadista>, ErroApi> {
    let rows = sqlx::query(
        "SELECT codigo, nome, nome_fantasia, ativo \
         FROM clientes \
         WHERE perfil = 'atacadista' \
         ORDER BY nome ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let codigo: String = r.get("codigo");
            let nome: String = r.get("nome");
            let nome_fantasia: Option<String> = r.get("nome_fantasia");
            let termo_busca = nome_fantasia
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&nome)
                .to_ascii_uppercase();
            Atacadista {
                id: codigo.clone(),
                nome_exibicao: nome,
                termo_busca,
                cliente_codigo: codigo.trim().parse::<i32>().ok(),
                ativo: r.get("ativo"),
                pedidos_encontrados: 0,
            }
        })
        .collect())
}

fn parse_data_iso_leniente(raw: Option<&str>) -> Result<Option<NaiveDate>, ErroApi> {
    let Some(s) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    let head = s.get(..10).unwrap_or(s);
    NaiveDate::parse_from_str(head, "%Y-%m-%d")
        .map(Some)
        .map_err(|_| ErroApi::invalido(format!("Data inválida '{s}' (use AAAA-MM-DD).")))
}

fn validar_reserva_ate(raw: Option<&str>) -> Result<Option<String>, ErroApi> {
    Ok(parse_data_iso_leniente(raw)?.map(|d| d.format("%Y-%m-%d").to_string()))
}

fn parse_data_erp_opt(raw: Option<&str>) -> Option<NaiveDate> {
    let s = raw?.trim();
    let head = s.get(..10)?;
    NaiveDate::parse_from_str(head, "%Y-%m-%d").ok()
}

fn formatar_data_erp_br_opt(raw: Option<&str>) -> Option<String> {
    parse_data_erp_opt(raw).map(|d| d.format("%d/%m/%Y").to_string())
}

async fn carregar_lotes_estrutura(
    pool: &PgPool,
    estrutura_id: &str,
) -> Result<Vec<AlocacaoLoteView>, ErroApi> {
    if estrutura_id.is_empty() {
        return Ok(Vec::new());
    }
    let hoje = Local::now().date_naive();
    let rows = sqlx::query(
        "SELECT l.id, l.posicao_id, pos.codigo AS pos_codigo, pos.estrutura_id, pos.papel, pos.andar, \
                l.produto_codigo, COALESCE(NULLIF(TRIM(p.descricao), ''), l.produto_codigo) AS prod_desc, \
                l.lote, l.caixas, l.data_fabricacao, l.data_validade, l.observacoes \
         FROM expedicao_alocacao_lotes l \
         JOIN expedicao_posicoes pos ON pos.id = l.posicao_id \
         LEFT JOIN produtos p ON p.codigo = l.produto_codigo \
         WHERE ($1 = 'TODAS' OR pos.estrutura_id = $1) AND l.caixas > 0 \
         ORDER BY l.data_validade ASC NULLS LAST, l.data_fabricacao ASC NULLS LAST, l.lote ASC",
    )
    .bind(estrutura_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let data_fab: Option<NaiveDate> = r.get("data_fabricacao");
        let data_val: Option<NaiveDate> = r.get("data_validade");
        let (dias_para_vencer, status_validade) = classificar_validade_fefo(data_val, hoje);
        out.push(AlocacaoLoteView {
            id: r.get("id"),
            posicao_id: r.get("posicao_id"),
            posicao_codigo: r.get("pos_codigo"),
            estrutura_id: r.get("estrutura_id"),
            papel: r.get("papel"),
            andar: r.get("andar"),
            produto_codigo: r.get("produto_codigo"),
            produto_descricao: r.get("prod_desc"),
            lote: r.get("lote"),
            caixas: r.get("caixas"),
            data_fabricacao: data_fab.map(|d| d.format("%Y-%m-%d").to_string()),
            data_validade: data_val.map(|d| d.format("%Y-%m-%d").to_string()),
            dias_para_vencer,
            status_validade,
            observacoes: r.get("observacoes"),
        });
    }
    Ok(out)
}

#[derive(Debug, Clone)]
struct OpBrutaRow {
    lote_number: String,
    status_erp: String,
    etapa: String,
    etapa_ordem: i32,
    produto_codigo: String,
    produto_descricao: String,
    quantidade_kg: f64,
    prog_envase_un: Option<f64>,
    unidades_fixas: Option<i32>,
    envasado_parcial: f64,
    data_lote: Option<String>,
    data_previsao: Option<String>,
    motivo_espera: Option<String>,
}

async fn carregar_ops_ativas_brutas(pool: &PgPool) -> Result<Vec<OpBrutaRow>, ErroApi> {
    // Fontes 1, 2 e 3 + árvore de categorias carregadas em paralelo
    let fut_sm = sqlx::query(
        "SELECT DISTINCT ON (sm.document_number, TRIM(sm.item_code)) \
                sm.document_number AS lote_number, \
                TRIM(sm.item_code) AS item_code, \
                COALESCE(NULLIF(TRIM(p.descricao), ''), TRIM(sm.item_code)) AS prod_desc, \
                p.tipo AS prod_tipo, \
                COALESCE(o.categoria_produto, '') AS prod_cat, \
                COALESCE(o.status_produto, '') AS prod_status, \
                COALESCE(sm.quantity, 0)::double precision AS quantidade_kg, \
                COALESCE(sm.details, '') AS details, \
                NULLIF(SUBSTRING(COALESCE(sm.date, '') FROM 1 FOR 10), '') AS data_lote, \
                pe.pe_qty::double precision AS prog_envase_un, \
                COALESCE(lcs.quantidade_envasada_parcial, 0)::double precision AS envasado_parcial, \
                to_char(lcs.data_previsao AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS data_prev, \
                NULLIF(TRIM(lcs.motivo_espera), '') AS motivo_espera \
         FROM stock_movements sm \
         LEFT JOIN produtos p ON p.codigo = TRIM(sm.item_code) \
         LEFT JOIN overrides_produtos o ON o.codigo = p.codigo \
         LEFT JOIN ( \
             SELECT lote_number, product_code, MAX(quantity) AS pe_qty \
             FROM programacao_envase \
             WHERE status_envase <> 'CONCLUIDO' \
             GROUP BY lote_number, product_code \
         ) pe ON pe.lote_number = sm.document_number AND pe.product_code = TRIM(sm.item_code) \
         LEFT JOIN lote_custom_status lcs ON lcs.lote_number = sm.document_number \
         WHERE sm.item_type = 'produto' \
           AND sm.movement_type = 'entrada' \
           AND COALESCE(sm.document_number, '') <> '' \
           AND sm.details IS NOT NULL \
           AND sm.quantity > 0 \
           AND ( \
               sm.details LIKE '%Status: EN%' \
               OR sm.details LIKE '%Status: PR%' \
               OR sm.details LIKE '%Status: PP%' \
               OR sm.details LIKE '%Status: PG%' \
           ) \
           AND sm.details NOT LIKE '%Status: EA%' \
           AND sm.details NOT LIKE '%Status: CA%' \
           AND sm.details NOT LIKE '%Status: FI%' \
           AND sm.details NOT LIKE '%Status: FP%' \
           AND sm.details NOT LIKE '%Status: CF%' \
           AND (sm.date IS NULL OR sm.date = '' OR sm.date >= TO_CHAR(CURRENT_DATE - INTERVAL '60 days', 'YYYY-MM-DD')) \
         ORDER BY sm.document_number, TRIM(sm.item_code), sm.ctid DESC",
    )
    .fetch_all(pool);

    let fut_plan = sqlx::query(
        "SELECT pps.id, \
                TRIM(pps.codigo_produto) AS codigo_produto, \
                COALESCE(NULLIF(TRIM(p.descricao), ''), NULLIF(TRIM(pps.descricao), ''), TRIM(pps.codigo_produto)) AS prod_desc, \
                p.tipo AS prod_tipo, \
                COALESCE(o.categoria_produto, '') AS prod_cat, \
                COALESCE(o.status_produto, '') AS prod_status, \
                COALESCE(pps.quantidade_planejada, 0)::double precision AS qtd_plan, \
                LOWER(TRIM(COALESCE(pps.unidade, 'kg'))) AS unidade, \
                to_char(pps.data_planejada, 'DD/MM/YYYY') AS data_prev, \
                NULLIF(TRIM(pps.observacoes), '') AS motivo_espera \
         FROM producao_planejamento_semanal pps \
         LEFT JOIN produtos p ON p.codigo = TRIM(pps.codigo_produto) \
         LEFT JOIN overrides_produtos o ON o.codigo = p.codigo \
         WHERE COALESCE(pps.ordem_status, 'planejado') NOT IN ('cancelado', 'concluido', 'concluído', 'finalizado') \
           AND NULLIF(TRIM(COALESCE(pps.lote_erp, '')), '') IS NULL \
           AND pps.data_planejada >= CURRENT_DATE - INTERVAL '14 days' \
           AND COALESCE(pps.quantidade_planejada, 0) > 0 \
         ORDER BY pps.data_planejada ASC, pps.id ASC",
    )
    .fetch_all(pool);

    let fut_kit = sqlx::query(
        "SELECT TRIM(k.order_number) AS order_number, \
                TRIM(k.kit_product_code) AS kit_product_code, \
                COALESCE(NULLIF(TRIM(p.descricao), ''), NULLIF(TRIM(k.kit_product_description), ''), TRIM(k.kit_product_code)) AS prod_desc, \
                GREATEST(COALESCE(k.quantity, 0) - COALESCE(k.quantity_assembled, 0), 0)::double precision AS pendente, \
                NULLIF(SUBSTRING(COALESCE(k.created_at, '') FROM 1 FOR 10), '') AS data_criacao, \
                NULLIF(TRIM(k.observations), '') AS motivo_espera \
         FROM kit_assembly_orders k \
         LEFT JOIN produtos p ON p.codigo = TRIM(k.kit_product_code) \
         WHERE UPPER(TRIM(COALESCE(k.status, ''))) NOT IN ('COMPLETED', 'CONCLUIDO', 'CONCLUÍDO', 'CANCELLED', 'CANCELADO', 'FINALIZADO') \
           AND GREATEST(COALESCE(k.quantity, 0) - COALESCE(k.quantity_assembled, 0), 0) > 0 \
         ORDER BY k.id DESC",
    )
    .fetch_all(pool);

    let (rows, plan_rows, kit_rows, pais) = tokio::try_join!(
        fut_sm,
        fut_plan,
        fut_kit,
        carregar_pais_categorias(pool),
    )?;

    let mut out = Vec::with_capacity(rows.len() + plan_rows.len() + kit_rows.len());
    for r in rows {
        let details: String = r.get("details");
        let status_erp = extrair_campo_details_erp(&details, "Status")
            .unwrap_or_default()
            .to_ascii_uppercase();
        if !status_erp_op_aberto(&status_erp) {
            continue;
        }
        let item_code: String = r.get("item_code");
        let prod_desc: String = r.get("prod_desc");
        let prod_tipo: Option<String> = r.get("prod_tipo");
        let prod_cat: String = r.get("prod_cat");
        let prod_status: String = r.get("prod_status");
        if e_base(prod_tipo.as_deref(), &categoria_raiz(&prod_cat, &pais), &prod_status) {
            continue;
        }
        let (etapa_rotulo, etapa_ordem) = rotulo_e_ordem_status_erp(&status_erp);
        let prog_envase_un = r
            .get::<Option<f64>, _>("prog_envase_un")
            .filter(|&v| v.is_finite() && v > 1.0)
            .or_else(|| parse_unidades_details_erp(&details));
        let data_lote_raw: Option<String> = r.get("data_lote");
        let data_lote = formatar_data_erp_br_opt(data_lote_raw.as_deref());
        out.push(OpBrutaRow {
            lote_number: r.get("lote_number"),
            status_erp,
            etapa: etapa_rotulo.to_string(),
            etapa_ordem,
            produto_codigo: item_code,
            produto_descricao: prod_desc,
            quantidade_kg: r.get("quantidade_kg"),
            prog_envase_un,
            unidades_fixas: None,
            envasado_parcial: r.get("envasado_parcial"),
            data_lote,
            data_previsao: r.get("data_prev"),
            motivo_espera: r.get("motivo_espera"),
        });
    }

    for r in plan_rows {
        let prod_tipo: Option<String> = r.get("prod_tipo");
        let prod_cat: String = r.get("prod_cat");
        let prod_status: String = r.get("prod_status");
        if e_base(prod_tipo.as_deref(), &categoria_raiz(&prod_cat, &pais), &prod_status) {
            continue;
        }
        let id: String = r.get("id");
        let qtd_plan: f64 = r.get("qtd_plan");
        let unidade: String = r.get("unidade");
        let eh_un = unidade == "un" || unidade.starts_with("un");
        out.push(OpBrutaRow {
            lote_number: format!("PLAN-{id}"),
            status_erp: "PL".into(),
            etapa: "Planejado (Quadro)".into(),
            etapa_ordem: 4,
            produto_codigo: r.get("codigo_produto"),
            produto_descricao: r.get("prod_desc"),
            quantidade_kg: if eh_un { 0.0 } else { qtd_plan },
            prog_envase_un: if eh_un { Some(qtd_plan) } else { None },
            unidades_fixas: if eh_un { Some(qtd_plan.round().max(0.0) as i32) } else { None },
            envasado_parcial: 0.0,
            data_lote: None,
            data_previsao: r.get("data_prev"),
            motivo_espera: r.get("motivo_espera"),
        });
    }

    for r in kit_rows {
        let order_number: String = r.get("order_number");
        let pendente: f64 = r.get("pendente");
        let data_criacao_raw: Option<String> = r.get("data_criacao");
        let data_lote = formatar_data_erp_br_opt(data_criacao_raw.as_deref());
        let un_prev = pendente.round().max(0.0) as i32;
        out.push(OpBrutaRow {
            lote_number: format!("KIT-{order_number}"),
            status_erp: "KT".into(),
            etapa: "Montagem de Kit".into(),
            etapa_ordem: 2,
            produto_codigo: r.get("kit_product_code"),
            produto_descricao: r.get("prod_desc"),
            quantidade_kg: 0.0,
            prog_envase_un: Some(pendente),
            unidades_fixas: Some(un_prev),
            envasado_parcial: 0.0,
            data_lote,
            data_previsao: None,
            motivo_espera: r.get("motivo_espera"),
        });
    }

    Ok(out)
}

struct PainelComContexto {
    painel: PainelAlocacaoResponse,
    ops_brutas: Vec<OpBrutaRow>,
    tarefas_fefo: Vec<TarefaReposicaoFefo>,
}

pub async fn carregar_painel(pool: &PgPool, q: &PainelQuery) -> Result<PainelAlocacaoResponse, ErroApi> {
    Ok(carregar_painel_interno(pool, q).await?.painel)
}

async fn carregar_painel_interno(pool: &PgPool, q: &PainelQuery) -> Result<PainelComContexto, ErroApi> {
    let janela_meses = q.janela_meses.unwrap_or(12).clamp(1, 36);
    let meta_meses = q.meta_meses.unwrap_or(2.0).clamp(0.25, 24.0);
    let usar_meta_linha = q.usar_meta_linha.unwrap_or(true);
    let incluir_inativos = q.incluir_inativos.unwrap_or(false);

    // Queries independentes executadas em paralelo (sem leitura duplicada de estruturas/alocações)
    let (
        est_rows,
        todas_posicoes,
        caixas,
        mut atacadistas,
        ops_brutas,
        vendas_abertas_map,
        items_caixa_erp_rows,
        kits_vec,
        linhas_rows,
        form_rows,
        kit_rows,
        vendas_agg_rows,
        vendas_freq_rows,
        vendas_pico_rows,
        afinidade_rows,
        pedidos_cli_rows,
        pais_cat,
        prod_rows,
        aloc_rows,
        lotes_todos,
    ) = tokio::try_join!(
        carregar_estruturas_base(pool),
        carregar_posicoes(pool, "TODAS"),
        carregar_caixas(pool),
        carregar_atacadistas(pool),
        carregar_ops_ativas_brutas(pool),
        async {
            fetch_residual_map(pool, DEFAULT_SALES_FALTAS_DAYS)
                .await
                .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT TRIM(code) AS code, \
                        COALESCE(NULLIF(TRIM(description), ''), TRIM(code)) AS description, \
                        largura_cm::float8 AS largura_cm, \
                        comprimento_cm::float8 AS comprimento_cm, \
                        altura_cm::float8 AS altura_cm, \
                        peso_tara_kg::float8 AS peso_tara_kg \
                 FROM items \
                 WHERE TRIM(code) LIKE '9.04.%' OR TRIM(code) LIKE '9.33.%' OR TRIM(code) LIKE '9.36.%' \
                    OR UPPER(COALESCE(description, '')) LIKE 'CAIXA%' \
                    OR UPPER(COALESCE(description, '')) LIKE 'CX %' \
                 ORDER BY TRIM(code) ASC",
            )
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query_scalar::<_, String>("SELECT DISTINCT kit_codigo FROM kit_composicao")
                .fetch_all(pool)
                .await
                .map_err(ErroApi::from)
        },
        async {
            sqlx::query_as::<_, (String, String)>("SELECT linha_prefix, nome_linha FROM config_linhas")
                .fetch_all(pool)
                .await
                .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT f.product_code, TRIM(f.ingredient_code) AS ing_code, \
                        COALESCE(NULLIF(TRIM(i.description), ''), NULLIF(TRIM(f.description), ''), TRIM(f.ingredient_code)) AS ing_desc \
                 FROM formulations f \
                 LEFT JOIN items i ON i.code = f.ingredient_code",
            )
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT kc.kit_codigo, TRIM(kc.componente_codigo) AS ing_code, \
                        COALESCE(kc.quantidade, 1.0)::double precision AS comp_qtd, \
                        p_comp.peso_bruto_kg::float8 AS comp_peso_bruto, \
                        p_comp.conteudo_valor::float8 AS comp_cv, \
                        p_comp.conteudo_unidade AS comp_cu, \
                        COALESCE(NULLIF(TRIM(i.description), ''), NULLIF(TRIM(f_desc.description), ''), TRIM(kc.componente_codigo)) AS ing_desc \
                 FROM kit_composicao kc \
                 LEFT JOIN produtos p_comp ON p_comp.codigo = kc.componente_codigo \
                 LEFT JOIN items i ON i.code = kc.componente_codigo \
                 LEFT JOIN LATERAL (SELECT description FROM formulations WHERE ingredient_code = kc.componente_codigo LIMIT 1) f_desc ON TRUE",
            )
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT so.n_codigo, so.c_nome, soi.c_cod_prod, \
                        SUM(CASE WHEN soi.n_qtde_fat > 0 THEN soi.n_qtde_fat ELSE soi.n_qtde END)::double precision AS qtd \
                 FROM sales_order_items soi \
                 JOIN sales_orders so ON so.n_pedido = soi.n_pedido AND so.d_pedido = soi.d_pedido \
                 WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado' \
                   AND LEFT(so.d_pedido, 10) >= to_char(CURRENT_DATE - ($1::int * INTERVAL '1 month'), 'YYYY-MM-DD') \
                 GROUP BY so.n_codigo, so.c_nome, soi.c_cod_prod",
            )
            .bind(janela_meses)
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT soi.c_cod_prod, \
                        COUNT(DISTINCT (so.n_pedido, so.d_pedido))::bigint AS pedidos_distintos \
                 FROM sales_order_items soi \
                 JOIN sales_orders so ON so.n_pedido = soi.n_pedido AND so.d_pedido = soi.d_pedido \
                 WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado' \
                   AND LEFT(so.d_pedido, 10) >= to_char(CURRENT_DATE - ($1::int * INTERVAL '1 month'), 'YYYY-MM-DD') \
                 GROUP BY soi.c_cod_prod",
            )
            .bind(janela_meses)
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT c_cod_prod, \
                        PERCENTILE_CONT(0.85) WITHIN GROUP (ORDER BY qtd_mes)::double precision AS pico_p85 \
                 FROM ( \
                     SELECT soi.c_cod_prod, \
                            LEFT(so.d_pedido, 7) AS ym, \
                            SUM(CASE WHEN soi.n_qtde_fat > 0 THEN soi.n_qtde_fat ELSE soi.n_qtde END)::double precision AS qtd_mes \
                     FROM sales_order_items soi \
                     JOIN sales_orders so ON so.n_pedido = soi.n_pedido AND so.d_pedido = soi.d_pedido \
                     WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado' \
                       AND LEFT(so.d_pedido, 10) >= to_char(CURRENT_DATE - ($1::int * INTERVAL '1 month'), 'YYYY-MM-DD') \
                     GROUP BY soi.c_cod_prod, LEFT(so.d_pedido, 7) \
                 ) t \
                 GROUP BY c_cod_prod",
            )
            .bind(janela_meses)
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "WITH itens AS ( \
                     SELECT DISTINCT (so.n_pedido || '|' || so.d_pedido) AS ped, soi.c_cod_prod AS cod \
                     FROM sales_order_items soi \
                     JOIN sales_orders so ON so.n_pedido = soi.n_pedido AND so.d_pedido = soi.d_pedido \
                     WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado' \
                       AND LEFT(so.d_pedido, 10) >= to_char(CURRENT_DATE - INTERVAL '6 months', 'YYYY-MM-DD') \
                 ) \
                 SELECT a.cod AS cod_a, b.cod AS cod_b, COUNT(*)::bigint AS juntos \
                 FROM itens a \
                 JOIN itens b ON a.ped = b.ped AND a.cod < b.cod \
                 GROUP BY a.cod, b.cod \
                 HAVING COUNT(*) >= 3 \
                 ORDER BY juntos DESC \
                 LIMIT 800",
            )
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT n_codigo, c_nome, COUNT(DISTINCT (n_pedido, d_pedido))::bigint AS pedidos \
                 FROM sales_orders \
                 WHERE COALESCE(status_nexus, 'aberto') <> 'cancelado' \
                   AND LEFT(d_pedido, 10) >= to_char(CURRENT_DATE - ($1::int * INTERVAL '1 month'), 'YYYY-MM-DD') \
                 GROUP BY n_codigo, c_nome",
            )
            .bind(janela_meses)
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async { carregar_pais_categorias(pool).await.map_err(ErroApi::from) },
        async {
            sqlx::query(
                "SELECT p.codigo, p.descricao, p.codigo_barras, \
                        p.tipo, p.familia, p.peso_bruto_kg::float8 AS peso_bruto_kg, \
                        p.conteudo_valor::float8 AS conteudo_valor, p.conteudo_unidade, \
                        COALESCE(NULLIF(o.linha_prefix_manual, ''), p.linha_prefix) AS linha_efetiva, \
                        COALESCE(cl.nome_linha, 'Outros') AS nome_linha, \
                        cl.linha_principal, \
                        COALESCE(cl.estoque_ideal_mult, 2.0) AS estoque_ideal_mult, \
                        COALESCE(cl.visivel, 1) AS linha_visivel, \
                        cl.atendimento AS linha_atendimento, \
                        o.visivel AS prod_visivel, \
                        o.status_produto, \
                        o.categoria_produto, \
                        o.situacao, \
                        o.atendimento AS prod_atendimento, \
                        p.qtde_cx, \
                        COALESCE(ea.estoque, 0.0) AS estoque_atual, \
                        COALESCE(ea.producao, 0.0)::double precision AS erp_producao, \
                        epc.caixa_id, \
                        epc.qtde_cx_manual, \
                        epc.camadas_override, \
                        epc.incluir_abc \
                 FROM produtos p \
                 LEFT JOIN overrides_produtos o ON o.codigo = p.codigo \
                 LEFT JOIN config_linhas cl ON cl.linha_prefix = COALESCE(NULLIF(o.linha_prefix_manual, ''), p.linha_prefix) \
                 LEFT JOIN estoque_atual ea ON ea.codigo = p.codigo \
                 LEFT JOIN expedicao_produto_caixa epc ON epc.produto_codigo = p.codigo \
                 ORDER BY p.codigo ASC",
            )
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        async {
            sqlx::query(
                "SELECT a.id, a.posicao_id, a.produto_codigo, a.fileiras_largura, a.camadas_altura, a.fixado, a.observacoes, \
                        COALESCE(a.orientacao_modo, 'auto') AS orientacao_modo, a.empilhado_sobre \
                 FROM expedicao_alocacoes a \
                 JOIN expedicao_posicoes pos ON pos.id = a.posicao_id \
                 ORDER BY pos.estrutura_id ASC, pos.andar ASC, pos.coluna_ordem ASC, pos.lado ASC, (a.empilhado_sobre IS NOT NULL) ASC, a.produto_codigo ASC",
            )
            .fetch_all(pool)
            .await
            .map_err(ErroApi::from)
        },
        carregar_lotes_estrutura(pool, "TODAS"),
    )?;

    let req_est = q.estrutura_id.as_deref().map(str::trim).unwrap_or("");
    let estrutura_ativa_id = if req_est.eq_ignore_ascii_case("TODAS") {
        "TODAS".to_string()
    } else if !req_est.is_empty() && est_rows.iter().any(|e| e.id == req_est) {
        req_est.to_string()
    } else {
        est_rows
            .iter()
            .find(|e| e.ativo)
            .map(|e| e.id.clone())
            .or_else(|| est_rows.first().map(|e| e.id.clone()))
            .unwrap_or_default()
    };

    let posicoes: Vec<Posicao> = if estrutura_ativa_id == "TODAS" {
        todas_posicoes.clone()
    } else {
        todas_posicoes
            .iter()
            .filter(|p| p.estrutura_id == estrutura_ativa_id)
            .cloned()
            .collect()
    };
    let folga_por_est: HashMap<String, f64> = est_rows
        .iter()
        .map(|e| (e.id.clone(), e.folga_largura_palete_cm))
        .collect();
    let est_nome_por_id: HashMap<String, String> = est_rows
        .iter()
        .map(|e| (e.id.clone(), e.nome.clone()))
        .collect();
    let teto_sku_padrao = est_rows
        .iter()
        .find(|e| e.id == estrutura_ativa_id)
        .map(|e| e.teto_caixas_sku)
        .unwrap_or(400);

    let mut ops_por_prod: HashMap<String, Vec<&OpBrutaRow>> = HashMap::new();
    for op in &ops_brutas {
        ops_por_prod.entry(op.produto_codigo.clone()).or_default().push(op);
    }

    // Mapa código de insumo ERP -> caixa_id (aceita múltiplos códigos separados por vírgula)
    let mut insumo_para_caixa: HashMap<String, String> = HashMap::new();
    let mut todos_insumos_cadastrados: HashSet<String> = HashSet::new();
    for cx in &caixas {
        if let Some(raw) = &cx.insumo_erp_codigo {
            for part in raw.split([',', ';']) {
                let k = part.trim().to_ascii_uppercase();
                if !k.is_empty() {
                    todos_insumos_cadastrados.insert(k.clone());
                    if cx.ativo {
                        insumo_para_caixa.entry(k).or_insert_with(|| cx.id.clone());
                    }
                }
            }
        }
    }
    let caixa_por_id: HashMap<String, &Caixa> = caixas.iter().map(|c| (c.id.clone(), c)).collect();

    let mut items_caixa_meta: HashMap<
        String,
        (String, Option<f64>, Option<f64>, Option<f64>, Option<f64>),
    > = HashMap::new();
    for r in items_caixa_erp_rows {
        let cod: String = r.get("code");
        let desc: String = r.get("description");
        let l: Option<f64> = r.get("largura_cm");
        let c: Option<f64> = r.get("comprimento_cm");
        let a: Option<f64> = r.get("altura_cm");
        let tara: Option<f64> = r.get("peso_tara_kg");
        items_caixa_meta.insert(cod.to_ascii_uppercase(), (desc, l, c, a, tara));
    }

    let kits_set: HashSet<String> = kits_vec.into_iter().collect();
    let nome_por_prefix: HashMap<String, String> = linhas_rows.into_iter().collect();

    let mut caixa_por_formula: HashMap<String, String> = HashMap::new();
    let mut insumo_caixa_por_prod: HashMap<String, (String, String)> = HashMap::new();
    let mut insumos_nao_vinculados: Vec<(String, String, String)> = Vec::new();

    for r in form_rows {
        let p_code: String = r.get("product_code");
        let ing_code: String = r.get("ing_code");
        let ing_desc: String = r.get("ing_desc");
        let ing_up = ing_code.to_ascii_uppercase();
        let desc_up = ing_desc.to_ascii_uppercase();

        if let Some(cid) = insumo_para_caixa.get(&ing_up) {
            caixa_por_formula.entry(p_code.clone()).or_insert_with(|| cid.clone());
            insumo_caixa_por_prod
                .entry(p_code)
                .or_insert((ing_code, ing_desc));
        } else if ing_up.starts_with("9.04.") || desc_up.contains("CAIXA") || desc_up.starts_with("CX ") {
            insumo_caixa_por_prod
                .entry(p_code.clone())
                .or_insert_with(|| (ing_code.clone(), ing_desc.clone()));
            insumos_nao_vinculados.push((ing_code, ing_desc, p_code));
        }
    }

    let mut caixa_por_kit_comp: HashMap<String, String> = HashMap::new();
    let mut peso_kit_map: HashMap<String, f64> = HashMap::new();
    for r in kit_rows {
        let k_code: String = r.get("kit_codigo");
        let ing_code: String = r.get("ing_code");
        let ing_desc: String = r.get("ing_desc");
        let comp_qtd: f64 = r.get::<Option<f64>, _>("comp_qtd").unwrap_or(1.0).max(0.0);
        let comp_peso_bruto: Option<f64> = r.get("comp_peso_bruto");
        let comp_cv: Option<f64> = r.get("comp_cv");
        let comp_cu: Option<String> = r.get("comp_cu");
        if let Some(p_comp) = comp_peso_bruto
            .filter(|&w| w.is_finite() && w > 0.0)
            .or_else(|| peso_unitario_kg(false, comp_cv, comp_cu.as_deref()))
        {
            *peso_kit_map.entry(k_code.clone()).or_insert(0.0) += p_comp * comp_qtd;
        }
        let ing_up = ing_code.to_ascii_uppercase();
        let desc_up = ing_desc.to_ascii_uppercase();

        if let Some(cid) = insumo_para_caixa.get(&ing_up) {
            caixa_por_kit_comp.entry(k_code.clone()).or_insert_with(|| cid.clone());
            insumo_caixa_por_prod
                .entry(k_code)
                .or_insert((ing_code, ing_desc));
        } else if ing_up.starts_with("9.04.") || desc_up.contains("CAIXA") || desc_up.starts_with("CX ") {
            insumo_caixa_por_prod
                .entry(k_code.clone())
                .or_insert_with(|| (ing_code.clone(), ing_desc.clone()));
            if !caixa_por_formula.contains_key(&k_code) && !caixa_por_kit_comp.contains_key(&k_code) {
                insumos_nao_vinculados.push((ing_code, ing_desc, k_code));
            }
        }
    }

    let mut vendas_varejo_map: HashMap<String, f64> = HashMap::new();
    let mut vendas_atacado_map: HashMap<String, f64> = HashMap::new();
    for r in vendas_agg_rows {
        let n_cod: Option<i32> = r.get("n_codigo");
        let c_nome: Option<String> = r.get("c_nome");
        let prod_cod: String = r.get("c_cod_prod");
        let qtd: f64 = r.get::<Option<f64>, _>("qtd").unwrap_or(0.0).max(0.0);
        if e_cliente_atacadista(n_cod, c_nome.as_deref(), &atacadistas).is_some() {
            *vendas_atacado_map.entry(prod_cod).or_insert(0.0) += qtd;
        } else {
            *vendas_varejo_map.entry(prod_cod).or_insert(0.0) += qtd;
        }
    }

    let mut freq_pedidos_map: HashMap<String, i64> = HashMap::new();
    for r in vendas_freq_rows {
        let cod: String = r.get("c_cod_prod");
        let ped: i64 = r.get::<Option<i64>, _>("pedidos_distintos").unwrap_or(0).max(0);
        freq_pedidos_map.insert(cod, ped);
    }

    let mut pico_p85_map: HashMap<String, f64> = HashMap::new();
    for r in vendas_pico_rows {
        let cod: String = r.get("c_cod_prod");
        let p85: f64 = r.get::<Option<f64>, _>("pico_p85").unwrap_or(0.0).max(0.0);
        pico_p85_map.insert(cod, p85);
    }

    let mut afinidade_map: HashMap<String, Vec<String>> = HashMap::new();
    for r in afinidade_rows {
        let cod_a: String = r.get("cod_a");
        let cod_b: String = r.get("cod_b");
        let entry_a = afinidade_map.entry(cod_a.clone()).or_default();
        if entry_a.len() < 5 && !entry_a.contains(&cod_b) {
            entry_a.push(cod_b.clone());
        }
        let entry_b = afinidade_map.entry(cod_b).or_default();
        if entry_b.len() < 5 && !entry_b.contains(&cod_a) {
            entry_b.push(cod_a);
        }
    }

    let mut pedidos_por_regra: HashMap<String, i64> = HashMap::new();
    for r in pedidos_cli_rows {
        let n_cod: Option<i32> = r.get("n_codigo");
        let c_nome: Option<String> = r.get("c_nome");
        let pedidos: i64 = r.get::<Option<i64>, _>("pedidos").unwrap_or(0);
        if let Some(regra_id) = e_cliente_atacadista(n_cod, c_nome.as_deref(), &atacadistas) {
            *pedidos_por_regra.entry(regra_id).or_insert(0) += pedidos;
        }
    }
    for a in &mut atacadistas {
        a.pedidos_encontrados = pedidos_por_regra.get(&a.id).copied().unwrap_or(0);
    }

    struct ProdMetaFallback {
        descricao: String,
        linha_prefix: String,
        nome_linha: String,
        qtde_cx: Option<i32>,
        caixa_id: Option<String>,
        media_total: f64,
        peso_caixa_estimado_kg: Option<f64>,
    }
    let mut fallback_map: HashMap<String, ProdMetaFallback> = HashMap::new();
    let mut peso_cx_por_prod: HashMap<String, f64> = HashMap::new();
    let mut classe_por_prod: HashMap<String, String> = HashMap::new();
    let mut produtos: Vec<ProdutoDimensao> = Vec::new();
    let janela_f = janela_meses as f64;

    for r in prod_rows {
        let codigo: String = r.get("codigo");
        let descricao: String = r.get("descricao");
        let codigo_barras: Option<String> = r.get("codigo_barras");
        let prod_tipo: Option<String> = r.get("tipo");
        let prod_familia: Option<String> = r.get("familia");
        let prod_peso_bruto_kg: Option<f64> = r.get("peso_bruto_kg");
        let conteudo_valor: Option<f64> = r.get("conteudo_valor");
        let conteudo_unidade: Option<String> = r.get("conteudo_unidade");
        let linha_prefix: String = r.get("linha_efetiva");
        let nome_linha: String = r.get("nome_linha");
        let linha_principal: Option<String> = r.get("linha_principal");
        let estoque_ideal_mult: f64 = r.get("estoque_ideal_mult");
        let linha_visivel: i32 = r.get("linha_visivel");
        let linha_atendimento: Option<String> = r.get("linha_atendimento");
        let prod_visivel: Option<i32> = r.get("prod_visivel");
        let status_produto: Option<String> = r.get("status_produto");
        let categoria_produto: Option<String> = r.get("categoria_produto");
        let situacao_raw: Option<String> = r.get("situacao");
        let prod_atendimento: Option<String> = r.get("prod_atendimento");
        let qtde_cx_erp: Option<i32> = r.get::<Option<i32>, _>("qtde_cx").filter(|&q| q > 0);
        let estoque_atual: f64 = r.get("estoque_atual");
        let erp_producao: f64 = r.get("erp_producao");
        let caixa_id_manual: Option<String> = r.get("caixa_id");
        let qtde_cx_manual: Option<i32> = r.get::<Option<i32>, _>("qtde_cx_manual").filter(|&q| q > 0);
        let camadas_override: Option<i32> = r.get::<Option<i32>, _>("camadas_override").filter(|&c| c > 0);
        let incluir_abc_override: Option<bool> = r.get("incluir_abc");

        let cat_raiz = categoria_raiz(categoria_produto.as_deref().unwrap_or(""), &pais_cat);
        let tipo_str = prod_tipo
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("acabado")
            .to_string();
        let eh_base = e_base(Some(&tipo_str), &cat_raiz, status_produto.as_deref().unwrap_or(""));

        let situacao = situacao_raw
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| situacao_do_status_legado(status_produto.as_deref()).0);

        let prod_atend_compat = prod_atendimento.as_deref().or_else(|| {
            if status_produto.as_deref() == Some("terceirizado") {
                Some("terceirizado")
            } else {
                None
            }
        });
        let atendimento = atendimento_efetivo(prod_atend_compat, linha_atendimento.as_deref()).to_string();

        let (qtde_cx_efetiva, qtde_cx_origem) = if let Some(m) = qtde_cx_manual {
            (Some(m), "manual".to_string())
        } else if let Some(e) = qtde_cx_erp {
            (Some(e), "erp".to_string())
        } else {
            (None, "ausente".to_string())
        };

        let (caixa_id_eff, caixa_origem) = if let Some(cid) = caixa_id_manual.filter(|id| caixa_por_id.contains_key(id)) {
            (Some(cid), "manual".to_string())
        } else if let Some(cid) = caixa_por_formula.get(&codigo) {
            (Some(cid.clone()), "erp_formula".to_string())
        } else if let Some(cid) = caixa_por_kit_comp.get(&codigo) {
            (Some(cid.clone()), "kit_composicao".to_string())
        } else {
            (None, "ausente".to_string())
        };

        let vendas_varejo = vendas_varejo_map.get(&codigo).copied().unwrap_or(0.0);
        let vendas_atacado = vendas_atacado_map.get(&codigo).copied().unwrap_or(0.0);
        let vendas_total = vendas_varejo + vendas_atacado;
        let media_varejo = vendas_varejo / janela_f;
        let media_atacado = vendas_atacado / janela_f;
        let media_total = vendas_total / janela_f;

        let cx_ref = caixa_id_eff.as_ref().and_then(|id| caixa_por_id.get(id)).copied();
        let eh_kit = tipo_str == "kit" || kits_set.contains(&codigo);
        let peso_unitario = prod_peso_bruto_kg
            .filter(|&w| w.is_finite() && w > 0.0)
            .map(arred2)
            .or_else(|| peso_unitario_kg(false, conteudo_valor, conteudo_unidade.as_deref()))
            .or_else(|| {
                if eh_kit {
                    peso_kit_map
                        .get(&codigo)
                        .copied()
                        .filter(|&v| v > 0.0)
                        .map(arred2)
                } else {
                    None
                }
            });
        let peso_caixa_est = calcular_peso_caixa_com_tara_kg(
            cx_ref.and_then(|c| c.peso_bruto_kg),
            peso_unitario,
            qtde_cx_efetiva,
            cx_ref.and_then(|c| c.peso_tara_kg),
        );
        let classe_emp =
            classificar_empilhamento(peso_caixa_est, cx_ref.map(|c| c.empilhamento_max), eh_kit)
                .to_string();

        if let Some(p) = peso_caixa_est {
            peso_cx_por_prod.insert(codigo.clone(), p);
        }
        classe_por_prod.insert(codigo.clone(), classe_emp.clone());
        fallback_map.insert(
            codigo.clone(),
            ProdMetaFallback {
                descricao: descricao.clone(),
                linha_prefix: linha_prefix.clone(),
                nome_linha: nome_linha.clone(),
                qtde_cx: qtde_cx_efetiva,
                caixa_id: caixa_id_eff.clone(),
                media_total,
                peso_caixa_estimado_kg: peso_caixa_est,
            },
        );

        if eh_base {
            continue;
        }
        let inativo = prod_visivel == Some(0) || linha_visivel == 0 || situacao == "descontinuado";
        if !incluir_inativos && inativo {
            continue;
        }
        let meta_meses_efetiva = if usar_meta_linha && estoque_ideal_mult > 0.0 {
            estoque_ideal_mult
        } else {
            meta_meses
        };
        let (nec_pick, nec_pulm, nec_tot) = calcular_necessidades_caixas(
            media_varejo,
            media_atacado,
            media_total,
            meta_meses_efetiva,
            qtde_cx_efetiva,
        );
        let estoque_caixas = qtde_cx_efetiva.filter(|&q| q > 0).map(|q| {
            if estoque_atual <= 0.0 {
                0
            } else {
                (estoque_atual / (q as f64)).ceil() as i32
            }
        });
        let (ins_cod, ins_desc) = match insumo_caixa_por_prod.get(&codigo) {
            Some((c, d)) => (Some(c.clone()), Some(d.clone())),
            None => (None, None),
        };

        let (incluir_abc_efetivo, motivo_fora_abc) =
            elegibilidade_abc_efetiva(incluir_abc_override, &tipo_str, vendas_total, &situacao);

        let familia_norm = prod_familia
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let eh_coloracao = familia_norm.as_deref() == Some("coloracao");
        let nome_principal = linha_principal
            .as_deref()
            .and_then(|lp| nome_por_prefix.get(lp))
            .map(String::as_str)
            .unwrap_or(&nome_linha);
        let (grupo_alocacao, grupo_alocacao_nome) = definir_grupo_alocacao(
            familia_norm.as_deref(),
            eh_kit,
            &linha_prefix,
            linha_principal.as_deref(),
            nome_principal,
        );

        let (op_pendente_unidades, op_pendente_caixas, op_pendente_lotes, op_proxima_etapa) = {
            let mut soma_erp = 0i32;
            let mut soma_plan = 0i32;
            let mut soma_kit = 0i32;
            let mut melhor_ordem = i32::MAX;
            let mut melhor_etapa: Option<String> = None;
            let mut lotes_cnt = 0usize;
            if let Some(lista_ops) = ops_por_prod.get(&codigo) {
                lotes_cnt = lista_ops.len();
                for op in lista_ops {
                    let un = op.unidades_fixas.unwrap_or_else(|| {
                        calcular_unidades_op(
                            op.quantidade_kg,
                            op.prog_envase_un,
                            peso_unitario,
                            op.envasado_parcial,
                        )
                    });
                    match op.status_erp.as_str() {
                        "PL" => soma_plan += un,
                        "KT" => soma_kit += un,
                        _ => soma_erp += un,
                    }
                    if op.etapa_ordem < melhor_ordem {
                        melhor_ordem = op.etapa_ordem;
                        melhor_etapa = Some(op.etapa.clone());
                    }
                }
            }
            let erp_com_piso = soma_erp.max(erp_producao.max(0.0).round() as i32);
            let soma_un = erp_com_piso + soma_plan + soma_kit;
            let cx = qtde_cx_efetiva
                .filter(|&q| q > 0 && soma_un > 0)
                .map(|q| ((soma_un as f64) / (q as f64)).ceil() as i32)
                .unwrap_or(0);
            let lotes_eff = if lotes_cnt == 0 && erp_com_piso > 0 {
                1
            } else {
                lotes_cnt
            };
            let etapa_eff = melhor_etapa.or_else(|| {
                if erp_com_piso > 0 {
                    Some("Em Produção (ERP)".into())
                } else {
                    None
                }
            });
            (soma_un, cx, lotes_eff, etapa_eff)
        };

        produtos.push(ProdutoDimensao {
            codigo: codigo.clone(),
            descricao,
            codigo_barras,
            linha_prefix,
            nome_linha,
            linha_principal,
            situacao,
            tipo: tipo_str,
            familia: familia_norm,
            incluir_abc_override,
            incluir_abc_efetivo,
            motivo_fora_abc,
            atendimento,
            eh_kit,
            eh_coloracao,
            grupo_alocacao,
            grupo_alocacao_nome,
            estoque_atual,
            estoque_caixas,
            qtde_cx_erp,
            qtde_cx_efetiva,
            qtde_cx_origem,
            caixa_id: caixa_id_eff,
            caixa_codigo: cx_ref.map(|c| c.codigo.clone()),
            caixa_nome: cx_ref.map(|c| c.nome.clone()),
            caixa_origem,
            caixa_altura_cm: cx_ref.map(|c| c.altura_cm),
            caixa_comprimento_cm: cx_ref.map(|c| c.comprimento_cm),
            caixa_largura_cm: cx_ref.map(|c| c.largura_cm),
            empilhamento_max: cx_ref.map(|c| c.empilhamento_max),
            peso_unitario_kg: peso_unitario,
            peso_caixa_estimado_kg: peso_caixa_est,
            classe_empilhamento: classe_emp,
            insumo_caixa_erp: ins_cod,
            insumo_caixa_erp_desc: ins_desc,
            camadas_override,
            vendas_varejo,
            media_varejo,
            vendas_atacado,
            media_atacado,
            vendas_total,
            media_total,
            percentual_abc: 0.0,
            acumulado_abc: 0.0,
            curva_abc: "C".into(),
            meta_meses_efetiva,
            caixas_necessarias_picking: nec_pick,
            caixas_necessarias_pulmao: nec_pulm,
            caixas_necessarias_total: nec_tot,
            alocacoes: Vec::new(),
            enderecos_picking: Vec::new(),
            enderecos_pulmao: Vec::new(),
            total_caixas_alocadas: 0,
            total_unidades_alocadas: 0,
            cobertura_meses_alocada: None,
            situacao_alocacao: "sem_endereco".into(),
            op_pendente_unidades,
            op_pendente_caixas,
            op_pendente_lotes,
            op_proxima_etapa,
            vendas_abertas_unidades: {
                *vendas_abertas_map.get(&codigo).unwrap_or(&0) as i32
            },
            vendas_abertas_caixas: {
                let v_ab = *vendas_abertas_map.get(&codigo).unwrap_or(&0) as i32;
                qtde_cx_efetiva
                    .filter(|&q| q > 0 && v_ab > 0)
                    .map(|q| ((v_ab as f64) / (q as f64)).ceil() as i32)
                    .unwrap_or(0)
            },
            saldo_projetado_unidades: {
                let v_ab = *vendas_abertas_map.get(&codigo).unwrap_or(&0) as i32;
                (estoque_atual + (op_pendente_unidades as f64) - (v_ab as f64)).round() as i32
            },
            caixas_alvo_estoque: {
                let v_ab = *vendas_abertas_map.get(&codigo).unwrap_or(&0) as i32;
                calcular_alvo_estoque_caixas(
                    estoque_atual,
                    op_pendente_unidades,
                    v_ab,
                    true,
                    qtde_cx_efetiva,
                    teto_sku_padrao,
                )
            },
            enderecos_picking_global: Vec::new(),
            enderecos_pulmao_global: Vec::new(),
            estruturas_alocadas: Vec::new(),
            total_caixas_alocadas_global: 0,
            total_unidades_alocadas_global: 0,
            tem_estrutura_liberada: true,
            sugestao_caixa_id: None,
            sugestao_caixa_codigo: None,
            sugestao_insumo_erp: None,
            motivo_sugestao_caixa: None,
            frequencia_pedidos_mes: arred2(
                (freq_pedidos_map.get(&codigo).copied().unwrap_or(0) as f64) / janela_f.max(1.0),
            ),
            demanda_pico_p85_mes: arred2(
                pico_p85_map.get(&codigo).copied().unwrap_or(0.0).max(media_total),
            ),
            estabilidade_picking: "estavel".into(),
            afinidade_top: afinidade_map.remove(&codigo).unwrap_or_default(),
        });
    }

    // Bug A5: preencher sugestões SOMENTE LEITURA de caixa para produtos sem caixa, e checar estruturas liberadas (A2)
    let mut freq_caixa_familia: HashMap<(String, Option<String>, i32), HashMap<String, usize>> =
        HashMap::new();
    for p in &produtos {
        if p.tipo != "apoio" {
            if let (Some(cid), Some(q)) = (&p.caixa_id, p.qtde_cx_efetiva) {
                if q > 0 {
                    *freq_caixa_familia
                        .entry((p.linha_prefix.clone(), p.familia.clone(), q))
                        .or_default()
                        .entry(cid.clone())
                        .or_insert(0) += 1;
                }
            }
        }
    }

    for p in &mut produtos {
        p.tem_estrutura_liberada = est_rows.iter().any(|e| {
            if !e.ativo {
                return false;
            }
            let pos_est: Vec<&Posicao> = todas_posicoes
                .iter()
                .filter(|pos| pos.ativo && pos.estrutura_id == e.id)
                .collect();
            if pos_est.is_empty() {
                produto_pertence_a_linhas(p, &e.linhas_permitidas)
            } else {
                pos_est
                    .iter()
                    .any(|pos| produto_pertence_a_linhas(p, linhas_efetivas_vao(pos, &e.linhas_permitidas)))
            }
        });

        if p.caixa_id.is_none() && p.tipo != "apoio" {
            if let Some(ref ins) = p.insumo_caixa_erp {
                let ins_up = ins.trim().to_ascii_uppercase();
                p.sugestao_insumo_erp = Some(ins.clone());
                if let Some(cid) = insumo_para_caixa.get(&ins_up) {
                    if let Some(cx) = caixa_por_id.get(cid) {
                        p.sugestao_caixa_id = Some(cx.id.clone());
                        p.sugestao_caixa_codigo = Some(cx.codigo.clone());
                        p.motivo_sugestao_caixa = Some(format!(
                            "Caixa {} vinculada ao insumo ERP {ins} (aguardando vínculo/confirmação)",
                            cx.codigo
                        ));
                    }
                } else {
                    p.motivo_sugestao_caixa = Some(format!(
                        "Insumo {ins} presente na ficha/ERP, mas ainda não cadastrado como Caixa no Nexus"
                    ));
                }
            } else if let Some(q) = p.qtde_cx_efetiva.filter(|&v| v > 0) {
                if let Some(cands) = freq_caixa_familia.get(&(p.linha_prefix.clone(), p.familia.clone(), q)) {
                    if let Some((cid, _)) = cands.iter().max_by_key(|(_, cnt)| *cnt) {
                        if let Some(cx) = caixa_por_id.get(cid) {
                            p.sugestao_caixa_id = Some(cx.id.clone());
                            p.sugestao_caixa_codigo = Some(cx.codigo.clone());
                            p.sugestao_insumo_erp = cx.insumo_erp_codigo.clone();
                            p.motivo_sugestao_caixa = Some(format!(
                                "Sugestão por produto da mesma linha/família com {q} un/cx (caixa {})",
                                cx.codigo
                            ));
                        }
                    }
                }
            }
        }
    }

    aplicar_curva_abc(&mut produtos);

    // Processamento único de alocações globalmente (TODAS as estruturas)
    let pos_por_id_global: HashMap<String, &Posicao> =
        todas_posicoes.iter().map(|p| (p.id.clone(), p)).collect();

    let mut base_count_por_pos: HashMap<String, usize> = HashMap::new();
    for r in &aloc_rows {
        let emp_sobre: Option<String> = r.get("empilhado_sobre");
        if emp_sobre.as_deref().map(str::trim).filter(|s| !s.is_empty()).is_none() {
            let pid: String = r.get("posicao_id");
            *base_count_por_pos.entry(pid).or_insert(0) += 1;
        }
    }

    let mut itens_por_pos_global: HashMap<String, Vec<AlocacaoItemView>> = HashMap::new();
    let mut base_dims_por_pos: HashMap<(String, String), (f64, f64)> = HashMap::new();

    for r in aloc_rows {
        let id: String = r.get("id");
        let posicao_id: String = r.get("posicao_id");
        let produto_codigo: String = r.get("produto_codigo");
        let fileiras_largura: i32 = r.get("fileiras_largura");
        let camadas_altura: i32 = r.get("camadas_altura");
        let fixado: bool = r.get("fixado");
        let observacoes: Option<String> = r.get("observacoes");
        let orientacao_raw: String = r.try_get("orientacao_modo").map_err(ErroApi::from)?;
        let orientacao_modo = normalizar_orientacao_modo(Some(&orientacao_raw));
        let empilhado_sobre: Option<String> = r
            .try_get::<Option<String>, _>("empilhado_sobre")
            .map_err(ErroApi::from)?
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != &produto_codigo);

        let Some(pos) = pos_por_id_global.get(&posicao_id).copied() else {
            continue;
        };
        let Some(fb) = fallback_map.get(&produto_codigo) else {
            continue;
        };
        let cx_ref = fb.caixa_id.as_ref().and_then(|cid| caixa_por_id.get(cid)).copied();
        let folga_est = folga_por_est
            .get(&pos.estrutura_id)
            .copied()
            .unwrap_or(FOLGA_LARGURA_PALETE_PADRAO_CM);
        let unico_na_base =
            base_count_por_pos.get(&posicao_id).copied().unwrap_or(0) == 1 && empilhado_sobre.is_none();

        let pos_efetiva = if let Some(ref base_cod) = empilhado_sobre {
            if let Some(&(bw, bd)) = base_dims_por_pos.get(&(posicao_id.clone(), base_cod.clone())) {
                Posicao {
                    largura_cm: pos.largura_cm.min(bw),
                    comprimento_cm: pos.comprimento_cm.min(bd),
                    ..pos.clone()
                }
            } else {
                pos.clone()
            }
        } else {
            pos.clone()
        };

        let geom = resolver_geometria_leitura(
            &pos_efetiva,
            cx_ref,
            fileiras_largura,
            camadas_altura,
            fb.qtde_cx,
            fb.media_total,
            &orientacao_modo,
            unico_na_base,
            folga_est,
        );

        if empilhado_sobre.is_none() {
            let prof_cx = match geom.orientacao_efetiva.as_str() {
                "rotacionado" => cx_ref.map(|c| c.largura_cm).unwrap_or(20.0),
                _ => cx_ref.map(|c| c.comprimento_cm).unwrap_or(20.0),
            };
            let base_d = if geom.palete_inteiro && geom.amarrado {
                pos.comprimento_cm
            } else {
                ((geom.caixas_comp.max(1) as f64) * prof_cx).min(pos.comprimento_cm)
            };
            base_dims_por_pos.insert(
                (posicao_id.clone(), produto_codigo.clone()),
                (geom.largura_ocupada_cm.min(pos.largura_cm), base_d),
            );
        }

        let peso_estimado_kg = fb
            .peso_caixa_estimado_kg
            .map(|p| arred2(p * (geom.total_caixas as f64)));

        let estabilidade_item = if geom.amarrado {
            "amarrado".to_string()
        } else {
            "estavel".to_string()
        };
        let view = AlocacaoItemView {
            id,
            posicao_id: posicao_id.clone(),
            posicao_codigo: pos.codigo.clone(),
            estrutura_id: pos.estrutura_id.clone(),
            papel: pos.papel.clone(),
            andar: pos.andar,
            nivel: pos.nivel,
            produto_codigo: produto_codigo.clone(),
            produto_descricao: fb.descricao.clone(),
            linha_prefix: fb.linha_prefix.clone(),
            nome_linha: fb.nome_linha.clone(),
            fileiras_largura,
            camadas_altura,
            fixado,
            observacoes,
            caixa_id: cx_ref.map(|c| c.id.clone()),
            caixa_codigo: cx_ref.map(|c| c.codigo.clone()),
            caixa_altura_cm: cx_ref.map(|c| c.altura_cm),
            caixa_comprimento_cm: cx_ref.map(|c| c.comprimento_cm),
            caixa_largura_cm: cx_ref.map(|c| c.largura_cm),
            caixas_comprimento: geom.caixas_comp,
            max_camadas: geom.max_cam,
            total_caixas: geom.total_caixas,
            qtde_cx: fb.qtde_cx,
            total_unidades: geom.total_unidades,
            largura_ocupada_cm: geom.largura_ocupada_cm,
            altura_ocupada_cm: geom.altura_ocupada_cm,
            altura_vao_cm: pos.altura_cm,
            estouro_altura: geom.estouro_altura,
            cobertura_meses: geom.cobertura_meses,
            peso_estimado_kg,
            orientacao_modo,
            orientacao_efetiva: geom.orientacao_efetiva,
            modo_pedido: geom.modo_pedido,
            modo_aplicado: geom.modo_aplicado,
            motivo_aplicacao: geom.motivo_aplicacao,
            estabilidade_status: estabilidade_item,
            empilhado_sobre,
            z_base_cm: 0.0,
            volume_ocupado_m3: geom.volume_ocupado_m3,
            amarrado: geom.amarrado,
            apoio_pct: None,
            alerta_estabilidade: None,
        };
        itens_por_pos_global.entry(posicao_id).or_default().push(view);
    }

    let estruturas = montar_estruturas_com_ocupacao(est_rows, &todas_posicoes, &itens_por_pos_global);
    let lotes_est: Vec<AlocacaoLoteView> = if estrutura_ativa_id == "TODAS" {
        lotes_todos
    } else {
        lotes_todos
            .into_iter()
            .filter(|l| l.estrutura_id == estrutura_ativa_id)
            .collect()
    };
    let mut lotes_por_pos: HashMap<String, Vec<AlocacaoLoteView>> = HashMap::new();
    for l in &lotes_est {
        lotes_por_pos
            .entry(l.posicao_id.clone())
            .or_default()
            .push(l.clone());
    }

    let mut pos_por_est: HashMap<String, Vec<&Posicao>> = HashMap::new();
    for pos in &todas_posicoes {
        pos_por_est.entry(pos.estrutura_id.clone()).or_default().push(pos);
    }
    let mut cotas_por_est: HashMap<String, HashMap<i32, f64>> = HashMap::new();
    for (eid, lista) in pos_por_est {
        let cloned: Vec<Posicao> = lista.into_iter().cloned().collect();
        cotas_por_est.insert(eid, calcular_cotas_base_andares(&cloned));
    }

    let mut itens_por_prod: HashMap<String, Vec<AlocacaoItemView>> = HashMap::new();
    let mut global_itens_por_prod: HashMap<String, Vec<AlocacaoItemView>> = HashMap::new();
    let mut posicoes_com_itens: Vec<PosicaoComItens> = Vec::with_capacity(posicoes.len());
    let mut posicoes_ocupadas = 0usize;
    let mut soma_pct = 0.0;
    let mut ativas_count = 0usize;
    let mut vaos_altura_nao_medida = 0usize;

    for pos in posicoes {
        let mut itens = itens_por_pos_global.remove(&pos.id).unwrap_or_default();
        let lotes = lotes_por_pos.remove(&pos.id).unwrap_or_default();
        let (volume_vao_m3, volume_ocupado_m3, cubagem_pct, area_ocupada_pct, estabilidade_status, estabilidade_resumo) =
            avaliar_estabilidade_vao(&pos, &mut itens, &peso_cx_por_prod, &classe_por_prod);

        for it in &mut itens {
            if let Some(pct) = it.apoio_pct {
                if it.alerta_estabilidade.is_some() {
                    it.estabilidade_status = format!("alerta ({pct:.0}%)");
                }
            }
            global_itens_por_prod
                .entry(it.produto_codigo.clone())
                .or_default()
                .push(it.clone());
            itens_por_prod
                .entry(it.produto_codigo.clone())
                .or_default()
                .push(it.clone());
        }

        let larg_itens_cm: f64 = itens
            .iter()
            .filter(|i| i.empilhado_sobre.is_none())
            .map(|i| i.largura_ocupada_cm)
            .sum();
        let (largura_ocupada_cm, ocupacao_pct, tem_estouro) =
            if itens.is_empty() && pos.tipo_ocupacao == "misto" {
                let pct = pos.ocupacao_manual_pct.unwrap_or(50.0).clamp(0.0, 100.0);
                let larg = arred2(pos.largura_cm * (pct / 100.0));
                (larg, pct, false)
            } else if itens.is_empty() && pos.tipo_ocupacao == "reservado" {
                (0.0, 0.0, false)
            } else {
                let pct = if pos.largura_cm > 0.0 {
                    (larg_itens_cm / pos.largura_cm) * 100.0
                } else {
                    0.0
                };
                let estouro_larg =
                    !pos.compartilhado_fracionado && larg_itens_cm > pos.largura_cm + 1e-6;
                let estouro_alt = itens.iter().any(|i| i.estouro_altura);
                (larg_itens_cm, pct, estouro_larg || estouro_alt)
            };
        let largura_livre_cm = (pos.largura_cm - largura_ocupada_cm).max(0.0);
        let total_caixas: i32 = itens.iter().map(|i| i.total_caixas).sum();
        let total_unidades: i32 = itens.iter().map(|i| i.total_unidades).sum();
        let cota_base_cm = cotas_por_est
            .get(&pos.estrutura_id)
            .and_then(|m| m.get(&pos.andar))
            .copied()
            .unwrap_or(0.0);
        let acesso_equipamento = acesso_equipamento_por_cota(cota_base_cm).to_string();
        let peso_carga_kg = arred2(itens.iter().filter_map(|i| i.peso_estimado_kg).sum());
        let peso_total_com_palete_kg = if !itens.is_empty() && peso_carga_kg > 0.0 {
            arred2(peso_carga_kg + TARA_PALETE_PBR_KG)
        } else {
            0.0
        };
        if pos.ativo && !eh_vao_fora_medicao_real(&pos) {
            ativas_count += 1;
            if !pos.altura_medida {
                vaos_altura_nao_medida += 1;
            }
            if !itens.is_empty()
                || pos.tipo_ocupacao == "misto"
                || pos.tipo_ocupacao == "reservado"
            {
                posicoes_ocupadas += 1;
            }
            soma_pct += ocupacao_pct.min(100.0);
        }
        posicoes_com_itens.push(PosicaoComItens {
            posicao: pos,
            itens,
            lotes,
            largura_ocupada_cm,
            largura_livre_cm,
            ocupacao_pct,
            tem_estouro,
            total_caixas,
            total_unidades,
            peso_carga_kg,
            peso_total_com_palete_kg,
            cota_base_cm,
            acesso_equipamento,
            volume_vao_m3,
            volume_ocupado_m3,
            cubagem_pct,
            area_ocupada_pct,
            estabilidade_status,
            estabilidade_resumo,
        });
    }

    // Itens de outras estruturas que não estavam em `posicoes` da estrutura ativa ainda precisam entrar no mapa global!
    if estrutura_ativa_id != "TODAS" {
        for pos in &todas_posicoes {
            if pos.estrutura_id == estrutura_ativa_id {
                continue;
            }
            if let Some(mut itens) = itens_por_pos_global.remove(&pos.id) {
                let _ = avaliar_estabilidade_vao(pos, &mut itens, &peso_cx_por_prod, &classe_por_prod);
                for it in itens {
                    global_itens_por_prod
                        .entry(it.produto_codigo.clone())
                        .or_default()
                        .push(it);
                }
            }
        }
    }

    let mut alocados = 0usize;
    let mut alocado_outra_estrutura = 0usize;
    let mut linha_sem_estrutura = 0usize;
    let mut sem_endereco = 0usize;
    let mut sem_caixa = 0usize;
    let mut sem_caixa_acabados_kits = 0usize;
    let mut sem_caixa_apoio = 0usize;
    let mut sem_qtde_cx = 0usize;
    let mut estoque_acima_capacidade = 0usize;
    let mut linhas_sem_est_agg: BTreeMap<String, (String, usize, usize, Vec<String>)> = BTreeMap::new();

    for p in &mut produtos {
        let alocs = itens_por_prod.remove(&p.codigo).unwrap_or_default();
        let alocs_global = global_itens_por_prod.remove(&p.codigo).unwrap_or_else(|| alocs.clone());

        p.enderecos_picking = alocs
            .iter()
            .filter(|a| a.papel == "picking")
            .map(|a| a.posicao_codigo.clone())
            .collect();
        p.enderecos_pulmao = alocs
            .iter()
            .filter(|a| a.papel == "pulmao")
            .map(|a| a.posicao_codigo.clone())
            .collect();
        p.total_caixas_alocadas = alocs.iter().map(|a| a.total_caixas).sum();
        p.total_unidades_alocadas = alocs.iter().map(|a| a.total_unidades).sum();

        let fmt_global_addr = |a: &AlocacaoItemView| -> String {
            let est_nome = est_nome_por_id
                .get(&a.estrutura_id)
                .map(String::as_str)
                .unwrap_or(&a.estrutura_id);
            format!("{est_nome} · {}", a.posicao_codigo)
        };
        p.enderecos_picking_global = alocs_global
            .iter()
            .filter(|a| a.papel == "picking")
            .map(fmt_global_addr)
            .collect();
        p.enderecos_pulmao_global = alocs_global
            .iter()
            .filter(|a| a.papel == "pulmao")
            .map(fmt_global_addr)
            .collect();
        let mut est_set: BTreeSet<String> = BTreeSet::new();
        for a in &alocs_global {
            est_set.insert(a.estrutura_id.clone());
        }
        p.estruturas_alocadas = est_set.into_iter().collect();
        p.total_caixas_alocadas_global = alocs_global.iter().map(|a| a.total_caixas).sum();
        p.total_unidades_alocadas_global = alocs_global.iter().map(|a| a.total_unidades).sum();

        p.cobertura_meses_alocada = if p.media_total > 0.0 && p.total_unidades_alocadas_global > 0 {
            Some((p.total_unidades_alocadas_global as f64) / p.media_total)
        } else {
            None
        };
        p.situacao_alocacao = situacao_alocacao_produto_global(
            &p.caixa_id,
            p.qtde_cx_efetiva,
            &alocs,
            &p.estruturas_alocadas,
            p.tem_estrutura_liberada,
            p.estoque_caixas,
            p.total_caixas_alocadas_global,
            teto_sku_padrao,
        );
        let cap_pick: i32 = alocs_global
            .iter()
            .filter(|a| a.papel == "picking")
            .map(|a| a.total_caixas)
            .sum();
        p.alocacoes = alocs;
        p.estabilidade_picking = classificar_estabilidade_picking(p, cap_pick).to_string();

        if !p.estruturas_alocadas.is_empty() {
            alocados += 1;
        }
        match p.situacao_alocacao.as_str() {
            "sem_caixa" => {
                sem_caixa += 1;
                if p.tipo == "apoio" {
                    sem_caixa_apoio += 1;
                } else {
                    sem_caixa_acabados_kits += 1;
                }
            }
            "sem_qtde_cx" => sem_qtde_cx += 1,
            "alocado_outra_estrutura" => alocado_outra_estrutura += 1,
            "linha_sem_estrutura" => {
                linha_sem_estrutura += 1;
                let entry = linhas_sem_est_agg
                    .entry(p.linha_prefix.clone())
                    .or_insert_with(|| (p.nome_linha.clone(), 0, 0, Vec::new()));
                entry.1 += 1;
                entry.2 += p.op_pendente_lotes;
                if entry.3.len() < 5 {
                    entry.3.push(p.codigo.clone());
                }
            }
            "sem_endereco" => sem_endereco += 1,
            "estoque_acima_capacidade" => estoque_acima_capacidade += 1,
            _ => {}
        }
    }

    let linhas_sem_estrutura: Vec<LinhaSemEstruturaResumo> = linhas_sem_est_agg
        .into_iter()
        .map(|(lp, (nl, prods_cnt, ops_cnt, exs))| LinhaSemEstruturaResumo {
            linha_prefix: lp,
            nome_linha: nl,
            produtos_ativos_count: prods_cnt,
            ops_chegando_count: ops_cnt,
            exemplos_produtos: exs,
        })
        .collect();

    let agrupados_insumos = agrupar_insumos_caixa_nao_vinculados(insumos_nao_vinculados);
    let mut insumos_map_final: BTreeMap<String, InsumoCaixaErpNaoVinculado> = BTreeMap::new();
    for (ingredient_code, (description, mut prods)) in agrupados_insumos {
        let up = ingredient_code.trim().to_ascii_uppercase();
        let registrada = todos_insumos_cadastrados.contains(&up);
        let meta = items_caixa_meta.get(&up);
        let qtd_produtos = prods.len() as i64;
        prods.truncate(5);
        insumos_map_final.insert(
            up,
            InsumoCaixaErpNaoVinculado {
                ingredient_code,
                description,
                qtd_produtos,
                exemplos_produtos: prods,
                largura_cm: meta.and_then(|m| m.1).filter(|&v| v > 0.0),
                altura_cm: meta.and_then(|m| m.3).filter(|&v| v > 0.0),
                comprimento_cm: meta.and_then(|m| m.2).filter(|&v| v > 0.0),
                peso_tara_kg: meta.and_then(|m| m.4).filter(|&v| v > 0.0),
                origem_deteccao: "ficha_erp".into(),
                registrada_no_nexus: registrada,
            },
        );
    }
    // Bug A5 fix: incluir todas as caixas ERP de `items` (9.04.xxx, etc.) que ainda não existem em expedicao_caixas
    for (code_up, (desc, l, c, a, tara)) in &items_caixa_meta {
        if !todos_insumos_cadastrados.contains(code_up) && !insumos_map_final.contains_key(code_up) {
            insumos_map_final.insert(
                code_up.clone(),
                InsumoCaixaErpNaoVinculado {
                    ingredient_code: code_up.clone(),
                    description: desc.clone(),
                    qtd_produtos: 0,
                    exemplos_produtos: Vec::new(),
                    largura_cm: l.filter(|&v| v > 0.0),
                    altura_cm: a.filter(|&v| v > 0.0),
                    comprimento_cm: c.filter(|&v| v > 0.0),
                    peso_tara_kg: tara.filter(|&v| v > 0.0),
                    origem_deteccao: "items_erp".into(),
                    registrada_no_nexus: false,
                },
            );
        }
    }
    let insumos_caixa_erp: Vec<InsumoCaixaErpNaoVinculado> = insumos_map_final.into_values().collect();
    let caixas_erp_nao_cadastradas_count = insumos_caixa_erp
        .iter()
        .filter(|i| !i.registrada_no_nexus)
        .count();

    let mut ops_com_alerta_espaco = 0usize;
    let prod_por_cod_resumo: HashMap<&str, &ProdutoDimensao> =
        produtos.iter().map(|p| (p.codigo.as_str(), p)).collect();
    for op in &ops_brutas {
        if let Some(p) = prod_por_cod_resumo.get(op.produto_codigo.as_str()) {
            let un = op.unidades_fixas.unwrap_or_else(|| {
                calcular_unidades_op(
                    op.quantidade_kg,
                    op.prog_envase_un,
                    p.peso_unitario_kg,
                    op.envasado_parcial,
                )
            });
            let op_cx = p
                .qtde_cx_efetiva
                .filter(|&q| q > 0 && un > 0)
                .map(|q| ((un as f64) / (q as f64)).ceil() as i32)
                .unwrap_or(0);
            let tem_end_global = !p.estruturas_alocadas.is_empty();
            let (sit, _) = classificar_espaco_op(
                p.qtde_cx_efetiva,
                p.estoque_caixas,
                op_cx,
                p.total_caixas_alocadas_global,
                tem_end_global,
            );
            if sit != "ok" || (!tem_end_global && !p.tem_estrutura_liberada) {
                ops_com_alerta_espaco += 1;
            }
        }
    }

    let tarefas_fefo = calcular_tarefas_reposicao_fefo(&lotes_est, &posicoes_com_itens);
    let alertas_validade_crit = lotes_est
        .iter()
        .filter(|l| l.status_validade == "vencido" || l.status_validade == "critico_90d")
        .count();
    let caixas_incompletas_count = caixas.iter().filter(|c| c.cadastro_incompleto).count();
    let produtos_sem_estoque_alocados = produtos
        .iter()
        .filter(|p| {
            p.estoque_atual <= 0.0
                && p.op_pendente_lotes == 0
                && p.op_pendente_unidades <= 0
                && !p.estruturas_alocadas.is_empty()
        })
        .count();

    let resumo = PainelResumo {
        total_produtos: produtos.len(),
        alocados,
        sem_endereco,
        alocados_outra_estrutura: alocado_outra_estrutura,
        linha_sem_estrutura,
        sem_caixa,
        sem_caixa_acabados_kits,
        sem_caixa_apoio,
        caixas_incompletas_count,
        caixas_erp_nao_cadastradas_count,
        sem_qtde_cx,
        estoque_acima_capacidade,
        produtos_sem_estoque_alocados,
        vaos_altura_nao_medida_count: vaos_altura_nao_medida,
        total_posicoes: ativas_count,
        posicoes_ocupadas,
        ocupacao_media_pct: if ativas_count == 0 {
            0.0
        } else {
            arred2(soma_pct / (ativas_count as f64))
        },
        ops_chegando_count: ops_brutas.len(),
        ops_com_alerta_espaco,
        lotes_alocados_count: lotes_est.len(),
        alertas_fefo_count: tarefas_fefo.len() + alertas_validade_crit,
        linhas_sem_estrutura,
    };

    Ok(PainelComContexto {
        painel: PainelAlocacaoResponse {
            janela_meses,
            meta_meses,
            usar_meta_linha,
            estrutura_ativa_id,
            estruturas,
            posicoes: posicoes_com_itens,
            caixas,
            atacadistas,
            produtos,
            insumos_caixa_erp,
            resumo,
        },
        ops_brutas,
        tarefas_fefo,
    })
}

pub async fn listar_lotes_erp_produto(
    pool: &PgPool,
    produto_codigo: &str,
) -> Result<Vec<LoteErpSugestao>, ErroApi> {
    let cod = produto_codigo.trim();
    if cod.is_empty() {
        return Err(ErroApi::invalido("Informe o código do produto."));
    }
    let validade_meses_prod: i32 = sqlx::query_scalar(
        "SELECT COALESCE(validade_meses, 24)::int FROM produtos WHERE codigo = $1",
    )
    .bind(cod)
    .fetch_optional(pool)
    .await?
    .unwrap_or(24)
    .max(1);

    let rows = sqlx::query(
        "SELECT ell.lote, ell.data_envase, ell.data_lote, ell.quantidade_kg, ell.unidades, ell.resultado, \
                sm.details AS erp_details \
         FROM erp_lotes_laudos ell \
         LEFT JOIN LATERAL ( \
             SELECT s.details \
             FROM stock_movements s \
             WHERE s.document_number = ell.lote \
               AND TRIM(s.item_code) = TRIM(ell.product_code) \
               AND s.item_type = 'produto' \
               AND s.movement_type = 'entrada' \
             ORDER BY s.ctid DESC \
             LIMIT 1 \
         ) sm ON TRUE \
         WHERE ell.product_code = $1 \
         ORDER BY ell.data_lote DESC NULLS LAST, ell.lote DESC \
         LIMIT 30",
    )
    .bind(cod)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len().min(20));
    for r in rows {
        let details: Option<String> = r.get("erp_details");
        let status_erp = details
            .as_deref()
            .and_then(|d| extrair_campo_details_erp(d, "Status"))
            .map(|s| s.to_ascii_uppercase());
        if status_erp.as_deref() == Some("CA") {
            continue;
        }
        let dt_env: Option<String> = r.get("data_envase");
        let dt_lote: Option<String> = r.get("data_lote");
        let fab = parse_data_erp_opt(dt_env.as_deref())
            .or_else(|| parse_data_erp_opt(dt_lote.as_deref()));
        let val = fab.and_then(|d| {
            d.checked_add_months(chrono::Months::new(validade_meses_prod as u32))
                .or_else(|| sugerir_validade_padrao_24m(Some(d)))
        });
        out.push(LoteErpSugestao {
            lote: r.get("lote"),
            data_fabricacao: fab.map(|d| d.format("%Y-%m-%d").to_string()),
            data_validade_sugerida: val.map(|d| d.format("%Y-%m-%d").to_string()),
            quantidade_kg: r.get("quantidade_kg"),
            unidades: r.get("unidades"),
            resultado: r.get("resultado"),
            status_erp,
        });
        if out.len() >= 20 {
            break;
        }
    }
    Ok(out)
}

pub async fn listar_reposicao_fefo(
    pool: &PgPool,
    q: &ReposicaoFefoQuery,
) -> Result<ReposicaoFefoResponse, ErroApi> {
    let painel = carregar_painel(
        pool,
        &PainelQuery {
            estrutura_id: q.estrutura_id.clone(),
            janela_meses: Some(12),
            meta_meses: Some(2.0),
            usar_meta_linha: Some(true),
            incluir_inativos: Some(false),
        },
    )
    .await?;

    let mut lotes_validade: Vec<AlocacaoLoteView> = painel
        .posicoes
        .iter()
        .flat_map(|p| p.lotes.iter().cloned())
        .collect();
    lotes_validade.sort_by(|a, b| {
        let va = a.data_validade.as_deref().unwrap_or("9999-12-31");
        let vb = b.data_validade.as_deref().unwrap_or("9999-12-31");
        va.cmp(vb)
            .then_with(|| a.produto_codigo.cmp(&b.produto_codigo))
            .then_with(|| a.lote.cmp(&b.lote))
    });

    let tarefas = calcular_tarefas_reposicao_fefo(&lotes_validade, &painel.posicoes);

    let mut total_caixas_em_lotes = 0i32;
    let mut vencidos = 0usize;
    let mut criticos_90d = 0usize;
    let mut atencao_180d = 0usize;
    for l in &lotes_validade {
        total_caixas_em_lotes += l.caixas;
        match l.status_validade.as_str() {
            "vencido" => vencidos += 1,
            "critico_90d" => criticos_90d += 1,
            "atencao_180d" => atencao_180d += 1,
            _ => {}
        }
    }
    let violacoes_fefo = tarefas.iter().filter(|t| t.tipo == "violacao_fefo").count();
    let reposicoes_pendentes = tarefas.len() - violacoes_fefo;

    Ok(ReposicaoFefoResponse {
        estrutura_ativa_id: painel.estrutura_ativa_id,
        resumo: ReposicaoFefoResumo {
            total_lotes: lotes_validade.len(),
            total_caixas_em_lotes,
            vencidos,
            criticos_90d,
            atencao_180d,
            violacoes_fefo,
            reposicoes_pendentes,
        },
        tarefas,
        lotes_validade,
    })
}

async fn garantir_alocacao_em_vao_tx(
    tx: &mut PgConnection,
    posicao_id: &str,
    produto_codigo: &str,
) -> Result<(), ErroApi> {
    let ja_existe: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM expedicao_alocacoes WHERE posicao_id = $1 AND produto_codigo = $2)",
    )
    .bind(posicao_id)
    .bind(produto_codigo)
    .fetch_one(&mut *tx)
    .await?;
    if ja_existe {
        return Ok(());
    }
    let pos_row = sqlx::query(
        "SELECT altura_cm, COALESCE(tipo_ocupacao, 'padrao') AS tipo_ocupacao \
         FROM expedicao_posicoes WHERE id = $1",
    )
    .bind(posicao_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(pos_row) = pos_row else {
        return Ok(());
    };
    let tipo_ocup: String = pos_row.get("tipo_ocupacao");
    if tipo_ocup != "padrao" {
        return Ok(());
    }
    let altura_cm: f64 = pos_row.get("altura_cm");
    let cx_map = carregar_mapa_caixas_produtos_tx(tx, &[produto_codigo.to_string()]).await?;
    let cx_ref = cx_map.get(produto_codigo);
    let cam = calcular_camadas_compat_vao(altura_cm, cx_ref, None, 1).max(1);
    let aloc_id = slug_id("aloc");
    sqlx::query(
        "INSERT INTO expedicao_alocacoes \
         (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, updated_at) \
         VALUES ($1, $2, $3, 1, $4, FALSE, NOW()) \
         ON CONFLICT (posicao_id, produto_codigo) DO NOTHING",
    )
    .bind(&aloc_id)
    .bind(posicao_id)
    .bind(produto_codigo)
    .bind(cam)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

pub async fn salvar_lote_posicao(
    pool: &PgPool,
    ctx: &AuthContext,
    input: SalvarLotePosicaoInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let pos_id = str_trim(Some(&input.posicao_id))
        .ok_or_else(|| ErroApi::invalido("Informe o vão de destino."))?;
    let prod_cod = str_trim(Some(&input.produto_codigo))
        .ok_or_else(|| ErroApi::invalido("Informe o código do produto."))?;
    let lote = str_trim(Some(&input.lote))
        .ok_or_else(|| ErroApi::invalido("Informe o número do lote."))?;
    if input.caixas < 0 {
        return Err(ErroApi::invalido("Quantidade de caixas não pode ser negativa."));
    }
    let dt_fab = parse_data_iso_leniente(input.data_fabricacao.as_deref())?;
    let dt_val = parse_data_iso_leniente(input.data_validade.as_deref())?;
    let obs = str_trim(input.observacoes.as_deref());
    let garantir = input.garantir_alocacao.unwrap_or(false);

    let pos_c = pos_id.clone();
    let prod_c = prod_cod.clone();
    let lote_c = lote.clone();
    let r = executar_em_2_passos(pool, "salvar_lote_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let Some((pos, _)) = carregar_posicao_e_folga_tx(&mut **tx, &pos_c).await? else {
                return Err(ErroApi::nao_encontrado("Posição não encontrada."));
            };
            let pos_cod = pos.codigo.clone();
            let prod_ok: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM produtos WHERE codigo = $1)")
                    .bind(&prod_c)
                    .fetch_one(&mut **tx)
                    .await?;
            if !prod_ok {
                return Err(ErroApi::nao_encontrado(format!("Produto '{prod_c}' não encontrado.")));
            }

            let antes: Option<Value> = sqlx::query_scalar(
                "SELECT to_jsonb(l) FROM expedicao_alocacao_lotes l \
                 WHERE l.posicao_id = $1 AND l.produto_codigo = $2 AND l.lote = $3 FOR UPDATE",
            )
            .bind(&pos_c)
            .bind(&prod_c)
            .bind(&lote_c)
            .fetch_optional(&mut **tx)
            .await?
            .flatten();

            if input.caixas > 0 && antes.is_none() && eh_vao_fora_medicao_real(&pos) {
                return Err(ErroApi::invalido(
                    "Vão fora da medição real — realoque os itens para outro endereço.",
                ));
            }

            if input.caixas == 0 {
                sqlx::query(
                    "DELETE FROM expedicao_alocacao_lotes \
                     WHERE posicao_id = $1 AND produto_codigo = $2 AND lote = $3",
                )
                .bind(&pos_c)
                .bind(&prod_c)
                .bind(&lote_c)
                .execute(&mut **tx)
                .await?;
            } else {
                let id = slug_id("lote");
                sqlx::query(
                    "INSERT INTO expedicao_alocacao_lotes \
                     (id, posicao_id, produto_codigo, lote, caixas, data_fabricacao, data_validade, observacoes, updated_at) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) \
                     ON CONFLICT (posicao_id, produto_codigo, lote) DO UPDATE SET \
                        caixas = EXCLUDED.caixas, \
                        data_fabricacao = COALESCE(EXCLUDED.data_fabricacao, expedicao_alocacao_lotes.data_fabricacao), \
                        data_validade = COALESCE(EXCLUDED.data_validade, expedicao_alocacao_lotes.data_validade), \
                        observacoes = COALESCE(EXCLUDED.observacoes, expedicao_alocacao_lotes.observacoes), \
                        updated_at = NOW()",
                )
                .bind(&id)
                .bind(&pos_c)
                .bind(&prod_c)
                .bind(&lote_c)
                .bind(input.caixas)
                .bind(dt_fab)
                .bind(dt_val)
                .bind(&obs)
                .execute(&mut **tx)
                .await?;

                if garantir {
                    garantir_alocacao_em_vao_tx(&mut **tx, &pos_c, &prod_c).await?;
                }
            }

            Ok(json!({
                "posicaoId": pos_c,
                "posicaoCodigo": pos_cod,
                "produtoCodigo": prod_c,
                "lote": lote_c,
                "caixas": input.caixas,
                "dataFabricacao": dt_fab.map(|d| d.format("%Y-%m-%d").to_string()),
                "dataValidade": dt_val.map(|d| d.format("%Y-%m-%d").to_string()),
                "antes": antes,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "salvar_lote_expedicao",
            "expedicao_alocacao_lote",
            &format!("{pos_id}:{prod_cod}:{lote}"),
            &format!(
                "Lote #{lote} ({prod_cod}) em {} atualizado: {} cx",
                r.resultado["posicaoCodigo"].as_str().unwrap_or(&pos_id),
                input.caixas
            ),
            r.resultado.get("antes").cloned(),
            Some(r.resultado.clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn mover_lote_posicao(
    pool: &PgPool,
    ctx: &AuthContext,
    input: MoverLoteInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let lote_id = str_trim(Some(&input.lote_id))
        .ok_or_else(|| ErroApi::invalido("Informe o lote de origem."))?;
    let dest_id = str_trim(Some(&input.destino_posicao_id))
        .ok_or_else(|| ErroApi::invalido("Informe o vão de destino."))?;
    if let Some(cx) = input.caixas {
        if cx < 1 {
            return Err(ErroApi::invalido("Informe pelo menos 1 caixa para mover."));
        }
    }

    let lote_id_c = lote_id.clone();
    let dest_id_c = dest_id.clone();
    let r = executar_em_2_passos(pool, "mover_lote_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT l.id, l.posicao_id, l.produto_codigo, l.lote, l.caixas, \
                        l.data_fabricacao, l.data_validade, l.observacoes, p.codigo AS orig_cod \
                 FROM expedicao_alocacao_lotes l \
                 JOIN expedicao_posicoes p ON p.id = l.posicao_id \
                 WHERE l.id = $1 FOR UPDATE",
            )
            .bind(&lote_id_c)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado("Registro de lote não encontrado."))?;

            let orig_pos_id: String = row.get("posicao_id");
            let orig_cod: String = row.get("orig_cod");
            if orig_pos_id == dest_id_c {
                return Err(ErroApi::regra("Origem e destino do lote são iguais."));
            }

            let Some((dest_pos, _)) = carregar_posicao_e_folga_tx(&mut **tx, &dest_id_c).await? else {
                return Err(ErroApi::nao_encontrado("Vão de destino não encontrado."));
            };
            if eh_vao_fora_medicao_real(&dest_pos) {
                return Err(ErroApi::invalido(
                    "Vão fora da medição real — realoque os itens para outro endereço.",
                ));
            }
            let dest_cod = dest_pos.codigo;

            let prod_cod: String = row.get("produto_codigo");
            let lote: String = row.get("lote");
            let orig_caixas: i32 = row.get("caixas");
            let dt_fab: Option<NaiveDate> = row.get("data_fabricacao");
            let dt_val: Option<NaiveDate> = row.get("data_validade");
            let obs: Option<String> = row.get("observacoes");

            let qtd = input.caixas.unwrap_or(orig_caixas);
            if qtd < 1 || qtd > orig_caixas {
                return Err(ErroApi::invalido(format!(
                    "Quantidade inválida ({qtd}); há {orig_caixas} cx disponíveis neste lote."
                )));
            }

            if qtd == orig_caixas {
                sqlx::query("DELETE FROM expedicao_alocacao_lotes WHERE id = $1")
                    .bind(&lote_id_c)
                    .execute(&mut **tx)
                    .await?;
            } else {
                sqlx::query(
                    "UPDATE expedicao_alocacao_lotes \
                     SET caixas = caixas - $2, updated_at = NOW() WHERE id = $1",
                )
                .bind(&lote_id_c)
                .bind(qtd)
                .execute(&mut **tx)
                .await?;
            }

            let novo_id = slug_id("lote");
            sqlx::query(
                "INSERT INTO expedicao_alocacao_lotes \
                 (id, posicao_id, produto_codigo, lote, caixas, data_fabricacao, data_validade, observacoes, updated_at) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) \
                 ON CONFLICT (posicao_id, produto_codigo, lote) DO UPDATE SET \
                    caixas = expedicao_alocacao_lotes.caixas + EXCLUDED.caixas, \
                    data_fabricacao = COALESCE(expedicao_alocacao_lotes.data_fabricacao, EXCLUDED.data_fabricacao), \
                    data_validade = COALESCE(expedicao_alocacao_lotes.data_validade, EXCLUDED.data_validade), \
                    updated_at = NOW()",
            )
            .bind(&novo_id)
            .bind(&dest_id_c)
            .bind(&prod_cod)
            .bind(&lote)
            .bind(qtd)
            .bind(dt_fab)
            .bind(dt_val)
            .bind(&obs)
            .execute(&mut **tx)
            .await?;

            garantir_alocacao_em_vao_tx(&mut **tx, &dest_id_c, &prod_cod).await?;

            Ok(json!({
                "loteId": lote_id_c,
                "lote": lote,
                "produtoCodigo": prod_cod,
                "origemPosicaoCodigo": orig_cod,
                "destinoPosicaoCodigo": dest_cod,
                "caixasMovidas": qtd,
                "restanteOrigem": orig_caixas - qtd,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "mover_lote_expedicao",
            "expedicao_alocacao_lote",
            &lote_id,
            &format!(
                "Lote #{} ({}) movido {} → {} ({} cx)",
                r.resultado["lote"].as_str().unwrap_or(""),
                r.resultado["produtoCodigo"].as_str().unwrap_or(""),
                r.resultado["origemPosicaoCodigo"].as_str().unwrap_or(""),
                r.resultado["destinoPosicaoCodigo"].as_str().unwrap_or(""),
                r.resultado["caixasMovidas"].as_i64().unwrap_or(0)
            ),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn excluir_lote_posicao(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    excluir_em_2_passos(
        pool,
        ctx,
        "excluir_lote_expedicao",
        "expedicao_alocacao_lote",
        "o registro de lote",
        "Lote removido do vão da expedição",
        id,
        "SELECT to_jsonb(l) FROM expedicao_alocacao_lotes l WHERE l.id = $1 FOR UPDATE",
        "DELETE FROM expedicao_alocacao_lotes WHERE id = $1",
        motivo,
        confirmar,
    )
    .await
}

pub async fn listar_ops_chegando(
    pool: &PgPool,
    q: &OpsChegandoQuery,
) -> Result<OpsChegandoResponse, ErroApi> {
    let ctx_painel = carregar_painel_interno(
        pool,
        &PainelQuery {
            estrutura_id: q.estrutura_id.clone(),
            janela_meses: Some(12),
            meta_meses: Some(2.0),
            usar_meta_linha: Some(true),
            incluir_inativos: Some(false),
        },
    )
    .await?;
    let painel = ctx_painel.painel;
    let ops_brutas = ctx_painel.ops_brutas;
    let prod_map: HashMap<&str, &ProdutoDimensao> = painel
        .produtos
        .iter()
        .map(|p| (p.codigo.as_str(), p))
        .collect();

    let etapa_filtro = str_trim(q.etapa.as_deref()).map(|s| s.to_ascii_lowercase());
    let apenas_alertas = q.apenas_alertas.unwrap_or(false);

    let mut itens: Vec<OpChegandoItem> = Vec::new();
    let mut em_envase_rotulagem = 0usize;
    let mut liberado_envase = 0usize;
    let mut produzido = 0usize;
    let mut planejado_quadro = 0usize;
    let mut montagem_kits = 0usize;
    let mut sem_endereco = 0usize;
    let mut alocado_outra_estrutura = 0usize;
    let mut linha_sem_estrutura = 0usize;
    let mut falta_espaco = 0usize;
    let mut total_caixas_chegando = 0i32;
    let mut linhas_sem_est_agg: BTreeMap<String, (String, usize, usize, Vec<String>)> =
        BTreeMap::new();

    for op in ops_brutas {
        let prod = prod_map.get(op.produto_codigo.as_str()).copied();
        let peso_unit = prod.and_then(|p| p.peso_unitario_kg);
        let un = op.unidades_fixas.unwrap_or_else(|| {
            calcular_unidades_op(
                op.quantidade_kg,
                op.prog_envase_un,
                peso_unit,
                op.envasado_parcial,
            )
        });
        let qtde_cx = prod.and_then(|p| p.qtde_cx_efetiva);
        let caixas_chegando = qtde_cx
            .filter(|&c| c > 0 && un > 0)
            .map(|c| ((un as f64) / (c as f64)).ceil() as i32)
            .unwrap_or(0);
        let estoque_caixas = prod.and_then(|p| p.estoque_caixas);
        let cap_alocada = prod.map(|p| p.total_caixas_alocadas_global).unwrap_or(0);
        let tem_end_global = prod.is_some_and(|p| !p.estruturas_alocadas.is_empty());
        let tem_end_local = prod.is_some_and(|p| !p.alocacoes.is_empty());
        let tem_estrut_lib = prod.map(|p| p.tem_estrutura_liberada).unwrap_or(false);
        let alocado_outra = tem_end_global && !tem_end_local && painel.estrutura_ativa_id != "TODAS";

        let (mut situacao_espaco, deficit_caixas) = classificar_espaco_op(
            qtde_cx,
            estoque_caixas,
            caixas_chegando,
            cap_alocada,
            tem_end_global,
        );
        if situacao_espaco == "sem_endereco" && !tem_estrut_lib {
            situacao_espaco = "linha_sem_estrutura".into();
        } else if situacao_espaco == "ok" && alocado_outra {
            situacao_espaco = "alocado_outra_estrutura".into();
        }

        match op.status_erp.as_str() {
            "PL" => planejado_quadro += 1,
            "KT" => montagem_kits += 1,
            _ => match op.etapa_ordem {
                1 => em_envase_rotulagem += 1,
                2 => liberado_envase += 1,
                3 => produzido += 1,
                _ => {}
            },
        }
        match situacao_espaco.as_str() {
            "sem_endereco" => sem_endereco += 1,
            "alocado_outra_estrutura" => alocado_outra_estrutura += 1,
            "linha_sem_estrutura" => {
                linha_sem_estrutura += 1;
                let lp = prod
                    .map(|p| p.linha_prefix.clone())
                    .unwrap_or_else(|| {
                        op.produto_codigo
                            .split('.')
                            .take(2)
                            .collect::<Vec<_>>()
                            .join(".")
                    });
                let nl = prod.map(|p| p.nome_linha.clone()).unwrap_or_else(|| lp.clone());
                let entry = linhas_sem_est_agg
                    .entry(lp)
                    .or_insert_with(|| (nl, 0, 0, Vec::new()));
                entry.2 += 1;
                if !entry.3.contains(&op.produto_codigo) && entry.3.len() < 5 {
                    entry.3.push(op.produto_codigo.clone());
                }
                entry.1 = entry.3.len();
            }
            "falta_espaco" => falta_espaco += 1,
            _ => {}
        }
        total_caixas_chegando += caixas_chegando;

        if let Some(ref ef) = etapa_filtro {
            if op.etapa.to_ascii_lowercase() != *ef && op.status_erp.to_ascii_lowercase() != *ef {
                continue;
            }
        }
        if apenas_alertas
            && (situacao_espaco == "ok" || situacao_espaco == "alocado_outra_estrutura")
        {
            continue;
        }

        let enderecos_outras = if alocado_outra {
            prod.map(|p| {
                p.enderecos_picking_global
                    .iter()
                    .chain(p.enderecos_pulmao_global.iter())
                    .cloned()
                    .collect()
            })
            .unwrap_or_default()
        } else {
            Vec::new()
        };

        itens.push(OpChegandoItem {
            lote_number: op.lote_number,
            status_erp: op.status_erp,
            etapa: op.etapa,
            etapa_ordem: op.etapa_ordem,
            produto_codigo: op.produto_codigo,
            produto_descricao: prod
                .map(|p| p.descricao.clone())
                .unwrap_or(op.produto_descricao),
            grupo_alocacao: prod
                .map(|p| p.grupo_alocacao.clone())
                .unwrap_or_default(),
            grupo_alocacao_nome: prod
                .map(|p| p.grupo_alocacao_nome.clone())
                .unwrap_or_default(),
            quantidade_kg: op.quantidade_kg,
            unidades_estimadas: un,
            caixas_chegando,
            qtde_cx_efetiva: qtde_cx,
            estoque_caixas,
            capacidade_alocada_caixas: cap_alocada,
            deficit_caixas,
            situacao_espaco,
            enderecos_picking: prod
                .map(|p| p.enderecos_picking_global.clone())
                .unwrap_or_default(),
            enderecos_pulmao: prod
                .map(|p| p.enderecos_pulmao_global.clone())
                .unwrap_or_default(),
            estruturas_alocadas: prod
                .map(|p| p.estruturas_alocadas.clone())
                .unwrap_or_default(),
            alocado_em_outra_estrutura: alocado_outra,
            enderecos_outras_estruturas: enderecos_outras,
            tem_estrutura_liberada: tem_estrut_lib,
            data_lote: op.data_lote,
            data_previsao: op.data_previsao,
            motivo_espera: op.motivo_espera,
        });
    }

    itens.sort_by(|a, b| {
        a.etapa_ordem
            .cmp(&b.etapa_ordem)
            .then_with(|| b.deficit_caixas.cmp(&a.deficit_caixas))
            .then_with(|| b.caixas_chegando.cmp(&a.caixas_chegando))
            .then_with(|| a.lote_number.cmp(&b.lote_number))
    });

    let linhas_sem_estrutura_list: Vec<LinhaSemEstruturaResumo> = linhas_sem_est_agg
        .into_iter()
        .map(|(lp, (nl, prods_cnt, ops_cnt, exs))| LinhaSemEstruturaResumo {
            linha_prefix: lp,
            nome_linha: nl,
            produtos_ativos_count: prods_cnt,
            ops_chegando_count: ops_cnt,
            exemplos_produtos: exs,
        })
        .collect();

    Ok(OpsChegandoResponse {
        estrutura_ativa_id: painel.estrutura_ativa_id,
        resumo: OpsChegandoResumo {
            total_ops: em_envase_rotulagem + liberado_envase + produzido + planejado_quadro + montagem_kits,
            em_envase_rotulagem,
            liberado_envase,
            produzido,
            planejado_quadro,
            montagem_kits,
            sem_endereco,
            alocado_outra_estrutura,
            linha_sem_estrutura,
            falta_espaco,
            total_caixas_chegando,
            linhas_sem_estrutura: linhas_sem_estrutura_list,
        },
        itens,
    })
}

pub async fn listar_clientes_sugestao(
    pool: &PgPool,
    q: &ClientesSugestaoQuery,
) -> Result<Vec<ClienteSugestao>, ErroApi> {
    let janela_meses = q.janela_meses.unwrap_or(12).clamp(1, 36);
    let search = str_trim(q.search.as_deref());
    let atacadistas = carregar_atacadistas(pool).await?;

    let mut qb = sqlx::QueryBuilder::new(
        "SELECT so.n_codigo, COALESCE(NULLIF(TRIM(so.c_nome), ''), 'SEM NOME') AS c_nome, \
                COUNT(DISTINCT (so.n_pedido, so.d_pedido))::bigint AS pedidos, \
                COALESCE(SUM(CASE WHEN soi.n_qtde_fat > 0 THEN soi.n_qtde_fat ELSE soi.n_qtde END), 0)::bigint AS unidades \
         FROM sales_orders so \
         JOIN sales_order_items soi ON so.n_pedido = soi.n_pedido AND so.d_pedido = soi.d_pedido \
         WHERE COALESCE(so.status_nexus, 'aberto') <> 'cancelado' \
           AND LEFT(so.d_pedido, 10) >= to_char(CURRENT_DATE - (",
    );
    qb.push_bind(janela_meses);
    qb.push("::int * INTERVAL '1 month'), 'YYYY-MM-DD')");

    if let Some(s) = &search {
        let pat = format!("%{s}%");
        qb.push(" AND (so.c_nome ILIKE ");
        qb.push_bind(pat.clone());
        qb.push(" OR CAST(COALESCE(so.n_codigo, 0) AS TEXT) LIKE ");
        qb.push_bind(pat);
        qb.push(")");
    }
    qb.push(" GROUP BY so.n_codigo, COALESCE(NULLIF(TRIM(so.c_nome), ''), 'SEM NOME') ORDER BY unidades DESC LIMIT 80");

    let rows = qb.build().fetch_all(pool).await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let codigo: Option<i32> = r.get("n_codigo");
            let nome: String = r.get("c_nome");
            let pedidos: i64 = r.get("pedidos");
            let unidades: i64 = r.get("unidades");
            let ja_atacadista = e_cliente_atacadista(codigo, Some(&nome), &atacadistas).is_some();
            ClienteSugestao {
                codigo,
                nome,
                pedidos,
                unidades,
                ja_atacadista,
            }
        })
        .collect())
}

// --- Estruturas ---

struct EstruturaNormalizada {
    nome: String,
    desc: Option<String>,
    galpao: String,
    zona: String,
    linhas_permitidas: Vec<String>,
    largura: f64,
    comp: f64,
    folga_largura: f64,
    picking_min: i32,
    teto_sku: i32,
    ordem: i32,
    ativo: bool,
}

fn validar_e_normalizar_estrutura(
    input: EstruturaInput,
    ordem_padrao: i32,
) -> Result<EstruturaNormalizada, ErroApi> {
    let nome = str_trim(Some(&input.nome))
        .ok_or_else(|| ErroApi::invalido("Informe o nome da estrutura."))?;
    let largura = input.estrado_largura_cm.unwrap_or(100.0);
    let comp = input.estrado_comprimento_cm.unwrap_or(120.0);
    if !pos_finito(largura) || !pos_finito(comp) {
        return Err(ErroApi::invalido(
            "Largura e comprimento do estrado devem ser positivos.",
        ));
    }
    let folga_raw = input
        .folga_largura_palete_cm
        .unwrap_or(FOLGA_LARGURA_PALETE_PADRAO_CM);
    if !nao_neg_finito(folga_raw) {
        return Err(ErroApi::invalido(
            "Folga de largura do palete deve ser finita e não negativa.",
        ));
    }
    let folga_largura = folga_raw.clamp(0.0, 30.0);
    let picking_min = input.picking_min_caixas.unwrap_or(2).clamp(0, 50);
    let teto_sku = input.teto_caixas_sku.unwrap_or(400).clamp(1, 2000);
    let desc = str_trim(input.descricao.as_deref());
    let zona = normalizar_zona(input.zona.as_deref());
    let galpao = str_trim(input.galpao.as_deref()).unwrap_or_else(|| {
        if zona == "afastado" {
            "Galpão 2 (Área Secundária)".to_string()
        } else {
            "Galpão 1 (Área Nobre)".to_string()
        }
    });
    let linhas_permitidas = normalizar_linhas_permitidas(input.linhas_permitidas);
    let ordem = input.ordem.unwrap_or(ordem_padrao);
    let ativo = input.ativo.unwrap_or(true);
    Ok(EstruturaNormalizada {
        nome,
        desc,
        galpao,
        zona,
        linhas_permitidas,
        largura,
        comp,
        folga_largura,
        picking_min,
        teto_sku,
        ordem,
        ativo,
    })
}

pub async fn criar_estrutura(
    pool: &PgPool,
    ctx: &AuthContext,
    input: EstruturaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let EstruturaNormalizada {
        nome,
        desc,
        galpao,
        zona,
        linhas_permitidas,
        largura,
        comp,
        folga_largura,
        picking_min,
        teto_sku,
        ordem,
        ativo,
    } = validar_e_normalizar_estrutura(input, 10)?;
    let id = slug_id("est");

    let id_c = id.clone();
    let nome_c = nome.clone();
    let desc_c = desc.clone();
    let galpao_c = galpao.clone();
    let zona_c = zona.clone();
    let linhas_c = linhas_permitidas.clone();
    let r = executar_em_2_passos(pool, "criar_estrutura_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            sqlx::query(
                "INSERT INTO expedicao_estruturas \
                 (id, nome, descricao, galpao, zona, linhas_permitidas, estrado_largura_cm, estrado_comprimento_cm, folga_largura_palete_cm, picking_min_caixas, teto_caixas_sku, ordem, ativo) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
            )
            .bind(&id_c)
            .bind(&nome_c)
            .bind(&desc_c)
            .bind(&galpao_c)
            .bind(&zona_c)
            .bind(&linhas_c)
            .bind(largura)
            .bind(comp)
            .bind(folga_largura)
            .bind(picking_min)
            .bind(teto_sku)
            .bind(ordem)
            .bind(ativo)
            .execute(&mut **tx)
            .await?;
            Ok(json!({
                "id": id_c,
                "nome": nome_c,
                "galpao": galpao_c,
                "zona": zona_c,
                "linhasPermitidas": linhas_c,
                "estradoLarguraCm": largura,
                "estradoComprimentoCm": comp,
                "folgaLarguraPaleteCm": folga_largura,
                "pickingMinCaixas": picking_min,
                "tetoCaixasSku": teto_sku,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "criar_estrutura_expedicao",
            "expedicao_estrutura",
            &id,
            &format!("Estrutura '{nome}' criada"),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn atualizar_estrutura(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    input: EstruturaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let EstruturaNormalizada {
        nome,
        desc,
        galpao,
        zona,
        linhas_permitidas,
        largura,
        comp,
        folga_largura,
        picking_min,
        teto_sku,
        ordem,
        ativo,
    } = validar_e_normalizar_estrutura(input, 1)?;
    let id_c = id.to_string();
    let nome_c = nome.clone();
    let galpao_c = galpao.clone();
    let zona_c = zona.clone();
    let linhas_c = linhas_permitidas.clone();

    let r = executar_em_2_passos(pool, "atualizar_estrutura_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let antes: Option<Value> = sqlx::query_scalar(
                "SELECT to_jsonb(e) FROM expedicao_estruturas e WHERE e.id = $1 FOR UPDATE",
            )
            .bind(&id_c)
            .fetch_optional(&mut **tx)
            .await?
            .flatten();
            let Some(antes) = antes else {
                return Err(ErroApi::nao_encontrado("Estrutura não encontrada."));
            };
            sqlx::query(
                "UPDATE expedicao_estruturas \
                 SET nome = $2, descricao = $3, galpao = $4, zona = $5, linhas_permitidas = $6, \
                     estrado_largura_cm = $7, estrado_comprimento_cm = $8, folga_largura_palete_cm = $9, \
                     picking_min_caixas = $10, teto_caixas_sku = $11, ordem = $12, ativo = $13, updated_at = NOW() \
                 WHERE id = $1",
            )
            .bind(&id_c)
            .bind(&nome_c)
            .bind(&desc)
            .bind(&galpao_c)
            .bind(&zona_c)
            .bind(&linhas_c)
            .bind(largura)
            .bind(comp)
            .bind(folga_largura)
            .bind(picking_min)
            .bind(teto_sku)
            .bind(ordem)
            .bind(ativo)
            .execute(&mut **tx)
            .await?;
            Ok(json!({
                "id": id_c,
                "antes": antes,
                "depois": {
                    "nome": nome_c,
                    "descricao": desc,
                    "galpao": galpao_c,
                    "zona": zona_c,
                    "linhasPermitidas": linhas_c,
                    "estradoLarguraCm": largura,
                    "estradoComprimentoCm": comp,
                    "folgaLarguraPaleteCm": folga_largura,
                    "pickingMinCaixas": picking_min,
                    "tetoCaixasSku": teto_sku,
                    "ordem": ordem,
                    "ativo": ativo,
                }
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "atualizar_estrutura_expedicao",
            "expedicao_estrutura",
            id,
            &format!("Estrutura '{nome}' atualizada"),
            Some(r.resultado["antes"].clone()),
            Some(r.resultado["depois"].clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn excluir_estrutura(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    if id == "estante_principal" {
        return Err(ErroApi::regra(
            "A estrutura principal não pode ser removida (edite suas prateleiras ou crie outra estante).",
        ));
    }
    excluir_em_2_passos(
        pool,
        ctx,
        "excluir_estrutura_expedicao",
        "expedicao_estrutura",
        "a estrutura",
        "Estrutura de expedição excluída",
        id,
        "SELECT to_jsonb(e) || jsonb_build_object('posicoesCount', (SELECT COUNT(*) FROM expedicao_posicoes p WHERE p.estrutura_id = e.id)) \
         FROM expedicao_estruturas e WHERE e.id = $1 FOR UPDATE",
        "DELETE FROM expedicao_estruturas WHERE id = $1",
        motivo,
        confirmar,
    )
    .await
}

pub async fn gerar_grade_estrutura(
    pool: &PgPool,
    ctx: &AuthContext,
    estrutura_id: &str,
    input: GerarGradeInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let cols: Vec<String> = input
        .colunas
        .iter()
        .map(|c| c.trim().to_ascii_uppercase())
        .filter(|c| !c.is_empty())
        .collect();
    if cols.is_empty() || input.andares.is_empty() {
        return Err(ErroApi::invalido("Informe pelo menos 1 coluna e 1 andar."));
    }
    for a in &input.andares {
        if a.andar <= 0 || !pos_finito(a.altura_cm) {
            return Err(ErroApi::invalido("Andar e altura (cm) devem ser positivos."));
        }
        validar_papel(&a.papel)?;
    }
    if let Some(l) = input.largura_cm {
        if !pos_finito(l) {
            return Err(ErroApi::invalido("Dimensões da posição devem ser positivas."));
        }
    }
    if let Some(c) = input.comprimento_cm {
        if !pos_finito(c) {
            return Err(ErroApi::invalido("Dimensões da posição devem ser positivas."));
        }
    }

    let est_id = estrutura_id.to_string();
    let substituir = input.substituir_nao_fixadas.unwrap_or(false);
    let r = executar_em_2_passos(pool, "gerar_grade_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT estrado_largura_cm, estrado_comprimento_cm FROM expedicao_estruturas WHERE id = $1",
            )
            .bind(&est_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado("Estrutura não encontrada."))?;

            let larg = input.largura_cm.unwrap_or_else(|| row.get("estrado_largura_cm"));
            let comp = input.comprimento_cm.unwrap_or_else(|| row.get("estrado_comprimento_cm"));
            if !pos_finito(larg) || !pos_finito(comp) {
                return Err(ErroApi::invalido("Dimensões da posição devem ser positivas."));
            }

            struct GradePosicaoItem {
                id: String,
                codigo: String,
                coluna: String,
                coluna_ordem: i32,
                nivel: i32,
                andar: i32,
                lado: i32,
                papel: String,
                altura_cm: f64,
                altura_medida: bool,
                linhas_json: Option<Value>,
            }

            let mut grade: Vec<GradePosicaoItem> = Vec::new();
            let mut idx_por_codigo: HashMap<String, usize> = HashMap::new();

            for a in &input.andares {
                let lados = a.lados.unwrap_or(2).clamp(1, 2);
                let papel = validar_papel(&a.papel)?;
                let alt_med = a.altura_medida.unwrap_or(false);
                let linhas_json = a
                    .linhas_permitidas
                    .as_ref()
                    .map(|v| serde_json::json!(normalizar_linhas_permitidas(Some(v.clone()))));
                for lado in 1..=lados {
                    let nivel = if lados == 1 { a.andar } else { (a.andar - 1) * 2 + lado };
                    for (col_idx, col) in cols.iter().enumerate() {
                        let codigo = format!("{col}{nivel}");
                        let item = GradePosicaoItem {
                            id: format!("{est_id}:{codigo}"),
                            codigo: codigo.clone(),
                            coluna: col.clone(),
                            coluna_ordem: (col_idx + 1) as i32,
                            nivel,
                            andar: a.andar,
                            lado,
                            papel: papel.clone(),
                            altura_cm: a.altura_cm,
                            altura_medida: alt_med,
                            linhas_json: linhas_json.clone(),
                        };
                        if let Some(&idx) = idx_por_codigo.get(&codigo) {
                            grade[idx] = item;
                        } else {
                            idx_por_codigo.insert(codigo, grade.len());
                            grade.push(item);
                        }
                    }
                }
            }

            let codigos_existentes: HashSet<String> = sqlx::query_scalar::<_, String>(
                "SELECT codigo FROM expedicao_posicoes WHERE estrutura_id = $1",
            )
            .bind(&est_id)
            .fetch_all(&mut **tx)
            .await?
            .into_iter()
            .collect();

            let criadas = grade
                .iter()
                .filter(|p| !codigos_existentes.contains(&p.codigo))
                .count();
            let atualizadas = grade.len() - criadas;

            let mut ids = Vec::with_capacity(grade.len());
            let mut codigos = Vec::with_capacity(grade.len());
            let mut colunas = Vec::with_capacity(grade.len());
            let mut colunas_ordem = Vec::with_capacity(grade.len());
            let mut niveis = Vec::with_capacity(grade.len());
            let mut andares = Vec::with_capacity(grade.len());
            let mut lados_vec = Vec::with_capacity(grade.len());
            let mut papeis = Vec::with_capacity(grade.len());
            let mut alturas_cm = Vec::with_capacity(grade.len());
            let mut alturas_medidas = Vec::with_capacity(grade.len());
            let mut linhas_jsons: Vec<Option<Value>> = Vec::with_capacity(grade.len());

            for p in &grade {
                ids.push(p.id.as_str());
                codigos.push(p.codigo.as_str());
                colunas.push(p.coluna.as_str());
                colunas_ordem.push(p.coluna_ordem);
                niveis.push(p.nivel);
                andares.push(p.andar);
                lados_vec.push(p.lado);
                papeis.push(p.papel.as_str());
                alturas_cm.push(p.altura_cm);
                alturas_medidas.push(p.altura_medida);
                linhas_jsons.push(p.linhas_json.clone());
            }

            sqlx::query(
                "INSERT INTO expedicao_posicoes \
                 (id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel, largura_cm, comprimento_cm, altura_cm, altura_medida, linhas_permitidas, ativo) \
                 SELECT u.id, $1, u.codigo, u.coluna, u.coluna_ordem, u.nivel, u.andar, u.lado, u.papel, $2, $3, u.altura_cm, u.altura_medida, \
                        CASE \
                            WHEN u.linhas_json IS NULL THEN COALESCE(prev.linhas_permitidas, '{}'::TEXT[]) \
                            ELSE ARRAY(SELECT jsonb_array_elements_text(u.linhas_json)) \
                        END, \
                        TRUE \
                 FROM UNNEST($4::text[], $5::text[], $6::text[], $7::int4[], $8::int4[], $9::int4[], $10::int4[], $11::text[], $12::float8[], $13::bool[], $14::jsonb[]) \
                 AS u(id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel, altura_cm, altura_medida, linhas_json) \
                 LEFT JOIN expedicao_posicoes prev ON prev.estrutura_id = $1 AND prev.codigo = u.codigo \
                 ON CONFLICT (estrutura_id, codigo) DO UPDATE SET \
                    coluna = EXCLUDED.coluna, \
                    coluna_ordem = EXCLUDED.coluna_ordem, \
                    nivel = EXCLUDED.nivel, \
                    andar = EXCLUDED.andar, \
                    lado = EXCLUDED.lado, \
                    papel = EXCLUDED.papel, \
                    largura_cm = EXCLUDED.largura_cm, \
                    comprimento_cm = EXCLUDED.comprimento_cm, \
                    altura_cm = EXCLUDED.altura_cm, \
                    altura_medida = EXCLUDED.altura_medida, \
                    linhas_permitidas = EXCLUDED.linhas_permitidas, \
                    ativo = TRUE",
            )
            .bind(&est_id)
            .bind(larg)
            .bind(comp)
            .bind(&ids)
            .bind(&codigos)
            .bind(&colunas)
            .bind(&colunas_ordem)
            .bind(&niveis)
            .bind(&andares)
            .bind(&lados_vec)
            .bind(&papeis)
            .bind(&alturas_cm)
            .bind(&alturas_medidas)
            .bind(&linhas_jsons)
            .execute(&mut **tx)
            .await?;

            let desativadas: usize = if substituir {
                sqlx::query(
                    "UPDATE expedicao_posicoes \
                     SET ativo = FALSE \
                     WHERE estrutura_id = $1 AND ativo = TRUE AND NOT (codigo = ANY($2))",
                )
                .bind(&est_id)
                .bind(&codigos)
                .execute(&mut **tx)
                .await?
                .rows_affected() as usize
            } else {
                0
            };

            Ok(json!({
                "estruturaId": est_id,
                "criadas": criadas,
                "atualizadas": atualizadas,
                "desativadas": desativadas,
                "totalPosicoesGrade": grade.len(),
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "gerar_grade_expedicao",
            "expedicao_estrutura",
            estrutura_id,
            "Grade de posições da estrutura gerada/atualizada",
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }
    Ok(r)
}

// --- Posições ---

pub async fn atualizar_posicao(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    input: PosicaoUpdateInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    if let Some(a) = input.altura_cm {
        if !pos_finito(a) {
            return Err(ErroApi::invalido("Altura do vão deve ser positiva."));
        }
    }
    if let Some(l) = input.largura_cm {
        if !pos_finito(l) {
            return Err(ErroApi::invalido("Largura deve ser positiva."));
        }
    }
    if let Some(c) = input.comprimento_cm {
        if !pos_finito(c) {
            return Err(ErroApi::invalido("Comprimento deve ser positivo."));
        }
    }
    let papel_opt = match input.papel.as_deref() {
        Some(p) => Some(validar_papel(p)?),
        None => None,
    };
    let tipo_opt = match input.tipo_ocupacao.as_deref() {
        Some(t) => Some(validar_tipo_ocupacao(t)?),
        None => None,
    };
    if let Some(pct) = input.ocupacao_manual_pct {
        if !pct.is_finite() || !(0.0..=100.0).contains(&pct) {
            return Err(ErroApi::invalido("Ocupação estimada deve estar entre 0% e 100%."));
        }
    }
    let reserva_ate_opt = match input.reserva_ate.as_deref() {
        Some(raw) => Some(validar_reserva_ate(Some(raw))?),
        None => None,
    };

    let id_c = id.to_string();
    let r = executar_em_2_passos(pool, "atualizar_posicao_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT id, estrutura_id, codigo, andar, papel, largura_cm, comprimento_cm, altura_cm, \
                        COALESCE(altura_medida, FALSE) AS altura_medida, ativo, observacoes, \
                        COALESCE(tipo_ocupacao, 'padrao') AS tipo_ocupacao, \
                        ocupacao_manual_pct, etiqueta_livre, reserva_motivo, reserva_ate, \
                        COALESCE(compartilhado_fracionado, FALSE) AS compartilhado_fracionado, \
                        COALESCE(linhas_permitidas, '{}'::TEXT[]) AS linhas_permitidas \
                 FROM expedicao_posicoes WHERE id = $1 FOR UPDATE",
            )
            .bind(&id_c)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado("Posição não encontrada."))?;

            let estrutura_id: String = row.get("estrutura_id");
            let codigo: String = row.get("codigo");
            let andar: i32 = row.get("andar");
            let antes_altura: f64 = row.get("altura_cm");
            let antes_altura_medida: bool = row.get("altura_medida");
            let antes_largura: f64 = row.get("largura_cm");
            let antes_comp: f64 = row.get("comprimento_cm");
            let antes_papel: String = row.get("papel");
            let antes_ativo: bool = row.get("ativo");
            let antes_obs: Option<String> = row.get("observacoes");
            let antes_tipo: String = row.get("tipo_ocupacao");
            let antes_ocup_pct: Option<f64> = row.get("ocupacao_manual_pct");
            let antes_etiqueta: Option<String> = row.get("etiqueta_livre");
            let antes_res_motivo: Option<String> = row.get("reserva_motivo");
            let antes_res_ate: Option<String> = row.get("reserva_ate");
            let antes_compart: bool = row.get("compartilhado_fracionado");
            let antes_linhas: Vec<String> = row
                .get::<Option<Vec<String>>, _>("linhas_permitidas")
                .unwrap_or_default();

            let nova_altura = input.altura_cm.unwrap_or(antes_altura);
            let nova_altura_medida = input.altura_medida.unwrap_or_else(|| {
                if input
                    .altura_cm
                    .is_some_and(|a| (a - antes_altura).abs() > 0.01)
                {
                    true
                } else {
                    antes_altura_medida
                }
            });
            let nova_largura = input.largura_cm.unwrap_or(antes_largura);
            let novo_comp = input.comprimento_cm.unwrap_or(antes_comp);
            let novo_papel = papel_opt.unwrap_or_else(|| antes_papel.clone());
            let novo_ativo = input.ativo.unwrap_or(antes_ativo);
            let nova_obs = if input.observacoes.is_some() {
                str_trim(input.observacoes.as_deref())
            } else {
                antes_obs.clone()
            };
            let novo_tipo = tipo_opt.unwrap_or_else(|| antes_tipo.clone());
            let nova_ocup_pct = if input.ocupacao_manual_pct.is_some() {
                input.ocupacao_manual_pct
            } else if novo_tipo == "misto" {
                antes_ocup_pct.or(Some(50.0))
            } else {
                antes_ocup_pct
            };
            let nova_etiqueta = if input.etiqueta_livre.is_some() {
                str_trim(input.etiqueta_livre.as_deref())
            } else {
                antes_etiqueta.clone()
            };
            let novo_res_motivo = if input.reserva_motivo.is_some() {
                str_trim(input.reserva_motivo.as_deref())
            } else {
                antes_res_motivo.clone()
            };
            let novo_res_ate = match reserva_ate_opt {
                Some(v) => v,
                None => antes_res_ate.clone(),
            };
            let novo_compart = input.compartilhado_fracionado.unwrap_or(antes_compart);
            let novas_linhas = match input.linhas_permitidas {
                Some(ref raw) => normalizar_linhas_permitidas(Some(raw.clone())),
                None => antes_linhas.clone(),
            };

            let afetadas = if input.aplicar_ao_andar.unwrap_or(false) {
                sqlx::query(
                    "UPDATE expedicao_posicoes \
                     SET altura_cm = $3, altura_medida = $4, largura_cm = $5, comprimento_cm = $6, papel = $7, compartilhado_fracionado = $8, linhas_permitidas = $9 \
                     WHERE estrutura_id = $1 AND andar = $2",
                )
                .bind(&estrutura_id)
                .bind(andar)
                .bind(nova_altura)
                .bind(nova_altura_medida)
                .bind(nova_largura)
                .bind(novo_comp)
                .bind(&novo_papel)
                .bind(novo_compart)
                .bind(&novas_linhas)
                .execute(&mut **tx)
                .await?
                .rows_affected()
            } else {
                sqlx::query(
                    "UPDATE expedicao_posicoes \
                     SET altura_cm = $2, altura_medida = $3, largura_cm = $4, comprimento_cm = $5, papel = $6, ativo = $7, observacoes = $8, \
                         tipo_ocupacao = $9, ocupacao_manual_pct = $10, etiqueta_livre = $11, \
                         reserva_motivo = $12, reserva_ate = $13, compartilhado_fracionado = $14, \
                         linhas_permitidas = $15 \
                     WHERE id = $1",
                )
                .bind(&id_c)
                .bind(nova_altura)
                .bind(nova_altura_medida)
                .bind(nova_largura)
                .bind(novo_comp)
                .bind(&novo_papel)
                .bind(novo_ativo)
                .bind(&nova_obs)
                .bind(&novo_tipo)
                .bind(nova_ocup_pct)
                .bind(&nova_etiqueta)
                .bind(&novo_res_motivo)
                .bind(&novo_res_ate)
                .bind(novo_compart)
                .bind(&novas_linhas)
                .execute(&mut **tx)
                .await?
                .rows_affected()
            };

            Ok(json!({
                "id": id_c,
                "codigo": codigo,
                "andar": andar,
                "aplicarAoAndar": input.aplicar_ao_andar.unwrap_or(false),
                "posicoesAfetadas": afetadas,
                "antes": {
                    "alturaCm": antes_altura,
                    "alturaMedida": antes_altura_medida,
                    "larguraCm": antes_largura,
                    "comprimentoCm": antes_comp,
                    "papel": antes_papel,
                    "ativo": antes_ativo,
                    "tipoOcupacao": antes_tipo,
                    "ocupacaoManualPct": antes_ocup_pct,
                    "etiquetaLivre": antes_etiqueta,
                    "reservaMotivo": antes_res_motivo,
                    "reservaAte": antes_res_ate,
                    "compartilhadoFracionado": antes_compart,
                    "linhasPermitidas": antes_linhas
                },
                "depois": {
                    "alturaCm": nova_altura,
                    "alturaMedida": nova_altura_medida,
                    "larguraCm": nova_largura,
                    "comprimentoCm": novo_comp,
                    "papel": novo_papel,
                    "ativo": novo_ativo,
                    "tipoOcupacao": novo_tipo,
                    "ocupacaoManualPct": nova_ocup_pct,
                    "etiquetaLivre": nova_etiqueta,
                    "reservaMotivo": novo_res_motivo,
                    "reservaAte": novo_res_ate,
                    "compartilhadoFracionado": novo_compart,
                    "linhasPermitidas": novas_linhas
                }
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "atualizar_posicao_expedicao",
            "expedicao_posicao",
            id,
            &format!("Posição {} atualizada", r.resultado["codigo"].as_str().unwrap_or(id)),
            Some(r.resultado["antes"].clone()),
            Some(r.resultado["depois"].clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn excluir_posicao(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    excluir_em_2_passos(
        pool,
        ctx,
        "excluir_posicao_expedicao",
        "expedicao_posicao",
        "a posição",
        "Posição de expedição excluída",
        id,
        "SELECT to_jsonb(p) FROM expedicao_posicoes p WHERE p.id = $1 FOR UPDATE",
        "DELETE FROM expedicao_posicoes WHERE id = $1",
        motivo,
        confirmar,
    )
    .await
}

// --- Caixas ---

fn validar_caixa_input(input: &CaixaInput) -> Result<(String, String, i32, bool, Option<f64>), ErroApi> {
    let codigo = str_trim(Some(&input.codigo)).ok_or_else(|| ErroApi::invalido("Informe o código da caixa."))?;
    let nome = str_trim(Some(&input.nome)).ok_or_else(|| ErroApi::invalido("Informe o nome da caixa."))?;
    if !(0.5..=250.0).contains(&input.altura_cm)
        || !(0.5..=250.0).contains(&input.comprimento_cm)
        || !(0.5..=250.0).contains(&input.largura_cm)
    {
        return Err(ErroApi::invalido(
            "Altura, comprimento e largura da caixa devem estar entre 0,5 cm e 250 cm.",
        ));
    }
    let emp = input.empilhamento_max.unwrap_or(4);
    if emp <= 0 {
        return Err(ErroApi::invalido("Empilhamento máximo deve ser pelo menos 1."));
    }
    let pode_girar = input.pode_girar.unwrap_or(true);
    let peso_bruto = match input.peso_bruto_kg {
        Some(p) => {
            if !p.is_finite() || p < 0.0 {
                return Err(ErroApi::invalido("Peso bruto (kg) não pode ser negativo."));
            }
            if p > 0.0 { Some(p) } else { None }
        }
        None => None,
    };
    if let Some(tara) = input.peso_tara_kg {
        if !tara.is_finite() || tara < 0.0 {
            return Err(ErroApi::invalido("Tara da caixa (kg) não pode ser negativa."));
        }
        if let Some(bruto) = peso_bruto {
            if tara >= bruto {
                return Err(ErroApi::invalido(
                    "Tara da caixa (kg) deve ser menor que o peso bruto informado.",
                ));
            }
        }
    }
    Ok((codigo, nome, emp, pode_girar, peso_bruto))
}

async fn sincronizar_medidas_items_tx(
    tx: &mut PgConnection,
    insumo_erp_codigo: Option<&str>,
    largura_cm: f64,
    altura_cm: f64,
    comprimento_cm: f64,
    pode_girar: bool,
    peso_tara_kg: Option<f64>,
) -> Result<(), ErroApi> {
    let Some(raw) = insumo_erp_codigo else {
        return Ok(());
    };
    let cods: Vec<String> = raw
        .split([',', ';'])
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty())
        .collect();
    if cods.is_empty() {
        return Ok(());
    }
    sqlx::query(
        "UPDATE items \
         SET largura_cm = $2, altura_cm = $3, comprimento_cm = $4, pode_girar = $5, \
             peso_tara_kg = COALESCE($6, peso_tara_kg) \
         WHERE UPPER(TRIM(code)) = ANY($1)",
    )
    .bind(&cods)
    .bind(largura_cm)
    .bind(altura_cm)
    .bind(comprimento_cm)
    .bind(pode_girar)
    .bind(peso_tara_kg)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

pub async fn criar_caixa(
    pool: &PgPool,
    ctx: &AuthContext,
    input: CaixaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let (codigo, nome, emp, pode_girar, peso_bruto) = validar_caixa_input(&input)?;
    let peso_tara = input.peso_tara_kg.filter(|v| v.is_finite() && *v >= 0.0);
    let insumo_erp = str_trim(input.insumo_erp_codigo.as_deref());
    let obs = str_trim(input.observacoes.as_deref());
    let ativo = input.ativo.unwrap_or(true);
    let id = slug_id("cx");

    let id_c = id.clone();
    let cod_c = codigo.clone();
    let nome_c = nome.clone();
    let r = executar_em_2_passos(pool, "criar_caixa_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let dup: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM expedicao_caixas WHERE codigo = $1)")
                .bind(&cod_c)
                .fetch_one(&mut **tx)
                .await?;
            if dup {
                return Err(ErroApi::conflito(format!("Já existe uma caixa com código '{cod_c}'.")));
            }
            sqlx::query(
                "INSERT INTO expedicao_caixas \
                 (id, codigo, nome, altura_cm, comprimento_cm, largura_cm, empilhamento_max, insumo_erp_codigo, pode_girar, peso_bruto_kg, ativo, observacoes) \
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
            )
            .bind(&id_c)
            .bind(&cod_c)
            .bind(&nome_c)
            .bind(input.altura_cm)
            .bind(input.comprimento_cm)
            .bind(input.largura_cm)
            .bind(emp)
            .bind(&insumo_erp)
            .bind(pode_girar)
            .bind(peso_bruto)
            .bind(ativo)
            .bind(&obs)
            .execute(&mut **tx)
            .await?;
            sincronizar_medidas_items_tx(
                &mut *tx,
                insumo_erp.as_deref(),
                input.largura_cm,
                input.altura_cm,
                input.comprimento_cm,
                pode_girar,
                peso_tara,
            )
            .await?;
            Ok(json!({
                "id": id_c,
                "codigo": cod_c,
                "nome": nome_c,
                "alturaCm": input.altura_cm,
                "comprimentoCm": input.comprimento_cm,
                "larguraCm": input.largura_cm,
                "empilhamentoMax": emp,
                "insumoErpCodigo": insumo_erp,
                "podeGirar": pode_girar,
                "pesoBrutoKg": peso_bruto,
                "pesoTaraKg": peso_tara,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "criar_caixa_expedicao",
            "expedicao_caixa",
            &id,
            &format!("Caixa '{codigo}' cadastrada"),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn atualizar_caixa(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    input: CaixaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let (codigo, nome, emp, pode_girar, peso_bruto) = validar_caixa_input(&input)?;
    let peso_tara = input.peso_tara_kg.filter(|v| v.is_finite() && *v >= 0.0);
    let insumo_erp = str_trim(input.insumo_erp_codigo.as_deref());
    let obs = str_trim(input.observacoes.as_deref());
    let ativo = input.ativo.unwrap_or(true);
    let id_c = id.to_string();
    let cod_c = codigo.clone();
    let nome_c = nome.clone();

    let r = executar_em_2_passos(pool, "atualizar_caixa_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let antes: Option<Value> =
                sqlx::query_scalar("SELECT to_jsonb(c) FROM expedicao_caixas c WHERE c.id = $1 FOR UPDATE")
                    .bind(&id_c)
                    .fetch_optional(&mut **tx)
                    .await?
                    .flatten();
            let Some(antes) = antes else {
                return Err(ErroApi::nao_encontrado("Caixa não encontrada."));
            };
            let dup: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM expedicao_caixas WHERE codigo = $1 AND id <> $2)",
            )
            .bind(&cod_c)
            .bind(&id_c)
            .fetch_one(&mut **tx)
            .await?;
            if dup {
                return Err(ErroApi::conflito(format!("Já existe outra caixa com código '{cod_c}'.")));
            }
            sqlx::query(
                "UPDATE expedicao_caixas \
                 SET codigo = $2, nome = $3, altura_cm = $4, comprimento_cm = $5, largura_cm = $6, \
                     empilhamento_max = $7, insumo_erp_codigo = $8, pode_girar = $9, peso_bruto_kg = $10, \
                     ativo = $11, observacoes = $12, updated_at = NOW() \
                 WHERE id = $1",
            )
            .bind(&id_c)
            .bind(&cod_c)
            .bind(&nome_c)
            .bind(input.altura_cm)
            .bind(input.comprimento_cm)
            .bind(input.largura_cm)
            .bind(emp)
            .bind(&insumo_erp)
            .bind(pode_girar)
            .bind(peso_bruto)
            .bind(ativo)
            .bind(&obs)
            .execute(&mut **tx)
            .await?;
            sincronizar_medidas_items_tx(
                &mut *tx,
                insumo_erp.as_deref(),
                input.largura_cm,
                input.altura_cm,
                input.comprimento_cm,
                pode_girar,
                peso_tara,
            )
            .await?;
            Ok(json!({
                "id": id_c,
                "antes": antes,
                "depois": {
                    "codigo": cod_c,
                    "nome": nome_c,
                    "alturaCm": input.altura_cm,
                    "comprimentoCm": input.comprimento_cm,
                    "larguraCm": input.largura_cm,
                    "empilhamentoMax": emp,
                    "insumoErpCodigo": insumo_erp,
                    "podeGirar": pode_girar,
                    "pesoBrutoKg": peso_bruto,
                    "pesoTaraKg": peso_tara,
                    "ativo": ativo,
                }
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "atualizar_caixa_expedicao",
            "expedicao_caixa",
            id,
            &format!("Caixa '{codigo}' atualizada"),
            Some(r.resultado["antes"].clone()),
            Some(r.resultado["depois"].clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn excluir_caixa(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    excluir_em_2_passos(
        pool,
        ctx,
        "excluir_caixa_expedicao",
        "expedicao_caixa",
        "a caixa",
        "Caixa de expedição excluída",
        id,
        "SELECT to_jsonb(c) FROM expedicao_caixas c WHERE c.id = $1 FOR UPDATE",
        "DELETE FROM expedicao_caixas WHERE id = $1",
        motivo,
        confirmar,
    )
    .await
}

// --- Vínculo Produto -> Caixa ---

pub async fn vincular_produto_caixa(
    pool: &PgPool,
    ctx: &AuthContext,
    produto_codigo: &str,
    input: ProdutoCaixaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let cod = produto_codigo.trim().to_string();
    if cod.is_empty() {
        return Err(ErroApi::invalido("Informe o código do produto."));
    }
    if let Some(q) = input.qtde_cx_manual {
        if q <= 0 {
            return Err(ErroApi::invalido("Qtde/caixa manual deve ser maior que zero."));
        }
    }
    if let Some(c) = input.camadas_override {
        if c <= 0 {
            return Err(ErroApi::invalido("Camadas por pilha deve ser maior que zero."));
        }
    }

    let caixa_id = str_trim(input.caixa_id.as_deref());
    let obs = str_trim(input.observacoes.as_deref());
    let cod_c = cod.clone();
    let cx_c = caixa_id.clone();

    let r = executar_em_2_passos(pool, "vincular_caixa_produto_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let prod_desc: Option<String> =
                sqlx::query_scalar("SELECT descricao FROM produtos WHERE codigo = $1")
                    .bind(&cod_c)
                    .fetch_optional(&mut **tx)
                    .await?;
            let Some(prod_desc) = prod_desc else {
                return Err(ErroApi::nao_encontrado(format!("Produto '{cod_c}' não encontrado.")));
            };
            if let Some(ref cid) = cx_c {
                let cx_ok: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM expedicao_caixas WHERE id = $1)")
                    .bind(cid)
                    .fetch_one(&mut **tx)
                    .await?;
                if !cx_ok {
                    return Err(ErroApi::nao_encontrado("Caixa selecionada não encontrada."));
                }
            }
            let antes: Option<Value> = sqlx::query_scalar(
                "SELECT to_jsonb(epc) FROM expedicao_produto_caixa epc WHERE epc.produto_codigo = $1 FOR UPDATE",
            )
            .bind(&cod_c)
            .fetch_optional(&mut **tx)
            .await?
            .flatten();

            sqlx::query(
                "INSERT INTO expedicao_produto_caixa (produto_codigo, caixa_id, qtde_cx_manual, camadas_override, observacoes, updated_at) \
                 VALUES ($1, $2, $3, $4, $5, NOW()) \
                 ON CONFLICT (produto_codigo) DO UPDATE SET \
                    caixa_id = EXCLUDED.caixa_id, \
                    qtde_cx_manual = EXCLUDED.qtde_cx_manual, \
                    camadas_override = EXCLUDED.camadas_override, \
                    observacoes = EXCLUDED.observacoes, \
                    updated_at = NOW()",
            )
            .bind(&cod_c)
            .bind(&cx_c)
            .bind(input.qtde_cx_manual)
            .bind(input.camadas_override)
            .bind(&obs)
            .execute(&mut **tx)
            .await?;

            Ok(json!({
                "produtoCodigo": cod_c,
                "produtoDescricao": prod_desc,
                "antes": antes,
                "depois": {
                    "caixaId": cx_c,
                    "qtdeCxManual": input.qtde_cx_manual,
                    "camadasOverride": input.camadas_override,
                    "observacoes": obs,
                }
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "vincular_caixa_produto_expedicao",
            "expedicao_produto_caixa",
            &cod,
            &format!("Vínculo de caixa atualizado para {cod}"),
            r.resultado.get("antes").cloned(),
            Some(r.resultado["depois"].clone()),
        )
        .await;
    }
    Ok(r)
}

// --- Atacadistas (unificados em `clientes` com `perfil = 'atacadista'`) ---

pub async fn criar_atacadista(
    pool: &PgPool,
    ctx: &AuthContext,
    input: AtacadistaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let nome = str_trim(Some(&input.nome_exibicao))
        .ok_or_else(|| ErroApi::invalido("Informe o nome do cliente atacadista."))?;
    let termo = str_trim(Some(&input.termo_busca))
        .ok_or_else(|| ErroApi::invalido("Informe o termo de busca (como aparece no ERP)."))?
        .to_ascii_uppercase();
    let ativo = input.ativo.unwrap_or(true);
    let nome_c = nome.clone();
    let termo_c = termo.clone();
    let cod_opt = input.cliente_codigo;

    let r = executar_em_2_passos(pool, "criar_atacadista_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let codigo = if let Some(cod) = cod_opt {
                let c_str = cod.to_string();
                let existe: Option<String> = sqlx::query_scalar(
                    "SELECT codigo FROM clientes WHERE codigo = $1 FOR UPDATE",
                )
                .bind(&c_str)
                .fetch_optional(&mut **tx)
                .await?;
                if existe.is_some() {
                    sqlx::query(
                        "UPDATE clientes \
                         SET perfil = 'atacadista', \
                             ativo = $2, \
                             nome_fantasia = COALESCE(NULLIF(TRIM(nome_fantasia), ''), NULLIF(TRIM($3), '')), \
                             updated_at = NOW() \
                         WHERE codigo = $1",
                    )
                    .bind(&c_str)
                    .bind(ativo)
                    .bind(&termo_c)
                    .execute(&mut **tx)
                    .await?;
                } else {
                    sqlx::query(
                        "INSERT INTO clientes (codigo, nome, nome_fantasia, perfil, ativo, origem) \
                         VALUES ($1, $2, $3, 'atacadista', $4, 'nexus')",
                    )
                    .bind(&c_str)
                    .bind(&nome_c)
                    .bind(&termo_c)
                    .bind(ativo)
                    .execute(&mut **tx)
                    .await?;
                }
                c_str
            } else {
                let dup: bool = sqlx::query_scalar(
                    "SELECT EXISTS(\
                        SELECT 1 FROM clientes \
                        WHERE perfil = 'atacadista' \
                          AND (UPPER(TRIM(COALESCE(nome_fantasia, nome))) = $1 OR LOWER(TRIM(nome)) = LOWER($2))\
                    )",
                )
                .bind(&termo_c)
                .bind(&nome_c)
                .fetch_one(&mut **tx)
                .await?;
                if dup {
                    return Err(ErroApi::conflito(format!(
                        "Já existe cliente atacadista com termo '{termo_c}'."
                    )));
                }
                let seq: i64 = sqlx::query_scalar("SELECT nextval('seq_clientes_nexus')")
                    .fetch_one(&mut **tx)
                    .await?;
                let c_str = format!("AT-{seq}");
                sqlx::query(
                    "INSERT INTO clientes (codigo, nome, nome_fantasia, perfil, ativo, origem) \
                     VALUES ($1, $2, $3, 'atacadista', $4, 'nexus')",
                )
                .bind(&c_str)
                .bind(&nome_c)
                .bind(&termo_c)
                .bind(ativo)
                .execute(&mut **tx)
                .await?;
                c_str
            };

            Ok(json!({
                "id": codigo,
                "nomeExibicao": nome_c,
                "termoBusca": termo_c,
                "clienteCodigo": cod_opt,
                "ativo": ativo,
            }))
        })
    })
    .await?;

    if confirmar {
        let ent_id = r.resultado["id"].as_str().unwrap_or("cli").to_string();
        registrar_auditoria(
            pool,
            ctx,
            "criar_atacadista_expedicao",
            "cliente",
            &ent_id,
            &format!("Atacadista '{nome}' cadastrado/vinculado em clientes"),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn atualizar_atacadista(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    input: AtacadistaInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let nome = str_trim(Some(&input.nome_exibicao))
        .ok_or_else(|| ErroApi::invalido("Informe o nome do cliente atacadista."))?;
    let termo = str_trim(Some(&input.termo_busca))
        .ok_or_else(|| ErroApi::invalido("Informe o termo de busca."))?
        .to_ascii_uppercase();
    let ativo = input.ativo.unwrap_or(true);
    let id_c = id.to_string();
    let nome_c = nome.clone();
    let termo_c = termo.clone();

    let r = executar_em_2_passos(pool, "atualizar_atacadista_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let antes: Option<Value> = sqlx::query_scalar(
                "SELECT to_jsonb(c) FROM clientes c WHERE c.codigo = $1 AND c.perfil = 'atacadista' FOR UPDATE",
            )
            .bind(&id_c)
            .fetch_optional(&mut **tx)
            .await?
            .flatten();
            let Some(antes) = antes else {
                return Err(ErroApi::nao_encontrado("Cliente atacadista não encontrado."));
            };
            sqlx::query(
                "UPDATE clientes \
                 SET nome = CASE WHEN origem = 'nexus' THEN $2 ELSE nome END, \
                     nome_fantasia = $3, \
                     ativo = $4, \
                     updated_at = NOW() \
                 WHERE codigo = $1 AND perfil = 'atacadista'",
            )
            .bind(&id_c)
            .bind(&nome_c)
            .bind(&termo_c)
            .bind(ativo)
            .execute(&mut **tx)
            .await?;
            Ok(json!({
                "id": id_c,
                "antes": antes,
                "depois": {
                    "nomeExibicao": nome_c,
                    "termoBusca": termo_c,
                    "clienteCodigo": id_c.trim().parse::<i32>().ok(),
                    "ativo": ativo,
                }
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "atualizar_atacadista_expedicao",
            "cliente",
            id,
            &format!("Atacadista '{nome}' atualizado"),
            Some(r.resultado["antes"].clone()),
            Some(r.resultado["depois"].clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn excluir_atacadista(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let motivo_ok = exigir_motivo(confirmar, motivo, "o cliente atacadista")?;
    let id_c = id.to_string();
    let mot_c = motivo_ok.clone();
    let r = executar_em_2_passos(pool, "excluir_atacadista_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT c.origem, to_jsonb(c) AS snap \
                 FROM clientes c \
                 WHERE c.codigo = $1 AND c.perfil = 'atacadista' FOR UPDATE",
            )
            .bind(&id_c)
            .fetch_optional(&mut **tx)
            .await?;
            let Some(row) = row else {
                return Err(ErroApi::nao_encontrado("Cliente atacadista não encontrado."));
            };
            let origem: String = row.get("origem");
            let snap: Value = row.get("snap");

            let removido_definitivo = origem == "nexus" && id_c.starts_with("AT-");
            if removido_definitivo {
                sqlx::query("DELETE FROM clientes WHERE codigo = $1")
                    .bind(&id_c)
                    .execute(&mut **tx)
                    .await?;
            } else {
                sqlx::query(
                    "UPDATE clientes SET perfil = 'padrao', updated_at = NOW() WHERE codigo = $1",
                )
                .bind(&id_c)
                .execute(&mut **tx)
                .await?;
            }

            Ok(json!({
                "id": id_c,
                "removidoDefinitivo": removido_definitivo,
                "motivo": mot_c,
                "excluido": snap,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "excluir_atacadista_expedicao",
            "cliente",
            id,
            "Perfil atacadista removido do cliente",
            Some(r.resultado["excluido"].clone()),
            Some(json!({ "motivo": motivo_ok })),
        )
        .await;
    }
    Ok(r)
}

// --- Alocações ---

/// Resolve orientação, amarração e métricas geométricas de uma alocação com a mesma
/// função canônica de `carregar_painel` (`resolver_geometria_leitura`), garantindo
/// paridade entre escrita (`salvar_alocacao` / `mover_alocacao`) e leitura.
#[allow(clippy::too_many_arguments)]
async fn resolver_geometria_alocacao_tx(
    tx: &mut PgConnection,
    pos: &Posicao,
    folga_est: f64,
    prod_cod: &str,
    cx_opt: Option<&Caixa>,
    fileiras_largura: i32,
    camadas_altura: i32,
    qtde_cx: Option<i32>,
    orientacao_modo: &str,
    empilhado_sobre: Option<&str>,
) -> Result<GeometriaAlocacao, ErroApi> {
    let emp_limpo = empilhado_sobre
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != prod_cod);

    let outros_na_base: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM expedicao_alocacoes \
         WHERE posicao_id = $1 AND produto_codigo <> $2 AND NULLIF(TRIM(empilhado_sobre), '') IS NULL",
    )
    .bind(&pos.id)
    .bind(prod_cod)
    .fetch_one(&mut *tx)
    .await?;

    let unico_na_base = emp_limpo.is_none() && outros_na_base == 0;

    let pos_efetiva = if let Some(base_cod) = emp_limpo {
        let base_row = sqlx::query(
            "SELECT fileiras_largura, camadas_altura, COALESCE(orientacao_modo, 'auto') AS orientacao_modo, \
                    NULLIF(TRIM(empilhado_sobre), '') AS emp_base \
             FROM expedicao_alocacoes \
             WHERE posicao_id = $1 AND produto_codigo = $2",
        )
        .bind(&pos.id)
        .bind(base_cod)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some(br) = base_row {
            let base_emp: Option<String> = br.get("emp_base");
            if base_emp.is_none() {
                let base_fil: i32 = br.get("fileiras_largura");
                let base_cam: i32 = br.get("camadas_altura");
                let base_ori: String = br.get("orientacao_modo");
                let base_unico = outros_na_base == 1;
                let base_cx_map =
                    carregar_mapa_caixas_produtos_tx(&mut *tx, &[base_cod.to_string()]).await?;
                let base_cx = base_cx_map.get(base_cod);
                let base_geom = resolver_geometria_leitura(
                    pos,
                    base_cx,
                    base_fil,
                    base_cam,
                    None,
                    0.0,
                    &base_ori,
                    base_unico,
                    folga_est,
                );
                let prof_cx = match base_geom.orientacao_efetiva.as_str() {
                    "rotacionado" => base_cx.map(|c| c.largura_cm).unwrap_or(20.0),
                    _ => base_cx.map(|c| c.comprimento_cm).unwrap_or(20.0),
                };
                let bw = base_geom.largura_ocupada_cm.min(pos.largura_cm);
                let bd = if base_geom.palete_inteiro && base_geom.amarrado {
                    pos.comprimento_cm
                } else {
                    ((base_geom.caixas_comp.max(1) as f64) * prof_cx).min(pos.comprimento_cm)
                };
                Posicao {
                    largura_cm: pos.largura_cm.min(bw),
                    comprimento_cm: pos.comprimento_cm.min(bd),
                    ..pos.clone()
                }
            } else {
                pos.clone()
            }
        } else {
            pos.clone()
        }
    } else {
        pos.clone()
    };

    Ok(resolver_geometria_leitura(
        &pos_efetiva,
        cx_opt,
        fileiras_largura,
        camadas_altura,
        qtde_cx,
        0.0,
        orientacao_modo,
        unico_na_base,
        folga_est,
    ))
}

/// Desativa automaticamente um vão marcado como "fora da medição real" assim que fica sem alocações.
async fn desativar_vao_fora_medicao_se_vazio_tx(
    tx: &mut PgConnection,
    posicao_id: &str,
) -> Result<bool, ErroApi> {
    let Some((pos, _)) = carregar_posicao_e_folga_tx(tx, posicao_id).await? else {
        return Ok(false);
    };
    if !pos.ativo || !eh_vao_fora_medicao_real(&pos) {
        return Ok(false);
    }
    let res = sqlx::query(
        "UPDATE expedicao_posicoes SET ativo = FALSE \
         WHERE id = $1 AND ativo = TRUE \
         AND NOT EXISTS (SELECT 1 FROM expedicao_alocacoes WHERE posicao_id = $1)",
    )
    .bind(posicao_id)
    .execute(tx)
    .await?;
    Ok(res.rows_affected() > 0)
}

pub async fn salvar_alocacao(
    pool: &PgPool,
    ctx: &AuthContext,
    input: AlocacaoUpsertInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let posicao_id = str_trim(Some(&input.posicao_id))
        .ok_or_else(|| ErroApi::invalido("Informe a posição."))?;
    let produto_codigo = str_trim(Some(&input.produto_codigo))
        .ok_or_else(|| ErroApi::invalido("Informe o produto."))?;
    if input.fileiras_largura < 1 || input.camadas_altura < 1 {
        return Err(ErroApi::invalido("Fileiras na largura e camadas devem ser pelo menos 1."));
    }
    let fixado = input.fixado.unwrap_or(true);
    let obs = str_trim(input.observacoes.as_deref());
    let orientacao_modo = normalizar_orientacao_modo(input.orientacao_modo.as_deref());
    let empilhado_sobre = str_trim(input.empilhado_sobre.as_deref());
    if empilhado_sobre.as_deref() == Some(produto_codigo.as_str()) {
        return Err(ErroApi::invalido("Um produto não pode ser empilhado sobre si mesmo."));
    }

    let pos_c = posicao_id.clone();
    let prod_c = produto_codigo.clone();
    let emp_c = empilhado_sobre.clone();
    let ori_c = orientacao_modo.clone();
    let r = executar_em_2_passos(pool, "salvar_alocacao_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let Some((pos, folga_est)) = carregar_posicao_e_folga_tx(&mut **tx, &pos_c).await?
            else {
                return Err(ErroApi::nao_encontrado("Posição não encontrada."));
            };
            let pos_cod = pos.codigo.clone();

            let antes: Option<Value> = sqlx::query_scalar(
                "SELECT to_jsonb(a) FROM expedicao_alocacoes a WHERE a.posicao_id = $1 AND a.produto_codigo = $2 FOR UPDATE",
            )
            .bind(&pos_c)
            .bind(&prod_c)
            .fetch_optional(&mut **tx)
            .await?
            .flatten();

            if eh_vao_fora_medicao_real(&pos) && antes.is_none() {
                return Err(ErroApi::invalido(
                    "Vão fora da medição real — realoque os itens para outro endereço.",
                ));
            }

            let prod_row = sqlx::query(
                "SELECT p.descricao, COALESCE(epc.qtde_cx_manual, p.qtde_cx) AS qtde_cx \
                 FROM produtos p \
                 LEFT JOIN expedicao_produto_caixa epc ON epc.produto_codigo = p.codigo \
                 WHERE p.codigo = $1",
            )
            .bind(&prod_c)
            .fetch_optional(&mut **tx)
            .await?;
            let Some(prod_row) = prod_row else {
                return Err(ErroApi::nao_encontrado(format!("Produto '{prod_c}' não encontrado.")));
            };
            let prod_desc: String = prod_row.get("descricao");
            let qtde_cx: Option<i32> = prod_row.get::<Option<i32>, _>("qtde_cx").filter(|&q| q > 0);

            if let Some(ref base_cod) = emp_c {
                let base_row: Option<Option<String>> = sqlx::query_scalar(
                    "SELECT empilhado_sobre FROM expedicao_alocacoes WHERE posicao_id = $1 AND produto_codigo = $2",
                )
                .bind(&pos_c)
                .bind(base_cod)
                .fetch_optional(&mut **tx)
                .await?;
                let Some(base_emp_sobre) = base_row else {
                    return Err(ErroApi::regra(format!(
                        "O produto-base '{base_cod}' não está alocado neste vão."
                    )));
                };
                if base_emp_sobre.as_deref() == Some(prod_c.as_str()) {
                    return Err(ErroApi::regra("Empilhamento circular entre produtos no mesmo vão não é permitido."));
                }
            }

            let caixas_map =
                carregar_mapa_caixas_produtos_tx(&mut **tx, std::slice::from_ref(&prod_c)).await?;
            let cx_opt = caixas_map.get(&prod_c);
            let geom = resolver_geometria_alocacao_tx(
                &mut **tx,
                &pos,
                folga_est,
                &prod_c,
                cx_opt,
                input.fileiras_largura,
                input.camadas_altura,
                qtde_cx,
                &ori_c,
                emp_c.as_deref(),
            )
            .await?;

            let aloc_id = antes
                .as_ref()
                .and_then(|v| v.get("id").and_then(|x| x.as_str()).map(str::to_string))
                .unwrap_or_else(|| slug_id("aloc"));

            sqlx::query(
                "INSERT INTO expedicao_alocacoes (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, observacoes, orientacao_modo, empilhado_sobre, updated_at) \
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW()) \
                 ON CONFLICT (posicao_id, produto_codigo) DO UPDATE SET \
                    fileiras_largura = EXCLUDED.fileiras_largura, \
                    camadas_altura = EXCLUDED.camadas_altura, \
                    fixado = EXCLUDED.fixado, \
                    observacoes = EXCLUDED.observacoes, \
                    orientacao_modo = EXCLUDED.orientacao_modo, \
                    empilhado_sobre = EXCLUDED.empilhado_sobre, \
                    updated_at = NOW()",
            )
            .bind(&aloc_id)
            .bind(&pos_c)
            .bind(&prod_c)
            .bind(input.fileiras_largura)
            .bind(input.camadas_altura)
            .bind(fixado)
            .bind(&obs)
            .bind(&geom.modo_aplicado)
            .bind(&emp_c)
            .execute(&mut **tx)
            .await?;

            // Se passou a ficar sobre outro produto, não pode servir de base órfã ao mesmo tempo
            if emp_c.is_some() {
                sqlx::query(
                    "UPDATE expedicao_alocacoes SET empilhado_sobre = NULL, updated_at = NOW() \
                     WHERE posicao_id = $1 AND empilhado_sobre = $2",
                )
                .bind(&pos_c)
                .bind(&prod_c)
                .execute(&mut **tx)
                .await?;
            }

            Ok(json!({
                "id": aloc_id,
                "posicaoId": pos_c,
                "posicaoCodigo": pos_cod,
                "produtoCodigo": prod_c,
                "produtoDescricao": prod_desc,
                "modoPedido": geom.modo_pedido,
                "modoAplicado": geom.modo_aplicado,
                "motivoAplicacao": geom.motivo_aplicacao,
                "orientacaoEfetiva": geom.orientacao_efetiva,
                "amarrado": geom.amarrado,
                "paleteInteiro": geom.palete_inteiro,
                "caixasComprimento": geom.caixas_comp,
                "maxCamadas": geom.max_cam,
                "totalCaixas": geom.total_caixas,
                "totalUnidades": geom.total_unidades,
                "larguraOcupadaCm": geom.largura_ocupada_cm,
                "alturaOcupadaCm": geom.altura_ocupada_cm,
                "estouroAltura": geom.estouro_altura,
                "volumeOcupadoM3": geom.volume_ocupado_m3,
                "antes": antes,
                "depois": {
                    "fileirasLargura": input.fileiras_largura,
                    "camadasAltura": input.camadas_altura,
                    "fixado": fixado,
                    "observacoes": obs,
                    "orientacaoModo": geom.modo_aplicado,
                    "orientacaoEfetiva": geom.orientacao_efetiva,
                    "modoPedido": geom.modo_pedido,
                    "modoAplicado": geom.modo_aplicado,
                    "motivoAplicacao": geom.motivo_aplicacao,
                    "amarrado": geom.amarrado,
                    "paleteInteiro": geom.palete_inteiro,
                    "caixasComprimento": geom.caixas_comp,
                    "maxCamadas": geom.max_cam,
                    "totalCaixas": geom.total_caixas,
                    "totalUnidades": geom.total_unidades,
                    "larguraOcupadaCm": geom.largura_ocupada_cm,
                    "alturaOcupadaCm": geom.altura_ocupada_cm,
                    "estouroAltura": geom.estouro_altura,
                    "volumeOcupadoM3": geom.volume_ocupado_m3,
                    "empilhadoSobre": emp_c,
                }
            }))
        })
    })
    .await?;

    if confirmar {
        let pos_cod = r.resultado["posicaoCodigo"].as_str().unwrap_or(&posicao_id);
        registrar_auditoria(
            pool,
            ctx,
            "salvar_alocacao_expedicao",
            "expedicao_alocacao",
            r.resultado["id"].as_str().unwrap_or(""),
            &format!("Alocação de {produto_codigo} em {pos_cod} salva"),
            r.resultado.get("antes").cloned(),
            Some(r.resultado["depois"].clone()),
        )
        .await;
    }
    Ok(r)
}

pub async fn excluir_alocacao(
    pool: &PgPool,
    ctx: &AuthContext,
    id: &str,
    motivo: Option<&str>,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let motivo_limpo = exigir_motivo(confirmar, motivo, "exclusão de alocação")?;
    let id_c = id.trim().to_string();
    let r = executar_em_2_passos(pool, "excluir_alocacao_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let row = sqlx::query(
                "SELECT a.posicao_id, a.produto_codigo, to_jsonb(a) AS antes \
                 FROM expedicao_alocacoes a WHERE a.id = $1 FOR UPDATE",
            )
            .bind(&id_c)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado("Alocação não encontrada."))?;
            let pos_id: String = row.get("posicao_id");
            let prod_cod: String = row.get("produto_codigo");
            let antes: Value = row.get("antes");

            sqlx::query(
                "UPDATE expedicao_alocacoes SET empilhado_sobre = NULL, updated_at = NOW() \
                 WHERE posicao_id = $1 AND empilhado_sobre = $2",
            )
            .bind(&pos_id)
            .bind(&prod_cod)
            .execute(&mut **tx)
            .await?;

            sqlx::query("DELETE FROM expedicao_alocacoes WHERE id = $1")
                .bind(&id_c)
                .execute(&mut **tx)
                .await?;

            let posicao_desativada =
                desativar_vao_fora_medicao_se_vazio_tx(&mut **tx, &pos_id).await?;

            Ok(json!({
                "id": id_c,
                "posicaoId": pos_id,
                "produtoCodigo": prod_cod,
                "antes": antes,
                "motivo": motivo_limpo,
                "posicaoDesativada": posicao_desativada,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "excluir_alocacao_expedicao",
            "expedicao_alocacao",
            id,
            &format!(
                "Alocação removida da posição (produto {})",
                r.resultado["produtoCodigo"].as_str().unwrap_or("")
            ),
            r.resultado.get("antes").cloned(),
            None,
        )
        .await;
    }
    Ok(r)
}

// --- Sugestão Automática ---

async fn snapshot_alocacoes_estrutura_tx(
    tx: &mut PgConnection,
    estrutura_id: &str,
) -> Result<Value, ErroApi> {
    let rows = sqlx::query(
        "SELECT a.id, a.posicao_id, a.produto_codigo, a.fileiras_largura, a.camadas_altura, \
                a.fixado, a.observacoes, COALESCE(a.orientacao_modo, 'normal') AS orientacao_modo, a.empilhado_sobre \
         FROM expedicao_alocacoes a \
         JOIN expedicao_posicoes p ON p.id = a.posicao_id \
         WHERE p.estrutura_id = $1 \
         ORDER BY p.andar ASC, p.coluna_ordem ASC, p.lado ASC, (a.empilhado_sobre IS NOT NULL) ASC, a.produto_codigo ASC",
    )
    .bind(estrutura_id)
    .fetch_all(&mut *tx)
    .await?;
    let lista: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("id"),
                "posicaoId": r.get::<String, _>("posicao_id"),
                "produtoCodigo": r.get::<String, _>("produto_codigo"),
                "fileirasLargura": r.get::<i32, _>("fileiras_largura"),
                "camadasAltura": r.get::<i32, _>("camadas_altura"),
                "fixado": r.get::<bool, _>("fixado"),
                "observacoes": r.get::<Option<String>, _>("observacoes"),
                "orientacaoModo": r.get::<String, _>("orientacao_modo"),
                "empilhadoSobre": r.get::<Option<String>, _>("empilhado_sobre"),
            })
        })
        .collect();
    Ok(Value::Array(lista))
}

async fn gravar_sugestao_tx(
    tx: &mut PgConnection,
    estrutura_id: &str,
    manter_fixados: bool,
    limpar_nao_fixados: bool,
    propostas: &[SugestaoProposta],
) -> Result<(), ErroApi> {
    if !manter_fixados {
        sqlx::query(
            "DELETE FROM expedicao_alocacoes a \
             USING expedicao_posicoes p \
             WHERE a.posicao_id = p.id AND p.estrutura_id = $1 AND COALESCE(p.tipo_ocupacao, 'padrao') = 'padrao'",
        )
        .bind(estrutura_id)
        .execute(&mut *tx)
        .await?;
    } else if limpar_nao_fixados {
        sqlx::query(
            "DELETE FROM expedicao_alocacoes a \
             USING expedicao_posicoes p \
             WHERE a.posicao_id = p.id AND p.estrutura_id = $1 AND a.fixado = FALSE AND COALESCE(p.tipo_ocupacao, 'padrao') = 'padrao'",
        )
        .bind(estrutura_id)
        .execute(&mut *tx)
        .await?;
    }

    if propostas.is_empty() {
        return Ok(());
    }

    // Deduplica por (posicao_id, produto_codigo) mantendo a última ocorrência, evitando erro
    // "ON CONFLICT DO UPDATE command cannot affect row a second time" no UNNEST.
    let mut unicas: Vec<&SugestaoProposta> = Vec::with_capacity(propostas.len());
    let mut idx_por_chave: HashMap<(&str, &str), usize> = HashMap::with_capacity(propostas.len());
    for prop in propostas {
        let key = (prop.posicao_id.as_str(), prop.produto_codigo.as_str());
        if let Some(&idx) = idx_por_chave.get(&key) {
            unicas[idx] = prop;
        } else {
            idx_por_chave.insert(key, unicas.len());
            unicas.push(prop);
        }
    }

    let mut ids = Vec::with_capacity(unicas.len());
    let mut pos_ids = Vec::with_capacity(unicas.len());
    let mut prod_cods = Vec::with_capacity(unicas.len());
    let mut fileiras = Vec::with_capacity(unicas.len());
    let mut camadas = Vec::with_capacity(unicas.len());
    let mut modos = Vec::with_capacity(unicas.len());
    let mut empilhados = Vec::with_capacity(unicas.len());

    for prop in unicas {
        ids.push(slug_id("aloc"));
        pos_ids.push(prop.posicao_id.as_str());
        prod_cods.push(prop.produto_codigo.as_str());
        fileiras.push(prop.fileiras_largura);
        camadas.push(prop.camadas_altura);
        modos.push(prop.modo_aplicado.as_str());
        empilhados.push(prop.empilhado_sobre.as_deref());
    }

    sqlx::query(
        "INSERT INTO expedicao_alocacoes \
         (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, orientacao_modo, empilhado_sobre, updated_at) \
         SELECT u.id, u.posicao_id, u.produto_codigo, u.fileiras_largura, u.camadas_altura, FALSE, u.orientacao_modo, u.empilhado_sobre, NOW() \
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::int4[], $5::int4[], $6::text[], $7::text[]) \
         AS u(id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, orientacao_modo, empilhado_sobre) \
         ON CONFLICT (posicao_id, produto_codigo) DO UPDATE SET \
            fileiras_largura = EXCLUDED.fileiras_largura, \
            camadas_altura = EXCLUDED.camadas_altura, \
            orientacao_modo = EXCLUDED.orientacao_modo, \
            empilhado_sobre = EXCLUDED.empilhado_sobre, \
            updated_at = NOW()",
    )
    .bind(&ids)
    .bind(&pos_ids)
    .bind(&prod_cods)
    .bind(&fileiras)
    .bind(&camadas)
    .bind(&modos)
    .bind(&empilhados)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

pub async fn aplicar_sugestao(
    pool: &PgPool,
    ctx: &AuthContext,
    input: SugerirInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    if input
        .estrutura_id
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| s.eq_ignore_ascii_case("TODAS"))
    {
        return Err(ErroApi::regra(
            "Selecione uma prateleira específica (não 'Visão Geral') para simular ou aplicar a organização.",
        ));
    }

    let painel = carregar_painel(
        pool,
        &PainelQuery {
            estrutura_id: input.estrutura_id.clone(),
            janela_meses: input.janela_meses,
            meta_meses: input.meta_meses,
            usar_meta_linha: input.usar_meta_linha,
            incluir_inativos: Some(false),
        },
    )
    .await?;

    if painel.estrutura_ativa_id.is_empty() || painel.estrutura_ativa_id == "TODAS" {
        return Err(ErroApi::regra("Nenhuma estrutura específica selecionada para organizar."));
    }

    let manter_fixados = input.manter_fixados.unwrap_or(true);
    let limpar_nao_fixados = input.limpar_nao_fixados.unwrap_or(true);
    let incluir_saindo = input.incluir_saindo_de_linha.unwrap_or(true);
    let considerar_ops_chegando = input.considerar_ops_chegando.unwrap_or(true);
    let filtro_linha = str_trim(input.linha_prefix.as_deref());
    let parametros_json = json!({
        "estruturaId": input.estrutura_id.as_deref(),
        "janelaMeses": input.janela_meses,
        "metaMeses": input.meta_meses,
        "usarMetaLinha": input.usar_meta_linha,
        "linhaPrefix": filtro_linha.as_deref(),
        "incluirSaindoDeLinha": incluir_saindo,
        "manterFixados": manter_fixados,
        "limparNaoFixados": limpar_nao_fixados,
        "considerarOpsChegando": considerar_ops_chegando,
        "pickingMinCaixas": input.picking_min_caixas,
        "tetoCaixasSku": input.teto_caixas_sku,
    });

    let posicoes_raw: Vec<Posicao> = painel.posicoes.iter().map(|p| p.posicao.clone()).collect();
    let existentes: Vec<AlocacaoExistente> = painel
        .posicoes
        .iter()
        .flat_map(|p| p.itens.iter())
        .map(|i| AlocacaoExistente {
            id: i.id.clone(),
            posicao_id: i.posicao_id.clone(),
            produto_codigo: i.produto_codigo.clone(),
            fileiras_largura: i.fileiras_largura,
            camadas_altura: i.camadas_altura,
            fixado: i.fixado,
            largura_ocupada_cm: i.largura_ocupada_cm,
            orientacao_modo: i.orientacao_modo.clone(),
            empilhado_sobre: i.empilhado_sobre.clone(),
        })
        .collect();

    let candidatos: Vec<ProdutoDimensao> = painel
        .produtos
        .into_iter()
        .filter(|p| {
            if !incluir_saindo && p.situacao == "saindo_de_linha" {
                return false;
            }
            if let Some(ref lp) = filtro_linha {
                if lp != "ALL" {
                    if lp == "coloracao" {
                        if !p.eh_coloracao {
                            return false;
                        }
                    } else if lp.starts_with("kits:") {
                        if p.grupo_alocacao != *lp {
                            return false;
                        }
                    } else if lp == "kits" {
                        if !p.eh_kit {
                            return false;
                        }
                    } else if p.eh_coloracao
                        || (p.linha_prefix != *lp && p.linha_principal.as_deref() != Some(lp.as_str()))
                    {
                        return false;
                    }
                }
            }
            true
        })
        .collect();

    let estrutura_opt = painel
        .estruturas
        .iter()
        .find(|e| e.id == painel.estrutura_ativa_id);
    let linhas_permitidas: Vec<String> = estrutura_opt
        .map(|e| e.linhas_permitidas.clone())
        .unwrap_or_default();
    let folga_largura_cm = estrutura_opt
        .map(|e| e.folga_largura_palete_cm)
        .unwrap_or(FOLGA_LARGURA_PALETE_PADRAO_CM);
    let picking_min_caixas = input
        .picking_min_caixas
        .unwrap_or_else(|| estrutura_opt.map(|e| e.picking_min_caixas).unwrap_or(2));
    let teto_caixas_sku = input
        .teto_caixas_sku
        .unwrap_or_else(|| estrutura_opt.map(|e| e.teto_caixas_sku).unwrap_or(400));

    let res_sug = sugerir_alocacao_com_config(
        &painel.estrutura_ativa_id,
        &posicoes_raw,
        &painel.caixas,
        &existentes,
        &candidatos,
        &linhas_permitidas,
        manter_fixados,
        limpar_nao_fixados,
        considerar_ops_chegando,
        SugerirConfig {
            folga_largura_palete_cm: folga_largura_cm,
            picking_min_caixas,
            teto_caixas_sku,
            dimensionar_por_estoque: true,
        },
    );

    let est_id = painel.estrutura_ativa_id.clone();
    let res_clone = res_sug.clone();
    let autor_id = ctx.operator_id.clone();
    let autor_nome = ctx.display_name.clone();
    let r = executar_em_2_passos(pool, "sugerir_alocacao_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let antes_snap = snapshot_alocacoes_estrutura_tx(&mut **tx, &est_id).await?;
            gravar_sugestao_tx(
                &mut **tx,
                &est_id,
                manter_fixados,
                limpar_nao_fixados,
                &res_clone.propostas,
            )
            .await?;
            let depois_snap = snapshot_alocacoes_estrutura_tx(&mut **tx, &est_id).await?;
            let hist_id = slug_id("hist");
            let resumo_json = serde_json::to_value(&res_clone.resumo)
                .map_err(|e| ErroApi::interno(e.to_string()))?;
            sqlx::query(
                "INSERT INTO expedicao_alocacao_historico \
                 (id, estrutura_id, tipo_operacao, usuario_id, usuario_nome, parametros, antes, depois, resumo) \
                 VALUES ($1, $2, 'organizar_sugestao', $3, $4, $5, $6, $7, $8)",
            )
            .bind(&hist_id)
            .bind(&est_id)
            .bind(Some(&autor_id))
            .bind(&autor_nome)
            .bind(&parametros_json)
            .bind(&antes_snap)
            .bind(&depois_snap)
            .bind(&resumo_json)
            .execute(&mut **tx)
            .await?;
            let mut val = serde_json::to_value(&res_clone).map_err(|e| ErroApi::interno(e.to_string()))?;
            if let Some(obj) = val.as_object_mut() {
                obj.insert("historicoId".into(), Value::String(hist_id));
            }
            Ok(val)
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "sugerir_alocacao_expedicao",
            "expedicao_estrutura",
            &painel.estrutura_ativa_id,
            &format!(
                "Sugestão aplicada: {} alocações ({} produtos, {} posições)",
                res_sug.resumo.propostas_count,
                res_sug.resumo.produtos_alocados,
                res_sug.resumo.posicoes_usadas
            ),
            None,
            Some(serde_json::to_value(&res_sug.resumo).unwrap_or(Value::Null)),
        )
        .await;
    }

    Ok(r)
}

async fn carregar_mapa_caixas_produtos_tx(
    tx: &mut PgConnection,
    codigos: &[String],
) -> Result<HashMap<String, Caixa>, ErroApi> {
    if codigos.is_empty() {
        return Ok(HashMap::new());
    }
    // Bug A1 fix: c.pode_girar é a fonte oficial da tela
    let rows = sqlx::query(
        "SELECT c.id, c.codigo, c.nome, \
                COALESCE(NULLIF(i.altura_cm, 0), c.altura_cm) AS altura_cm, \
                COALESCE(NULLIF(i.comprimento_cm, 0), c.comprimento_cm) AS comprimento_cm, \
                COALESCE(NULLIF(i.largura_cm, 0), c.largura_cm) AS largura_cm, \
                c.empilhamento_max, c.insumo_erp_codigo, \
                c.pode_girar AS pode_girar, \
                c.peso_bruto_kg, i.peso_tara_kg::float8 AS peso_tara_kg, \
                c.ativo, c.observacoes \
         FROM expedicao_caixas c \
         LEFT JOIN items i ON UPPER(TRIM(i.code)) = UPPER(TRIM(SPLIT_PART(REPLACE(COALESCE(c.insumo_erp_codigo, ''), ';', ','), ',', 1))) \
         WHERE c.ativo = TRUE",
    )
    .fetch_all(&mut *tx)
    .await?;

    let caixas: Vec<Caixa> = rows
        .into_iter()
        .map(|r| {
            let mut cx = Caixa {
                id: r.get("id"),
                codigo: r.get("codigo"),
                nome: r.get("nome"),
                altura_cm: r.get("altura_cm"),
                comprimento_cm: r.get("comprimento_cm"),
                largura_cm: r.get("largura_cm"),
                empilhamento_max: r.get("empilhamento_max"),
                insumo_erp_codigo: r.get("insumo_erp_codigo"),
                pode_girar: r.get("pode_girar"),
                peso_bruto_kg: r.get("peso_bruto_kg"),
                peso_tara_kg: r.get("peso_tara_kg"),
                ativo: r.get("ativo"),
                observacoes: r.get("observacoes"),
                cadastro_incompleto: false,
                campos_pendentes: Vec::new(),
            };
            let (inc, pend) = diagnosticar_completude_caixa(&cx);
            cx.cadastro_incompleto = inc;
            cx.campos_pendentes = pend;
            cx
        })
        .collect();

    let mut caixa_por_id: HashMap<String, Caixa> = HashMap::new();
    let mut insumo_para_caixa: HashMap<String, Caixa> = HashMap::new();
    for cx in caixas {
        if let Some(ref raw) = cx.insumo_erp_codigo {
            for part in raw.split([',', ';']) {
                let k = part.trim().to_ascii_uppercase();
                if !k.is_empty() {
                    insumo_para_caixa.entry(k).or_insert_with(|| cx.clone());
                }
            }
        }
        caixa_por_id.insert(cx.id.clone(), cx);
    }

    let mut out: HashMap<String, Caixa> = HashMap::new();
    let manuais: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT produto_codigo, caixa_id FROM expedicao_produto_caixa WHERE produto_codigo = ANY($1)",
    )
    .bind(codigos)
    .fetch_all(&mut *tx)
    .await?;
    for (prod_cod, cx_opt) in manuais {
        if let Some(cid) = cx_opt {
            if let Some(cx) = caixa_por_id.get(&cid) {
                out.insert(prod_cod, cx.clone());
            }
        }
    }

    let form_rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT product_code, TRIM(ingredient_code) FROM formulations WHERE product_code = ANY($1)",
    )
    .bind(codigos)
    .fetch_all(&mut *tx)
    .await?;
    for (prod_cod, ing_code) in form_rows {
        if out.contains_key(&prod_cod) {
            continue;
        }
        if let Some(cx) = insumo_para_caixa.get(&ing_code.to_ascii_uppercase()) {
            out.insert(prod_cod, cx.clone());
        }
    }

    let kit_rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT kit_codigo, TRIM(componente_codigo) FROM kit_composicao WHERE kit_codigo = ANY($1)",
    )
    .bind(codigos)
    .fetch_all(&mut *tx)
    .await?;
    for (kit_cod, comp_code) in kit_rows {
        if out.contains_key(&kit_cod) {
            continue;
        }
        if let Some(cx) = insumo_para_caixa.get(&comp_code.to_ascii_uppercase()) {
            out.insert(kit_cod, cx.clone());
        }
    }
    Ok(out)
}

pub async fn mover_alocacao(
    pool: &PgPool,
    ctx: &AuthContext,
    input: MoverAlocacaoInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let aloc_id = str_trim(Some(&input.alocacao_id))
        .ok_or_else(|| ErroApi::invalido("Informe a alocação de origem."))?;
    let destino_id = str_trim(Some(&input.destino_posicao_id))
        .ok_or_else(|| ErroApi::invalido("Informe a posição de destino."))?;
    if let Some(f) = input.fileiras_largura {
        if f < 1 {
            return Err(ErroApi::invalido(
                "O item deve manter pelo menos 1 fileira de frente (fileiras na largura >= 1).",
            ));
        }
    }
    if let Some(c) = input.camadas_altura {
        if c < 1 {
            return Err(ErroApi::invalido("Camadas na altura devem ser pelo menos 1."));
        }
    }

    let aloc_c = aloc_id.clone();
    let dest_c = destino_id.clone();
    let copiar = input.copiar;
    let fil_opt = input.fileiras_largura;
    let cam_opt = input.camadas_altura;

    let r = executar_em_2_passos(pool, "mover_alocacao_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let orig = sqlx::query(
                "SELECT a.id, a.posicao_id, a.produto_codigo, a.fileiras_largura, a.camadas_altura, a.fixado, a.observacoes, \
                        COALESCE(a.orientacao_modo, 'auto') AS orientacao_modo, \
                        p.codigo AS pos_codigo, prod.descricao AS prod_desc, \
                        COALESCE(epc.qtde_cx_manual, prod.qtde_cx) AS qtde_cx \
                 FROM expedicao_alocacoes a \
                 JOIN expedicao_posicoes p ON p.id = a.posicao_id \
                 JOIN produtos prod ON prod.codigo = a.produto_codigo \
                 LEFT JOIN expedicao_produto_caixa epc ON epc.produto_codigo = a.produto_codigo \
                 WHERE a.id = $1 FOR UPDATE OF a",
            )
            .bind(&aloc_c)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| ErroApi::nao_encontrado("Alocação de origem não encontrada."))?;

            let orig_pos_id: String = orig.get("posicao_id");
            if orig_pos_id == dest_c {
                return Err(ErroApi::invalido("Origem e destino são a mesma posição."));
            }
            let orig_pos_cod: String = orig.get("pos_codigo");
            let prod_cod: String = orig.get("produto_codigo");
            let prod_desc: String = orig.get("prod_desc");
            let qtde_cx: Option<i32> = orig.get::<Option<i32>, _>("qtde_cx").filter(|&q| q > 0);
            let orig_fil: i32 = orig.get("fileiras_largura");
            let orig_cam: i32 = orig.get("camadas_altura");
            let orig_fixado: bool = orig.get("fixado");
            let orig_obs: Option<String> = orig.get("observacoes");
            let orig_ori: String = orig.get("orientacao_modo");

            let Some((dest_pos, dest_folga)) = carregar_posicao_e_folga_tx(&mut **tx, &dest_c).await?
            else {
                return Err(ErroApi::nao_encontrado("Posição de destino não encontrada."));
            };
            if eh_vao_fora_medicao_real(&dest_pos) {
                return Err(ErroApi::invalido(
                    "Vão fora da medição real — realoque os itens para outro endereço.",
                ));
            }
            let dest_cod = dest_pos.codigo.clone();
            let dest_altura = dest_pos.altura_cm;

            let caixas_map =
                carregar_mapa_caixas_produtos_tx(&mut **tx, std::slice::from_ref(&prod_cod)).await?;
            let cx_opt = caixas_map.get(&prod_cod);
            let fileiras = fil_opt.unwrap_or(orig_fil);
            if fileiras < 1 {
                return Err(ErroApi::invalido(
                    "O item deve manter pelo menos 1 fileira de frente (fileiras na largura >= 1).",
                ));
            }
            let camadas = calcular_camadas_compat_vao(
                dest_altura,
                cx_opt,
                cam_opt,
                orig_cam,
            );

            let existente_dest: Option<(String, i32, Option<String>)> = sqlx::query_as(
                "SELECT id, fileiras_largura, empilhado_sobre FROM expedicao_alocacoes \
                 WHERE posicao_id = $1 AND produto_codigo = $2 FOR UPDATE",
            )
            .bind(&dest_c)
            .bind(&prod_cod)
            .fetch_optional(&mut **tx)
            .await?;

            let fileiras_finais = existente_dest
                .as_ref()
                .map(|(_, f, _)| f + fileiras)
                .unwrap_or(fileiras);
            if fileiras_finais < 1 {
                return Err(ErroApi::invalido(
                    "O item deve manter pelo menos 1 fileira de frente (fileiras na largura >= 1).",
                ));
            }
            let dest_emp_sobre = existente_dest.as_ref().and_then(|(_, _, e)| e.as_deref());
            let geom = resolver_geometria_alocacao_tx(
                &mut **tx,
                &dest_pos,
                dest_folga,
                &prod_cod,
                cx_opt,
                fileiras_finais,
                camadas,
                qtde_cx,
                &orig_ori,
                dest_emp_sobre,
            )
            .await?;

            let dest_aloc_id = if let Some((id_ex, _, _)) = &existente_dest {
                sqlx::query(
                    "UPDATE expedicao_alocacoes SET fileiras_largura = $2, camadas_altura = $3, orientacao_modo = $4, updated_at = NOW() WHERE id = $1",
                )
                .bind(id_ex)
                .bind(fileiras_finais)
                .bind(camadas)
                .bind(&geom.modo_aplicado)
                .execute(&mut **tx)
                .await?;
                id_ex.clone()
            } else {
                let novo_id = slug_id("aloc");
                sqlx::query(
                    "INSERT INTO expedicao_alocacoes \
                     (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, observacoes, orientacao_modo, updated_at) \
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())",
                )
                .bind(&novo_id)
                .bind(&dest_c)
                .bind(&prod_cod)
                .bind(fileiras_finais)
                .bind(camadas)
                .bind(orig_fixado)
                .bind(&orig_obs)
                .bind(&geom.modo_aplicado)
                .execute(&mut **tx)
                .await?;
                novo_id
            };

            let origem_desativada = if !copiar {
                sqlx::query(
                    "UPDATE expedicao_alocacoes SET empilhado_sobre = NULL, updated_at = NOW() \
                     WHERE posicao_id = $1 AND empilhado_sobre = $2",
                )
                .bind(&orig_pos_id)
                .bind(&prod_cod)
                .execute(&mut **tx)
                .await?;
                sqlx::query("DELETE FROM expedicao_alocacoes WHERE id = $1")
                    .bind(&aloc_c)
                    .execute(&mut **tx)
                    .await?;
                desativar_vao_fora_medicao_se_vazio_tx(&mut **tx, &orig_pos_id).await?
            } else {
                false
            };

            Ok(json!({
                "id": dest_aloc_id,
                "alocacaoOrigemId": aloc_c,
                "origemPosicaoCodigo": orig_pos_cod,
                "origemDesativada": origem_desativada,
                "destinoPosicaoId": dest_c,
                "destinoPosicaoCodigo": dest_cod,
                "produtoCodigo": prod_cod,
                "produtoDescricao": prod_desc,
                "copiar": copiar,
                "fileirasLargura": fileiras_finais,
                "camadasAltura": camadas,
                "orientacaoModo": geom.modo_aplicado,
                "modoPedido": geom.modo_pedido,
                "modoAplicado": geom.modo_aplicado,
                "motivoAplicacao": geom.motivo_aplicacao,
                "orientacaoEfetiva": geom.orientacao_efetiva,
                "amarrado": geom.amarrado,
                "paleteInteiro": geom.palete_inteiro,
                "caixasComprimento": geom.caixas_comp,
                "maxCamadas": geom.max_cam,
                "totalCaixas": geom.total_caixas,
                "totalUnidades": geom.total_unidades,
                "larguraOcupadaCm": geom.largura_ocupada_cm,
                "alturaOcupadaCm": geom.altura_ocupada_cm,
                "estouroAltura": geom.estouro_altura,
                "volumeOcupadoM3": geom.volume_ocupado_m3,
                "somadoNoDestino": existente_dest.is_some(),
            }))
        })
    })
    .await?;

    if confirmar {
        let acao_txt = if input.copiar { "copiado" } else { "movido" };
        let prod = r.resultado["produtoCodigo"].as_str().unwrap_or("");
        let orig_cod = r.resultado["origemPosicaoCodigo"].as_str().unwrap_or("");
        let dest_cod = r.resultado["destinoPosicaoCodigo"].as_str().unwrap_or("");
        registrar_auditoria(
            pool,
            ctx,
            "mover_alocacao_expedicao",
            "expedicao_alocacao",
            r.resultado["id"].as_str().unwrap_or(""),
            &format!("Produto {prod} {acao_txt} de {orig_cod} para {dest_cod}"),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }

    Ok(r)
}

pub async fn vincular_produtos_caixa_lote(
    pool: &PgPool,
    ctx: &AuthContext,
    input: ProdutoCaixaLoteInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let mut codigos: Vec<String> = Vec::new();
    let mut vistos: HashSet<String> = HashSet::new();
    for raw in &input.produto_codigos {
        let t = raw.trim().to_string();
        if !t.is_empty() && vistos.insert(t.clone()) {
            codigos.push(t);
        }
    }
    if codigos.is_empty() || codigos.len() > 500 {
        return Err(ErroApi::invalido("Selecione entre 1 e 500 produtos para editar em lote."));
    }
    if let Some(q) = input.qtde_cx_manual {
        if q <= 0 {
            return Err(ErroApi::invalido("Qtde/Cx manual deve ser maior que zero."));
        }
    }
    let caixa_id_trim = str_trim(input.caixa_id.as_deref());
    if caixa_id_trim.is_none()
        && !input.limpar_caixa
        && input.qtde_cx_manual.is_none()
        && !input.limpar_qtde_cx
    {
        return Err(ErroApi::invalido(
            "Informe uma caixa de embarque ou Qtde/Cx para aplicar em lote.",
        ));
    }

    let codigos_c = codigos.clone();
    let cx_c = caixa_id_trim.clone();
    let limpar_caixa = input.limpar_caixa;
    let qtde_opt = input.qtde_cx_manual;
    let limpar_qtde = input.limpar_qtde_cx;

    let r = executar_em_2_passos(
        pool,
        "vincular_produtos_caixa_lote_expedicao",
        confirmar,
        move |tx| {
            Box::pin(async move {
                if let Some(ref cid) = cx_c {
                    let ok: bool = sqlx::query_scalar(
                        "SELECT EXISTS(SELECT 1 FROM expedicao_caixas WHERE id = $1)",
                    )
                    .bind(cid)
                    .fetch_one(&mut **tx)
                    .await?;
                    if !ok {
                        return Err(ErroApi::nao_encontrado("Caixa selecionada não encontrada."));
                    }
                }

                let existentes: Vec<String> = sqlx::query_scalar(
                    "SELECT codigo FROM produtos WHERE codigo = ANY($1) ORDER BY codigo ASC",
                )
                .bind(&codigos_c)
                .fetch_all(&mut **tx)
                .await?;
                if existentes.is_empty() {
                    return Err(ErroApi::nao_encontrado(
                        "Nenhum dos produtos selecionados foi encontrado no catálogo.",
                    ));
                }

                let atuais_rows = sqlx::query(
                    "SELECT produto_codigo, caixa_id, qtde_cx_manual, camadas_override, observacoes \
                     FROM expedicao_produto_caixa WHERE produto_codigo = ANY($1) FOR UPDATE",
                )
                .bind(&existentes)
                .fetch_all(&mut **tx)
                .await?;
                let mut atuais: HashMap<String, (Option<String>, Option<i32>, Option<i32>, Option<String>)> =
                    HashMap::new();
                for row in atuais_rows {
                    atuais.insert(
                        row.get("produto_codigo"),
                        (
                            row.get("caixa_id"),
                            row.get("qtde_cx_manual"),
                            row.get("camadas_override"),
                            row.get("observacoes"),
                        ),
                    );
                }

                let mut prox_cxs: Vec<Option<String>> = Vec::with_capacity(existentes.len());
                let mut prox_qtdes: Vec<Option<i32>> = Vec::with_capacity(existentes.len());
                let mut prox_cams: Vec<Option<i32>> = Vec::with_capacity(existentes.len());
                let mut prox_obss: Vec<Option<String>> = Vec::with_capacity(existentes.len());

                for cod in &existentes {
                    let prev = atuais.get(cod);
                    prox_cxs.push(if limpar_caixa {
                        None
                    } else if let Some(ref cid) = cx_c {
                        Some(cid.clone())
                    } else {
                        prev.and_then(|p| p.0.clone())
                    });
                    prox_qtdes.push(if limpar_qtde {
                        None
                    } else if qtde_opt.is_some() {
                        qtde_opt
                    } else {
                        prev.and_then(|p| p.1)
                    });
                    prox_cams.push(prev.and_then(|p| p.2));
                    prox_obss.push(prev.and_then(|p| p.3.clone()));
                }

                sqlx::query(
                    "INSERT INTO expedicao_produto_caixa \
                     (produto_codigo, caixa_id, qtde_cx_manual, camadas_override, observacoes, updated_at) \
                     SELECT u.produto_codigo, u.caixa_id, u.qtde_cx_manual, u.camadas_override, u.observacoes, NOW() \
                     FROM UNNEST($1::text[], $2::text[], $3::int4[], $4::int4[], $5::text[]) \
                     AS u(produto_codigo, caixa_id, qtde_cx_manual, camadas_override, observacoes) \
                     ON CONFLICT (produto_codigo) DO UPDATE SET \
                        caixa_id = EXCLUDED.caixa_id, \
                        qtde_cx_manual = EXCLUDED.qtde_cx_manual, \
                        camadas_override = EXCLUDED.camadas_override, \
                        observacoes = EXCLUDED.observacoes, \
                        updated_at = NOW()",
                )
                .bind(&existentes)
                .bind(&prox_cxs)
                .bind(&prox_qtdes)
                .bind(&prox_cams)
                .bind(&prox_obss)
                .execute(&mut **tx)
                .await?;

                Ok(json!({
                    "atualizadosCount": existentes.len(),
                    "ignoradosCount": codigos_c.len().saturating_sub(existentes.len()),
                    "caixaId": cx_c,
                    "qtdeCxManual": qtde_opt,
                    "limparCaixa": limpar_caixa,
                    "limparQtdeCx": limpar_qtde,
                }))
            })
        },
    )
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "vincular_produtos_caixa_lote_expedicao",
            "expedicao_produto_caixa",
            "lote",
            &format!(
                "Conferência em lote aplicada em {} produtos",
                r.resultado["atualizadosCount"].as_u64().unwrap_or(0)
            ),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }

    Ok(r)
}

pub async fn importar_mapa_lote(
    pool: &PgPool,
    ctx: &AuthContext,
    input: ImportarMapaLoteInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let estrutura_id = str_trim(Some(&input.estrutura_id))
        .ok_or_else(|| ErroApi::invalido("Informe a estrutura de destino."))?;
    if input.itens.is_empty() || input.itens.len() > 2000 {
        return Err(ErroApi::invalido("Envie entre 1 e 2000 itens para importar no mapa."));
    }

    let est_c = estrutura_id.clone();
    let substituir = input.substituir_estrutura;
    let itens_raw = input.itens;

    let r = executar_em_2_passos(pool, "importar_mapa_lote_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let est_ok: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM expedicao_estruturas WHERE id = $1)",
            )
            .bind(&est_c)
            .fetch_one(&mut **tx)
            .await?;
            if !est_ok {
                return Err(ErroApi::nao_encontrado("Estrutura de destino não encontrada."));
            }

            let pos_rows: Vec<(String, String, f64)> = sqlx::query_as(
                "SELECT id, codigo, altura_cm FROM expedicao_posicoes WHERE estrutura_id = $1",
            )
            .bind(&est_c)
            .fetch_all(&mut **tx)
            .await?;
            let pos_por_cod: HashMap<String, (String, f64)> = pos_rows
                .into_iter()
                .map(|(id, cod, alt)| (cod.trim().to_ascii_uppercase(), (id, alt)))
                .collect();

            let prod_cands: Vec<String> = itens_raw
                .iter()
                .map(|i| i.produto_codigo.trim().to_string())
                .filter(|c| !c.is_empty())
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
            let prods_existentes: HashSet<String> = sqlx::query_scalar::<_, String>(
                "SELECT codigo FROM produtos WHERE codigo = ANY($1)",
            )
            .bind(&prod_cands)
            .fetch_all(&mut **tx)
            .await?
            .into_iter()
            .collect();

            let mut ignorados_posicao = 0usize;
            let mut ignorados_produto = 0usize;
            let mut exemplos_ignorados: Vec<String> = Vec::new();

            struct ItemMesclado {
                posicao_id: String,
                altura_cm: f64,
                produto_codigo: String,
                fileiras_largura: i32,
                camadas_altura: Option<i32>,
                fixado: bool,
            }
            let mut mapa_itens: HashMap<(String, String), ItemMesclado> = HashMap::new();
            let mut prods_validos_set: HashSet<String> = HashSet::new();

            for it in &itens_raw {
                let p_cod = it.posicao_codigo.trim().to_ascii_uppercase();
                let prod_cod = it.produto_codigo.trim().to_string();
                let Some((pos_id, pos_alt)) = pos_por_cod.get(&p_cod) else {
                    ignorados_posicao += 1;
                    if exemplos_ignorados.len() < 15 {
                        exemplos_ignorados.push(format!("Posição '{p_cod}' não encontrada ({prod_cod})"));
                    }
                    continue;
                };
                if !prods_existentes.contains(&prod_cod) {
                    ignorados_produto += 1;
                    if exemplos_ignorados.len() < 15 {
                        exemplos_ignorados.push(format!("Produto '{prod_cod}' não existe no ERP ({p_cod})"));
                    }
                    continue;
                }
                let fil = it.fileiras_largura.max(1);
                prods_validos_set.insert(prod_cod.clone());
                let key = (pos_id.clone(), prod_cod.clone());
                mapa_itens
                    .entry(key)
                    .and_modify(|cur| {
                        cur.fileiras_largura += fil;
                        if it.camadas_altura.is_some() {
                            cur.camadas_altura = it.camadas_altura;
                        }
                        cur.fixado = cur.fixado || it.fixado;
                    })
                    .or_insert(ItemMesclado {
                        posicao_id: pos_id.clone(),
                        altura_cm: *pos_alt,
                        produto_codigo: prod_cod,
                        fileiras_largura: fil,
                        camadas_altura: it.camadas_altura,
                        fixado: it.fixado,
                    });
            }

            let removidos_atuais: i64 = if substituir {
                sqlx::query_scalar(
                    "SELECT COUNT(*) FROM expedicao_alocacoes a \
                     JOIN expedicao_posicoes p ON p.id = a.posicao_id WHERE p.estrutura_id = $1",
                )
                .bind(&est_c)
                .fetch_one(&mut **tx)
                .await?
            } else {
                0
            };

            if substituir && removidos_atuais > 0 {
                sqlx::query(
                    "DELETE FROM expedicao_alocacoes WHERE posicao_id IN \
                     (SELECT id FROM expedicao_posicoes WHERE estrutura_id = $1)",
                )
                .bind(&est_c)
                .execute(&mut **tx)
                .await?;
            }

            let validos_cods: Vec<String> = prods_validos_set.into_iter().collect();
            let caixas_map = carregar_mapa_caixas_produtos_tx(&mut **tx, &validos_cods).await?;

            let n_itens = mapa_itens.len();
            let mut aloc_ids = Vec::with_capacity(n_itens);
            let mut pos_ids = Vec::with_capacity(n_itens);
            let mut prod_cods = Vec::with_capacity(n_itens);
            let mut fileiras = Vec::with_capacity(n_itens);
            let mut camadas_vec = Vec::with_capacity(n_itens);
            let mut fixados = Vec::with_capacity(n_itens);

            for item in mapa_itens.into_values() {
                let camadas = calcular_camadas_compat_vao(
                    item.altura_cm,
                    caixas_map.get(&item.produto_codigo),
                    item.camadas_altura,
                    3,
                );
                aloc_ids.push(slug_id("imp"));
                pos_ids.push(item.posicao_id);
                prod_cods.push(item.produto_codigo);
                fileiras.push(item.fileiras_largura);
                camadas_vec.push(camadas);
                fixados.push(item.fixado);
            }

            let validos = aloc_ids.len();
            if validos > 0 {
                sqlx::query(
                    "INSERT INTO expedicao_alocacoes \
                     (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, observacoes, updated_at) \
                     SELECT u.id, u.posicao_id, u.produto_codigo, u.fileiras_largura, u.camadas_altura, u.fixado, 'Importação planilha .xlsx', NOW() \
                     FROM UNNEST($1::text[], $2::text[], $3::text[], $4::int4[], $5::int4[], $6::bool[]) \
                     AS u(id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado) \
                     ON CONFLICT (posicao_id, produto_codigo) DO UPDATE SET \
                        fileiras_largura = EXCLUDED.fileiras_largura, \
                        camadas_altura = EXCLUDED.camadas_altura, \
                        fixado = EXCLUDED.fixado, \
                        observacoes = EXCLUDED.observacoes, \
                        updated_at = NOW()",
                )
                .bind(&aloc_ids)
                .bind(&pos_ids)
                .bind(&prod_cods)
                .bind(&fileiras)
                .bind(&camadas_vec)
                .bind(&fixados)
                .execute(&mut **tx)
                .await?;
            }

            Ok(json!({
                "estruturaId": est_c,
                "substituirEstrutura": substituir,
                "validos": validos,
                "ignoradosPosicao": ignorados_posicao,
                "ignoradosProduto": ignorados_produto,
                "removidosAtuais": removidos_atuais,
                "exemplosIgnorados": exemplos_ignorados,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "importar_mapa_lote_expedicao",
            "expedicao_estrutura",
            &estrutura_id,
            &format!(
                "Importação de mapa aplicada: {} alocações gravadas",
                r.resultado["validos"].as_u64().unwrap_or(0)
            ),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }

    Ok(r)
}

pub async fn atualizar_elegibilidade_abc_lote(
    pool: &PgPool,
    ctx: &AuthContext,
    input: AbcElegibilidadeLoteInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let mut codigos: Vec<String> = Vec::new();
    let mut vistos: HashSet<String> = HashSet::new();
    for raw in &input.produto_codigos {
        let t = raw.trim().to_string();
        if !t.is_empty() && vistos.insert(t.clone()) {
            codigos.push(t);
        }
    }
    if codigos.is_empty() || codigos.len() > 500 {
        return Err(ErroApi::invalido(
            "Selecione entre 1 e 500 produtos para alterar a elegibilidade da Curva ABC.",
        ));
    }

    let codigos_c = codigos.clone();
    let incluir_opt = input.incluir_abc;
    let r = executar_em_2_passos(pool, "atualizar_abc_lote_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let existentes: Vec<String> = sqlx::query_scalar(
                "SELECT codigo FROM produtos WHERE codigo = ANY($1) ORDER BY codigo ASC",
            )
            .bind(&codigos_c)
            .fetch_all(&mut **tx)
            .await?;
            if existentes.is_empty() {
                return Err(ErroApi::nao_encontrado(
                    "Nenhum dos produtos selecionados foi encontrado no catálogo.",
                ));
            }

            sqlx::query(
                "INSERT INTO expedicao_produto_caixa (produto_codigo, incluir_abc, updated_at) \
                 SELECT u.produto_codigo, $2::bool, NOW() \
                 FROM UNNEST($1::text[]) AS u(produto_codigo) \
                 ON CONFLICT (produto_codigo) DO UPDATE SET \
                    incluir_abc = EXCLUDED.incluir_abc, \
                    updated_at = NOW()",
            )
            .bind(&existentes)
            .bind(incluir_opt)
            .execute(&mut **tx)
            .await?;

            Ok(json!({
                "atualizadosCount": existentes.len(),
                "ignoradosCount": codigos_c.len().saturating_sub(existentes.len()),
                "incluirAbc": incluir_opt,
            }))
        })
    })
    .await?;

    if confirmar {
        let desc = match input.incluir_abc {
            Some(true) => "incluídos na Curva ABC",
            Some(false) => "retirados da Curva ABC",
            None => "restaurados para regra automática da Curva ABC",
        };
        registrar_auditoria(
            pool,
            ctx,
            "atualizar_abc_lote_expedicao",
            "expedicao_produto_caixa",
            "abc_lote",
            &format!(
                "{} produtos {desc}",
                r.resultado["atualizadosCount"].as_u64().unwrap_or(0)
            ),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }

    Ok(r)
}

pub async fn listar_historico_alocacao(
    pool: &PgPool,
    q: &HistoricoQuery,
) -> Result<Vec<HistoricoAlocacaoItem>, ErroApi> {
    let limit = q.limit.unwrap_or(30).clamp(1, 100);
    let est_id = str_trim(q.estrutura_id.as_deref()).filter(|s| !s.eq_ignore_ascii_case("TODAS"));
    let rows = sqlx::query(
        "SELECT h.id, h.estrutura_id, COALESCE(e.nome, h.estrutura_id) AS estrutura_nome, \
                h.tipo_operacao, h.usuario_id, h.usuario_nome, h.created_at::text AS created_at, \
                h.parametros, h.antes, h.depois, h.resumo, \
                h.desfeito_em::text AS desfeito_em, h.desfeito_por \
         FROM expedicao_alocacao_historico h \
         LEFT JOIN expedicao_estruturas e ON e.id = h.estrutura_id \
         WHERE ($1::text IS NULL OR h.estrutura_id = $1) \
         ORDER BY h.created_at DESC \
         LIMIT $2",
    )
    .bind(est_id)
    .bind(limit)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let antes: Value = r.get("antes");
            let depois: Value = r.get("depois");
            let resumo: Value = r.get("resumo");
            let antes_count = antes.as_array().map(|a| a.len()).unwrap_or(0);
            let depois_count = depois.as_array().map(|a| a.len()).unwrap_or(0);
            let motivos_amostra = resumo
                .get("motivosOrientacao")
                .map(|v| {
                    if let Some(obj) = v.as_object() {
                        obj.iter()
                            .take(6)
                            .map(|(k, cnt)| format!("{k}: {}", cnt.as_u64().unwrap_or(0)))
                            .collect::<Vec<_>>()
                    } else if let Some(arr) = v.as_array() {
                        arr.iter()
                            .filter_map(|x| x.as_str().map(str::to_string))
                            .take(6)
                            .collect::<Vec<_>>()
                    } else {
                        Vec::new()
                    }
                })
                .unwrap_or_default();

            HistoricoAlocacaoItem {
                id: r.get("id"),
                estrutura_id: r.get("estrutura_id"),
                estrutura_nome: r.get("estrutura_nome"),
                tipo_operacao: r.get("tipo_operacao"),
                usuario_id: r.get("usuario_id"),
                usuario_nome: r.get("usuario_nome"),
                created_at: r.get("created_at"),
                parametros: r.get("parametros"),
                antes_count,
                depois_count,
                resumo,
                motivos_amostra,
                desfeito_em: r.get("desfeito_em"),
                desfeito_por: r.get("desfeito_por"),
            }
        })
        .collect())
}

pub async fn desfazer_ultima_organizacao(
    pool: &PgPool,
    ctx: &AuthContext,
    input: DesfazerOrganizacaoInput,
    confirmar: bool,
) -> Result<RespostaAcao<Value>, ErroApi> {
    let estrutura_id = str_trim(input.estrutura_id.as_deref())
        .filter(|s| !s.eq_ignore_ascii_case("TODAS"))
        .ok_or_else(|| ErroApi::invalido("Informe a estrutura específica para desfazer."))?;
    let hist_opt = str_trim(input.historico_id.as_deref());
    let est_c = estrutura_id.clone();
    let autor_nome = ctx.display_name.clone();

    let r = executar_em_2_passos(pool, "desfazer_organizacao_expedicao", confirmar, move |tx| {
        Box::pin(async move {
            let row = if let Some(ref hid) = hist_opt {
                sqlx::query(
                    "SELECT id, antes, depois, resumo \
                     FROM expedicao_alocacao_historico \
                     WHERE id = $1 AND estrutura_id = $2 AND desfeito_em IS NULL FOR UPDATE",
                )
                .bind(hid)
                .bind(&est_c)
                .fetch_optional(&mut **tx)
                .await?
            } else {
                sqlx::query(
                    "SELECT id, antes, depois, resumo \
                     FROM expedicao_alocacao_historico \
                     WHERE estrutura_id = $1 AND tipo_operacao = 'organizar_sugestao' AND desfeito_em IS NULL \
                     ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
                )
                .bind(&est_c)
                .fetch_optional(&mut **tx)
                .await?
            };

            let Some(row) = row else {
                return Err(ErroApi::nao_encontrado(
                    "Nenhuma organização recente disponível para desfazer nesta estrutura.",
                ));
            };
            let hist_id: String = row.get("id");
            let hist_resumo: Value = row.get("resumo");
            let snap_antes: Value = row.get("antes");
            let _snap_depois: Value = row.get("depois");
            let itens = snap_antes.as_array().cloned().unwrap_or_default();

            let atu_snap = snapshot_alocacoes_estrutura_tx(&mut **tx, &est_c).await?;
            let removidas_agora = atu_snap.as_array().map(|a| a.len()).unwrap_or(0);

            sqlx::query(
                "DELETE FROM expedicao_alocacoes a USING expedicao_posicoes p \
                 WHERE a.posicao_id = p.id AND p.estrutura_id = $1",
            )
            .bind(&est_c)
            .execute(&mut **tx)
            .await?;

            let mut ids = Vec::with_capacity(itens.len());
            let mut pos_ids = Vec::with_capacity(itens.len());
            let mut prod_cods = Vec::with_capacity(itens.len());
            let mut fileiras = Vec::with_capacity(itens.len());
            let mut camadas_vec = Vec::with_capacity(itens.len());
            let mut fixados = Vec::with_capacity(itens.len());
            let mut obss: Vec<Option<&str>> = Vec::with_capacity(itens.len());
            let mut oris = Vec::with_capacity(itens.len());
            let mut emps: Vec<Option<&str>> = Vec::with_capacity(itens.len());

            for item in &itens {
                let Some(pos_id) = item.get("posicaoId").and_then(|v| v.as_str()) else {
                    continue;
                };
                let Some(prod_cod) = item.get("produtoCodigo").and_then(|v| v.as_str()) else {
                    continue;
                };
                let id = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
                    .unwrap_or_else(|| slug_id("aloc"));
                let fil = item.get("fileirasLargura").and_then(|v| v.as_i64()).unwrap_or(1) as i32;
                let cam = item.get("camadasAltura").and_then(|v| v.as_i64()).unwrap_or(1) as i32;
                let fixado = item.get("fixado").and_then(|v| v.as_bool()).unwrap_or(false);
                let obs = item.get("observacoes").and_then(|v| v.as_str());
                let ori = normalizar_orientacao_modo(item.get("orientacaoModo").and_then(|v| v.as_str()));
                let emp = item.get("empilhadoSobre").and_then(|v| v.as_str());

                ids.push(id);
                pos_ids.push(pos_id);
                prod_cods.push(prod_cod);
                fileiras.push(fil.max(1));
                camadas_vec.push(cam.max(1));
                fixados.push(fixado);
                obss.push(obs);
                oris.push(ori);
                emps.push(emp);
            }

            let restauradas: usize = if ids.is_empty() {
                0
            } else {
                sqlx::query(
                    "INSERT INTO expedicao_alocacoes \
                     (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, observacoes, orientacao_modo, empilhado_sobre, updated_at) \
                     SELECT u.id, u.posicao_id, u.produto_codigo, u.fileiras_largura, u.camadas_altura, u.fixado, u.observacoes, u.orientacao_modo, u.empilhado_sobre, NOW() \
                     FROM UNNEST($1::text[], $2::text[], $3::text[], $4::int4[], $5::int4[], $6::bool[], $7::text[], $8::text[], $9::text[]) \
                     AS u(id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, observacoes, orientacao_modo, empilhado_sobre) \
                     ON CONFLICT (posicao_id, produto_codigo) DO NOTHING",
                )
                .bind(&ids)
                .bind(&pos_ids)
                .bind(&prod_cods)
                .bind(&fileiras)
                .bind(&camadas_vec)
                .bind(&fixados)
                .bind(&obss)
                .bind(&oris)
                .bind(&emps)
                .execute(&mut **tx)
                .await?
                .rows_affected() as usize
            };

            sqlx::query(
                "UPDATE expedicao_alocacao_historico SET desfeito_em = NOW(), desfeito_por = $2 WHERE id = $1",
            )
            .bind(&hist_id)
            .bind(&autor_nome)
            .execute(&mut **tx)
            .await?;

            Ok(json!({
                "historicoId": hist_id,
                "estruturaId": est_c,
                "organizacaoDesfeita": hist_resumo,
                "removidas": removidas_agora,
                "restauradas": restauradas,
            }))
        })
    })
    .await?;

    if confirmar {
        registrar_auditoria(
            pool,
            ctx,
            "desfazer_organizacao_expedicao",
            "expedicao_estrutura",
            &estrutura_id,
            &format!(
                "Organização anterior restaurada: {} alocações restauradas",
                r.resultado["restauradas"].as_u64().unwrap_or(0)
            ),
            None,
            Some(r.resultado.clone()),
        )
        .await;
    }

    Ok(r)
}

/// Central única de alertas operacionais (B5): vão sem estoque, vão fora da medição real com item,
/// caixa incompleta, produto sem caixa, caixa ERP não cadastrada, amarração não aplicada, OPs,
/// linhas sem estrutura, FEFO e altura não medida.
fn alerta_vao_fora_medicao_real(
    pos: &PosicaoComItens,
    est_nome: Option<String>,
) -> Option<AlertaAlocacaoItem> {
    if pos.itens.is_empty() || !eh_vao_fora_medicao_real(&pos.posicao) {
        return None;
    }
    let total_cx: i32 = pos.itens.iter().map(|it| it.total_caixas).sum();
    let resumo_itens = pos
        .itens
        .iter()
        .take(3)
        .map(|it| format!("{} ({} cx)", it.produto_codigo, it.total_caixas))
        .collect::<Vec<_>>()
        .join(", ");
    let sufixo_mais = if pos.itens.len() > 3 {
        format!(" +{} item(ns)", pos.itens.len() - 3)
    } else {
        String::new()
    };
    let unico = match pos.itens.as_slice() {
        [only] => Some(only),
        _ => None,
    };
    Some(AlertaAlocacaoItem {
        tipo: "vao_fora_medicao_real".into(),
        severidade: "aviso".into(),
        estrutura_id: Some(pos.posicao.estrutura_id.clone()),
        estrutura_nome: est_nome,
        posicao_id: Some(pos.posicao.id.clone()),
        posicao_codigo: Some(pos.posicao.codigo.clone()),
        produto_codigo: unico.map(|it| it.produto_codigo.clone()),
        produto_descricao: unico.map(|it| it.produto_descricao.clone()),
        lote: None,
        titulo: format!(
            "Vão {} fora da medição real com item alocado",
            pos.posicao.codigo
        ),
        detalhe: format!(
            "Andar {} · {} item(ns) ({} cx): {}{}",
            pos.posicao.andar,
            pos.itens.len(),
            total_cx,
            resumo_itens,
            sufixo_mais
        ),
        sugestao: Some(
            "Realocar os itens para vãos ativos dentro da medição real e desativar este vão."
                .into(),
        ),
    })
}

fn alerta_altura_nao_medida(
    pos: &PosicaoComItens,
    est_nome: Option<String>,
) -> Option<AlertaAlocacaoItem> {
    if !pos.posicao.ativo
        || pos.posicao.altura_medida
        || eh_vao_fora_medicao_real(&pos.posicao)
    {
        return None;
    }
    Some(AlertaAlocacaoItem {
        tipo: "altura_nao_medida".into(),
        severidade: "aviso".into(),
        estrutura_id: Some(pos.posicao.estrutura_id.clone()),
        estrutura_nome: est_nome,
        posicao_id: Some(pos.posicao.id.clone()),
        posicao_codigo: Some(pos.posicao.codigo.clone()),
        produto_codigo: None,
        produto_descricao: None,
        lote: None,
        titulo: format!(
            "Vão {} com altura estimada (não medida na trena)",
            pos.posicao.codigo
        ),
        detalhe: format!(
            "Altura cadastrada: {:.0} cm · Andar {}",
            pos.posicao.altura_cm, pos.posicao.andar
        ),
        sugestao: Some("Medir a altura livre com trena e marcar 'Medido na trena' no vão.".into()),
    })
}

pub async fn listar_alertas_alocacao(
    pool: &PgPool,
    q: &AlertasQuery,
) -> Result<AlertasAlocacaoResponse, ErroApi> {
    let ctx_painel = carregar_painel_interno(
        pool,
        &PainelQuery {
            estrutura_id: Some("TODAS".to_string()),
            janela_meses: Some(12),
            meta_meses: Some(2.0),
            usar_meta_linha: Some(true),
            incluir_inativos: Some(false),
        },
    )
    .await?;
    let painel = ctx_painel.painel;
    let tarefas_fefo = ctx_painel.tarefas_fefo;
    let ops_brutas = ctx_painel.ops_brutas;

    let filtro_est = str_trim(q.estrutura_id.as_deref()).filter(|s| !s.eq_ignore_ascii_case("TODAS"));
    let filtro_tipo = str_trim(q.tipo.as_deref());

    let est_nome_map: HashMap<&str, &str> = painel
        .estruturas
        .iter()
        .map(|e| (e.id.as_str(), e.nome.as_str()))
        .collect();
    let pos_est_map: HashMap<&str, &str> = painel
        .posicoes
        .iter()
        .map(|p| (p.posicao.id.as_str(), p.posicao.estrutura_id.as_str()))
        .collect();
    let prod_map: HashMap<&str, &ProdutoDimensao> = painel
        .produtos
        .iter()
        .map(|p| (p.codigo.as_str(), p))
        .collect();

    let mut itens: Vec<AlertaAlocacaoItem> = Vec::new();
    let mut vao_sem_estoque = 0usize;
    let mut caixa_incompleta = 0usize;
    let mut produto_sem_caixa = 0usize;
    let mut caixa_erp_nao_cadastrada = 0usize;
    let mut amarracao_nao_aplicada = 0usize;
    let mut op_sem_endereco = 0usize;
    let mut linha_sem_estrutura = 0usize;
    let mut op_falta_espaco = 0usize;
    let mut lote_fora_fefo = 0usize;
    let mut altura_nao_medida = 0usize;
    let mut vao_fora_medicao_real = 0usize;

    for pos in &painel.posicoes {
        if let Some(ref fe) = filtro_est {
            if &pos.posicao.estrutura_id != fe {
                continue;
            }
        }
        let est_nome = est_nome_map
            .get(pos.posicao.estrutura_id.as_str())
            .map(|s| (*s).to_string());

        if let Some(alerta) = alerta_vao_fora_medicao_real(pos, est_nome.clone()) {
            vao_fora_medicao_real += 1;
            itens.push(alerta);
        }

        if let Some(alerta) = alerta_altura_nao_medida(pos, est_nome.clone()) {
            altura_nao_medida += 1;
            itens.push(alerta);
        }

        for it in &pos.itens {
            if prod_map
                .get(it.produto_codigo.as_str())
                .is_some_and(|p| p.estoque_atual <= 0.0)
            {
                vao_sem_estoque += 1;
                let estoque_val = prod_map
                    .get(it.produto_codigo.as_str())
                    .map(|p| p.estoque_atual)
                    .unwrap_or(0.0);
                itens.push(AlertaAlocacaoItem {
                    tipo: "vao_sem_estoque".into(),
                    severidade: "aviso".into(),
                    estrutura_id: Some(pos.posicao.estrutura_id.clone()),
                    estrutura_nome: est_nome.clone(),
                    posicao_id: Some(pos.posicao.id.clone()),
                    posicao_codigo: Some(pos.posicao.codigo.clone()),
                    produto_codigo: Some(it.produto_codigo.clone()),
                    produto_descricao: Some(it.produto_descricao.clone()),
                    lote: None,
                    titulo: format!("{} ocupa {} com estoque {:.0}", it.produto_codigo, pos.posicao.codigo, estoque_val),
                    detalhe: format!("{} · {} cx alocadas no vão ({})", it.produto_descricao, it.total_caixas, pos.posicao.papel),
                    sugestao: Some("Liberar o vão ou conferir o saldo físico no ERP.".into()),
                });
            }

            if it.modo_pedido == "amarracao" && it.modo_aplicado != "amarracao" {
                amarracao_nao_aplicada += 1;
                itens.push(AlertaAlocacaoItem {
                    tipo: "amarracao_nao_aplicada".into(),
                    severidade: "aviso".into(),
                    estrutura_id: Some(pos.posicao.estrutura_id.clone()),
                    estrutura_nome: est_nome.clone(),
                    posicao_id: Some(pos.posicao.id.clone()),
                    posicao_codigo: Some(pos.posicao.codigo.clone()),
                    produto_codigo: Some(it.produto_codigo.clone()),
                    produto_descricao: Some(it.produto_descricao.clone()),
                    lote: None,
                    titulo: format!("Amarração não aplicada em {} ({})", pos.posicao.codigo, it.produto_codigo),
                    detalhe: it.motivo_aplicacao.clone(),
                    sugestao: Some("Conferir podeGirar da caixa, dimensões ou altura do vão.".into()),
                });
            }
        }
    }

    for cx in &painel.caixas {
        if cx.ativo && cx.cadastro_incompleto {
            caixa_incompleta += 1;
            itens.push(AlertaAlocacaoItem {
                tipo: "caixa_incompleta".into(),
                severidade: "aviso".into(),
                estrutura_id: None,
                estrutura_nome: None,
                posicao_id: None,
                posicao_codigo: None,
                produto_codigo: None,
                produto_descricao: None,
                lote: None,
                titulo: format!("Caixa {} ({}) com cadastro incompleto", cx.codigo, cx.nome),
                detalhe: format!("Pendente: {}", cx.campos_pendentes.join(", ")),
                sugestao: Some("Completar medidas, peso e insumo ERP na aba Caixas.".into()),
            });
        }
    }

    for p in &painel.produtos {
        if p.situacao_alocacao == "sem_caixa" && p.tipo != "apoio" {
            produto_sem_caixa += 1;
            itens.push(AlertaAlocacaoItem {
                tipo: "produto_sem_caixa".into(),
                severidade: if p.estoque_atual > 0.0 || p.op_pendente_lotes > 0 || p.op_pendente_unidades > 0 {
                    "critico"
                } else {
                    "aviso"
                }
                .into(),
                estrutura_id: None,
                estrutura_nome: None,
                posicao_id: None,
                posicao_codigo: None,
                produto_codigo: Some(p.codigo.clone()),
                produto_descricao: Some(p.descricao.clone()),
                lote: None,
                titulo: format!("{} — acabado/kit sem caixa vinculada", p.codigo),
                detalhe: format!(
                    "{} · curva {} · estoque {:.0} un",
                    p.descricao, p.curva_abc, p.estoque_atual
                ),
                sugestao: p
                    .sugestao_caixa_codigo
                    .as_ref()
                    .map(|cod| format!("Aplicar sugestão ERP ({cod}) na aba Caixas."))
                    .or_else(|| Some("Vincular uma caixa cadastrada na aba Caixas.".into())),
            });
        }
    }

    for ins in &painel.insumos_caixa_erp {
        if !ins.registrada_no_nexus {
            caixa_erp_nao_cadastrada += 1;
            itens.push(AlertaAlocacaoItem {
                tipo: "caixa_erp_nao_cadastrada".into(),
                severidade: "aviso".into(),
                estrutura_id: None,
                estrutura_nome: None,
                posicao_id: None,
                posicao_codigo: None,
                produto_codigo: Some(ins.ingredient_code.clone()),
                produto_descricao: Some(ins.description.clone()),
                lote: None,
                titulo: format!("Caixa ERP {} não cadastrada no Nexus", ins.ingredient_code),
                detalhe: format!(
                    "{} · vinculada a {} produto(s) no ERP",
                    ins.description, ins.qtd_produtos
                ),
                sugestao: Some("Cadastrar esta caixa na aba Caixas aproveitando as dimensões do ERP.".into()),
            });
        }
    }

    for op in &ops_brutas {
        let prod = prod_map.get(op.produto_codigo.as_str()).copied();
        let peso_unit = prod.and_then(|p| p.peso_unitario_kg);
        let un = op.unidades_fixas.unwrap_or_else(|| {
            calcular_unidades_op(
                op.quantidade_kg,
                op.prog_envase_un,
                peso_unit,
                op.envasado_parcial,
            )
        });
        let qtde_cx = prod.and_then(|p| p.qtde_cx_efetiva);
        let caixas_chegando = qtde_cx
            .filter(|&c| c > 0 && un > 0)
            .map(|c| ((un as f64) / (c as f64)).ceil() as i32)
            .unwrap_or(0);
        let estoque_caixas = prod.and_then(|p| p.estoque_caixas);
        let cap_alocada = prod.map(|p| p.total_caixas_alocadas_global).unwrap_or(0);
        let tem_end_global = prod.is_some_and(|p| !p.estruturas_alocadas.is_empty());
        let tem_estrut_lib = prod.map(|p| p.tem_estrutura_liberada).unwrap_or(false);

        let (situacao_espaco, deficit_caixas) = classificar_espaco_op(
            qtde_cx,
            estoque_caixas,
            caixas_chegando,
            cap_alocada,
            tem_end_global,
        );
        if situacao_espaco == "sem_endereco" && tem_estrut_lib {
            op_sem_endereco += 1;
            itens.push(AlertaAlocacaoItem {
                tipo: "op_sem_endereco".into(),
                severidade: "critico".into(),
                estrutura_id: None,
                estrutura_nome: None,
                posicao_id: None,
                posicao_codigo: None,
                produto_codigo: Some(op.produto_codigo.clone()),
                produto_descricao: prod
                    .map(|p| p.descricao.clone())
                    .or_else(|| Some(op.produto_descricao.clone())),
                lote: Some(op.lote_number.clone()),
                titulo: format!("OP #{} ({}) sem endereço na expedição", op.lote_number, op.produto_codigo),
                detalhe: format!("Etapa: {} · {} cx chegando", op.etapa, caixas_chegando),
                sugestao: Some("Reservar ou alocar um vão na prateleira liberada para esta linha.".into()),
            });
        } else if situacao_espaco == "falta_espaco" {
            op_falta_espaco += 1;
            itens.push(AlertaAlocacaoItem {
                tipo: "op_falta_espaco".into(),
                severidade: "aviso".into(),
                estrutura_id: prod.and_then(|p| p.estruturas_alocadas.first().cloned()),
                estrutura_nome: prod
                    .and_then(|p| p.estruturas_alocadas.first())
                    .and_then(|id| est_nome_map.get(id.as_str()).map(|s| (*s).to_string())),
                posicao_id: None,
                posicao_codigo: None,
                produto_codigo: Some(op.produto_codigo.clone()),
                produto_descricao: prod
                    .map(|p| p.descricao.clone())
                    .or_else(|| Some(op.produto_descricao.clone())),
                lote: Some(op.lote_number.clone()),
                titulo: format!("OP #{} ({}) excede capacidade em {} cx", op.lote_number, op.produto_codigo, deficit_caixas),
                detalhe: format!(
                    "Etapa: {} · chegando {} cx · capacidade alocada {} cx",
                    op.etapa, caixas_chegando, cap_alocada
                ),
                sugestao: Some("Expandir Pulmão ou destinar vão adicional para o produto.".into()),
            });
        }
    }

    for l in &painel.resumo.linhas_sem_estrutura {
        linha_sem_estrutura += 1;
        itens.push(AlertaAlocacaoItem {
            tipo: "linha_sem_estrutura".into(),
            severidade: if l.ops_chegando_count > 0 { "critico" } else { "aviso" }.into(),
            estrutura_id: None,
            estrutura_nome: None,
            posicao_id: None,
            posicao_codigo: None,
            produto_codigo: None,
            produto_descricao: None,
            lote: None,
            titulo: format!("Linha {} ({}) sem prateleira liberada", l.linha_prefix, l.nome_linha),
            detalhe: format!(
                "{} SKUs ativos afetados, {} OPs chegando (ex.: {})",
                l.produtos_ativos_count,
                l.ops_chegando_count,
                l.exemplos_produtos.join(", ")
            ),
            sugestao: Some("Liberar esta linha nas configurações de uma prateleira na aba Galpões.".into()),
        });
    }

    for tar in &tarefas_fefo {
        if tar.tipo == "violacao_fefo" {
            let est_orig = pos_est_map.get(tar.origem_posicao_id.as_str()).copied();
            let est_dest = pos_est_map.get(tar.destino_posicao_id.as_str()).copied();
            if let Some(ref fe) = filtro_est {
                if est_orig != Some(fe.as_str()) && est_dest != Some(fe.as_str()) {
                    continue;
                }
            }
            lote_fora_fefo += 1;
            itens.push(AlertaAlocacaoItem {
                tipo: "lote_fora_fefo".into(),
                severidade: "critico".into(),
                estrutura_id: est_orig.map(str::to_string),
                estrutura_nome: est_orig
                    .and_then(|eid| est_nome_map.get(eid).map(|s| (*s).to_string())),
                posicao_id: Some(tar.origem_posicao_id.clone()),
                posicao_codigo: Some(tar.origem_posicao_codigo.clone()),
                produto_codigo: Some(tar.produto_codigo.clone()),
                produto_descricao: Some(tar.produto_descricao.clone()),
                lote: Some(tar.lote.clone()),
                titulo: format!("Violação FEFO: {} lote #{}", tar.produto_codigo, tar.lote),
                detalhe: tar.motivo.clone(),
                sugestao: Some(format!("Antecipar reposição para o Picking {}", tar.destino_posicao_codigo)),
            });
        }
    }

    let total = vao_sem_estoque
        + caixa_incompleta
        + produto_sem_caixa
        + caixa_erp_nao_cadastrada
        + amarracao_nao_aplicada
        + op_sem_endereco
        + linha_sem_estrutura
        + op_falta_espaco
        + lote_fora_fefo
        + altura_nao_medida
        + vao_fora_medicao_real;

    if let Some(ref ft) = filtro_tipo {
        itens.retain(|a| a.tipo == *ft);
    }

    Ok(AlertasAlocacaoResponse {
        estrutura_filtro_id: filtro_est,
        resumo: AlertasAlocacaoResumo {
            total,
            vao_sem_estoque,
            caixa_incompleta,
            produto_sem_caixa,
            caixa_erp_nao_cadastrada,
            amarracao_nao_aplicada,
            op_sem_endereco,
            linha_sem_estrutura,
            op_falta_espaco,
            lote_fora_fefo,
            altura_nao_medida,
            vao_fora_medicao_real,
        },
        itens,
    })
}

pub fn resposta_json(r: RespostaAcao<Value>) -> Value {
    corpo_acao(&r)
}

#[cfg(test)]
mod e7_db_tests {
    use super::*;
    use crate::modules::geral::auth::models::{AuthContext, NivelAcesso, Origem};

    fn ctx_supervisor_e7() -> AuthContext {
        AuthContext {
            operator_id: "op_sup_e7".into(),
            display_name: "Supervisor E7".into(),
            role: NivelAcesso::Supervisor,
            modules: vec!["expedicao_alocacao".into(), "expedicao_ecommerce".into()],
            permissions: std::collections::HashMap::new(),
            origem: Origem::Tela,
        }
    }

    #[tokio::test]
    #[ignore = "requer PostgreSQL de teste (NEXUS_TEST_DATABASE_URL)"]
    async fn e7_le_cadastros_base_produtos_items_e_clientes_unificados() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .unwrap_or_else(|_| "postgres://postgres:postgres@127.0.0.1:5433/natumhub_e7_test".into());
        let pool = PgPool::connect(&url).await.expect("conectar postgres de teste");
        let ctx = ctx_supervisor_e7();

        // 1) Seed base: produto acabado coloracao com peso_bruto_kg, produto apoio, item caixa 9.04 com dimensões/tara e cliente atacadista
        sqlx::query(
            "INSERT INTO config_linhas (linha_prefix, nome_linha, visivel, estoque_ideal_mult, atendimento)
             VALUES ('1', 'Natum E7', 1, 2.0, 'estoque')
             ON CONFLICT (linha_prefix) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix, tipo, familia, peso_bruto_kg, qtde_cx)
             VALUES
               ('E7.COL.001', 'Coloracao E7 Unificada', '1', 'acabado', 'coloracao', 0.12, 24),
               ('E7.APO.001', 'Catalogo Especial E7', '1', 'apoio', NULL, NULL, 10)
             ON CONFLICT (codigo) DO UPDATE SET
               tipo = EXCLUDED.tipo,
               familia = EXCLUDED.familia,
               peso_bruto_kg = EXCLUDED.peso_bruto_kg,
               qtde_cx = EXCLUDED.qtde_cx",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO items (code, description, unit, controla_estoque, largura_cm, altura_cm, comprimento_cm, peso_tara_kg, pode_girar, origem)
             VALUES ('9.04.E701', 'CAIXA E7 TESTE', 'UN', TRUE, 21.5, 25.0, 31.0, 0.35, TRUE, 'nexus')
             ON CONFLICT (code) DO UPDATE SET
               largura_cm = EXCLUDED.largura_cm,
               altura_cm = EXCLUDED.altura_cm,
               comprimento_cm = EXCLUDED.comprimento_cm,
               peso_tara_kg = EXCLUDED.peso_tara_kg,
               pode_girar = EXCLUDED.pode_girar",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO expedicao_caixas (id, codigo, nome, altura_cm, comprimento_cm, largura_cm, empilhamento_max, insumo_erp_codigo, pode_girar, ativo)
             VALUES ('cx_e7_01', 'E7', 'Caixa E7', 10.0, 10.0, 10.0, 4, '9.04.E701', TRUE, TRUE)
             ON CONFLICT (id) DO UPDATE SET
               insumo_erp_codigo = EXCLUDED.insumo_erp_codigo,
               pode_girar = TRUE,
               ativo = TRUE",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO expedicao_produto_caixa (produto_codigo, caixa_id, updated_at)
             VALUES ('E7.COL.001', 'cx_e7_01', NOW())
             ON CONFLICT (produto_codigo) DO UPDATE SET caixa_id = 'cx_e7_01'",
        )
        .execute(&pool)
        .await
        .unwrap();

        // Cliente ERP promovido para atacadista em `clientes`
        sqlx::query(
            "INSERT INTO clientes (codigo, nome, nome_fantasia, perfil, ativo, origem)
             VALUES ('9901', 'Distribuidora E7 LTDA', 'DISTRIBUIDORA E7', 'padrao', TRUE, 'erp')
             ON CONFLICT (codigo) DO UPDATE SET perfil = 'padrao', ativo = TRUE",
        )
        .execute(&pool)
        .await
        .unwrap();

        let _ = criar_atacadista(
            &pool,
            &ctx,
            AtacadistaInput {
                nome_exibicao: "Distribuidora E7 LTDA".into(),
                termo_busca: "DISTRIBUIDORA E7".into(),
                cliente_codigo: Some(9901),
                ativo: Some(true),
            },
            true,
        )
        .await
        .expect("vincular cliente como atacadista");

        sqlx::query(
            "INSERT INTO sales_orders (n_pedido, d_pedido, n_codigo, c_nome, c_status)
             VALUES (990101, to_char(CURRENT_DATE, 'YYYY-MM-DD'), 9901, 'DISTRIBUIDORA E7 LTDA', 'FE')
             ON CONFLICT (n_pedido, d_pedido) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "DELETE FROM sales_order_items WHERE n_pedido = 990101 AND c_cod_prod = 'E7.COL.001'",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO sales_order_items (n_pedido, d_pedido, c_cod_prod, n_qtde, n_qtde_fat)
             VALUES (990101, to_char(CURRENT_DATE, 'YYYY-MM-DD'), 'E7.COL.001', 48, 48)",
        )
        .execute(&pool)
        .await
        .unwrap();

        let painel = carregar_painel(
            &pool,
            &PainelQuery {
                estrutura_id: None,
                janela_meses: None,
                meta_meses: None,
                usar_meta_linha: None,
                incluir_inativos: None,
            },
        )
        .await
        .expect("carregar painel E7");

        // Verifica que Caixa E7 leu largura/altura/comprimento/pesoTaraKg/podeGirar direto de `items`
        let cx = painel.caixas.iter().find(|c| c.id == "cx_e7_01").expect("cx_e7_01 presente");
        assert!((cx.largura_cm - 21.5).abs() < 1e-6);
        assert!((cx.altura_cm - 25.0).abs() < 1e-6);
        assert!((cx.comprimento_cm - 31.0).abs() < 1e-6);
        assert_eq!(cx.peso_tara_kg, Some(0.35));
        assert!(cx.pode_girar);

        // Verifica produto coloracao lido de `produtos` (familia + peso_bruto_kg) + demanda atacado de `clientes`
        let p_col = painel.produtos.iter().find(|p| p.codigo == "E7.COL.001").expect("E7.COL.001 presente");
        assert_eq!(p_col.familia.as_deref(), Some("coloracao"));
        assert!(p_col.eh_coloracao);
        assert_eq!(p_col.grupo_alocacao, "coloracao");
        assert_eq!(p_col.peso_unitario_kg, Some(0.12));
        // 24 * 0.12 + tara 0.35 = 3.23 kg
        assert_eq!(p_col.peso_caixa_estimado_kg, Some(3.23));
        assert!((p_col.vendas_atacado - 48.0).abs() < 1e-6);

        // Verifica produto apoio excluído pela coluna `produtos.tipo = 'apoio'` mesmo sem palavra da lista antiga
        let p_apo = painel.produtos.iter().find(|p| p.codigo == "E7.APO.001").expect("E7.APO.001 presente");
        assert_eq!(p_apo.tipo, "apoio");
        assert!(!p_apo.incluir_abc_efetivo);

        // Remover atacadista em cliente ERP apenas volta para 'padrao' sem deletar cliente
        excluir_atacadista(&pool, &ctx, "9901", Some("Teste E7 desvinculo atacado"), true)
            .await
            .expect("desvincular atacadista");
        let perfil_depois: String = sqlx::query_scalar("SELECT perfil FROM clientes WHERE codigo = '9901'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(perfil_depois, "padrao");

        // Cleanup dados de teste E7
        let _ = sqlx::query("DELETE FROM sales_order_items WHERE n_pedido = 990101").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM sales_orders WHERE n_pedido = 990101").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM expedicao_produto_caixa WHERE produto_codigo IN ('E7.COL.001', 'E7.APO.001')").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM expedicao_caixas WHERE id = 'cx_e7_01'").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM items WHERE code = '9.04.E701'").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo IN ('E7.COL.001', 'E7.APO.001')").execute(&pool).await;
        let _ = sqlx::query("DELETE FROM clientes WHERE codigo = '9901'").execute(&pool).await;
    }
}

#[cfg(test)]
mod validacao_numerica_tests {
    use super::*;
    use crate::modules::geral::auth::models::{AuthContext, NivelAcesso, Origem};

    fn ctx_teste() -> AuthContext {
        AuthContext {
            operator_id: "op_test".into(),
            display_name: "Teste".into(),
            role: NivelAcesso::Supervisor,
            modules: vec!["expedicao_alocacao".into()],
            permissions: std::collections::HashMap::new(),
            origem: Origem::Tela,
        }
    }

    fn estrutura_input_base() -> EstruturaInput {
        EstruturaInput {
            nome: "Estante Teste".into(),
            descricao: None,
            galpao: None,
            zona: None,
            linhas_permitidas: None,
            estrado_largura_cm: Some(100.0),
            estrado_comprimento_cm: Some(120.0),
            folga_largura_palete_cm: Some(5.0),
            picking_min_caixas: None,
            teto_caixas_sku: None,
            ordem: None,
            ativo: None,
        }
    }

    #[test]
    fn helpers_finitos_rejeitam_nan_e_infinito() {
        assert!(pos_finito(1.0));
        assert!(!pos_finito(0.0));
        assert!(!pos_finito(-1.0));
        assert!(!pos_finito(f64::NAN));
        assert!(!pos_finito(f64::INFINITY));

        assert!(nao_neg_finito(0.0));
        assert!(nao_neg_finito(5.0));
        assert!(!nao_neg_finito(-0.1));
        assert!(!nao_neg_finito(f64::NAN));
        assert!(!nao_neg_finito(f64::NEG_INFINITY));
    }

    #[tokio::test]
    async fn rejeita_nan_em_estrutura_grade_e_posicao() {
        let pool = PgPool::connect_lazy("postgres://x:x@127.0.0.1:1/x").unwrap();
        let ctx = ctx_teste();

        let mut est_larg_nan = estrutura_input_base();
        est_larg_nan.estrado_largura_cm = Some(f64::NAN);
        assert!(criar_estrutura(&pool, &ctx, est_larg_nan, false).await.is_err());

        let mut est_folga_nan = estrutura_input_base();
        est_folga_nan.folga_largura_palete_cm = Some(f64::NAN);
        assert!(atualizar_estrutura(&pool, &ctx, "est_1", est_folga_nan, false)
            .await
            .is_err());

        let grade_nan = GerarGradeInput {
            colunas: vec!["A".into()],
            andares: vec![AndarConfigInput {
                andar: 1,
                altura_cm: f64::NAN,
                papel: "picking".into(),
                lados: Some(1),
                altura_medida: None,
                linhas_permitidas: None,
            }],
            largura_cm: None,
            comprimento_cm: None,
            substituir_nao_fixadas: None,
        };
        assert!(gerar_grade_estrutura(&pool, &ctx, "est_1", grade_nan, false)
            .await
            .is_err());

        let pos_nan = PosicaoUpdateInput {
            altura_cm: Some(f64::NAN),
            largura_cm: None,
            comprimento_cm: None,
            papel: None,
            altura_medida: None,
            ativo: None,
            observacoes: None,
            aplicar_ao_andar: None,
            tipo_ocupacao: None,
            ocupacao_manual_pct: None,
            etiqueta_livre: None,
            reserva_motivo: None,
            reserva_ate: None,
            compartilhado_fracionado: None,
            linhas_permitidas: None,
        };
        assert!(atualizar_posicao(&pool, &ctx, "pos_1", pos_nan, false)
            .await
            .is_err());

        let pos_data_invalida = PosicaoUpdateInput {
            altura_cm: None,
            largura_cm: None,
            comprimento_cm: None,
            papel: None,
            altura_medida: None,
            ativo: None,
            observacoes: None,
            aplicar_ao_andar: None,
            tipo_ocupacao: None,
            ocupacao_manual_pct: None,
            etiqueta_livre: None,
            reserva_motivo: None,
            reserva_ate: Some("31/12/2026".into()),
            compartilhado_fracionado: None,
            linhas_permitidas: None,
        };
        assert!(atualizar_posicao(&pool, &ctx, "pos_1", pos_data_invalida, false)
            .await
            .is_err());
    }

    #[test]
    fn validar_reserva_ate_aceita_iso_e_rejeita_formato_invalido() {
        assert_eq!(validar_reserva_ate(None).unwrap(), None);
        assert_eq!(validar_reserva_ate(Some("   ")).unwrap(), None);
        assert_eq!(
            validar_reserva_ate(Some("2026-12-31")).unwrap(),
            Some("2026-12-31".into())
        );
        assert_eq!(
            validar_reserva_ate(Some("2026-12-31T23:59:59Z")).unwrap(),
            Some("2026-12-31".into())
        );
        assert!(validar_reserva_ate(Some("31/12/2026")).is_err());
        assert!(validar_reserva_ate(Some("2026-02-30")).is_err());
        assert!(validar_reserva_ate(Some("amanhã")).is_err());
        assert!(validar_reserva_ate(Some("áááááááááá")).is_err());
    }

    #[test]
    fn parse_e_formatacao_data_erp_sao_seguros_para_utf8() {
        assert_eq!(parse_data_erp_opt(None), None);
        assert_eq!(parse_data_erp_opt(Some("   ")), None);
        assert_eq!(parse_data_erp_opt(Some("2026-12")), None);
        assert_eq!(
            parse_data_erp_opt(Some(" 2026-12-31 ")),
            NaiveDate::from_ymd_opt(2026, 12, 31)
        );
        assert_eq!(
            parse_data_erp_opt(Some("2026-12-31T23:59:59Z")),
            NaiveDate::from_ymd_opt(2026, 12, 31)
        );
        assert_eq!(parse_data_erp_opt(Some("2026-01-1á")), None);
        assert_eq!(parse_data_erp_opt(Some("áááááááááá")), None);

        assert_eq!(
            formatar_data_erp_br_opt(Some("2026-12-31")),
            Some("31/12/2026".into())
        );
        assert_eq!(
            formatar_data_erp_br_opt(Some("2026-12-31T10:20:30")),
            Some("31/12/2026".into())
        );
        assert_eq!(formatar_data_erp_br_opt(Some("2026-01-1á")), None);
    }

    #[test]
    fn normalizar_estrutura_aplica_defaults_de_zona_galpao_e_ordem() {
        let mut inp = estrutura_input_base();
        inp.zona = Some("afastado".into());
        inp.linhas_permitidas = Some(vec![" 1.2 ".into(), "1.2".into(), "".into()]);
        let est = validar_e_normalizar_estrutura(inp, 10).unwrap();
        assert_eq!(est.zona, "afastado");
        assert_eq!(est.galpao, "Galpão 2 (Área Secundária)");
        assert_eq!(est.linhas_permitidas, vec!["1.2".to_string()]);
        assert_eq!(est.ordem, 10);

        let mut inp2 = estrutura_input_base();
        inp2.galpao = Some("  Galpão Custom  ".into());
        let est2 = validar_e_normalizar_estrutura(inp2, 1).unwrap();
        assert_eq!(est2.zona, "nobre");
        assert_eq!(est2.galpao, "Galpão Custom");
        assert_eq!(est2.ordem, 1);
    }

    #[test]
    fn alerta_vao_fora_medicao_real_detecta_apenas_vaos_com_itens() {
        let base_pos = Posicao {
            id: "estante_principal:A11".into(),
            estrutura_id: "estante_principal".into(),
            codigo: "A11".into(),
            coluna: "A".into(),
            coluna_ordem: 1,
            nivel: 11,
            andar: 6,
            lado: 1,
            papel: "pulmao".into(),
            largura_cm: 100.0,
            comprimento_cm: 120.0,
            altura_cm: 74.0,
            ativo: true,
            observacoes: Some("ATENÇÃO: fora da medição real — realocar itens antes de desativar.".into()),
            tipo_ocupacao: "padrao".into(),
            ocupacao_manual_pct: None,
            etiqueta_livre: None,
            reserva_motivo: None,
            reserva_ate: None,
            compartilhado_fracionado: false,
            altura_medida: false,
            linhas_permitidas: vec![],
        };
        let base_item = AlocacaoItemView {
            id: "al_1".into(),
            posicao_id: "estante_principal:A11".into(),
            posicao_codigo: "A11".into(),
            estrutura_id: "estante_principal".into(),
            papel: "pulmao".into(),
            andar: 6,
            nivel: 11,
            produto_codigo: "2.13.023".into(),
            produto_descricao: "MASCARA TESTE".into(),
            linha_prefix: "2.13".into(),
            nome_linha: "Hair".into(),
            fileiras_largura: 2,
            camadas_altura: 3,
            fixado: false,
            observacoes: None,
            caixa_id: None,
            caixa_codigo: None,
            caixa_altura_cm: None,
            caixa_comprimento_cm: None,
            caixa_largura_cm: None,
            caixas_comprimento: 4,
            max_camadas: 3,
            total_caixas: 24,
            qtde_cx: Some(12),
            total_unidades: 288,
            largura_ocupada_cm: 40.0,
            altura_ocupada_cm: 60.0,
            altura_vao_cm: 74.0,
            estouro_altura: false,
            cobertura_meses: None,
            peso_estimado_kg: None,
            orientacao_modo: "auto".into(),
            orientacao_efetiva: "normal".into(),
            modo_pedido: "normal".into(),
            modo_aplicado: "normal".into(),
            motivo_aplicacao: String::new(),
            estabilidade_status: "ok".into(),
            empilhado_sobre: None,
            z_base_cm: 0.0,
            volume_ocupado_m3: 0.0,
            amarrado: false,
            apoio_pct: None,
            alerta_estabilidade: None,
        };
        let make_pos = |obs: Option<&str>, itens: Vec<AlocacaoItemView>| PosicaoComItens {
            posicao: Posicao {
                observacoes: obs.map(str::to_string),
                ..base_pos.clone()
            },
            itens,
            lotes: vec![],
            largura_ocupada_cm: 40.0,
            largura_livre_cm: 60.0,
            ocupacao_pct: 40.0,
            tem_estouro: false,
            total_caixas: 24,
            total_unidades: 288,
            peso_carga_kg: 0.0,
            peso_total_com_palete_kg: 0.0,
            cota_base_cm: 0.0,
            acesso_equipamento: "empilhadeira".into(),
            volume_vao_m3: 0.88,
            volume_ocupado_m3: 0.0,
            cubagem_pct: 0.0,
            area_ocupada_pct: 0.0,
            estabilidade_status: "ok".into(),
            estabilidade_resumo: String::new(),
        };

        // Vão vazio mesmo com observação não gera alerta
        assert!(alerta_vao_fora_medicao_real(
            &make_pos(Some("Desativada: fora da medição real"), vec![]),
            Some("P1".into())
        )
        .is_none());

        // Vão com item sem observação não gera alerta
        assert!(alerta_vao_fora_medicao_real(&make_pos(None, vec![base_item.clone()]), None).is_none());

        // Vão com item e observação gera alerta claro
        let alerta = alerta_vao_fora_medicao_real(
            &make_pos(
                Some("ATENÇÃO: fora da medição real — realocar itens antes de desativar."),
                vec![base_item.clone()],
            ),
            Some("Prateleira 1".into()),
        )
        .expect("deve emitir alerta para vao fora da medicao com item");
        assert_eq!(alerta.tipo, "vao_fora_medicao_real");
        assert_eq!(alerta.posicao_codigo.as_deref(), Some("A11"));
        assert_eq!(alerta.produto_codigo.as_deref(), Some("2.13.023"));
        assert!(alerta.detalhe.contains("2.13.023 (24 cx)"));

        // Vão com múltiplos itens não preenche produto_codigo único
        let mut segundo_item = base_item.clone();
        segundo_item.produto_codigo = "2.13.024".into();
        let alerta_multi = alerta_vao_fora_medicao_real(
            &make_pos(Some("fora da medição real"), vec![base_item.clone(), segundo_item]),
            Some("Prateleira 1".into()),
        )
        .expect("deve emitir alerta para vao com multiplos itens");
        assert_eq!(alerta_multi.produto_codigo, None);
        assert_eq!(alerta_multi.produto_descricao, None);
    }

    #[test]
    fn loop27_vao_fora_medicao_real_nao_gera_altura_nao_medida_nem_infla_metricas() {
        let pos_real_medida = Posicao {
            id: "est_l27:A1".into(),
            estrutura_id: "est_l27".into(),
            codigo: "A1".into(),
            coluna: "A".into(),
            coluna_ordem: 1,
            nivel: 1,
            andar: 1,
            lado: 1,
            papel: "picking".into(),
            largura_cm: 100.0,
            comprimento_cm: 120.0,
            altura_cm: 74.0,
            ativo: true,
            observacoes: None,
            tipo_ocupacao: "padrao".into(),
            ocupacao_manual_pct: None,
            etiqueta_livre: None,
            reserva_motivo: None,
            reserva_ate: None,
            compartilhado_fracionado: false,
            altura_medida: true,
            linhas_permitidas: vec![],
        };
        let pos_real_nao_medida = Posicao {
            id: "est_l27:A2".into(),
            codigo: "A2".into(),
            nivel: 2,
            andar: 2,
            altura_medida: false,
            ..pos_real_medida.clone()
        };
        let pos_fora_com_item = Posicao {
            id: "est_l27:A11".into(),
            codigo: "A11".into(),
            nivel: 11,
            andar: 6,
            papel: "pulmao".into(),
            ativo: true,
            altura_medida: false,
            observacoes: Some("ATENÇÃO: fora da medição real — realocar itens antes de desativar.".into()),
            ..pos_real_medida.clone()
        };
        let pos_fora_vazio_ativo = Posicao {
            id: "est_l27:G1".into(),
            codigo: "G1".into(),
            coluna: "G".into(),
            coluna_ordem: 7,
            nivel: 1,
            andar: 1,
            ativo: true,
            altura_medida: false,
            observacoes: Some("FORA DA MEDICAO REAL".into()),
            ..pos_real_medida.clone()
        };

        let item_fora = AlocacaoItemView {
            id: "al_l27".into(),
            posicao_id: pos_fora_com_item.id.clone(),
            posicao_codigo: pos_fora_com_item.codigo.clone(),
            estrutura_id: "est_l27".into(),
            papel: "pulmao".into(),
            andar: 6,
            nivel: 11,
            produto_codigo: "2.13.023".into(),
            produto_descricao: "MASCARA TESTE".into(),
            linha_prefix: "2.13".into(),
            nome_linha: "Hair".into(),
            fileiras_largura: 2,
            camadas_altura: 3,
            fixado: false,
            observacoes: None,
            caixa_id: None,
            caixa_codigo: None,
            caixa_altura_cm: None,
            caixa_comprimento_cm: None,
            caixa_largura_cm: None,
            caixas_comprimento: 4,
            max_camadas: 3,
            total_caixas: 24,
            qtde_cx: Some(12),
            total_unidades: 288,
            largura_ocupada_cm: 80.0,
            altura_ocupada_cm: 60.0,
            altura_vao_cm: 74.0,
            estouro_altura: false,
            cobertura_meses: None,
            peso_estimado_kg: None,
            orientacao_modo: "auto".into(),
            orientacao_efetiva: "normal".into(),
            modo_pedido: "normal".into(),
            modo_aplicado: "normal".into(),
            motivo_aplicacao: String::new(),
            estabilidade_status: "ok".into(),
            empilhado_sobre: None,
            z_base_cm: 0.0,
            volume_ocupado_m3: 0.0,
            amarrado: false,
            apoio_pct: None,
            alerta_estabilidade: None,
        };

        let make_pos_ci = |pos: Posicao, itens: Vec<AlocacaoItemView>| PosicaoComItens {
            posicao: pos,
            itens,
            lotes: vec![],
            largura_ocupada_cm: 0.0,
            largura_livre_cm: 100.0,
            ocupacao_pct: 0.0,
            tem_estouro: false,
            total_caixas: 0,
            total_unidades: 0,
            peso_carga_kg: 0.0,
            peso_total_com_palete_kg: 0.0,
            cota_base_cm: 0.0,
            acesso_equipamento: "manual".into(),
            volume_vao_m3: 0.88,
            volume_ocupado_m3: 0.0,
            cubagem_pct: 0.0,
            area_ocupada_pct: 0.0,
            estabilidade_status: "ok".into(),
            estabilidade_resumo: String::new(),
        };

        // 1) Alerta altura_nao_medida NÃO é emitido para vão fora da medição real (vazio ou com item)
        assert!(alerta_altura_nao_medida(&make_pos_ci(pos_fora_vazio_ativo.clone(), vec![]), None).is_none());
        let pos_ci_fora_item = make_pos_ci(pos_fora_com_item.clone(), vec![item_fora.clone()]);
        assert!(alerta_altura_nao_medida(&pos_ci_fora_item, Some("P1".into())).is_none());
        assert!(alerta_vao_fora_medicao_real(&pos_ci_fora_item, Some("P1".into())).is_some());

        // Já um vão real ativo sem medição de altura continua emitindo altura_nao_medida
        let alerta_real = alerta_altura_nao_medida(
            &make_pos_ci(pos_real_nao_medida.clone(), vec![]),
            Some("P1".into()),
        )
        .expect("vao real sem medicao deve gerar alerta altura_nao_medida");
        assert_eq!(alerta_real.tipo, "altura_nao_medida");
        assert_eq!(alerta_real.posicao_codigo.as_deref(), Some("A2"));

        // 2) montar_estruturas_com_ocupacao exclui vãos fora da medição real de todas as métricas
        let est_row = EstruturaBaseRow {
            id: "est_l27".into(),
            nome: "Prateleira 1".into(),
            descricao: None,
            galpao: "Galpão Principal".into(),
            zona: "nobre".into(),
            linhas_permitidas: vec![],
            estrado_largura_cm: 100.0,
            estrado_comprimento_cm: 120.0,
            folga_largura_palete_cm: 5.0,
            picking_min_caixas: 2,
            teto_caixas_sku: 400,
            ordem: 1,
            ativo: true,
        };
        let mut itens_map = HashMap::new();
        itens_map.insert(pos_fora_com_item.id.clone(), vec![item_fora]);

        let estruturas = montar_estruturas_com_ocupacao(
            vec![est_row],
            &[
                pos_real_medida,
                pos_real_nao_medida,
                pos_fora_com_item,
                pos_fora_vazio_ativo,
            ],
            &itens_map,
        );
        assert_eq!(estruturas.len(), 1);
        assert_eq!(estruturas[0].total_posicoes, 2);
        assert_eq!(estruturas[0].posicoes_ocupadas, 0);
        assert_eq!(estruturas[0].ocupacao_media_pct, 0.0);
        assert_eq!(estruturas[0].posicoes_altura_nao_medida, 1);
    }

    #[test]
    fn loop24_cx_132_1x2_amarracao_rebaixo_canonico_normal_sem_amarrar() {
        let pos = Posicao {
            id: "est_l24:A1".into(),
            estrutura_id: "est_l24".into(),
            codigo: "A1".into(),
            coluna: "A".into(),
            coluna_ordem: 1,
            nivel: 1,
            andar: 1,
            lado: 1,
            papel: "picking".into(),
            largura_cm: 100.0,
            comprimento_cm: 120.0,
            altura_cm: 74.1,
            ativo: true,
            observacoes: None,
            tipo_ocupacao: "padrao".into(),
            ocupacao_manual_pct: None,
            etiqueta_livre: None,
            reserva_motivo: None,
            reserva_ate: None,
            compartilhado_fracionado: false,
            altura_medida: true,
            linhas_permitidas: vec![],
        };
        let cx_132 = Caixa {
            id: "cx_132".into(),
            codigo: "CX132".into(),
            nome: "Caixa 132".into(),
            altura_cm: 17.6,
            comprimento_cm: 26.4,
            largura_cm: 26.4,
            empilhamento_max: 4,
            insumo_erp_codigo: None,
            pode_girar: true,
            peso_bruto_kg: None,
            peso_tara_kg: None,
            ativo: true,
            observacoes: None,
            cadastro_incompleto: false,
            campos_pendentes: vec![],
        };

        let g_salva = resolver_geometria_leitura(
            &pos,
            Some(&cx_132),
            1,
            2,
            Some(12),
            0.0,
            "amarracao",
            true,
            FOLGA_LARGURA_PALETE_PADRAO_CM,
        );
        assert_eq!(g_salva.modo_aplicado, "normal");
        assert!(!g_salva.amarrado);
        assert_eq!(g_salva.orientacao_efetiva, "normal");
        let motivo_salva_low = g_salva.motivo_aplicacao.to_lowercase();
        assert!(
            motivo_salva_low.contains("1 fileira") || motivo_salva_low.contains("quadrada"),
            "motivo inesperado: {}",
            g_salva.motivo_aplicacao
        );

        let g_leitura = resolver_geometria_leitura(
            &pos,
            Some(&cx_132),
            1,
            2,
            Some(12),
            0.0,
            &g_salva.modo_aplicado,
            true,
            FOLGA_LARGURA_PALETE_PADRAO_CM,
        );
        assert_eq!(g_leitura.modo_aplicado, "normal");
        assert!(!g_leitura.amarrado);
        assert_eq!(g_leitura.orientacao_efetiva, "normal");
        assert_eq!(g_leitura.total_caixas, g_salva.total_caixas);
        assert!(!g_leitura.motivo_aplicacao.trim().is_empty());
    }
}

#[cfg(test)]
mod loop7_batch_tests {
    use super::*;
    use crate::modules::geral::auth::models::{AuthContext, NivelAcesso, Origem};

    fn ctx_loop7() -> AuthContext {
        AuthContext {
            operator_id: "op_loop7".into(),
            display_name: "Operador Loop 7".into(),
            role: NivelAcesso::Supervisor,
            modules: vec!["expedicao_alocacao".into()],
            permissions: std::collections::HashMap::new(),
            origem: Origem::Tela,
        }
    }

    async fn setup_pool_loop7() -> PgPool {
        static MIGRATED: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
        let url = std::env::var("NEXUS_TEST_DATABASE_URL")
            .unwrap_or_else(|_| "postgres://postgres:postgres@127.0.0.1:5441/natumhub_loop7_test".into());
        let pool = PgPool::connect(&url)
            .await
            .expect("conectar postgres de teste loop 7");
        MIGRATED
            .get_or_init(|| async {
                crate::modules::geral::postgres_bootstrap::commands::run_schema_migrations(&pool)
                    .await
                    .expect("aplicar migracoes loop 7");
            })
            .await;
        pool
    }

    #[tokio::test]
    #[ignore = "requer PostgreSQL de teste (NEXUS_TEST_DATABASE_URL)"]
    async fn loop7_gerar_grade_estrutura_batch_upsert_e_substituir() {
        let pool = setup_pool_loop7().await;
        let ctx = ctx_loop7();
        let est_id = "est_l7_grade";

        sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_estruturas (id, nome, estrado_largura_cm, estrado_comprimento_cm, ordem, ativo) \
             VALUES ($1, 'Estrutura L7 Grade', 100.0, 120.0, 99, TRUE)",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();

        // Posição existente com id customizado e outra posição antiga que deve ser desativada.
        sqlx::query(
            "INSERT INTO expedicao_posicoes \
             (id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel, largura_cm, comprimento_cm, altura_cm, altura_medida, ativo) \
             VALUES \
               ('custom_l7_a1', $1, 'A1', 'A', 1, 1, 1, 1, 'picking', 100.0, 120.0, 50.0, FALSE, TRUE), \
               ('est_l7_grade:Z9', $1, 'Z9', 'Z', 9, 9, 5, 1, 'pulmao', 100.0, 120.0, 74.0, FALSE, TRUE)",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();

        // Inclui coluna duplicada 'A' e sobreposição de nível (andar 1 lados=2 -> níveis 1,2; andar 2 lados=1 -> nível 2)
        // para validar que a deduplicação antes do UNNEST evita erro de conflito duplo no mesmo comando.
        let grade_input = || GerarGradeInput {
            colunas: vec!["A".into(), "B".into(), "A".into()],
            andares: vec![
                AndarConfigInput {
                    andar: 1,
                    altura_cm: 80.0,
                    papel: "picking".into(),
                    lados: Some(2),
                    altura_medida: Some(true),
                    linhas_permitidas: None,
                },
                AndarConfigInput {
                    andar: 2,
                    altura_cm: 110.0,
                    papel: "pulmao".into(),
                    lados: Some(1),
                    altura_medida: None,
                    linhas_permitidas: None,
                },
            ],
            largura_cm: Some(105.0),
            comprimento_cm: Some(125.0),
            substituir_nao_fixadas: Some(true),
        };

        // Prévia não persiste
        let prev = gerar_grade_estrutura(&pool, &ctx, est_id, grade_input(), false)
            .await
            .expect("previa gerar_grade_estrutura");
        assert!(prev.previa);
        let z9_ativo_antes: bool = sqlx::query_scalar(
            "SELECT ativo FROM expedicao_posicoes WHERE id = 'est_l7_grade:Z9'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(z9_ativo_antes);

        // Confirmação persiste em lote
        let resp = gerar_grade_estrutura(&pool, &ctx, est_id, grade_input(), true)
            .await
            .expect("confirmar gerar_grade_estrutura");
        assert!(!resp.previa);
        assert_eq!(resp.resultado["criadas"], 3);
        assert_eq!(resp.resultado["atualizadas"], 1);
        assert_eq!(resp.resultado["desativadas"], 1);
        assert_eq!(resp.resultado["totalPosicoesGrade"], 4);

        let a1 = sqlx::query(
            "SELECT id, largura_cm, altura_cm, altura_medida, ativo FROM expedicao_posicoes WHERE estrutura_id = $1 AND codigo = 'A1'",
        )
        .bind(est_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(a1.get::<String, _>("id"), "custom_l7_a1");
        assert!((a1.get::<f64, _>("largura_cm") - 105.0).abs() < 1e-6);
        assert!((a1.get::<f64, _>("altura_cm") - 80.0).abs() < 1e-6);
        assert!(a1.get::<bool, _>("altura_medida"));
        assert!(a1.get::<bool, _>("ativo"));

        let a2 = sqlx::query(
            "SELECT papel, altura_cm, altura_medida FROM expedicao_posicoes WHERE estrutura_id = $1 AND codigo = 'A2'",
        )
        .bind(est_id)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(a2.get::<String, _>("papel"), "pulmao");
        assert!((a2.get::<f64, _>("altura_cm") - 110.0).abs() < 1e-6);
        assert!(!a2.get::<bool, _>("altura_medida"));

        let z9_ativo_depois: bool = sqlx::query_scalar(
            "SELECT ativo FROM expedicao_posicoes WHERE id = 'est_l7_grade:Z9'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(!z9_ativo_depois);

        let _ = sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await;
    }

    #[tokio::test]
    #[ignore = "requer PostgreSQL de teste (NEXUS_TEST_DATABASE_URL)"]
    async fn loop7_gravar_sugestao_tx_batch_conflitos_e_nulls() {
        let pool = setup_pool_loop7().await;
        let est_id = "est_l7_sug";

        sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_estruturas (id, nome, ordem, ativo) VALUES ($1, 'Est Sug L7', 98, TRUE)",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_posicoes (id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel) \
             VALUES ('l7_sug_p1', $1, 'A1', 'A', 1, 1, 1, 1, 'picking'), \
                    ('l7_sug_p2', $1, 'B1', 'B', 2, 1, 1, 1, 'picking')",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix) \
             VALUES ('L7.S1', 'Sug 1', '1'), ('L7.S2', 'Sug 2', '1'), ('L7.S3', 'Sug 3', '1') \
             ON CONFLICT (codigo) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO expedicao_alocacoes (id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, orientacao_modo) \
             VALUES ('aloc_fix_l7', 'l7_sug_p1', 'L7.S1', 1, 1, TRUE, 'normal'), \
                    ('aloc_rm_l7', 'l7_sug_p2', 'L7.S2', 1, 1, FALSE, 'normal')",
        )
        .execute(&pool)
        .await
        .unwrap();

        let mk_prop = |pos_id: &str, prod: &str, fil: i32, cam: i32, modo: &str, emp: Option<&str>| SugestaoProposta {
            produto_codigo: prod.into(),
            produto_descricao: prod.into(),
            curva_abc: "A".into(),
            linha_prefix: "1".into(),
            posicao_id: pos_id.into(),
            posicao_codigo: "A1".into(),
            papel: "picking".into(),
            acesso_equipamento: "manual".into(),
            motivo_escolha: "teste".into(),
            fileiras_largura: fil,
            caixas_comprimento: 1,
            camadas_altura: cam,
            total_caixas: fil * cam,
            total_unidades: 10,
            largura_ocupada_cm: 20.0,
            orientacao_modo: modo.into(),
            modo_pedido: modo.into(),
            modo_aplicado: modo.into(),
            motivo_aplicacao: "ok".into(),
            estabilidade_status: "ok".into(),
            apoio_pct: None,
            empilhado_sobre: emp.map(str::to_string),
            amarrado: false,
            volume_ocupado_m3: 0.1,
        };

        let propostas = vec![
            mk_prop("l7_sug_p1", "L7.S1", 2, 3, "amarracao", None),
            mk_prop("l7_sug_p1", "L7.S2", 1, 1, "normal", None),
            mk_prop("l7_sug_p1", "L7.S2", 4, 2, "rotacionado", None),
            mk_prop("l7_sug_p2", "L7.S3", 3, 2, "normal", Some("L7.S1")),
        ];

        let mut tx = pool.begin().await.unwrap();
        gravar_sugestao_tx(&mut *tx, est_id, true, true, &[])
            .await
            .expect("vazio nao falha");
        gravar_sugestao_tx(&mut *tx, est_id, true, true, &propostas)
            .await
            .expect("gravar_sugestao_tx em lote");
        tx.commit().await.unwrap();

        let rows = sqlx::query(
            "SELECT posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, orientacao_modo, empilhado_sobre \
             FROM expedicao_alocacoes WHERE posicao_id IN ('l7_sug_p1', 'l7_sug_p2') ORDER BY posicao_id, produto_codigo",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(rows.len(), 3);

        // Conflito com fixado=TRUE preserva fixado=TRUE e empilhado_sobre=NULL
        assert_eq!(rows[0].get::<String, _>("produto_codigo"), "L7.S1");
        assert_eq!(rows[0].get::<i32, _>("fileiras_largura"), 2);
        assert_eq!(rows[0].get::<i32, _>("camadas_altura"), 3);
        assert!(rows[0].get::<bool, _>("fixado"));
        assert_eq!(rows[0].get::<String, _>("orientacao_modo"), "amarracao");
        assert_eq!(rows[0].get::<Option<String>, _>("empilhado_sobre"), None);

        // Chave repetida nas propostas mantém última ocorrência (fileiras=4)
        assert_eq!(rows[1].get::<String, _>("produto_codigo"), "L7.S2");
        assert_eq!(rows[1].get::<i32, _>("fileiras_largura"), 4);
        assert_eq!(rows[1].get::<i32, _>("camadas_altura"), 2);
        assert_eq!(rows[1].get::<String, _>("orientacao_modo"), "rotacionado");

        // Empilhamento não-nulo preservado
        assert_eq!(rows[2].get::<String, _>("produto_codigo"), "L7.S3");
        assert_eq!(rows[2].get::<Option<String>, _>("empilhado_sobre"), Some("L7.S1".into()));

        let _ = sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo IN ('L7.S1', 'L7.S2', 'L7.S3')")
            .execute(&pool)
            .await;
    }

    #[tokio::test]
    #[ignore = "requer PostgreSQL de teste (NEXUS_TEST_DATABASE_URL)"]
    async fn loop7_edicoes_em_lote_e_desfazer_preservam_dados_e_nulls() {
        let pool = setup_pool_loop7().await;
        let ctx = ctx_loop7();
        let est_id = "est_l7_lotes";

        sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM expedicao_alocacao_historico WHERE estrutura_id = $1")
            .bind(est_id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query(
            "DELETE FROM expedicao_produto_caixa WHERE produto_codigo IN ('L7.B1', 'L7.B2', 'L7.B3')",
        )
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix) \
             VALUES ('L7.B1', 'Batch 1', '1'), ('L7.B2', 'Batch 2', '1'), ('L7.B3', 'Batch 3', '1') \
             ON CONFLICT (codigo) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_caixas (id, codigo, nome, altura_cm, comprimento_cm, largura_cm, empilhamento_max, ativo) \
             VALUES ('cx_l7_batch', 'CXL7', 'Caixa L7', 20.0, 30.0, 20.0, 4, TRUE) \
             ON CONFLICT (id) DO NOTHING",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_produto_caixa (produto_codigo, camadas_override, observacoes, updated_at) \
             VALUES ('L7.B1', 5, 'obs_preservada', NOW())",
        )
        .execute(&pool)
        .await
        .unwrap();

        // 1) vincular_produtos_caixa_lote: mistura update (preservando camadas_override/observacoes) e insert (com NULLs)
        let r_cx = vincular_produtos_caixa_lote(
            &pool,
            &ctx,
            ProdutoCaixaLoteInput {
                produto_codigos: vec![
                    "L7.B1".into(),
                    "L7.B2".into(),
                    "L7.B3".into(),
                    "L7.INEXISTENTE".into(),
                ],
                caixa_id: Some("cx_l7_batch".into()),
                limpar_caixa: false,
                qtde_cx_manual: Some(12),
                limpar_qtde_cx: false,
            },
            true,
        )
        .await
        .expect("vincular_produtos_caixa_lote");
        assert_eq!(r_cx.resultado["atualizadosCount"], 3);
        assert_eq!(r_cx.resultado["ignoradosCount"], 1);

        let b1 = sqlx::query(
            "SELECT caixa_id, qtde_cx_manual, camadas_override, observacoes FROM expedicao_produto_caixa WHERE produto_codigo = 'L7.B1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(b1.get::<Option<String>, _>("caixa_id"), Some("cx_l7_batch".into()));
        assert_eq!(b1.get::<Option<i32>, _>("qtde_cx_manual"), Some(12));
        assert_eq!(b1.get::<Option<i32>, _>("camadas_override"), Some(5));
        assert_eq!(b1.get::<Option<String>, _>("observacoes"), Some("obs_preservada".into()));

        // Limpar apenas caixa (NULL) mantendo qtde_cx_manual
        vincular_produtos_caixa_lote(
            &pool,
            &ctx,
            ProdutoCaixaLoteInput {
                produto_codigos: vec!["L7.B1".into(), "L7.B2".into()],
                caixa_id: None,
                limpar_caixa: true,
                qtde_cx_manual: None,
                limpar_qtde_cx: false,
            },
            true,
        )
        .await
        .expect("limpar caixa em lote");
        let b2_cx: Option<String> = sqlx::query_scalar(
            "SELECT caixa_id FROM expedicao_produto_caixa WHERE produto_codigo = 'L7.B2'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(b2_cx, None);

        // 2) atualizar_elegibilidade_abc_lote: Some(false) e depois None (NULL)
        let r_abc = atualizar_elegibilidade_abc_lote(
            &pool,
            &ctx,
            AbcElegibilidadeLoteInput {
                produto_codigos: vec!["L7.B1".into(), "L7.B2".into(), "L7.B3".into()],
                incluir_abc: Some(false),
            },
            true,
        )
        .await
        .expect("abc lote false");
        assert_eq!(r_abc.resultado["atualizadosCount"], 3);

        atualizar_elegibilidade_abc_lote(
            &pool,
            &ctx,
            AbcElegibilidadeLoteInput {
                produto_codigos: vec!["L7.B1".into(), "L7.B2".into()],
                incluir_abc: None,
            },
            true,
        )
        .await
        .expect("abc lote null");
        let abc_b1: Option<bool> = sqlx::query_scalar(
            "SELECT incluir_abc FROM expedicao_produto_caixa WHERE produto_codigo = 'L7.B1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        let abc_b3: Option<bool> = sqlx::query_scalar(
            "SELECT incluir_abc FROM expedicao_produto_caixa WHERE produto_codigo = 'L7.B3'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(abc_b1, None);
        assert_eq!(abc_b3, Some(false));

        // 3) importar_mapa_lote
        sqlx::query(
            "INSERT INTO expedicao_estruturas (id, nome, ordem, ativo) VALUES ($1, 'Est Lotes L7', 97, TRUE)",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_posicoes (id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel, altura_cm) \
             VALUES ('l7_imp_a1', $1, 'A1', 'A', 1, 1, 1, 1, 'picking', 80.0), \
                    ('l7_imp_b1', $1, 'B1', 'B', 2, 1, 1, 1, 'picking', 80.0)",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();

        let r_imp = importar_mapa_lote(
            &pool,
            &ctx,
            ImportarMapaLoteInput {
                estrutura_id: est_id.into(),
                substituir_estrutura: true,
                itens: vec![
                    ImportarMapaItemInput {
                        posicao_codigo: "A1".into(),
                        produto_codigo: "L7.B1".into(),
                        fileiras_largura: 2,
                        camadas_altura: Some(2),
                        fixado: true,
                    },
                    ImportarMapaItemInput {
                        posicao_codigo: "A1".into(),
                        produto_codigo: "L7.B1".into(),
                        fileiras_largura: 3,
                        camadas_altura: Some(3),
                        fixado: false,
                    },
                    ImportarMapaItemInput {
                        posicao_codigo: "B1".into(),
                        produto_codigo: "L7.B2".into(),
                        fileiras_largura: 1,
                        camadas_altura: Some(2),
                        fixado: false,
                    },
                    ImportarMapaItemInput {
                        posicao_codigo: "Z9".into(),
                        produto_codigo: "L7.B1".into(),
                        fileiras_largura: 1,
                        camadas_altura: None,
                        fixado: true,
                    },
                    ImportarMapaItemInput {
                        posicao_codigo: "B1".into(),
                        produto_codigo: "L7.NAO_EXISTE".into(),
                        fileiras_largura: 1,
                        camadas_altura: None,
                        fixado: true,
                    },
                ],
            },
            true,
        )
        .await
        .expect("importar_mapa_lote");
        assert_eq!(r_imp.resultado["validos"], 2);
        assert_eq!(r_imp.resultado["ignoradosPosicao"], 1);
        assert_eq!(r_imp.resultado["ignoradosProduto"], 1);

        let imp_a1 = sqlx::query(
            "SELECT fileiras_largura, camadas_altura, fixado, observacoes FROM expedicao_alocacoes WHERE posicao_id = 'l7_imp_a1' AND produto_codigo = 'L7.B1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(imp_a1.get::<i32, _>("fileiras_largura"), 5);
        assert_eq!(imp_a1.get::<i32, _>("camadas_altura"), 3);
        assert!(imp_a1.get::<bool, _>("fixado"));
        assert_eq!(imp_a1.get::<Option<String>, _>("observacoes"), Some("Importação planilha .xlsx".into()));

        // 4) desfazer_ultima_organizacao com NULLs e valores preenchidos
        let antes_json = json!([
            {
                "id": "aloc_undo_1",
                "posicaoId": "l7_imp_a1",
                "produtoCodigo": "L7.B1",
                "fileirasLargura": 2,
                "camadasAltura": 3,
                "fixado": true,
                "observacoes": "nota undo",
                "orientacaoModo": "amarracao",
                "empilhadoSobre": null
            },
            {
                "id": "aloc_undo_2",
                "posicaoId": "l7_imp_b1",
                "produtoCodigo": "L7.B3",
                "fileirasLargura": 1,
                "camadasAltura": 2,
                "fixado": false,
                "observacoes": null,
                "orientacaoModo": "rotacionado",
                "empilhadoSobre": "L7.B1"
            }
        ]);
        sqlx::query(
            "INSERT INTO expedicao_alocacao_historico \
             (id, estrutura_id, tipo_operacao, usuario_nome, antes, depois, resumo) \
             VALUES ('hist_l7_1', $1, 'organizar_sugestao', 'Operador Loop 7', $2, '[]'::jsonb, '{\"ok\":true}'::jsonb)",
        )
        .bind(est_id)
        .bind(&antes_json)
        .execute(&pool)
        .await
        .unwrap();

        let r_undo = desfazer_ultima_organizacao(
            &pool,
            &ctx,
            DesfazerOrganizacaoInput {
                estrutura_id: Some(est_id.into()),
                historico_id: None,
            },
            true,
        )
        .await
        .expect("desfazer_ultima_organizacao");
        assert_eq!(r_undo.resultado["removidas"], 2);
        assert_eq!(r_undo.resultado["restauradas"], 2);

        let restored = sqlx::query(
            "SELECT id, posicao_id, produto_codigo, fileiras_largura, camadas_altura, fixado, observacoes, orientacao_modo, empilhado_sobre \
             FROM expedicao_alocacoes WHERE posicao_id IN ('l7_imp_a1', 'l7_imp_b1') ORDER BY id",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(restored.len(), 2);
        assert_eq!(restored[0].get::<String, _>("id"), "aloc_undo_1");
        assert_eq!(restored[0].get::<Option<String>, _>("observacoes"), Some("nota undo".into()));
        assert_eq!(restored[0].get::<String, _>("orientacao_modo"), "amarracao");
        assert_eq!(restored[0].get::<Option<String>, _>("empilhado_sobre"), None);
        assert!(restored[0].get::<bool, _>("fixado"));

        assert_eq!(restored[1].get::<String, _>("id"), "aloc_undo_2");
        assert_eq!(restored[1].get::<Option<String>, _>("observacoes"), None);
        assert_eq!(restored[1].get::<String, _>("orientacao_modo"), "rotacionado");
        assert_eq!(restored[1].get::<Option<String>, _>("empilhado_sobre"), Some("L7.B1".into()));
        assert!(!restored[1].get::<bool, _>("fixado"));

        let desfeito_em_presente: bool = sqlx::query_scalar(
            "SELECT desfeito_em IS NOT NULL FROM expedicao_alocacao_historico WHERE id = 'hist_l7_1'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(desfeito_em_presente);

        let _ = sqlx::query("DELETE FROM expedicao_alocacao_historico WHERE estrutura_id = $1")
            .bind(est_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_produto_caixa WHERE produto_codigo IN ('L7.B1', 'L7.B2', 'L7.B3')")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_caixas WHERE id = 'cx_l7_batch'")
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo IN ('L7.B1', 'L7.B2', 'L7.B3')")
            .execute(&pool)
            .await;
    }

    #[tokio::test]
    #[ignore = "requer PostgreSQL de teste (NEXUS_TEST_DATABASE_URL)"]
    async fn loop24_salvar_e_mover_alocacao_paridade_amarracao_cx132_com_painel() {
        let pool = setup_pool_loop7().await;
        let ctx = ctx_loop7();
        let est_id = "est_l24_paridade";
        let pos_alta_id = "l24_p_alta";
        let pos_baixa_id = "l24_p_baixa";
        let prod_cod = "L24.CX132";
        let caixa_id = "cx_132_l24";

        let _ = sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_produto_caixa WHERE produto_codigo = $1")
            .bind(prod_cod)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_caixas WHERE id = $1")
            .bind(caixa_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo = $1")
            .bind(prod_cod)
            .execute(&pool)
            .await;

        sqlx::query(
            "INSERT INTO expedicao_estruturas (id, nome, estrado_largura_cm, estrado_comprimento_cm, folga_largura_palete_cm, ordem, ativo) \
             VALUES ($1, 'Est Paridade L24', 100.0, 120.0, 5.0, 96, TRUE)",
        )
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_posicoes (id, estrutura_id, codigo, coluna, coluna_ordem, nivel, andar, lado, papel, largura_cm, comprimento_cm, altura_cm, ativo) \
             VALUES ($1, $3, 'A1', 'A', 1, 1, 1, 1, 'picking', 100.0, 120.0, 74.1, TRUE), \
                    ($2, $3, 'A2', 'A', 1, 2, 2, 1, 'picking', 100.0, 120.0, 30.0, TRUE)",
        )
        .bind(pos_alta_id)
        .bind(pos_baixa_id)
        .bind(est_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO produtos (codigo, descricao, linha_prefix, qtde_cx) VALUES ($1, 'Prod CX 132 L24', '1', 12)",
        )
        .bind(prod_cod)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_caixas (id, codigo, nome, altura_cm, comprimento_cm, largura_cm, empilhamento_max, pode_girar, ativo) \
             VALUES ($1, 'CX132L24', 'Caixa 132', 17.6, 26.4, 26.4, 4, TRUE, TRUE)",
        )
        .bind(caixa_id)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO expedicao_produto_caixa (produto_codigo, caixa_id, updated_at) VALUES ($1, $2, NOW())",
        )
        .bind(prod_cod)
        .bind(caixa_id)
        .execute(&pool)
        .await
        .unwrap();

        // 1) cx_132 em 1x2 pedindo "amarracao" deve salvar e retornar modo_aplicado="normal", amarrado=false
        let r_1x2 = salvar_alocacao(
            &pool,
            &ctx,
            AlocacaoUpsertInput {
                posicao_id: pos_alta_id.into(),
                produto_codigo: prod_cod.into(),
                fileiras_largura: 1,
                camadas_altura: 2,
                fixado: Some(true),
                observacoes: None,
                orientacao_modo: Some("amarracao".into()),
                empilhado_sobre: None,
            },
            true,
        )
        .await
        .expect("salvar_alocacao 1x2");
        assert_eq!(r_1x2.resultado["modoPedido"], "amarracao");
        assert_eq!(r_1x2.resultado["modoAplicado"], "normal");
        assert_eq!(r_1x2.resultado["amarrado"], false);
        assert_eq!(r_1x2.resultado["orientacaoEfetiva"], "normal");
        assert_eq!(r_1x2.resultado["depois"]["orientacaoModo"], "normal");
        let motivo_1x2 = r_1x2.resultado["motivoAplicacao"].as_str().unwrap_or("").to_lowercase();
        assert!(
            motivo_1x2.contains("1 fileira") || motivo_1x2.contains("quadrada"),
            "motivo inesperado: {motivo_1x2}"
        );

        let painel_1x2 = carregar_painel(
            &pool,
            &PainelQuery {
                estrutura_id: Some(est_id.into()),
                janela_meses: None,
                meta_meses: None,
                usar_meta_linha: None,
                incluir_inativos: Some(true),
            },
        )
        .await
        .expect("carregar_painel apos 1x2");
        let item_1x2 = painel_1x2
            .posicoes
            .iter()
            .flat_map(|p| p.itens.iter())
            .find(|i| i.produto_codigo == prod_cod && i.posicao_id == pos_alta_id)
            .expect("item 1x2 no painel");
        assert_eq!(item_1x2.modo_aplicado, "normal");
        assert!(!item_1x2.amarrado);
        assert_eq!(item_1x2.orientacao_efetiva, "normal");
        assert!(!item_1x2.motivo_aplicacao.trim().is_empty());
        assert_eq!(item_1x2.total_caixas, r_1x2.resultado["totalCaixas"].as_i64().unwrap() as i32);

        // 2) cx_132 em 3x2 (palete inteiro) pedindo "amarracao" amarra, e ao mover para vão baixo (1 camada) rebaixa para normal
        let r_3x2 = salvar_alocacao(
            &pool,
            &ctx,
            AlocacaoUpsertInput {
                posicao_id: pos_alta_id.into(),
                produto_codigo: prod_cod.into(),
                fileiras_largura: 3,
                camadas_altura: 2,
                fixado: Some(true),
                observacoes: None,
                orientacao_modo: Some("amarracao".into()),
                empilhado_sobre: None,
            },
            true,
        )
        .await
        .expect("salvar_alocacao 3x2");
        assert_eq!(r_3x2.resultado["modoAplicado"], "amarracao");
        assert_eq!(r_3x2.resultado["amarrado"], true);

        let aloc_id = r_3x2.resultado["id"].as_str().unwrap().to_string();
        let r_mov = mover_alocacao(
            &pool,
            &ctx,
            MoverAlocacaoInput {
                alocacao_id: aloc_id,
                destino_posicao_id: pos_baixa_id.into(),
                copiar: false,
                fileiras_largura: None,
                camadas_altura: None,
            },
            true,
        )
        .await
        .expect("mover_alocacao para vao baixo");
        assert_eq!(r_mov.resultado["camadasAltura"], 1);
        assert_eq!(r_mov.resultado["modoAplicado"], "normal");
        assert_eq!(r_mov.resultado["amarrado"], false);
        assert_eq!(r_mov.resultado["orientacaoModo"], "normal");
        assert!(r_mov.resultado["motivoAplicacao"]
            .as_str()
            .unwrap_or("")
            .to_lowercase()
            .contains("camada única"));

        let painel_mov = carregar_painel(
            &pool,
            &PainelQuery {
                estrutura_id: Some(est_id.into()),
                janela_meses: None,
                meta_meses: None,
                usar_meta_linha: None,
                incluir_inativos: Some(true),
            },
        )
        .await
        .expect("carregar_painel apos mover");
        let item_mov = painel_mov
            .posicoes
            .iter()
            .flat_map(|p| p.itens.iter())
            .find(|i| i.produto_codigo == prod_cod && i.posicao_id == pos_baixa_id)
            .expect("item movido no painel");
        assert_eq!(item_mov.modo_aplicado, "normal");
        assert!(!item_mov.amarrado);
        assert_eq!(item_mov.orientacao_efetiva, "normal");
        assert_eq!(item_mov.total_caixas, r_mov.resultado["totalCaixas"].as_i64().unwrap() as i32);

        let _ = sqlx::query("DELETE FROM expedicao_estruturas WHERE id = $1")
            .bind(est_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_produto_caixa WHERE produto_codigo = $1")
            .bind(prod_cod)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM expedicao_caixas WHERE id = $1")
            .bind(caixa_id)
            .execute(&pool)
            .await;
        let _ = sqlx::query("DELETE FROM produtos WHERE codigo = $1")
            .bind(prod_cod)
            .execute(&pool)
            .await;
    }
}
