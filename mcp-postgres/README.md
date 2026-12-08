# mcp-postgres — o Claude Code consultando (e corrigindo, com aprovação) o banco do ML Dashboard

Servidor **MCP** próprio (SDK oficial, transporte **Streamable HTTP**) que dá ao Claude Code acesso ao PostgreSQL
`ml_dashboard` da VPS — **sem mexer no backend** (`/opt/ml-dashboard-novo`), com serviço, usuário e dependências próprios.

```
Claude Code (Windows ou claude.ai/code) ──HTTPS + token──► nginx /mcp-pg ──► 127.0.0.1:8765 (mcp-postgres, usuário mcp)
                                                                              ├─ claude_readonly → SELECT (somente leitura)
                                                                              └─ claude_writer   → UPDATE/INSERT só em tabelas liberadas
Alternativa sem internet: túnel SSH  ssh -N -L 8765:127.0.0.1:8765 usuario@IP  → http://127.0.0.1:8765/mcp
```

## Ferramentas (19)

| Grupo | Ferramentas |
|---|---|
| Banco | `db_health`, `db_list_schemas`, `db_list_tables`, `db_describe_table`, `db_list_indexes`, `db_foreign_keys` |
| Consultas | `db_query_readonly` (SQL livre), `db_explain`, `db_table_stats` |
| Vendas | `sales_summary`, `sales_by_product`, `orders_analysis`, `accounts_summary` |
| Estoque | `inventory_status`, `inventory_by_account` |
| Performance | `marketplace_performance`, `advertising_performance` |
| Correções | `db_write_preview` (testa e desfaz) → aprovação no chat → `db_write_apply` (grava) |

## Segurança (3 travas independentes)

1. **Banco** (a que manda): `claude_readonly` só SELECT, transação nasce READ ONLY, `statement_timeout` 15 s, máx. 5 conexões;
   sem acesso a `staff_users`, `app_config`, `push_subscriptions`, `vw_ml_stores` e às colunas de token de `stores`,
   `print_stations`, `video_links`. `claude_writer` = mesmo SELECT + UPDATE/INSERT só nas tabelas de `tabelas_escrita`, máx. 2 conexões. Ninguém tem DELETE/TRUNCATE/DDL.
2. **Validação do SQL** com o parser do próprio PostgreSQL (`libpg-query`): 1 instrução só; leitura = SELECT/WITH/EXPLAIN;
   bloqueia SELECT INTO, FOR UPDATE, CTE que altera dado, funções perigosas (`set_config`, `pg_sleep`, `pg_read_*`, `dblink`, `lo_*`, `query_to_xml`…).
   Correção = 1 UPDATE com WHERE ou INSERT … VALUES, sem FROM/WITH/RETURNING, máx. 50 linhas, código de confirmação assinado (HMAC, vence em 10 min, preso ao SQL e ao nº de linhas).
3. **Execução**: transação READ ONLY + timeout + cursor (máx. 500 linhas); token obrigatório (comparação em tempo constante);
   10 tokens errados em 15 min → IP bloqueado 15 min; só escuta em 127.0.0.1; roda como `mcp` (não root) com systemd endurecido.

**Auditoria**: `/var/log/mcp-postgres/audit.log` (1 JSON por linha: hora, IP, ferramenta, SQL, linhas, tempo, erro). Resultado de consulta
**não** é gravado; nas correções o **antes e depois** das linhas é gravado (para poder desfazer). Rotação semanal, 26 semanas.

## Instalação (VPS Ubuntu 22.04, uma vez)

```bash
cd /opt/ml-dashboard-novo && git pull
cd mcp-postgres/sql
# 1) conferir a estrutura (SÓ LEITURA)
sudo -u postgres psql -d ml_dashboard -f 00-conferir-estrutura.sql
# 2) usuários do banco (as SENHAS o instalar.sh gera sozinho no passo 4 — nunca aparecem na tela)
sudo -u postgres psql -d ml_dashboard -v ON_ERROR_STOP=1 -f 01-usuarios.sql
# 3) permissões (a conferência no fim tem que voltar 0 linhas)
sudo -u postgres psql -d ml_dashboard -v ON_ERROR_STOP=1 -v tabelas_escrita='items,sku_costs,shopee_item_cost,orders,tasks,anuncio_feedbacks' -f 02-permissoes.sql
# 4) serviço
sudo bash /opt/ml-dashboard-novo/mcp-postgres/deploy/instalar.sh   # cria usuário mcp, env com token/senhas, systemd; já sobe
curl -s http://127.0.0.1:8765/health
# 5) nginx (HTTPS pela internet): backup + insere o bloco no server{} do 443 + nginx -t; se falhar, devolve o original
sudo bash /opt/mcp-postgres/deploy/instalar-nginx.sh      # no fim mostra "HTTP 401" (sem token = recusado)
```

## Conectar o Claude Code

Token: `sudo grep MCP_TOKEN /etc/mcp-postgres/env` (não cole no chat). O `ml-postgres` **não** fica no `.mcp.json` do repositório:
sessão sem o token erraria a senha a partir dos mesmos IPs do conector do chat (160.79.106.x) e poderia bloqueá-lo por 24 h.

