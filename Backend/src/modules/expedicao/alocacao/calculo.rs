use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Datelike, NaiveDate};

use super::models::{
    AlocacaoItemView, AlocacaoLoteView, Atacadista, Caixa, Posicao, PosicaoComItens,
    ProdutoDimensao, SugestaoNaoAlocado, SugestaoProposta, SugestaoResultado, SugestaoResumo,
    TarefaReposicaoFefo,
};

const EPS: f64 = 1e-6;
pub const FOLGA_LARGURA_PALETE_PADRAO_CM: f64 = 5.0;
pub const MIN_APOIO_AMARRACAO: f64 = 0.80;
pub const MIN_CRUZAMENTO_JUNTA: f64 = 0.12;

/// Largura útil disponível no palete/vão descontando a folga operacional lateral/manuseio.
/// Em paletes de 100 cm com folga padrão de 5 cm, retorna 95 cm úteis.
pub fn largura_util_vao(largura_nominal_cm: f64, folga_largura_cm: f64) -> f64 {
    let nominal = if largura_nominal_cm.is_finite() {
        largura_nominal_cm.max(0.0)
    } else {
        0.0
    };
    let folga_raw = if folga_largura_cm.is_finite() {
        folga_largura_cm.max(0.0)
    } else {
        0.0
    };
    let folga = folga_raw.min((nominal - 10.0).max(0.0));
    (nominal - folga).max(0.0)
}

/// Retorna `true` se a caixa realmente ganha pelo menos 1 camada vertical no vão alto
/// (ex.: 4º andar com 100 cm) em comparação à altura padrão de referência (ex.: 74 cm),
/// respeitando `empilhamento_max`.
pub fn ganha_camada_no_vao_alto(cx: &Caixa, altura_vao_cm: f64, altura_referencia_cm: f64) -> bool {
    if !cx.altura_cm.is_finite()
        || !altura_vao_cm.is_finite()
        || !altura_referencia_cm.is_finite()
        || cx.altura_cm <= EPS
        || altura_referencia_cm < 0.0
        || altura_vao_cm <= altura_referencia_cm + EPS
    {
        return false;
    }
    let lim = cx.empilhamento_max.max(1);
    let cam_alto = ((altura_vao_cm + 0.1) / cx.altura_cm)
        .floor()
        .clamp(1.0, lim as f64) as i32;
    let cam_ref = ((altura_referencia_cm + 0.1) / cx.altura_cm)
        .floor()
        .clamp(1.0, lim as f64) as i32;
    cam_alto > cam_ref
}

/// Remove acentos básicos PT-BR e normaliza em maiúsculas para comparação insensível a acento/caixa.
pub fn normalizar_texto(s: &str) -> String {
    s.trim()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' | 'Á' | 'À' | 'Â' | 'Ã' | 'Ä' => 'A',
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'E',
            'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'I',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' | 'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ö' => 'O',
            'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'U',
            'ç' | 'Ç' => 'C',
            other => other.to_ascii_uppercase(),
        })
        .collect()
}

/// Verifica se `nome` contém `termo` como palavra inteira (evita "DAC" casar em "SOCIEDADE").
pub fn contem_palavra_inteira(nome: &str, termo: &str) -> bool {
    let feno = normalizar_texto(nome);
    let agulha = normalizar_texto(termo);
    if agulha.is_empty() || feno.len() < agulha.len() {
        return false;
    }
    let bytes = feno.as_bytes();
    let mut inicio = 0;
    while let Some(rel) = feno[inicio..].find(&agulha) {
        let pos = inicio + rel;
        let fim = pos + agulha.len();
        let antes_ok = pos == 0
            || !feno[..pos]
                .chars()
                .next_back()
                .is_some_and(char::is_alphanumeric);
        let depois_ok = fim == bytes.len()
            || !feno[fim..]
                .chars()
                .next()
                .is_some_and(char::is_alphanumeric);
        if antes_ok && depois_ok {
            return true;
        }
        if let Some(next_ch) = feno[pos..].chars().next() {
            inicio = pos + next_ch.len_utf8();
        } else {
            break;
        }
    }
    false
}

/// Determina se um pedido pertence a um cliente atacadista (por código exato ou termo de palavra inteira).
pub fn e_cliente_atacadista(
    n_codigo: Option<i32>,
    c_nome: Option<&str>,
    regras: &[Atacadista],
) -> Option<String> {
    let nome = c_nome.unwrap_or("");
    for r in regras.iter().filter(|r| r.ativo) {
        if let Some(cod_regra) = r.cliente_codigo {
            if n_codigo == Some(cod_regra) {
                return Some(r.id.clone());
            }
        }
        if !r.termo_busca.trim().is_empty() && contem_palavra_inteira(nome, &r.termo_busca) {
            return Some(r.id.clone());
        }
    }
    None
}

/// Quantas caixas cabem na profundidade (`comprimento_vao_cm / caixa_comprimento_cm`).
pub fn caixas_comprimento(comprimento_vao_cm: f64, caixa_comprimento_cm: f64) -> i32 {
    if !comprimento_vao_cm.is_finite()
        || !caixa_comprimento_cm.is_finite()
        || comprimento_vao_cm <= 0.0
        || caixa_comprimento_cm <= 0.0
    {
        return 0;
    }
    ((comprimento_vao_cm + EPS) / caixa_comprimento_cm).floor() as i32
}

/// Quantas camadas cabem na altura livre do vão, respeitando `empilhamento_max`.
pub fn max_camadas(altura_vao_cm: f64, caixa_altura_cm: f64, empilhamento_max: i32) -> i32 {
    if !altura_vao_cm.is_finite()
        || !caixa_altura_cm.is_finite()
        || altura_vao_cm <= 0.0
        || caixa_altura_cm <= 0.0
    {
        return 0;
    }
    let cabem = ((altura_vao_cm + EPS) / caixa_altura_cm).floor() as i32;
    cabem.min(empilhamento_max.max(1)).max(0)
}

/// Calcula camadas compatíveis com o vão ao mover/importar um item para uma posição.
pub fn calcular_camadas_compat_vao(
    altura_vao_cm: f64,
    caixa: Option<&Caixa>,
    camadas_solicitada: Option<i32>,
    fallback_atual: i32,
) -> i32 {
    if let Some(c) = camadas_solicitada.filter(|&v| v > 0) {
        return c;
    }
    if let Some(cx) = caixa {
        let max_c = max_camadas(altura_vao_cm, cx.altura_cm, cx.empilhamento_max);
        return max_c.max(1);
    }
    fallback_atual.max(1)
}

pub fn arred4(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    let res = (v * 10_000.0).round() / 10_000.0;
    if res == 0.0 { 0.0 } else { res }
}

pub fn normalizar_orientacao_modo(raw: Option<&str>) -> String {
    match raw.unwrap_or("auto").trim().to_ascii_lowercase().as_str() {
        "normal" | "0" => "normal".into(),
        "rotacionado" | "90" => "rotacionado".into(),
        "amarracao" | "amarrado" => "amarracao".into(),
        _ => "auto".into(),
    }
}

#[derive(Debug, Clone)]
struct Rect2d {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

fn layouts_diferentes(a: &[Rect2d], b: &[Rect2d]) -> bool {
    if a.len() != b.len() {
        return true;
    }
    let sort_key = |r: &Rect2d| (
        (r.x * 100.0).round() as i64,
        (r.y * 100.0).round() as i64,
        (r.w * 100.0).round() as i64,
        (r.h * 100.0).round() as i64,
    );
    let mut sa: Vec<&Rect2d> = a.iter().collect();
    let mut sb: Vec<&Rect2d> = b.iter().collect();
    sa.sort_by_key(|r| sort_key(r));
    sb.sort_by_key(|r| sort_key(r));
    sa.iter().zip(sb.iter()).any(|(u, v)| {
        (u.x - v.x).abs() > 0.2
            || (u.y - v.y).abs() > 0.2
            || (u.w - v.w).abs() > 0.2
            || (u.h - v.h).abs() > 0.2
    })
}

fn verificar_apoio_camada(base: &[Rect2d], topo: &[Rect2d], min_apoio: f64) -> bool {
    if base.is_empty() || topo.is_empty() {
        return false;
    }
    let base_min_x = base.iter().map(|r| r.x).fold(f64::INFINITY, f64::min);
    let base_max_x = base.iter().map(|r| r.x + r.w).fold(f64::NEG_INFINITY, f64::max);
    let base_min_y = base.iter().map(|r| r.y).fold(f64::INFINITY, f64::min);
    let base_max_y = base.iter().map(|r| r.y + r.h).fold(f64::NEG_INFINITY, f64::max);

    for t in topo {
        let balanco_x = t.w * 0.20 + 0.05;
        let balanco_y = t.h * 0.20 + 0.05;
        if t.x < base_min_x - balanco_x
            || t.x + t.w > base_max_x + balanco_x
            || t.y < base_min_y - balanco_y
            || t.y + t.h > base_max_y + balanco_y
        {
            return false;
        }
        let area_t = t.w * t.h;
        if area_t <= EPS {
            return false;
        }
        let mut overlap = 0.0;
        for b in base {
            let ix = (t.x + t.w).min(b.x + b.w) - t.x.max(b.x);
            if ix <= 0.0 {
                continue;
            }
            let iy = (t.y + t.h).min(b.y + b.h) - t.y.max(b.y);
            if iy <= 0.0 {
                continue;
            }
            overlap += ix * iy;
        }
        if overlap / area_t < min_apoio - 1e-6 {
            return false;
        }
    }
    true
}

/// Verifica se a amarração realmente cruza juntas entre camadas (pelo menos 50% das caixas
/// apoiam em ≥ 2 caixas distintas da camada adjacente, cada uma com ≥ 12% da área).
fn cruza_juntas_reais(base: &[Rect2d], topo: &[Rect2d]) -> bool {
    if base.len() < 2 || topo.len() < 2 {
        return false;
    }
    let conta_cruzando = |upper: &[Rect2d], lower: &[Rect2d]| -> bool {
        let mut bridged = 0usize;
        for t in upper {
            let area_t = t.w * t.h;
            if area_t <= EPS {
                continue;
            }
            let mut touches = 0usize;
            for b in lower {
                let ix = (t.x + t.w).min(b.x + b.w) - t.x.max(b.x);
                if ix <= 0.0 {
                    continue;
                }
                let iy = (t.y + t.h).min(b.y + b.h) - t.y.max(b.y);
                if iy <= 0.0 {
                    continue;
                }
                if (ix * iy) >= area_t * MIN_CRUZAMENTO_JUNTA - EPS {
                    touches += 1;
                }
            }
            if touches >= 2 {
                bridged += 1;
            }
        }
        let min_bridged = ((upper.len() as f64) * 0.5).ceil().max(1.0) as usize;
        bridged >= min_bridged
    };
    conta_cruzando(topo, base) && conta_cruzando(base, topo)
}

fn espelhar_eixo_rect(
    rects: &[Rect2d],
    min_x: f64,
    max_x: f64,
    min_y: f64,
    max_y: f64,
    mirror_x: bool,
    mirror_y: bool,
) -> Vec<Rect2d> {
    rects
        .iter()
        .map(|r| Rect2d {
            x: if mirror_x {
                (min_x + max_x - (r.x + r.w)).max(0.0)
            } else {
                r.x
            },
            y: if mirror_y {
                (min_y + max_y - (r.y + r.h)).max(0.0)
            } else {
                r.y
            },
            w: r.w,
            h: r.h,
        })
        .collect()
}

fn retangulos_sobrepostos(rects: &[Rect2d]) -> bool {
    for i in 0..rects.len() {
        let a = &rects[i];
        for b in &rects[i + 1..] {
            let ix = (a.x + a.w).min(b.x + b.w) - a.x.max(b.x);
            if ix <= 0.05 {
                continue;
            }
            let iy = (a.y + a.h).min(b.y + b.h) - a.y.max(b.y);
            if iy > 0.05 {
                return true;
            }
        }
    }
    false
}

fn apoio_espelhado_retangulos(rects: &[Rect2d]) -> bool {
    if rects.len() < 2 {
        return false;
    }
    let min_x = rects.iter().map(|r| r.x).fold(f64::INFINITY, f64::min);
    let max_x = rects.iter().map(|r| r.x + r.w).fold(0.0_f64, f64::max);
    let min_y = rects.iter().map(|r| r.y).fold(f64::INFINITY, f64::min);
    let max_y = rects.iter().map(|r| r.y + r.h).fold(0.0_f64, f64::max);
    if max_x - min_x <= EPS || max_y - min_y <= EPS {
        return false;
    }
    for &(mx, my) in &[(true, false), (false, true), (true, true)] {
        let par = espelhar_eixo_rect(rects, min_x, max_x, min_y, max_y, mx, my);
        if layouts_diferentes(rects, &par)
            && verificar_apoio_camada(rects, &par, MIN_APOIO_AMARRACAO)
            && verificar_apoio_camada(&par, rects, MIN_APOIO_AMARRACAO)
            && cruza_juntas_reais(rects, &par)
        {
            return true;
        }
    }
    false
}

fn grade_rects(nx: i32, ny: i32, w: f64, h: f64, ox: f64, oy: f64) -> Vec<Rect2d> {
    let mut out = Vec::with_capacity((nx.max(0) * ny.max(0)) as usize);
    for ix in 0..nx {
        for iy in 0..ny {
            out.push(Rect2d {
                x: ox + (ix as f64) * w,
                y: oy + (iy as f64) * h,
                w,
                h,
            });
        }
    }
    out
}

fn centralizar_grade_sobre(
    rects: &[Rect2d],
    ref_max_x: f64,
    ref_max_y: f64,
    lim_w: f64,
    lim_d: f64,
) -> Option<Vec<Rect2d>> {
    if rects.is_empty() {
        return None;
    }
    let m_max_x = rects.iter().map(|r| r.x + r.w).fold(0.0_f64, f64::max);
    let m_max_y = rects.iter().map(|r| r.y + r.h).fold(0.0_f64, f64::max);
    let dx = ((ref_max_x - m_max_x) / 2.0).min(lim_w - m_max_x).max(0.0);
    let dy = ((ref_max_y - m_max_y) / 2.0).min(lim_d - m_max_y).max(0.0);
    let out: Vec<Rect2d> = rects
        .iter()
        .map(|r| Rect2d { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h })
        .collect();
    let cabe = out.iter().all(|r| {
        r.x >= -EPS && r.x + r.w <= lim_w + EPS && r.y >= -EPS && r.y + r.h <= lim_d + EPS
    });
    if cabe { Some(out) } else { None }
}

/// Gerador 1: faixas verticais (k colunas 0° + restante 90°, centralizadas em Y).
fn melhor_lastro_faixas_verticais(larg_disp: f64, prof_vao: f64, cx: &Caixa, cap_norm: i32) -> i32 {
    if !larg_disp.is_finite()
        || !prof_vao.is_finite()
        || !cx.largura_cm.is_finite()
        || !cx.comprimento_cm.is_finite()
        || larg_disp <= EPS
        || prof_vao <= EPS
        || cx.largura_cm <= EPS
        || cx.comprimento_cm <= EPS
    {
        return 0;
    }
    if (cx.comprimento_cm - cx.largura_cm).abs() < 0.5 {
        return 0;
    }
    let max_nx_n = ((larg_disp + EPS) / cx.largura_cm).floor() as i32;
    let ny_n = ((prof_vao + EPS) / cx.comprimento_cm).floor() as i32;
    let ny_r = ((prof_vao + EPS) / cx.largura_cm).floor() as i32;
    if max_nx_n <= 1 || max_nx_n > 500 || ny_n <= 0 || ny_n > 500 || ny_r <= 0 || ny_r > 500 {
        return 0;
    }
    let d_n = (ny_n as f64) * cx.comprimento_cm;
    let d_r = (ny_r as f64) * cx.largura_cm;
    let max_d = d_n.max(d_r);
    let dy_n = ((max_d - d_n) / 2.0).max(0.0);
    let dy_r = ((max_d - d_r) / 2.0).max(0.0);
    let min_qtd = ((cap_norm.max(1) as f64) * 0.75).floor().max(2.0) as i32;

    let mut best = 0;
    for nx_n in 1..max_nx_n {
        let x_base = (nx_n as f64) * cx.largura_cm;
        let nx_r = (((larg_disp - x_base) + EPS) / cx.comprimento_cm).floor() as i32;
        if nx_r <= 0 || nx_r > 500 {
            continue;
        }
        let mut rects = grade_rects(nx_n, ny_n, cx.largura_cm, cx.comprimento_cm, 0.0, dy_n);
        rects.extend(grade_rects(nx_r, ny_r, cx.comprimento_cm, cx.largura_cm, x_base, dy_r));
        let qtd = rects.len() as i32;
        if qtd >= min_qtd && apoio_espelhado_retangulos(&rects) {
            best = best.max(qtd);
        }
    }
    best
}

/// Gerador 2: faixas horizontais (k fileiras 0° + restante 90°, centralizadas em X).
fn melhor_lastro_faixas_horizontais(larg_disp: f64, prof_vao: f64, cx: &Caixa, cap_norm: i32) -> i32 {
    if !larg_disp.is_finite()
        || !prof_vao.is_finite()
        || !cx.largura_cm.is_finite()
        || !cx.comprimento_cm.is_finite()
        || larg_disp <= EPS
        || prof_vao <= EPS
        || cx.largura_cm <= EPS
        || cx.comprimento_cm <= EPS
    {
        return 0;
    }
    if (cx.comprimento_cm - cx.largura_cm).abs() < 0.5 {
        return 0;
    }
    let nx_n = ((larg_disp + EPS) / cx.largura_cm).floor() as i32;
    let nx_r = ((larg_disp + EPS) / cx.comprimento_cm).floor() as i32;
    let max_ny_n = ((prof_vao + EPS) / cx.comprimento_cm).floor() as i32;
    if nx_n <= 0 || nx_n > 500 || nx_r <= 0 || nx_r > 500 || max_ny_n <= 1 || max_ny_n > 500 {
        return 0;
    }
    let w_n = (nx_n as f64) * cx.largura_cm;
    let w_r = (nx_r as f64) * cx.comprimento_cm;
    let max_w = w_n.max(w_r);
    let dx_n = ((max_w - w_n) / 2.0).max(0.0);
    let dx_r = ((max_w - w_r) / 2.0).max(0.0);
    let min_qtd = ((cap_norm.max(1) as f64) * 0.75).floor().max(2.0) as i32;

    let mut best = 0;
    for ny_n in 1..max_ny_n {
        let y_base = (ny_n as f64) * cx.comprimento_cm;
        let ny_r = (((prof_vao - y_base) + EPS) / cx.largura_cm).floor() as i32;
        if ny_r <= 0 || ny_r > 500 {
            continue;
        }
        let mut rects = grade_rects(nx_n, ny_n, cx.largura_cm, cx.comprimento_cm, dx_n, 0.0);
        rects.extend(grade_rects(nx_r, ny_r, cx.comprimento_cm, cx.largura_cm, dx_r, y_base));
        let qtd = rects.len() as i32;
        if qtd >= min_qtd && apoio_espelhado_retangulos(&rects) {
            best = best.max(qtd);
        }
    }
    best
}

/// Gerador 3: alternância clássica camada ímpar 0° × camada par 90° para caixas retangulares.
fn melhor_lastro_alternado_90(larg_disp: f64, prof_vao: f64, cx: &Caixa, cap_norm: i32) -> i32 {
    if !larg_disp.is_finite()
        || !prof_vao.is_finite()
        || !cx.largura_cm.is_finite()
        || !cx.comprimento_cm.is_finite()
        || larg_disp <= EPS
        || prof_vao <= EPS
        || cx.largura_cm <= EPS
        || cx.comprimento_cm <= EPS
    {
        return 0;
    }
    if (cx.comprimento_cm - cx.largura_cm).abs() < 0.5 {
        return 0;
    }
    let nx_n = ((larg_disp + EPS) / cx.largura_cm).floor() as i32;
    let ny_n = ((prof_vao + EPS) / cx.comprimento_cm).floor() as i32;
    let nx_r = ((larg_disp + EPS) / cx.comprimento_cm).floor() as i32;
    let ny_r = ((prof_vao + EPS) / cx.largura_cm).floor() as i32;
    if nx_n <= 0 || ny_n <= 0 || nx_r <= 0 || ny_r <= 0 || nx_n > 500 || ny_n > 500 || nx_r > 500 || ny_r > 500 {
        return 0;
    }
    let cap_alt = nx_n.saturating_mul(ny_n).min(nx_r.saturating_mul(ny_r));
    let min_qtd = ((cap_norm.max(1) as f64) * 0.75).floor().max(2.0) as i32;
    if cap_alt < min_qtd {
        return 0;
    }
    let norm_rects = grade_rects(nx_n, ny_n, cx.largura_cm, cx.comprimento_cm, 0.0, 0.0);
    let rot_rects = grade_rects(nx_r, ny_r, cx.comprimento_cm, cx.largura_cm, 0.0, 0.0);
    let n_max_x = (nx_n as f64) * cx.largura_cm;
    let n_max_y = (ny_n as f64) * cx.comprimento_cm;
    let r_max_x = (nx_r as f64) * cx.comprimento_cm;
    let r_max_y = (ny_r as f64) * cx.largura_cm;
    let sh_w = n_max_x.max(r_max_x).min(larg_disp);
    let sh_d = n_max_y.max(r_max_y).min(prof_vao);
    let Some(norm_cent) = centralizar_grade_sobre(&norm_rects, sh_w, sh_d, larg_disp, prof_vao)
    else {
        return 0;
    };
    let Some(rot_cent) = centralizar_grade_sobre(&rot_rects, sh_w, sh_d, larg_disp, prof_vao)
    else {
        return 0;
    };
    if layouts_diferentes(&norm_cent, &rot_cent)
        && verificar_apoio_camada(&norm_cent, &rot_cent, MIN_APOIO_AMARRACAO)
        && verificar_apoio_camada(&rot_cent, &norm_cent, MIN_APOIO_AMARRACAO)
        && cruza_juntas_reais(&norm_cent, &rot_cent)
    {
        cap_alt
    } else {
        0
    }
}

/// Gerador 4: amarração por transpasse / tijolinho (brick-bond) para caixas quadradas ou blocos sem giro 90°.
fn melhor_lastro_transpasse(larg_disp: f64, prof_vao: f64, cx: &Caixa, cap_norm: i32) -> i32 {
    if !larg_disp.is_finite()
        || !prof_vao.is_finite()
        || !cx.largura_cm.is_finite()
        || !cx.comprimento_cm.is_finite()
        || larg_disp <= EPS
        || prof_vao <= EPS
        || cx.largura_cm <= EPS
        || cx.comprimento_cm <= EPS
    {
        return 0;
    }
    let max_nx = ((larg_disp + EPS) / cx.largura_cm).floor() as i32;
    let max_ny = ((prof_vao + EPS) / cx.comprimento_cm).floor() as i32;
    if max_nx <= 0 || max_ny <= 0 || max_nx > 500 || max_ny > 500 {
        return 0;
    }
    let min_qtd = ((max_nx.saturating_mul(max_ny).max(cap_norm).max(1) as f64) * 0.85)
        .ceil()
        .max(2.0);
    let min_dx = (cx.largura_cm * MIN_CRUZAMENTO_JUNTA).max(1.2);
    let min_dy = (cx.comprimento_cm * MIN_CRUZAMENTO_JUNTA).max(1.2);
    let grades = [
        (max_nx, max_ny),
        (max_nx, (max_ny - 1).max(1)),
        ((max_nx - 1).max(1), max_ny),
    ];

    let mut best = 0;
    for &(nx_use, ny_use) in &grades {
        let total_grade = nx_use.saturating_mul(ny_use);
        if nx_use < 1 || ny_use < 1 || (nx_use < 2 && ny_use < 2) || (total_grade as f64) < min_qtd {
            continue;
        }
        let slack_x = larg_disp - (nx_use as f64) * cx.largura_cm;
        let slack_y = prof_vao - (ny_use as f64) * cx.comprimento_cm;
        let dx_opt = (ny_use >= 2 && slack_x >= min_dx - EPS).then(|| slack_x.min(cx.largura_cm * 0.14));
        let dy_opt = (nx_use >= 2 && slack_y >= min_dy - EPS).then(|| slack_y.min(cx.comprimento_cm * 0.14));

        for &(dx_v, dy_v) in &[(dx_opt, None), (None, dy_opt)] {
            if dx_v.is_none() && dy_v.is_none() {
                continue;
            }
            let (dx, dy) = (dx_v.unwrap_or(0.0), dy_v.unwrap_or(0.0));
            if dx > 0.0 && dx < min_dx - EPS {
                continue;
            }
            if dy > 0.0 && dy < min_dy - EPS {
                continue;
            }
            let mut rects = Vec::with_capacity(total_grade as usize);
            for ix in 0..nx_use {
                for iy in 0..ny_use {
                    rects.push(Rect2d {
                        x: (ix as f64) * cx.largura_cm + if iy % 2 == 1 { dx } else { 0.0 },
                        y: (iy as f64) * cx.comprimento_cm + if ix % 2 == 1 { dy } else { 0.0 },
                        w: cx.largura_cm,
                        h: cx.comprimento_cm,
                    });
                }
            }
            let cabe = rects.iter().all(|r| {
                r.x >= -EPS && r.x + r.w <= larg_disp + EPS && r.y >= -EPS && r.y + r.h <= prof_vao + EPS
            });
            if cabe && !retangulos_sobrepostos(&rects) && apoio_espelhado_retangulos(&rects) {
                best = best.max(rects.len() as i32);
                break;
            }
        }
    }
    best
}

fn melhor_amarracao_lastro(larg_disp: f64, prof_vao: f64, cx: &Caixa, cap_norm: i32) -> (i32, bool) {
    let best_rot = melhor_lastro_faixas_verticais(larg_disp, prof_vao, cx, cap_norm)
        .max(melhor_lastro_faixas_horizontais(larg_disp, prof_vao, cx, cap_norm))
        .max(melhor_lastro_alternado_90(larg_disp, prof_vao, cx, cap_norm));
    if best_rot > 0 {
        return (best_rot, true);
    }
    let best_trans = melhor_lastro_transpasse(larg_disp, prof_vao, cx, cap_norm);
    (best_trans, best_trans > 0)
}

#[derive(Debug, Clone)]
pub struct MelhorLastro {
    pub orientacao_efetiva: String,
    pub caixas_por_lastro: i32,
    pub caixas_comp: i32,
    pub largura_caixa_efetiva_cm: f64,
    pub profundidade_caixa_efetiva_cm: f64,
    pub amarrado: bool,
}

/// Avalia orientações (0°, 90° e amarração mista/transpasse) dentro da largura e profundidade do vão.
/// Em modo `"auto"`, NUNCA promove silenciosamente `"normal"` para `"rotacionado"` (evita estouro em vãos multi-produto).
pub fn calcular_melhor_lastro_faixa(
    largura_disponivel_cm: f64,
    profundidade_vao_cm: f64,
    cx: &Caixa,
    fileiras_largura: i32,
    orientacao_modo: &str,
    palete_inteiro: bool,
) -> MelhorLastro {
    let fil = fileiras_largura.max(1);
    let modo = normalizar_orientacao_modo(Some(orientacao_modo));
    if !largura_disponivel_cm.is_finite()
        || !profundidade_vao_cm.is_finite()
        || !cx.largura_cm.is_finite()
        || !cx.comprimento_cm.is_finite()
        || largura_disponivel_cm <= EPS
        || profundidade_vao_cm <= EPS
        || cx.largura_cm <= EPS
        || cx.comprimento_cm <= EPS
    {
        return MelhorLastro {
            orientacao_efetiva: "normal".into(),
            caixas_por_lastro: 0,
            caixas_comp: 0,
            largura_caixa_efetiva_cm: if cx.largura_cm.is_finite() { cx.largura_cm.max(0.0) } else { 0.0 },
            profundidade_caixa_efetiva_cm: if cx.comprimento_cm.is_finite() { cx.comprimento_cm.max(0.0) } else { 0.0 },
            amarrado: false,
        };
    }

    let comp_norm = caixas_comprimento(profundidade_vao_cm, cx.comprimento_cm);
    let cap_norm = fil.saturating_mul(comp_norm.max(0));

    let comp_rot = if cx.pode_girar {
        caixas_comprimento(profundidade_vao_cm, cx.largura_cm)
    } else {
        0
    };
    let larg_rot_cabe = if cx.pode_girar && cx.comprimento_cm > EPS {
        ((largura_disponivel_cm + EPS) / cx.comprimento_cm).floor() as i32
    } else {
        0
    };
    let cap_rot = if larg_rot_cabe >= fil {
        fil.saturating_mul(comp_rot.max(0))
    } else {
        0
    };

    let (best_amar_qtd, best_amar_mista) = if cx.pode_girar
        && (palete_inteiro || modo == "amarracao")
    {
        melhor_amarracao_lastro(largura_disponivel_cm, profundidade_vao_cm, cx, cap_norm)
    } else {
        (0, false)
    };

    let escolhido = match modo.as_str() {
        "normal" => "normal",
        "rotacionado" if cx.pode_girar && cap_rot > 0 => "rotacionado",
        "amarracao" if cx.pode_girar && best_amar_qtd > 0 => "amarracao",
        _ if palete_inteiro && cx.pode_girar && best_amar_qtd > 0 => "amarracao",
        _ => "normal",
    };

    match escolhido {
        "amarracao" => MelhorLastro {
            orientacao_efetiva: "amarracao".into(),
            caixas_por_lastro: best_amar_qtd.max(1),
            caixas_comp: (best_amar_qtd.max(1) / fil).max(1),
            largura_caixa_efetiva_cm: cx.largura_cm,
            profundidade_caixa_efetiva_cm: cx.comprimento_cm,
            amarrado: best_amar_mista,
        },
        "rotacionado" => MelhorLastro {
            orientacao_efetiva: "rotacionado".into(),
            caixas_por_lastro: cap_rot.max(0),
            caixas_comp: comp_rot.max(0),
            largura_caixa_efetiva_cm: cx.comprimento_cm,
            profundidade_caixa_efetiva_cm: cx.largura_cm,
            amarrado: false,
        },
        _ => MelhorLastro {
            orientacao_efetiva: "normal".into(),
            caixas_por_lastro: cap_norm.max(0),
            caixas_comp: comp_norm.max(0),
            largura_caixa_efetiva_cm: cx.largura_cm,
            profundidade_caixa_efetiva_cm: cx.comprimento_cm,
            amarrado: false,
        },
    }
}

#[derive(Debug, Clone)]
pub struct GeometriaAlocacao {
    pub caixas_comp: i32,
    pub max_cam: i32,
    pub total_caixas: i32,
    pub total_unidades: i32,
    pub largura_ocupada_cm: f64,
    pub altura_ocupada_cm: f64,
    pub estouro_altura: bool,
    pub cobertura_meses: Option<f64>,
    pub orientacao_efetiva: String,
    pub modo_pedido: String,
    pub modo_aplicado: String,
    pub motivo_aplicacao: String,
    pub amarrado: bool,
    pub palete_inteiro: bool,
    pub volume_ocupado_m3: f64,
}

/// Função canônica única para leitura de orientação/amarração e cálculo geométrico de alocações salvas
/// (usada por `carregar_painel`, `carregar_estruturas`, `EstadoSugestao` e conferência 3D).
#[allow(clippy::too_many_arguments)]
pub fn resolver_geometria_leitura(
    pos: &Posicao,
    cx_ref: Option<&Caixa>,
    fileiras_largura: i32,
    camadas_altura: i32,
    qtde_cx: Option<i32>,
    media_mensal_total: f64,
    orientacao_modo: &str,
    unico_na_base: bool,
    folga_largura_cm: f64,
) -> GeometriaAlocacao {
    let ori = normalizar_orientacao_modo(Some(orientacao_modo));
    let larg_util = largura_util_vao(pos.largura_cm, folga_largura_cm);
    let palete_inteiro = unico_na_base
        && matches!(ori.as_str(), "amarracao" | "auto" | "normal")
        && cx_ref.is_some_and(|c| {
            let w_norm = (fileiras_largura as f64) * c.largura_cm;
            let max_fil = if c.largura_cm > EPS {
                ((larg_util + EPS) / c.largura_cm).floor() as i32
            } else {
                1
            };
            w_norm >= pos.largura_cm * 0.65 || fileiras_largura >= max_fil.max(1)
        });
    let modo_leitura = if (ori == "auto" || ori == "normal")
        && cx_ref.is_some_and(|c| c.pode_girar)
        && camadas_altura >= 2
        && (palete_inteiro || fileiras_largura >= 2)
    {
        "amarracao"
    } else {
        ori.as_str()
    };

    calcular_geometria_alocacao_com_modo_e_folga(
        pos,
        cx_ref,
        fileiras_largura,
        camadas_altura,
        qtde_cx,
        media_mensal_total,
        modo_leitura,
        palete_inteiro,
        folga_largura_cm,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn calcular_geometria_alocacao_com_modo(
    pos: &Posicao,
    caixa: Option<&Caixa>,
    fileiras_largura: i32,
    camadas_altura: i32,
    qtde_cx: Option<i32>,
    media_mensal_total: f64,
    orientacao_modo: &str,
    palete_inteiro: bool,
) -> GeometriaAlocacao {
    calcular_geometria_alocacao_com_modo_e_folga(
        pos,
        caixa,
        fileiras_largura,
        camadas_altura,
        qtde_cx,
        media_mensal_total,
        orientacao_modo,
        palete_inteiro,
        0.0,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn calcular_geometria_alocacao_com_modo_e_folga(
    pos: &Posicao,
    caixa: Option<&Caixa>,
    fileiras_largura: i32,
    camadas_altura: i32,
    qtde_cx: Option<i32>,
    media_mensal_total: f64,
    orientacao_modo: &str,
    palete_inteiro: bool,
    folga_largura_cm: f64,
) -> GeometriaAlocacao {
    let Some(cx) = caixa else {
        return GeometriaAlocacao {
            caixas_comp: 0,
            max_cam: 0,
            total_caixas: 0,
            total_unidades: 0,
            largura_ocupada_cm: 0.0,
            altura_ocupada_cm: 0.0,
            estouro_altura: false,
            cobertura_meses: None,
            orientacao_efetiva: "normal".into(),
            modo_pedido: normalizar_orientacao_modo(Some(orientacao_modo)),
            modo_aplicado: "normal".into(),
            motivo_aplicacao: "Produto sem caixa vinculada".into(),
            amarrado: false,
            palete_inteiro,
            volume_ocupado_m3: 0.0,
        };
    };
    let fileiras_eff = fileiras_largura.max(1);
    let max_cam = max_camadas(pos.altura_cm, cx.altura_cm, cx.empilhamento_max);
    let camadas_eff = camadas_altura.max(1);
    let modo_norm = normalizar_orientacao_modo(Some(orientacao_modo));
    let modo_efetivo_entrada = if !cx.pode_girar && (modo_norm == "amarracao" || modo_norm == "rotacionado") {
        "normal"
    } else {
        modo_norm.as_str()
    };
    let largura_util = largura_util_vao(pos.largura_cm, folga_largura_cm);
    let tentar_amarracao = cx.pode_girar
        && camadas_eff >= 2
        && (palete_inteiro || fileiras_eff >= 2)
        && (modo_efetivo_entrada == "amarracao" || modo_efetivo_entrada == "auto");

    let (largura_para_lastro, lastro) = if tentar_amarracao {
        if palete_inteiro {
            let l = calcular_melhor_lastro_faixa(
                largura_util,
                pos.comprimento_cm,
                cx,
                fileiras_eff,
                "amarracao",
                true,
            );
            (largura_util, l)
        } else {
            let larg_exata = ((fileiras_eff as f64) * cx.largura_cm).min(largura_util);
            let l_ex = calcular_melhor_lastro_faixa(
                larg_exata,
                pos.comprimento_cm,
                cx,
                fileiras_eff,
                "amarracao",
                false,
            );
            if l_ex.amarrado && l_ex.caixas_por_lastro > 0 {
                (larg_exata, l_ex)
            } else {
                let larg_folga = ((fileiras_eff.max(2) as f64) * cx.largura_cm + 6.0).min(largura_util);
                let l_fol = calcular_melhor_lastro_faixa(
                    larg_folga,
                    pos.comprimento_cm,
                    cx,
                    fileiras_eff,
                    "amarracao",
                    false,
                );
                if l_fol.amarrado && l_fol.caixas_por_lastro > 0 {
                    (larg_folga, l_fol)
                } else {
                    let l_norm = calcular_melhor_lastro_faixa(
                        pos.largura_cm,
                        pos.comprimento_cm,
                        cx,
                        fileiras_eff,
                        "normal",
                        false,
                    );
                    (larg_exata, l_norm)
                }
            }
        }
    } else {
        let modo_fallback = if modo_efetivo_entrada == "amarracao" {
            "normal"
        } else {
            modo_efetivo_entrada
        };
        let l = calcular_melhor_lastro_faixa(
            pos.largura_cm,
            pos.comprimento_cm,
            cx,
            fileiras_eff,
            modo_fallback,
            palete_inteiro,
        );
        (pos.largura_cm, l)
    };
    let total_caixas = if lastro.orientacao_efetiva == "amarracao" {
        lastro.caixas_por_lastro.saturating_mul(camadas_eff)
    } else {
        fileiras_eff
            .saturating_mul(lastro.caixas_comp.max(0))
            .saturating_mul(camadas_eff)
    };
    let total_unidades = qtde_cx
        .filter(|&q| q > 0)
        .map(|q| total_caixas.saturating_mul(q))
        .unwrap_or(0);
    let largura_ocupada_cm = if lastro.orientacao_efetiva == "amarracao" {
        arred2(largura_para_lastro)
    } else if lastro.largura_caixa_efetiva_cm.is_finite() {
        (fileiras_eff as f64) * lastro.largura_caixa_efetiva_cm.max(0.0)
    } else {
        0.0
    };
    let cx_h = if cx.altura_cm.is_finite() { cx.altura_cm.max(0.0) } else { 0.0 };
    let cx_c = if cx.comprimento_cm.is_finite() { cx.comprimento_cm.max(0.0) } else { 0.0 };
    let cx_l = if cx.largura_cm.is_finite() { cx.largura_cm.max(0.0) } else { 0.0 };
    let pos_h = if pos.altura_cm.is_finite() { pos.altura_cm.max(0.0) } else { 0.0 };
    let altura_ocupada_cm = (camadas_eff as f64) * cx_h;
    let estouro_altura = pos_h > 0.0 && altura_ocupada_cm > pos_h + EPS;
    let cobertura_meses = if media_mensal_total.is_finite() && media_mensal_total > 0.0 && total_unidades > 0 {
        Some(total_unidades as f64 / media_mensal_total)
    } else {
        None
    };
    let volume_unitario_m3 = (cx_h * cx_c * cx_l) / 1_000_000.0;
    let volume_ocupado_m3 = arred4((total_caixas.max(0) as f64) * volume_unitario_m3);

    let amarrado_real = lastro.amarrado && camadas_eff >= 2;
    let modo_aplicado = if amarrado_real && lastro.orientacao_efetiva == "amarracao" {
        "amarracao".to_string()
    } else if lastro.orientacao_efetiva == "rotacionado" && cx.pode_girar {
        "rotacionado".to_string()
    } else {
        "normal".to_string()
    };
    let motivo_aplicacao = if !cx.pode_girar && (modo_norm == "amarracao" || modo_norm == "rotacionado") {
        format!("Solicitado {modo_norm}, mas caixa não permite giro (podeGirar=false); aplicado alinhado (normal)")
    } else if modo_norm == "amarracao" && modo_aplicado != "amarracao" {
        if camadas_eff < 2 {
            "Camada única (< 2 camadas): amarração não aplicável; aplicado normal".into()
        } else if (cx.comprimento_cm - cx.largura_cm).abs() < 0.5 {
            "Caixa quadrada sem defasagem segura para cruzar juntas; aplicado normal".into()
        } else if !palete_inteiro && fileiras_eff < 2 {
            "Faixa de 1 fileira sem trava cruzada segura; aplicado normal".into()
        } else {
            "Amarração sem apoio ≥ 80% ou trava cruzada real neste vão; aplicado normal".into()
        }
    } else if !cx.pode_girar {
        "Caixa não permite giro (podeGirar=false); alinhado normal".into()
    } else if modo_aplicado == "amarracao" {
        "Amarração cruzada ativa entre camadas (apoio ≥ 80%)".into()
    } else if modo_aplicado == "rotacionado" {
        "Caixa girada 90° no estrado".into()
    } else if camadas_eff < 2 {
        "Camada única (1 camada): aplicado alinhado normal".into()
    } else {
        "Alinhado normal".into()
    };

    GeometriaAlocacao {
        caixas_comp: lastro.caixas_comp,
        max_cam,
        total_caixas,
        total_unidades,
        largura_ocupada_cm,
        altura_ocupada_cm,
        estouro_altura,
        cobertura_meses,
        orientacao_efetiva: lastro.orientacao_efetiva,
        modo_pedido: modo_norm,
        modo_aplicado,
        motivo_aplicacao,
        amarrado: amarrado_real,
        palete_inteiro,
        volume_ocupado_m3,
    }
}

pub fn calcular_geometria_alocacao(
    pos: &Posicao,
    caixa: Option<&Caixa>,
    fileiras_largura: i32,
    camadas_altura: i32,
    qtde_cx: Option<i32>,
    media_mensal_total: f64,
) -> GeometriaAlocacao {
    calcular_geometria_alocacao_com_modo(
        pos,
        caixa,
        fileiras_largura,
        camadas_altura,
        qtde_cx,
        media_mensal_total,
        "normal",
        false,
    )
}

/// Validação física para empilhar uma pilha de caixas (`topo`) diretamente sobre outra (`base`) no mesmo palete.
/// Exige: caber na altura livre, peso/classe não crescente (pesada embaixo, leve/kit em cima),
/// zero balanço para fora da base (`<= 0,5 cm`) e apoio ≥ 85%.
pub fn validar_empilhamento_misto(
    base_w: f64,
    base_d: f64,
    base_h: f64,
    base_peso_cx: Option<f64>,
    base_classe: &str,
    topo_w: f64,
    topo_d: f64,
    topo_h: f64,
    topo_peso_cx: Option<f64>,
    topo_classe: &str,
    altura_vao_cm: f64,
) -> (bool, f64, Option<String>) {
    if !base_w.is_finite()
        || !base_d.is_finite()
        || !base_h.is_finite()
        || !topo_w.is_finite()
        || !topo_d.is_finite()
        || !topo_h.is_finite()
        || !altura_vao_cm.is_finite()
        || base_w <= EPS
        || base_d <= EPS
        || base_h <= EPS
        || topo_w <= EPS
        || topo_d <= EPS
        || topo_h <= EPS
        || altura_vao_cm <= EPS
    {
        return (false, 0.0, Some("Dimensões da caixa insuficientes para apoio".into()));
    }
    if base_h + topo_h > altura_vao_cm + EPS {
        return (
            false,
            0.0,
            Some(format!(
                "Estouro na altura do vão ({:.1} + {:.1} > {:.1} cm)",
                base_h, topo_h, altura_vao_cm
            )),
        );
    }
    if base_classe == "topo" {
        return (
            false,
            0.0,
            Some("Caixa frágil/kit na base: não suporta outra pilha em cima".into()),
        );
    }
    if topo_classe == "base" && base_classe != "base" {
        return (
            false,
            0.0,
            Some("Caixa pesada em cima de caixa padrão: risco de esmagamento".into()),
        );
    }
    if let (Some(pb), Some(pt)) = (
        base_peso_cx.filter(|v| v.is_finite() && *v > 0.0),
        topo_peso_cx.filter(|v| v.is_finite() && *v >= 0.0),
    ) {
        if pt > pb * 1.05 {
            return (
                false,
                0.0,
                Some(format!(
                    "Caixa superior ({:.1} kg) é mais pesada que a base ({:.1} kg)",
                    pt, pb
                )),
            );
        }
    }
    let area_topo = topo_w * topo_d;
    let inter_w = base_w.min(topo_w);
    let inter_d = base_d.min(topo_d);
    let apoio_pct = ((inter_w * inter_d) / area_topo * 100.0).min(100.0);
    if topo_w > base_w + 0.5 || topo_d > base_d + 0.5 {
        return (
            false,
            arred2(apoio_pct),
            Some(format!(
                "Balanço lateral para fora da base ({topo_w:.1}×{topo_d:.1} > {base_w:.1}×{base_d:.1} cm)"
            )),
        );
    }
    if apoio_pct < 85.0 - EPS {
        return (
            false,
            arred2(apoio_pct),
            Some(format!("Apoio insuficiente ({:.0}% < 85% mínimo)", apoio_pct)),
        );
    }
    (true, arred2(apoio_pct), None)
}

fn profundidade_caixa_orientacao(it: &AlocacaoItemView) -> f64 {
    let raw = match it.orientacao_efetiva.as_str() {
        "rotacionado" => it.caixa_largura_cm,
        _ => it.caixa_comprimento_cm,
    };
    raw.filter(|v| v.is_finite() && *v > 0.0).unwrap_or(20.0)
}

/// Consolida cubagem real (`m³` e `%`), área de lastro (`%`), coordenadas verticais (`z_base_cm`)
/// e estabilidade física (amarração / empilhamento misto / esbeltez) do vão.
pub fn avaliar_estabilidade_vao(
    pos: &Posicao,
    itens: &mut [AlocacaoItemView],
    peso_cx_por_prod: &HashMap<String, f64>,
    classe_por_prod: &HashMap<String, String>,
) -> (f64, f64, f64, f64, String, String) {
    let pos_w = if pos.largura_cm.is_finite() { pos.largura_cm.max(0.0) } else { 0.0 };
    let pos_d = if pos.comprimento_cm.is_finite() { pos.comprimento_cm.max(0.0) } else { 0.0 };
    let pos_h = if pos.altura_cm.is_finite() { pos.altura_cm.max(0.0) } else { 0.0 };
    let volume_vao_m3 = arred4((pos_w * pos_d * pos_h) / 1_000_000.0);
    if itens.is_empty() {
        return (volume_vao_m3, 0.0, 0.0, 0.0, "vazio".into(), "Vão livre".into());
    }

    struct BaseGeo {
        w: f64,
        d: f64,
        h: f64,
        peso_cx: Option<f64>,
        classe: String,
    }

    let mut bases_geo: HashMap<String, BaseGeo> = HashMap::new();
    let mut area_base_cm2 = 0.0;
    let area_vao_cm2 = (pos_w * pos_d).max(1.0);

    for it in itens.iter() {
        if it.empilhado_sobre.is_none() {
            let prof_cx = profundidade_caixa_orientacao(it);
            let w_occ = if it.largura_ocupada_cm.is_finite() {
                it.largura_ocupada_cm.max(0.0)
            } else {
                0.0
            };
            let h_occ = if it.altura_ocupada_cm.is_finite() {
                it.altura_ocupada_cm.max(0.0)
            } else {
                0.0
            };
            let d = (it.caixas_comprimento.max(1) as f64) * prof_cx;
            let d_eff = d.min(pos_d);
            area_base_cm2 += w_occ * d_eff;
            bases_geo.insert(
                it.produto_codigo.clone(),
                BaseGeo {
                    w: w_occ,
                    d: d_eff,
                    h: h_occ,
                    peso_cx: peso_cx_por_prod.get(&it.produto_codigo).copied(),
                    classe: classe_por_prod
                        .get(&it.produto_codigo)
                        .cloned()
                        .unwrap_or_else(|| "padrao".into()),
                },
            );
        }
    }

    let mut volume_ocupado_m3 = 0.0;
    let mut tem_misto = false;
    let mut tem_amarrado = false;
    let mut primeiro_alerta: Option<String> = None;

    for it in itens.iter_mut() {
        if it.volume_ocupado_m3.is_finite() && it.volume_ocupado_m3 > 0.0 {
            volume_ocupado_m3 += it.volume_ocupado_m3;
        }
        let it_w = if it.largura_ocupada_cm.is_finite() { it.largura_ocupada_cm.max(0.0) } else { 0.0 };
        let it_h = if it.altura_ocupada_cm.is_finite() { it.altura_ocupada_cm.max(0.0) } else { 0.0 };
        if let Some(ref base_cod) = it.empilhado_sobre {
            tem_misto = true;
            if let Some(base) = bases_geo.get(base_cod) {
                it.z_base_cm = base.h;
                it.estouro_altura = (base.h + it_h) > pos_h + EPS;
                let prof_topo = profundidade_caixa_orientacao(it);
                let d_topo = ((it.caixas_comprimento.max(1) as f64) * prof_topo).min(pos_d);
                let topo_peso = peso_cx_por_prod.get(&it.produto_codigo).copied();
                let topo_classe = classe_por_prod
                    .get(&it.produto_codigo)
                    .map(String::as_str)
                    .unwrap_or("padrao");
                let (ok, apoio, alerta) = validar_empilhamento_misto(
                    base.w,
                    base.d,
                    base.h,
                    base.peso_cx,
                    &base.classe,
                    it_w,
                    d_topo,
                    it_h,
                    topo_peso,
                    topo_classe,
                    pos_h,
                );
                it.apoio_pct = Some(apoio);
                if !ok {
                    it.alerta_estabilidade = alerta.clone();
                    if primeiro_alerta.is_none() {
                        primeiro_alerta = alerta;
                    }
                }
            } else {
                it.z_base_cm = 0.0;
                let msg = format!("Base {} ausente neste vão", base_cod);
                it.alerta_estabilidade = Some(msg.clone());
                if primeiro_alerta.is_none() {
                    primeiro_alerta = Some(msg);
                }
            }
        } else {
            it.z_base_cm = 0.0;
            it.apoio_pct = None;
            if it.amarrado {
                tem_amarrado = true;
            } else if it.camadas_altura >= 3 {
                let prof_cx = profundidade_caixa_orientacao(it);
                let d = ((it.caixas_comprimento.max(1) as f64) * prof_cx).max(1.0);
                let menor_lado = it_w.min(d).max(1.0);
                if it_h / menor_lado > 2.3 {
                    let msg = "Pilha estreita sem amarração (esbeltez > 2,3x)".to_string();
                    it.alerta_estabilidade = Some(msg.clone());
                    if primeiro_alerta.is_none() {
                        primeiro_alerta = Some(msg);
                    }
                }
            }
            if it.estouro_altura && it.alerta_estabilidade.is_none() {
                let msg = format!(
                    "Estouro de altura ({:.1} > {:.1} cm)",
                    it_h, pos_h
                );
                it.alerta_estabilidade = Some(msg.clone());
                if primeiro_alerta.is_none() {
                    primeiro_alerta = Some(msg);
                }
            }
        }
    }

    let volume_ocupado_m3 = arred4(volume_ocupado_m3);
    let cubagem_pct = if volume_vao_m3 > EPS {
        arred2(((volume_ocupado_m3 / volume_vao_m3) * 100.0).min(150.0))
    } else {
        0.0
    };
    let area_ocupada_pct = arred2(((area_base_cm2 / area_vao_cm2) * 100.0).min(150.0));

    let (status, resumo) = if let Some(alerta) = primeiro_alerta {
        ("alerta".into(), alerta)
    } else if tem_misto {
        (
            "misto_estavel".into(),
            "Empilhamento misto seguro (apoio ≥ 85%, peso decrescente)".into(),
        )
    } else if tem_amarrado {
        (
            "amarrado".into(),
            "Palete com amarração cruzada entre camadas".into(),
        )
    } else {
        (
            "coluna_estavel".into(),
            "Empilhamento em coluna estável".into(),
        )
    };

    (
        volume_vao_m3,
        volume_ocupado_m3,
        cubagem_pct,
        area_ocupada_pct,
        status,
        resumo,
    )
}

pub const TARA_CAIXA_PADRAO_KG: f64 = 0.4;
pub const TARA_PALETE_PBR_KG: f64 = 25.0;
pub const ALTURA_LIMITE_ACESSO_MANUAL_CM: f64 = 120.0;

pub fn arred2(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    let res = (v * 100.0).round() / 100.0;
    if res == 0.0 { 0.0 } else { res }
}

pub fn calcular_peso_caixa_estimado_kg(
    peso_bruto_manual_kg: Option<f64>,
    peso_unitario_kg: Option<f64>,
    qtde_cx: Option<i32>,
) -> Option<f64> {
    calcular_peso_caixa_com_tara_kg(peso_bruto_manual_kg, peso_unitario_kg, qtde_cx, None)
}

pub fn calcular_peso_caixa_com_tara_kg(
    peso_bruto_manual_kg: Option<f64>,
    peso_unitario_kg: Option<f64>,
    qtde_cx: Option<i32>,
    peso_tara_kg: Option<f64>,
) -> Option<f64> {
    if let Some(v) = peso_bruto_manual_kg.filter(|v| v.is_finite() && *v > 0.0) {
        return Some(arred2(v));
    }
    let u = peso_unitario_kg.filter(|v| v.is_finite() && *v > 0.0)?;
    let q = qtde_cx.filter(|&q| q > 0)?;
    let tara = peso_tara_kg
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(TARA_CAIXA_PADRAO_KG);
    Some(arred2(u * (q as f64) + tara))
}

pub fn classificar_empilhamento(
    peso_caixa_kg: Option<f64>,
    empilhamento_max: Option<i32>,
    eh_kit: bool,
) -> &'static str {
    if empilhamento_max.is_some_and(|e| e <= 2) || peso_caixa_kg.is_some_and(|p| p >= 12.0) {
        return "base";
    }
    if eh_kit || peso_caixa_kg.is_some_and(|p| p <= 3.0) {
        return "topo";
    }
    "padrao"
}

pub fn acesso_equipamento_por_cota(cota_base_cm: f64) -> &'static str {
    if cota_base_cm < ALTURA_LIMITE_ACESSO_MANUAL_CM - EPS {
        "manual"
    } else {
        "empilhadeira"
    }
}

pub fn calcular_cotas_base_andares(posicoes: &[Posicao]) -> HashMap<i32, f64> {
    let mut alt_por_andar: BTreeMap<i32, f64> = BTreeMap::new();
    for p in posicoes {
        alt_por_andar.entry(p.andar).or_insert(p.altura_cm);
    }
    let mut cotas = HashMap::new();
    let mut acum = 0.0;
    for (andar, h) in alt_por_andar {
        cotas.insert(andar, arred2(acum));
        acum += if h.is_finite() && h > 0.0 { h } else { 74.0 };
    }
    cotas
}

/// Determina a elegibilidade efetiva do produto para entrar no cálculo da Curva ABC,
/// lendo diretamente `produtos.tipo` (`apoio` fica fora por padrão; sem heurística por descrição).
pub fn elegibilidade_abc_efetiva(
    incluir_override: Option<bool>,
    prod_tipo: &str,
    vendas_total: f64,
    situacao: &str,
) -> (bool, Option<String>) {
    match incluir_override {
        Some(true) => (true, None),
        Some(false) => (false, Some("Excluído manualmente da ABC".into())),
        None => {
            if prod_tipo.trim() == "apoio" {
                (false, Some("Item de apoio (catálogo)".into()))
            } else if !vendas_total.is_finite() || vendas_total <= 0.0 {
                (false, Some("Sem vendas no período".into()))
            } else if situacao == "descontinuado" {
                (false, Some("Produto descontinuado".into()))
            } else {
                (true, None)
            }
        }
    }
}

/// Define o grupo de Curva ABC e dedicação de prateleira a partir dos atributos canônicos de `produtos`:
/// - `familia = "coloracao"` fica isolada no grupo `"coloracao"`.
/// - `tipo = "kit"` (ou `eh_kit`) fica separado em `"kits:<linha_base>"` (próximo à sua linha principal).
/// - Demais produtos usam sua linha principal (`linha_principal ?? linha_prefix`).
pub fn definir_grupo_alocacao(
    familia: Option<&str>,
    eh_kit: bool,
    linha_prefix: &str,
    linha_principal: Option<&str>,
    nome_linha_principal: &str,
) -> (String, String) {
    if familia.map(str::trim) == Some("coloracao") {
        return ("coloracao".to_string(), "Coloração".to_string());
    }
    let base = linha_principal
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(linha_prefix);
    let nome_base = if nome_linha_principal.trim().is_empty() {
        base
    } else {
        nome_linha_principal.trim()
    };
    if eh_kit {
        (format!("kits:{base}"), format!("Kits — {nome_base}"))
    } else {
        (base.to_string(), nome_base.to_string())
    }
}

/// Verifica se o produto pertence aos grupos/linhas permitidos em uma prateleira (vazio = livre para todas).
/// Coloração só entra em estantes com `"coloracao"`; Kits só entram com `"kits:<linha>"` ou `"kits"`.
pub fn produto_pertence_a_linhas(prod: &ProdutoDimensao, linhas_permitidas: &[String]) -> bool {
    if linhas_permitidas.is_empty() {
        return true;
    }
    if prod.eh_coloracao {
        return linhas_permitidas.iter().any(|allowed| allowed.trim() == "coloracao");
    }
    if prod.eh_kit {
        return linhas_permitidas.iter().any(|allowed| {
            let a = allowed.trim();
            a == "kits" || (!prod.grupo_alocacao.is_empty() && a == prod.grupo_alocacao)
        });
    }
    linhas_permitidas.iter().any(|allowed| {
        let a = allowed.trim();
        !a.is_empty()
            && (a == prod.grupo_alocacao
                || prod.linha_prefix == a
                || prod.linha_principal.as_deref() == Some(a)
                || prod.linha_prefix.starts_with(&format!("{a}.")))
    })
}

/// Retorna a dedicação efetiva de linhas/kits/coloração de um vão: se `pos.linhas_permitidas`
/// estiver preenchida, ela sobrescreve a da estrutura; se vazia, herda `linhas_estrutura`.
pub fn linhas_efetivas_vao<'a>(pos: &'a Posicao, linhas_estrutura: &'a [String]) -> &'a [String] {
    if !pos.linhas_permitidas.is_empty() {
        &pos.linhas_permitidas
    } else {
        linhas_estrutura
    }
}

/// Verifica se o produto é aceito por um vão específico considerando sua regra própria ou a da estrutura.
pub fn vao_aceita_produto(prod: &ProdutoDimensao, pos: &Posicao, linhas_estrutura: &[String]) -> bool {
    produto_pertence_a_linhas(prod, linhas_efetivas_vao(pos, linhas_estrutura))
}

/// Classifica os produtos elegíveis por Curva ABC (80% A, 95% B, 100% C) separadamente por `grupo_alocacao`
/// (Linha Principal, Kits da Linha ou Coloração). Itens com `incluir_abc_efetivo == false` recebem `"FORA"`.
pub fn aplicar_curva_abc(produtos: &mut [ProdutoDimensao]) {
    produtos.sort_by(|a, b| {
        b.incluir_abc_efetivo
            .cmp(&a.incluir_abc_efetivo)
            .then_with(|| {
                b.vendas_total
                    .partial_cmp(&a.vendas_total)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.codigo.cmp(&b.codigo))
    });

    let mut grupos: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (idx, p) in produtos.iter_mut().enumerate() {
        if !p.incluir_abc_efetivo {
            p.percentual_abc = 0.0;
            p.acumulado_abc = 0.0;
            p.curva_abc = "FORA".to_string();
            continue;
        }
        let lg = if !p.grupo_alocacao.trim().is_empty() {
            p.grupo_alocacao.trim().to_string()
        } else {
            p.linha_principal
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&p.linha_prefix)
                .to_string()
        };
        grupos.entry(lg).or_default().push(idx);
    }

    for (_linha, indices) in grupos {
        let soma_total: f64 = indices
            .iter()
            .map(|&i| {
                let v = produtos[i].vendas_total;
                if v.is_finite() { v.max(0.0) } else { 0.0 }
            })
            .sum();
        if !soma_total.is_finite() || soma_total <= 0.0 {
            for i in indices {
                produtos[i].percentual_abc = 0.0;
                produtos[i].acumulado_abc = 0.0;
                produtos[i].curva_abc = "C".to_string();
            }
            continue;
        }
        let mut acumulado = 0.0;
        for (pos, &i) in indices.iter().enumerate() {
            let v_raw = produtos[i].vendas_total;
            let v = if v_raw.is_finite() { v_raw.max(0.0) } else { 0.0 };
            let pct = (v / soma_total) * 100.0;
            acumulado = (acumulado + pct).min(100.0);
            produtos[i].percentual_abc = pct;
            produtos[i].acumulado_abc = acumulado;
            produtos[i].curva_abc = if v <= 0.0 {
                "C".to_string()
            } else if pos == 0 || acumulado <= 80.0 + EPS {
                "A".to_string()
            } else if acumulado <= 95.0 + EPS {
                "B".to_string()
            } else {
                "C".to_string()
            };
        }
    }
}

pub fn calcular_necessidades_caixas(
    media_varejo: f64,
    media_atacado: f64,
    media_total: f64,
    meta_meses: f64,
    qtde_cx: Option<i32>,
) -> (i32, i32, i32) {
    let Some(q) = qtde_cx.filter(|&q| q > 0) else {
        return (0, 0, 0);
    };
    let qf = q as f64;
    let mv = if media_varejo.is_finite() { media_varejo.max(0.0) } else { 0.0 };
    let ma = if media_atacado.is_finite() { media_atacado.max(0.0) } else { 0.0 };
    let mt = if media_total.is_finite() { media_total.max(0.0) } else { 0.0 };
    let meta = if meta_meses.is_finite() { meta_meses.max(0.0) } else { 0.0 };
    let picking = if mv > 0.0 {
        ((mv * meta) / qf).ceil().max(1.0) as i32
    } else if ma > 0.0 {
        // Item 100% atacado vai direto para o Pulmão sem ocupar andares manuais de varejo
        0
    } else if mt > 0.0 {
        1
    } else {
        0
    };
    let pulmao = if ma > 0.0 {
        ((ma * meta) / qf).ceil().max(1.0) as i32
    } else {
        0
    };
    (picking, pulmao, picking + pulmao)
}

/// Necessidade estável de Picking (em caixas) considerando pico P85 na proporção de varejo.
pub fn necessidade_picking_estavel(prod: &ProdutoDimensao) -> i32 {
    if prod.caixas_necessarias_picking <= 0 && prod.media_atacado > 0.0 {
        return 0;
    }
    let Some(q) = prod.qtde_cx_efetiva.filter(|&q| q > 0) else {
        return prod.caixas_necessarias_picking.max(0);
    };
    let mv = if prod.media_varejo.is_finite() { prod.media_varejo.max(0.0) } else { 0.0 };
    let mt = if prod.media_total.is_finite() { prod.media_total.max(0.0) } else { 0.0 };
    let p85 = if prod.demanda_pico_p85_mes.is_finite() { prod.demanda_pico_p85_mes.max(0.0) } else { 0.0 };
    let meta = if prod.meta_meses_efetiva.is_finite() { prod.meta_meses_efetiva.max(0.0) } else { 0.0 };

    let mut base = mv;
    if p85 > mt && mt > EPS {
        let prop_var = (mv / mt).clamp(0.0, 1.0);
        base = base.max(p85 * prop_var * 0.85);
    }
    if base > 0.0 {
        ((base * meta) / (q as f64)).ceil().max(1.0) as i32
    } else if prod.caixas_necessarias_picking > 0 {
        prod.caixas_necessarias_picking
    } else {
        0
    }
}

/// Classifica a estabilidade do Picking atual com banda de histerese ±30% sobre a necessidade estável.
pub fn classificar_estabilidade_picking(prod: &ProdutoDimensao, cap_pick_atual: i32) -> &'static str {
    if prod.situacao == "saindo_de_linha" {
        return "saindo";
    }
    if prod.situacao == "lancamento" && cap_pick_atual <= 0 {
        return "lancamento";
    }
    if cap_pick_atual <= 0 {
        return if prod.caixas_necessarias_picking > 0 {
            "sem_picking"
        } else {
            "estavel"
        };
    }
    let alvo = necessidade_picking_estavel(prod);
    if alvo <= 0 {
        return "revisar";
    }
    let alvo_f = alvo as f64;
    let cap_f = cap_pick_atual as f64;
    let lo = (alvo_f * 0.70).max(1.0);
    let hi = (alvo_f * 1.30).max(1.0);
    if cap_f >= lo - EPS && cap_f <= hi + EPS {
        "estavel"
    } else {
        "revisar"
    }
}

/// Dimensionamento real por estoque físico + OPs chegando − vendas em aberto (com teto por SKU).
pub fn calcular_alvo_estoque_caixas(
    estoque_atual: f64,
    op_pendente_unidades: i32,
    vendas_abertas_unidades: i32,
    considerar_ops: bool,
    qtde_cx: Option<i32>,
    teto_caixas_sku: i32,
) -> i32 {
    let Some(q) = qtde_cx.filter(|&q| q > 0) else {
        return 0;
    };
    let est_fisico = if estoque_atual.is_finite() {
        estoque_atual.max(0.0)
    } else {
        0.0
    };
    let vendas_abertas = vendas_abertas_unidades.max(0) as f64;
    let op_un = if considerar_ops {
        op_pendente_unidades.max(0) as f64
    } else {
        0.0
    };
    let liq_un = if considerar_ops && op_un > 0.0 {
        (est_fisico + op_un - vendas_abertas).max(op_un)
    } else {
        (est_fisico - vendas_abertas).max(0.0)
    };
    if liq_un <= EPS {
        0
    } else {
        ((liq_un / (q as f64)).ceil() as i32).min(teto_caixas_sku.max(1))
    }
}

/// Diagnóstico de completude cadastral de uma caixa (B1).
pub fn diagnosticar_completude_caixa(cx: &Caixa) -> (bool, Vec<String>) {
    let mut faltas: Vec<String> = Vec::new();
    if !cx.altura_cm.is_finite() || cx.altura_cm <= 0.5 || cx.altura_cm > 250.0 {
        faltas.push("Altura (cm)".into());
    }
    if !cx.comprimento_cm.is_finite() || cx.comprimento_cm <= 0.5 || cx.comprimento_cm > 250.0 {
        faltas.push("Comprimento (cm)".into());
    }
    if !cx.largura_cm.is_finite() || cx.largura_cm <= 0.5 || cx.largura_cm > 250.0 {
        faltas.push("Largura (cm)".into());
    }
    if cx.empilhamento_max <= 0 {
        faltas.push("Empilhamento máx.".into());
    }
    if cx
        .insumo_erp_codigo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_none()
    {
        faltas.push("Código ERP (9.04.xxx)".into());
    }
    if cx.peso_tara_kg.filter(|&v| v.is_finite() && v > 0.0).is_none() {
        faltas.push("Tara da caixa (kg)".into());
    }
    if let (Some(tara), Some(bruto)) = (cx.peso_tara_kg, cx.peso_bruto_kg) {
        if tara.is_finite() && bruto.is_finite() && tara > 0.0 && bruto > 0.0 && tara >= bruto {
            faltas.push("Tara maior ou igual ao peso bruto".into());
        }
    }
    (!faltas.is_empty(), faltas)
}

#[derive(Debug, Clone)]
pub struct AlocacaoExistente {
    pub id: String,
    pub posicao_id: String,
    pub produto_codigo: String,
    pub fileiras_largura: i32,
    pub camadas_altura: i32,
    pub fixado: bool,
    pub largura_ocupada_cm: f64,
    pub orientacao_modo: String,
    pub empilhado_sobre: Option<String>,
}

/// Extrai o valor de um campo `"Chave: Valor"` dentro de `stock_movements.details` separado por `|`.
pub fn extrair_campo_details_erp(details: &str, chave: &str) -> Option<String> {
    let prefixo = format!("{}:", chave.trim()).to_ascii_lowercase();
    for part in details.split('|') {
        let p = part.trim();
        let p_low = p.to_ascii_lowercase();
        if p_low.starts_with(&prefixo) {
            let val = p[prefixo.len()..].trim();
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

/// Lê `"Unidades: N"` de `stock_movements.details`, aceitando apenas `N > 1` (regra canônica: `1` é placeholder do ERP).
pub fn parse_unidades_details_erp(details: &str) -> Option<f64> {
    let raw = extrair_campo_details_erp(details, "Unidades")?;
    let val = raw.replace(',', ".").parse::<f64>().ok()?;
    if val.is_finite() && val > 1.0 {
        Some(val)
    } else {
        None
    }
}

/// Retorna true apenas para ordens ainda em aberto no ERP (`EN`, `PR`, `PP`, `PG`).
/// Exclui `EA` (finalizada/estoque atualizado), `CA` (cancelada), `FI`, `FP`, `CF`, `RP`, `LF`.
pub fn status_erp_op_aberto(status_erp: &str) -> bool {
    matches!(
        status_erp.trim().to_ascii_uppercase().as_str(),
        "EN" | "PR" | "PP" | "PG"
    )
}

/// Converte o código oficial de status do ERP em rótulo amigável e prioridade (1 = mais próxima da expedição).
pub fn rotulo_e_ordem_status_erp(status_erp: &str) -> (&'static str, i32) {
    match status_erp.trim().to_ascii_uppercase().as_str() {
        "EN" => ("Em Envase (EN)", 1),
        "PR" => ("Em Produção (PR)", 2),
        "PP" => ("Pré-Produção (PP)", 3),
        "PG" => ("Em Pesagem (PG)", 3),
        _ => ("Em Aberto", 9),
    }
}

/// Prioridade da etapa da OP para ordenação na Expedição (1 = mais próxima de chegar).
pub fn prioridade_etapa_op(etapa: &str) -> i32 {
    let s = etapa.trim();
    match s.to_ascii_uppercase().as_str() {
        "EN" => 1,
        "PR" => 2,
        "PP" | "PG" => 3,
        _ => match s {
            "Em Envase (EN)" | "Em Envase" | "Envase" | "Ordem Parcial" | "Rotulagem" => 1,
            "Em Produção (PR)" | "Em Produção" | "Liberado para Envase" => 2,
            "Pré-Produção (PP)" | "Pré-Produção" | "Em Pesagem (PG)" | "Em Pesagem" | "Produzido" => 3,
            _ => 9,
        },
    }
}

/// Converte o lote em unidades pendentes: prioriza quantidade programada em envase (> 1 un) ou kg / peso unitário.
pub fn calcular_unidades_op(
    kg: f64,
    prog_envase_un: Option<f64>,
    peso_unit_kg: Option<f64>,
    envasado_parcial: f64,
) -> i32 {
    let kg_ok = if kg.is_finite() { kg.max(0.0) } else { 0.0 };
    let env_ok = if envasado_parcial.is_finite() {
        envasado_parcial.max(0.0)
    } else {
        0.0
    };
    let bruto = if let Some(u) = prog_envase_un.filter(|&v| v.is_finite() && v > 1.0) {
        u.round()
    } else if let Some(pu) = peso_unit_kg.filter(|&v| v.is_finite() && v > 0.0) {
        (kg_ok / pu).round()
    } else {
        0.0
    };
    (bruto - env_ok).max(0.0).round() as i32
}

/// Avalia se o endereço atual comporta o estoque + caixas chegando de OP.
pub fn classificar_espaco_op(
    qtde_cx: Option<i32>,
    estoque_cx: Option<i32>,
    op_cx: i32,
    cap_alocada_cx: i32,
    tem_endereco: bool,
) -> (String, i32) {
    if qtde_cx.unwrap_or(0) <= 0 {
        return ("sem_qtde_cx".into(), 0);
    }
    if !tem_endereco {
        return ("sem_endereco".into(), op_cx.max(1));
    }
    let necessidade = estoque_cx.unwrap_or(0).max(0).saturating_add(op_cx.max(0));
    let deficit = necessidade.saturating_sub(cap_alocada_cx.max(0)).max(0);
    if deficit > 0 {
        ("falta_espaco".into(), deficit)
    } else {
        ("ok".into(), 0)
    }
}

fn score_ergonomia_paleteira(prod: &ProdutoDimensao, cota_base_cm: f64, papel_alvo: &str) -> i32 {
    let eh_chao = cota_base_cm <= 1.0;
    let eh_manual = acesso_equipamento_por_cota(cota_base_cm) == "manual";
    if papel_alvo == "picking" {
        if prod.classe_empilhamento == "base" {
            if eh_chao {
                0
            } else if eh_manual {
                2
            } else {
                8
            }
        } else if prod.curva_abc == "A" {
            if eh_manual { 0 } else { 6 }
        } else if prod.curva_abc == "B" {
            if eh_manual { 0 } else { 3 }
        } else if eh_manual {
            0
        } else {
            1
        }
    } else if prod.classe_empilhamento == "base" && !eh_manual {
        2
    } else {
        0
    }
}

fn descrever_motivo_escolha(
    prod: &ProdutoDimensao,
    pos: &Posicao,
    acesso: &str,
    papel_alvo: &str,
    considerar_ops: bool,
) -> String {
    if papel_alvo == "pulmao" {
        if considerar_ops && prod.op_pendente_caixas > 0 {
            return format!("Pulmão + OP (+{} cx)", prod.op_pendente_caixas);
        }
        return if pos.compartilhado_fracionado {
            "Pulmão compartilhado".into()
        } else {
            "Pulmão · excedente".into()
        };
    }
    if prod.classe_empilhamento == "base" && acesso == "manual" {
        return "Caixa pesada · acesso chão/manual".into();
    }
    if pos.compartilhado_fracionado && (prod.curva_abc == "C" || prod.eh_coloracao) {
        return format!("Curva {} · vão compartilhado", prod.curva_abc);
    }
    if acesso == "manual" {
        return format!("Curva {} · acesso manual", prod.curva_abc);
    }
    format!("Curva {} · picking", prod.curva_abc)
}

/// Indica se o vão está marcado como fora da medição real (sobra antiga a realocar e desativar).
pub fn eh_vao_fora_medicao_real(pos: &Posicao) -> bool {
    pos.observacoes
        .as_deref()
        .is_some_and(|obs| normalizar_texto(obs).contains("FORA DA MEDICAO REAL"))
}

fn vao_elegivel_sugestao(pos: &Posicao, papel: &str) -> bool {
    if eh_vao_fora_medicao_real(pos) {
        return false;
    }
    let tipo = pos.tipo_ocupacao.trim();
    pos.ativo && pos.papel == papel && (tipo.is_empty() || tipo == "padrao")
}

/// Ajusta o score do vão conforme o perfil Curva A/C e o marcador `compartilhado_fracionado`.
fn score_compartilhado(prod: &ProdutoDimensao, pos: &Posicao) -> i32 {
    if pos.compartilhado_fracionado {
        if !prod.eh_coloracao && prod.curva_abc == "A" {
            4
        } else {
            0
        }
    } else if !prod.eh_coloracao && prod.curva_abc == "C" {
        2
    } else if prod.eh_coloracao {
        1
    } else {
        0
    }
}

#[derive(Debug, Clone)]
struct BasePilhaSnapshot {
    produto_codigo: String,
    grupo_alocacao: String,
    familia: &'static str,
    peso_caixa_kg: Option<f64>,
    classe_empilhamento: String,
    w_cm: f64,
    d_cm: f64,
    h_ocupada_cm: f64,
    ja_tem_topo: bool,
}

/// Lê a família operacional diretamente de `produtos.familia` / `produtos.tipo` (cadastro mestre E2)
/// para agrupar itens semelhantes lado a lado no mesmo bloco, sem heurística por descrição.
pub fn familia_produto_alocacao(prod: &ProdutoDimensao) -> &'static str {
    if prod.eh_coloracao || prod.familia.as_deref() == Some("coloracao") {
        return "coloracao";
    }
    if prod.eh_kit || prod.tipo == "kit" {
        return "kit";
    }
    match prod.familia.as_deref().map(str::trim) {
        Some("tonalizante") => "tonalizante",
        Some("oxidante") | Some("po_descolorante") => "oxidante_po",
        Some("sache") => "sache",
        Some("oleo_reparador") => "oleo_reparador",
        Some("shampoo") => "shampoo",
        Some("condicionador") => "condicionador",
        Some("mascara") => "mascara",
        Some("bottox_alisante") => "bottox_alisante",
        Some("finalizador") => "finalizador_leavein",
        Some("corporal") => "corporal",
        _ => "outros",
    }
}

/// Extrai volume ou peso canônico da embalagem a partir da descrição do produto
/// (ex.: `"5L"` / `"5 l"` -> `("5000ml", 5000)`, `"1,5L"` -> `("1500ml", 1500)`, `"500G"` -> `("500g", 500)`).
/// Ignora números isolados sem unidade de embalagem (ex.: `"Nº 5"`, `"10"`, `"TINTURA 7.1"`).
pub fn assinatura_volume_embalagem(descricao: &str) -> Option<(String, u32)> {
    let chars: Vec<char> = descricao.chars().collect();
    let len = chars.len();
    let mut i = 0;

    while i < len {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        if i > 0 {
            let prev = chars[i - 1];
            let x_mult = (prev == 'x' || prev == 'X')
                && (i < 2 || chars[i - 2].is_ascii_digit() || !chars[i - 2].is_alphanumeric());
            if (prev.is_alphanumeric() && !x_mult) || prev == '.' || prev == ',' {
                i += 1;
                continue;
            }
        }

        let num_start = i;
        while i < len && chars[i].is_ascii_digit() {
            i += 1;
        }
        if i < len && (chars[i] == ',' || chars[i] == '.') && i + 1 < len && chars[i + 1].is_ascii_digit() {
            i += 1;
            while i < len && chars[i].is_ascii_digit() {
                i += 1;
            }
        }
        let num_end = i;
        if i < len && (chars[i] == '.' || chars[i] == ',') {
            continue;
        }

        while i < len && chars[i] == ' ' {
            i += 1;
        }
        if i >= len {
            break;
        }

        let c0 = chars[i].to_ascii_uppercase();
        let c1 = chars.get(i + 1).map(|c| c.to_ascii_uppercase());
        let (unidade, unit_len) = match (c0, c1) {
            ('M', Some('L')) => ("ml", 2),
            ('K', Some('G')) => ("kg", 2),
            ('L', _) => ("l", 1),
            ('G', _) => ("g", 1),
            _ => continue,
        };

        let after_unit = i + unit_len;
        if after_unit < len && chars[after_unit].is_alphanumeric() {
            continue;
        }

        let num_str: String = chars[num_start..num_end]
            .iter()
            .map(|&c| if c == ',' { '.' } else { c })
            .collect();
        let Ok(val) = num_str.parse::<f64>() else {
            continue;
        };
        if !val.is_finite() || val <= 0.0 {
            continue;
        }

        let (base_unit, fator) = match unidade {
            "l" => ("ml", 1000.0),
            "ml" => ("ml", 1.0),
            "kg" => ("g", 1000.0),
            "g" => ("g", 1.0),
            _ => continue,
        };
        let qtd_f = (val * fator).round();
        if !qtd_f.is_finite() || qtd_f < 1.0 || qtd_f > (u32::MAX as f64) {
            continue;
        }
        let qtd = qtd_f as u32;
        return Some((format!("{qtd}{base_unit}"), qtd));
    }
    None
}

fn rotulo_familia_alocacao(fam: &str) -> &'static str {
    match fam {
        "coloracao" => "Coloração",
        "tonalizante" => "Tonalizante",
        "kit" => "Kit",
        "sache" => "Sachê/Ampola",
        "oxidante_po" => "AOX/Descolorante",
        "oleo_reparador" => "Óleo/Reparador",
        "shampoo" => "Shampoo",
        "condicionador" => "Condicionador",
        "mascara" => "Máscara",
        "bottox_alisante" => "Bottox/Alisante",
        "finalizador_leavein" => "Finalizador",
        "corporal" => "Corporal",
        _ => "",
    }
}

fn score_vizinhanca_picking(coords: Option<&Vec<(i32, i32, i32)>>, pos: &Posicao) -> i32 {
    let Some(lista) = coords else {
        return 0;
    };
    if lista.is_empty() {
        return 0;
    }
    let mut melhor = i32::MAX;
    for &(a0, c0, _) in lista {
        let da = (pos.andar - a0).abs();
        let dc = (pos.coluna_ordem - c0).abs();
        let s = if da == 0 && dc == 0 {
            -5
        } else if da == 0 && dc == 1 {
            -3
        } else if da == 1 && dc == 0 {
            -2
        } else {
            (dc - 1).clamp(0, 4)
        };
        if s < melhor {
            melhor = s;
        }
    }
    melhor
}

fn tem_mesmo_par_vao(coords: Option<&Vec<(i32, i32, i32)>>, pos: &Posicao) -> bool {
    coords.is_some_and(|lista| {
        lista
            .iter()
            .any(|&(a0, c0, _)| a0 == pos.andar && c0 == pos.coluna_ordem)
    })
}

fn bonus_proximidade_volume_picking(coords: Option<&Vec<(i32, i32, i32)>>, pos: &Posicao) -> i32 {
    let Some(lista) = coords else {
        return 0;
    };
    let mut melhor = 0;
    for &(a0, c0, _) in lista {
        let da = (pos.andar - a0).abs();
        let dc = (pos.coluna_ordem - c0).abs();
        let bonus = if da == 0 && dc <= 1 {
            -3
        } else if da == 1 && dc == 0 {
            -1
        } else {
            0
        };
        if bonus < melhor {
            melhor = bonus;
        }
    }
    melhor
}

fn score_contiguity_pulmao(
    coords: Option<&Vec<(i32, i32, i32)>>,
    pos: &Posicao,
    peso_mesmo_par: i32,
    peso_mesmo_andar_lado: i32,
    peso_mesma_col_adj: i32,
    penalidade_longe_max: i32,
) -> (i32, bool) {
    let Some(lista) = coords else {
        return (0, false);
    };
    if lista.is_empty() {
        return (0, false);
    }
    let mut melhor = i32::MAX;
    let mut contiguo = false;
    for &(a0, c0, _) in lista {
        let da = (pos.andar - a0).abs();
        let dc = (pos.coluna_ordem - c0).abs();
        if (da == 0 && dc <= 1) || (dc == 0 && da <= 1) {
            contiguo = true;
        }
        let s = if da == 0 && dc == 0 {
            peso_mesmo_par
        } else if da == 0 && dc == 1 {
            peso_mesmo_andar_lado
        } else if da == 1 && dc == 0 {
            peso_mesma_col_adj
        } else if penalidade_longe_max > 0 {
            (dc * 3 + da * 2).min(penalidade_longe_max)
        } else {
            0
        };
        if s < melhor {
            melhor = s;
        }
    }
    (melhor, contiguo)
}

#[derive(Debug, Clone)]
struct EscolhaLastroVao {
    orientacao_modo: String,
    modo_pedido: String,
    modo_aplicado: String,
    motivo_aplicacao: String,
    estabilidade_status: String,
    apoio_pct: Option<f64>,
    fileiras: i32,
    caixas_comp: i32,
    camadas: i32,
    total_caixas: i32,
    largura_ocupada_cm: f64,
    profundidade_ocupada_cm: f64,
    altura_ocupada_cm: f64,
    amarrado: bool,
    volume_ocupado_m3: f64,
}

fn montar_opcao_plana(
    ori: &str,
    cx: &Caixa,
    fil: i32,
    comp: i32,
    w_cx: f64,
    d_cx: f64,
    livre_cm: f64,
    modo_pedido: &str,
    motivo: String,
) -> EscolhaLastroVao {
    let vol_un = (cx.altura_cm * cx.comprimento_cm * cx.largura_cm) / 1_000_000.0;
    let tot = fil * comp;
    EscolhaLastroVao {
        orientacao_modo: ori.into(),
        modo_pedido: modo_pedido.into(),
        modo_aplicado: ori.into(),
        motivo_aplicacao: motivo,
        estabilidade_status: "estavel".into(),
        apoio_pct: Some(100.0),
        fileiras: fil,
        caixas_comp: comp,
        camadas: 1,
        total_caixas: tot,
        largura_ocupada_cm: arred2((fil as f64) * w_cx).min(livre_cm),
        profundidade_ocupada_cm: arred2((comp as f64) * d_cx),
        altura_ocupada_cm: arred2(cx.altura_cm),
        amarrado: false,
        volume_ocupado_m3: arred4((tot as f64) * vol_un),
    }
}

fn escolher_melhor_encaixe_lastro(
    pos: &Posicao,
    largura_util_cm: f64,
    livre_cm: f64,
    usada_cm: f64,
    cx: &Caixa,
    camadas_override: Option<i32>,
    qtd_desejada: i32,
    _papel: &str,
) -> Option<EscolhaLastroVao> {
    let max_cam = max_camadas(pos.altura_cm, cx.altura_cm, cx.empilhamento_max);
    let cam = camadas_override
        .map(|ov| ov.clamp(1, max_cam.max(1)))
        .unwrap_or(max_cam);
    if max_cam <= 0 || cam <= 0 {
        return None;
    }

    let mut opcoes: Vec<EscolhaLastroVao> = Vec::new();
    let vol_un = (cx.altura_cm * cx.comprimento_cm * cx.largura_cm) / 1_000_000.0;

    if !cx.pode_girar {
        let (w_cx, d_cx) = (cx.largura_cm, cx.comprimento_cm);
        if w_cx > EPS && d_cx > EPS && livre_cm + EPS >= w_cx {
            let comp = caixas_comprimento(pos.comprimento_cm, d_cx);
            let max_fil = ((livre_cm + EPS) / w_cx).floor() as i32;
            if comp > 0 && max_fil > 0 {
                let desejadas = ((qtd_desejada.max(1) as f64) / ((comp * cam) as f64))
                    .ceil()
                    .max(1.0) as i32;
                let mut fil = desejadas.min(max_fil).max(1);
                let mut larg_add = (fil as f64) * w_cx;
                let d_occ = (comp as f64) * d_cx;
                let mut cam_eff = cam;
                if cam_eff >= 3 && ((cam_eff as f64) * cx.altura_cm) / larg_add.min(d_occ).max(1.0) > 2.3 {
                    if let Some(f2) = (fil + 1..=max_fil).find(|&f| {
                        let w2 = (f as f64) * w_cx;
                        w2 <= livre_cm + EPS
                            && ((cam_eff as f64) * cx.altura_cm) / w2.min(d_occ).max(1.0) <= 2.3
                    }) {
                        fil = f2;
                        larg_add = (fil as f64) * w_cx;
                    } else {
                        while cam_eff >= 3
                            && ((cam_eff as f64) * cx.altura_cm) / larg_add.min(d_occ).max(1.0) > 2.3
                        {
                            cam_eff -= 1;
                        }
                    }
                }
                if larg_add <= livre_cm + EPS {
                    let tot = fil * comp * cam_eff;
                    let est_st = if cam_eff >= 3
                        && ((cam_eff as f64) * cx.altura_cm) / larg_add.min(d_occ).max(1.0) > 2.3
                    {
                        "alerta"
                    } else {
                        "estavel"
                    };
                    opcoes.push(EscolhaLastroVao {
                        orientacao_modo: "normal".into(),
                        modo_pedido: "amarracao".into(),
                        modo_aplicado: "normal".into(),
                        motivo_aplicacao: "Caixa não permite giro 90° (podeGirar=false); aplicado normal".into(),
                        estabilidade_status: est_st.into(),
                        apoio_pct: Some(100.0),
                        fileiras: fil,
                        caixas_comp: comp,
                        camadas: cam_eff,
                        total_caixas: tot,
                        largura_ocupada_cm: arred2(larg_add).min(livre_cm),
                        profundidade_ocupada_cm: arred2(d_occ),
                        altura_ocupada_cm: arred2((cam_eff as f64) * cx.altura_cm),
                        amarrado: false,
                        volume_ocupado_m3: arred4((tot as f64) * vol_un),
                    });
                }
            }
        }
    } else {
        let orientations = ["normal", "rotacionado"];
        let mut tem_amarrado = false;
        let mut chaves_amar_vistas: HashSet<(i32, i32, i32)> = HashSet::new();

        for &ori in &orientations {
            let (w_cx, d_cx) = if ori == "rotacionado" {
                (cx.comprimento_cm, cx.largura_cm)
            } else {
                (cx.largura_cm, cx.comprimento_cm)
            };
            if w_cx <= EPS || d_cx <= EPS || livre_cm + EPS < w_cx {
                continue;
            }
            let comp = caixas_comprimento(pos.comprimento_cm, d_cx);
            let max_fil = ((livre_cm + EPS) / w_cx).floor() as i32;
            if comp <= 0 || max_fil <= 0 {
                continue;
            }

            // 1 camada (ou necessidade cabe em 1 fileira plana): plano normal/rotacionado
            if cam == 1 || qtd_desejada <= comp {
                let fil = if qtd_desejada <= comp {
                    1
                } else {
                    (((qtd_desejada.max(1) as f64) / (comp as f64)).ceil() as i32).clamp(1, max_fil)
                };
                let motivo = if cam < 2 {
                    "Camada única plana (altura do vão limitada a 1 camada)"
                } else {
                    "Camada única plana (sem empilhamento vertical)"
                };
                opcoes.push(montar_opcao_plana(
                    ori,
                    cx,
                    fil,
                    comp,
                    w_cx,
                    d_cx,
                    livre_cm,
                    ori,
                    motivo.into(),
                ));
                continue;
            }

            // >= 2 camadas: exige amarração (palete inteiro ou bloco parcial >= 2 fileiras em largura normal,
            // garantindo paridade exata com resolver_geometria_leitura)
            if ori == "normal" && max_fil >= 2 {
                let max_fil_full = ((largura_util_cm + EPS) / w_cx).floor() as i32;
                let desejadas = ((qtd_desejada.max(1) as f64) / ((comp * cam) as f64))
                    .ceil()
                    .max(1.0) as i32;
                for fil_cand in desejadas.min(max_fil).max(2)..=max_fil {
                    let pal_int_cand = usada_cm <= EPS && fil_cand >= max_fil_full;
                    let candidatos_larg = if pal_int_cand {
                        vec![largura_util_cm]
                    } else {
                        let larg_exata = ((fil_cand as f64) * w_cx).min(largura_util_cm);
                        let larg_folga = ((fil_cand as f64) * w_cx + 6.0).min(largura_util_cm);
                        if (larg_folga - larg_exata).abs() > 0.1 {
                            vec![larg_exata, larg_folga]
                        } else {
                            vec![larg_exata]
                        }
                    };
                    for larg_bloco in candidatos_larg {
                        if larg_bloco > livre_cm + EPS {
                            continue;
                        }
                        let lastro_amar = calcular_melhor_lastro_faixa(
                            larg_bloco,
                            pos.comprimento_cm,
                            cx,
                            fil_cand,
                            "amarracao",
                            pal_int_cand,
                        );
                        if !lastro_amar.amarrado || lastro_amar.caixas_por_lastro <= 0 {
                            continue;
                        }
                        let fil_salvo = fil_cand;
                        let cam_cand = (((qtd_desejada as f64) / (lastro_amar.caixas_por_lastro as f64))
                            .ceil() as i32)
                            .clamp(2, cam);
                        let larg_arred = arred2(larg_bloco);
                        if !chaves_amar_vistas.insert((fil_salvo, cam_cand, (larg_arred * 100.0).round() as i32)) {
                            break;
                        }
                        tem_amarrado = true;
                        let tot_amar = lastro_amar.caixas_por_lastro * cam_cand;
                        opcoes.push(EscolhaLastroVao {
                            orientacao_modo: "amarracao".into(),
                            modo_pedido: "amarracao".into(),
                            modo_aplicado: "amarracao".into(),
                            motivo_aplicacao: if pal_int_cand {
                                "Amarração espelhada aplicada (apoio >= 80% e trava cruzada entre camadas)".into()
                            } else {
                                "Amarração aplicada em bloco parcial (apoio >= 80% e trava cruzada entre camadas)".into()
                            },
                            estabilidade_status: "amarrado".into(),
                            apoio_pct: Some(100.0),
                            fileiras: fil_salvo,
                            caixas_comp: lastro_amar.caixas_comp.max(1),
                            camadas: cam_cand,
                            total_caixas: tot_amar,
                            largura_ocupada_cm: larg_arred.min(livre_cm),
                            profundidade_ocupada_cm: pos.comprimento_cm,
                            altura_ocupada_cm: arred2((cam_cand as f64) * cx.altura_cm),
                            amarrado: true,
                            volume_ocupado_m3: arred4((tot_amar as f64) * vol_un),
                        });
                        break;
                    }
                }
            }
        }

        // Nunca emitir camadas >= 2 com amarrado == false quando pode_girar == true
        if !tem_amarrado && opcoes.is_empty() {
            for &ori in &orientations {
                let (w_cx, d_cx) = if ori == "rotacionado" {
                    (cx.comprimento_cm, cx.largura_cm)
                } else {
                    (cx.largura_cm, cx.comprimento_cm)
                };
                if w_cx <= EPS || d_cx <= EPS || livre_cm + EPS < w_cx {
                    continue;
                }
                let comp = caixas_comprimento(pos.comprimento_cm, d_cx);
                let max_fil = ((livre_cm + EPS) / w_cx).floor() as i32;
                if comp <= 0 || max_fil <= 0 {
                    continue;
                }
                let fil = (((qtd_desejada.max(1) as f64) / (comp as f64)).ceil() as i32).clamp(1, max_fil);
                let motivo = if max_fil < 2 {
                    "Espaço residual estreito: limitado a 1 camada plana para evitar pilha sem amarração"
                } else {
                    "Sem amarração segura (apoio ≥ 80% / trava cruzada): limitado a 1 camada plana"
                };
                opcoes.push(montar_opcao_plana(
                    ori,
                    cx,
                    fil,
                    comp,
                    w_cx,
                    d_cx,
                    livre_cm,
                    "amarracao",
                    motivo.into(),
                ));
            }
        }
    }

    let rank_modo = |m: &str| match m {
        "amarracao" => 2,
        "rotacionado" => 1,
        _ => 0,
    };
    opcoes.into_iter().max_by(|a, b| {
        let a_atende = a.total_caixas >= qtd_desejada;
        let b_atende = b.total_caixas >= qtd_desejada;
        a_atende
            .cmp(&b_atende)
            .then_with(|| a.amarrado.cmp(&b.amarrado))
            .then_with(|| {
                if a_atende && b_atende {
                    b.largura_ocupada_cm
                        .partial_cmp(&a.largura_ocupada_cm)
                        .unwrap_or(std::cmp::Ordering::Equal)
                        .then_with(|| rank_modo(&a.modo_aplicado).cmp(&rank_modo(&b.modo_aplicado)))
                        .then_with(|| a.total_caixas.cmp(&b.total_caixas))
                } else {
                    a.total_caixas
                        .cmp(&b.total_caixas)
                        .then_with(|| rank_modo(&a.modo_aplicado).cmp(&rank_modo(&b.modo_aplicado)))
                }
            })
    })
}

#[derive(Debug, Clone, Copy)]
pub struct SugerirConfig {
    pub folga_largura_palete_cm: f64,
    pub picking_min_caixas: i32,
    pub teto_caixas_sku: i32,
    pub dimensionar_por_estoque: bool,
}

impl Default for SugerirConfig {
    fn default() -> Self {
        Self {
            folga_largura_palete_cm: FOLGA_LARGURA_PALETE_PADRAO_CM,
            picking_min_caixas: 1,
            teto_caixas_sku: 240,
            dimensionar_por_estoque: false,
        }
    }
}

struct EstadoSugestao {
    removidas_count: usize,
    largura_usada: HashMap<String, f64>,
    volume_usado_pos: HashMap<String, f64>,
    linhas_na_posicao: HashMap<String, HashSet<String>>,
    caixas_na_posicao: HashMap<String, HashSet<String>>,
    familias_na_posicao: HashMap<String, HashSet<&'static str>>,
    pares_ocupados: HashSet<(String, String)>,
    picking_fixo_caixas: HashMap<String, i32>,
    pulmao_fixo_caixas: HashMap<String, i32>,
    picking_colunas_por_prod: HashMap<String, HashSet<i32>>,
    picking_coords_por_prod: HashMap<String, Vec<(i32, i32, i32)>>,
    picking_pos_por_familia: HashMap<(String, &'static str), Vec<(i32, i32, i32)>>,
    picking_pos_por_familia_caixa: HashMap<(String, &'static str, String), Vec<(i32, i32, i32)>>,
    picking_pos_por_familia_volume: HashMap<(String, &'static str, String), Vec<(i32, i32, i32)>>,
    pulmao_pos_do_prod: HashMap<String, Vec<(i32, i32, i32)>>,
    pulmao_pos_por_familia: HashMap<(String, &'static str), Vec<(i32, i32, i32)>>,
    pulmao_pos_por_familia_volume: HashMap<(String, &'static str, String), Vec<(i32, i32, i32)>>,
    produtos_ja_alocados: HashSet<String>,
    bases_por_posicao: HashMap<String, Vec<BasePilhaSnapshot>>,
}

impl EstadoSugestao {
    fn preparar(
        posicoes: &[Posicao],
        caixa_map: &HashMap<&str, &Caixa>,
        prod_map: &HashMap<&str, &ProdutoDimensao>,
        existentes: &[AlocacaoExistente],
        manter_fixados: bool,
        limpar_nao_fixados: bool,
        folga_efetiva_cm: f64,
    ) -> Self {
        let mut st = Self {
            removidas_count: 0,
            largura_usada: HashMap::new(),
            volume_usado_pos: HashMap::new(),
            linhas_na_posicao: HashMap::new(),
            caixas_na_posicao: HashMap::new(),
            familias_na_posicao: HashMap::new(),
            pares_ocupados: HashSet::new(),
            picking_fixo_caixas: HashMap::new(),
            pulmao_fixo_caixas: HashMap::new(),
            picking_colunas_por_prod: HashMap::new(),
            picking_coords_por_prod: HashMap::new(),
            picking_pos_por_familia: HashMap::new(),
            picking_pos_por_familia_caixa: HashMap::new(),
            picking_pos_por_familia_volume: HashMap::new(),
            pulmao_pos_do_prod: HashMap::new(),
            pulmao_pos_por_familia: HashMap::new(),
            pulmao_pos_por_familia_volume: HashMap::new(),
            produtos_ja_alocados: HashSet::new(),
            bases_por_posicao: HashMap::new(),
        };

        let pos_map: HashMap<&str, &Posicao> = posicoes.iter().map(|p| (p.id.as_str(), p)).collect();
        let mantidos: Vec<&AlocacaoExistente> = existentes
            .iter()
            .filter(|ex| {
                let manter = if ex.fixado { manter_fixados } else { !limpar_nao_fixados };
                if !manter {
                    st.removidas_count += 1;
                }
                manter
            })
            .collect();

        let mut base_count_ex: HashMap<&str, usize> = HashMap::new();
        for ex in &mantidos {
            if ex.empilhado_sobre.is_none() {
                *base_count_ex.entry(ex.posicao_id.as_str()).or_insert(0) += 1;
            }
        }

        for ex in &mantidos {
            if ex.empilhado_sobre.is_none() {
                *st.largura_usada.entry(ex.posicao_id.clone()).or_insert(0.0) += ex.largura_ocupada_cm;
            }
            st.pares_ocupados.insert((ex.posicao_id.clone(), ex.produto_codigo.clone()));
            st.produtos_ja_alocados.insert(ex.produto_codigo.clone());

            let Some(prod) = prod_map.get(ex.produto_codigo.as_str()).copied() else {
                continue;
            };
            let Some(pos) = pos_map.get(ex.posicao_id.as_str()).copied() else {
                continue;
            };
            let Some(cid) = prod.caixa_id.as_deref() else {
                continue;
            };
            let Some(cx) = caixa_map.get(cid).copied() else {
                continue;
            };

            let unico_na_base =
                ex.empilhado_sobre.is_none() && base_count_ex.get(ex.posicao_id.as_str()).copied().unwrap_or(0) == 1;
            let g = resolver_geometria_leitura(
                pos,
                Some(cx),
                ex.fileiras_largura,
                ex.camadas_altura,
                prod.qtde_cx_efetiva,
                prod.media_total,
                &ex.orientacao_modo,
                unico_na_base,
                folga_efetiva_cm,
            );
            let prof_cx = if g.orientacao_efetiva == "rotacionado" {
                cx.largura_cm
            } else {
                cx.comprimento_cm
            };
            let base_d = if g.palete_inteiro && g.amarrado {
                pos.comprimento_cm
            } else {
                ((g.caixas_comp.max(1) as f64) * prof_cx).min(pos.comprimento_cm)
            };

            if pos.papel == "picking" {
                *st.picking_fixo_caixas.entry(prod.codigo.clone()).or_insert(0) += g.total_caixas;
            } else {
                *st.pulmao_fixo_caixas.entry(prod.codigo.clone()).or_insert(0) += g.total_caixas;
            }
            st.registrar_alocacao(
                pos,
                prod,
                cid,
                g.largura_ocupada_cm.min(pos.largura_cm),
                base_d,
                g.altura_ocupada_cm,
                g.volume_ocupado_m3,
                ex.empilhado_sobre.is_none(),
                false, // largura_usada já foi somada de ex.largura_ocupada_cm
            );
        }

        for ex in &mantidos {
            if let Some(ref base_cod) = ex.empilhado_sobre {
                if let Some(lista) = st.bases_por_posicao.get_mut(&ex.posicao_id) {
                    for b in lista.iter_mut() {
                        if &b.produto_codigo == base_cod {
                            b.ja_tem_topo = true;
                        }
                    }
                }
            }
        }
        st
    }

    #[allow(clippy::too_many_arguments)]
    fn registrar_alocacao(
        &mut self,
        pos: &Posicao,
        prod: &ProdutoDimensao,
        cid: &str,
        larg_cm: f64,
        prof_cm: f64,
        alt_cm: f64,
        vol_m3: f64,
        eh_base: bool,
        somar_largura: bool,
    ) {
        let lg = prod
            .linha_principal
            .clone()
            .unwrap_or_else(|| prod.linha_prefix.clone());
        let fam = familia_produto_alocacao(prod);
        if eh_base && somar_largura {
            *self.largura_usada.entry(pos.id.clone()).or_insert(0.0) += larg_cm;
        }
        *self.volume_usado_pos.entry(pos.id.clone()).or_insert(0.0) += vol_m3;
        self.pares_ocupados.insert((pos.id.clone(), prod.codigo.clone()));

        if eh_base {
            self.linhas_na_posicao.entry(pos.id.clone()).or_default().insert(lg.clone());
            self.caixas_na_posicao.entry(pos.id.clone()).or_default().insert(cid.to_string());
            self.familias_na_posicao.entry(pos.id.clone()).or_default().insert(fam);
            self.bases_por_posicao.entry(pos.id.clone()).or_default().push(BasePilhaSnapshot {
                produto_codigo: prod.codigo.clone(),
                grupo_alocacao: prod.grupo_alocacao.clone(),
                familia: fam,
                peso_caixa_kg: prod.peso_caixa_estimado_kg,
                classe_empilhamento: prod.classe_empilhamento.clone(),
                w_cm: larg_cm,
                d_cm: prof_cm.min(pos.comprimento_cm),
                h_ocupada_cm: alt_cm,
                ja_tem_topo: false,
            });
        }

        let coord = (pos.andar, pos.coluna_ordem, pos.nivel);
        let vol_canonico = if eh_base {
            assinatura_volume_embalagem(&prod.descricao).map(|(rotulo, _)| rotulo)
        } else {
            None
        };
        if pos.papel == "picking" {
            self.picking_colunas_por_prod
                .entry(prod.codigo.clone())
                .or_default()
                .insert(pos.coluna_ordem);
            self.picking_coords_por_prod
                .entry(prod.codigo.clone())
                .or_default()
                .push(coord);
            if eh_base {
                self.picking_pos_por_familia.entry((lg.clone(), fam)).or_default().push(coord);
                self.picking_pos_por_familia_caixa
                    .entry((lg.clone(), fam, cid.to_string()))
                    .or_default()
                    .push(coord);
                if let Some(vol) = vol_canonico {
                    self.picking_pos_por_familia_volume
                        .entry((lg, fam, vol))
                        .or_default()
                        .push(coord);
                }
            }
        } else if eh_base {
            self.pulmao_pos_do_prod.entry(prod.codigo.clone()).or_default().push(coord);
            self.pulmao_pos_por_familia.entry((lg.clone(), fam)).or_default().push(coord);
            if let Some(vol) = vol_canonico {
                self.pulmao_pos_por_familia_volume
                    .entry((lg, fam, vol))
                    .or_default()
                    .push(coord);
            }
        }
    }
}

fn filtrar_e_ordenar_candidatos<'a>(
    produtos: &'a [ProdutoDimensao],
    posicoes: &[Posicao],
    caixa_map: &HashMap<&str, &Caixa>,
    linhas_permitidas: &[String],
    limpar_nao_fixados: bool,
    produtos_ja_alocados: &HashSet<String>,
) -> (Vec<&'a ProdutoDimensao>, Vec<SugestaoNaoAlocado>) {
    let mut demanda_linha: HashMap<&str, f64> = HashMap::new();
    for p in produtos {
        let lg = p.linha_principal.as_deref().unwrap_or(&p.linha_prefix);
        *demanda_linha.entry(lg).or_insert(0.0) += p.media_total;
    }

    let tem_pos_ativas = posicoes.iter().any(|pos| pos.ativo);
    let mut candidatos: Vec<&ProdutoDimensao> = Vec::new();
    let mut nao_alocados: Vec<SugestaoNaoAlocado> = Vec::new();

    for p in produtos {
        let aceito_estrutura = if tem_pos_ativas {
            posicoes
                .iter()
                .any(|pos| pos.ativo && vao_aceita_produto(p, pos, linhas_permitidas))
        } else {
            produto_pertence_a_linhas(p, linhas_permitidas)
        };
        if !p.incluir_abc_efetivo || !aceito_estrutura {
            continue;
        }
        if !limpar_nao_fixados && produtos_ja_alocados.contains(&p.codigo) {
            continue;
        }
        let motivo_err = match &p.caixa_id {
            None => Some("Sem caixa vinculada"),
            Some(cid) if !caixa_map.contains_key(cid.as_str()) => Some("Caixa vinculada inativa ou ausente"),
            _ if p.qtde_cx_efetiva.unwrap_or(0) <= 0 => Some("Sem qtde/caixa (nQtdeCx)"),
            _ => None,
        };
        if let Some(motivo) = motivo_err {
            nao_alocados.push(SugestaoNaoAlocado {
                produto_codigo: p.codigo.clone(),
                produto_descricao: p.descricao.clone(),
                curva_abc: p.curva_abc.clone(),
                motivo: motivo.into(),
            });
            continue;
        }
        candidatos.push(p);
    }

    let mut demanda_familia: HashMap<(&str, bool, &'static str), f64> = HashMap::new();
    let mut demanda_familia_caixa: HashMap<(&str, bool, &'static str, &str), f64> = HashMap::new();
    let base_key = |p: &'a ProdutoDimensao| -> &'a str {
        if p.eh_coloracao {
            "coloracao"
        } else {
            p.linha_principal.as_deref().unwrap_or(&p.linha_prefix)
        }
    };
    for &p in &candidatos {
        let base = base_key(p);
        let fam = familia_produto_alocacao(p);
        let dem = p.media_total.max(0.0);
        *demanda_familia.entry((base, p.eh_kit, fam)).or_insert(0.0) += dem;
        if let Some(cid) = p.caixa_id.as_deref() {
            *demanda_familia_caixa.entry((base, p.eh_kit, fam, cid)).or_insert(0.0) += dem;
        }
    }

    let abc_rank = |c: &str| match c {
        "A" => 0,
        "B" => 1,
        _ => 2,
    };
    let situacao_rank = |s: &str| match s {
        "ativo" => 0,
        "lancamento" => 1,
        "saindo_de_linha" => 2,
        _ => 3,
    };
    let volume_por_cod: HashMap<&str, (u8, u32, String)> = candidatos
        .iter()
        .map(|p| {
            let chave = match assinatura_volume_embalagem(&p.descricao) {
                Some((rotulo, peso)) => (0u8, peso, rotulo),
                None => (1u8, u32::MAX, String::new()),
            };
            (p.codigo.as_str(), chave)
        })
        .collect();

    candidatos.sort_by(|a, b| {
        let (ba, bb) = (base_key(a), base_key(b));
        let (fa, fb) = (familia_produto_alocacao(a), familia_produto_alocacao(b));
        let (ca, cb) = (a.caixa_id.as_deref().unwrap_or(""), b.caixa_id.as_deref().unwrap_or(""));
        let da = demanda_linha.get(ba).copied().unwrap_or(0.0);
        let db = demanda_linha.get(bb).copied().unwrap_or(0.0);
        let dfa = demanda_familia.get(&(ba, a.eh_kit, fa)).copied().unwrap_or(0.0);
        let dfb = demanda_familia.get(&(bb, b.eh_kit, fb)).copied().unwrap_or(0.0);
        let dfca = demanda_familia_caixa.get(&(ba, a.eh_kit, fa, ca)).copied().unwrap_or(0.0);
        let dfcb = demanda_familia_caixa.get(&(bb, b.eh_kit, fb, cb)).copied().unwrap_or(0.0);
        let va = volume_por_cod.get(a.codigo.as_str());
        let vb = volume_por_cod.get(b.codigo.as_str());

        db.partial_cmp(&da)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| ba.cmp(bb))
            .then_with(|| a.eh_kit.cmp(&b.eh_kit))
            .then_with(|| dfb.partial_cmp(&dfa).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| fa.cmp(fb))
            .then_with(|| dfcb.partial_cmp(&dfca).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| ca.cmp(cb))
            .then_with(|| situacao_rank(&a.situacao).cmp(&situacao_rank(&b.situacao)))
            .then_with(|| va.cmp(&vb))
            .then_with(|| {
                b.frequencia_pedidos_mes
                    .partial_cmp(&a.frequencia_pedidos_mes)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| abc_rank(&a.curva_abc).cmp(&abc_rank(&b.curva_abc)))
            .then_with(|| b.media_total.partial_cmp(&a.media_total).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| a.codigo.cmp(&b.codigo))
    });

    (candidatos, nao_alocados)
}

#[allow(clippy::too_many_arguments)]
fn pontuar_vao_sugestao(
    papel: &str,
    pos: &Posicao,
    prod: &ProdutoDimensao,
    cx: &Caixa,
    enc: &EscolhaLastroVao,
    usada_cm: f64,
    larg_util: f64,
    qtd_alvo: i32,
    existe_cabe_tudo: bool,
    max_cap_vao: i32,
    ganha_camada_alto: bool,
    altura_padrao_pulmao: f64,
    cotas_base: &HashMap<i32, f64>,
    estado: &EstadoSugestao,
) -> (i32, i32, bool) {
    let lg = prod.linha_principal.as_deref().unwrap_or(&prod.linha_prefix);
    let fam = familia_produto_alocacao(prod);
    let cid = prod.caixa_id.as_deref().unwrap_or("");
    let mesma_linha = estado.linhas_na_posicao.get(&pos.id).is_some_and(|s| s.contains(lg));
    let mesma_familia = estado.familias_na_posicao.get(&pos.id).is_some_and(|s| s.contains(&fam));
    let mesma_caixa = estado.caixas_na_posicao.get(&pos.id).is_some_and(|s| s.contains(cid));
    let vazio = usada_cm <= EPS;
    let cota = cotas_base.get(&pos.andar).copied().unwrap_or(0.0);
    let cabe_tudo = enc.total_caixas >= qtd_alvo;

    if papel == "picking" {
        let livre = (larg_util - usada_cm).max(0.0);
        let max_fil_v = ((livre + EPS) / cx.largura_cm.min(cx.comprimento_cm).max(1.0)).floor() as i32;
        let cabe_pick = cabe_tudo || max_fil_v >= enc.fileiras;
        let score_conteudo = if mesma_linha && mesma_familia && mesma_caixa {
            -8
        } else if mesma_linha && mesma_familia {
            -4
        } else if vazio {
            0
        } else if mesma_linha && mesma_caixa {
            3
        } else if mesma_linha {
            7
        } else {
            10
        };
        let key_fam = (lg.to_string(), fam);
        let key_fam_cx = (lg.to_string(), fam, cid.to_string());
        let bonus_cx = if tem_mesmo_par_vao(estado.picking_pos_por_familia_caixa.get(&key_fam_cx), pos) {
            -2
        } else {
            0
        };
        let score_viz = score_vizinhanca_picking(estado.picking_pos_por_familia.get(&key_fam), pos) + bonus_cx;
        let bonus_vol = assinatura_volume_embalagem(&prod.descricao).map_or(0, |(vol, _)| {
            let key_fam_vol = (lg.to_string(), fam, vol);
            bonus_proximidade_volume_picking(estado.picking_pos_por_familia_volume.get(&key_fam_vol), pos)
        });
        let score_afinidade = if prod.afinidade_top.is_empty() {
            0
        } else {
            let mut melhor_af = 0;
            for comp in &prod.afinidade_top {
                if let Some(coords) = estado.picking_coords_por_prod.get(comp) {
                    for &(_, c0, _) in coords {
                        let dc = (pos.coluna_ordem - c0).abs();
                        let s = if dc == 0 {
                            -4
                        } else if dc == 1 {
                            -2
                        } else {
                            0
                        };
                        if s < melhor_af {
                            melhor_af = s;
                        }
                    }
                }
            }
            melhor_af
        };
        let score_porta = if prod.frequencia_pedidos_mes >= 10.0 {
            (pos.coluna_ordem - 1).clamp(0, 4)
        } else if prod.situacao == "saindo_de_linha" || prod.situacao == "lancamento" {
            (4 - pos.coluna_ordem).clamp(0, 3)
        } else {
            0
        };
        let prio = score_conteudo
            + score_viz
            + bonus_vol
            + score_afinidade
            + score_porta
            + score_compartilhado(prod, pos)
            + score_ergonomia_paleteira(prod, cota, "picking")
            + if cabe_pick { 0 } else { 10 };
        return (prio, 0, false);
    }

    // Pulmão: 1) contiguidade + anti-fragmentação, 2) coluna do picking + 4º andar, 3) família / palete fechado, 4) ergonomia
    let score_frag = if existe_cabe_tudo && !cabe_tudo {
        25
    } else if !cabe_tudo {
        (if !vazio { 20 } else { 0 })
            + (if max_cap_vao > 0 && enc.total_caixas * 100 < max_cap_vao * 80 { 15 } else { 0 })
    } else {
        0
    };

    let coords_sku = estado.pulmao_pos_do_prod.get(&prod.codigo);
    let ja_tem_pulmao = coords_sku.is_some_and(|v| !v.is_empty());
    let (score_contiguo_sku, contiguo_sku) = if ja_tem_pulmao {
        score_contiguity_pulmao(coords_sku, pos, -12, -8, -5, 12)
    } else {
        (0, false)
    };

    let score_vao_alto = if pos.altura_cm > altura_padrao_pulmao + 5.0 {
        if ganha_camada_alto {
            if prod.curva_abc == "C" { -3 } else { -5 }
        } else {
            8
        }
    } else {
        0
    };

    let score_afinidade_pick = match estado.picking_colunas_por_prod.get(&prod.codigo) {
        Some(cols) if cols.contains(&pos.coluna_ordem) => -4,
        Some(cols) if cols.iter().any(|&c| (c - pos.coluna_ordem).abs() == 1) => -1,
        _ => 0,
    };

    let pref_palete_fechado = ((prod.curva_abc == "A" || prod.curva_abc == "B") || !cabe_tudo)
        && enc.largura_ocupada_cm >= larg_util * 0.65;
    let score_conteudo = if pref_palete_fechado {
        if vazio { -2 } else if mesma_linha && mesma_familia { 2 } else { 6 }
    } else if mesma_linha && mesma_familia && mesma_caixa {
        -6
    } else if mesma_linha && mesma_familia {
        -3
    } else if vazio {
        0
    } else if mesma_linha && mesma_caixa {
        2
    } else if mesma_linha {
        6
    } else {
        9
    };

    let key_fam = (lg.to_string(), fam);
    let score_viz_fam = if !ja_tem_pulmao {
        score_contiguity_pulmao(estado.pulmao_pos_por_familia.get(&key_fam), pos, -3, -2, -1, 0).0
    } else {
        0
    };
    let bonus_vol_pulmao = if !ja_tem_pulmao && score_viz_fam < 0 {
        assinatura_volume_embalagem(&prod.descricao).map_or(0, |(vol, _)| {
            let key_fam_vol = (lg.to_string(), fam, vol);
            score_contiguity_pulmao(
                estado.pulmao_pos_por_familia_volume.get(&key_fam_vol),
                pos,
                -1,
                -1,
                -1,
                0,
            )
            .0
        })
    } else {
        0
    };

    let prio = score_frag
        + score_contiguo_sku
        + score_conteudo
        + score_viz_fam
        + bonus_vol_pulmao
        + score_afinidade_pick
        + score_vao_alto
        + score_compartilhado(prod, pos)
        + score_ergonomia_paleteira(prod, cota, "pulmao");
    let inv_cap = if cabe_tudo { 0 } else { -encaixe_cap_tiebreak(enc) };
    (prio, inv_cap, contiguo_sku)
}

fn encaixe_cap_tiebreak(enc: &EscolhaLastroVao) -> i32 {
    enc.total_caixas
}

/// Função única compartilhada entre Picking (Curva C) e Pulmão para empilhamento misto seguro sobre base existente.
#[allow(clippy::too_many_arguments)]
fn tentar_empilhar_sobre_base<'a>(
    papel_label: &str,
    posicoes: &[&'a Posicao],
    prod: &ProdutoDimensao,
    cx: &Caixa,
    qtd_alvo: i32,
    linhas_estrutura: &[String],
    estado: &EstadoSugestao,
) -> Option<(usize, usize, &'a Posicao, String, EscolhaLastroVao)> {
    let fam = familia_produto_alocacao(prod);
    let vol_un = (cx.altura_cm * cx.comprimento_cm * cx.largura_cm) / 1_000_000.0;
    let oris: &[&str] = if cx.pode_girar { &["normal", "rotacionado"] } else { &["normal"] };
    let mut melhor: Option<(i32, usize, usize, EscolhaLastroVao)> = None;

    for (pos_idx, &pos) in posicoes.iter().enumerate() {
        if !vao_aceita_produto(prod, pos, linhas_estrutura) {
            continue;
        }
        if estado.pares_ocupados.contains(&(pos.id.clone(), prod.codigo.clone())) {
            continue;
        }
        let Some(bases) = estado.bases_por_posicao.get(&pos.id) else {
            continue;
        };
        for (b_idx, base) in bases.iter().enumerate() {
            if base.ja_tem_topo || base.produto_codigo == prod.codigo {
                continue;
            }
            let h_livre = pos.altura_cm - base.h_ocupada_cm - 0.05;
            if h_livre + EPS < cx.altura_cm {
                continue;
            }
            let max_cam_bruto = max_camadas(h_livre, cx.altura_cm, cx.empilhamento_max);
            let max_cam_top = if cx.pode_girar { max_cam_bruto.min(1) } else { max_cam_bruto };
            if max_cam_top <= 0 {
                continue;
            }
            for &ori in oris {
                let (tw_cx, td_cx) = if ori == "rotacionado" {
                    (cx.comprimento_cm, cx.largura_cm)
                } else {
                    (cx.largura_cm, cx.comprimento_cm)
                };
                if tw_cx <= EPS || td_cx <= EPS || tw_cx > base.w_cm + EPS {
                    continue;
                }
                let max_fil_top = ((base.w_cm + EPS) / tw_cx).floor() as i32;
                let comp_top = caixas_comprimento(base.d_cm, td_cx);
                if max_fil_top <= 0 || comp_top <= 0 {
                    continue;
                }
                let fil_top = max_fil_top.min(
                    ((qtd_alvo.max(1) as f64) / ((comp_top * max_cam_top) as f64))
                        .ceil()
                        .max(1.0) as i32,
                );
                let (tw, td, th) = (
                    (fil_top as f64) * tw_cx,
                    (comp_top as f64) * td_cx,
                    (max_cam_top as f64) * cx.altura_cm,
                );
                if tw > base.w_cm + EPS || td > base.d_cm + EPS || base.h_ocupada_cm + th > pos.altura_cm - 0.01 {
                    continue;
                }
                let (ok, apoio, _) = validar_empilhamento_misto(
                    base.w_cm,
                    base.d_cm,
                    base.h_ocupada_cm,
                    base.peso_caixa_kg,
                    &base.classe_empilhamento,
                    tw,
                    td,
                    th,
                    prod.peso_caixa_estimado_kg,
                    &prod.classe_empilhamento,
                    pos.altura_cm,
                );
                if !ok {
                    continue;
                }
                let mesmo_grupo = if base.familia == fam {
                    -3
                } else if base.grupo_alocacao == prod.grupo_alocacao {
                    0
                } else {
                    3
                };
                let prio = mesmo_grupo + (pos_idx as i32);
                let tot_cx = fil_top * comp_top * max_cam_top;
                let enc = EscolhaLastroVao {
                    orientacao_modo: ori.into(),
                    modo_pedido: if cx.pode_girar { ori.into() } else { "normal".into() },
                    modo_aplicado: ori.into(),
                    motivo_aplicacao: if cx.pode_girar {
                        format!("Empilhamento misto no {papel_label} com apoio {apoio:.0}%")
                    } else {
                        "Caixa bloqueada (podeGirar=false): alinhamento normal sobre base".into()
                    },
                    estabilidade_status: "estavel".into(),
                    apoio_pct: Some(arred2(apoio)),
                    fileiras: fil_top,
                    caixas_comp: comp_top,
                    camadas: max_cam_top,
                    total_caixas: tot_cx,
                    largura_ocupada_cm: arred2(tw).min(base.w_cm),
                    profundidade_ocupada_cm: arred2(td).min(base.d_cm),
                    altura_ocupada_cm: arred2(th),
                    amarrado: false,
                    volume_ocupado_m3: arred4((tot_cx as f64) * vol_un),
                };
                if melhor.as_ref().map_or(true, |m| prio < m.0) {
                    melhor = Some((prio, pos_idx, b_idx, enc));
                }
            }
        }
    }

    melhor.map(|(_, pos_idx, b_idx, enc)| {
        let pos = posicoes[pos_idx];
        let base_cod = estado.bases_por_posicao[&pos.id][b_idx].produto_codigo.clone();
        (pos_idx, b_idx, pos, base_cod, enc)
    })
}

#[allow(clippy::too_many_arguments)]
fn montar_proposta_sugestao(
    prod: &ProdutoDimensao,
    pos: &Posicao,
    enc: EscolhaLastroVao,
    qtde_cx: i32,
    cota: f64,
    motivo_escolha: String,
    empilhado_sobre: Option<String>,
) -> SugestaoProposta {
    SugestaoProposta {
        produto_codigo: prod.codigo.clone(),
        produto_descricao: prod.descricao.clone(),
        curva_abc: prod.curva_abc.clone(),
        linha_prefix: prod.linha_prefix.clone(),
        posicao_id: pos.id.clone(),
        posicao_codigo: pos.codigo.clone(),
        papel: pos.papel.clone(),
        acesso_equipamento: acesso_equipamento_por_cota(cota).to_string(),
        motivo_escolha,
        fileiras_largura: enc.fileiras,
        caixas_comprimento: enc.caixas_comp,
        camadas_altura: enc.camadas,
        total_caixas: enc.total_caixas,
        total_unidades: enc.total_caixas * qtde_cx,
        largura_ocupada_cm: enc.largura_ocupada_cm,
        orientacao_modo: enc.orientacao_modo,
        modo_pedido: enc.modo_pedido,
        modo_aplicado: enc.modo_aplicado,
        motivo_aplicacao: enc.motivo_aplicacao,
        estabilidade_status: enc.estabilidade_status,
        apoio_pct: enc.apoio_pct,
        empilhado_sobre,
        amarrado: enc.amarrado,
        volume_ocupado_m3: enc.volume_ocupado_m3,
    }
}

/// Motor de sugestão híbrida: zona por linha (principal) + Curva ABC + Varejo (manuais) × Pulmão (atacadistas) +
/// folga operacional de largura + abatimento da sobra do Picking + afinidade vertical + 4º andar p/ +1 camada +
/// fallback explícito amarração→rotacionado→normal + empilhamento misto seguro (Curva C no Picking) + OPs chegando.
pub fn sugerir_alocacao(
    estrutura_id: &str,
    posicoes: &[Posicao],
    caixas: &[Caixa],
    existentes: &[AlocacaoExistente],
    produtos: &[ProdutoDimensao],
    linhas_permitidas: &[String],
    manter_fixados: bool,
    limpar_nao_fixados: bool,
    considerar_ops_chegando: bool,
) -> SugestaoResultado {
    sugerir_alocacao_com_folga(
        estrutura_id,
        posicoes,
        caixas,
        existentes,
        produtos,
        linhas_permitidas,
        manter_fixados,
        limpar_nao_fixados,
        considerar_ops_chegando,
        FOLGA_LARGURA_PALETE_PADRAO_CM,
    )
}

pub fn sugerir_alocacao_com_folga(
    estrutura_id: &str,
    posicoes: &[Posicao],
    caixas: &[Caixa],
    existentes: &[AlocacaoExistente],
    produtos: &[ProdutoDimensao],
    linhas_permitidas: &[String],
    manter_fixados: bool,
    limpar_nao_fixados: bool,
    considerar_ops_chegando: bool,
    folga_largura_palete_cm: f64,
) -> SugestaoResultado {
    sugerir_alocacao_com_config(
        estrutura_id,
        posicoes,
        caixas,
        existentes,
        produtos,
        linhas_permitidas,
        manter_fixados,
        limpar_nao_fixados,
        considerar_ops_chegando,
        SugerirConfig {
            folga_largura_palete_cm,
            ..SugerirConfig::default()
        },
    )
}

pub fn sugerir_alocacao_com_config(
    estrutura_id: &str,
    posicoes: &[Posicao],
    caixas: &[Caixa],
    existentes: &[AlocacaoExistente],
    produtos: &[ProdutoDimensao],
    linhas_permitidas: &[String],
    manter_fixados: bool,
    limpar_nao_fixados: bool,
    considerar_ops_chegando: bool,
    cfg: SugerirConfig,
) -> SugestaoResultado {
    let caixa_map: HashMap<&str, &Caixa> = caixas.iter().map(|c| (c.id.as_str(), c)).collect();
    let prod_map: HashMap<&str, &ProdutoDimensao> = produtos.iter().map(|p| (p.codigo.as_str(), p)).collect();
    let cotas_base = calcular_cotas_base_andares(posicoes);
    let folga_efetiva_cm = if cfg.folga_largura_palete_cm.is_finite() {
        cfg.folga_largura_palete_cm.clamp(0.0, 30.0)
    } else {
        FOLGA_LARGURA_PALETE_PADRAO_CM
    };
    let picking_min_cfg = cfg.picking_min_caixas.clamp(0, 50);
    let teto_sku_cfg = cfg.teto_caixas_sku.clamp(1, 2000);

    let mut estado = EstadoSugestao::preparar(
        posicoes,
        &caixa_map,
        &prod_map,
        existentes,
        manter_fixados,
        limpar_nao_fixados,
        folga_efetiva_cm,
    );
    let (candidatos, mut nao_alocados) = filtrar_e_ordenar_candidatos(
        produtos,
        posicoes,
        &caixa_map,
        linhas_permitidas,
        limpar_nao_fixados,
        &estado.produtos_ja_alocados,
    );

    let mut picking_pos: Vec<&Posicao> = posicoes.iter().filter(|p| vao_elegivel_sugestao(p, "picking")).collect();
    picking_pos.sort_by_key(|p| {
        let cota = cotas_base.get(&p.andar).copied().unwrap_or(0.0);
        (acesso_equipamento_por_cota(cota) != "manual", p.andar, p.coluna_ordem, p.lado, p.nivel)
    });

    let mut pulmao_pos: Vec<&Posicao> = posicoes.iter().filter(|p| vao_elegivel_sugestao(p, "pulmao")).collect();
    pulmao_pos.sort_by_key(|p| (p.andar, p.coluna_ordem, p.lado, p.nivel));

    let altura_padrao_pulmao = pulmao_pos
        .iter()
        .map(|p| p.altura_cm)
        .filter(|&h| h > 0.0)
        .fold(f64::INFINITY, f64::min);
    let altura_padrao_pulmao = if altura_padrao_pulmao.is_finite() { altura_padrao_pulmao } else { 74.0 };

    let mut propostas: Vec<SugestaoProposta> = Vec::new();
    let mut produtos_com_proposta: HashSet<String> = HashSet::new();
    let mut itens_so_atacado_no_pulmao = 0usize;
    let mut itens_pulmao_zerados_sem_estoque = 0usize;
    let mut pickings_mantidos_estaveis = 0usize;

    // Histerese ±30% no Picking: preserva pickings não-fixados estáveis ao replanejar
    if limpar_nao_fixados && manter_fixados {
        let pos_map_hist: HashMap<&str, &Posicao> = posicoes.iter().map(|p| (p.id.as_str(), p)).collect();
        for ex in existentes {
            if ex.fixado || ex.empilhado_sobre.is_some() {
                continue;
            }
            let Some(pos) = pos_map_hist.get(ex.posicao_id.as_str()).copied() else {
                continue;
            };
            if !vao_elegivel_sugestao(pos, "picking") {
                continue;
            }
            let Some(prod) = prod_map.get(ex.produto_codigo.as_str()).copied() else {
                continue;
            };
            if !prod.incluir_abc_efetivo
                || !vao_aceita_produto(prod, pos, linhas_permitidas)
                || prod.situacao == "saindo_de_linha"
            {
                continue;
            }
            if estado.picking_fixo_caixas.contains_key(&prod.codigo)
                || estado.pares_ocupados.contains(&(pos.id.clone(), prod.codigo.clone()))
            {
                continue;
            }
            let Some(cid) = prod.caixa_id.as_deref() else {
                continue;
            };
            let Some(cx) = caixa_map.get(cid).copied() else {
                continue;
            };
            let usada = estado.largura_usada.get(&pos.id).copied().unwrap_or(0.0);
            let unico_na_base = usada <= EPS;
            let g = resolver_geometria_leitura(
                pos,
                Some(cx),
                ex.fileiras_largura,
                ex.camadas_altura,
                prod.qtde_cx_efetiva,
                prod.media_total,
                &ex.orientacao_modo,
                unico_na_base,
                folga_efetiva_cm,
            );
            if g.estouro_altura
                || g.total_caixas <= 0
                || (usada + g.largura_ocupada_cm > pos.largura_cm + EPS)
            {
                continue;
            }
            if necessidade_picking_estavel(prod) <= 0
                || classificar_estabilidade_picking(prod, g.total_caixas) != "estavel"
            {
                continue;
            }
            let prof_cx = if g.orientacao_efetiva == "rotacionado" {
                cx.largura_cm
            } else {
                cx.comprimento_cm
            };
            let base_d = if g.palete_inteiro && g.amarrado {
                pos.comprimento_cm
            } else {
                ((g.caixas_comp.max(1) as f64) * prof_cx).min(pos.comprimento_cm)
            };
            *estado.picking_fixo_caixas.entry(prod.codigo.clone()).or_insert(0) += g.total_caixas;
            estado.produtos_ja_alocados.insert(prod.codigo.clone());
            estado.registrar_alocacao(
                pos,
                prod,
                cid,
                g.largura_ocupada_cm.min(pos.largura_cm),
                base_d,
                g.altura_ocupada_cm,
                g.volume_ocupado_m3,
                true,
                true,
            );
            if estado.removidas_count > 0 {
                estado.removidas_count -= 1;
            }
            let cota = cotas_base.get(&pos.andar).copied().unwrap_or(0.0);
            let acesso = acesso_equipamento_por_cota(cota).to_string();
            let estabilidade_status = if g.amarrado { "amarrado" } else { "estavel" }.to_string();
            propostas.push(SugestaoProposta {
                produto_codigo: prod.codigo.clone(),
                produto_descricao: prod.descricao.clone(),
                curva_abc: prod.curva_abc.clone(),
                linha_prefix: prod.linha_prefix.clone(),
                posicao_id: pos.id.clone(),
                posicao_codigo: pos.codigo.clone(),
                papel: pos.papel.clone(),
                acesso_equipamento: acesso,
                motivo_escolha: "Picking mantido (estável ±30%)".into(),
                fileiras_largura: ex.fileiras_largura,
                caixas_comprimento: g.caixas_comp,
                camadas_altura: ex.camadas_altura,
                total_caixas: g.total_caixas,
                total_unidades: g.total_unidades,
                largura_ocupada_cm: g.largura_ocupada_cm,
                orientacao_modo: ex.orientacao_modo.clone(),
                modo_pedido: g.modo_pedido,
                modo_aplicado: g.modo_aplicado,
                motivo_aplicacao: g.motivo_aplicacao,
                estabilidade_status,
                apoio_pct: None,
                empilhado_sobre: None,
                amarrado: g.amarrado,
                volume_ocupado_m3: g.volume_ocupado_m3,
            });
            produtos_com_proposta.insert(prod.codigo.clone());
            pickings_mantidos_estaveis += 1;
        }
    }

    for prod in candidatos {
        let Some(cid) = prod.caixa_id.as_ref() else {
            continue;
        };
        let Some(&cx) = caixa_map.get(cid.as_str()) else {
            continue;
        };
        let qtde_cx = prod.qtde_cx_efetiva.unwrap_or(1).max(1);
        let fam_rotulo = rotulo_familia_alocacao(familia_produto_alocacao(prod));
        let fix_pick = estado.picking_fixo_caixas.get(&prod.codigo).copied().unwrap_or(0);
        let fix_pulm = estado.pulmao_fixo_caixas.get(&prod.codigo).copied().unwrap_or(0);
        let op_cons_un = if considerar_ops_chegando { prod.op_pendente_unidades } else { 0 };
        let alvo_cx = calcular_alvo_estoque_caixas(
            prod.estoque_atual,
            prod.op_pendente_unidades,
            prod.vendas_abertas_unidades,
            considerar_ops_chegando,
            Some(qtde_cx),
            teto_sku_cfg,
        );
        let sem_estoque_nem_op = prod.estoque_atual <= 0.0 && op_cons_un <= 0;

        let precisa_varejo_base = prod.caixas_necessarias_picking > 0 || prod.media_atacado <= 0.0;
        let (precisa_varejo, min_pick) = if cfg.dimensionar_por_estoque {
            if !precisa_varejo_base || sem_estoque_nem_op || alvo_cx <= 0 {
                (false, 0)
            } else {
                let ap = prod.caixas_necessarias_picking.max(picking_min_cfg.max(1)).min(alvo_cx.max(picking_min_cfg));
                (ap > 0, ap)
            }
        } else {
            (precisa_varejo_base, if precisa_varejo_base { prod.caixas_necessarias_picking.max(1) } else { 0 })
        };

        let mut cap_pick_total = fix_pick;
        let rest_pick = (min_pick - fix_pick).max(0);
        let mut precisa_picking = precisa_varejo && fix_pick == 0;

        // 1) Picking (1 vão por SKU; Curva C tem fallback para empilhamento misto seguro)
        if precisa_picking && !picking_pos.is_empty() {
            let mut melhor_pick: Option<(i32, usize, EscolhaLastroVao)> = None;
            for (idx, &pos) in picking_pos.iter().enumerate() {
                if !vao_aceita_produto(prod, pos, linhas_permitidas)
                    || estado.pares_ocupados.contains(&(pos.id.clone(), prod.codigo.clone()))
                {
                    continue;
                }
                let usada = estado.largura_usada.get(&pos.id).copied().unwrap_or(0.0);
                let larg_util = largura_util_vao(pos.largura_cm, folga_efetiva_cm);
                let Some(enc) = escolher_melhor_encaixe_lastro(
                    pos,
                    larg_util,
                    (larg_util - usada).max(0.0),
                    usada,
                    cx,
                    prod.camadas_override,
                    rest_pick.max(1),
                    "picking",
                ) else {
                    continue;
                };
                let (prio, _, _) = pontuar_vao_sugestao(
                    "picking",
                    pos,
                    prod,
                    cx,
                    &enc,
                    usada,
                    larg_util,
                    rest_pick.max(1),
                    false,
                    0,
                    false,
                    altura_padrao_pulmao,
                    &cotas_base,
                    &estado,
                );
                if melhor_pick.as_ref().map_or(true, |m| (prio, idx) < (m.0, m.1)) {
                    melhor_pick = Some((prio, idx, enc));
                }
            }

            if let Some((_, idx, enc)) = melhor_pick {
                let pos = picking_pos[idx];
                estado.registrar_alocacao(
                    pos,
                    prod,
                    cid,
                    enc.largura_ocupada_cm,
                    enc.profundidade_ocupada_cm,
                    enc.altura_ocupada_cm,
                    enc.volume_ocupado_m3,
                    true,
                    true,
                );
                let cota = cotas_base.get(&pos.andar).copied().unwrap_or(0.0);
                let acesso = acesso_equipamento_por_cota(cota);
                let mut motivo = descrever_motivo_escolha(prod, pos, acesso, "picking", considerar_ops_chegando);
                if enc.amarrado { motivo.push_str(" · amarrado"); }
                if !fam_rotulo.is_empty() { motivo = format!("{motivo} · {fam_rotulo}"); }
                cap_pick_total += enc.total_caixas;
                propostas.push(montar_proposta_sugestao(prod, pos, enc, qtde_cx, cota, motivo, None));
                produtos_com_proposta.insert(prod.codigo.clone());
                precisa_picking = false;
            } else if prod.curva_abc == "C" {
                if let Some((_, b_idx, pos, base_cod, enc)) = tentar_empilhar_sobre_base(
                    "Picking",
                    &picking_pos,
                    prod,
                    cx,
                    rest_pick.max(1),
                    linhas_permitidas,
                    &estado,
                ) {
                    if let Some(base) = estado
                        .bases_por_posicao
                        .get_mut(&pos.id)
                        .and_then(|bases| bases.get_mut(b_idx))
                    {
                        base.ja_tem_topo = true;
                    }
                    estado.registrar_alocacao(
                        pos,
                        prod,
                        cid,
                        enc.largura_ocupada_cm,
                        enc.profundidade_ocupada_cm,
                        enc.altura_ocupada_cm,
                        enc.volume_ocupado_m3,
                        false,
                        false,
                    );
                    let cota = cotas_base.get(&pos.andar).copied().unwrap_or(0.0);
                    cap_pick_total += enc.total_caixas;
                    propostas.push(montar_proposta_sugestao(
                        prod,
                        pos,
                        enc,
                        qtde_cx,
                        cota,
                        format!("Empilhado sobre {base_cod} (manual)"),
                        Some(base_cod),
                    ));
                    produtos_com_proposta.insert(prod.codigo.clone());
                    precisa_picking = false;
                }
            }
        }

        // Abate da sobra do Picking sobre a necessidade do Pulmão + OPs chegando
        let rest_pulm = if cfg.dimensionar_por_estoque {
            if alvo_cx <= 0 || sem_estoque_nem_op {
                if prod.caixas_necessarias_pulmao > 0 || prod.media_total > 0.0 {
                    itens_pulmao_zerados_sem_estoque += 1;
                }
                0
            } else {
                (alvo_cx - cap_pick_total - fix_pulm).max(0)
            }
        } else {
            let sobra_pick = (cap_pick_total - min_pick).max(0);
            let falta_pick = (min_pick - cap_pick_total).max(0);
            let mut rp = ((prod.caixas_necessarias_pulmao + falta_pick - sobra_pick).max(0) - fix_pulm).max(0);
            if considerar_ops_chegando && prod.op_pendente_caixas > 0 {
                let pico_total = prod.estoque_caixas.unwrap_or(0).max(0) + prod.op_pendente_caixas;
                rp += (pico_total - (cap_pick_total + fix_pulm + rp)).max(0);
            }
            rp
        };
        if !precisa_varejo && fix_pick == 0 && (rest_pulm > 0 || fix_pulm > 0) {
            itens_so_atacado_no_pulmao += 1;
        }

        // 2) Pulmão (multi-palete contíguo + 4º andar seletivo + fallback empilhamento misto)
        let mut faltou_pulmao = false;
        if rest_pulm > 0 {
            let mut rem = rest_pulm;
            let ganha_camada_alto = pulmao_pos
                .iter()
                .filter(|p| vao_aceita_produto(prod, p, linhas_permitidas))
                .any(|p| ganha_camada_no_vao_alto(cx, p.altura_cm, altura_padrao_pulmao));
            while rem > 0 {
                let candidatos_pulm: Vec<(usize, &Posicao, EscolhaLastroVao, f64, f64)> = pulmao_pos
                    .iter()
                    .enumerate()
                    .filter_map(|(idx, &pos)| {
                        if !vao_aceita_produto(prod, pos, linhas_permitidas)
                            || estado.pares_ocupados.contains(&(pos.id.clone(), prod.codigo.clone()))
                        {
                            return None;
                        }
                        let usada = estado.largura_usada.get(&pos.id).copied().unwrap_or(0.0);
                        let larg_util = largura_util_vao(pos.largura_cm, folga_efetiva_cm);
                        let enc = escolher_melhor_encaixe_lastro(
                            pos,
                            larg_util,
                            (larg_util - usada).max(0.0),
                            usada,
                            cx,
                            prod.camadas_override,
                            rem,
                            "pulmao",
                        )?;
                        Some((idx, pos, enc, usada, larg_util))
                    })
                    .collect();

                let max_cap_vao = candidatos_pulm.iter().map(|c| c.2.total_caixas).max().unwrap_or(0);
                let existe_cabe_tudo = candidatos_pulm.iter().any(|c| c.2.total_caixas >= rem);

                let mut escolhido: Option<((i32, i32, usize), EscolhaLastroVao, bool)> = None;
                for (idx, pos, enc, usada, larg_util) in candidatos_pulm {
                    let (prio, inv_cap, contiguo_sku) = pontuar_vao_sugestao(
                        "pulmao",
                        pos,
                        prod,
                        cx,
                        &enc,
                        usada,
                        larg_util,
                        rem,
                        existe_cabe_tudo,
                        max_cap_vao,
                        ganha_camada_alto,
                        altura_padrao_pulmao,
                        &cotas_base,
                        &estado,
                    );
                    let chave = (prio, inv_cap, idx);
                    if escolhido.as_ref().map_or(true, |m| chave < m.0) {
                        escolhido = Some((chave, enc, contiguo_sku));
                    }
                }

                if let Some(((_, _, idx), enc, contiguo_sku)) = escolhido {
                    let pos = pulmao_pos[idx];
                    estado.registrar_alocacao(
                        pos,
                        prod,
                        cid,
                        enc.largura_ocupada_cm,
                        enc.profundidade_ocupada_cm,
                        enc.altura_ocupada_cm,
                        enc.volume_ocupado_m3,
                        true,
                        true,
                    );
                    let cota = cotas_base.get(&pos.andar).copied().unwrap_or(0.0);
                    let acesso = acesso_equipamento_por_cota(cota);
                    let mut motivo = descrever_motivo_escolha(prod, pos, acesso, "pulmao", considerar_ops_chegando);
                    if enc.amarrado { motivo.push_str(" · amarrado"); }
                    if contiguo_sku { motivo.push_str(" · contíguo"); }
                    if !fam_rotulo.is_empty() { motivo = format!("{motivo} · {fam_rotulo}"); }
                    if estado.picking_colunas_por_prod.get(&prod.codigo).is_some_and(|cols| cols.contains(&pos.coluna_ordem)) {
                        motivo.push_str(" · mesma coluna");
                    }
                    if pos.altura_cm > altura_padrao_pulmao + 5.0
                        && ganha_camada_no_vao_alto(cx, pos.altura_cm, altura_padrao_pulmao)
                    {
                        motivo.push_str(" · +1 camada (100 cm)");
                    }
                    rem = (rem - enc.total_caixas).max(0);
                    propostas.push(montar_proposta_sugestao(prod, pos, enc, qtde_cx, cota, motivo, None));
                    produtos_com_proposta.insert(prod.codigo.clone());
                } else if let Some((_, b_idx, pos, base_cod, enc)) = tentar_empilhar_sobre_base(
                    "Pulmão",
                    &pulmao_pos,
                    prod,
                    cx,
                    rem,
                    linhas_permitidas,
                    &estado,
                ) {
                    if let Some(base) = estado
                        .bases_por_posicao
                        .get_mut(&pos.id)
                        .and_then(|bases| bases.get_mut(b_idx))
                    {
                        base.ja_tem_topo = true;
                    }
                    estado.registrar_alocacao(
                        pos,
                        prod,
                        cid,
                        enc.largura_ocupada_cm,
                        enc.profundidade_ocupada_cm,
                        enc.altura_ocupada_cm,
                        enc.volume_ocupado_m3,
                        false,
                        false,
                    );
                    let cota = cotas_base.get(&pos.andar).copied().unwrap_or(0.0);
                    rem = (rem - enc.total_caixas).max(0);
                    propostas.push(montar_proposta_sugestao(
                        prod,
                        pos,
                        enc,
                        qtde_cx,
                        cota,
                        format!("Pulmão · sobre {base_cod}"),
                        Some(base_cod),
                    ));
                    produtos_com_proposta.insert(prod.codigo.clone());
                } else {
                    faltou_pulmao = true;
                    break;
                }
            }
        }

        if (precisa_picking || faltou_pulmao) && !produtos_com_proposta.contains(&prod.codigo) {
            nao_alocados.push(SugestaoNaoAlocado {
                produto_codigo: prod.codigo.clone(),
                produto_descricao: prod.descricao.clone(),
                curva_abc: prod.curva_abc.clone(),
                motivo: if precisa_picking {
                    "Sem espaço livre compatível na estrutura (altura/largura)"
                } else {
                    "Sem espaço livre no Pulmão"
                }
                .into(),
            });
        }
    }

    let resumo = compilar_resumo_sugestao(
        estrutura_id,
        posicoes,
        &estado,
        &propostas,
        &nao_alocados,
        &produtos_com_proposta,
        &prod_map,
        folga_efetiva_cm,
        picking_min_cfg,
        teto_sku_cfg,
        itens_so_atacado_no_pulmao,
        itens_pulmao_zerados_sem_estoque,
        pickings_mantidos_estaveis,
    );

    SugestaoResultado {
        propostas,
        nao_alocados,
        resumo,
    }
}

#[allow(clippy::too_many_arguments)]
fn compilar_resumo_sugestao(
    estrutura_id: &str,
    posicoes: &[Posicao],
    estado: &EstadoSugestao,
    propostas: &[SugestaoProposta],
    nao_alocados: &[SugestaoNaoAlocado],
    produtos_com_proposta: &HashSet<String>,
    prod_map: &HashMap<&str, &ProdutoDimensao>,
    folga_efetiva_cm: f64,
    picking_min_cfg: i32,
    teto_sku_cfg: i32,
    itens_so_atacado_no_pulmao: usize,
    itens_pulmao_zerados_sem_estoque: usize,
    pickings_mantidos_estaveis: usize,
) -> SugestaoResumo {
    let ativas: Vec<&Posicao> = posicoes.iter().filter(|p| p.ativo).collect();
    let mut posicoes_usadas = 0usize;
    let (mut soma_pct, mut soma_cub_pct) = (0.0, 0.0);
    for pos in &ativas {
        let u = estado.largura_usada.get(&pos.id).copied().unwrap_or(0.0);
        let vol_usado = estado.volume_usado_pos.get(&pos.id).copied().unwrap_or(0.0);
        if u > EPS || vol_usado > EPS {
            posicoes_usadas += 1;
        }
        if pos.largura_cm > 0.0 {
            soma_pct += ((u / pos.largura_cm) * 100.0).min(100.0);
        }
        let vol_vao = (pos.largura_cm * pos.comprimento_cm * pos.altura_cm) / 1_000_000.0;
        if vol_vao > EPS && vol_usado > EPS {
            soma_cub_pct += ((vol_usado / vol_vao) * 100.0).min(100.0);
        }
    }
    let ocupacao_media_pct = if ativas.is_empty() { 0.0 } else { soma_pct / (ativas.len() as f64) };
    let cubagem_media_pct = if posicoes_usadas == 0 {
        0.0
    } else {
        arred2(soma_cub_pct / (posicoes_usadas as f64))
    };

    let mut motivos_orientacao: BTreeMap<String, usize> = BTreeMap::new();
    for p in propostas {
        if !p.motivo_aplicacao.is_empty() {
            *motivos_orientacao.entry(p.motivo_aplicacao.clone()).or_insert(0) += 1;
        }
    }

    SugestaoResumo {
        estrutura_id: estrutura_id.to_string(),
        removidas_count: estado.removidas_count,
        propostas_count: propostas.len(),
        produtos_alocados: produtos_com_proposta.len(),
        posicoes_usadas,
        nao_alocados_count: nao_alocados.len(),
        ocupacao_media_pct,
        propostas_manual_count: propostas.iter().filter(|p| p.acesso_equipamento == "manual").count(),
        propostas_empilhadeira_count: propostas.iter().filter(|p| p.acesso_equipamento == "empilhadeira").count(),
        produtos_com_op_cobertos: produtos_com_proposta
            .iter()
            .filter(|cod| prod_map.get(cod.as_str()).is_some_and(|p| p.op_pendente_caixas > 0))
            .count(),
        cubagem_media_pct,
        paletes_amarrados_count: propostas.iter().filter(|p| p.amarrado).count(),
        itens_empilhados_mistos_count: propostas.iter().filter(|p| p.empilhado_sobre.is_some()).count(),
        itens_so_atacado_no_pulmao,
        folga_largura_palete_cm: folga_efetiva_cm,
        picking_min_caixas: picking_min_cfg,
        teto_caixas_sku: teto_sku_cfg,
        itens_amarrados_count: propostas.iter().filter(|p| p.modo_aplicado == "amarracao").count(),
        itens_girados_count: propostas.iter().filter(|p| p.modo_aplicado == "rotacionado").count(),
        itens_alinhados_count: propostas.iter().filter(|p| p.modo_aplicado == "normal").count(),
        itens_pulmao_zerados_sem_estoque,
        motivos_orientacao,
        pickings_mantidos_estaveis,
    }
}

/// Helper para classificar situação final de alocação de um produto (escopo único legado).
pub fn situacao_alocacao_produto(
    caixa_id: &Option<String>,
    qtde_cx: Option<i32>,
    alocacoes: &[AlocacaoItemView],
    estoque_caixas: Option<i32>,
    total_caixas_alocadas: i32,
) -> String {
    if caixa_id.is_none() {
        return "sem_caixa".into();
    }
    if qtde_cx.unwrap_or(0) <= 0 {
        return "sem_qtde_cx".into();
    }
    if alocacoes.iter().any(|a| a.estouro_altura) {
        return "estouro_vao".into();
    }
    if alocacoes.is_empty() {
        return "sem_endereco".into();
    }
    if let Some(est_cx) = estoque_caixas {
        if est_cx > total_caixas_alocadas {
            return "estoque_acima_capacidade".into();
        }
    }
    "ok".into()
}

/// Helper global (Bug A2/A4): considera todas as estruturas liberadas e separa
/// "alocado_outra_estrutura" vs "linha_sem_estrutura" vs "sem_endereco".
#[allow(clippy::too_many_arguments)]
pub fn situacao_alocacao_produto_global(
    caixa_id: &Option<String>,
    qtde_cx: Option<i32>,
    alocacoes_na_estrutura: &[AlocacaoItemView],
    estruturas_alocadas: &[String],
    tem_estrutura_liberada: bool,
    estoque_caixas: Option<i32>,
    total_caixas_alocadas_global: i32,
    teto_caixas_sku: i32,
) -> String {
    if caixa_id.is_none() {
        return "sem_caixa".into();
    }
    if qtde_cx.unwrap_or(0) <= 0 {
        return "sem_qtde_cx".into();
    }
    if alocacoes_na_estrutura.iter().any(|a| a.estouro_altura) {
        return "estouro_vao".into();
    }
    if !alocacoes_na_estrutura.is_empty() {
        if let Some(est_cx) = estoque_caixas {
            if est_cx > 0
                && est_cx > total_caixas_alocadas_global
                && total_caixas_alocadas_global < teto_caixas_sku.max(1)
            {
                return "estoque_acima_capacidade".into();
            }
        }
        return "ok".into();
    }
    if !estruturas_alocadas.is_empty() {
        return "alocado_outra_estrutura".into();
    }
    if !tem_estrutura_liberada {
        return "linha_sem_estrutura".into();
    }
    "sem_endereco".into()
}

/// Agrupa sugestões de insumos tipo caixa por código para o painel de conferência ERP.
pub fn agrupar_insumos_caixa_nao_vinculados(
    rows: Vec<(String, String, String)>, // (ingredient_code, description, product_code)
) -> BTreeMap<String, (String, Vec<String>)> {
    let mut mapa: BTreeMap<String, (String, Vec<String>)> = BTreeMap::new();
    for (ing, desc, prod) in rows {
        let entry = mapa.entry(ing).or_insert_with(|| (desc, Vec::new()));
        if !entry.1.contains(&prod) {
            entry.1.push(prod);
        }
    }
    mapa
}

/// Classifica dias para vencer e status de validade FEFO em relação à data de referência `hoje`.
pub fn classificar_validade_fefo(
    data_validade: Option<NaiveDate>,
    hoje: NaiveDate,
) -> (Option<i64>, String) {
    let Some(val) = data_validade else {
        return (None, "sem_data".into());
    };
    let dias = (val - hoje).num_days();
    let status = if dias < 0 {
        "vencido"
    } else if dias <= 90 {
        "critico_90d"
    } else if dias <= 180 {
        "atencao_180d"
    } else {
        "ok"
    };
    (Some(dias), status.into())
}

/// Sugere validade padrão de +24 meses sobre a data de fabricação/envase.
pub fn sugerir_validade_padrao_24m(data_fab: Option<NaiveDate>) -> Option<NaiveDate> {
    let d = data_fab?;
    let novo_ano = d.year() + 2;
    NaiveDate::from_ymd_opt(novo_ano, d.month(), d.day())
        .or_else(|| NaiveDate::from_ymd_opt(novo_ano, d.month(), 28))
}

/// Detecta violações FEFO (lote mais antigo no Pulmão que no Picking) e necessidade de reposição Pulmão → Picking.
pub fn calcular_tarefas_reposicao_fefo(
    lotes: &[AlocacaoLoteView],
    posicoes: &[PosicaoComItens],
) -> Vec<TarefaReposicaoFefo> {
    let mut lotes_por_prod: HashMap<&str, Vec<&AlocacaoLoteView>> = HashMap::new();
    for l in lotes {
        if l.caixas > 0 {
            lotes_por_prod.entry(l.produto_codigo.as_str()).or_default().push(l);
        }
    }

    // Mapeia destinos Picking disponíveis por produto: (posicao_id, posicao_codigo, andar, capacidade_caixas)
    // Vãos fora da medição real nunca podem ser destino de reposição FEFO.
    let mut picking_elegiveis: HashSet<&str> = HashSet::new();
    let mut pick_por_prod: HashMap<&str, Vec<(&str, &str, i32, i32)>> = HashMap::new();
    for pos in posicoes {
        if !pos.posicao.ativo || pos.posicao.papel != "picking" || eh_vao_fora_medicao_real(&pos.posicao) {
            continue;
        }
        picking_elegiveis.insert(pos.posicao.id.as_str());
        for it in &pos.itens {
            pick_por_prod
                .entry(it.produto_codigo.as_str())
                .or_default()
                .push((
                    pos.posicao.id.as_str(),
                    pos.posicao.codigo.as_str(),
                    pos.posicao.andar,
                    it.total_caixas,
                ));
        }
    }

    let mut tarefas = Vec::new();

    for (prod_cod, lista) in lotes_por_prod {
        let mut pulmao: Vec<&AlocacaoLoteView> =
            lista.iter().copied().filter(|l| l.papel == "pulmao").collect();
        if pulmao.is_empty() {
            continue;
        }
        pulmao.sort_by(|a, b| {
            let va = a.data_validade.as_deref().unwrap_or("9999-12-31");
            let vb = b.data_validade.as_deref().unwrap_or("9999-12-31");
            va.cmp(vb).then_with(|| a.lote.cmp(&b.lote))
        });

        let picking: Vec<&AlocacaoLoteView> =
            lista.iter().copied().filter(|l| l.papel == "picking").collect();

        // Destino picking prioritário: onde já existe alocação no mapa ou onde já há lote em picking elegível
        let destino_info = pick_por_prod
            .get(prod_cod)
            .and_then(|v| v.iter().min_by_key(|x| x.2).copied())
            .or_else(|| {
                picking
                    .iter()
                    .find(|l| picking_elegiveis.contains(l.posicao_id.as_str()))
                    .map(|l| {
                        (
                            l.posicao_id.as_str(),
                            l.posicao_codigo.as_str(),
                            l.andar,
                            l.caixas,
                        )
                    })
            });

        let Some((dest_id, dest_cod, _andar, cap_picking)) = destino_info else {
            continue;
        };

        let mais_antigo_pulmao = pulmao[0];
        let mais_antigo_pick_val = picking
            .iter()
            .filter_map(|l| l.data_validade.as_deref())
            .min();

        let violacao_fefo = match (
            mais_antigo_pulmao.data_validade.as_deref(),
            mais_antigo_pick_val,
        ) {
            (Some(val_pulm), Some(val_pick)) => val_pulm < val_pick,
            _ => false,
        };

        let caixas_no_picking: i32 = picking.iter().fold(0i32, |acc, l| acc.saturating_add(l.caixas));
        let meta_reposicao = (cap_picking / 2).max(1);
        let precisa_repor = caixas_no_picking == 0 || caixas_no_picking < meta_reposicao;

        if violacao_fefo {
            let sugeridas = if cap_picking > 0 {
                mais_antigo_pulmao.caixas.min(cap_picking.max(1))
            } else {
                mais_antigo_pulmao.caixas
            };
            tarefas.push(TarefaReposicaoFefo {
                tipo: "violacao_fefo".into(),
                prioridade: 1,
                produto_codigo: prod_cod.to_string(),
                produto_descricao: mais_antigo_pulmao.produto_descricao.clone(),
                lote_id: mais_antigo_pulmao.id.clone(),
                lote: mais_antigo_pulmao.lote.clone(),
                data_validade: mais_antigo_pulmao.data_validade.clone(),
                dias_para_vencer: mais_antigo_pulmao.dias_para_vencer,
                origem_posicao_id: mais_antigo_pulmao.posicao_id.clone(),
                origem_posicao_codigo: mais_antigo_pulmao.posicao_codigo.clone(),
                destino_posicao_id: dest_id.to_string(),
                destino_posicao_codigo: dest_cod.to_string(),
                caixas_disponiveis: mais_antigo_pulmao.caixas,
                caixas_sugeridas: sugeridas.max(1),
                motivo: format!(
                    "Pulmão {} vence antes do Picking {} (FEFO)",
                    mais_antigo_pulmao.posicao_codigo, dest_cod
                ),
            });
        } else if precisa_repor {
            let alvo = (cap_picking - caixas_no_picking).max(1);
            let sugeridas = mais_antigo_pulmao.caixas.min(alvo).max(1);
            tarefas.push(TarefaReposicaoFefo {
                tipo: "reposicao_picking".into(),
                prioridade: 2,
                produto_codigo: prod_cod.to_string(),
                produto_descricao: mais_antigo_pulmao.produto_descricao.clone(),
                lote_id: mais_antigo_pulmao.id.clone(),
                lote: mais_antigo_pulmao.lote.clone(),
                data_validade: mais_antigo_pulmao.data_validade.clone(),
                dias_para_vencer: mais_antigo_pulmao.dias_para_vencer,
                origem_posicao_id: mais_antigo_pulmao.posicao_id.clone(),
                origem_posicao_codigo: mais_antigo_pulmao.posicao_codigo.clone(),
                destino_posicao_id: dest_id.to_string(),
                destino_posicao_codigo: dest_cod.to_string(),
                caixas_disponiveis: mais_antigo_pulmao.caixas,
                caixas_sugeridas: sugeridas,
                motivo: if caixas_no_picking == 0 {
                    format!("Picking {} sem lote ativo; descer do Pulmão", dest_cod)
                } else {
                    format!(
                        "Picking {} com {} cx (abaixo de 50% de {} cx)",
                        dest_cod, caixas_no_picking, cap_picking
                    )
                },
            });
        }
    }

    tarefas.sort_by(|a, b| {
        a.prioridade
            .cmp(&b.prioridade)
            .then_with(|| {
                a.dias_para_vencer
                    .unwrap_or(i64::MAX)
                    .cmp(&b.dias_para_vencer.unwrap_or(i64::MAX))
            })
            .then_with(|| a.produto_codigo.cmp(&b.produto_codigo))
    });

    tarefas
}

#[cfg(test)]
mod tests {
    use super::*;

    fn caixa_exemplo(id: &str, a: f64, c: f64, l: f64, emp: i32) -> Caixa {
        Caixa {
            id: id.into(),
            codigo: id.into(),
            nome: id.into(),
            altura_cm: a,
            comprimento_cm: c,
            largura_cm: l,
            empilhamento_max: emp,
            insumo_erp_codigo: None,
            pode_girar: true,
            peso_bruto_kg: None,
            peso_tara_kg: None,
            ativo: true,
            observacoes: None,
            cadastro_incompleto: false,
            campos_pendentes: vec![],
        }
    }

    fn pos_exemplo(codigo: &str, coluna_ordem: i32, nivel: i32, papel: &str, altura_cm: f64) -> Posicao {
        Posicao {
            id: format!("est:{codigo}"),
            estrutura_id: "est".into(),
            codigo: codigo.into(),
            coluna: codigo[..1].to_string(),
            coluna_ordem,
            nivel,
            andar: ((nivel - 1) / 2) + 1,
            lado: if nivel % 2 == 1 { 1 } else { 2 },
            papel: papel.into(),
            largura_cm: 100.0,
            comprimento_cm: 120.0,
            altura_cm,
            altura_medida: false,
            ativo: true,
            observacoes: None,
            tipo_ocupacao: "padrao".into(),
            ocupacao_manual_pct: None,
            etiqueta_livre: None,
            reserva_motivo: None,
            reserva_ate: None,
            compartilhado_fracionado: false,
            linhas_permitidas: vec![],
        }
    }

    #[test]
    fn palavra_inteira_atacadista_nao_da_falso_positivo_em_dac() {
        let regras = vec![
            Atacadista {
                id: "1".into(),
                nome_exibicao: "DAC".into(),
                termo_busca: "DAC".into(),
                cliente_codigo: None,
                ativo: true,
                pedidos_encontrados: 0,
            },
            Atacadista {
                id: "2".into(),
                nome_exibicao: "Lojas Santa Lucia".into(),
                termo_busca: "SANTA LUCIA".into(),
                cliente_codigo: None,
                ativo: true,
                pedidos_encontrados: 0,
            },
        ];
        assert!(e_cliente_atacadista(None, Some("DAC DISTRIBUIDORA LTDA"), &regras).is_some());
        assert!(e_cliente_atacadista(None, Some("COMERCIAL DAC-BA"), &regras).is_some());
        assert!(e_cliente_atacadista(None, Some("SOCIEDADE BELEZA LTDA"), &regras).is_none());
        assert!(e_cliente_atacadista(None, Some("ATIVIDADE COSMETICOS"), &regras).is_none());
        assert!(e_cliente_atacadista(None, Some("LOJAS SANTA LÚCIA LTDA"), &regras).is_some());
    }

    #[test]
    fn geometria_caixa_24_em_vao_74_1_cm_fecha_com_planilha() {
        let cx24 = caixa_exemplo("24", 24.7, 26.8, 15.8, 4);
        let a2 = pos_exemplo("A2", 1, 2, "picking", 74.1);
        let g = calcular_geometria_alocacao(&a2, Some(&cx24), 3, 3, Some(12), 500.0);
        assert_eq!(g.caixas_comp, 4);
        assert_eq!(g.max_cam, 3);
        assert_eq!(g.total_caixas, 36);
        assert_eq!(g.total_unidades, 432);
        assert!(!g.estouro_altura);
        assert!((g.largura_ocupada_cm - 47.4).abs() < 1e-6);
    }

    #[test]
    fn curva_abc_classifica_80_95_100() {
        let mk = |cod: &str, v: f64| ProdutoDimensao {
            codigo: cod.into(),
            descricao: cod.into(),
            codigo_barras: None,
            linha_prefix: "2.11".into(),
            nome_linha: "Hair".into(),
            linha_principal: None,
            situacao: "ativo".into(),
            tipo: "acabado".into(),
            familia: None,
            incluir_abc_override: None,
            incluir_abc_efetivo: true,
            motivo_fora_abc: None,
            atendimento: "estoque".into(),
            eh_kit: false,
            eh_coloracao: false,
            grupo_alocacao: "2.11".into(),
            grupo_alocacao_nome: "Hair".into(),
            estoque_atual: 0.0,
            estoque_caixas: None,
            qtde_cx_erp: Some(12),
            qtde_cx_efetiva: Some(12),
            qtde_cx_origem: "erp".into(),
            caixa_id: Some("9".into()),
            caixa_codigo: Some("9".into()),
            caixa_nome: Some("9".into()),
            caixa_origem: "manual".into(),
            caixa_altura_cm: Some(22.5),
            caixa_comprimento_cm: Some(19.5),
            caixa_largura_cm: Some(14.7),
            empilhamento_max: Some(4),
            peso_unitario_kg: None,
            peso_caixa_estimado_kg: None,
            classe_empilhamento: "padrao".into(),
            insumo_caixa_erp: None,
            insumo_caixa_erp_desc: None,
            camadas_override: None,
            vendas_varejo: v,
            media_varejo: v / 12.0,
            vendas_atacado: 0.0,
            media_atacado: 0.0,
            vendas_total: v,
            media_total: v / 12.0,
            percentual_abc: 0.0,
            acumulado_abc: 0.0,
            curva_abc: String::new(),
            meta_meses_efetiva: 2.0,
            caixas_necessarias_picking: 1,
            caixas_necessarias_pulmao: 0,
            caixas_necessarias_total: 1,
            alocacoes: vec![],
            enderecos_picking: vec![],
            enderecos_pulmao: vec![],
            total_caixas_alocadas: 0,
            total_unidades_alocadas: 0,
            cobertura_meses_alocada: None,
            situacao_alocacao: "sem_endereco".into(),
            op_pendente_unidades: 0,
            op_pendente_caixas: 0,
            op_pendente_lotes: 0,
            op_proxima_etapa: None,
            vendas_abertas_unidades: 0,
            vendas_abertas_caixas: 0,
            saldo_projetado_unidades: 0,
            caixas_alvo_estoque: 0,
            enderecos_picking_global: vec![],
            enderecos_pulmao_global: vec![],
            estruturas_alocadas: vec![],
            total_caixas_alocadas_global: 0,
            total_unidades_alocadas_global: 0,
            tem_estrutura_liberada: true,
            sugestao_caixa_id: None,
            sugestao_caixa_codigo: None,
            sugestao_insumo_erp: None,
            motivo_sugestao_caixa: None,
            frequencia_pedidos_mes: 0.0,
            demanda_pico_p85_mes: 0.0,
            estabilidade_picking: "estavel".into(),
            afinidade_top: vec![],
        };
        let mut prods = vec![mk("p1", 700.0), mk("p2", 200.0), mk("p3", 100.0)];
        aplicar_curva_abc(&mut prods);
        assert_eq!(prods[0].curva_abc, "A");
        assert_eq!(prods[1].curva_abc, "B");
        assert_eq!(prods[2].curva_abc, "C");
    }

    #[test]
    fn sugestao_respeita_fixado_e_separa_picking_e_pulmao() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let cx132 = caixa_exemplo("132", 17.6, 26.4, 26.4, 4);
        let posicoes = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("A9", 1, 9, "pulmao", 74.0),
            pos_exemplo("B9", 2, 9, "pulmao", 74.0),
        ];
        let existentes = vec![AlocacaoExistente {
            id: "fix1".into(),
            posicao_id: "est:A1".into(),
            produto_codigo: "2.11.001".into(),
            fileiras_largura: 2,
            camadas_altura: 3,
            fixado: true,
            largura_ocupada_cm: 29.4,
            orientacao_modo: "auto".into(),
            empilhado_sobre: None,
        }];
        let p_varejo = ProdutoDimensao {
            codigo: "2.11.001".into(),
            descricao: "Shampoo".into(),
            codigo_barras: None,
            linha_prefix: "2.11".into(),
            nome_linha: "Hair".into(),
            linha_principal: None,
            situacao: "ativo".into(),
            tipo: "acabado".into(),
            familia: None,
            incluir_abc_override: None,
            incluir_abc_efetivo: true,
            motivo_fora_abc: None,
            atendimento: "estoque".into(),
            eh_kit: false,
            eh_coloracao: false,
            grupo_alocacao: "2.11".into(),
            grupo_alocacao_nome: "Hair".into(),
            estoque_atual: 100.0,
            estoque_caixas: Some(9),
            qtde_cx_erp: Some(12),
            qtde_cx_efetiva: Some(12),
            qtde_cx_origem: "erp".into(),
            caixa_id: Some("9".into()),
            caixa_codigo: Some("9".into()),
            caixa_nome: Some("9".into()),
            caixa_origem: "manual".into(),
            caixa_altura_cm: Some(22.5),
            caixa_comprimento_cm: Some(19.5),
            caixa_largura_cm: Some(14.7),
            empilhamento_max: Some(4),
            peso_unitario_kg: None,
            peso_caixa_estimado_kg: None,
            classe_empilhamento: "padrao".into(),
            insumo_caixa_erp: None,
            insumo_caixa_erp_desc: None,
            camadas_override: None,
            vendas_varejo: 1200.0,
            media_varejo: 100.0,
            vendas_atacado: 0.0,
            media_atacado: 0.0,
            vendas_total: 1200.0,
            media_total: 100.0,
            percentual_abc: 20.0,
            acumulado_abc: 20.0,
            curva_abc: "A".into(),
            meta_meses_efetiva: 2.0,
            caixas_necessarias_picking: 17, // já tem 2*6*3 = 36 fixadas em A1
            caixas_necessarias_pulmao: 0,
            caixas_necessarias_total: 17,
            alocacoes: vec![],
            enderecos_picking: vec!["A1".into()],
            enderecos_pulmao: vec![],
            total_caixas_alocadas: 36,
            total_unidades_alocadas: 432,
            cobertura_meses_alocada: Some(4.32),
            situacao_alocacao: "ok".into(),
            op_pendente_unidades: 0,
            op_pendente_caixas: 0,
            op_pendente_lotes: 0,
            op_proxima_etapa: None,
            vendas_abertas_unidades: 0,
            vendas_abertas_caixas: 0,
            saldo_projetado_unidades: 100,
            caixas_alvo_estoque: 9,
            enderecos_picking_global: vec!["A1".into()],
            enderecos_pulmao_global: vec![],
            estruturas_alocadas: vec!["est".into()],
            total_caixas_alocadas_global: 36,
            total_unidades_alocadas_global: 432,
            tem_estrutura_liberada: true,
            sugestao_caixa_id: None,
            sugestao_caixa_codigo: None,
            sugestao_insumo_erp: None,
            motivo_sugestao_caixa: None,
            frequencia_pedidos_mes: 0.0,
            demanda_pico_p85_mes: 0.0,
            estabilidade_picking: "estavel".into(),
            afinidade_top: vec![],
        };
        let p_kit = ProdutoDimensao {
            codigo: "2.12.052".into(),
            descricao: "Kit Mais Liso".into(),
            codigo_barras: None,
            linha_prefix: "2.12".into(),
            nome_linha: "Hair".into(),
            linha_principal: None,
            situacao: "ativo".into(),
            tipo: "kit".into(),
            familia: None,
            incluir_abc_override: None,
            incluir_abc_efetivo: true,
            motivo_fora_abc: None,
            atendimento: "estoque".into(),
            eh_kit: true,
            eh_coloracao: false,
            grupo_alocacao: "kits:2.12".into(),
            grupo_alocacao_nome: "Kits — Hair".into(),
            estoque_atual: 300.0,
            estoque_caixas: Some(100),
            qtde_cx_erp: Some(3),
            qtde_cx_efetiva: Some(3),
            qtde_cx_origem: "erp".into(),
            caixa_id: Some("132".into()),
            caixa_codigo: Some("132".into()),
            caixa_nome: Some("132".into()),
            caixa_origem: "manual".into(),
            caixa_altura_cm: Some(17.6),
            caixa_comprimento_cm: Some(26.4),
            caixa_largura_cm: Some(26.4),
            empilhamento_max: Some(4),
            peso_unitario_kg: None,
            peso_caixa_estimado_kg: None,
            classe_empilhamento: "padrao".into(),
            insumo_caixa_erp: None,
            insumo_caixa_erp_desc: None,
            camadas_override: None,
            vendas_varejo: 360.0,
            media_varejo: 30.0,
            vendas_atacado: 1800.0,
            media_atacado: 150.0,
            vendas_total: 2160.0,
            media_total: 180.0,
            percentual_abc: 80.0,
            acumulado_abc: 100.0,
            curva_abc: "A".into(),
            meta_meses_efetiva: 2.0,
            caixas_necessarias_picking: 20, // 1 fileira em A1 = 4*4 = 16 -> excedente 4 + 100 vai pro pulmão
            caixas_necessarias_pulmao: 100,
            caixas_necessarias_total: 120,
            alocacoes: vec![],
            enderecos_picking: vec![],
            enderecos_pulmao: vec![],
            total_caixas_alocadas: 0,
            total_unidades_alocadas: 0,
            cobertura_meses_alocada: None,
            situacao_alocacao: "sem_endereco".into(),
            op_pendente_unidades: 0,
            op_pendente_caixas: 0,
            op_pendente_lotes: 0,
            op_proxima_etapa: None,
            vendas_abertas_unidades: 0,
            vendas_abertas_caixas: 0,
            saldo_projetado_unidades: 300,
            caixas_alvo_estoque: 100,
            enderecos_picking_global: vec![],
            enderecos_pulmao_global: vec![],
            estruturas_alocadas: vec![],
            total_caixas_alocadas_global: 0,
            total_unidades_alocadas_global: 0,
            tem_estrutura_liberada: true,
            sugestao_caixa_id: None,
            sugestao_caixa_codigo: None,
            sugestao_insumo_erp: None,
            motivo_sugestao_caixa: None,
            frequencia_pedidos_mes: 0.0,
            demanda_pico_p85_mes: 0.0,
            estabilidade_picking: "estavel".into(),
            afinidade_top: vec![],
        };
        let res = sugerir_alocacao(
            "est",
            &posicoes,
            &[cx9, cx132],
            &existentes,
            &[p_varejo, p_kit],
            &[],
            true,
            true,
            true,
        );
        // 2.11.001 já está fixado e coberto -> nenhuma nova proposta pra ele
        assert!(res.propostas.iter().all(|p| p.produto_codigo == "2.12.052"));
        assert!(res.propostas.iter().any(|p| p.posicao_codigo == "A1" && p.papel == "picking"));
        assert!(res.propostas.iter().any(|p| p.papel == "pulmao"));
    }

    #[test]
    fn mover_para_vao_menor_reduz_camadas_e_vao_maior_expande_ate_limite() {
        let cx24 = Caixa {
            id: "cx_24".into(),
            codigo: "24".into(),
            nome: "CX 24".into(),
            altura_cm: 24.7,
            comprimento_cm: 26.8,
            largura_cm: 15.8,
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
        // De 100cm (4 camadas) para 74.0cm -> cabe apenas 2 (24.7*3=74.1 > 74.0)
        assert_eq!(calcular_camadas_compat_vao(74.0, Some(&cx24), None, 4), 2);
        // Para 74.1cm exato -> cabe 3
        assert_eq!(calcular_camadas_compat_vao(74.1, Some(&cx24), None, 2), 3);
        // Para 100.0cm -> expande até empilhamento_max = 4
        assert_eq!(calcular_camadas_compat_vao(100.0, Some(&cx24), None, 2), 4);
    }

    #[test]
    fn mover_respeita_override_explicito_e_fallback_sem_caixa() {
        assert_eq!(calcular_camadas_compat_vao(74.0, None, None, 3), 3);
        assert_eq!(calcular_camadas_compat_vao(74.0, None, None, 0), 1);
        assert_eq!(calcular_camadas_compat_vao(74.0, None, Some(2), 5), 2);
    }

    fn prod_teste_abc(
        codigo: &str,
        descricao: &str,
        linha_prefix: &str,
        linha_principal: Option<&str>,
        vendas: f64,
        incluir_override: Option<bool>,
    ) -> ProdutoDimensao {
        let (efetivo, motivo) = elegibilidade_abc_efetiva(incluir_override, "acabado", vendas, "ativo");
        let (grupo_alocacao, grupo_alocacao_nome) =
            definir_grupo_alocacao(None, false, linha_prefix, linha_principal, linha_prefix);
        ProdutoDimensao {
            codigo: codigo.into(),
            descricao: descricao.into(),
            codigo_barras: None,
            linha_prefix: linha_prefix.into(),
            nome_linha: linha_prefix.into(),
            linha_principal: linha_principal.map(str::to_string),
            situacao: "ativo".into(),
            tipo: "acabado".into(),
            familia: None,
            incluir_abc_override: incluir_override,
            incluir_abc_efetivo: efetivo,
            motivo_fora_abc: motivo,
            atendimento: "estoque".into(),
            eh_kit: false,
            eh_coloracao: false,
            grupo_alocacao,
            grupo_alocacao_nome,
            estoque_atual: 50.0,
            estoque_caixas: Some(5),
            qtde_cx_erp: Some(12),
            qtde_cx_efetiva: Some(12),
            qtde_cx_origem: "erp".into(),
            caixa_id: Some("9".into()),
            caixa_codigo: Some("9".into()),
            caixa_nome: Some("9".into()),
            caixa_origem: "manual".into(),
            caixa_altura_cm: Some(22.5),
            caixa_comprimento_cm: Some(19.5),
            caixa_largura_cm: Some(14.7),
            empilhamento_max: Some(4),
            peso_unitario_kg: None,
            peso_caixa_estimado_kg: None,
            classe_empilhamento: "padrao".into(),
            insumo_caixa_erp: None,
            insumo_caixa_erp_desc: None,
            camadas_override: None,
            vendas_varejo: vendas,
            media_varejo: vendas / 12.0,
            vendas_atacado: 0.0,
            media_atacado: 0.0,
            vendas_total: vendas,
            media_total: vendas / 12.0,
            percentual_abc: 0.0,
            acumulado_abc: 0.0,
            curva_abc: String::new(),
            meta_meses_efetiva: 2.0,
            caixas_necessarias_picking: 2,
            caixas_necessarias_pulmao: 0,
            caixas_necessarias_total: 2,
            alocacoes: vec![],
            enderecos_picking: vec![],
            enderecos_pulmao: vec![],
            total_caixas_alocadas: 0,
            total_unidades_alocadas: 0,
            cobertura_meses_alocada: None,
            situacao_alocacao: "sem_endereco".into(),
            op_pendente_unidades: 0,
            op_pendente_caixas: 0,
            op_pendente_lotes: 0,
            op_proxima_etapa: None,
            vendas_abertas_unidades: 0,
            vendas_abertas_caixas: 0,
            saldo_projetado_unidades: 50,
            caixas_alvo_estoque: 5,
            enderecos_picking_global: vec![],
            enderecos_pulmao_global: vec![],
            estruturas_alocadas: vec![],
            total_caixas_alocadas_global: 0,
            total_unidades_alocadas_global: 0,
            tem_estrutura_liberada: true,
            sugestao_caixa_id: None,
            sugestao_caixa_codigo: None,
            sugestao_insumo_erp: None,
            motivo_sugestao_caixa: None,
            frequencia_pedidos_mes: 0.0,
            demanda_pico_p85_mes: 0.0,
            estabilidade_picking: "estavel".into(),
            afinidade_top: vec![],
        }
    }

    #[test]
    fn curva_abc_separa_hair_e_natum_e_exclui_itens_apoio() {
        let mut sacola = prod_teste_abc("2.99.001", "Sacola Personalizada Hair", "2.15", Some("2"), 5000.0, None);
        sacola.tipo = "apoio".into();
        (sacola.incluir_abc_efetivo, sacola.motivo_fora_abc) =
            elegibilidade_abc_efetiva(None, "apoio", 5000.0, "ativo");
        let mut prods = vec![
            prod_teste_abc("2.11.001", "Shampoo Hair", "2.11", Some("2"), 900.0, None),
            prod_teste_abc("2.11.002", "Condicionador Hair", "2.11", Some("2"), 100.0, None),
            sacola,
            prod_teste_abc("1.01.001", "Sabonete Natum", "1.01", Some("1"), 80.0, None),
            prod_teste_abc("1.01.002", "Oleo Natum Sem Giro", "1.01", Some("1"), 0.0, None),
        ];
        aplicar_curva_abc(&mut prods);
        let by = |cod: &str| prods.iter().find(|p| p.codigo == cod).unwrap().clone();
        // Hair calcula só dentro da linha 2 (900 + 100 = 1000) -> 2.11.001 = 90%, A; sacola = FORA
        assert_eq!(by("2.11.001").curva_abc, "A");
        assert!((by("2.11.001").percentual_abc - 90.0).abs() < 1e-6);
        assert_eq!(by("2.99.001").curva_abc, "FORA");
        // Natum calcula só dentro da linha 1 (80 = 100% da Natum), nunca é ofuscado por Hair
        assert_eq!(by("1.01.001").curva_abc, "A");
        assert!((by("1.01.001").percentual_abc - 100.0).abs() < 1e-6);
        assert_eq!(by("1.01.002").curva_abc, "FORA");
    }

    #[test]
    fn elegibilidade_abc_respeita_override_manual() {
        let (ef_auto_apoio, mot1) = elegibilidade_abc_efetiva(None, "apoio", 500.0, "ativo");
        assert!(!ef_auto_apoio);
        assert!(mot1.is_some());

        let (ef_forcado, mot2) = elegibilidade_abc_efetiva(Some(true), "apoio", 0.0, "ativo");
        assert!(ef_forcado);
        assert!(mot2.is_none());

        let (ef_removido, mot3) = elegibilidade_abc_efetiva(Some(false), "acabado", 1000.0, "ativo");
        assert!(!ef_removido);
        assert!(mot3.is_some());
    }

    #[test]
    fn sugestao_respeita_linhas_permitidas_da_prateleira() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let posicoes = vec![pos_exemplo("A1", 1, 1, "picking", 74.1)];
        let hair = prod_teste_abc("2.11.001", "Shampoo Hair", "2.11", Some("2"), 500.0, None);
        let natum = prod_teste_abc("1.01.001", "Sabonete Natum", "1.01", Some("1"), 500.0, None);
        let mut prods = vec![hair, natum];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "estante_principal",
            &posicoes,
            &[cx9],
            &[],
            &prods,
            &["2".to_string()],
            true,
            true,
            true,
        );
        assert_eq!(res.propostas.len(), 1);
        assert_eq!(res.propostas[0].produto_codigo, "2.11.001");
    }

    #[test]
    fn coloracao_e_kits_tem_curva_abc_e_regra_de_prateleira_separados() {
        let mut t1 = prod_teste_abc("1.34.001", "TIN PRETO NATUM", "1", Some("1"), 800.0, None);
        t1.familia = Some("coloracao".into());
        t1.eh_coloracao = true;
        (t1.grupo_alocacao, t1.grupo_alocacao_nome) =
            definir_grupo_alocacao(Some("coloracao"), false, "1", Some("1"), "Natum");

        let aox = prod_teste_abc("1.33.001", "AOX 20 VOL NATUM", "1", Some("1"), 200.0, None);

        let mut kit_hair = prod_teste_abc("2.12.052", "KIT MAIS LISO", "2.12", Some("2"), 500.0, None);
        kit_hair.tipo = "kit".into();
        kit_hair.eh_kit = true;
        (kit_hair.grupo_alocacao, kit_hair.grupo_alocacao_nome) =
            definir_grupo_alocacao(None, true, "2.12", Some("2"), "Hair Extrattus");

        let hair = prod_teste_abc("2.11.001", "SHAMPOO HAIR", "2.11", Some("2"), 1000.0, None);

        let mut prods = vec![t1, aox, kit_hair, hair];
        aplicar_curva_abc(&mut prods);

        let by = |cod: &str| prods.iter().find(|p| p.codigo == cod).unwrap().clone();
        // Coloração calcula só dentro de "coloracao" -> 100% A, sem misturar com AOX da linha 1
        assert_eq!(by("1.34.001").grupo_alocacao, "coloracao");
        assert!((by("1.34.001").percentual_abc - 100.0).abs() < 1e-6);
        assert_eq!(by("1.33.001").grupo_alocacao, "1");
        assert!((by("1.33.001").percentual_abc - 100.0).abs() < 1e-6);
        // Kit calcula separado da linha 2
        assert_eq!(by("2.12.052").grupo_alocacao, "kits:2");
        assert!((by("2.12.052").percentual_abc - 100.0).abs() < 1e-6);
        assert!((by("2.11.001").percentual_abc - 100.0).abs() < 1e-6);

        // Regra de prateleira: só ["1"] NÃO aceita Coloração nem Kit Natum
        assert!(!produto_pertence_a_linhas(&by("1.34.001"), &["1".into()]));
        assert!(produto_pertence_a_linhas(&by("1.33.001"), &["1".into()]));
        assert!(produto_pertence_a_linhas(&by("1.34.001"), &["coloracao".into()]));
        assert!(!produto_pertence_a_linhas(&by("2.12.052"), &["2".into()]));
        assert!(produto_pertence_a_linhas(
            &by("2.12.052"),
            &["2".into(), "kits:2".into()],
        ));
    }

    #[test]
    fn sugestao_mantem_kits_proximos_da_linha_principal() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let posicoes = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("B1", 2, 1, "picking", 74.1),
        ];
        let mut hair = prod_teste_abc("2.11.001", "SHAMPOO HAIR", "2.11", Some("2"), 600.0, None);
        hair.media_total = 50.0;
        let mut kit_hair = prod_teste_abc("2.12.052", "KIT HAIR", "2.12", Some("2"), 900.0, None);
        kit_hair.tipo = "kit".into();
        kit_hair.eh_kit = true;
        kit_hair.media_total = 75.0;
        (kit_hair.grupo_alocacao, kit_hair.grupo_alocacao_nome) =
            definir_grupo_alocacao(None, true, "2.12", Some("2"), "Hair Extrattus");

        let mut prods = vec![hair, kit_hair];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &posicoes,
            &[cx9],
            &[],
            &prods,
            &["2".into(), "kits:2".into()],
            true,
            true,
            true,
        );
        assert_eq!(res.propostas.len(), 2);
        assert_eq!(res.propostas[0].produto_codigo, "2.11.001");
        assert_eq!(res.propostas[1].produto_codigo, "2.12.052");
    }

    #[test]
    fn peso_caixa_classe_empilhamento_e_acesso_por_cota_funcionam() {
        // Override manual prevalece
        assert_eq!(
            calcular_peso_caixa_estimado_kg(Some(14.5), Some(0.5), Some(12)),
            Some(14.5)
        );
        // Cálculo automático: 0.5 kg * 12 un + 0.4 tara caixa = 6.4 kg
        assert_eq!(
            calcular_peso_caixa_estimado_kg(None, Some(0.5), Some(12)),
            Some(6.4)
        );
        assert_eq!(calcular_peso_caixa_estimado_kg(None, None, Some(12)), None);

        assert_eq!(classificar_empilhamento(Some(14.0), Some(4), false), "base");
        assert_eq!(classificar_empilhamento(Some(6.0), Some(2), false), "base");
        assert_eq!(classificar_empilhamento(Some(2.5), Some(4), false), "topo");
        assert_eq!(classificar_empilhamento(Some(6.0), Some(4), true), "topo");
        assert_eq!(classificar_empilhamento(Some(6.0), Some(4), false), "padrao");

        let posicoes = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            Posicao { andar: 2, ..pos_exemplo("A3", 1, 3, "picking", 74.0) },
            Posicao { andar: 3, ..pos_exemplo("A5", 1, 5, "pulmao", 74.0) },
        ];
        let cotas = calcular_cotas_base_andares(&posicoes);
        assert_eq!(cotas.get(&1).copied(), Some(0.0));
        assert_eq!(cotas.get(&2).copied(), Some(74.1));
        assert_eq!(cotas.get(&3).copied(), Some(148.1));
        assert_eq!(acesso_equipamento_por_cota(0.0), "manual");
        assert_eq!(acesso_equipamento_por_cota(74.1), "manual");
        assert_eq!(acesso_equipamento_por_cota(148.1), "empilhadeira");
    }

    #[test]
    fn sugestao_ignora_vaos_mistos_e_reservados() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let mut misto = pos_exemplo("A1", 1, 1, "picking", 74.1);
        misto.tipo_ocupacao = "misto".into();
        let mut reservado = pos_exemplo("B1", 2, 1, "picking", 74.1);
        reservado.tipo_ocupacao = "reservado".into();
        let padrao = pos_exemplo("C1", 3, 1, "picking", 74.1);

        let mut prods = vec![prod_teste_abc("2.11.001", "SHAMPOO HAIR", "2.11", Some("2"), 600.0, None)];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &[misto, reservado, padrao],
            &[cx9],
            &[],
            &prods,
            &[],
            true,
            true,
            true,
        );
        assert_eq!(res.propostas.len(), 1);
        assert_eq!(res.propostas[0].posicao_codigo, "C1");
    }

    #[test]
    fn sugestao_prioriza_dedicado_para_curva_a_e_compartilhado_para_curva_c() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let mut comp = pos_exemplo("A1", 1, 1, "picking", 74.1);
        comp.compartilhado_fracionado = true;
        let dedicado = pos_exemplo("B1", 2, 1, "picking", 74.1);

        let mut prods = vec![
            prod_teste_abc("2.11.001", "SHAMPOO CURVA A", "2.11", Some("2"), 850.0, None),
            prod_teste_abc("2.11.002", "COND CURVA B", "2.11", Some("2"), 120.0, None),
            prod_teste_abc("2.11.003", "SERUM CURVA C", "2.11", Some("2"), 30.0, None),
        ];
        aplicar_curva_abc(&mut prods);
        assert_eq!(prods[0].curva_abc, "A");
        assert_eq!(prods[2].curva_abc, "C");

        let posicoes = vec![comp, dedicado];
        let res_a = sugerir_alocacao(
            "est",
            &posicoes,
            &[cx9.clone()],
            &[],
            &[prods[0].clone()],
            &[],
            true,
            true,
            true,
        );
        assert_eq!(res_a.propostas[0].posicao_codigo, "B1");

        let res_c = sugerir_alocacao(
            "est",
            &posicoes,
            &[cx9],
            &[],
            &[prods[2].clone()],
            &[],
            true,
            true,
            true,
        );
        assert_eq!(res_c.propostas[0].posicao_codigo, "A1");
    }

    #[test]
    fn conversao_op_kg_para_unidades_e_classificacao_espaco() {
        assert_eq!(prioridade_etapa_op("Envase"), 1);
        assert_eq!(prioridade_etapa_op("Liberado para Envase"), 2);
        assert_eq!(prioridade_etapa_op("Produzido"), 3);

        assert_eq!(calcular_unidades_op(140.0, None, Some(0.25), 0.0), 560);
        assert_eq!(calcular_unidades_op(100.0, Some(500.0), Some(0.25), 120.0), 380);
        assert_eq!(calcular_unidades_op(1000.0, Some(200.0), Some(5.0), 0.0), 200);

        assert_eq!(
            classificar_espaco_op(None, Some(10), 5, 20, true),
            ("sem_qtde_cx".into(), 0)
        );
        assert_eq!(
            classificar_espaco_op(Some(12), Some(10), 5, 0, false),
            ("sem_endereco".into(), 5)
        );
        assert_eq!(
            classificar_espaco_op(Some(12), Some(20), 15, 24, true),
            ("falta_espaco".into(), 11)
        );
        assert_eq!(
            classificar_espaco_op(Some(12), Some(10), 10, 24, true),
            ("ok".into(), 0)
        );
    }

    #[test]
    fn sugestao_prioriza_chao_para_pesados_e_manual_para_curva_a() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let mut alt_emp = pos_exemplo("A5", 1, 5, "picking", 74.0);
        alt_emp.andar = 3;
        let mut alt_man = pos_exemplo("B3", 2, 3, "picking", 74.0);
        alt_man.andar = 2;
        let mut chao = pos_exemplo("C1", 3, 1, "picking", 74.0);
        chao.andar = 1;

        let mut pesado = prod_teste_abc("2.11.001", "SHAMPOO 5L PESADO", "2.11", Some("2"), 900.0, None);
        pesado.classe_empilhamento = "base".into();
        aplicar_curva_abc(std::slice::from_mut(&mut pesado));

        let res = sugerir_alocacao(
            "est",
            &[alt_emp, alt_man, chao],
            &[cx9],
            &[],
            &[pesado],
            &[],
            true,
            true,
            true,
        );
        assert_eq!(res.propostas.len(), 1);
        assert_eq!(res.propostas[0].posicao_codigo, "C1");
        assert_eq!(res.propostas[0].acesso_equipamento, "manual");
        assert_eq!(res.resumo.propostas_manual_count, 1);
        assert_eq!(res.resumo.propostas_empilhadeira_count, 0);
    }

    #[test]
    fn sugestao_reserva_pulmao_quando_considerar_ops_chegando_ativo() {
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let p_pick = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let p_pulm = pos_exemplo("A9", 1, 9, "pulmao", 74.0);

        let mut p = prod_teste_abc("2.11.001", "SHAMPOO COM OP", "2.11", Some("2"), 600.0, None);
        p.estoque_caixas = Some(40);
        p.caixas_necessarias_picking = 2;
        p.caixas_necessarias_pulmao = 0;
        p.op_pendente_caixas = 30;
        aplicar_curva_abc(std::slice::from_mut(&mut p));

        let sem_op = sugerir_alocacao(
            "est",
            &[p_pick.clone(), p_pulm.clone()],
            &[cx9.clone()],
            &[],
            &[p.clone()],
            &[],
            true,
            true,
            false,
        );
        assert!(sem_op.propostas.iter().all(|pr| pr.papel == "picking"));

        let com_op = sugerir_alocacao(
            "est",
            &[p_pick, p_pulm],
            &[cx9],
            &[],
            &[p],
            &[],
            true,
            true,
            true,
        );
        assert!(com_op.propostas.iter().any(|pr| pr.papel == "pulmao"));
        assert_eq!(com_op.resumo.produtos_com_op_cobertos, 1);
    }

    #[test]
    fn classificacao_validade_fefo_e_sugestao_24m() {
        let hoje = NaiveDate::from_ymd_opt(2026, 11, 25).unwrap();
        assert_eq!(classificar_validade_fefo(None, hoje), (None, "sem_data".into()));
        assert_eq!(
            classificar_validade_fefo(NaiveDate::from_ymd_opt(2026, 11, 20), hoje),
            (Some(-5), "vencido".into())
        );
        assert_eq!(
            classificar_validade_fefo(NaiveDate::from_ymd_opt(2026, 12, 25), hoje),
            (Some(30), "critico_90d".into())
        );
        assert_eq!(
            classificar_validade_fefo(NaiveDate::from_ymd_opt(2027, 4, 10), hoje),
            (Some(136), "atencao_180d".into())
        );
        assert_eq!(
            classificar_validade_fefo(NaiveDate::from_ymd_opt(2028, 11, 25), hoje),
            (Some(731), "ok".into())
        );
        assert_eq!(
            sugerir_validade_padrao_24m(NaiveDate::from_ymd_opt(2024, 2, 29)),
            NaiveDate::from_ymd_opt(2026, 2, 28)
        );
    }

    #[test]
    fn reposicao_fefo_detecta_violacao_e_ruptura_picking() {
        let mut p_pick = pos_exemplo("A1", 1, 1, "picking", 74.1);
        p_pick.id = "pos_pick".into();
        let pos_com_itens = vec![PosicaoComItens {
            posicao: p_pick,
            itens: vec![AlocacaoItemView {
                id: "al1".into(),
                posicao_id: "pos_pick".into(),
                posicao_codigo: "A1".into(),
                estrutura_id: "est".into(),
                papel: "picking".into(),
                andar: 1,
                nivel: 1,
                produto_codigo: "2.13.036".into(),
                produto_descricao: "BOTTOX 100G".into(),
                linha_prefix: "2.13".into(),
                nome_linha: "Hair".into(),
                fileiras_largura: 2,
                camadas_altura: 3,
                fixado: true,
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
                largura_ocupada_cm: 30.0,
                altura_ocupada_cm: 60.0,
                altura_vao_cm: 74.1,
                estouro_altura: false,
                cobertura_meses: Some(1.0),
                peso_estimado_kg: None,
                orientacao_modo: "normal".into(),
                orientacao_efetiva: "normal".into(),
                modo_pedido: "normal".into(),
                modo_aplicado: "normal".into(),
                motivo_aplicacao: "Teste FEFO".into(),
                estabilidade_status: "estavel".into(),
                empilhado_sobre: None,
                z_base_cm: 0.0,
                volume_ocupado_m3: 0.1,
                amarrado: false,
                apoio_pct: None,
                alerta_estabilidade: None,
            }],
            lotes: vec![],
            largura_ocupada_cm: 30.0,
            largura_livre_cm: 70.0,
            ocupacao_pct: 30.0,
            tem_estouro: false,
            total_caixas: 24,
            total_unidades: 288,
            peso_carga_kg: 0.0,
            peso_total_com_palete_kg: 0.0,
            cota_base_cm: 0.0,
            acesso_equipamento: "manual".into(),
            volume_vao_m3: 0.89,
            volume_ocupado_m3: 0.1,
            cubagem_pct: 11.2,
            area_ocupada_pct: 25.0,
            estabilidade_status: "coluna_estavel".into(),
            estabilidade_resumo: "Estável".into(),
        }];

        let lotes = vec![
            AlocacaoLoteView {
                id: "l_pick".into(),
                posicao_id: "pos_pick".into(),
                posicao_codigo: "A1".into(),
                estrutura_id: "est".into(),
                papel: "picking".into(),
                andar: 1,
                produto_codigo: "2.13.036".into(),
                produto_descricao: "BOTTOX 100G".into(),
                lote: "15900".into(),
                caixas: 20,
                data_fabricacao: Some("2026-10-01".into()),
                data_validade: Some("2028-10-01".into()),
                dias_para_vencer: Some(676),
                status_validade: "ok".into(),
                observacoes: None,
            },
            AlocacaoLoteView {
                id: "l_pulm".into(),
                posicao_id: "pos_pulm".into(),
                posicao_codigo: "A7".into(),
                estrutura_id: "est".into(),
                papel: "pulmao".into(),
                andar: 4,
                produto_codigo: "2.13.036".into(),
                produto_descricao: "BOTTOX 100G".into(),
                lote: "15500".into(),
                caixas: 10,
                data_fabricacao: Some("2024-12-01".into()),
                data_validade: Some("2026-12-15".into()),
                dias_para_vencer: Some(20),
                status_validade: "critico_90d".into(),
                observacoes: None,
            },
        ];

        let tarefas = calcular_tarefas_reposicao_fefo(&lotes, &pos_com_itens);
        assert_eq!(tarefas.len(), 1);
        assert_eq!(tarefas[0].tipo, "violacao_fefo");
        assert_eq!(tarefas[0].lote, "15500");
        assert_eq!(tarefas[0].origem_posicao_codigo, "A7");
        assert_eq!(tarefas[0].destino_posicao_codigo, "A1");
    }

    #[test]
    fn produto_so_atacado_nao_ocupa_andar_manual() {
        let (pick, pulm, tot) = calcular_necessidades_caixas(0.0, 100.0, 100.0, 2.0, Some(10));
        assert_eq!(pick, 0);
        assert_eq!(pulm, 20);
        assert_eq!(tot, 20);

        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let p_pick = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let p_pulm = pos_exemplo("A9", 1, 9, "pulmao", 74.0);

        let mut p_atac = prod_teste_abc("2.11.090", "PRODUTO SO ATACADO", "2.11", Some("2"), 1200.0, None);
        p_atac.vendas_varejo = 0.0;
        p_atac.media_varejo = 0.0;
        p_atac.vendas_atacado = 1200.0;
        p_atac.media_atacado = 100.0;
        p_atac.caixas_necessarias_picking = pick;
        p_atac.caixas_necessarias_pulmao = pulm;
        p_atac.caixas_necessarias_total = tot;
        aplicar_curva_abc(std::slice::from_mut(&mut p_atac));

        let res = sugerir_alocacao(
            "est",
            &[p_pick, p_pulm],
            &[cx9],
            &[],
            &[p_atac],
            &[],
            true,
            true,
            true,
        );
        assert!(!res.propostas.is_empty());
        assert!(res.propostas.iter().all(|pr| pr.papel == "pulmao"));
        assert_eq!(res.resumo.itens_so_atacado_no_pulmao, 1);
    }

    #[test]
    fn validacao_empilhamento_misto_peso_apoio_altura() {
        // Leve sobre pesado com apoio 100% dentro da altura -> OK
        let (ok, apoio, alerta) = validar_empilhamento_misto(
            50.0, 80.0, 30.0, Some(15.0), "base",
            45.0, 75.0, 30.0, Some(4.0), "topo",
            74.1,
        );
        assert!(ok, "alerta inesperado: {:?}", alerta);
        assert!((apoio - 100.0).abs() < 1e-6);

        // Pesado sobre leve -> reprova
        let (ok_peso, _, alerta_peso) = validar_empilhamento_misto(
            50.0, 80.0, 30.0, Some(3.0), "topo",
            40.0, 60.0, 25.0, Some(14.0), "base",
            74.1,
        );
        assert!(!ok_peso);
        assert!(alerta_peso.is_some());

        // Apoio < 80% -> reprova
        let (ok_apoio, _, alerta_apoio) = validar_empilhamento_misto(
            40.0, 60.0, 30.0, Some(12.0), "base",
            50.0, 80.0, 20.0, Some(4.0), "padrao",
            74.1,
        );
        assert!(!ok_apoio);
        assert!(alerta_apoio.is_some());

        // Estouro de altura -> reprova
        let (ok_alt, _, _) = validar_empilhamento_misto(
            50.0, 80.0, 50.0, Some(12.0), "base",
            45.0, 75.0, 35.0, Some(4.0), "padrao",
            74.1,
        );
        assert!(!ok_alt);
    }

    #[test]
    fn melhor_lastro_escolhe_amarracao_e_rotacao_90() {
        let cx_rot = caixa_exemplo("ret", 20.0, 40.0, 30.0, 4);
        // Em 100x120 com palete_inteiro=true, 30x40 aceita amarração mista com bom apoio
        let l_amar = calcular_melhor_lastro_faixa(100.0, 120.0, &cx_rot, 3, "auto", true);
        assert_eq!(l_amar.orientacao_efetiva, "amarracao");
        assert!(l_amar.amarrado);
        assert_eq!(l_amar.caixas_por_lastro, 10); // 6 normais + 4 rotacionadas (ganha do normal = 9)

        // Em fileira única onde girado 90° cabe melhor ou sem giro fica normal
        let mut cx_fixa = cx_rot.clone();
        cx_fixa.pode_girar = false;
        let l_norm = calcular_melhor_lastro_faixa(100.0, 120.0, &cx_fixa, 3, "auto", true);
        assert_eq!(l_norm.orientacao_efetiva, "normal");
        assert!(!l_norm.amarrado);
    }

    #[test]
    fn sugestao_empilha_misto_quando_falta_largura_no_manual() {
        // Base pesada ocupa 60 cm de um único vão de 100 cm; topo leve ocupa 55 cm (não cabe lado a lado pois 60+55=115 > 100),
        // mas cabe perfeitamente empilhado em cima com apoio 100% e altura 25+25=50 <= 74.1 cm!
        let mut cx_base = caixa_exemplo("cx_b", 25.0, 40.0, 60.0, 1);
        cx_base.pode_girar = false;
        let mut cx_topo = caixa_exemplo("cx_t", 25.0, 35.0, 55.0, 1);
        cx_topo.pode_girar = false;

        let pos_unico = pos_exemplo("A1", 1, 1, "picking", 74.1);

        let mut p_base = prod_teste_abc("2.11.100", "BASE PESADA 15KG", "2.11", Some("2"), 900.0, None);
        p_base.caixa_id = Some("cx_b".into());
        p_base.caixa_codigo = Some("cx_b".into());
        p_base.caixa_altura_cm = Some(25.0);
        p_base.caixa_comprimento_cm = Some(40.0);
        p_base.caixa_largura_cm = Some(60.0);
        p_base.empilhamento_max = Some(1);
        p_base.peso_caixa_estimado_kg = Some(15.0);
        p_base.classe_empilhamento = "base".into();
        p_base.caixas_necessarias_picking = 3;
        p_base.caixas_necessarias_pulmao = 0;

        let mut p_topo = prod_teste_abc("2.11.101", "TOPO LEVE 3KG", "2.11", Some("2"), 300.0, None);
        p_topo.caixa_id = Some("cx_t".into());
        p_topo.caixa_codigo = Some("cx_t".into());
        p_topo.caixa_altura_cm = Some(25.0);
        p_topo.caixa_comprimento_cm = Some(35.0);
        p_topo.caixa_largura_cm = Some(55.0);
        p_topo.empilhamento_max = Some(1);
        p_topo.peso_caixa_estimado_kg = Some(3.0);
        p_topo.classe_empilhamento = "topo".into();
        p_topo.caixas_necessarias_picking = 3;
        p_topo.caixas_necessarias_pulmao = 0;

        let mut prods = vec![p_base, p_topo];
        aplicar_curva_abc(&mut prods);
        // Regra operacional: no Picking, empilhamento misto é restrito a itens de giro baixo (Curva C).
        prods[1].curva_abc = "C".into();

        let res = sugerir_alocacao(
            "est",
            &[pos_unico],
            &[cx_base, cx_topo],
            &[],
            &prods,
            &[],
            true,
            true,
            true,
        );
        assert_eq!(res.propostas.len(), 2);
        let prop_topo = res
            .propostas
            .iter()
            .find(|p| p.produto_codigo == "2.11.101")
            .unwrap();
        assert_eq!(prop_topo.empilhado_sobre.as_deref(), Some("2.11.100"));
        assert_eq!(res.resumo.itens_empilhados_mistos_count, 1);
    }

    #[test]
    fn auto_nao_estoura_vao_multi_produto_por_rotacao() {
        // Caixa 24 real: 15.8 x 26.8 x 24.7 cm. Em vão de 100 cm com 2 produtos de 3 fileiras cada:
        // 3 * 15.8 = 47.4 cm por produto -> 94.8 cm total (cabe com folga!).
        // Antes do fix, modo "auto" rotacionava silenciosamente para 3 * 26.8 = 80.4 cm cada -> 160.8 cm (estouro!).
        let cx24 = caixa_exemplo("cx24", 24.7, 26.8, 15.8, 4);
        let pos = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let g1 = calcular_geometria_alocacao_com_modo(&pos, Some(&cx24), 3, 3, Some(12), 100.0, "auto", false);
        let g2 = calcular_geometria_alocacao_com_modo(&pos, Some(&cx24), 3, 3, Some(12), 100.0, "auto", false);
        assert_ne!(g1.orientacao_efetiva, "rotacionado");
        assert_ne!(g2.orientacao_efetiva, "rotacionado");
        assert!(g1.amarrado && g2.amarrado);
        let soma_larg = g1.largura_ocupada_cm + g2.largura_ocupada_cm;
        assert!(soma_larg <= pos.largura_cm + EPS, "soma_larg={soma_larg}");
    }

    #[test]
    fn sugerir_alocacao_garante_zero_estouros_e_amarracao_real() {
        let cx14 = caixa_exemplo("cx14", 24.0, 27.0, 19.0, 4);
        let cx16 = caixa_exemplo("cx16", 24.0, 30.0, 19.5, 4);
        let cx19 = caixa_exemplo("cx19", 24.0, 36.0, 26.0, 4);
        let cx24 = caixa_exemplo("cx24", 24.7, 26.8, 15.8, 4);
        let cx01 = caixa_exemplo("cx01", 26.0, 48.0, 32.0, 4);
        let caixas = vec![cx14.clone(), cx16.clone(), cx19.clone(), cx24.clone(), cx01.clone()];

        let mut posicoes = Vec::new();
        for c in 1..=6 {
            posicoes.push(pos_exemplo(&format!("{}1", (b'A' + (c as u8 - 1)) as char), c, 1, "picking", 74.1));
            posicoes.push(pos_exemplo(&format!("{}3", (b'A' + (c as u8 - 1)) as char), c, 3, "picking", 74.1));
            let mut pulm = pos_exemplo(&format!("{}5", (b'A' + (c as u8 - 1)) as char), c, 5, "pulmao", 115.0);
            pulm.andar = 3;
            posicoes.push(pulm);
        }

        let specs = [
            ("2.11.001", "PRODUTO ATACADO GRANDE", &cx14, 1500.0, 2200.0, 18, 90),
            ("2.11.002", "PRODUTO MEDIO A", &cx16, 800.0, 1400.0, 16, 65),
            ("2.11.003", "PRODUTO MEDIO B", &cx19, 500.0, 900.0, 12, 48),
            ("2.11.004", "PRODUTO VAREJO A", &cx24, 900.0, 100.0, 30, 8),
            ("2.11.005", "PRODUTO VAREJO B", &cx24, 600.0, 50.0, 22, 4),
            ("2.11.006", "PRODUTO PESADO C", &cx01, 200.0, 400.0, 8, 25),
            ("2.11.007", "PRODUTO PEQUENO", &cx24, 80.0, 0.0, 6, 0),
        ];

        let mut prods = Vec::new();
        for (cod, desc, cx, v_var, v_ata, pick_cx, pulm_cx) in specs {
            let mut p = prod_teste_abc(cod, desc, "2.11", Some("2"), v_var + v_ata, None);
            p.caixa_id = Some(cx.id.clone());
            p.caixa_codigo = Some(cx.codigo.clone());
            p.caixa_altura_cm = Some(cx.altura_cm);
            p.caixa_comprimento_cm = Some(cx.comprimento_cm);
            p.caixa_largura_cm = Some(cx.largura_cm);
            p.empilhamento_max = Some(cx.empilhamento_max);
            p.vendas_varejo = v_var;
            p.media_varejo = v_var / 12.0;
            p.vendas_atacado = v_ata;
            p.media_atacado = v_ata / 12.0;
            p.caixas_necessarias_picking = pick_cx;
            p.caixas_necessarias_pulmao = pulm_cx;
            p.caixas_necessarias_total = pick_cx + pulm_cx;
            prods.push(p);
        }
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao("est", &posicoes, &caixas, &[], &prods, &[], false, true, true);
        assert!(res.resumo.paletes_amarrados_count > 0, "deve gerar paletes amarrados");

        let pos_map: HashMap<&str, &Posicao> = posicoes.iter().map(|p| (p.id.as_str(), p)).collect();
        let cx_map: HashMap<&str, &Caixa> = caixas.iter().map(|c| (c.id.as_str(), c)).collect();
        let prod_map: HashMap<&str, &ProdutoDimensao> = prods.iter().map(|p| (p.codigo.as_str(), p)).collect();

        let mut por_pos: HashMap<&str, Vec<&SugestaoProposta>> = HashMap::new();
        for pr in &res.propostas {
            por_pos.entry(pr.posicao_id.as_str()).or_default().push(pr);
        }

        for (pid, list) in por_pos {
            let pos = pos_map[pid];
            let base_count = list.iter().filter(|p| p.empilhado_sobre.is_none()).count();
            let mut soma_larg = 0.0;
            let mut views = Vec::new();
            let mut bases_dim: HashMap<&str, (f64, f64)> = HashMap::new();

            for pr in list.iter().filter(|p| p.empilhado_sobre.is_none()) {
                let prod = prod_map[pr.produto_codigo.as_str()];
                let cx = cx_map[prod.caixa_id.as_deref().unwrap()];
                let g = resolver_geometria_leitura(
                    pos,
                    Some(cx),
                    pr.fileiras_largura,
                    pr.camadas_altura,
                    prod.qtde_cx_efetiva,
                    prod.media_total,
                    &pr.orientacao_modo,
                    base_count == 1,
                    FOLGA_LARGURA_PALETE_PADRAO_CM,
                );
                soma_larg += g.largura_ocupada_cm;
                let prof_cx = if g.orientacao_efetiva == "rotacionado" { cx.largura_cm } else { cx.comprimento_cm };
                let bd = if g.palete_inteiro && g.amarrado { pos.comprimento_cm } else { ((g.caixas_comp.max(1) as f64) * prof_cx).min(pos.comprimento_cm) };
                bases_dim.insert(pr.produto_codigo.as_str(), (g.largura_ocupada_cm, bd));
                views.push(AlocacaoItemView {
                    id: pr.produto_codigo.clone(),
                    posicao_id: pos.id.clone(),
                    posicao_codigo: pos.codigo.clone(),
                    estrutura_id: pos.estrutura_id.clone(),
                    papel: pos.papel.clone(),
                    andar: pos.andar,
                    nivel: pos.nivel,
                    produto_codigo: pr.produto_codigo.clone(),
                    produto_descricao: pr.produto_descricao.clone(),
                    linha_prefix: pr.linha_prefix.clone(),
                    nome_linha: "".into(),
                    fileiras_largura: pr.fileiras_largura,
                    camadas_altura: pr.camadas_altura,
                    fixado: false,
                    observacoes: None,
                    caixa_id: Some(cx.id.clone()),
                    caixa_codigo: Some(cx.codigo.clone()),
                    caixa_altura_cm: Some(cx.altura_cm),
                    caixa_comprimento_cm: Some(cx.comprimento_cm),
                    caixa_largura_cm: Some(cx.largura_cm),
                    caixas_comprimento: g.caixas_comp,
                    max_camadas: g.max_cam,
                    total_caixas: g.total_caixas,
                    qtde_cx: prod.qtde_cx_efetiva,
                    total_unidades: g.total_unidades,
                    largura_ocupada_cm: g.largura_ocupada_cm,
                    altura_ocupada_cm: g.altura_ocupada_cm,
                    altura_vao_cm: pos.altura_cm,
                    estouro_altura: g.estouro_altura,
                    cobertura_meses: g.cobertura_meses,
                    peso_estimado_kg: None,
                    orientacao_modo: pr.orientacao_modo.clone(),
                    orientacao_efetiva: g.orientacao_efetiva.clone(),
                    modo_pedido: pr.modo_pedido.clone(),
                    modo_aplicado: g.modo_aplicado,
                    motivo_aplicacao: g.motivo_aplicacao,
                    estabilidade_status: if g.amarrado { "amarrado".into() } else { "estavel".into() },
                    empilhado_sobre: None,
                    z_base_cm: 0.0,
                    volume_ocupado_m3: g.volume_ocupado_m3,
                    amarrado: g.amarrado,
                    apoio_pct: None,
                    alerta_estabilidade: None,
                });
            }
            for pr in list.iter().filter(|p| p.empilhado_sobre.is_some()) {
                let prod = prod_map[pr.produto_codigo.as_str()];
                let cx = cx_map[prod.caixa_id.as_deref().unwrap()];
                let (bw, bd) = bases_dim[pr.empilhado_sobre.as_deref().unwrap()];
                let pos_topo = Posicao { largura_cm: pos.largura_cm.min(bw), comprimento_cm: pos.comprimento_cm.min(bd), ..pos.clone() };
                let g = calcular_geometria_alocacao_com_modo(&pos_topo, Some(cx), pr.fileiras_largura, pr.camadas_altura, prod.qtde_cx_efetiva, prod.media_total, &pr.orientacao_modo, false);
                views.push(AlocacaoItemView {
                    id: pr.produto_codigo.clone(),
                    posicao_id: pos.id.clone(),
                    posicao_codigo: pos.codigo.clone(),
                    estrutura_id: pos.estrutura_id.clone(),
                    papel: pos.papel.clone(),
                    andar: pos.andar,
                    nivel: pos.nivel,
                    produto_codigo: pr.produto_codigo.clone(),
                    produto_descricao: pr.produto_descricao.clone(),
                    linha_prefix: pr.linha_prefix.clone(),
                    nome_linha: "".into(),
                    fileiras_largura: pr.fileiras_largura,
                    camadas_altura: pr.camadas_altura,
                    fixado: false,
                    observacoes: None,
                    caixa_id: Some(cx.id.clone()),
                    caixa_codigo: Some(cx.codigo.clone()),
                    caixa_altura_cm: Some(cx.altura_cm),
                    caixa_comprimento_cm: Some(cx.comprimento_cm),
                    caixa_largura_cm: Some(cx.largura_cm),
                    caixas_comprimento: g.caixas_comp,
                    max_camadas: g.max_cam,
                    total_caixas: g.total_caixas,
                    qtde_cx: prod.qtde_cx_efetiva,
                    total_unidades: g.total_unidades,
                    largura_ocupada_cm: g.largura_ocupada_cm,
                    altura_ocupada_cm: g.altura_ocupada_cm,
                    altura_vao_cm: pos.altura_cm,
                    estouro_altura: g.estouro_altura,
                    cobertura_meses: g.cobertura_meses,
                    peso_estimado_kg: None,
                    orientacao_modo: pr.orientacao_modo.clone(),
                    orientacao_efetiva: g.orientacao_efetiva.clone(),
                    modo_pedido: pr.modo_pedido.clone(),
                    modo_aplicado: g.modo_aplicado,
                    motivo_aplicacao: g.motivo_aplicacao,
                    estabilidade_status: "estavel".into(),
                    empilhado_sobre: pr.empilhado_sobre.clone(),
                    z_base_cm: 0.0,
                    volume_ocupado_m3: g.volume_ocupado_m3,
                    amarrado: g.amarrado,
                    apoio_pct: None,
                    alerta_estabilidade: None,
                });
            }

            assert!(
                soma_larg <= largura_util_vao(pos.largura_cm, FOLGA_LARGURA_PALETE_PADRAO_CM) + 0.05,
                "estouro de largura útil em {}: {}",
                pos.codigo,
                soma_larg
            );
            let peso_m = HashMap::new();
            let classe_m = HashMap::new();
            let (_, _, _, _, status, resumo_est) = avaliar_estabilidade_vao(pos, &mut views, &peso_m, &classe_m);
            assert!(views.iter().all(|v| !v.estouro_altura), "estouro de altura em {}", pos.codigo);
            assert_ne!(status, "alerta", "alerta em {}: {}", pos.codigo, resumo_est);
        }
    }

    #[test]
    fn extrair_status_e_unidades_details_erp_exclui_ea_e_ca() {
        assert_eq!(
            extrair_campo_details_erp("Status: EA | Fab: JOAO | Unidades: 1500", "Status").as_deref(),
            Some("EA")
        );
        assert_eq!(
            extrair_campo_details_erp("Status: EN | Fab:  | Unidades: 1", "Status").as_deref(),
            Some("EN")
        );
        assert!(!status_erp_op_aberto("EA"));
        assert!(!status_erp_op_aberto("CA"));
        assert!(!status_erp_op_aberto("FI"));
        assert!(status_erp_op_aberto("EN"));
        assert!(status_erp_op_aberto("PR"));
        assert!(status_erp_op_aberto("PP"));
        assert!(status_erp_op_aberto("PG"));

        assert_eq!(parse_unidades_details_erp("Status: EN | Unidades: 1"), None);
        assert_eq!(parse_unidades_details_erp("Status: PG | Unidades: 200"), Some(200.0));
        assert_eq!(rotulo_e_ordem_status_erp("EN"), ("Em Envase (EN)", 1));
        assert_eq!(rotulo_e_ordem_status_erp("PR"), ("Em Produção (PR)", 2));
        assert_eq!(rotulo_e_ordem_status_erp("PG"), ("Em Pesagem (PG)", 3));
    }

    #[test]
    fn folga_largura_limita_sugestao_a_95cm() {
        let mut cx = caixa_exemplo("cx50", 20.0, 40.0, 50.0, 3);
        cx.pode_girar = false;
        let a1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let a2 = pos_exemplo("A2", 1, 2, "picking", 74.1);

        let mut p1 = prod_teste_abc("2.11.010", "SKU A1", "2.11", Some("2"), 1200.0, None);
        p1.caixa_id = Some("cx50".into());
        p1.caixa_codigo = Some("cx50".into());
        p1.caixa_altura_cm = Some(20.0);
        p1.caixa_comprimento_cm = Some(40.0);
        p1.caixa_largura_cm = Some(50.0);
        p1.empilhamento_max = Some(3);
        p1.caixas_necessarias_picking = 9; // 1 fileira * 9 cx = 50 cm (indivisível)
        p1.caixas_necessarias_total = 9;

        let mut p2 = prod_teste_abc("2.11.011", "SKU A2", "2.11", Some("2"), 1000.0, None);
        p2.caixa_id = Some("cx50".into());
        p2.caixa_codigo = Some("cx50".into());
        p2.caixa_altura_cm = Some(20.0);
        p2.caixa_comprimento_cm = Some(40.0);
        p2.caixa_largura_cm = Some(50.0);
        p2.empilhamento_max = Some(3);
        p2.caixas_necessarias_picking = 9; // 50 cm (50 + 50 = 100 > 95 cm úteis)
        p2.caixas_necessarias_total = 9;

        let mut prods = vec![p1, p2];
        aplicar_curva_abc(&mut prods);

        // Com folga padrão de 5 cm (95 cm úteis), os dois não dividem o mesmo vão
        let res95 = sugerir_alocacao_com_folga(
            "est",
            &[a1.clone(), a2.clone()],
            &[cx.clone()],
            &[],
            &prods,
            &[],
            false,
            false,
            false,
            5.0,
        );
        assert_eq!(res95.propostas.len(), 2);
        assert_ne!(res95.propostas[0].posicao_codigo, res95.propostas[1].posicao_codigo);
        assert!(res95.propostas.iter().all(|p| p.largura_ocupada_cm <= 95.0 + 0.05));

        // Sem folga (0 cm -> 100 cm úteis), os dois cabem exatamente em 50 + 50 = 100 cm
        let res100 = sugerir_alocacao_com_folga(
            "est",
            &[a1, a2],
            &[cx],
            &[],
            &prods,
            &[],
            false,
            false,
            false,
            0.0,
        );
        assert_eq!(res100.propostas.len(), 2);
        assert_eq!(res100.propostas[0].posicao_codigo, "A1");
        assert_eq!(res100.propostas[1].posicao_codigo, "A1");
    }

    #[test]
    fn sobra_do_picking_abate_necessidade_de_pulmao_e_mantem_so_atacado_no_pulmao() {
        let mut cx29 = caixa_exemplo("cx29", 20.0, 23.0, 15.0, 4);
        cx29.pode_girar = false;

        let pick1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let mut pulm1 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        pulm1.andar = 3;

        // SKU misto: Picking mínimo = 8 cx, mas 1 frente no picking já comporta 15 cx (5 prof x 3 cam).
        // Sobra 7 cx no picking >= 5 cx previstas pro pulmão -> Pulmão cai para 0!
        let mut p_misto = prod_teste_abc("2.13.036", "SKU SOBRA PICK", "2.13", Some("2"), 500.0, None);
        p_misto.caixa_id = Some("cx29".into());
        p_misto.caixa_codigo = Some("cx29".into());
        p_misto.caixa_altura_cm = Some(20.0);
        p_misto.caixa_comprimento_cm = Some(23.0);
        p_misto.caixa_largura_cm = Some(15.0);
        p_misto.empilhamento_max = Some(4);
        p_misto.vendas_varejo = 300.0;
        p_misto.media_varejo = 25.0;
        p_misto.vendas_atacado = 200.0;
        p_misto.media_atacado = 16.6;
        p_misto.caixas_necessarias_picking = 8;
        p_misto.caixas_necessarias_pulmao = 5;
        p_misto.caixas_necessarias_total = 13;

        // SKU 100% atacado: deve manter picking = 0 e alocar apenas no pulmão.
        let mut p_atac = prod_teste_abc("2.13.099", "SKU 100 ATACADO", "2.13", Some("2"), 900.0, None);
        p_atac.caixa_id = Some("cx29".into());
        p_atac.caixa_codigo = Some("cx29".into());
        p_atac.caixa_altura_cm = Some(20.0);
        p_atac.caixa_comprimento_cm = Some(23.0);
        p_atac.caixa_largura_cm = Some(15.0);
        p_atac.empilhamento_max = Some(4);
        p_atac.vendas_varejo = 0.0;
        p_atac.media_varejo = 0.0;
        p_atac.vendas_atacado = 900.0;
        p_atac.media_atacado = 75.0;
        p_atac.caixas_necessarias_picking = 0;
        p_atac.caixas_necessarias_pulmao = 12;
        p_atac.caixas_necessarias_total = 12;

        let mut prods = vec![p_misto, p_atac];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &[pick1, pulm1],
            &[cx29],
            &[],
            &prods,
            &[],
            false,
            false,
            true,
        );
        let props_misto: Vec<_> = res
            .propostas
            .iter()
            .filter(|p| p.produto_codigo == "2.13.036")
            .collect();
        assert_eq!(props_misto.len(), 1);
        assert_eq!(props_misto[0].papel, "picking");
        assert!(props_misto[0].total_caixas >= 13);

        let props_atac: Vec<_> = res
            .propostas
            .iter()
            .filter(|p| p.produto_codigo == "2.13.099")
            .collect();
        assert_eq!(props_atac.len(), 1);
        assert_eq!(props_atac[0].papel, "pulmao");
        assert!(res.resumo.itens_so_atacado_no_pulmao >= 1);
    }

    #[test]
    fn pulmao_prioriza_mesma_coluna_e_reserva_quarto_andar_para_ganho_de_camada() {
        // cx_ganha: 20 cm de altura -> 3 camadas em 74 cm, 4 camadas em 100 cm (+1 camada!)
        let mut cx_ganha = caixa_exemplo("cx_g", 20.0, 23.0, 15.0, 4);
        cx_ganha.pode_girar = false;
        // cx_nao_ganha: empilhamento_max = 2 -> nunca ganha camada extra no vão de 100 cm
        let mut cx_nao_ganha = caixa_exemplo("cx_ng", 20.0, 23.0, 15.0, 2);
        cx_nao_ganha.pode_girar = false;

        let b1_pick = pos_exemplo("B1", 2, 1, "picking", 74.1);
        let mut a7_pulm = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        a7_pulm.andar = 3;
        let mut b7_pulm = pos_exemplo("B7", 2, 7, "pulmao", 100.0);
        b7_pulm.andar = 3;
        let mut b9_pulm = pos_exemplo("B9", 2, 9, "pulmao", 74.1);
        b9_pulm.andar = 4;

        let mut p_ganha = prod_teste_abc("2.11.201", "GANHA CAMADA", "2.11", Some("2"), 1000.0, None);
        p_ganha.caixa_id = Some("cx_g".into());
        p_ganha.caixa_codigo = Some("cx_g".into());
        p_ganha.caixa_altura_cm = Some(20.0);
        p_ganha.caixa_comprimento_cm = Some(23.0);
        p_ganha.caixa_largura_cm = Some(15.0);
        p_ganha.empilhamento_max = Some(4);
        p_ganha.caixas_necessarias_picking = 10;
        p_ganha.caixas_necessarias_pulmao = 40;
        p_ganha.caixas_necessarias_total = 50;

        let mut p_nao = prod_teste_abc("2.11.202", "NAO GANHA CAMADA", "2.11", Some("2"), 800.0, None);
        p_nao.caixa_id = Some("cx_ng".into());
        p_nao.caixa_codigo = Some("cx_ng".into());
        p_nao.caixa_altura_cm = Some(20.0);
        p_nao.caixa_comprimento_cm = Some(23.0);
        p_nao.caixa_largura_cm = Some(15.0);
        p_nao.empilhamento_max = Some(2);
        p_nao.vendas_varejo = 0.0;
        p_nao.vendas_atacado = 800.0;
        p_nao.caixas_necessarias_picking = 0;
        p_nao.caixas_necessarias_pulmao = 10;
        p_nao.caixas_necessarias_total = 10;

        let mut prods = vec![p_ganha, p_nao];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &[b1_pick, a7_pulm, b7_pulm, b9_pulm],
            &[cx_ganha, cx_nao_ganha],
            &[],
            &prods,
            &[],
            false,
            false,
            false,
        );
        let prop_ganha_pulm = res
            .propostas
            .iter()
            .find(|p| p.produto_codigo == "2.11.201" && p.papel == "pulmao")
            .expect("proposta pulmão para SKU que ganha camada");
        // Mesmo com A7 vindo antes na ordem natural, escolhe B7 (mesma coluna do picking B1 + 100 cm)
        assert_eq!(prop_ganha_pulm.posicao_codigo, "B7");

        let prop_nao_pulm = res
            .propostas
            .iter()
            .find(|p| p.produto_codigo == "2.11.202" && p.papel == "pulmao")
            .expect("proposta pulmão para SKU que não ganha camada");
        // Não ganha camada em 100 cm -> preserva o 4º andar (A7/B7) e cai no 5º andar (B9)
        assert_eq!(prop_nao_pulm.posicao_codigo, "B9");
    }

    #[test]
    fn empilhamento_misto_no_picking_restringe_a_curva_c() {
        let mut cx_base = caixa_exemplo("cx_b", 25.0, 40.0, 60.0, 1);
        cx_base.pode_girar = false;
        let mut cx_topo = caixa_exemplo("cx_t", 25.0, 35.0, 55.0, 1);
        cx_topo.pode_girar = false;

        let pos_unico = pos_exemplo("A1", 1, 1, "picking", 74.1);

        let mut p_base = prod_teste_abc("2.11.300", "BASE PESADA", "2.11", Some("2"), 700.0, None);
        p_base.caixa_id = Some("cx_b".into());
        p_base.caixa_codigo = Some("cx_b".into());
        p_base.caixa_altura_cm = Some(25.0);
        p_base.caixa_comprimento_cm = Some(40.0);
        p_base.caixa_largura_cm = Some(60.0);
        p_base.empilhamento_max = Some(1);
        p_base.peso_caixa_estimado_kg = Some(15.0);
        p_base.classe_empilhamento = "base".into();
        p_base.caixas_necessarias_picking = 3;

        let mut p_topo_b = prod_teste_abc("2.11.301", "TOPO CURVA B", "2.11", Some("2"), 200.0, None);
        p_topo_b.caixa_id = Some("cx_t".into());
        p_topo_b.caixa_codigo = Some("cx_t".into());
        p_topo_b.caixa_altura_cm = Some(25.0);
        p_topo_b.caixa_comprimento_cm = Some(35.0);
        p_topo_b.caixa_largura_cm = Some(55.0);
        p_topo_b.empilhamento_max = Some(1);
        p_topo_b.peso_caixa_estimado_kg = Some(3.0);
        p_topo_b.classe_empilhamento = "topo".into();
        p_topo_b.caixas_necessarias_picking = 3;

        let mut p_extra_c = prod_teste_abc("2.11.302", "OUTRO CURVA C", "2.11", Some("2"), 100.0, None);
        p_extra_c.caixas_necessarias_picking = 0;

        let mut prods = vec![p_base, p_topo_b, p_extra_c];
        aplicar_curva_abc(&mut prods);
        assert_eq!(prods[0].curva_abc, "A");
        assert_eq!(prods[1].curva_abc, "B");
        assert_eq!(prods[2].curva_abc, "C");

        // Curva B NÃO pode empilhar em cima de outro SKU no Picking -> não aloca empilhado
        let res = sugerir_alocacao(
            "est",
            &[pos_unico],
            &[cx_base, cx_topo],
            &[],
            &prods,
            &[],
            true,
            true,
            true,
        );
        assert_eq!(res.resumo.itens_empilhados_mistos_count, 0);
        assert!(res.nao_alocados.iter().any(|n| n.produto_codigo == "2.11.301"));
    }

    #[test]
    fn familia_produto_classifica_shampoo_oleos_mascara_kits() {
        let mk = |cod: &str, desc: &str, fam: Option<&str>, kit: bool, col: bool| {
            let mut p = prod_teste_abc(cod, desc, "2.11", Some("2"), 100.0, None);
            p.familia = fam.map(str::to_string);
            p.tipo = if kit { "kit" } else { "acabado" }.into();
            p.eh_kit = kit;
            p.eh_coloracao = col;
            p
        };
        assert_eq!(familia_produto_alocacao(&mk("2.11.018", "SH ARGAN 300 ML", Some("shampoo"), false, false)), "shampoo");
        assert_eq!(familia_produto_alocacao(&mk("2.14.008", "ARGAN OIL 45 ML", Some("oleo_reparador"), false, false)), "oleo_reparador");
        assert_eq!(familia_produto_alocacao(&mk("2.13.059", "MASC BABOSA 250 GR", Some("mascara"), false, false)), "mascara");
        assert_eq!(familia_produto_alocacao(&mk("2.13.012", "SACHE 10 GR", Some("sache"), false, false)), "sache");
        assert_eq!(familia_produto_alocacao(&mk("2.13.036", "BOTTOX VINTAGE", Some("bottox_alisante"), false, false)), "bottox_alisante");
        assert_eq!(familia_produto_alocacao(&mk("2.12.052", "KIT MAIS LISO", None, true, false)), "kit");
        assert_eq!(familia_produto_alocacao(&mk("2.41.001", "COLORACAO LOURO", Some("coloracao"), false, true)), "coloracao");
    }

    #[test]
    fn agrupa_shampoos_mesma_cubagem_e_oleos_45_60_90_no_picking() {
        let mut cx9 = caixa_exemplo("cx9", 22.5, 19.5, 14.7, 4);
        cx9.pode_girar = false;
        let mut cx7 = caixa_exemplo("cx7", 17.7, 14.7, 13.0, 4);
        cx7.pode_girar = false;
        let mut cx29 = caixa_exemplo("cx29", 20.0, 23.0, 15.0, 4);
        cx29.pode_girar = false;
        let mut cx24 = caixa_exemplo("cx24", 24.7, 26.8, 15.8, 4);
        cx24.pode_girar = false;
        let caixas = vec![cx9.clone(), cx7.clone(), cx29.clone(), cx24.clone()];

        let posicoes = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("A2", 1, 2, "picking", 74.1),
            pos_exemplo("B1", 2, 1, "picking", 74.1),
            pos_exemplo("B2", 2, 2, "picking", 74.1),
            pos_exemplo("C1", 3, 1, "picking", 74.1),
            pos_exemplo("C2", 3, 2, "picking", 74.1),
        ];

        let mk_pick = |cod: &str, desc: &str, fam: &str, cx: &Caixa, vendas: f64, pick_cx: i32| {
            let mut p = prod_teste_abc(cod, desc, "2.11", Some("2"), vendas, None);
            p.familia = Some(fam.into());
            p.caixa_id = Some(cx.id.clone());
            p.caixa_codigo = Some(cx.codigo.clone());
            p.caixa_altura_cm = Some(cx.altura_cm);
            p.caixa_comprimento_cm = Some(cx.comprimento_cm);
            p.caixa_largura_cm = Some(cx.largura_cm);
            p.empilhamento_max = Some(cx.empilhamento_max);
            p.caixas_necessarias_picking = pick_cx;
            p.caixas_necessarias_pulmao = 0;
            p.caixas_necessarias_total = pick_cx;
            p
        };

        // Mix intercalado em demanda ABC: óleos 45/60/90ml (Cx 7 e Cx 29), shampoos 300ml (Cx 9), máscaras 250g (Cx 24)
        let mut prods = vec![
            mk_pick("2.14.036", "REPARADOR DE PONTAS 60 ML", "oleo_reparador", &cx7, 1400.0, 16),
            mk_pick("2.11.018", "SH ARGAN 300 ML", "shampoo", &cx9, 1300.0, 12),
            mk_pick("2.13.034", "MASC PLATINUM 250 GR", "mascara", &cx24, 1250.0, 12),
            mk_pick("2.14.007", "REPARADOR DE PONTAS 45 ML", "oleo_reparador", &cx7, 900.0, 16),
            mk_pick("2.11.024", "SH POS PROGRESSIVA 300 ML", "shampoo", &cx9, 600.0, 12),
            mk_pick("2.14.039", "ARGAN OIL 60 ML", "oleo_reparador", &cx7, 500.0, 12),
            mk_pick("2.13.023", "MASC BLOND 250 GR", "mascara", &cx24, 300.0, 12),
            mk_pick("2.14.040", "ARGAN OIL 90 ML", "oleo_reparador", &cx29, 200.0, 10),
            mk_pick("2.11.017", "SH MANDIOCA 300 ML", "shampoo", &cx9, 100.0, 10),
        ];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao("est", &posicoes, &caixas, &[], &prods, &[], false, true, false);
        assert_eq!(res.propostas.len(), prods.len());

        let mut fams_por_pos: HashMap<&str, HashSet<&'static str>> = HashMap::new();
        let mut larg_por_pos: HashMap<&str, f64> = HashMap::new();
        let prod_map: HashMap<&str, &ProdutoDimensao> =
            prods.iter().map(|p| (p.codigo.as_str(), p)).collect();
        for pr in &res.propostas {
            let fam = familia_produto_alocacao(prod_map[pr.produto_codigo.as_str()]);
            fams_por_pos.entry(pr.posicao_codigo.as_str()).or_default().insert(fam);
            *larg_por_pos.entry(pr.posicao_codigo.as_str()).or_insert(0.0) += pr.largura_ocupada_cm;
        }

        // Nenhum vão estoura os 95 cm úteis e cada família ocupa blocos dedicados sem misturar shampoo/óleo/máscara
        for (pos_cod, larg) in &larg_por_pos {
            assert!(*larg <= 95.0 + 0.05, "estouro em {pos_cod}: {larg}");
        }
        for (pos_cod, fams) in &fams_por_pos {
            assert_eq!(fams.len(), 1, "vão {pos_cod} misturou famílias diferentes: {fams:?}");
        }
    }

    #[test]
    fn pulmao_multi_palete_consolida_em_vaos_contiguos_sem_picotar() {
        let mut cx12 = caixa_exemplo("cx12", 32.3, 30.3, 20.3, 4);
        cx12.pode_girar = false;

        // C5 e D5 já têm um item pequeno ocupando 70 cm (restam 25 cm livres cada = picote de 1 fileira = 8 cx).
        // A7, A8, B7, B8 (4º andar, 100 cm) estão totalmente livres -> comportam 4 fileiras * 4 comp * 3 cam = 48 cx cada.
        let mut pos_c5 = pos_exemplo("C5", 3, 5, "pulmao", 100.0);
        pos_c5.andar = 3;
        let mut pos_d5 = pos_exemplo("D5", 4, 5, "pulmao", 100.0);
        pos_d5.andar = 3;
        let mut a7 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        a7.andar = 3;
        let mut a8 = pos_exemplo("A8", 1, 8, "pulmao", 100.0);
        a8.andar = 3;
        let mut b7 = pos_exemplo("B7", 2, 7, "pulmao", 100.0);
        b7.andar = 3;
        let mut b8 = pos_exemplo("B8", 2, 8, "pulmao", 100.0);
        b8.andar = 3;
        let posicoes = vec![pos_c5.clone(), pos_d5.clone(), a7, a8, b7, b8];

        let mut p_atac = prod_teste_abc("2.13.099", "PRODUTO ATACADO GRANDE", "2.13", Some("2"), 5000.0, None);
        p_atac.caixa_id = Some("cx12".into());
        p_atac.caixa_codigo = Some("cx12".into());
        p_atac.caixa_altura_cm = Some(32.3);
        p_atac.caixa_comprimento_cm = Some(30.3);
        p_atac.caixa_largura_cm = Some(20.3);
        p_atac.empilhamento_max = Some(4);
        p_atac.vendas_varejo = 0.0;
        p_atac.media_varejo = 0.0;
        p_atac.vendas_atacado = 5000.0;
        p_atac.media_atacado = 416.6;
        p_atac.caixas_necessarias_picking = 0;
        p_atac.caixas_necessarias_pulmao = 100; // 3 paletes cheios/contíguos (36 + 36 + 28 cx)
        p_atac.caixas_necessarias_total = 100;

        let existentes = vec![
            AlocacaoExistente {
                id: "ex1".into(),
                posicao_id: pos_c5.id.clone(),
                produto_codigo: "2.99.901".into(),
                fileiras_largura: 2,
                camadas_altura: 2,
                largura_ocupada_cm: 70.0,
                orientacao_modo: "auto".into(),
                empilhado_sobre: None,
                fixado: true,
            },
            AlocacaoExistente {
                id: "ex2".into(),
                posicao_id: pos_d5.id.clone(),
                produto_codigo: "2.99.902".into(),
                fileiras_largura: 2,
                camadas_altura: 2,
                largura_ocupada_cm: 70.0,
                orientacao_modo: "auto".into(),
                empilhado_sobre: None,
                fixado: true,
            },
        ];

        let mut prods = vec![p_atac];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &posicoes,
            &[cx12],
            &existentes,
            &prods,
            &[],
            true,
            true,
            false,
        );
        let props: Vec<_> = res
            .propostas
            .iter()
            .filter(|p| p.produto_codigo == "2.13.099")
            .collect();
        // Consolida no mínimo possível de vãos (3: A7, A8, B7), nunca picotando C5/D5
        assert_eq!(props.len(), 3, "propostas: {:?}", props);
        assert!(props.iter().all(|p| p.posicao_codigo != "C5" && p.posicao_codigo != "D5"));
        let cods: HashSet<&str> = props.iter().map(|p| p.posicao_codigo.as_str()).collect();
        assert!(cods.contains("A7") && cods.contains("A8"), "deve parear A7 e A8 antes de expandir: {cods:?}");
    }

    #[test]
    fn sku_com_picking_fixado_nao_duplica_em_segundo_vao_de_picking() {
        let mut cx9 = caixa_exemplo("cx9", 22.5, 19.5, 14.7, 4);
        cx9.pode_girar = false;

        let a1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let a2 = pos_exemplo("A2", 1, 2, "picking", 74.1);
        let mut a7 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        a7.andar = 3;

        let mut p = prod_teste_abc("2.11.018", "SH ARGAN 300 ML", "2.11", Some("2"), 1200.0, None);
        p.caixa_id = Some("cx9".into());
        p.caixa_codigo = Some("cx9".into());
        p.caixa_altura_cm = Some(22.5);
        p.caixa_comprimento_cm = Some(19.5);
        p.caixa_largura_cm = Some(14.7);
        p.empilhamento_max = Some(4);
        p.caixas_necessarias_picking = 40;
        p.caixas_necessarias_pulmao = 10;
        p.caixas_necessarias_total = 50;

        let existentes = vec![AlocacaoExistente {
            id: "ex3".into(),
            posicao_id: a1.id.clone(),
            produto_codigo: "2.11.018".into(),
            fileiras_largura: 1,
            camadas_altura: 3,
            largura_ocupada_cm: 14.7,
            orientacao_modo: "auto".into(),
            empilhado_sobre: None,
            fixado: true,
        }];

        let mut prods = vec![p];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &[a1, a2, a7],
            &[cx9],
            &existentes,
            &prods,
            &[],
            true,
            true,
            false,
        );
        // Zero novas propostas em Picking (A2 fica livre!), déficit do Picking travado vai pro Pulmão (A7)
        assert!(res.propostas.iter().all(|pr| pr.papel != "picking"));
        assert!(res.propostas.iter().any(|pr| pr.papel == "pulmao" && pr.posicao_codigo == "A7"));
    }

    #[test]
    fn aceite_c1_pode_girar_true_aplica_amarracao_e_explica_quando_nao_couber() {
        let mut cx = caixa_exemplo("cx_amar", 20.0, 30.0, 20.0, 4);
        cx.pode_girar = true;

        // Vão cheio 95 cm úteis -> palete inteiro cabe amarração (A + C/L intercalado = 120 cm)
        let pos_cheio = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        let enc_cheio = escolher_melhor_encaixe_lastro(&pos_cheio, 95.0, 95.0, 0.0, &cx, None, 40, "pulmao")
            .expect("encaixe no vão cheio");
        assert!(enc_cheio.amarrado);
        assert_eq!(enc_cheio.modo_aplicado, "amarracao");
        assert_eq!(enc_cheio.estabilidade_status, "amarrado");

        // Vão estreito (25 cm livres): com qtd_desejada = 4 (<= comp=4), fica em 1 camada plana sem empilhamento
        let enc_estreito = escolher_melhor_encaixe_lastro(&pos_cheio, 95.0, 25.0, 70.0, &cx, None, 4, "picking")
            .expect("encaixe no vão estreito");
        assert!(!enc_estreito.amarrado);
        assert_eq!(enc_estreito.camadas, 1);
        assert_eq!(enc_estreito.modo_aplicado, "normal");
        assert!(
            enc_estreito.motivo_aplicacao.contains("Camada única")
                || enc_estreito.motivo_aplicacao.contains("normal")
                || enc_estreito.motivo_aplicacao.contains("espaço"),
            "motivo inesperado: {}",
            enc_estreito.motivo_aplicacao
        );
    }

    #[test]
    fn aceite_c2_pode_girar_false_nunca_aplica_amarracao_ou_rotacionado_e_informa_motivo() {
        let mut cx = caixa_exemplo("cx_travada", 22.5, 35.0, 20.0, 4);
        cx.pode_girar = false;

        let pos = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let geo_tentativa_amar =
            calcular_geometria_alocacao_com_modo_e_folga(&pos, Some(&cx), 4, 3, Some(12), 10.0, "amarracao", true, 5.0);
        assert_eq!(geo_tentativa_amar.modo_pedido, "amarracao");
        assert_eq!(geo_tentativa_amar.modo_aplicado, "normal");
        assert_eq!(geo_tentativa_amar.orientacao_efetiva, "normal");
        assert!(!geo_tentativa_amar.amarrado);
        assert!(geo_tentativa_amar.motivo_aplicacao.contains("podeGirar=false"));

        let geo_tentativa_rot =
            calcular_geometria_alocacao_com_modo_e_folga(&pos, Some(&cx), 3, 3, Some(12), 10.0, "rotacionado", false, 5.0);
        assert_eq!(geo_tentativa_rot.modo_aplicado, "normal");
        assert_eq!(geo_tentativa_rot.orientacao_efetiva, "normal");

        let mut p = prod_teste_abc("2.11.500", "SH TRAVADO", "2.11", Some("2"), 500.0, None);
        p.caixa_id = Some(cx.id.clone());
        p.estoque_atual = 1000.0;
        p.caixas_necessarias_picking = 10;
        p.caixas_necessarias_pulmao = 20;
        let mut prods = vec![p];
        aplicar_curva_abc(&mut prods);

        let mut a7 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        a7.andar = 4;
        let res = sugerir_alocacao_com_config(
            "est",
            &[pos, a7],
            &[cx],
            &[],
            &prods,
            &[],
            false,
            true,
            false,
            SugerirConfig {
                folga_largura_palete_cm: 5.0,
                picking_min_caixas: 2,
                teto_caixas_sku: 400,
                dimensionar_por_estoque: true,
            },
        );
        assert!(!res.propostas.is_empty());
        assert!(res.propostas.iter().all(|pr| pr.modo_aplicado == "normal" && !pr.amarrado));
        assert_eq!(res.resumo.itens_amarrados_count, 0);
        assert_eq!(res.resumo.itens_girados_count, 0);
    }

    #[test]
    fn aceite_c4_estoque_zero_ou_negativo_sem_op_nao_aloca_picking_nem_pulmao() {
        let mut cx = caixa_exemplo("cx_kit", 17.6, 26.4, 26.4, 4);
        cx.pode_girar = false;

        let pos_pick1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let pos_pick2 = pos_exemplo("A2", 1, 2, "picking", 74.1);
        let mut pos_pulm1 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        pos_pulm1.andar = 4;
        let mut pos_pulm2 = pos_exemplo("A8", 1, 8, "pulmao", 100.0);
        pos_pulm2.andar = 4;

        // 10.13.003 com estoque negativo (-1945) e sem OP chegando, mas demanda histórica alta -> 0 Picking e 0 Pulmão!
        let mut p_neg = prod_teste_abc("10.13.003", "KIT MEGA LISAO 900ML", "10.13", Some("10"), 2000.0, None);
        p_neg.caixa_id = Some(cx.id.clone());
        p_neg.estoque_atual = -1945.0;
        p_neg.estoque_caixas = Some(-162);
        p_neg.caixas_necessarias_picking = 12;
        p_neg.caixas_necessarias_pulmao = 200;

        // 2.11.018 com estoque positivo + OP chegando - vendas em aberto dentro do teto -> ocupa Picking e Pulmão normalmente
        let mut p_pos = prod_teste_abc("2.11.018", "SH ARGAN 300 ML", "2.11", Some("2"), 600.0, None);
        p_pos.caixa_id = Some(cx.id.clone());
        p_pos.qtde_cx_efetiva = Some(12);
        p_pos.estoque_atual = 600.0; // 50 cx
        p_pos.op_pendente_unidades = 240; // +20 cx
        p_pos.vendas_abertas_unidades = 120; // -10 cx -> alvo = 60 cx
        p_pos.caixas_necessarias_picking = 10;
        p_pos.caixas_necessarias_pulmao = 50;

        let mut prods = vec![p_neg, p_pos];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao_com_config(
            "est",
            &[pos_pick1, pos_pick2, pos_pulm1, pos_pulm2],
            &[cx],
            &[],
            &prods,
            &[],
            false,
            true,
            true,
            SugerirConfig {
                folga_largura_palete_cm: 5.0,
                picking_min_caixas: 2,
                teto_caixas_sku: 100,
                dimensionar_por_estoque: true,
            },
        );
        // Item com estoque <= 0 e sem OP não pode ganhar novo vão nem no Picking nem no Pulmão
        assert!(res.propostas.iter().all(|p| p.produto_codigo != "10.13.003"));
        assert!(res.nao_alocados.iter().all(|n| n.produto_codigo != "10.13.003"));
        assert_eq!(res.resumo.itens_pulmao_zerados_sem_estoque, 1);
        // Item com saldo positivo + OP ocupa Picking e Pulmão normalmente
        assert!(res.propostas.iter().any(|p| p.produto_codigo == "2.11.018" && p.papel == "picking"));
        assert!(res.propostas.iter().any(|p| p.produto_codigo == "2.11.018" && p.papel == "pulmao"));
    }

    #[test]
    fn loop19_estoque_zero_nao_aloca_op_cobre_e_fixado_preservado() {
        let mut cx = caixa_exemplo("cx_l19", 17.6, 26.4, 26.4, 4);
        cx.pode_girar = false;

        let pos_pick1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let pos_pick2 = pos_exemplo("A2", 1, 2, "picking", 74.1);
        let pos_pick3 = pos_exemplo("A3", 1, 3, "picking", 74.1);
        let mut pos_pulm1 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        pos_pulm1.andar = 4;
        let mut pos_pulm2 = pos_exemplo("A8", 1, 8, "pulmao", 100.0);
        pos_pulm2.andar = 4;

        // 1) Estoque = 0 e OP = 0 -> não ganha novo vão (nem Picking nem Pulmão)
        let mut p_zero = prod_teste_abc("2.11.701", "SH ZERADO", "2.11", Some("2"), 500.0, None);
        p_zero.caixa_id = Some(cx.id.clone());
        p_zero.qtde_cx_efetiva = Some(12);
        p_zero.estoque_atual = 0.0;
        p_zero.op_pendente_unidades = 0;
        p_zero.caixas_necessarias_picking = 8;
        p_zero.caixas_necessarias_pulmao = 16;

        // 2) Estoque <= 0 mas OP > 0 (produção futura cobrindo!) -> alocado normalmente
        let mut p_op = prod_teste_abc("2.11.702", "SH OP COBRE", "2.11", Some("2"), 500.0, None);
        p_op.caixa_id = Some(cx.id.clone());
        p_op.qtde_cx_efetiva = Some(12);
        p_op.estoque_atual = -120.0;
        p_op.op_pendente_unidades = 720; // 60 cx chegando (> 1 palete de picking)
        p_op.op_pendente_caixas = 60;
        p_op.caixas_necessarias_picking = 8;
        p_op.caixas_necessarias_pulmao = 52;

        // 3) Estoque <= 0 e OP = 0, mas já fixado = TRUE -> não perde endereço em EstadoSugestao::preparar
        let mut p_fix = prod_teste_abc("2.11.703", "SH FIXADO NEG", "2.11", Some("2"), 500.0, None);
        p_fix.caixa_id = Some(cx.id.clone());
        p_fix.qtde_cx_efetiva = Some(12);
        p_fix.estoque_atual = -60.0;
        p_fix.op_pendente_unidades = 0;
        p_fix.caixas_necessarias_picking = 6;
        p_fix.caixas_necessarias_pulmao = 10;

        let mut prods = vec![p_zero, p_op, p_fix];
        aplicar_curva_abc(&mut prods);

        let posicoes = vec![pos_pick1, pos_pick2, pos_pick3, pos_pulm1, pos_pulm2];
        let existentes = vec![AlocacaoExistente {
            id: "fix_l19".into(),
            posicao_id: "est:A1".into(),
            produto_codigo: "2.11.703".into(),
            fileiras_largura: 1,
            camadas_altura: 2,
            fixado: true,
            largura_ocupada_cm: 26.4,
            orientacao_modo: "normal".into(),
            empilhado_sobre: None,
        }];

        // Confirma preservação em EstadoSugestao::preparar
        let cx_map: HashMap<&str, &Caixa> = [(cx.id.as_str(), &cx)].into_iter().collect();
        let prod_map: HashMap<&str, &ProdutoDimensao> =
            prods.iter().map(|p| (p.codigo.as_str(), p)).collect();
        let st = EstadoSugestao::preparar(&posicoes, &cx_map, &prod_map, &existentes, true, true, 5.0);
        assert_eq!(st.removidas_count, 0, "fixado com estoque <= 0 não pode ser removido");
        assert!(st.pares_ocupados.contains(&("est:A1".into(), "2.11.703".into())));
        assert!(st.produtos_ja_alocados.contains("2.11.703"));
        assert!(st.picking_fixo_caixas.get("2.11.703").copied().unwrap_or(0) > 0);

        let res = sugerir_alocacao_com_config(
            "est",
            &posicoes,
            &[cx],
            &existentes,
            &prods,
            &[],
            true,
            true,
            true,
            SugerirConfig {
                folga_largura_palete_cm: 5.0,
                picking_min_caixas: 2,
                teto_caixas_sku: 240,
                dimensionar_por_estoque: true,
            },
        );
        // 1) Sem estoque e sem OP não recebe nenhum novo vão
        assert!(res.propostas.iter().all(|p| p.produto_codigo != "2.11.701"));
        // 2) Com OP > 0 mesmo com estoque <= 0 é alocado no Picking e no Pulmão
        assert!(res.propostas.iter().any(|p| p.produto_codigo == "2.11.702" && p.papel == "picking"));
        assert!(res.propostas.iter().any(|p| p.produto_codigo == "2.11.702" && p.papel == "pulmao"));
        // 3) Fixado preservado sem duplicar em outros vãos nem remover
        assert_eq!(res.resumo.removidas_count, 0);
        assert!(res.propostas.iter().all(|p| p.produto_codigo != "2.11.703"));
    }

    #[test]
    fn diagnosticar_caixa_incompleta_valida_medidas_tara_e_erp() {
        let mut cx = caixa_exemplo("cx_inc", 0.0, 20.0, 15.0, 3);
        cx.peso_bruto_kg = Some(10.0);
        cx.peso_tara_kg = Some(0.0);
        let (inc, pend) = diagnosticar_completude_caixa(&cx);
        assert!(inc);
        assert!(pend.iter().any(|m| m.contains("Altura")));
        assert!(pend.iter().any(|m| m.contains("Tara")));
        assert!(pend.iter().any(|m| m.contains("ERP")));

        cx.altura_cm = 18.0;
        cx.peso_tara_kg = Some(0.45);
        cx.insumo_erp_codigo = Some("9.04.006".into());
        let (inc_ok, pend_ok) = diagnosticar_completude_caixa(&cx);
        assert!(!inc_ok);
        assert!(pend_ok.is_empty());
    }

    #[test]
    fn vao_e12_caixa_quadrada_132_fica_amarrada_por_transpasse() {
        let mut cx132 = caixa_exemplo("cx_132", 17.6, 26.4, 26.4, 4);
        cx132.pode_girar = true;

        let mut e12 = pos_exemplo("E12", 5, 12, "pulmao", 74.0);
        e12.andar = 6;

        let lastro = calcular_melhor_lastro_faixa(95.0, 120.0, &cx132, 3, "amarracao", true);
        assert!(lastro.amarrado, "Cx 132 deve amarrar por transpasse em E12");
        assert_eq!(lastro.orientacao_efetiva, "amarracao");
        assert_eq!(lastro.caixas_por_lastro, 12);

        let geo = calcular_geometria_alocacao_com_modo_e_folga(
            &e12,
            Some(&cx132),
            3,
            4,
            Some(3),
            20.0,
            "auto",
            true,
            5.0,
        );
        assert!(geo.amarrado);
        assert_eq!(geo.modo_aplicado, "amarracao");
        assert_eq!(geo.total_caixas, 48);

        let enc = escolher_melhor_encaixe_lastro(&e12, 95.0, 95.0, 0.0, &cx132, None, 40, "pulmao")
            .expect("encaixe E12");
        assert!(enc.amarrado);
        assert_eq!(enc.modo_aplicado, "amarracao");
        assert_eq!(enc.total_caixas, 48);
    }

    #[test]
    fn vao_g1_parcial_e_nenhum_vao_multicamada_fica_sem_amarrar() {
        let mut cx132 = caixa_exemplo("cx_132", 17.6, 26.4, 26.4, 4);
        cx132.pode_girar = true;
        let mut cx24 = caixa_exemplo("cx_24", 24.7, 26.8, 15.8, 4);
        cx24.pode_girar = true;
        let mut cx_estreita = caixa_exemplo("cx_est", 20.0, 30.0, 20.0, 4);
        cx_estreita.pode_girar = true;

        let g1 = pos_exemplo("G1", 7, 1, "picking", 74.1);

        // 1) Bloco parcial (já existem 36 cm ocupados, restam 59 cm -> cabe 2 fileiras de Cx 132 com amarração!)
        let enc_g1_parcial = escolher_melhor_encaixe_lastro(&g1, 95.0, 59.0, 36.0, &cx132, None, 24, "picking")
            .expect("encaixe parcial G1");
        assert!(enc_g1_parcial.amarrado, "bloco parcial de 2 fileiras deve amarrar");
        assert_eq!(enc_g1_parcial.modo_aplicado, "amarracao");
        assert!(enc_g1_parcial.camadas >= 2);

        let geo_g1 = calcular_geometria_alocacao_com_modo_e_folga(
            &g1,
            Some(&cx132),
            2,
            4,
            Some(3),
            15.0,
            "auto",
            false,
            5.0,
        );
        assert!(geo_g1.amarrado);
        assert_eq!(geo_g1.modo_aplicado, "amarracao");

        // 2) Espaço residual estreito (25 cm livres, qtd=8 > comp=4): REGRA DURA limita a 1 camada plana
        let enc_res = escolher_melhor_encaixe_lastro(&g1, 95.0, 25.0, 70.0, &cx_estreita, None, 8, "picking")
            .expect("fallback 1 camada");
        assert_eq!(enc_res.camadas, 1);
        assert!(!enc_res.amarrado);
        assert_eq!(
            enc_res.motivo_aplicacao,
            "Espaço residual estreito: limitado a 1 camada plana para evitar pilha sem amarração"
        );

        // 3) Nenhuma proposta com pode_girar=true e camadas >= 2 pode ficar sem amarrar
        let a1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let mut a7 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        a7.andar = 4;
        let mut p1 = prod_teste_abc("2.12.053", "KIT 1", "2.12", Some("2"), 600.0, None);
        p1.caixa_id = Some(cx132.id.clone());
        p1.qtde_cx_efetiva = Some(3);
        p1.estoque_atual = 150.0;
        p1.caixas_necessarias_picking = 16;
        p1.caixas_necessarias_pulmao = 24;
        let mut p2 = prod_teste_abc("2.13.023", "MASC 1", "2.13", Some("2"), 400.0, None);
        p2.caixa_id = Some(cx24.id.clone());
        p2.qtde_cx_efetiva = Some(12);
        p2.estoque_atual = 360.0;
        p2.caixas_necessarias_picking = 12;
        p2.caixas_necessarias_pulmao = 12;

        let mut prods = vec![p1, p2];
        aplicar_curva_abc(&mut prods);
        let res = sugerir_alocacao(
            "est",
            &[g1, a1, a7],
            &[cx132, cx24],
            &[],
            &prods,
            &[],
            false,
            true,
            true,
        );
        assert!(!res.propostas.is_empty());
        for pr in &res.propostas {
            if pr.camadas_altura >= 2 {
                assert!(
                    pr.amarrado && pr.modo_aplicado == "amarracao",
                    "proposta multicamada sem amarração: {:?}",
                    pr
                );
            }
        }
    }

    #[test]
    fn estoque_futuro_reserva_espaco_mesmo_com_estoque_negativo_ou_vendas() {
        let mut cx = caixa_exemplo("cx_132", 17.6, 26.4, 26.4, 4);
        cx.pode_girar = true;

        // Estoque negativo (-1945) + vendas abertas (500) + OP/Quadro/Kit chegando (240 un = 20 cx) -> deve reservar 20 cx!
        let alvo = calcular_alvo_estoque_caixas(-1945.0, 240, 500, true, Some(12), 400);
        assert_eq!(alvo, 20);

        let a1 = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let mut a7 = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        a7.andar = 4;

        let mut p_fut = prod_teste_abc("2.12.053", "KIT EM PRODUCAO", "2.12", Some("2"), 1200.0, None);
        p_fut.caixa_id = Some(cx.id.clone());
        p_fut.qtde_cx_efetiva = Some(12);
        p_fut.estoque_atual = -1945.0;
        p_fut.estoque_caixas = Some(-162);
        p_fut.op_pendente_unidades = 600; // 50 cx chegando
        p_fut.op_pendente_caixas = 50;
        p_fut.vendas_abertas_unidades = 300;
        p_fut.caixas_necessarias_picking = 10;
        p_fut.caixas_necessarias_pulmao = 40;

        let mut prods = vec![p_fut];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao_com_config(
            "est",
            &[a1, a7],
            &[cx],
            &[],
            &prods,
            &[],
            false,
            true,
            true,
            SugerirConfig {
                folga_largura_palete_cm: 5.0,
                picking_min_caixas: 2,
                teto_caixas_sku: 400,
                dimensionar_por_estoque: true,
            },
        );
        assert!(
            res.propostas.iter().any(|p| p.produto_codigo == "2.12.053" && p.papel == "pulmao"),
            "deve reservar pulmão para OP/produção futura mesmo com estoque físico negativo: {:?}",
            res.propostas
        );
        assert_eq!(res.resumo.itens_pulmao_zerados_sem_estoque, 0);
    }

    #[test]
    fn empilhamento_misto_rejeita_balanco_maior_que_05cm_e_paridade_leitura_sugestao() {
        // Rejeita topo com ponta em balanço (topo_w > base_w + 0.5) mesmo se área > 85%
        let (ok_balanco, _, msg_balanco) = validar_empilhamento_misto(
            40.0, 60.0, 30.0, Some(14.0), "base",
            41.0, 60.0, 20.0, Some(4.0), "topo",
            74.1,
        );
        assert!(!ok_balanco);
        assert!(msg_balanco.unwrap_or_default().contains("Balanço lateral"));

        // Rejeita apoio < 85% (ex.: 82% dentro da largura/profundidade se combinadas < 85%)
        let (ok_82, apoio_82, msg_82) = validar_empilhamento_misto(
            50.0, 50.0, 30.0, Some(14.0), "base",
            45.0, 50.0, 20.0, Some(4.0), "topo",
            74.1,
        );
        assert!(ok_82 && (apoio_82 - 100.0).abs() < 1e-6, "sem balanço deve aprovar");
        let (ok_84, _, _) = validar_empilhamento_misto(
            36.0, 60.0, 30.0, Some(14.0), "base",
            40.0, 50.0, 20.0, Some(4.0), "topo",
            74.1,
        );
        assert!(!ok_84);
        assert!(msg_82.is_none());

        // Paridade entre sugerir_alocacao_com_config e resolver_geometria_leitura + 0 multicamadas sem amarração
        let mut cx24 = caixa_exemplo("cx_24", 24.7, 26.8, 15.8, 4);
        cx24.pode_girar = true;
        let p_pick = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let mut p_pulm = pos_exemplo("A7", 1, 7, "pulmao", 100.0);
        p_pulm.andar = 4;

        let mut prod = prod_teste_abc("2.13.023", "MASC 250G", "2.13", Some("2"), 1200.0, None);
        prod.caixa_id = Some(cx24.id.clone());
        prod.qtde_cx_efetiva = Some(12);
        prod.estoque_atual = 1200.0;
        prod.caixas_necessarias_picking = 24;
        prod.caixas_necessarias_pulmao = 48;
        aplicar_curva_abc(std::slice::from_mut(&mut prod));

        let res = sugerir_alocacao_com_config(
            "est",
            &[p_pick.clone(), p_pulm.clone()],
            &[cx24.clone()],
            &[],
            &[prod.clone()],
            &[],
            false,
            true,
            false,
            SugerirConfig::default(),
        );
        assert!(!res.propostas.is_empty());

        let pos_map: HashMap<&str, &Posicao> = [&p_pick, &p_pulm].into_iter().map(|p| (p.id.as_str(), p)).collect();
        for pr in &res.propostas {
            if pr.camadas_altura >= 2 {
                assert!(pr.amarrado && pr.modo_aplicado == "amarracao");
            }
            let pos = pos_map[pr.posicao_id.as_str()];
            let g = resolver_geometria_leitura(
                pos,
                Some(&cx24),
                pr.fileiras_largura,
                pr.camadas_altura,
                prod.qtde_cx_efetiva,
                prod.media_total,
                &pr.orientacao_modo,
                true,
                FOLGA_LARGURA_PALETE_PADRAO_CM,
            );
            assert_eq!(g.total_caixas, pr.total_caixas);
            assert_eq!(g.amarrado, pr.amarrado);
        }
    }

    #[test]
    fn matriz_parametrica_medidas_arbitrarias_sem_estouro_nem_nan() {
        let vaos_specs: &[(f64, f64, f64)] = &[
            (80.0, 100.0, 55.0),
            (100.0, 120.0, 74.0),
            (100.0, 120.0, 100.0),
            (120.0, 140.0, 110.0),
            (200.0, 120.0, 180.0),
        ];
        let folgas: &[f64] = &[0.0, 3.0, 5.0, 8.0];
        let caixas_specs: &[(&str, f64, f64, f64, i32, bool)] = &[
            ("cx_pq", 8.0, 10.0, 10.0, 6, true),
            ("cx_pq_fix", 8.0, 10.0, 10.0, 6, false),
            ("cx_132", 17.6, 26.4, 26.4, 4, true),
            ("cx_132_fix", 17.6, 26.4, 26.4, 4, false),
            ("cx_12", 32.3, 30.3, 20.3, 4, true),
            ("cx_12_fix", 32.3, 30.3, 20.3, 4, false),
            ("cx_gg", 35.0, 50.0, 40.0, 3, true),
            ("cx_gg_fix", 35.0, 50.0, 40.0, 3, false),
        ];

        for &(w_vao, d_vao, h_vao) in vaos_specs {
            let mk_pos = |cod: &str, col: i32, nivel: i32, andar: i32, papel: &str| Posicao {
                id: format!("est:{cod}"),
                estrutura_id: "est".into(),
                codigo: cod.into(),
                coluna: format!("C{col}"),
                coluna_ordem: col,
                nivel,
                andar,
                lado: 1,
                papel: papel.into(),
                largura_cm: w_vao,
                comprimento_cm: d_vao,
                altura_cm: h_vao,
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

            let posicoes = vec![
                mk_pos("A1", 1, 1, 1, "picking"),
                mk_pos("B1", 2, 1, 1, "picking"),
                mk_pos("A3", 1, 3, 2, "pulmao"),
                mk_pos("B3", 2, 3, 2, "pulmao"),
                mk_pos("A5", 1, 5, 3, "pulmao"),
            ];

            for &folga in folgas {
                let larg_util = largura_util_vao(w_vao, folga);
                assert!(larg_util.is_finite() && larg_util >= 0.0 && larg_util <= w_vao + EPS);

                for &(cx_id, h_cx, d_cx, l_cx, emp, pode_girar) in caixas_specs {
                    let mut cx = caixa_exemplo(cx_id, h_cx, d_cx, l_cx, emp);
                    cx.pode_girar = pode_girar;

                    // 5 perfis: zero, negativo, só varejo, só atacado, só produção futura
                    let mut p_zero = prod_teste_abc("2.11.001", "ZERO", "2.11", Some("2"), 0.0, Some(true));
                    p_zero.estoque_atual = 0.0;
                    p_zero.estoque_caixas = Some(0);
                    p_zero.caixas_necessarias_picking = 4;
                    p_zero.caixas_necessarias_pulmao = 0;

                    let mut p_neg = prod_teste_abc("2.11.002", "NEGATIVO", "2.11", Some("2"), 600.0, None);
                    p_neg.estoque_atual = -150.0;
                    p_neg.estoque_caixas = Some(-12);
                    p_neg.caixas_necessarias_picking = 6;
                    p_neg.caixas_necessarias_pulmao = 12;

                    let mut p_var = prod_teste_abc("2.11.003", "SO VAREJO", "2.11", Some("2"), 900.0, None);
                    p_var.estoque_atual = 360.0;
                    p_var.estoque_caixas = Some(30);
                    p_var.vendas_varejo = 900.0;
                    p_var.media_varejo = 75.0;
                    p_var.vendas_atacado = 0.0;
                    p_var.media_atacado = 0.0;
                    p_var.caixas_necessarias_picking = 15;
                    p_var.caixas_necessarias_pulmao = 0;

                    let mut p_ata = prod_teste_abc("2.11.004", "SO ATACADO", "2.11", Some("2"), 1200.0, None);
                    p_ata.estoque_atual = 720.0;
                    p_ata.estoque_caixas = Some(60);
                    p_ata.vendas_varejo = 0.0;
                    p_ata.media_varejo = 0.0;
                    p_ata.vendas_atacado = 1200.0;
                    p_ata.media_atacado = 100.0;
                    p_ata.caixas_necessarias_picking = 0;
                    p_ata.caixas_necessarias_pulmao = 32;

                    let mut p_fut = prod_teste_abc("2.11.005", "SO FUTURO", "2.11", Some("2"), 0.0, Some(true));
                    p_fut.estoque_atual = 0.0;
                    p_fut.estoque_caixas = Some(0);
                    p_fut.vendas_varejo = 0.0;
                    p_fut.media_varejo = 0.0;
                    p_fut.vendas_atacado = 0.0;
                    p_fut.media_atacado = 0.0;
                    p_fut.op_pendente_unidades = 240;
                    p_fut.op_pendente_caixas = 20;
                    p_fut.caixas_necessarias_picking = 0;
                    p_fut.caixas_necessarias_pulmao = 0;

                    let mut prods = vec![p_zero, p_neg, p_var, p_ata, p_fut];
                    for p in &mut prods {
                        p.caixa_id = Some(cx.id.clone());
                        p.caixa_codigo = Some(cx.codigo.clone());
                        p.caixa_altura_cm = Some(cx.altura_cm);
                        p.caixa_comprimento_cm = Some(cx.comprimento_cm);
                        p.caixa_largura_cm = Some(cx.largura_cm);
                        p.empilhamento_max = Some(cx.empilhamento_max);
                    }
                    aplicar_curva_abc(&mut prods);

                    let res = sugerir_alocacao_com_config(
                        "est",
                        &posicoes,
                        &[cx.clone()],
                        &[],
                        &prods,
                        &[],
                        false,
                        true,
                        true,
                        SugerirConfig {
                            folga_largura_palete_cm: folga,
                            picking_min_caixas: 1,
                            teto_caixas_sku: 240,
                            dimensionar_por_estoque: true,
                        },
                    );

                    let mut larg_por_pos: HashMap<&str, f64> = HashMap::new();
                    let mut h_base_por_pos: HashMap<(&str, &str), f64> = HashMap::new();
                    for pr in &res.propostas {
                        assert!(
                            pr.largura_ocupada_cm.is_finite() && pr.largura_ocupada_cm >= 0.0,
                            "largura inválida em {w_vao}x{d_vao}x{h_vao} f={folga} {cx_id}"
                        );
                        assert!(
                            pr.volume_ocupado_m3.is_finite() && pr.volume_ocupado_m3 >= 0.0,
                            "volume inválido em {w_vao}x{d_vao}x{h_vao} f={folga} {cx_id}"
                        );
                        if pr.empilhado_sobre.is_none() {
                            *larg_por_pos.entry(pr.posicao_id.as_str()).or_insert(0.0) += pr.largura_ocupada_cm;
                            h_base_por_pos.insert(
                                (pr.posicao_id.as_str(), pr.produto_codigo.as_str()),
                                (pr.camadas_altura as f64) * cx.altura_cm,
                            );
                        }
                        if pr.camadas_altura >= 2 && pode_girar {
                            assert!(
                                pr.amarrado && pr.modo_aplicado == "amarracao",
                                "multicamada sem amarração em {w_vao}x{d_vao}x{h_vao} f={folga} {cx_id}: {:?}",
                                pr
                            );
                        }
                        if !pode_girar {
                            assert!(!pr.amarrado && pr.modo_aplicado == "normal");
                        }
                        let h_prop = (pr.camadas_altura as f64) * cx.altura_cm;
                        let h_base = pr
                            .empilhado_sobre
                            .as_deref()
                            .and_then(|b| h_base_por_pos.get(&(pr.posicao_id.as_str(), b)).copied())
                            .unwrap_or(0.0);
                        assert!(
                            h_base + h_prop <= h_vao + EPS,
                            "estouro de altura em {w_vao}x{d_vao}x{h_vao} f={folga} {cx_id}: {h_base} + {h_prop} > {h_vao}"
                        );
                    }
                    for (pid, soma) in larg_por_pos {
                        assert!(
                            soma <= larg_util + 0.05,
                            "estouro de largura útil em {pid} ({w_vao}x{d_vao}x{h_vao} f={folga} {cx_id}): {soma} > {larg_util}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn slotting_inteligente_frequencia_histerese_afinidade_e_saindo() {
        let cx = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);

        // 1) Estabilidade ±30% e saindo_de_linha
        let mut p_est = prod_teste_abc("2.11.100", "Item Estavel", "2.11", Some("2"), 1200.0, None);
        p_est.caixas_necessarias_picking = 10;
        p_est.meta_meses_efetiva = 1.2; // 100 un/mes * 1.2 / 12 = 10 cx
        assert_eq!(necessidade_picking_estavel(&p_est), 10);
        assert_eq!(classificar_estabilidade_picking(&p_est, 10), "estavel");
        assert_eq!(classificar_estabilidade_picking(&p_est, 7), "estavel");
        assert_eq!(classificar_estabilidade_picking(&p_est, 13), "estavel");
        assert_eq!(classificar_estabilidade_picking(&p_est, 6), "revisar");
        assert_eq!(classificar_estabilidade_picking(&p_est, 14), "revisar");
        p_est.situacao = "saindo_de_linha".into();
        assert_eq!(classificar_estabilidade_picking(&p_est, 10), "saindo");

        // 2) Ordenação: ativo com maior frequência de pedidos vence volume concentrado em 1 pedido,
        //    e saindo_de_linha fica depois dos ativos dentro do mesmo bloco.
        let mut p_concentrado = prod_teste_abc("2.11.201", "Concentrado 1 Pedido", "2.11", Some("2"), 6000.0, None);
        p_concentrado.curva_abc = "A".into();
        p_concentrado.frequencia_pedidos_mes = 1.0;

        let mut p_frequente = prod_teste_abc("2.11.202", "Campeao Frequente", "2.11", Some("2"), 1200.0, None);
        p_frequente.curva_abc = "B".into();
        p_frequente.frequencia_pedidos_mes = 45.0;

        let mut p_saindo = prod_teste_abc("2.11.203", "Saindo", "2.11", Some("2"), 9000.0, None);
        p_saindo.curva_abc = "A".into();
        p_saindo.situacao = "saindo_de_linha".into();
        p_saindo.frequencia_pedidos_mes = 60.0;

        let posicoes = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("B1", 2, 1, "picking", 74.1),
            pos_exemplo("C1", 3, 1, "picking", 74.1),
            pos_exemplo("D1", 4, 1, "picking", 74.1),
        ];
        // Força cada item ocupar 1 vão inteiro (60 cm sem girar) para testar ordem das colunas A1 -> B1 -> C1
        let mut cx_larga = caixa_exemplo("L", 22.5, 60.0, 60.0, 4);
        cx_larga.pode_girar = false;
        for p in [&mut p_concentrado, &mut p_frequente, &mut p_saindo] {
            p.caixa_id = Some("L".into());
            p.caixa_codigo = Some("L".into());
            p.caixa_comprimento_cm = Some(60.0);
            p.caixa_largura_cm = Some(60.0);
        }
        let res_ord = sugerir_alocacao(
            "est",
            &posicoes,
            &[cx_larga.clone()],
            &[],
            &[p_concentrado, p_frequente, p_saindo],
            &[],
            true,
            true,
            false,
        );
        let pos_por_cod: HashMap<&str, &str> = res_ord
            .propostas
            .iter()
            .map(|pr| (pr.produto_codigo.as_str(), pr.posicao_codigo.as_str()))
            .collect();
        assert_eq!(pos_por_cod.get("2.11.202"), Some(&"A1")); // maior frequência vai para A1
        assert_eq!(pos_por_cod.get("2.11.201"), Some(&"B1")); // menor frequência depois
        assert_eq!(pos_por_cod.get("2.11.203"), Some(&"C1")); // saindo_de_linha vai por último

        // 3) Afinidade de pedido aproxima companheiro de cesta no Picking
        let ex_base = vec![AlocacaoExistente {
            id: "fix-base".into(),
            posicao_id: "est:D1".into(),
            produto_codigo: "2.11.301".into(),
            fileiras_largura: 1,
            camadas_altura: 3,
            fixado: true,
            largura_ocupada_cm: 60.0,
            orientacao_modo: "normal".into(),
            empilhado_sobre: None,
        }];
        let pos_af2 = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("C1", 3, 1, "picking", 74.1),
            pos_exemplo("D1", 4, 1, "picking", 74.1),
        ];
        let mut p_base2 = prod_teste_abc("2.11.301", "Base Cesta", "2.11", Some("2"), 2400.0, None);
        p_base2.caixa_id = Some("L".into());
        p_base2.caixa_comprimento_cm = Some(60.0);
        p_base2.caixa_largura_cm = Some(60.0);
        let mut p_comp2 = prod_teste_abc("2.11.302", "Companheiro Cesta", "2.11", Some("2"), 600.0, None);
        p_comp2.caixa_id = Some("L".into());
        p_comp2.caixa_comprimento_cm = Some(60.0);
        p_comp2.caixa_largura_cm = Some(60.0);
        p_comp2.afinidade_top = vec!["2.11.301".into()];
        let res_af2 = sugerir_alocacao(
            "est",
            &pos_af2,
            &[cx_larga],
            &ex_base,
            &[p_base2, p_comp2],
            &[],
            true,
            true,
            false,
        );
        assert_eq!(res_af2.propostas[0].posicao_codigo, "C1");

        // 4) Histerese ±30% mantém picking não-fixado estável durante replanejamento
        let mut p_hist = prod_teste_abc("2.11.401", "Picking Estavel", "2.11", Some("2"), 1440.0, None);
        // 1440/12 = 120 un/m -> meta 2m -> 240 un / 12 = 20 cx
        p_hist.meta_meses_efetiva = 2.0;
        p_hist.caixas_necessarias_picking = 20;
        p_hist.frequencia_pedidos_mes = 15.0;
        // B1 tem 1 fileira × 6 comp × 3 cam = 18 cx (dentro de ±30% de 20 cx: [14..26])
        let pos_hist = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("B1", 2, 1, "picking", 74.1),
        ];
        let ex_nao_fix = vec![AlocacaoExistente {
            id: "nf1".into(),
            posicao_id: "est:B1".into(),
            produto_codigo: "2.11.401".into(),
            fileiras_largura: 1,
            camadas_altura: 3,
            fixado: false,
            largura_ocupada_cm: 14.7,
            orientacao_modo: "normal".into(),
            empilhado_sobre: None,
        }];
        let res_hist = sugerir_alocacao(
            "est",
            &pos_hist,
            &[cx],
            &ex_nao_fix,
            &[p_hist],
            &[],
            true,
            true,
            false,
        );
        assert_eq!(res_hist.resumo.pickings_mantidos_estaveis, 1);
        assert_eq!(res_hist.resumo.removidas_count, 0);
        assert!(res_hist.propostas.iter().any(|pr| pr.posicao_codigo == "B1" && pr.produto_codigo == "2.11.401"));
    }

    #[test]
    fn casos_de_borda_matematicos_nan_inf_zero_e_overflow() {
        // 1) arred2 / arred4 com NaN, Inf e -0.0
        assert_eq!(arred2(f64::NAN), 0.0);
        assert_eq!(arred2(f64::INFINITY), 0.0);
        assert_eq!(arred4(f64::NEG_INFINITY), 0.0);
        assert_eq!(arred2(-0.0).to_bits(), 0.0_f64.to_bits());
        assert_eq!(arred4(-0.0).to_bits(), 0.0_f64.to_bits());

        // 2) largura_util_vao, caixas_comprimento, max_camadas e ganha_camada_no_vao_alto
        assert_eq!(largura_util_vao(f64::NAN, 5.0), 0.0);
        assert_eq!(largura_util_vao(5.0, 10.0), 5.0);
        assert_eq!(caixas_comprimento(0.0, 20.0), 0);
        assert_eq!(caixas_comprimento(100.0, f64::NAN), 0);
        assert_eq!(max_camadas(100.0, 0.0, 4), 0);
        assert_eq!(max_camadas(100.0, 20.0, 0), 1);

        let mut cx_nan = caixa_exemplo("nan", f64::NAN, 20.0, 20.0, 4);
        assert!(!ganha_camada_no_vao_alto(&cx_nan, 100.0, 74.0));
        cx_nan.altura_cm = 24.0;
        assert!(!ganha_camada_no_vao_alto(&cx_nan, f64::INFINITY, 74.0));
        assert!(!ganha_camada_no_vao_alto(&cx_nan, 100.0, f64::NAN));

        // 3) Geradores de lastro não travam nem dão panic com dimensões 0 / minúsculas / NaN / Inf
        let cx_zero = caixa_exemplo("z", 10.0, 0.0, 10.0, 4);
        let l_zero = calcular_melhor_lastro_faixa(100.0, 120.0, &cx_zero, 2, "amarracao", true);
        assert_eq!(l_zero.caixas_por_lastro, 0);
        assert!(!l_zero.amarrado);

        let cx_micro = caixa_exemplo("micro", 10.0, 1e-6, 1e-6, 4);
        let l_micro = calcular_melhor_lastro_faixa(100.0, 120.0, &cx_micro, 1, "amarracao", true);
        assert_eq!(l_micro.caixas_por_lastro, 0);

        // 4) Geometria com media_mensal_total = Inf/NaN e sem overflow
        let pos = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let cx9 = caixa_exemplo("9", 22.5, 19.5, 14.7, 4);
        let g_inf = calcular_geometria_alocacao(&pos, Some(&cx9), 2, 3, Some(12), f64::INFINITY);
        assert_eq!(g_inf.cobertura_meses, None);
        let g_nan = calcular_geometria_alocacao(&pos, Some(&cx9), 2, 3, Some(12), f64::NAN);
        assert_eq!(g_nan.cobertura_meses, None);
        let g_ovf = calcular_geometria_alocacao(&pos, Some(&cx9), i32::MAX, 3, Some(i32::MAX), 100.0);
        assert_eq!(g_ovf.total_unidades, i32::MAX);

        // 5) validar_empilhamento_misto rejeita NaN, Inf e altura <= 0
        assert!(!validar_empilhamento_misto(f64::NAN, 40.0, 20.0, None, "padrao", 30.0, 30.0, 10.0, None, "padrao", 74.0).0);
        assert!(!validar_empilhamento_misto(40.0, 40.0, -5.0, None, "padrao", 30.0, 30.0, 10.0, None, "padrao", 74.0).0);
        assert!(!validar_empilhamento_misto(40.0, 40.0, 20.0, None, "padrao", 30.0, 30.0, f64::INFINITY, None, "padrao", 74.0).0);

        // 6) avaliar_estabilidade_vao com vão vazio e dimensões NaN
        let mut vazio: Vec<AlocacaoItemView> = vec![];
        let mut pos_nan = pos.clone();
        pos_nan.altura_cm = f64::NAN;
        let (vv, vo, cub, area, st, _) =
            avaliar_estabilidade_vao(&pos_nan, &mut vazio, &HashMap::new(), &HashMap::new());
        assert_eq!((vv, vo, cub, area, st.as_str()), (0.0, 0.0, 0.0, 0.0, "vazio"));

        // 7) calcular_cotas_base_andares não propaga INFINITY
        let mut pos_inf = pos_exemplo("A1", 1, 1, "picking", f64::INFINITY);
        pos_inf.andar = 1;
        let mut pos_2 = pos_exemplo("A3", 1, 3, "pulmao", 74.0);
        pos_2.andar = 2;
        let cotas = calcular_cotas_base_andares(&[pos_inf, pos_2]);
        assert_eq!(cotas.get(&1), Some(&0.0));
        assert_eq!(cotas.get(&2), Some(&74.0));

        // 8) elegibilidade_abc_efetiva e aplicar_curva_abc com NaN / Inf
        assert!(!elegibilidade_abc_efetiva(None, "acabado", f64::NAN, "ativo").0);
        assert!(!elegibilidade_abc_efetiva(None, "acabado", 0.0, "ativo").0);
        let mut p_inf = prod_teste_abc("2.11.999", "INF", "2.11", Some("2"), f64::INFINITY, Some(true));
        p_inf.vendas_total = f64::INFINITY;
        aplicar_curva_abc(std::slice::from_mut(&mut p_inf));
        assert!(p_inf.percentual_abc.is_finite());
        assert!(p_inf.acumulado_abc.is_finite());

        // 9) diagnosticar_completude_caixa rejeita NaN
        let mut cx_diag = caixa_exemplo("d", f64::NAN, 20.0, 20.0, 4);
        cx_diag.insumo_erp_codigo = Some("9.04.001".into());
        cx_diag.peso_tara_kg = Some(0.5);
        let (incomp, faltas) = diagnosticar_completude_caixa(&cx_diag);
        assert!(incomp);
        assert!(faltas.iter().any(|f| f.contains("Altura")));

        // 10) calcular_unidades_op e classificar_espaco_op com NaN e saturação
        assert_eq!(calcular_unidades_op(f64::NAN, None, Some(0.5), 0.0), 0);
        assert_eq!(calcular_unidades_op(f64::INFINITY, None, Some(0.5), 0.0), 0);
        assert_eq!(calcular_unidades_op(100.0, None, Some(0.5), f64::NAN), 200);
        let (sit_ovf, def_ovf) = classificar_espaco_op(Some(12), Some(i32::MAX), 10, 0, true);
        assert_eq!(sit_ovf, "falta_espaco");
        assert_eq!(def_ovf, i32::MAX);
    }

    #[test]
    fn funcoes_puras_auxiliares_cobertura() {
        // normalizar_orientacao_modo
        assert_eq!(normalizar_orientacao_modo(Some("0")), "normal");
        assert_eq!(normalizar_orientacao_modo(Some(" 90 ")), "rotacionado");
        assert_eq!(normalizar_orientacao_modo(Some("amarrado")), "amarracao");
        assert_eq!(normalizar_orientacao_modo(Some("desconhecido")), "auto");

        // calcular_peso_caixa_com_tara_kg
        assert_eq!(calcular_peso_caixa_com_tara_kg(Some(10.125), Some(0.5), Some(12), None), Some(10.13));
        assert_eq!(calcular_peso_caixa_com_tara_kg(None, Some(0.5), Some(12), Some(0.25)), Some(6.25));
        assert_eq!(calcular_peso_caixa_com_tara_kg(None, Some(f64::NAN), Some(12), None), None);
        assert_eq!(calcular_peso_caixa_com_tara_kg(None, Some(0.5), Some(0), None), None);

        // produto_pertence_a_linhas
        let mut p = prod_teste_abc("2.11.01", "SH", "2.11.01", Some("2.11"), 100.0, None);
        assert!(produto_pertence_a_linhas(&p, &[]));
        assert!(produto_pertence_a_linhas(&p, &["2.11".into()]));
        assert!(!produto_pertence_a_linhas(&p, &["3.10".into()]));
        p.eh_coloracao = true;
        assert!(!produto_pertence_a_linhas(&p, &["2.11".into()]));
        assert!(produto_pertence_a_linhas(&p, &["coloracao".into()]));

        // agrupar_insumos_caixa_nao_vinculados deduplica produtos
        let mapa = agrupar_insumos_caixa_nao_vinculados(vec![
            ("9.04.001".into(), "CX 1".into(), "2.11.01".into()),
            ("9.04.001".into(), "CX 1".into(), "2.11.01".into()),
            ("9.04.001".into(), "CX 1".into(), "2.11.02".into()),
        ]);
        assert_eq!(mapa.get("9.04.001").map(|v| v.1.len()), Some(2));

        // situacao_alocacao_produto e situacao_alocacao_produto_global
        assert_eq!(situacao_alocacao_produto(&None, Some(12), &[], Some(5), 0), "sem_caixa");
        assert_eq!(situacao_alocacao_produto(&Some("cx".into()), Some(0), &[], Some(5), 0), "sem_qtde_cx");
        assert_eq!(situacao_alocacao_produto(&Some("cx".into()), Some(12), &[], Some(5), 0), "sem_endereco");
        assert_eq!(
            situacao_alocacao_produto_global(&Some("cx".into()), Some(12), &[], &["est2".into()], true, Some(5), 0, 240),
            "alocado_outra_estrutura"
        );
        assert_eq!(
            situacao_alocacao_produto_global(&Some("cx".into()), Some(12), &[], &[], false, Some(5), 0, 240),
            "linha_sem_estrutura"
        );

        // rotulo_e_ordem_status_erp e prioridade_etapa_op
        assert_eq!(rotulo_e_ordem_status_erp("en"), ("Em Envase (EN)", 1));
        assert_eq!(rotulo_e_ordem_status_erp("XX"), ("Em Aberto", 9));
        assert_eq!(prioridade_etapa_op("Rotulagem"), 1);
        assert_eq!(prioridade_etapa_op("Desconhecida"), 9);

        // calcular_alvo_estoque_caixas
        assert_eq!(calcular_alvo_estoque_caixas(120.0, 60, 24, true, Some(12), 240), 13);
        assert_eq!(calcular_alvo_estoque_caixas(-50.0, 60, 200, true, Some(12), 240), 5);
        assert_eq!(calcular_alvo_estoque_caixas(120.0, 0, 0, false, Some(12), 5), 5);
    }

    #[test]
    fn assinatura_volume_embalagem_extrai_e_normaliza_corretamente() {
        assert_eq!(assinatura_volume_embalagem("SHAMPOO NEUTRO 5L"), Some(("5000ml".into(), 5000)));
        assert_eq!(assinatura_volume_embalagem("SHAMPOO NEUTRO 5 l"), Some(("5000ml".into(), 5000)));
        assert_eq!(assinatura_volume_embalagem("CONDICIONADOR 1,5L"), Some(("1500ml".into(), 1500)));
        assert_eq!(assinatura_volume_embalagem("CONDICIONADOR 1.5 L"), Some(("1500ml".into(), 1500)));
        assert_eq!(assinatura_volume_embalagem("OXIDANTE 900ML"), Some(("900ml".into(), 900)));
        assert_eq!(assinatura_volume_embalagem("SHAMPOO 300 ml"), Some(("300ml".into(), 300)));
        assert_eq!(assinatura_volume_embalagem("OLEO REPARADOR 90ML"), Some(("90ml".into(), 90)));
        assert_eq!(assinatura_volume_embalagem("OLEO REPARADOR 90 ml"), Some(("90ml".into(), 90)));
        assert_eq!(assinatura_volume_embalagem("OLEO 60ML"), Some(("60ml".into(), 60)));
        assert_eq!(assinatura_volume_embalagem("OLEO 45ML"), Some(("45ml".into(), 45)));
        assert_eq!(assinatura_volume_embalagem("MASCARA 1KG"), Some(("1000g".into(), 1000)));
        assert_eq!(assinatura_volume_embalagem("MASCARA 500G"), Some(("500g".into(), 500)));
        assert_eq!(assinatura_volume_embalagem("PO DESCOLORANTE 300G"), Some(("300g".into(), 300)));
        assert_eq!(assinatura_volume_embalagem("AMPOLA 3X15ML"), Some(("15ml".into(), 15)));
        assert_eq!(assinatura_volume_embalagem("SHAMPOO SEM VOLUME"), None);
        assert_eq!(assinatura_volume_embalagem("TINTURA 7.1"), None);
        assert_eq!(assinatura_volume_embalagem("SHAMPOO Nº 5"), None);
        assert_eq!(assinatura_volume_embalagem("KIT 10"), None);
        assert_eq!(assinatura_volume_embalagem("SHAMPOO 500 LOTE 1"), None);
    }

    #[test]
    fn agrupamento_por_volume_aproxima_5l_e_ordena_oleos_crescente() {
        // 1) Proximidade por volume no Picking: SHAMPOO KERATRIX 5L (caixa distinta)
        //    deve preferir o vão vizinho de SHAMPOO NEUTRO 5L (D1 -> C1) ao vão vizinho de SHAMPOO 300ML (A1 -> B1).
        let mut cx_300 = caixa_exemplo("CX300", 22.5, 60.0, 60.0, 4);
        cx_300.pode_girar = false;
        let mut cx_5l_a = caixa_exemplo("CX5LA", 22.5, 60.0, 60.0, 4);
        cx_5l_a.pode_girar = false;
        let mut cx_5l_b = caixa_exemplo("CX5LB", 22.5, 60.0, 60.0, 4);
        cx_5l_b.pode_girar = false;

        let pos_sh = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("B1", 2, 1, "picking", 74.1),
            pos_exemplo("C1", 3, 1, "picking", 74.1),
            pos_exemplo("D1", 4, 1, "picking", 74.1),
        ];

        let mut p_300 = prod_teste_abc("2.11.010", "SHAMPOO 300ML", "2.11", Some("2"), 1200.0, None);
        p_300.familia = Some("shampoo".into());
        p_300.caixa_id = Some("CX300".into());
        p_300.caixa_comprimento_cm = Some(60.0);
        p_300.caixa_largura_cm = Some(60.0);

        let mut p_5l_a = prod_teste_abc("2.11.011", "SHAMPOO NEUTRO 5L", "2.11", Some("2"), 1200.0, None);
        p_5l_a.familia = Some("shampoo".into());
        p_5l_a.caixa_id = Some("CX5LA".into());
        p_5l_a.caixa_comprimento_cm = Some(60.0);
        p_5l_a.caixa_largura_cm = Some(60.0);

        let mut p_5l_b = prod_teste_abc("2.11.012", "SHAMPOO KERATRIX 5L", "2.11", Some("2"), 600.0, None);
        p_5l_b.familia = Some("shampoo".into());
        p_5l_b.caixa_id = Some("CX5LB".into());
        p_5l_b.caixa_comprimento_cm = Some(60.0);
        p_5l_b.caixa_largura_cm = Some(60.0);

        let ex_sh = vec![
            AlocacaoExistente {
                id: "fix-300".into(),
                posicao_id: "est:A1".into(),
                produto_codigo: "2.11.010".into(),
                fileiras_largura: 1,
                camadas_altura: 3,
                fixado: true,
                largura_ocupada_cm: 60.0,
                orientacao_modo: "normal".into(),
                empilhado_sobre: None,
            },
            AlocacaoExistente {
                id: "fix-5l".into(),
                posicao_id: "est:D1".into(),
                produto_codigo: "2.11.011".into(),
                fileiras_largura: 1,
                camadas_altura: 3,
                fixado: true,
                largura_ocupada_cm: 60.0,
                orientacao_modo: "normal".into(),
                empilhado_sobre: None,
            },
        ];

        let res_sh = sugerir_alocacao(
            "est",
            &pos_sh,
            &[cx_300, cx_5l_a, cx_5l_b],
            &ex_sh,
            &[p_300, p_5l_a, p_5l_b],
            &[],
            true,
            true,
            false,
        );
        let prop_5l_b = res_sh
            .propostas
            .iter()
            .find(|pr| pr.produto_codigo == "2.11.012")
            .expect("SHAMPOO KERATRIX 5L deve ser alocado");
        assert_eq!(prop_5l_b.posicao_codigo, "C1");

        // 2) Óleos 45ML, 60ML e 90ML na mesma (linha, familia, caixa_id) saem agrupados em ordem crescente de volume.
        let mut cx_oleo = caixa_exemplo("CXOL", 22.5, 60.0, 60.0, 4);
        cx_oleo.pode_girar = false;

        let mut o_90 = prod_teste_abc("2.11.103", "OLEO REPARADOR 90ML", "2.11", Some("2"), 3600.0, None);
        o_90.familia = Some("oleo_reparador".into());
        o_90.caixa_id = Some("CXOL".into());
        o_90.caixa_comprimento_cm = Some(60.0);
        o_90.caixa_largura_cm = Some(60.0);

        let mut o_45 = prod_teste_abc("2.11.101", "OLEO REPARADOR 45ML", "2.11", Some("2"), 600.0, None);
        o_45.familia = Some("oleo_reparador".into());
        o_45.caixa_id = Some("CXOL".into());
        o_45.caixa_comprimento_cm = Some(60.0);
        o_45.caixa_largura_cm = Some(60.0);

        let mut o_60 = prod_teste_abc("2.11.102", "OLEO REPARADOR 60ML", "2.11", Some("2"), 2400.0, None);
        o_60.familia = Some("oleo_reparador".into());
        o_60.caixa_id = Some("CXOL".into());
        o_60.caixa_comprimento_cm = Some(60.0);
        o_60.caixa_largura_cm = Some(60.0);

        let pos_oleos = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1),
            pos_exemplo("B1", 2, 1, "picking", 74.1),
            pos_exemplo("C1", 3, 1, "picking", 74.1),
        ];

        let res_oleos = sugerir_alocacao(
            "est",
            &pos_oleos,
            &[cx_oleo],
            &[],
            &[o_90, o_45, o_60],
            &[],
            true,
            true,
            false,
        );
        let pos_oleo_por_cod: HashMap<&str, &str> = res_oleos
            .propostas
            .iter()
            .map(|pr| (pr.produto_codigo.as_str(), pr.posicao_codigo.as_str()))
            .collect();
        assert_eq!(pos_oleo_por_cod.get("2.11.101"), Some(&"A1"));
        assert_eq!(pos_oleo_por_cod.get("2.11.102"), Some(&"B1"));
        assert_eq!(pos_oleo_por_cod.get("2.11.103"), Some(&"C1"));
    }

    #[test]
    fn loop21_terceiro_andar_dedicado_coloracao_isola_shampoo() {
        // Caixa ocupa 60 cm de largura em vãos de 100 cm -> apenas 1 SKU por vão (sobra 40 cm < 60 cm)
        let mut cx = caixa_exemplo("CX9", 22.5, 60.0, 60.0, 4);
        cx.pode_girar = false;
        let posicoes = vec![
            pos_exemplo("A1", 1, 1, "picking", 74.1), // andar 1 (Geral)
            pos_exemplo("A3", 1, 3, "picking", 74.1), // andar 2 (Geral)
            Posicao {
                andar: 3,
                linhas_permitidas: vec!["coloracao".into()],
                ..pos_exemplo("A5", 1, 5, "picking", 74.1)
            },
        ];

        let mut sh1 = prod_teste_abc("2.11.001", "SHAMPOO HAIR 1", "2.11", Some("2"), 1200.0, None);
        sh1.caixa_id = Some("CX9".into());
        let mut sh2 = prod_teste_abc("2.11.002", "SHAMPOO HAIR 2", "2.11", Some("2"), 900.0, None);
        sh2.caixa_id = Some("CX9".into());
        let mut sh3 = prod_teste_abc("2.11.003", "SHAMPOO HAIR 3", "2.11", Some("2"), 600.0, None);
        sh3.caixa_id = Some("CX9".into());

        let mut tint = prod_teste_abc("1.34.001", "COLORACAO PRETO", "1.34", Some("1"), 500.0, None);
        tint.caixa_id = Some("CX9".into());
        tint.familia = Some("coloracao".into());
        tint.eh_coloracao = true;
        (tint.grupo_alocacao, tint.grupo_alocacao_nome) =
            definir_grupo_alocacao(Some("coloracao"), false, "1.34", Some("1"), "Natum");

        let mut prods = vec![sh1, sh2, sh3, tint];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao("est", &posicoes, &[cx], &[], &prods, &[], true, true, false);
        let por_cod: HashMap<&str, &str> = res
            .propostas
            .iter()
            .map(|p| (p.produto_codigo.as_str(), p.posicao_codigo.as_str()))
            .collect();
        // Shampoos ocupam 1º e 2º andares (A1 e A3); o 3º shampoo NÃO entra no 3º andar (A5)
        assert_eq!(por_cod.get("2.11.001"), Some(&"A1"));
        assert_eq!(por_cod.get("2.11.002"), Some(&"A3"));
        assert!(!por_cod.contains_key("2.11.003"));
        // Coloração entra no 3º andar (A5)
        assert_eq!(por_cod.get("1.34.001"), Some(&"A5"));
    }

    #[test]
    fn loop21_primeiro_andar_dedicado_kits_isola_produto_avulso() {
        let cx = caixa_exemplo("CX9", 22.5, 25.0, 20.0, 4);
        let posicoes = vec![
            Posicao {
                andar: 1,
                linhas_permitidas: vec!["kits".into()],
                ..pos_exemplo("A1", 1, 1, "picking", 74.1)
            },
            pos_exemplo("A3", 1, 3, "picking", 74.1), // andar 2 Geral -> aceita avulso
        ];

        let mut kit = prod_teste_abc("2.12.052", "KIT MAIS LISO", "2.12", Some("2"), 500.0, None);
        kit.caixa_id = Some("CX9".into());
        kit.tipo = "kit".into();
        kit.eh_kit = true;
        (kit.grupo_alocacao, kit.grupo_alocacao_nome) =
            definir_grupo_alocacao(None, true, "2.12", Some("2"), "Hair");

        let mut avulso = prod_teste_abc("2.11.001", "SHAMPOO AVULSO", "2.11", Some("2"), 500.0, None);
        avulso.caixa_id = Some("CX9".into());

        let mut prods = vec![kit, avulso];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao("est", &posicoes, &[cx], &[], &prods, &[], true, true, false);
        let prop_kit = res
            .propostas
            .iter()
            .find(|p| p.produto_codigo == "2.12.052")
            .expect("Kit deve entrar no 1º andar");
        let prop_avulso = res
            .propostas
            .iter()
            .find(|p| p.produto_codigo == "2.11.001")
            .expect("Avulso deve entrar no 2º andar");
        assert_eq!(prop_kit.posicao_codigo, "A1");
        assert_eq!(prop_avulso.posicao_codigo, "A3");
    }

    #[test]
    fn loop21_andar_vazio_herda_linhas_da_estrutura() {
        let pos_herda = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let pos_override = Posicao {
            andar: 2,
            linhas_permitidas: vec!["coloracao".into()],
            ..pos_exemplo("A3", 1, 3, "picking", 74.1)
        };
        let regra_est = vec!["2".to_string()];

        assert_eq!(linhas_efetivas_vao(&pos_herda, &regra_est), &["2".to_string()]);
        assert_eq!(
            linhas_efetivas_vao(&pos_override, &regra_est),
            &["coloracao".to_string()]
        );

        let mut tint = prod_teste_abc("1.34.001", "COLORACAO", "1.34", Some("1"), 500.0, None);
        tint.caixa_id = Some("CX9".into());
        tint.familia = Some("coloracao".into());
        tint.eh_coloracao = true;
        (tint.grupo_alocacao, tint.grupo_alocacao_nome) =
            definir_grupo_alocacao(Some("coloracao"), false, "1.34", Some("1"), "Natum");

        let mut hair = prod_teste_abc("2.11.001", "SHAMPOO HAIR", "2.11", Some("2"), 500.0, None);
        hair.caixa_id = Some("CX9".into());
        let mut natum = prod_teste_abc("1.01.001", "SABONETE NATUM", "1.01", Some("1"), 500.0, None);
        natum.caixa_id = Some("CX9".into());

        let mut prods = vec![tint, hair, natum];
        aplicar_curva_abc(&mut prods);

        let res = sugerir_alocacao(
            "est",
            &[pos_herda, pos_override],
            &[caixa_exemplo("CX9", 22.5, 25.0, 20.0, 4)],
            &[],
            &prods,
            &regra_est,
            true,
            true,
            false,
        );
        let por_cod: HashMap<&str, &str> = res
            .propostas
            .iter()
            .map(|p| (p.produto_codigo.as_str(), p.posicao_codigo.as_str()))
            .collect();
        // A1 herdou ["2"] da estrutura -> aceita Hair ("2.11"), rejeita Natum ("1.01")
        assert_eq!(por_cod.get("2.11.001"), Some(&"A1"));
        // A3 tem ["coloracao"] próprio -> aceita Coloração mesmo a estrutura sendo ["2"]
        assert_eq!(por_cod.get("1.34.001"), Some(&"A3"));
        assert!(!por_cod.contains_key("1.01.001"));
    }

    #[test]
    fn loop22_amarracao_fisica_caixas_reais_e_rejeicoes_seguras() {
        let cx29 = caixa_exemplo("cx_29", 20.0, 23.0, 15.0, 4);
        let cx24 = caixa_exemplo("cx_24", 24.7, 26.8, 15.8, 4);
        let cx132 = caixa_exemplo("cx_132", 17.6, 26.4, 26.4, 4);
        let cx19 = caixa_exemplo("cx_19", 29.0, 36.0, 26.0, 4);
        let mut cx_fix = caixa_exemplo("cx_fix", 20.0, 23.0, 15.0, 4);
        cx_fix.pode_girar = false;
        let cx_quase_quad = caixa_exemplo("cx_qq", 20.0, 26.3, 26.0, 4);
        let cx_faixa_fake = caixa_exemplo("cx_ff", 20.0, 32.0, 30.0, 4);

        let pos_vao = pos_exemplo("A1", 1, 1, "picking", 74.1);
        let pos_baixo = pos_exemplo("A0", 1, 1, "picking", 35.0);

        // 1) Caixas retangulares reais com 2+ camadas e pode_girar=true DEVEM amarrar
        let g_29 = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_vao, Some(&cx29), 6, 3, Some(12), 10.0, "auto", true, 5.0,
        );
        assert!(g_29.amarrado && g_29.modo_aplicado == "amarracao");
        assert_eq!(g_29.total_caixas, 93); // 31/lastro * 3 camadas

        let g_24 = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_vao, Some(&cx24), 6, 3, Some(12), 10.0, "auto", true, 5.0,
        );
        assert!(g_24.amarrado && g_24.modo_aplicado == "amarracao");
        assert_eq!(g_24.total_caixas, 69); // 23/lastro * 3 camadas

        let g_19 = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_vao, Some(&cx19), 3, 2, Some(6), 10.0, "auto", true, 5.0,
        );
        assert!(g_19.amarrado && g_19.modo_aplicado == "amarracao");
        assert_eq!(g_19.total_caixas, 20); // 10/lastro * 2 camadas

        // 2) Camada única (camadas == 1) NUNCA marca amarrado = true
        let g_1cam = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_baixo, Some(&cx19), 3, 1, Some(6), 10.0, "amarracao", true, 5.0,
        );
        assert!(!g_1cam.amarrado);
        assert_eq!(g_1cam.modo_aplicado, "normal");
        assert!(g_1cam.motivo_aplicacao.to_lowercase().contains("camada única"));

        // 3) pode_girar = false NUNCA gira nem amarra
        let g_fix = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_vao, Some(&cx_fix), 6, 3, Some(12), 10.0, "amarracao", true, 5.0,
        );
        assert!(!g_fix.amarrado);
        assert_eq!(g_fix.modo_aplicado, "normal");
        assert!(g_fix.motivo_aplicacao.contains("não permite giro"));

        // 4) Caixa quadrada cx_132: amarra por transpasse seguro quando há folga (95x120),
        //    mas rejeita quando é faixa 1xN (28x120) ou sem folga segura (53x53)
        let l_132_ok = calcular_melhor_lastro_faixa(95.0, 120.0, &cx132, 3, "amarracao", true);
        assert!(l_132_ok.amarrado);
        assert_eq!(l_132_ok.caixas_por_lastro, 12);

        let l_132_1fil = calcular_melhor_lastro_faixa(28.0, 120.0, &cx132, 1, "amarracao", true);
        assert!(!l_132_1fil.amarrado);
        assert_eq!(l_132_1fil.orientacao_efetiva, "normal");

        let pos_quad_apertado = Posicao {
            largura_cm: 53.0,
            comprimento_cm: 53.0,
            ..pos_vao.clone()
        };
        let g_132_apertado = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_quad_apertado, Some(&cx132), 2, 3, Some(6), 10.0, "amarracao", true, 0.0,
        );
        assert!(!g_132_apertado.amarrado);
        assert_eq!(g_132_apertado.modo_aplicado, "normal");
        assert!(g_132_apertado.motivo_aplicacao.to_lowercase().contains("quadrada"));

        // 5) Caixa quase quadrada (26.0 x 26.3) sem folga para transpasse seguro -> normal (não finge giro 90°)
        let pos_qq = Posicao {
            largura_cm: 79.0,
            comprimento_cm: 106.0,
            ..pos_vao.clone()
        };
        let g_qq = calcular_geometria_alocacao_com_modo_e_folga(
            &pos_qq, Some(&cx_quase_quad), 3, 3, Some(12), 10.0, "amarracao", true, 0.0,
        );
        assert!(!g_qq.amarrado);
        assert_eq!(g_qq.modo_aplicado, "normal");

        // 6) Faixa 1xN com diferença mínima (30x32 em 40x120) sem trava cruzada real -> não amarra
        let l_1xn_fake = calcular_melhor_lastro_faixa(40.0, 120.0, &cx_faixa_fake, 1, "amarracao", true);
        assert!(!l_1xn_fake.amarrado);
        assert_eq!(l_1xn_fake.orientacao_efetiva, "normal");
    }

    #[test]
    fn loop25_vao_fora_medicao_real_ignorado_pela_sugestao_mesmo_ativo() {
        let mut pos_fora = pos_exemplo("A11", 1, 11, "pulmao", 74.0);
        pos_fora.andar = 6;
        pos_fora.ativo = true;
        pos_fora.observacoes = Some("ATENÇÃO: fora da medição real — realocar itens antes de desativar.".into());

        let mut pos_fora_sem_acento = pos_exemplo("G1", 7, 1, "picking", 74.0);
        pos_fora_sem_acento.ativo = true;
        pos_fora_sem_acento.observacoes = Some("FORA DA MEDICAO REAL".into());

        let mut pos_ok = pos_exemplo("B1", 2, 1, "picking", 74.0);
        pos_ok.ativo = true;
        pos_ok.observacoes = Some("Vão padrão ativo".into());

        assert!(eh_vao_fora_medicao_real(&pos_fora));
        assert!(eh_vao_fora_medicao_real(&pos_fora_sem_acento));
        assert!(!eh_vao_fora_medicao_real(&pos_ok));

        assert!(!vao_elegivel_sugestao(&pos_fora, "pulmao"));
        assert!(!vao_elegivel_sugestao(&pos_fora_sem_acento, "picking"));
        assert!(vao_elegivel_sugestao(&pos_ok, "picking"));

        // Sugestão automática não aloca no vão fora da medição real mesmo se for o único disponível do papel
        let cx = caixa_exemplo("cx_1", 20.0, 30.0, 20.0, 3);
        let mut prod = prod_teste_abc("P.L25", "PRODUTO L25", "2.01", Some("2.01"), 120.0, Some(true));
        prod.curva_abc = "A".into();
        prod.caixa_id = Some("cx_1".into());
        prod.caixa_codigo = Some("cx_1".into());
        prod.caixa_nome = Some("cx_1".into());
        prod.caixa_altura_cm = Some(20.0);
        prod.caixa_comprimento_cm = Some(30.0);
        prod.caixa_largura_cm = Some(20.0);
        prod.empilhamento_max = Some(3);
        prod.caixas_necessarias_picking = 10;
        prod.caixas_necessarias_total = 10;
        let res = sugerir_alocacao(
            "est",
            &[pos_fora_sem_acento, pos_fora],
            &[cx],
            &[],
            &[prod],
            &[],
            true,
            true,
            false,
        );
        assert!(res.propostas.is_empty());
        assert_eq!(res.nao_alocados.len(), 1);
    }

    #[test]
    fn loop27_reposicao_fefo_ignora_picking_fora_medicao_real_como_destino() {
        let mut p_pick_fora = pos_exemplo("G1", 7, 1, "picking", 74.1);
        p_pick_fora.id = "pos_pick_fora".into();
        p_pick_fora.ativo = true;
        p_pick_fora.observacoes = Some("ATENÇÃO: fora da medição real".into());

        let mut p_pick_real = pos_exemplo("A1", 1, 1, "picking", 74.1);
        p_pick_real.id = "pos_pick_real".into();
        p_pick_real.ativo = true;

        let make_pos_com_item = |pos: Posicao| PosicaoComItens {
            itens: vec![AlocacaoItemView {
                id: format!("al_{}", pos.codigo),
                posicao_id: pos.id.clone(),
                posicao_codigo: pos.codigo.clone(),
                estrutura_id: "est".into(),
                papel: "picking".into(),
                andar: pos.andar,
                nivel: pos.nivel,
                produto_codigo: "2.13.036".into(),
                produto_descricao: "BOTTOX 100G".into(),
                linha_prefix: "2.13".into(),
                nome_linha: "Hair".into(),
                fileiras_largura: 2,
                camadas_altura: 3,
                fixado: true,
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
                largura_ocupada_cm: 30.0,
                altura_ocupada_cm: 60.0,
                altura_vao_cm: 74.1,
                estouro_altura: false,
                cobertura_meses: Some(1.0),
                peso_estimado_kg: None,
                orientacao_modo: "normal".into(),
                orientacao_efetiva: "normal".into(),
                modo_pedido: "normal".into(),
                modo_aplicado: "normal".into(),
                motivo_aplicacao: String::new(),
                estabilidade_status: "estavel".into(),
                empilhado_sobre: None,
                z_base_cm: 0.0,
                volume_ocupado_m3: 0.1,
                amarrado: false,
                apoio_pct: None,
                alerta_estabilidade: None,
            }],
            posicao: pos,
            lotes: vec![],
            largura_ocupada_cm: 30.0,
            largura_livre_cm: 70.0,
            ocupacao_pct: 30.0,
            tem_estouro: false,
            total_caixas: 24,
            total_unidades: 288,
            peso_carga_kg: 0.0,
            peso_total_com_palete_kg: 0.0,
            cota_base_cm: 0.0,
            acesso_equipamento: "manual".into(),
            volume_vao_m3: 0.89,
            volume_ocupado_m3: 0.1,
            cubagem_pct: 11.2,
            area_ocupada_pct: 25.0,
            estabilidade_status: "coluna_estavel".into(),
            estabilidade_resumo: "Estável".into(),
        };

        let lotes = vec![
            AlocacaoLoteView {
                id: "l_pick_fora".into(),
                posicao_id: "pos_pick_fora".into(),
                posicao_codigo: "G1".into(),
                estrutura_id: "est".into(),
                papel: "picking".into(),
                andar: 1,
                produto_codigo: "2.13.036".into(),
                produto_descricao: "BOTTOX 100G".into(),
                lote: "15900".into(),
                caixas: 4,
                data_fabricacao: Some("2026-10-01".into()),
                data_validade: Some("2028-10-01".into()),
                dias_para_vencer: Some(676),
                status_validade: "ok".into(),
                observacoes: None,
            },
            AlocacaoLoteView {
                id: "l_pulm".into(),
                posicao_id: "pos_pulm".into(),
                posicao_codigo: "A7".into(),
                estrutura_id: "est".into(),
                papel: "pulmao".into(),
                andar: 4,
                produto_codigo: "2.13.036".into(),
                produto_descricao: "BOTTOX 100G".into(),
                lote: "15500".into(),
                caixas: 10,
                data_fabricacao: Some("2024-12-01".into()),
                data_validade: Some("2026-12-15".into()),
                dias_para_vencer: Some(20),
                status_validade: "critico_90d".into(),
                observacoes: None,
            },
        ];

        // Se o único picking for fora da medição real, não sugere reposição para ele
        let somente_fora = vec![make_pos_com_item(p_pick_fora.clone())];
        assert!(calcular_tarefas_reposicao_fefo(&lotes, &somente_fora).is_empty());

        // Com picking real disponível, sugere destino no picking real (A1) e nunca em G1
        let com_real = vec![make_pos_com_item(p_pick_fora), make_pos_com_item(p_pick_real)];
        let tarefas = calcular_tarefas_reposicao_fefo(&lotes, &com_real);
        assert_eq!(tarefas.len(), 1);
        assert_eq!(tarefas[0].destino_posicao_codigo, "A1");
    }
}
