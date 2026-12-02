//! Regras de produto num lugar só: linha do código, linha efetiva, produto ativo e base.
//! O front espelha as constantes em `Frontend/src/modules/geral/lib/regrasProduto.ts`.

/// Linha efetiva em SQL: ajuste manual (não vazio) > linha automática do produto.
/// Exige os aliases `p` (produtos) e `o` (overrides_produtos, LEFT JOIN).
pub const LINHA_EFETIVA_SQL: &str = "COALESCE(NULLIF(o.linha_prefix_manual, ''), p.linha_prefix)";

/// Mesma regra pronta para JOIN: traz `o` (override) e `cl` (config da linha efetiva).
/// Exige o alias `p` (produtos). Não use se a consulta já tem `o`.
pub const JOIN_LINHA_EFETIVA_SQL: &str = "LEFT JOIN overrides_produtos o ON o.codigo = p.codigo \
     LEFT JOIN config_linhas cl ON cl.linha_prefix = COALESCE(NULLIF(o.linha_prefix_manual, ''), p.linha_prefix)";

/// Status que tiram o produto da lista de ativos: regra fixa (a setting
/// `ignored_product_statuses` não é mais lida).
pub const STATUS_IGNORADOS_PADRAO: [&str; 2] = ["descontinuado", "terceirizado"];

pub fn status_ignorados_padrao() -> Vec<String> {
    STATUS_IGNORADOS_PADRAO.iter().map(|s| s.to_string()).collect()
}

/// Segmentos do código separados por ".", sem zeros à esquerda ("03.14.001" -> ["3","14","1"]).
fn segmentos(codigo: &str) -> Vec<String> {
    codigo
        .trim()
        .split('.')
        .map(|s| {
            let t = s.trim();
            let sem_zeros = t.trim_start_matches('0');
            if sem_zeros.is_empty() && !t.is_empty() { "0".to_string() } else { sem_zeros.to_string() }
        })
        .collect()
}

/// Dois prefixos são o mesmo se têm os mesmos segmentos sem zeros à esquerda ("09.15" = "9.15") ou só diferem em maiúsculas.
pub fn prefixos_equivalentes(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim()) || segmentos(a) == segmentos(b)
}

/// Linha automática do produto. `prefixos` = `config_linhas.linha_prefix` (sem DEFAULT).
/// O prefixo casa se for prefixo de segmentos do código (e o código tiver mais segmentos);
/// vence o prefixo com mais segmentos; sem casar, "DEFAULT".
pub fn linha_do_codigo(codigo: &str, prefixos: &[String]) -> String {
    let seg_codigo = segmentos(codigo);
    let mut melhor: Option<(usize, &String)> = None;
    for pref in prefixos {
        if pref.trim().is_empty() || pref.eq_ignore_ascii_case("DEFAULT") {
            continue;
        }
        let seg_pref = segmentos(pref);
        if seg_pref.len() >= seg_codigo.len() || seg_codigo[..seg_pref.len()] != seg_pref[..] {
            continue;
        }
        if melhor.map_or(true, |(n, _)| seg_pref.len() > n) {
            melhor = Some((seg_pref.len(), pref));
        }
    }
    melhor.map(|(_, p)| p.clone()).unwrap_or_else(|| "DEFAULT".to_string())
}

/// Carrega os prefixos cadastrados (sem DEFAULT), uma vez por sync/importação.
pub async fn carregar_prefixos_linhas<'e, E>(executor: E) -> Result<Vec<String>, sqlx::Error>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query_scalar::<_, String>("SELECT linha_prefix FROM config_linhas WHERE linha_prefix <> 'DEFAULT'")
        .fetch_all(executor)
        .await
}

// --- Situação × atendimento (L1 do plano da Linha de Produtos, decisão do Edson 2026-11-10) ---
// Situação: o produto está no catálogo? ativo, lançamento, saindo de linha, inativo (guardado como "descontinuado").
// Atendimento: o produto gera demanda automática? estoque (sim), terceirizado (não).
// "Por encomenda" foi removido (Edson, 2026-11-18: "por encomenda é basicamente terceirizado"); o que sobrou gravado
// como "encomenda" lê "terceirizado" e a migração 125 converte os dados.
// O atendimento tem padrão na linha (`config_linhas.atendimento`) e exceção no produto (`overrides_produtos.atendimento`).
// Produção e Compras ainda leem `overrides_produtos.status_produto`; ele é mantido como espelho da regra abaixo
// (`status_de_consumo`), por isso nada muda para eles: quem era "terceirizado" continua lendo "terceirizado".

