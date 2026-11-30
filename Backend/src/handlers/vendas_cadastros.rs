//! Serviços E4 (Vendas): cadastro único `clientes`, `transportadoras` compartilhado
//! entre Vendas e Expedição e canais de venda unificados (`ecommerce_platforms`).

use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool, Row};

use crate::core::acao::ErroApi;
use crate::modules::estoque::escrita::{gravar_auditado, Resp};

const PERFIS_VALIDOS: [&str; 4] = ["padrao", "atacadista", "distribuidor", "ecommerce"];

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FiltroClientesE4 {
    pub search: Option<String>,
    pub days: Option<i32>,
    pub perfil: Option<String>,
    #[serde(default)]
    pub incluir_inativos: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CriarClienteNexusBody {
    pub codigo: Option<String>,
    pub nome: String,
    pub nome_fantasia: Option<String>,
    pub cpf_cnpj: Option<String>,
    pub parent_id: Option<String>,
    pub perfil: Option<String>,
    pub cidade: Option<String>,
    pub uf: Option<String>,
    pub contato: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AtualizarClienteE4Body {
    pub nome: Option<String>,
    pub nome_fantasia: Option<String>,
    pub cpf_cnpj: Option<String>,
    pub parent_id: Option<String>,
    pub perfil: Option<String>,
    pub cidade: Option<String>,
    pub uf: Option<String>,
    pub contato: Option<String>,
    pub ativo: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransportadoraBody {
    pub nome: String,
    pub cnpj: Option<String>,
    pub contato: Option<String>,
    pub ativo: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanalVendaBody {
    pub nome: String,
    pub url: Option<String>,
    pub notes: Option<String>,
    pub ativo: Option<bool>,
}

fn validar_perfil(raw: Option<&str>, padrao: &str) -> Result<String, ErroApi> {
    let p = raw.map(str::trim).filter(|s| !s.is_empty()).unwrap_or(padrao).to_ascii_lowercase();
    if !PERFIS_VALIDOS.contains(&p.as_str()) {
        return Err(ErroApi::invalido(
            "Perfil inválido. Use: padrao, atacadista, distribuidor ou ecommerce.",
        ));
    }
    Ok(p)
}

fn opt_trimmed(v: Option<&str>) -> Option<String> {
    v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

fn opt_uf(v: Option<&str>) -> Option<String> {
    v.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(2).collect::<String>().to_ascii_uppercase())
}

pub async fn listar_clientes(
    pool: &PgPool,
    q: &FiltroClientesE4,
) -> Result<Vec<Value>, sqlx::Error> {
    let days = q
        .days
        .unwrap_or(crate::core::sales_open::DEFAULT_SALES_FALTAS_DAYS);
    let open_st = crate::core::sales_open::OPEN_STATUS_SQL_BARE;
    let date_filter = if days > 0 {
        format!(" WHERE d_pedido::date >= (CURRENT_DATE - INTERVAL '{days} days')")
    } else {
        String::new()
    };

    let sql_base = format!(
        "WITH agg AS (
            SELECT n_codigo::TEXT AS codigo,
                   COUNT(*)::bigint AS pedidos_total,
                   COUNT(*) FILTER (WHERE {open_st})::bigint AS pedidos_abertos,
                   COALESCE(SUM(n_valor_tot) FILTER (WHERE {open_st}), 0)::float8 AS valor_abertos
            FROM sales_orders
            {date_filter}
            GROUP BY n_codigo
        )
        SELECT c.codigo,
               c.nome,
               c.nome_fantasia,
               c.cpf_cnpj,
               c.parent_id,
               p.nome AS parent_nome,
               c.perfil,
               c.cidade,
               c.uf,
               c.contato,
               c.ativo,
               c.origem,
               COALESCE(a.pedidos_total, 0)::bigint AS pedidos_total,
               COALESCE(a.pedidos_abertos, 0)::bigint AS pedidos_abertos,
               COALESCE(a.valor_abertos, 0)::float8 AS valor_abertos
        FROM clientes c
        LEFT JOIN clientes p ON p.codigo = c.parent_id
        LEFT JOIN agg a ON a.codigo = c.codigo
        WHERE 1=1"
    );

    let mut qb = sqlx::QueryBuilder::new(sql_base);

    if !q.incluir_inativos.unwrap_or(false) {
        qb.push(" AND c.ativo = TRUE");
    }

    if let Some(ref perfil) = q.perfil {
        let pf = perfil.trim().to_ascii_lowercase();
        if !pf.is_empty() && pf != "todos" {
            qb.push(" AND c.perfil = ");
            qb.push_bind(pf);
        }
    }

    if let Some(ref search) = q.search {
        let s = search.trim();
        if !s.is_empty() {
            let pat = format!("%{s}%");
            qb.push(" AND (c.nome ILIKE ");
            qb.push_bind(pat.clone());
            qb.push(" OR COALESCE(c.nome_fantasia, '') ILIKE ");
            qb.push_bind(pat.clone());
            qb.push(" OR c.codigo ILIKE ");
            qb.push_bind(pat.clone());
            qb.push(" OR COALESCE(c.cpf_cnpj, '') ILIKE ");
            qb.push_bind(pat);
            qb.push(")");
        }
    }

    qb.push(
        " ORDER BY COALESCE(a.pedidos_abertos, 0) DESC, (c.origem = 'nexus') DESC, c.nome ASC LIMIT 300",
    );

    let rows = qb.build().fetch_all(pool).await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let codigo: String = row.get("codigo");
            let nome: String = row.get("nome");
            let n_codigo = codigo.parse::<i64>().ok();
            json!({
                "codigo": codigo,
                "n_codigo": n_codigo,
                "c_nome": nome,
                "nome": nome,
                "nomeFantasia": row.get::<Option<String>, _>("nome_fantasia"),
                "cpfCnpj": row.get::<Option<String>, _>("cpf_cnpj"),
                "parentId": row.get::<Option<String>, _>("parent_id"),
                "parentNome": row.get::<Option<String>, _>("parent_nome"),
                "perfil": row.get::<String, _>("perfil"),
                "cidade": row.get::<Option<String>, _>("cidade"),
                "uf": row.get::<Option<String>, _>("uf"),
                "contato": row.get::<Option<String>, _>("contato"),
                "ativo": row.get::<bool, _>("ativo"),
                "origem": row.get::<String, _>("origem"),
                "pedidos_total": row.get::<i64, _>("pedidos_total"),
                "pedidos_abertos": row.get::<i64, _>("pedidos_abertos"),
                "valor_abertos": row.get::<f64, _>("valor_abertos"),
            })
        })
        .collect())
}

