# mcp-postgres — Claude Code acessando o PostgreSQL de produção

> Escopo: servidor MCP próprio (pasta `mcp-postgres/`) que deixa o Claude Code consultar e, com aprovação, corrigir o banco `ml_dashboard`. Manual de instalação/operação: `mcp-postgres/README.md` (não repetir aqui). Status (07/12/2026): **instalado na VPS** — roles criados, permissões aplicadas (0 colunas de segredo legíveis), serviço `mcp-postgres` ativo, nginx publicando `https://multimixvendas.duckdns.org/mcp-pg` (401 sem token). Em uso pelo **conector do chat do Claude** (endereço secreto) desde 07/12. Claude Code: ver "Cuidado — IPs da Anthropic" abaixo.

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

## Bloqueio de IP + aviso no Telegram + país (MCP v1.3.0 / dashboard v197.55, aprovado pelo usuário 07/12/2026)

- **Bloqueio** (`src/bloqueio.js`): `MCP_BLOCK_FAILS` (10) tokens errados dentro de `MCP_BLOCK_WINDOW_MIN` (15 min) → IP bloqueado por `MCP_BLOCK_MIN` (1440 = 24 h), resposta 429. Gravado em `/var/lib/mcp-postgres/bloqueios.json` (systemd `StateDirectory`) — **restart não desbloqueia**. Desbloquear: apagar o arquivo + restart. Vale para os dois caminhos (cabeçalho e endereço secreto).
- **Faixa liberada** (pedido do usuário, 07/12): `MCP_BLOCK_ALLOW` (padrão `160.79.106.0/24`, servidores da Anthropic — conector do chat e Claude Code na nuvem) → token errado é registrado mas **nunca bloqueia**; na Saúde do Sistema o IP ganha o selo verde "liberado" (em vez de "só recusas"). Risco aceito: força bruta vinda dessa faixa não é bloqueada — o token de 64 hex torna isso inviável na prática.
- **Aviso no Telegram**: o **worker do dashboard** (`health.checkMcpBloqueios`, a cada 1 min) lê `bloqueados` do `/acessos` e manda **1 aviso por bloqueio** (Redis `SET NX` `mcp:bloqueio:avisado:<ip>:<bloqueado_em>`, 26 h) pelo tópico `tg_saude` com `tgNotifyForce` (avisa mesmo no silêncio noturno). Texto em `server/src/mcpAlerta.js` (testado): IP, país, tentativas, programa, até quando, como desbloquear. O MCP não guarda token do Telegram.
- **País do IP** (`src/geo.js`): base **local** DB-IP Lite (`@ip-location-db/dbip-country-mmdb`, CC BY 4.0 — atribuição no rodapé do card) lida com `maxmind`; nenhum IP sai para serviço externo. IP privado = "rede local". Atualizar a base = subir a versão do pacote. Aparece nas 2 tabelas e na faixa de bloqueio.
- **Cuidado — IPs da Anthropic**: o conector do chat e as sessões do Claude Code na nuvem saem da mesma faixa (`160.79.106.x`). Por isso o `ml-postgres` foi **retirado do `.mcp.json`** (sessões sem o Network secret erravam o token e poderiam bloquear o próprio conector por 24 h). Para usar no Claude Code: cadastrar o Network secret antes e então adicionar o servidor.

## Saúde do Sistema + monitoramento de acesso (v197.54 do dashboard / MCP v1.1.0, pedidos do usuário 07/12)

- MCP expõe só em `127.0.0.1` (o nginx publica apenas `= /mcp-pg`): `GET /health` (status, uptime, chamadas, erros, tokens recusados, escrita ligada) e `GET /acessos` (últimas 100 de até 300 chamadas guardadas **em memória** — zera no restart; origens das últimas 24 h por IP + programa (`user-agent`); IPs bloqueados). Cada evento: hora, IP, programa, ferramenta, ok/erro, ms, linhas, erro e só os **160 primeiros caracteres** do SQL — nunca o resultado.
- Dashboard: `health.js → mcpHealth()` busca os dois (2 s) e põe em `/api/sistema/saude → mcp`; `saude-sistema.html` mostra a seção "MCP · Claude Code ↔ banco" (4 cards) e o card "MCP — monitoramento de acesso" (faixa vermelha por IP bloqueado; tabela "Quem acessou nas últimas 24 h" com selo **desconhecido** para origem só com token recusado; "Últimos acessos" 30 + "Ver todos"; correções destacadas em âmbar).
- Histórico completo continua na auditoria em arquivo (`/var/log/mcp-postgres/audit.log`).

## Arquivos

`src/server.js` (HTTP, token, bloqueio por IP, `/health`) · `src/config.js` (env) · `src/sqlGuard.js` (validação) · `src/db.js` (pools, READ ONLY, cursor) · `src/audit.js` · `src/tools/*.js` · `sql/00–03` · `deploy/` (systemd, nginx, logrotate, `instalar.sh`, `env.example`) · `test/` (`npm test` + `integracao.manual.js`).

## Pendente

- Usuário cadastrar o token: Network secret no ambiente da nuvem e `MCP_PG_TOKEN` no Windows; testar numa sessão nova.

## v1.4.0 — anúncios com problema e erros anotados (08/12/2026)

**Ferramentas novas** (`src/tools/anuncios.js`):
- `anuncios_com_problema`: lê a função `relatorio_anuncios` do dashboard (migrate-v149), a mesma conta da tela Devoluções → Provas / Recuperação → Anúncios.
- `anuncio_feedbacks`: lista os erros anotados.

**Escrita**: `anuncio_feedbacks` entrou nas tabelas de correção, então o Claude registra um erro com `db_write_preview` → aprovação → `db_write_apply`. Para valer na VPS:
1. Rodar `02-permissoes.sql` com `tabelas_escrita='items,sku_costs,shopee_item_cost,orders,tasks,anuncio_feedbacks'`. Isso também dá SELECT na tabela e na visão novas.
2. Atualizar `MCP_WRITE_TABLES` no `/etc/mcp-postgres/env`.
3. Rodar `instalar.sh`.

**Execução da função**: `relatorio_anuncios` é SECURITY INVOKER. O role `claude_readonly` só lê as tabelas que já tem SELECT, e EXECUTE vem de PUBLIC (padrão do Postgres).