pub const ATENDIMENTOS: [&str; 2] = ["estoque", "terceirizado"];
pub const SITUACOES: [&str; 4] = ["ativo", "lancamento", "saindo_de_linha", "descontinuado"];

/// Atendimento efetivo: exceção do produto, senão o da linha, senão "estoque". Valor desconhecido vale "estoque".
pub fn atendimento_efetivo(produto: Option<&str>, linha: Option<&str>) -> &'static str {
    let valido = |v: Option<&str>| {
        let v = v.map(str::trim).map(|s| if s == "encomenda" { "terceirizado" } else { s });
        ATENDIMENTOS.iter().copied().find(|a| Some(*a) == v)
    };
    valido(produto).or_else(|| valido(linha)).unwrap_or("estoque")
}

/// Mensagem de recusa para um atendimento que não existe (inclui o aviso sobre "encomenda").
pub fn erro_atendimento(valor: &str) -> String {
    let dica = if valor == "encomenda" { " (\"por encomenda\" não existe mais: use terceirizado)" } else { "" };
    format!("Atendimento desconhecido: {valor}{dica}. Use um de: {}.", ATENDIMENTOS.join(", "))
}

/// Só "estoque" gera demanda automática de produção e de insumo.
pub fn gera_demanda(atendimento_efetivo: &str) -> bool {
    atendimento_efetivo == "estoque"
}

/// Situação e atendimento a partir de um status guardado antes da L1 (o antigo "terceirizado" era uma situação).
pub fn situacao_do_status_legado(status: Option<&str>) -> (String, Option<&'static str>) {
    match status.map(str::trim).filter(|s| !s.is_empty()) {
        None => ("ativo".into(), None),
        Some("terceirizado") => ("ativo".into(), Some("terceirizado")),
        Some(s) => (s.into(), None),
    }
}

/// O que Produção e Compras devem ler em `status_produto`: inativo continua "descontinuado"; quem não gera demanda
/// (encomenda, terceirizado) lê "terceirizado", como o antigo status; o resto lê a própria situação.
pub fn status_de_consumo(situacao: &str, atendimento_efetivo: &str) -> String {
    if situacao == "descontinuado" {
        "descontinuado".into()
    } else if !gera_demanda(atendimento_efetivo) {
        "terceirizado".into()
    } else {
        situacao.into()
    }
}

/// Produto ativo = status efetivo fora de "status ignorados" e produto visível.
pub fn produto_ativo(status_efetivo: &str, visivel: Option<i32>, status_ignorados: &[String]) -> bool {
    !status_ignorados.iter().any(|s| s == status_efetivo) && visivel.unwrap_or(1) != 0
}

/// Base de produção: `produtos.tipo = 'base'`, categoria `cat_base` ou status `bases`.
pub fn e_base(tipo: Option<&str>, categoria_produto: &str, status_produto: &str) -> bool {
    matches!(tipo, Some(t) if t.trim().eq_ignore_ascii_case("base"))
        || categoria_produto == "cat_base"
        || status_produto == "bases"
}

/// Categoria raiz (sobe por `categories.parent_id`); `pais` = id -> parent_id.
pub fn categoria_raiz(id: &str, pais: &std::collections::HashMap<String, String>) -> String {
    let mut atual = id.to_string();
    for _ in 0..16 {
        match pais.get(&atual) {
            Some(pai) if !pai.is_empty() && *pai != atual => atual = pai.clone(),
            _ => break,
        }
    }
    atual
}

/// id -> parent_id de `categories` (só as que têm pai).
pub async fn carregar_pais_categorias(pool: &sqlx::PgPool) -> Result<std::collections::HashMap<String, String>, sqlx::Error> {
    let rows: Vec<(String, Option<String>)> = sqlx::query_as("SELECT id, parent_id FROM categories").fetch_all(pool).await?;
    Ok(rows.into_iter().filter_map(|(id, pai)| pai.map(|p| (id, p))).collect())
}

/// Dos `codigos`, os que são base de produção (`produtos.tipo = 'base'`, categoria raiz `cat_base` ou status `bases`).
pub async fn codigos_de_base(pool: &sqlx::PgPool, codigos: &[String]) -> Result<std::collections::HashSet<String>, sqlx::Error> {
    Ok(info_unidade_por_codigo(pool, codigos)
        .await?
        .into_iter()
        .filter_map(|(c, (base, _))| base.then_some(c))
        .collect())
}