pub async fn criar_cliente_nexus_conn(
    conn: &mut PgConnection,
    body: &CriarClienteNexusBody,
) -> Result<Value, ErroApi> {
    let nome = body.nome.trim();
    if nome.is_empty() {
        return Err(ErroApi::invalido("Nome do cliente é obrigatório."));
    }
    let perfil = validar_perfil(body.perfil.as_deref(), "padrao")?;
    let codigo = match opt_trimmed(body.codigo.as_deref()) {
        Some(c) => c,
        None => {
            let seq: i64 = sqlx::query_scalar("SELECT nextval('seq_clientes_nexus')")
                .fetch_one(&mut *conn)
                .await?;
            format!("NX-{seq}")
        }
    };

    let existe: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM clientes WHERE TRIM(codigo) = TRIM($1))")
            .bind(&codigo)
            .fetch_one(&mut *conn)
            .await?;
    if existe {
        return Err(ErroApi::conflito(format!("Cliente '{codigo}' já existe.")));
    }

    let parent_id = opt_trimmed(body.parent_id.as_deref());
    if let Some(ref pid) = parent_id {
        if pid == &codigo {
            return Err(ErroApi::invalido("Cliente não pode apontar para si mesmo como matriz."));
        }
        let pai_ok: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM clientes WHERE codigo = $1)")
                .bind(pid)
                .fetch_one(&mut *conn)
                .await?;
        if !pai_ok {
            return Err(ErroApi::nao_encontrado(format!("Cliente matriz '{pid}' não encontrado.")));
        }
    }

    let nome_fantasia = opt_trimmed(body.nome_fantasia.as_deref());
    let cpf_cnpj = opt_trimmed(body.cpf_cnpj.as_deref());
    let cidade = opt_trimmed(body.cidade.as_deref());
    let uf = opt_uf(body.uf.as_deref());
    let contato = opt_trimmed(body.contato.as_deref());

    sqlx::query(
        "INSERT INTO clientes (codigo, nome, nome_fantasia, cpf_cnpj, parent_id, perfil, cidade, uf, contato, ativo, origem)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, 'nexus')",
    )
    .bind(&codigo)
    .bind(nome)
    .bind(&nome_fantasia)
    .bind(&cpf_cnpj)
    .bind(&parent_id)
    .bind(&perfil)
    .bind(&cidade)
    .bind(&uf)
    .bind(&contato)
    .execute(&mut *conn)
    .await?;

    Ok(json!({
        "antes": null,
        "depois": {
            "codigo": codigo,
            "nome": nome,
            "nomeFantasia": nome_fantasia,
            "cpfCnpj": cpf_cnpj,
            "parentId": parent_id,
            "perfil": perfil,
            "cidade": cidade,
            "uf": uf,
            "contato": contato,
            "ativo": true,
            "origem": "nexus"
        }
    }))
}

