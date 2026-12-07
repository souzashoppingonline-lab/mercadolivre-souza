# mcp-postgres — Claude Code acessando o PostgreSQL de produção

> Escopo: servidor MCP próprio (pasta `mcp-postgres/`) que deixa o Claude Code consultar e, com aprovação, corrigir o banco `ml_dashboard`. Manual de instalação/operação: `mcp-postgres/README.md` (não repetir aqui). Status (07/12/2026): **instalado na VPS** — roles criados, permissões aplicadas (0 colunas de segredo legíveis), serviço `mcp-postgres` ativo, nginx publicando `https://multimixvendas.duckdns.org/mcp-pg` (401 sem token). Conexão do Claude Code: `.mcp.json` na raiz (servidor `ml-postgres`, token via `MCP_PG_TOKEN` no Windows ou Network secret no ambiente da nuvem — nesta sessão não deu para salvar o segredo por ser longa demais).

## Por que existe / decisões (pedido do usuário, 06–07/12/2026)

- **Independente do backend**: processo, usuário Linux (`mcp`), `node_modules` e serviço systemd próprios (`/opt/mcp-postgres`, `mcp-postgres.service`). O código mora neste repositório (como `print-agent/`) só para versionar; o `instalar.sh` copia para `/opt/mcp-postgres`. Nada em `server/` muda.
- **Acesso**: o usuário escolheu "aqui (claude.ai/code) e no Windows" → HTTPS pelo nginx em `https://multimixvendas.duckdns.org/mcp-pg` com token Bearer (túnel SSH continua possível p/ o Windows). O processo só escuta em `127.0.0.1:8765`.
- **Correções**: o usuário escolheu "ler + corrigir com aprovação" (muda o "somente leitura" do pedido original). Escrita = outro role (`claude_writer`), 2 passos (`db_write_preview` testa e desfaz → aprovação no chat → `db_write_apply` com código HMAC preso ao SQL e ao nº de linhas). A aprovação no chat é regra de processo do Claude; as travas técnicas são role + validação + limite de linhas + código.
- **Stateless** (um `McpServer` por requisição, `enableJsonResponse`): sem sessão em memória, reinício não perde nada.
- **Parser de verdade** (`libpg-query` = parser do Postgres em WASM) em vez de regex para validar SQL.
- **Tabela nova não fica visível sozinha** (sem `ALTER DEFAULT PRIVILEGES`): evita expor segredo novo por acidente; rodar `sql/02-permissoes.sql` de novo.
- **Sem cálculo de margem** nas ferramentas de vendas: a fórmula é única (`finance.md`, `vendaMargem.js`); MCP traz faturamento/pedidos/unidades.

## Ferramentas → tabelas reais (conferidas no schema, nada inventado)

| Ferramenta | Fonte |
|---|---|
| `db_*` (health, schemas, tables, describe, indexes, foreign_keys, table_stats, explain) | `pg_catalog`, `information_schema`, `pg_stat_*` |
| `db_query_readonly` | SQL livre validado |
| `sales_summary`, `sales_by_product`, `orders_analysis` | `orders` (+ `marketplaces`, `stores.nickname`, `items` p/ estoque atual) |
| `accounts_summary` | `stores` (só colunas liberadas) + último `store_metrics` + `orders` + `items` |
| `inventory_status`, `inventory_by_account` | `items` (`available_quantity`, `status`, `logistic_type`, `cost`, `price`) + ritmo de `orders` (30 dias) |
| `marketplace_performance` | `orders` × período anterior de mesmo tamanho |
| `advertising_performance` | `ads_item_dia` + `ads_campanhas`; TACOS = gasto ÷ faturamento ML de `orders` |
| `db_write_preview` / `db_write_apply` | tabelas de `MCP_WRITE_TABLES` (= `tabelas_escrita` do `02-permissoes.sql`): **`items, sku_costs, shopee_item_cost, orders, tasks`** (escolha do usuário, 07/12). Em `orders` o worker pode reescrever o campo na próxima sincronização |

Regras reaproveitadas do projeto: faturamento = `SUM(total_amount)` com `status <> 'cancelled'`; pedido sem `marketplace_id` = ML (igual `routes/api.js`); dias no fuso `America/Sao_Paulo`.

## O que é protegido (credenciais)