/// Converte `produtos.conteudo_valor` e `produtos.conteudo_unidade` em massa unitária (kg).
/// `None` quando não cadastrado ou <= 0 (peso desconhecido; nunca presume 1 kg).
pub fn peso_kg_de_conteudo(conteudo_valor: Option<f64>, conteudo_unidade: Option<&str>) -> Option<f64> {
    let val = conteudo_valor.filter(|v| v.is_finite() && *v > 0.0)?;
    match conteudo_unidade.unwrap_or("").trim().to_ascii_uppercase().as_str() {
        "KG" | "L" => Some(val),
        "G" | "GR" | "ML" => Some(val / 1000.0),
        _ => None,
    }
}

/// Peso (kg) de uma unidade: base vale 1,0 (1 un = 1 kg); os demais vêm do conteúdo cadastrado (`None` = desconhecido).
pub fn peso_unitario_kg(eh_base: bool, conteudo_valor: Option<f64>, conteudo_unidade: Option<&str>) -> Option<f64> {
    if eh_base { Some(1.0) } else { peso_kg_de_conteudo(conteudo_valor, conteudo_unidade) }
}

/// Para cada código encontrado em `produtos`, devolve `(eh_base, peso_unitario_kg)`.
pub async fn info_unidade_por_codigo(
    pool: &sqlx::PgPool,
    codigos: &[String],
) -> Result<std::collections::HashMap<String, (bool, Option<f64>)>, sqlx::Error> {
    if codigos.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let pais = carregar_pais_categorias(pool).await?;
    let rows: Vec<(String, Option<String>, Option<f64>, Option<String>, String, String)> = sqlx::query_as(
        "SELECT p.codigo, p.tipo, p.conteudo_valor::float8, p.conteudo_unidade, \
                COALESCE(o.categoria_produto, ''), COALESCE(o.status_produto, '') \
         FROM produtos p LEFT JOIN overrides_produtos o ON o.codigo = p.codigo WHERE p.codigo = ANY($1)",
    )
    .bind(codigos)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(c, tipo, cv, cu, cat, st)| {
            let base = e_base(tipo.as_deref(), &categoria_raiz(&cat, &pais), &st);
            let peso = peso_unitario_kg(base, cv, cu.as_deref());
            (c, (base, peso))
        })
        .collect())
}