pub async fn atualizar_cliente_e4_conn(
    conn: &mut PgConnection,
    codigo: &str,
    body: &AtualizarClienteE4Body,
) -> Result<Value, ErroApi> {
    let row = sqlx::query(
        "SELECT codigo, nome, nome_fantasia, cpf_cnpj, parent_id, perfil, cidade, uf, contato, ativo, origem
         FROM clientes WHERE codigo = $1 FOR UPDATE",
    )
    .bind(codigo)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| ErroApi::nao_encontrado(format!("Cliente '{codigo}' não encontrado.")))?;

    let origem: String = row.get("origem");
    let nome_atual: String = row.get("nome");
    let nf_atual: Option<String> = row.get("nome_fantasia");
    let doc_atual: Option<String> = row.get("cpf_cnpj");
    let parent_atual: Option<String> = row.get("parent_id");
    let perfil_atual: String = row.get("perfil");
    let cidade_atual: Option<String> = row.get("cidade");
    let uf_atual: Option<String> = row.get("uf");
    let contato_atual: Option<String> = row.get("contato");
    let ativo_atual: bool = row.get("ativo");

    let novo_nome = match body.nome.as_deref() {
        Some(n) => {
            let trimmed = n.trim();
            if trimmed.is_empty() {
                return Err(ErroApi::invalido("Nome do cliente não pode ser vazio."));
            }
            if origem != "nexus" && trimmed != nome_atual {
                return Err(ErroApi::regra(
                    "Clientes vindos do ERP mantêm a razão social oficial do ERP.",
                ));
            }
            trimmed.to_string()
        }
        None => nome_atual.clone(),
    };

    let novo_perfil = match body.perfil.as_deref() {
        Some(p) => validar_perfil(Some(p), &perfil_atual)?,
        None => perfil_atual.clone(),
    };

    let novo_parent = match body.parent_id.as_deref() {
        Some(p) => opt_trimmed(Some(p)),
        None => parent_atual.clone(),
    };
    if let Some(ref pid) = novo_parent {
        if pid == codigo {
            return Err(ErroApi::invalido("Cliente não pode ser matriz dele mesmo."));
        }
        let ok: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM clientes WHERE codigo = $1)")
            .bind(pid)
            .fetch_one(&mut *conn)
            .await?;
        if !ok {
            return Err(ErroApi::nao_encontrado(format!("Cliente matriz '{pid}' não encontrado.")));
        }
    }

    let novo_nf = body.nome_fantasia.as_deref().map(str::trim).map(|s| if s.is_empty() { None } else { Some(s.to_string()) }).unwrap_or_else(|| nf_atual.clone());
    let novo_doc = body.cpf_cnpj.as_deref().map(str::trim).map(|s| if s.is_empty() { None } else { Some(s.to_string()) }).unwrap_or_else(|| doc_atual.clone());
    let nova_cidade = body.cidade.as_deref().map(str::trim).map(|s| if s.is_empty() { None } else { Some(s.to_string()) }).unwrap_or_else(|| cidade_atual.clone());
    let nova_uf = match body.uf.as_deref() {
        Some(u) => opt_uf(Some(u)),
        None => uf_atual.clone(),
    };
    let novo_contato = body.contato.as_deref().map(str::trim).map(|s| if s.is_empty() { None } else { Some(s.to_string()) }).unwrap_or_else(|| contato_atual.clone());
    let novo_ativo = body.ativo.unwrap_or(ativo_atual);

    sqlx::query(
        "UPDATE clientes
         SET nome = $2, nome_fantasia = $3, cpf_cnpj = $4, parent_id = $5, perfil = $6,
             cidade = $7, uf = $8, contato = $9, ativo = $10, updated_at = NOW()
         WHERE codigo = $1",
    )
    .bind(codigo)
    .bind(&novo_nome)
    .bind(&novo_nf)
    .bind(&novo_doc)
    .bind(&novo_parent)
    .bind(&novo_perfil)
    .bind(&nova_cidade)
    .bind(&nova_uf)
    .bind(&novo_contato)
    .bind(novo_ativo)
    .execute(&mut *conn)
    .await?;

    Ok(json!({
        "antes": {
            "codigo": codigo,
            "nome": nome_atual,
            "nomeFantasia": nf_atual,
            "cpfCnpj": doc_atual,
            "parentId": parent_atual,
            "perfil": perfil_atual,
            "cidade": cidade_atual,
            "uf": uf_atual,
            "contato": contato_atual,
            "ativo": ativo_atual,
            "origem": origem,
        },
        "depois": {
            "codigo": codigo,
            "nome": novo_nome,
            "nomeFantasia": novo_nf,
            "cpfCnpj": novo_doc,
            "parentId": novo_parent,
            "perfil": novo_perfil,
            "cidade": nova_cidade,
            "uf": nova_uf,
            "contato": novo_contato,
            "ativo": novo_ativo,
            "origem": origem,
        }
    }))
}