Sem acesso para os dois roles: `staff_users`, `app_config` (tem `telegram_tela_token`), `push_subscriptions`, `vw_ml_stores`; colunas `stores.access_token/refresh_token/ml_client_secret/shopee_partner_key/tiktok_shop_cipher/last_refresh_error`, `print_stations.token`, `video_links.token`. **Desde 07/12 o `02-permissoes.sql` esconde AUTOMATICAMENTE qualquer coluna com nome de segredo** (token, secret, senha, partner_key, cipher, p256dh, api_key…) — a produção tinha a tabela `ml_tokens` (`access_token`/`refresh_token`) que não existia na cópia de teste; agora fica só com as colunas comuns legíveis e nunca pode ser liberada para escrita. Tabela só com segredo em valor (ex.: `app_config` key/value) precisa estar na lista explícita do `02` e de `sqlGuard.js` (a conferência no fim do `02` acusa colunas com nome de segredo legíveis). `orders.raw_data` (dados de comprador) fica legível — análise dos próprios pedidos.

**Senhas do banco**: geradas pelo `instalar.sh` (`openssl rand -hex 24`), aplicadas via stdin no psql e gravadas só em `/etc/mcp-postgres/env` — nunca aparecem na tela (na 1ª tentativa o usuário gerou senhas no terminal e colou no chat; foram descartadas).

## Conector do chat normal do Claude — endereço secreto (MCP v1.2.0, 07/12/2026)

O chat comum (claude.ai/app) não usa `.mcp.json` nem Network secrets (isso é só do Claude Code) e o conector personalizado **não envia cabeçalho** (só OAuth ou sem login). Escolha do usuário: **endereço secreto** `https://multimixvendas.duckdns.org/mcp-pg/<MCP_URL_TOKEN>` (2º token, diferente do `MCP_TOKEN`; apagar do env = desliga). nginx: `location ^~ /mcp-pg/` → `127.0.0.1:8765/mcp/<segredo>`, log de acesso no formato `mcp_sem_segredo` (`/mcp-pg/***`) e `error_log … crit` na location (erro de upstream mostraria o caminho). Mesmo bloqueio por IP/auditoria; nos acessos aparece `via: endereco` → selo "chat Claude" na Saúde do Sistema. Alternativa descartada por ora: OAuth com página de senha (mais seguro contra vazamento do endereço, bem mais código).

## Saúde do Sistema + monitoramento de acesso (v197.54 do dashboard / MCP v1.1.0, pedidos do usuário 07/12)

- MCP expõe só em `127.0.0.1` (o nginx publica apenas `= /mcp-pg`): `GET /health` (status, uptime, chamadas, erros, tokens recusados, escrita ligada) e `GET /acessos` (últimas 100 de até 300 chamadas guardadas **em memória** — zera no restart; origens das últimas 24 h por IP + programa (`user-agent`); IPs bloqueados). Cada evento: hora, IP, programa, ferramenta, ok/erro, ms, linhas, erro e só os **160 primeiros caracteres** do SQL — nunca o resultado.
- Dashboard: `health.js → mcpHealth()` busca os dois (2 s) e põe em `/api/sistema/saude → mcp`; `saude-sistema.html` mostra a seção "MCP · Claude Code ↔ banco" (4 cards) e o card "MCP — monitoramento de acesso" (faixa vermelha por IP bloqueado; tabela "Quem acessou nas últimas 24 h" com selo **desconhecido** para origem só com token recusado; "Últimos acessos" 30 + "Ver todos"; correções destacadas em âmbar).
- Histórico completo continua na auditoria em arquivo (`/var/log/mcp-postgres/audit.log`).

## Arquivos

`src/server.js` (HTTP, token, bloqueio por IP, `/health`) · `src/config.js` (env) · `src/sqlGuard.js` (validação) · `src/db.js` (pools, READ ONLY, cursor) · `src/audit.js` · `src/tools/*.js` · `sql/00–03` · `deploy/` (systemd, nginx, logrotate, `instalar.sh`, `env.example`) · `test/` (`npm test` + `integracao.manual.js`).

## Pendente

- Usuário cadastrar o token: Network secret no ambiente da nuvem e `MCP_PG_TOKEN` no Windows; testar numa sessão nova.