/// Unidades de um lote para exibição. O "Unidades:" dos detalhes vale quando passa de 1; senão `kg / peso unitário`
/// arredondado. Sem nenhum dos dois marca `peso_desconhecido` (a tela mostra só os kg). Devolve (unidades, peso_desconhecido).
pub fn unidades_do_lote(unidades_detalhes: Option<f64>, kg: f64, peso_unit: Option<f64>) -> (f64, bool) {
    if let Some(u) = unidades_detalhes.filter(|u| *u > 1.0) {
        return (u, false);
    }
    match peso_unit {
        Some(w) if kg > 0.0 && w > 0.0 => ((kg / w).round(), false),
        Some(_) => (unidades_detalhes.unwrap_or(kg), false),
        None if kg <= 0.0 => (unidades_detalhes.unwrap_or(0.0), false),
        None => (0.0, true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(l: &[&str]) -> Vec<String> {
        l.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn join_usa_a_mesma_expressao() {
        assert!(JOIN_LINHA_EFETIVA_SQL.contains(LINHA_EFETIVA_SQL));
    }

    #[test]
    fn linha_por_segmento() {
        let p = v(&["1", "9", "9.15", "3", "15", "14"]);
        assert_eq!(linha_do_codigo("1.12.019", &p), "1");
        assert_eq!(linha_do_codigo("9.15.001", &p), "9.15");
        assert_eq!(linha_do_codigo("9.16.001", &p), "9");
        assert_eq!(linha_do_codigo("03.14.001", &p), "3");
        assert_eq!(linha_do_codigo("15.33.002", &p), "15");
        assert_eq!(linha_do_codigo("99.1.1", &p), "DEFAULT");
        // "1" não casa com "10.x" (segmento inteiro, não texto)
        assert_eq!(linha_do_codigo("10.1.1", &v(&["1"])), "DEFAULT");
        // prefixo igual ao código inteiro não casa (precisa ter mais segmentos)
        assert_eq!(linha_do_codigo("9.15", &v(&["9.15"])), "DEFAULT");
        assert_eq!(linha_do_codigo("1.1.1", &[]), "DEFAULT");
    }

    #[test]
    fn linha_ignora_zeros_no_prefixo() {
        assert_eq!(linha_do_codigo("3.14.1", &v(&["03"])), "03");
    }

    #[test]
    fn ativo_depende_de_status_e_visivel() {
        let ign = status_ignorados_padrao();
        assert!(produto_ativo("ativo", None, &ign));
        assert!(produto_ativo("lancamento", Some(1), &ign));
        assert!(produto_ativo("saindo_de_linha", Some(1), &ign));
        assert!(!produto_ativo("terceirizado", Some(1), &ign));
        assert!(!produto_ativo("descontinuado", None, &ign));
        assert!(!produto_ativo("ativo", Some(0), &ign));
        assert!(produto_ativo("terceirizado", Some(1), &[]));
    }

    #[test]
    fn base_por_tipo_categoria_ou_status() {
        assert!(e_base(Some("base"), "", ""));
        assert!(e_base(None, "cat_base", ""));
        assert!(e_base(None, "", "bases"));
        assert!(!e_base(Some("acabado"), "", "ativo"));
        assert!(!e_base(None, "", "ativo"));
    }

    #[test]
    fn peso_unitario_base_vale_1kg_e_sem_conteudo_e_desconhecido() {
        assert_eq!(peso_unitario_kg(true, None, None), Some(1.0));
        assert_eq!(peso_unitario_kg(false, Some(500.0), Some("ml")), Some(0.5));
        assert_eq!(peso_unitario_kg(false, Some(905.0), Some("g")), Some(0.905));
        assert_eq!(peso_unitario_kg(false, Some(1.5), Some("kg")), Some(1.5));
        assert_eq!(peso_unitario_kg(false, Some(1.0), Some("l")), Some(1.0));
        assert_eq!(peso_unitario_kg(false, None, None), None);
        assert_eq!(peso_unitario_kg(false, Some(0.0), Some("ml")), None);
    }

    #[test]
    fn categoria_raiz_sobe_ate_o_topo() {
        let mut pais = std::collections::HashMap::new();
        pais.insert("sub".to_string(), "cat_base".to_string());
        assert_eq!(categoria_raiz("sub", &pais), "cat_base");
        assert_eq!(categoria_raiz("cat_base", &pais), "cat_base");
    }

    #[test]
    fn atendimento_efetivo_produto_manda_sobre_a_linha() {
        assert_eq!(atendimento_efetivo(None, None), "estoque");
        assert_eq!(atendimento_efetivo(None, Some("terceirizado")), "terceirizado");
        assert_eq!(atendimento_efetivo(Some("estoque"), Some("terceirizado")), "estoque");
        // Resto gravado como "encomenda" lê terceirizado (não gera demanda), nunca estoque.
        assert_eq!(atendimento_efetivo(Some("encomenda"), Some("estoque")), "terceirizado");
        assert_eq!(atendimento_efetivo(Some("lixo"), Some("encomenda")), "terceirizado");
        assert!(gera_demanda("estoque") && !gera_demanda("terceirizado"));
        assert!(erro_atendimento("encomenda").contains("use terceirizado"));
    }

    #[test]
    fn terceirizado_antigo_e_ativo_mais_atendimento_terceirizado_leem_o_mesmo_status() {
        // Antes da L1: status "terceirizado". Depois: situação ativo + atendimento terceirizado. Consumidores leem igual.
        let (sit, atend) = situacao_do_status_legado(Some("terceirizado"));
        assert_eq!((sit.as_str(), atend), ("ativo", Some("terceirizado")));
        assert_eq!(status_de_consumo(&sit, atendimento_efetivo(atend, None)), "terceirizado");
        // quem não era terceirizado lê o mesmo de antes
        for st in ["ativo", "lancamento", "saindo_de_linha", "descontinuado", "bases"] {
            let (s2, a2) = situacao_do_status_legado(Some(st));
            assert_eq!(status_de_consumo(&s2, atendimento_efetivo(a2, None)), st);
        }
        assert_eq!(status_de_consumo("ativo", "estoque"), "ativo");
        assert_eq!(status_de_consumo("descontinuado", "terceirizado"), "descontinuado");
        assert_eq!(status_de_consumo("lancamento", "terceirizado"), "terceirizado");
        assert_eq!(situacao_do_status_legado(None).0, "ativo");
    }
}