pub async fn excluir_cliente_nexus_conn(
    conn: &mut PgConnection,
    codigo: &str,
) -> Result<Value, ErroApi> {
    let row = sqlx::query("SELECT to_jsonb(c) AS snap, c.origem FROM clientes c WHERE c.codigo = $1 FOR UPDATE")
        .bind(codigo)
        .fetch_optional(&mut *conn)
        .await?
        .ok_or_else(|| ErroApi::nao_encontrado(format!("Cliente '{codigo}' não encontrado.")))?;

    let origem: String = row.get("origem");
    if origem != "nexus" {
        return Err(ErroApi::regra(
            "Apenas clientes criados no Nexus podem ser excluídos.",
        ));
    }

    let tem_pedidos: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sales_orders WHERE n_codigo::TEXT = $1)",
    )
    .bind(codigo)
    .fetch_one(&mut *conn)
    .await?;
    if tem_pedidos {
        return Err(ErroApi::regra(
            "Cliente possui pedidos vinculados e não pode ser excluído (inative em vez disso).",
        ));
    }

    let tem_filhos: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM clientes WHERE parent_id = $1)")
            .bind(codigo)
            .fetch_one(&mut *conn)
            .await?;
    if tem_filhos {
        return Err(ErroApi::regra(
            "Desvincule as filiais antes de excluir este cliente matriz.",
        ));
    }

    let copia: Value = row.get("snap");
    sqlx::query("DELETE FROM clientes WHERE codigo = $1 AND origem = 'nexus'")
        .bind(codigo)
        .execute(&mut *conn)
        .await?;

    Ok(json!({ "excluido": codigo, "copia": copia }))
}

pub async fn criar_cliente_nexus(
    pool: &PgPool,
    body: CriarClienteNexusBody,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let alvo = body.codigo.as_deref().unwrap_or(body.nome.trim()).to_string();
    let entrada = json!({ "nome": body.nome, "perfil": body.perfil, "cpfCnpj": body.cpf_cnpj });
    gravar_auditado(pool, "criar_cliente_nexus", autor, &alvo, entrada, confirmar, move |c| {
        Box::pin(async move { criar_cliente_nexus_conn(c, &body).await })
    })
    .await
}

