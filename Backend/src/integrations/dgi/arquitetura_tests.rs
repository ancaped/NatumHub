use std::fs;
use std::path::{Path, PathBuf};

fn coletar_arquivos(dir: &Path, exts: &[&str], out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for ent in entries.flatten() {
        let p = ent.path();
        if p.is_dir() {
            coletar_arquivos(&p, exts, out);
        } else if p.extension().and_then(|e| e.to_str()).is_some_and(|e| exts.contains(&e)) {
            out.push(p);
        }
    }
}

fn remover_comentarios_simples(src: &str) -> String {
    src.lines()
        .filter(|line| {
            let t = line.trim_start();
            !t.starts_with("//")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn nenhum_arquivo_fora_de_integrations_dgi_acessa_sql_server_ou_tiberius() {
    let backend_src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let integrations_dgi_dir = backend_src.join("integrations").join("dgi");

    let mut arquivos = Vec::new();
    coletar_arquivos(&backend_src, &["rs"], &mut arquivos);

    let padroes_proibidos = [
        "tiberius",
        "connect_sql_server",
        "conectar_leitura",
        "WITH (NOLOCK)",
        "WITH (UPDLOCK",
        "INSERT INTO ENTDEV",
        "INSERT INTO ENTDEVINS",
        "UPDATE Lotes SET",
    ];

    let mut violacoes = Vec::new();
    for arq in arquivos {
        if arq.starts_with(&integrations_dgi_dir) {
            continue;
        }
        let conteudo = fs::read_to_string(&arq).unwrap_or_default();
        let codigo = remover_comentarios_simples(&conteudo);
        for padrao in padroes_proibidos {
            if codigo.contains(padrao) {
                violacoes.push(format!(
                    "{}: contém `{}` fora de src/integrations/dgi/",
                    arq.strip_prefix(&backend_src).unwrap_or(&arq).display(),
                    padrao
                ));
            }
        }
    }

    assert!(
        violacoes.is_empty(),
        "Violação de fronteira DGI detectada:\n{}",
        violacoes.join("\n")
    );
}

#[test]
fn dominio_e_ui_nao_vazam_tabelas_internas_dgi_entdev() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let alvos_codigo = [
        manifest_dir.join("src/modules/producao/kits_erp.rs"),
        manifest_dir.join("src/modules/producao/vira_erp.rs"),
        manifest_dir.join("src/handlers/kits.rs"),
        manifest_dir.join("src/modules/hub_api/fisco.rs"),
        manifest_dir.join("../Frontend/src/modules/producao/montagem_kits/LancarKitErpDrawer.tsx"),
        manifest_dir.join("../Frontend/src/modules/estoque/components/MovimentacaoInsumoTab.tsx"),
        manifest_dir.join("../Frontend/src/modules/geral/configuracoes/ImportacoesServidorPanel.tsx"),
    ];

    let mut violacoes = Vec::new();
    for arq in alvos_codigo {
        let Ok(conteudo) = fs::read_to_string(&arq) else {
            violacoes.push(format!("{}: arquivo esperado não encontrado", arq.display()));
            continue;
        };
        let codigo = remover_comentarios_simples(&conteudo);
        for termo in ["ENTDEV", "ENTDEVINS"] {
            if codigo.contains(termo) {
                violacoes.push(format!(
                    "{}: tabela interna DGI `{}` vazou fora de src/integrations/dgi/",
                    arq.display(),
                    termo
                ));
            }
        }
    }

    assert!(
        violacoes.is_empty(),
        "Vazamento de nomenclatura DGI no domínio/UI:\n{}",
        violacoes.join("\n")
    );
}

#[test]
fn modulos_operacionais_nao_fazem_leitura_ao_vivo_no_dgi() {
    let backend_src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let modulos_operacionais = [
        backend_src.join("handlers/estoque.rs"),
        backend_src.join("modules/estoque"),
        backend_src.join("modules/compras"),
        backend_src.join("modules/producao"),
        backend_src.join("modules/expedicao"),
    ];

    let mut arquivos = Vec::new();
    for alvo in modulos_operacionais {
        if alvo.is_dir() {
            coletar_arquivos(&alvo, &["rs"], &mut arquivos);
        } else if alvo.is_file() {
            arquivos.push(alvo);
        }
    }

    let funcoes_ao_vivo = [
        "refresh_stock_snapshot_from_erp",
        "fetch_erp_stock_live",
        "sync_from_sql_server",
        "sync_lotes_leve",
    ];
    let mut violacoes = Vec::new();
    for arq in arquivos {
        let conteudo = fs::read_to_string(&arq).unwrap_or_default();
        let codigo = remover_comentarios_simples(&conteudo);
        for f in funcoes_ao_vivo {
            if codigo.contains(f) {
                violacoes.push(format!(
                    "{}: consulta bloqueante/direta ao DGI `{}` não permitida no fluxo operacional",
                    arq.strip_prefix(&backend_src).unwrap_or(&arq).display(),
                    f
                ));
            }
        }
    }

    assert!(
        violacoes.is_empty(),
        "Leitura ao vivo no SQL Server em fluxo operacional detectada:\n{}",
        violacoes.join("\n")
    );
}

#[test]
fn telas_operacionais_nao_citam_ponte_dgi_ou_sql_server() {
    let frontend_modules = Path::new(env!("CARGO_MANIFEST_DIR")).join("../Frontend/src/modules");
    let pastas_operacionais = ["estoque", "producao", "qualidade", "expedicao"];
    let termos_proibidos = ["Ponte DGI", "ponte-dgi", "SQL Server"];

    let mut arquivos = Vec::new();
    for pasta in pastas_operacionais {
        coletar_arquivos(&frontend_modules.join(pasta), &["ts", "tsx"], &mut arquivos);
    }

    let mut violacoes = Vec::new();
    for arq in arquivos {
        let conteudo = fs::read_to_string(&arq).unwrap_or_default();
        let codigo = remover_comentarios_simples(&conteudo);
        for termo in termos_proibidos {
            if codigo.contains(termo) {
                violacoes.push(format!(
                    "{}: referência operacional a `{}` deve ficar restrita à tela administrativa Ponte DGI",
                    arq.strip_prefix(&frontend_modules).unwrap_or(&arq).display(),
                    termo
                ));
            }
        }
    }

    assert!(
        violacoes.is_empty(),
        "Referências à Ponte DGI ou SQL Server encontradas em telas operacionais:\n{}",
        violacoes.join("\n")
    );
}