**claude.ai/code (nuvem)**: 1º menu do ambiente no título da sessão → Edit → **Network secrets** → host `multimixvendas.duckdns.org`,
cabeçalho `Authorization`, valor `Bearer <token>`; só depois adicione o servidor (`.mcp.json` com `"type":"http"` e a URL `/mcp-pg`).

**Windows (PowerShell)** — sem túnel:
```powershell
setx MCP_PG_TOKEN "COLE_O_TOKEN_AQUI"      # feche e abra o terminal depois
# fora deste repositório (qualquer pasta):
claude mcp add --transport http --scope user ml-postgres https://multimixvendas.duckdns.org/mcp-pg --header "Authorization: Bearer $env:MCP_PG_TOKEN"
claude mcp list
```
**Chat normal do Claude (claude.ai / app do celular)** — conector personalizado com **endereço secreto** (o chat não manda cabeçalho):
```bash
# na VPS — copie o endereço e NÃO cole a saída no chat
echo "https://multimixvendas.duckdns.org/mcp-pg/$(sudo grep '^MCP_URL_TOKEN=' /etc/mcp-postgres/env | cut -d= -f2)"
```
claude.ai → Configurações → Conectores → **Adicionar conector personalizado** → nome `ML Postgres`, URL = o endereço acima, sem OAuth.
Depois, em cada conversa, ligue o conector no botão de ferramentas. O endereço É a senha: se vazar, troque o `MCP_URL_TOKEN`
(`openssl rand -hex 32`) no env → `sudo systemctl restart mcp-postgres` → edite a URL do conector. O nginx grava `/mcp-pg/***` no log, nunca o segredo.

Pelo túnel SSH (nada pela internet): deixe aberto `ssh -N -L 8765:127.0.0.1:8765 usuario@IP` e use `http://127.0.0.1:8765/mcp` no lugar da URL.
Abrir a URL no navegador mostra `"método não permitido"` — normal (o MCP só aceita POST do Claude Code).

## Operação

```bash
sudo systemctl status mcp-postgres          # está rodando?
sudo systemctl stop mcp-postgres            # parar
sudo systemctl start mcp-postgres           # iniciar
sudo systemctl restart mcp-postgres         # reiniciar (depois de mudar /etc/mcp-postgres/env)
journalctl -u mcp-postgres -f               # log ao vivo
journalctl -u mcp-postgres --since "1 hour ago"
sudo tail -f /var/log/mcp-postgres/audit.log                     # auditoria ao vivo
sudo grep '"ok":false' /var/log/mcp-postgres/audit.log | tail    # erros/recusas
sudo grep correcao_gravada /var/log/mcp-postgres/audit.log       # correções gravadas (com antes/depois)
curl -s http://127.0.0.1:8765/health        # status (sem dados)
```

## Manutenção

| Situação | O que fazer |
|---|---|
| Atualizar o código | `cd /opt/ml-dashboard-novo && git pull && sudo bash mcp-postgres/deploy/instalar.sh` |
| Backend criou **tabela nova** | Ela fica invisível de propósito. Se não tiver segredo: rodar de novo o `02-permissoes.sql` (mesmo comando). Se tiver: incluir a tabela/coluna nas listas do `02` antes |
| Liberar outra tabela para correção | Rodar o `02` com a nova lista em `tabelas_escrita` **e** atualizar `MCP_WRITE_TABLES` no env → restart |
| Desligar as correções | `MCP_WRITE_ENABLED=0` no env → restart (as 2 ferramentas somem) |
| Trocar o token (vazou/rotina) | `openssl rand -hex 32` → `MCP_TOKEN` no env → restart → atualizar no Claude Code (`claude mcp remove ml-postgres` + add) |
| Trocar senha do banco | No env, troque o valor de `PGPASSWORD_READ`/`PGPASSWORD_WRITE` por `troque` e rode o `instalar.sh` de novo (gera, aplica e grava) |
| IP bloqueado (10 tokens errados → 24 h, aviso no Telegram) | Ver na Saúde do Sistema. Desbloquear: `sudo rm /var/lib/mcp-postgres/bloqueios.json && sudo systemctl restart mcp-postgres` |
| Bloquear tudo na hora | `sudo systemctl stop mcp-postgres` (e `ALTER ROLE claude_readonly NOLOGIN; ALTER ROLE claude_writer NOLOGIN;`) |
| Desfazer uma correção | Pegue o `antes` da linha `correcao_gravada` na auditoria e faça outra correção (preview → aprovar → apply) com os valores antigos |
| Ver quem está conectado | `sudo -u postgres psql -d ml_dashboard -c "select usename, state, query_start from pg_stat_activity where usename like 'claude_%'"` |
| Remover tudo | `sudo systemctl disable --now mcp-postgres`; apagar `/opt/mcp-postgres`, `/etc/mcp-postgres`, o bloco do nginx; `DROP OWNED BY claude_readonly, claude_writer; DROP ROLE claude_readonly, claude_writer;` |

## Desenvolvimento

`npm test` (validação do SQL, código de confirmação, filtros) · teste ponta a ponta com servidor rodando:
`MCP_URL=http://127.0.0.1:8765/mcp MCP_TOKEN=… node test/integracao.manual.js [--escrita "UPDATE …" [--aplicar]]`.
Documentação técnica (decisões, tabelas usadas): `.claude/mcp-postgres.md`.