pub async fn atualizar_cliente_e4(
    pool: &PgPool,
    codigo: String,
    body: AtualizarClienteE4Body,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let alvo = codigo.clone();
    let entrada = json!({ "codigo": codigo, "perfil": body.perfil, "ativo": body.ativo });
    gravar_auditado(pool, "atualizar_cliente_vendas", autor, &alvo, entrada, confirmar, move |c| {
        Box::pin(async move { atualizar_cliente_e4_conn(c, &codigo, &body).await })
    })
    .await
}

pub async fn excluir_cliente_nexus(
    pool: &PgPool,
    codigo: String,
    motivo: String,
    autor: &str,
    confirmar: bool,
) -> Resp {
    if motivo.trim().is_empty() {
        return Err(ErroApi::invalido("Informe o motivo da exclusão."));
    }
    let alvo = codigo.clone();
    gravar_auditado(
        pool,
        "excluir_cliente_nexus",
        autor,
        &alvo,
        json!({ "codigo": codigo, "motivo": motivo }),
        confirmar,
        move |c| Box::pin(async move { excluir_cliente_nexus_conn(c, &codigo).await }),
    )
    .await
}

pub async fn listar_transportadoras(pool: &PgPool) -> Result<Vec<Value>, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT id, nome, cnpj, contato, ativo, origem, created_at
         FROM transportadoras
         ORDER BY ativo DESC, nome ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<uuid::Uuid, _>("id").to_string(),
                "nome": r.get::<String, _>("nome"),
                "cnpj": r.get::<Option<String>, _>("cnpj"),
                "contato": r.get::<Option<String>, _>("contato"),
                "ativo": r.get::<bool, _>("ativo"),
                "origem": r.get::<String, _>("origem"),
                "createdAt": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at").to_rfc3339(),
            })
        })
        .collect())
}

pub async fn salvar_transportadora(
    pool: &PgPool,
    id: Option<uuid::Uuid>,
    body: TransportadoraBody,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let nome_trim = body.nome.trim().to_string();
    if nome_trim.is_empty() {
        return Err(ErroApi::invalido("Nome da transportadora é obrigatório."));
    }
    let acao = if id.is_some() { "atualizar_transportadora" } else { "criar_transportadora" };
    let alvo = id.map(|u| u.to_string()).unwrap_or_else(|| nome_trim.clone());
    let entrada = json!({ "nome": nome_trim, "cnpj": body.cnpj, "ativo": body.ativo });

    gravar_auditado(pool, acao, autor, &alvo, entrada, confirmar, move |c| {
        Box::pin(async move {
            let cnpj = opt_trimmed(body.cnpj.as_deref());
            let contato = opt_trimmed(body.contato.as_deref());
            let ativo = body.ativo.unwrap_or(true);
            if let Some(tid) = id {
                let antes = sqlx::query("SELECT nome, cnpj, contato, ativo FROM transportadoras WHERE id = $1 FOR UPDATE")
                    .bind(tid)
                    .fetch_optional(&mut *c)
                    .await?
                    .ok_or_else(|| ErroApi::nao_encontrado("Transportadora não encontrada."))?;
                let nome_antes: String = antes.get("nome");
                let ativo_antes: bool = antes.get("ativo");
                sqlx::query("UPDATE transportadoras SET nome = $2, cnpj = $3, contato = $4, ativo = $5 WHERE id = $1")
                    .bind(tid)
                    .bind(&nome_trim)
                    .bind(&cnpj)
                    .bind(&contato)
                    .bind(ativo)
                    .execute(&mut *c)
                    .await?;
                Ok(json!({
                    "antes": { "id": tid.to_string(), "nome": nome_antes, "ativo": ativo_antes },
                    "depois": { "id": tid.to_string(), "nome": nome_trim, "cnpj": cnpj, "contato": contato, "ativo": ativo }
                }))
            } else {
                let dup: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM transportadoras WHERE LOWER(TRIM(nome)) = LOWER($1))")
                    .bind(&nome_trim)
                    .fetch_one(&mut *c)
                    .await?;
                if dup {
                    return Err(ErroApi::conflito(format!("Já existe transportadora '{nome_trim}'.")));
                }
                let novo_id: uuid::Uuid = sqlx::query_scalar(
                    "INSERT INTO transportadoras (nome, cnpj, contato, ativo, origem)
                     VALUES ($1, $2, $3, $4, 'nexus') RETURNING id",
                )
                .bind(&nome_trim)
                .bind(&cnpj)
                .bind(&contato)
                .bind(ativo)
                .fetch_one(&mut *c)
                .await?;
                Ok(json!({
                    "antes": null,
                    "depois": { "id": novo_id.to_string(), "nome": nome_trim, "cnpj": cnpj, "contato": contato, "ativo": ativo }
                }))
            }
        })
    })
    .await
}

