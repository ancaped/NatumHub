# Nexus Industrial Hub

Plataforma Operacional e de Gestão Industrial — Nátum Cosméticos.

Stack: **Rust Axum (Servidor Headless :3001) + React SPA (Vite / Tailwind) + PostgreSQL 17 + ZimaOS + Tailscale + ai-memory**.

---

## 1. Arquitetura do Sistema

- **Backend Headless (`nexus-server`):** Rust + Axum + Tokio. Atende às rotas REST (`/api/...`) e serve o frontend compilado (`Frontend/dist`).
- **Frontend SPA:** React + TypeScript + Vite + Tailwind CSS v4 (design system HSL Zinc em `Frontend/src/index.css` e `Frontend/src/modules/geral/components/ui/`).
- **Acesso Operacional:** 100% web em navegador (`http://nexus.local:3001`, IP local ou Tailscale).
- **Containers ZimaOS:** `nexus-prod` (`:3001`), `nexus-dev` (`:3002`), `postgres-prod` (`:5432`), `postgres-dev` (`:5433`) e `ai-memory` (`:49374`).

---

## 2. Estrutura do Repositório

```text
├── Backend/        # Servidor Rust Axum, módulos de negócio, rotas REST e migrações SQL
├── Frontend/       # Interface React + TypeScript + Vite + Tailwind
│   ├── src/modules/geral/components/ui/   # Design System padrão (Button, Card, BannerAviso, etc.)
│   ├── src/modules/geral/lib/             # Utilitários únicos (http, apiError, format, auth)
│   └── scripts/lint-ui.mjs                # Checagem em catraca de tokens/cores/textos
├── docker/         # Dockerfiles e composições ZimaOS
├── erp-import/     # Scripts SQL para espelhamento do ERP legado
├── scripts/        # Scripts de deploy (deploy_zimaos.sh / autodeploy_zimaos.sh) e manutenção
├── Saves/          # Configurações locais sensíveis (fora do git)
├── AGENTS.md       # Diretrizes canônicas para agentes e catálogo de memória
└── CLAUDE.md       # Roteamento padrão (@AGENTS.md)
```

---

## 3. Como Rodar e Validar Localmente

```bash
# Backend: validar compilação e testes unitários
cd Backend
cargo check --bin nexus-server --no-default-features
cargo test --no-default-features

# Frontend: checagem visual em catraca, build de produção e testes unitários
cd ../Frontend
npm install
npm run lint:ui
npm run build
npm run test:unit
npm run test:visual
```

Para desenvolvimento com hot reload no Frontend: `npm run dev` em `Frontend/` apontando para `nexus-server` local em `:3001`.

---

## 4. Memória de Longo Prazo e Regras para Agentes

Decisões arquiteturais, regras de cálculo (MRP/Estoque), padrões visuais e fluxos de negócio ficam no **`ai-memory`** (`http://<IP_ZIMAOS>:49374`).
Consulte [`AGENTS.md`](AGENTS.md) para regras de módulos, workflow e lista completa de páginas.