pub async fn excluir_transportadora(
    pool: &PgPool,
    id: uuid::Uuid,
    motivo: String,
    autor: &str,
    confirmar: bool,
) -> Resp {
    if motivo.trim().is_empty() {
        return Err(ErroApi::invalido("Informe o motivo da exclusão."));
    }
    let id_str = id.to_string();
    gravar_auditado(
        pool,
        "excluir_transportadora",
        autor,
        &id_str,
        json!({ "id": id_str, "motivo": motivo }),
        confirmar,
        move |c| {
            Box::pin(async move {
                let row = sqlx::query("SELECT to_jsonb(t) AS snap FROM transportadoras t WHERE t.id = $1 FOR UPDATE")
                    .bind(id)
                    .fetch_optional(&mut *c)
                    .await?
                    .ok_or_else(|| ErroApi::nao_encontrado("Transportadora não encontrada."))?;
                let copia: Value = row.get("snap");
                sqlx::query("DELETE FROM transportadoras WHERE id = $1")
                    .bind(id)
                    .execute(&mut *c)
                    .await?;
                Ok(json!({ "excluido": id.to_string(), "copia": copia }))
            })
        },
    )
    .await
}

pub async fn listar_canais_venda(pool: &PgPool) -> Result<Vec<Value>, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT id, nome, url, notes, ativo, created_at
         FROM ecommerce_platforms
         ORDER BY ativo DESC, nome ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<uuid::Uuid, _>("id").to_string(),
                "nome": r.get::<String, _>("nome"),
                "url": r.get::<Option<String>, _>("url"),
                "notes": r.get::<Option<String>, _>("notes"),
                "ativo": r.get::<bool, _>("ativo"),
                "createdAt": r.get::<chrono::DateTime<chrono::Utc>, _>("created_at").to_rfc3339(),
            })
        })
        .collect())
}

pub async fn salvar_canal_venda(
    pool: &PgPool,
    id: Option<uuid::Uuid>,
    body: CanalVendaBody,
    autor: &str,
    confirmar: bool,
) -> Resp {
    let nome_trim = body.nome.trim().to_string();
    if nome_trim.is_empty() {
        return Err(ErroApi::invalido("Nome do canal de venda é obrigatório."));
    }
    let acao = if id.is_some() { "atualizar_canal_venda" } else { "criar_canal_venda" };
    let alvo = id.map(|u| u.to_string()).unwrap_or_else(|| nome_trim.clone());

    gravar_auditado(pool, acao, autor, &alvo, json!({ "nome": nome_trim, "url": body.url }), confirmar, move |c| {
        Box::pin(async move {
            let url = opt_trimmed(body.url.as_deref());
            let notes = opt_trimmed(body.notes.as_deref());
            let ativo = body.ativo.unwrap_or(true);
            if let Some(cid) = id {
                let antes = sqlx::query("SELECT nome, url, ativo FROM ecommerce_platforms WHERE id = $1 FOR UPDATE")
                    .bind(cid)
                    .fetch_optional(&mut *c)
                    .await?
                    .ok_or_else(|| ErroApi::nao_encontrado("Canal de venda não encontrado."))?;
                let nome_antes: String = antes.get("nome");
                let ativo_antes: bool = antes.get("ativo");
                sqlx::query("UPDATE ecommerce_platforms SET nome = $2, url = $3, notes = $4, ativo = $5 WHERE id = $1")
                    .bind(cid)
                    .bind(&nome_trim)
                    .bind(&url)
                    .bind(&notes)
                    .bind(ativo)
                    .execute(&mut *c)
                    .await?;
                Ok(json!({
                    "antes": { "id": cid.to_string(), "nome": nome_antes, "ativo": ativo_antes },
                    "depois": { "id": cid.to_string(), "nome": nome_trim, "url": url, "notes": notes, "ativo": ativo }
                }))
            } else {
                let dup: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ecommerce_platforms WHERE LOWER(TRIM(nome)) = LOWER($1))")
                    .bind(&nome_trim)
                    .fetch_one(&mut *c)
                    .await?;
                if dup {
                    return Err(ErroApi::conflito(format!("Canal '{nome_trim}' já existe.")));
                }
                let novo_id: uuid::Uuid = sqlx::query_scalar(
                    "INSERT INTO ecommerce_platforms (nome, url, notes, ativo) VALUES ($1, $2, $3, $4) RETURNING id",
                )
                .bind(&nome_trim)
                .bind(&url)
                .bind(&notes)
                .bind(ativo)
                .fetch_one(&mut *c)
                .await?;
                Ok(json!({
                    "antes": null,
                    "depois": { "id": novo_id.to_string(), "nome": nome_trim, "url": url, "notes": notes, "ativo": ativo }
                }))
            }
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "precisa de NEXUS_TEST_DATABASE_URL"]
    async fn e4_clientes_transportadoras_e_canais() {
        let url = std::env::var("NEXUS_TEST_DATABASE_URL").expect("NEXUS_TEST_DATABASE_URL");
        let pool = PgPool::connect(&url).await.unwrap();
        let marca = &uuid::Uuid::new_v4().to_string()[..8];
        let cod_erp = format!("99{marca}");

        let mut tx = pool.begin().await.unwrap();
        let criado = criar_cliente_nexus_conn(
            &mut tx,
            &CriarClienteNexusBody {
                codigo: None,
                nome: format!("Distribuidora E4 {marca}"),
                nome_fantasia: Some("Dist E4".into()),
                cpf_cnpj: Some("11.222.333/0001-44".into()),
                parent_id: None,
                perfil: Some("atacadista".into()),
                cidade: Some("Feira de Santana".into()),
                uf: Some("ba".into()),
                contato: Some("(75) 9999-0000".into()),
            },
        )
        .await
        .unwrap();
        let cod_nx = criado["depois"]["codigo"].as_str().unwrap().to_string();
        assert_eq!(criado["depois"]["origem"], "nexus");
        assert_eq!(criado["depois"]["uf"], "BA");

        sqlx::query("INSERT INTO clientes (codigo, nome, origem) VALUES ($1, 'Cliente ERP Oficial', 'erp')")
            .bind(&cod_erp)
            .execute(&mut *tx)
            .await
            .unwrap();

        let err_nome = atualizar_cliente_e4_conn(
            &mut tx,
            &cod_erp,
            &AtualizarClienteE4Body {
                nome: Some("Tentativa Alterar Nome ERP".into()),
                nome_fantasia: None,
                cpf_cnpj: None,
                parent_id: None,
                perfil: None,
                cidade: None,
                uf: None,
                contato: None,
                ativo: None,
            },
        )
        .await
        .unwrap_err();
        assert_eq!(err_nome.codigo, "regra_violada");

        let atualizado = atualizar_cliente_e4_conn(
            &mut tx,
            &cod_erp,
            &AtualizarClienteE4Body {
                nome: None,
                nome_fantasia: Some("Loja ERP Matriz".into()),
                cpf_cnpj: None,
                parent_id: Some(cod_nx.clone()),
                perfil: Some("distribuidor".into()),
                cidade: None,
                uf: None,
                contato: None,
                ativo: None,
            },
        )
        .await
        .unwrap();
        assert_eq!(atualizado["depois"]["perfil"], "distribuidor");

        assert_eq!(
            excluir_cliente_nexus_conn(&mut tx, &cod_erp).await.unwrap_err().codigo,
            "regra_violada"
        );
        // Remove vínculo antes de excluir matriz
        atualizar_cliente_e4_conn(
            &mut tx,
            &cod_erp,
            &AtualizarClienteE4Body {
                nome: None,
                nome_fantasia: None,
                cpf_cnpj: None,
                parent_id: Some(String::new()),
                perfil: None,
                cidade: None,
                uf: None,
                contato: None,
                ativo: None,
            },
        )
        .await
        .unwrap();
        excluir_cliente_nexus_conn(&mut tx, &cod_nx).await.unwrap();
        tx.rollback().await.unwrap();
    }
}
