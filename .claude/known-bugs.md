# Bugs Conhecidos / Gaps

> Escopo: defeitos e inconsistências reais identificados no código atual — não é uma lista de features faltando (isso é `roadmap.md`/`todo.md`) nem de decisões deliberadas documentadas (isso é `decisions.md`). Cada item aqui deve apontar arquivo/linha e o sintoma esperado. **Ao corrigir um item, mova-o para `decisions.md` (se a correção envolveu uma escolha de design) e remova daqui.**

## RLS desligada em várias tabelas do Supabase Financeiro — exposição real, não corrigida aqui

O advisor do Supabase (projeto "Sistema de Gestão Financeira E-commerce", `xsnqzhcgxdbzdwwjdidx`) aponta **Row Level Security desligada** em 15 tabelas, incluindo `sales_entries` e a nova `sales_entries_detail` (v115.2, criada nesta tarefa já seguindo o mesmo padrão das demais — não uma regressão nova, só não corrige o que já existia): `sales_entries`, `sales_entries_detail`, `monthly_goals`, `cash_flow_recurring`, `viabilidade_produtos`, `users`, `user_permissions`, `access_logs`, `cartoes`, `parcelas_cartao`, `ecom_conversion`, `fatura_pagamentos`, `password_reset_tokens`, `parcela_tags`, `contas_bancarias`, `conta_empresas`. Com RLS desligada, qualquer chave anon/publishable desse projeto Supabase lê e escreve **todas** as linhas dessas tabelas — hoje isso é mitigado só porque a chave usada pelo backend é a `service_role` guardada em `SUPABASE_FIN_KEY` (nunca exposta ao frontend) e porque o `WRITE_ALLOW` de `supabaseFin.js` restringe quais tabelas o backend aceita gravar — mas não impede leitura/escrita direta no Supabase por quem tiver qualquer chave do projeto. **Correção esperada**: ligar RLS + políticas adequadas nessas 15 tabelas (SQL de `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` já levantado pelo advisor) — não fazer sem definir as políticas primeiro, senão bloqueia todo acesso. Fora do escopo desta tarefa (import Metrizap no Financeiro); decisão de quando/como endereçar fica com o usuário.

## Topbar em resoluções médias (1024px) ainda estoura — gap residual não corrigido

O breakpoint intermediário do switcher de marketplace/módulo (`@media max-width:1850px`, ver `decisions.md`) resolve de ~1280px até 1920px+, mas telas de **1024px de largura ou menos** ainda estouram (~196px medido) — nessa faixa, mesmo com os dois switchers em modo ícone-só, o resto do `.topbar-right` (seletor de loja "Todas as lojas", texto de status "conectando"/"ao vivo", sino, mudo, refresh, sair) já não cabe. Não corrigido porque exigiria uma 3ª camada de compactação (esconder texto do seletor de loja, texto de status etc.) — mais invasivo, e 1024px é uma largura de tela pouco provável pra uma estação de trabalho de embalagem/desktop hoje. **Correção esperada, se algum dia necessário**: novo `@media` abaixo de ~1100px escondendo `#storeNameDisplay`/texto de `#wsStatus`, mantendo só ícones/avatar.

## `GET /items/:item_id/promotion` (routes/api.js, seção 6) nunca de fato lê `seller-promotions/users/:id/promotions`

Descoberto testando "Adicionar Promoções" (v108) ao vivo em produção: o path usado nessa seção da rota (`/seller-promotions/${uid}/promotions?status=started...` e `/seller-promotions/${promo.id}/items...`) **não existe** na API real — o ML responde 404 estruturado (`"Resource .../promotions not found"`). Como esse trecho está dentro de um `try { } catch {}` mudo, o erro nunca aparecia — a rota "funciona" porque tem 5 outras fontes redundantes (sale_price, item.promotions, deal_ids, `/items/:id/promotions`) cobrindo a maioria dos casos reais, então ninguém notou que essa fonte específica sempre falhava silenciosamente. Path correto confirmado ao vivo: `/seller-promotions/users/:id?app_version=v2` (sem `/promotions`) e `/seller-promotions/promotions/:promotionId/items` (com `promotions` no meio) — já corrigidos em `mlClient.listSellerPromotions`/`getPromotionItems` (usados pela aba nova). **Não corrigido nesta tarefa**: a seção 6 de `GET /items/:item_id/promotion` continua com o path antigo (baixo risco — é só uma fonte a mais que já falhava sempre, sem afetar o resultado final). Corrigir se algum dia essa fonte fizer falta.

## Escrita de "Adicionar Promoções" (v108) não testada ao vivo

`mlClient.addPromotionItem`/`removePromotionItem` (aderir/sair de campanha, `POST`/`DELETE /seller-promotions/items/:itemId`) foram implementados seguindo o contrato documentado da Seller Promotions API do ML, mas **ainda não foram testados contra a API real** — a leitura (`listSellerPromotions`/`getPromotionItems`) já teve o path corrigido ao vivo (ver item acima), mas o path de escrita não foi validado do mesmo jeito. **Correção esperada**: testar aderir/sair com 1 item de baixo risco numa loja real e confirmar o formato exato de query/body que o ML aceita; ajustar `mlClient.js` se divergir.

## Nota fiscal da aba Auditoria (v111) — endpoint não testado ao vivo

`mlClient.getInvoicesByOrder` (`GET /orders/:id/invoices`, usado pelo job `syncInvoiceStatus`) segue o path documentado da API fiscal do ML pra Nota Fiscal Eletrônica associada a um pedido, mas **não foi possível confirmar ao vivo** neste ambiente (sem token real). Dado o histórico recente com `seller-promotions` (path errado só descoberto testando em produção, ver item acima), é bem possível que o path real seja outro. **Correção esperada**: rodar `redis-cli PUBLISH worker:cmd '{"cmd":"sync-invoice-status"}'` em produção, olhar o log (`[sync-invoice-status] erro order=...`) — se vier erro estruturado do ML (não um 404 "not found" reconhecido), ajustar o path em `mlClient.js`. O job é seguro de testar: só lê, nunca escreve na conta do ML, e erro em qualquer pedido não trava os demais.

## Horário de corte da Expedição (v112) — endpoint não testado ao vivo

`mlClient.getShipmentSla` (`GET /shipments/:id/sla`, job `syncShipmentSla`) segue o path documentado da API de SLA de despacho do ML, mas **não foi possível confirmar ao vivo** neste ambiente (sem token real) — nem o path, nem o formato exato do campo de data na resposta (`data?.expected_date?.date || data?.expected_date || data?.date`, tentativa defensiva com 3 formatos possíveis). **Correção esperada**: rodar `redis-cli PUBLISH worker:cmd '{"cmd":"sync-shipment-sla"}'` em produção, olhar o log (`[sync-shipment-sla] erro order=...`) e a coluna `orders.sla_cutoff` depois — se vier sempre `NULL` mesmo sem erro no log, o campo da resposta tem outro nome; ajustar em `worker.js`. Só leitura, seguro de testar.

## 2. Tópico WebSocket `kpis_updated` documentado mas nunca publicado

`js/websocket.js` e o `CLAUDE.md` original citam `kpis_updated` como tópico emitido pelo backend, e `dashboard.js` está inscrito nele. Nenhum handler em `worker.js` publica esse tópico hoje — o dashboard na prática se atualiza via `order_updated`/`stock_alert` e um polling de 60s (`setInterval` em `dashboard.js`). Não é um bug funcional grave (o polling cobre a lacuna), mas é documentação/código morto — ver `websocket.md`.

## 3. `PATCH /api/custos/:sku` assume `sku === items.ml_id`

Documentado em `finance.md`: o endpoint grava o custo tanto em `sku_costs.cost` quanto em `items.cost WHERE ml_id = :sku`. Como `items` não tem coluna `sku` própria, isso só atualiza o item certo se o valor usado como "SKU" no frontend for, na prática, o `ml_id` do anúncio. Se o usuário informar um SKU interno diferente do `ml_id`, `sku_costs` é atualizado corretamente mas `items.cost` daquele produto **não** é.

## 5. `GET /api/vendas/diarias` usa margem estimada, não real

Não é bug de execução, mas risco de uso incorreto: essa rota retorna `liquido`/`taxas` calculados por uma constante fixa (88%/12% do bruto), diferente da fórmula real de margem usada em `vendas/detalhado` e `vendas/hoje` (`finance.md`). Se uma página nova passar a exibir esse `liquido` como "lucro real", vai divergir dos outros dashboards. Nenhuma página hoje expõe esse campo com destaque (é usado só internamente), mas fica registrado como armadilha para quem for construir algo novo em cima dele.

## 6. Cache `kpis:{storeId}` invalidado mas nunca escrito/lido

`handleOrder` (worker) chama `redis.del(\`kpis:${storeId}\`)` a cada pedido processado, mas nenhuma rota em `routes/api.js` usa essa chave (`cached('kpis:{storeId}', ...)`) hoje — só `kpis:summary` existe de fato. Código morto de invalidação, sem efeito prático, mas indica uma feature de "KPIs por loja com cache" que foi removida ou nunca terminada.

## 7. `var(--text-primary)` e `var(--text)` — variáveis CSS que não existem

Mesma classe de bug do `var(--card-bg)` (já corrigido em todo o projeto — ver `decisions.md`), mas para as variáveis de cor de texto. `css/style.css` só define `--text-main`/`--text-muted` no `:root`; `--text-primary` e `--text` nunca existiram. Como `color: var(--indefinida)` cai no valor herdado (geralmente já um texto claro, por herança do `body`), o efeito visual é bem mais discreto que o do `--card-bg` (que sumia o fundo inteiro) — por isso não foi corrigido junto, para não misturar um sweep silencioso com o que foi pedido/aprovado nesta tarefa.

**Arquivos afetados**: `var(--text-primary)` em `anuncios.html`, `vendas-por-loja.html`, `devolucoes.html`, `produtos.html`, `lojas.html`, `vendas.html`, `monitor.html`, `anuncios-problema.html`, `mcp.html`, `vendas-turbo.html`, `performance.html`, `schedule.html`, `css/style.css` (`.store-switcher-btn`), `js/dashboard.js` (gerado dinamicamente). `var(--text)` em `diasemana.html`, `reposicao.html`, `curvaABC.html`, `performance.html`, `schedule.html`.

**Correção esperada**: trocar ambos por `var(--text-main)` nesses arquivos, mesmo padrão da correção já aplicada para `--card-bg` → `--bg-card`.

## 8. `returns` não tem chave de dedup — "Importar histórico ML" duplica a cada execução

`INSERT INTO returns (...) ON CONFLICT DO NOTHING` (`worker.js`: `handlePostPurchase`, `syncReturns`) não tem nenhum `UNIQUE`/constraint alvo pra realmente conflitar — a claúsula `ON CONFLICT DO NOTHING` sem alvo só previne violação de constraint existente, e como não existe nenhuma em `returns`, toda chamada de "Importar histórico ML" (botão em `pages/devolucoes.html`) insere linhas novas por cima das já existentes em vez de atualizar, mesmo pra devoluções já importadas antes. O `claim.id` original do ML (que seria a chave natural de dedup) também não é persistido em nenhuma coluna hoje.

**Correção esperada**: adicionar coluna `claim_id BIGINT` em `returns` (migration nova), preenchida a partir de `claim.id` nos 3 pontos que já chamam `ml.getClaim()`, com `UNIQUE(store_id, claim_id)` e `ON CONFLICT (store_id, claim_id) DO UPDATE SET ...` (upsert de verdade, não `DO NOTHING`) — mesmo padrão já usado em `packing_videos`/`orders` pra idempotência.

## 11. Shopee polling retorna HTTP 403 — credenciais não configuradas em produção

`ShopeePollingEventSource.discoverEvents()` chama `client.listRecentOrders()` que faz uma requisição GET assinada `/api/v2/order/get_order_list`. A assinatura HMAC depende de `partner_id`, `partner_key` (credenciais da app) e `access_token`/`shop_id` (por loja). Quando `SHOPEE_PARTNER_ID` ou `SHOPEE_PARTNER_KEY` estão vazios em `server/.env`, a assinatura é calculada com strings vazias, causando HTTP 403 em todos os endpoints da Shopee.

**Síntoma**: logs mostram `[shopee-polling] (Shopee UNIFULL) listRecentOrders falhou: Shopee /api/v2/order/get_order_list -> HTTP 403` para qualquer chamada ao polling.

**Raiz**: `server/.env` em produção tem `SHOPEE_PARTNER_ID=` e `SHOPEE_PARTNER_KEY=` vazios, e `SHOPEE_ENV=sandbox` (deveria ser `production`). Conforme `.claude/shopee.md`, o app `financeecom` foi aprovado para produção com partner ID `2039090`; esses valores precisam ser configurados.

**Correção necessária** (ação do usuário, não código):
1. No servidor de produção, abrir `server/.env`
2. Configurar (valores do console Shopee Open Platform):
   - `SHOPEE_PARTNER_ID=2039090`
   - `SHOPEE_PARTNER_KEY=<chave live da API — nunca compartilhe>`
   - `SHOPEE_ENV=production`
   - `SHOPEE_REDIRECT_URI=https://multimixvendas.duckdns.org/auth/shopee/callback`
3. Salvar `.env` e reiniciar o servidor Node + worker
4. Verificar configuração acessando `https://multimixvendas.duckdns.org/auth/shopee/config` (diagnóstico)
5. Executar `node server/test-shopee-config.js` (script de diagnóstico local) pra confirmar

Depois que as credenciais forem configuradas, o polling retomará e sincronizará automaticamente os pedidos Shopee.

## 12. `items.ml_id` é PK simples — 2 lojas com o MESMO `item_id` colidiriam

`items` tem `PRIMARY KEY (ml_id)` porque `ml_id` é referenciado por FK em `item_seo_score` e `catalog_competition` (mudar a PK para composta exigiria tornar essas FKs compostas — refactor grande, adiado). A sincronização de catálogo Shopee usa `ON CONFLICT (ml_id, store_id)` (índice `items_ml_store_unique`, v45) para deduplicar por loja, mas se **duas lojas Shopee diferentes** tivessem o **mesmo `item_id`**, o `INSERT` da 2ª loja violaria `items_pkey (ml_id)` **antes** do `ON CONFLICT` agir — e o item da 2ª loja não entraria.

**Por que não é um problema real hoje**: o `item_id` da Shopee é único por listagem no nível da plataforma (cada anúncio recebe um id global distinto), então duas lojas nunca compartilham o mesmo `item_id`. IDs ML (`MLB…`) e Shopee (numérico) também nunca colidem. O caso só aparece em teste sintético forçando o mesmo id nas duas lojas.

**Correção esperada (se algum dia necessário)**: migrar `items` para `PRIMARY KEY (ml_id, store_id)` e converter as FKs de `item_seo_score`/`catalog_competition` para compostas, ou desacoplar essas tabelas de `items` via id surrogate.

## `js/db.js` `_post`/`_patch`/`_delete` engolem o erro do servidor em `null`

`_post` (e irmãos) fazem `catch { return null }`, então uma rota que responde 4xx/5xx
com `{error: "..."}` chega no frontend como `null` — a mensagem some. Páginas que
fazem `const res = await DB.xxx(); if (res?.error) toast(res.error); ... res.campo`
falham **caladas** (e ainda estouram `TypeError` ao ler `res.campo` de null), dando a
impressão de que "nada acontece". Corrigido pontualmente no botão Analisar da Análise
de Produtos (fetch direto pra ler a mensagem do servidor). **Correção definitiva
pendente**: `_post` retornar `{error}` em vez de `null` (ou relançar), e auditar as
páginas que dependem do retorno.

## ML bloqueia leitura de item de concorrente via API (403 access_denied)

`GET /items/{MLB}` de um anúncio que NÃO é do vendedor autenticado devolve
`403 access_denied` para este app (mesmo motivo do `/sites/MLB/search` — o app não
tem escopo de leitura pública ampla). Isso limita o monitoramento automático de
concorrentes (Análise de Produtos): o job diário e o botão "Puxar dados do ML"
funcionam só para itens acessíveis (próprios/catálogo). **Mitigação implementada**:
o `fetchItem` tenta o multiget (`/items?ids=`) como fallback, e o histórico de preço
do card é alimentado pela **extensão** (que lê a página renderizada e funciona) via
`monitor.recordSnapshot` a cada coleta. **Correção real** dependeria de escopo/app com
acesso público liberado pelo ML — fora do nosso controle.

## RESOLVIDO (v67) — coleta da extensão dava 500 "column descricao does not exist"

Sintoma: `POST /extension/anuncio` respondia 500 e nenhum concorrente era salvo. Log:
`[extension] POST anuncio column "descricao" of relation "analise_product_ads" does not exist`.
Causa: **drift de schema** — o banco de produção estava sem colunas que o `upsertAd`
(`analise/ads.js`) grava (descricao, highlights, comentarios_auto, vendas_*/preco_medio_*,
etc.), porque migrations históricas não foram aplicadas nessa instância. Correção: migration
**v67** reaplica TODAS as colunas de `analise_product_ads` com `ADD COLUMN IF NOT EXISTS`
(idempotente), alinhando com o `CREATE TABLE` de `schema.sql`. Lição: quando `upsertAd`/`mapAd`
ganham coluna nova, garantir a migration `ADD COLUMN IF NOT EXISTS` correspondente registrada
em `migrate.js` (ver a regra do CLAUDE.md sobre migrations).

## RESOLVIDO (v80) — `migrate-v78.sql` era SQL inválido e nunca foi aplicada

O arquivo foi escrito na **notação abreviada da documentação**, não em SQL real:

```sql
CREATE TABLE IF NOT EXISTS ranking_return_issues (
  id SERIAL PK,                                        -- PK não é SQL válido
  ranking_ad_id INT NOT NULL FK ranking_ads ON DELETE CASCADE,  -- FK idem
```

Confirmado rodando o schema completo num Postgres 16 limpo: `ERROR: syntax error at or near "PK"`. É o mesmo erro que aparece em produção a cada `npm run migrate`.

Consequência: como `db/migrate.js` manda o arquivo inteiro num único `pool.query` (um só batch, erro de parse rejeita tudo), **nada** da v78 foi aplicado — nem a tabela `ranking_return_issues`, nem a coluna `ranking_ads.nivel` (documentada em `database.md` como existente). Nada quebra na tela hoje porque o `nivel` mostrado no card é calculado em JS na rota (`1 + floor(sales_count/10)`) e a tabela `ranking_return_issues` não é usada por nenhum código; `devolucoes_count` está fixo em `0` na rota.

**Corrigido na v80:** o arquivo foi reescrito com `ALTER TABLE ranking_ads ADD COLUMN IF NOT EXISTS nivel INT DEFAULT 1;`. A tabela `ranking_return_issues` foi **removida** do arquivo de propósito — nenhum código a usava, então criá-la seria schema morto (se um dia for necessária, entra em migration nova). Validado rodando `db/migrate.js` duas vezes contra um Postgres 16 limpo: 76 arquivos, 0 erros nas duas execuções, com a coluna `nivel` existindo ao final.

## RESOLVIDO (v80) — `migrate-v77.sql` não era idempotente

`ALTER TABLE ranking_ads ADD COLUMN monitoramento_started_at ...` sem `IF NOT EXISTS` → toda reexecução logava `ERROR: column already exists`, poluindo o log de deploy e mascarando erros reais. **Corrigido na v80** (`ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`), como nas demais migrations.

## Card de RANQUEADO mostra "Devoluções" sempre 0

`GET /api/ranking/ads` trazia `(SELECT COUNT(*) FROM returns ret WHERE ret.item_id = r.ml_id)`, mas `returns` **não tem** a coluna `item_id`: a rota inteira respondia 500 e todos os cards sumiam da tela. Corrigido trocando a subquery por `0 AS devolucoes_count` — a página voltou, mas o número é **decorativo**.

Para valer, precisa de um caminho real devolução → anúncio: `returns` guarda a reclamação/pedido, então o casamento teria de passar por `orders` (pedido → item → `ml_id`) ou por uma coluna nova preenchida no handler `post_purchase`. Enquanto isso não existir, não exibir número diferente de 0 nem prometer o dado na doc.

## `conta_empresas` — divergência de nomes de coluna entre a doc e o código

`financeiro-clone-guide.md` documenta a tabela como `conta_bancaria_id` + `empresa`. O código que roda em produção (`pages/financeiro-boletos.html`, filtro do modal de pagamento) lê `ce.conta_id` + `ce.empresa_nome`. Os dois não podem estar certos.

Como o ambiente de dev **não tem egress pro Supabase**, não dá pra confirmar qual é o real sem estar em produção. A gestão de contas do Fluxo de Caixa (v80) foi escrita **tolerante aos dois**: lê qualquer um dos nomes e, ao gravar, tenta primeiro o formato das linhas que já existem, caindo no outro se o PostgREST recusar.

**Correção esperada:** abrir `pages/financeiro.html` (explorador de tabelas) em produção, ver a prévia real de `conta_empresas`, corrigir o guia e então simplificar o código pra um formato só. Enquanto isso, o filtro de contas por empresa em Boletos pode estar silenciosamente vazio (ele cai pra "todas as contas" quando não casa nenhuma, então não quebra a tela — só não filtra).

## Trava de recebível duplicado é só na tela (sem índice único no Supabase)

A regra "uma empresa entra uma única vez por dia" em Recebíveis (v80) é validada no navegador, sobre as linhas que a página já carregou. Cobre o uso normal, mas **não** é garantia de banco: duas abas abertas ao mesmo tempo, ou uma inserção feita por fora da tela (outro cliente, o ERP no Readdy, importação), passam sem checagem.

**Correção esperada:** criar no Supabase um índice único `create unique index on receivables (empresa, date)` — o mesmo caminho de migration via MCP já usado para as colunas novas de `expenses`. Antes de aplicar, limpar as duplicatas que já existirem (o índice falha se houver). Com ele no ar, a tela passa a receber o erro do PostgREST como segunda barreira e a mensagem amigável continua sendo a primeira.

## Excluir usuário (ou trocar a senha) não derruba a sessão já aberta

O `staff_session` é um JWT stateless com validade de **180 dias**: `requireStaffAuth` só confere a assinatura, nunca consulta `staff_users`. Consequência: excluir o usuário, trocar a senha dele ou rebaixar o papel **não expulsa quem já está logado** — o cookie continua valendo até expirar. A tela de usuários avisa isso na confirmação de exclusão.

Hoje, cortar o acesso na hora exige trocar `STAFF_JWT_SECRET` no `.env` e reiniciar o `ml-dashboard-novo` — o que **desloga todo mundo**, inclusive o admin.

**Correção esperada:** coluna `sessions_valid_from TIMESTAMPTZ` (ou `token_version INT`) em `staff_users`, carimbada em toda troca de senha/papel/exclusão, e conferida no `requireStaffAuth` contra um snapshot em memória revalidado a cada ~30s (uma query por meio minuto no processo inteiro, não por requisição — o gate está no caminho crítico de toda página e toda API, então não pode virar um SELECT por request).

## Views `SELECT *` (`vw_ml_orders`/`vw_ml_items`/`vw_ml_stores`) ficam desatualizadas até o PRÓXIMO `npm run migrate`

Descoberto ao adicionar `orders.tarifa_manual` (v84) e confirmado com um Postgres real: uma view `CREATE VIEW v AS SELECT * FROM t` tem o conjunto de colunas **congelado no momento do CREATE** — uma `ALTER TABLE t ADD COLUMN` depois **não propaga** pra view, mesmo sendo `SELECT *` (comportamento documentado do Postgres, não bug do Postgres). `schema.sql` (que define as 3 views ML-only via `CREATE OR REPLACE VIEW ... SELECT * FROM orders/items/stores`, v17) é o **1º arquivo** da lista em `migrate.js` — roda ANTES de qualquer `migrate-vNN.sql` no mesmo `npm run migrate`. Consequência: uma migration que adiciona coluna em `orders`/`items`/`stores` E é consumida no mesmo deploy via `vw_ml_orders`/`vw_ml_items`/`vw_ml_stores` quebra com `column o.<coluna> does not exist` até o **próximo** `npm run migrate` rodar (quando `schema.sql` recria a view já vendo a coluna, adicionada numa execução anterior).

**Como a v84 evitou isso**: a própria `migrate-v84.sql` recria `vw_ml_orders` (`CREATE OR REPLACE VIEW`) depois do `ALTER TABLE`, garantindo que a view já sai atualizada na MESMA execução — não depende de rodar `migrate.js` 2x. Padrão a repetir em qualquer migration futura que adicione coluna em `orders`/`items`/`stores` e precise dela na mesma tarefa via uma das 3 views.

**Risco retroativo não investigado**: colunas adicionadas em `orders`/`items`/`stores` por migrations ANTERIORES à v84 (ex.: `finance_synced`/`finance_sync_attempts`/`last_finance_sync_at`/`last_finance_sync_error`, v82, já lidas via `o.finance_synced` em `vendaMargem.js`) podem ter ficado invisíveis pra `vw_ml_orders` por 1 ciclo de deploy até o `npm run migrate` seguinte rodar de novo — se em produção o deploy do v82 rodou `migrate.js` só 1x e não houve um 2º `npm run migrate` depois, e nada acusou erro, é porque provavelmente já rodou de novo em algum deploy seguinte (o sintoma seria `/vendas/detalhado` retornando 500 até lá). Não foi confirmado se isso realmente aconteceu — só fica registrado o mecanismo, caso apareça um erro parecido no futuro com uma coluna nova.

**Correção estrutural pendente** (não feita agora — escopo maior, mexe no fluxo de deploy): mover a criação das 3 views `SELECT *` pro FIM da lista de `files` em `migrate.js` (depois de todas as `migrate-vNN.sql`), ou adicionar uma etapa final que sempre recria as 3 views. Isso eliminaria a necessidade de cada migration nova lembrar de recriar a view manualmente.

## `MODULES.financeiro.pages` só lista uma página — as `financeiro-*.html` não estão gateadas pelo backend

`restrictedModuleForPath` (`staffAuth.js`) faz **match exato** contra `pages: [...]`, não por prefixo (`(m.pages || []).includes(p)`). `MODULES.financeiro.pages` tem só `['/pages/financeiro.html']` — mas o módulo cresceu para várias telas (`financeiro-compras.html`, `financeiro-pedidos.html`, `financeiro-boletos.html`, etc.) que **nunca foram adicionadas ao array**. Consequência: um papel não-`admin` não vê esses links no switcher (o gate de UI em `applyModuleAuth`/`js/layout.js` cobre isso), mas se souber/adivinhar a URL, o backend **não bloqueia** — a página carrega normalmente pra qualquer papel logado.

Ao criar `pages/bi-vendas.html` nesta tarefa, o caminho foi adicionado corretamente em `MODULES.bi.pages` — não repetir o gap do Financeiro em telas novas do BI.

**Correção esperada:** ou trocar `pages: [...]` por um prefixo (`financeiro`/`financeiro-*.html` batendo por `startsWith`), ou completar o array do Financeiro com todas as páginas `financeiro-*.html` existentes hoje. A 1ª opção evita esquecer de novo a cada tela nova.

## Correção de "frete do comprador vazando pra tarifa" não confirmada contra produção

`CONCILIACAO_TARIFA_LATERAL` (`vendaMargem.js`) exclui da tarifa uma linha "Payment" da Conciliação quando ela bate exatamente com `orders.shipping_cost` E há mais de 1 linha pro mesmo pedido — corrige o caso reportado pelo usuário (MLB7037761594, tarifa mostrando R$9,83 em vez de R$4,83 reais, diferença batendo exato com o frete do comprador de R$5,00). A lógica foi validada num Postgres 16 local com dados **sintéticos** reproduzindo o cenário hipotetizado (ver `business-rules.md`), não contra a linha real de `mp_account_movements` do pedido reportado — sem acesso ao Postgres de produção nesta tarefa.

**Mitigação já no ar**: `orders.tarifa_manual` (v84) — botão ✏️ em `bi-vendas.html` pra corrigir a tarifa na mão, pedido explícito do usuário como fallback pra esta mesma incerteza. Se a heurística automática não pegar um caso, a analista não fica bloqueada — edita direto, sem precisar de deploy novo.

**Se depois de subir a tarifa de algum pedido continuar errada** (a correção não pegou): a causa real pode não ser "2ª linha Payment com o valor do frete em MP_FEE_AMOUNT" — pode ser um formato diferente (ex.: o frete do comprador embutido na MESMA linha que a comissão, sem uma 2ª linha separada; ou uma diferença de sinal/arredondamento que quebra a comparação `ABS(mp_fee_amount) = shipping_cost`). Nesse caso, abrir Conciliação Bancária → Extrato, buscar o `order_id` problemático, e olhar as linhas cruas de `mp_account_movements` (`description='Payment'`) pra ver a forma real — só depois ajustar a heurística.

**Se, ao contrário, alguma comissão real passar a ser zerada por engano** (falso positivo): a proteção só dispara com `COUNT(*) > 1` — investigar se existe algum padrão legítimo de 2+ linhas Payment pro mesmo pedido onde uma bate por coincidência com o `shipping_cost` (ex.: reembolso parcial, ajuste manual) — nesse caso a condição (3) (linha sem `shipping_fee_amount` próprio) pode precisar ficar mais restritiva.

## Flag "imposto Flex" não cobre TODOS os cálculos de imposto do sistema

A fórmula `imposto = total_amount × stores.imposto_pct/100` está duplicada em vários lugares além de `calcularMargemLinha` (`vendaMargem.js`, único módulo que hoje respeita a flag `imposto_flex_ativo` — ver `business-rules.md`): `GET /api/vendas/hoje`, `GET /api/vendas/hoje-vs-ontem`, `GET /api/pedidos/:id/detalhes`, os relatórios de `server/src/reports.js` (resumo diário/semanal, Telegram) e `GET /api/vendas/margem` (tela "Margem por loja" em `vendas.html`/`lojas.html`) calculam imposto **direto em SQL própria**, sem passar por `vendaMargem.js`.

Consequência: com a flag desligada (padrão), uma venda Flex mostra imposto=R$0 em "Resumo por Venda"/Inteligência de Margem, mas continua mostrando imposto cheio nessas outras telas — dois números de lucro diferentes pra mesma venda, dependendo de qual tela você está olhando. Perguntado explicitamente ao usuário se deveria estender a flag pra lá também; resposta foi **não, só onde foi pedido** — então isso é um gap conhecido e aceito, não um bug esquecido.

**Correção esperada, se/quando o usuário pedir:** os mesmos 2 padrões já resolvidos em `vendaMargem.js`/`routes/api.js` (`GET /vendas/detalhado`) servem de referência — (1) função JS: aceitar `impostoFlexAtivo` e zerar quando `shipping_type==='self_service'`; (2) SQL agregada: trocar `total_amount * imposto_pct/100` por um `CASE WHEN shipping_type='self_service' THEN 0 ELSE ... END` quando a flag estiver desligada. Extrair a expressão SQL pra uma função auxiliar (`imposto_pct` já é column-based, não precisa de mais nada) evitaria repetir esse CASE em cada arquivo.

## "Custo Fixo" existe em DOIS lugares do Financeiro, só um alimenta o DRE

`pages/financeiro-despesas.html` (tabela `expenses`, `type='fixed'`) e `pages/financeiro-boletos.html` (tabela `boletos_mensais`, `tipo='custo_fixo'`) têm um botão/segmento com o **mesmo rótulo "Custo Fixo"**, mas gravam em tabelas diferentes. `pages/financeiro-dre.html` lê **só** `expenses`/`sales_entries`/`expense_categories` (client-side, `expMonth()`/`monthMetrics()`) — um lançamento feito pela tela de Boletos nunca aparece no DRE, nem na Projeção de Caixa (que também lê `expenses` pra custo fixo/operacional do mês), mesmo com o tipo "certo" selecionado. Investigado depois do usuário reportar um lançamento de Vale Refeição (Custo Fixo) que sumiu no DRE — o cálculo do DRE em si (`monthMetrics()`) não filtra por `type`, então qualquer despesa com `month`/`year` corretos aparece independente de fixo/operacional; a causa mais provável é ter usado a tela errada (ou a competência/mês selecionado no lançamento não bater com o mês que o DRE está mostrando). Script de diagnóstico: `node server/scripts/verificarDespesa.js "<termo da descrição>"` — mostra em qual das duas tabelas o lançamento caiu.

**Correção esperada:** renomear um dos dois rótulos pra deixar claro o destino (ex.: Boletos vira "Custo Fixo (conta a pagar)" só pra controle de vencimento) OU, se fizer sentido pro negócio, uma "Custo Fixo" da tela de Boletos também gravar um espelho em `expenses` pra entrar no DRE automaticamente. Nenhuma das duas foi feita ainda — decisão de produto pendente do usuário.

## CORRIGIDO — `dotenv.config()` em `config/env.js` usava caminho relativo ao cwd, não ao arquivo

Descoberto rodando `server/scripts/verificarDespesa.js` (acima) de `/opt/ml-dashboard-novo` (raiz do repo): `env.financeiro.*` veio tudo `undefined`, mesmo com o `.env` de produção configurado — porque `dotenv.config()` sem `path` explícito resolve `.env` relativo a `process.cwd()`, e o `.env` real fica em `server/.env` (`.claude/deployment.md`), não na raiz. O fluxo normal (`systemd`/`npm start`, cwd sempre `server/`) nunca expôs isso; qualquer script standalone (`server/scripts/*.js`) rodado de outro diretório ficava com toda a configuração vazia, silenciosamente (dotenv não avisa se o arquivo não existe). **Corrigido**: `config/env.js` agora ancora o caminho em `__dirname` (`path.join(__dirname, '..', '..', '.env')`), resolve pra `server/.env` não importa de onde o comando for rodado.

## TikTok Shop: pedido `COMPLETED` pode ser "entregue" OU "reembolsado 100%" — hoje os dois viram 'paid'

A doc oficial (Order API overview) confirma que `COMPLETED` é alcançado por dois caminhos bem diferentes: o normal (`DELIVERED → COMPLETED`, entrega concluída) e um atalho (`AWAITING_COLLECTION`/`IN_TRANSIT → COMPLETED` quando o pedido é 100% reembolsado antes de chegar ao comprador). `mapTiktokStatus()` (`marketplaceEventWorker.js`) trata todo `COMPLETED` como `'paid'`, sem diferenciar os dois casos — um pedido totalmente reembolsado nesse 2º caminho conta como venda normal nos KPIs, inflando levemente a receita.

**Correção esperada**: consultar `order/{v}/orders/{id}/price_detail` (Order API, confirmado na doc) ou a Return & Refund API pra saber se houve reembolso total antes de contar o pedido como `'paid'` — fora do escopo da Fase 1 ("só vendas"), que ainda não lê nenhum desses dois endpoints. Baixo impacto esperado (reembolso 100% antes da entrega não deve ser o caminho comum), mas fica registrado pra não ser redescoberto.

## CORRIGIDO (só em `tiktok-vendas.html`) — falha no Chart.js travava a tabela de pedidos, sem relação nenhuma com gráfico

Descoberto gerando capturas de tela reais da página pra submissão do TikTok Partner Center: com o CDN do Chart.js bloqueado/indisponível, `drawDia()` lança uma exceção não tratada (`Chart is not defined`) dentro de `loadAll()` — como `drawStatus()` e `await loadPedidos()` vêm DEPOIS na mesma função, sem try/catch, a exceção aborta a função inteira. Resultado: os KPIs (que já tinham sido preenchidos antes) ficam certos, mas a tabela "Últimos pedidos" — que não depende do Chart.js pra nada — fica travada no spinner de carregamento pra sempre, sem nenhuma mensagem de erro. **Corrigido em `tiktok-vendas.html`**: `drawDia`/`drawStatus` agora rodam cada um no próprio try/catch dentro de `loadAll()`.

**CORRIGIDO também em `shopee-vendas.html`** (nova rodada de capturas de tela, mesmo motivo): `drawDia`/`drawStatus`/`drawLoja` ganharam o mesmo try/catch individual dentro de `loadAll()` — a tabela "por loja" não trava mais se o Chart.js falhar.

**Ainda não corrigido em `vendas.html`/`amazon-vendas.html`**, que seguem o mesmo molde (não auditados nesta tarefa). **Correção esperada**: mesmo try/catch por gráfico quando alguém mexer nelas de novo, ou extrair um helper único (`drawChartSafe(fn)`) pra não repetir o padrão em cada arquivo.

## CORRIGIDO — `d.dia` concatenado direto com `'T12:00:00'` gerava "Invalid Date" no eixo do gráfico "Vendas por dia"

Descoberto na mesma rodada de capturas de tela do TikTok Partner Center: `drawDia()` (`tiktok-vendas.html` e `shopee-vendas.html`, código idêntico) fazia `new Date(d.dia + 'T12:00:00')`, esperando `d.dia` no formato `"AAAA-MM-DD"`. Só que a query (`routes/tiktok.js`/`routes/shopee.js`, `(o.date_created AT TIME ZONE 'America/Sao_Paulo')::date AS dia`) devolve um `date` do Postgres, que o driver `pg` serializa como timestamp ISO completo (`"2026-08-19T00:00:00.000Z"`) — a concatenação virava `"...000ZT12:00:00"`, uma data inválida, e todo o eixo X do gráfico de vendas por dia mostrava "Invalid Date" em vez da data. **Corrigido**: `new Date(String(d.dia).slice(0, 10) + 'T12:00:00')` — mesmo padrão de parsing já usado em `pages/vendas-por-loja.html` (`diaStr`), não é uma fórmula nova.

**Mesmo padrão também em `pages/produtos.html`** (descoberto testando a Observação de Embalagem, v101): `openProdModal()` monta `content.innerHTML` (header, Observação de Embalagem, KPIs) e só DEPOIS chama o `new Chart(...)` do gráfico de vendas diárias, sem try/catch — com o CDN do Chart.js bloqueado, a função async lança e aborta, mas como o `innerHTML` já foi setado antes, o modal fica **utilizável** (só falta o gráfico) — impacto bem menor que em `tiktok-vendas.html`/`shopee-vendas.html`, onde a tabela inteira travava no spinner. Mesma correção esperada quando alguém mexer no arquivo de novo.

## CORRIGIDO (v116) — `supabaseFin.selectRows` não paginava — teto real de 1000 linhas (Financeiro)

O PostgREST do Supabase devolve no máximo 1000 linhas por resposta; `selectRows(nome, limit)` aceitava `limit` até 5000 mas fazia **uma** requisição, então toda tela/cálculo do Financeiro recebia no máximo 1000 linhas, sem erro. Em 16/10/2026: `sales_entries_detail` já tinha **1505** linhas (Vendas Detalhadas mostrava só 1000), `cash_flow_entries` **963** (Fluxo de Caixa/saldo acumulado e `financeiroCalc` a 37 lançamentos de errar), `boletos_mensais` **721** (Boletos/Dívidas do Dia). **Correção**: `selectRows` pagina de 1000 em 1000 até o `limit` pedido (teto 20000), com desempate `id.asc` na ordenação pra não pular/repetir linha entre páginas (tabela sem `id`, ex. `system_settings`, cai pra ordenação simples). Vale pra `GET /api/financeiro/dados/:nome` (todas as páginas via `getFinanceiroDados`) e pra `financeiroCalc.js`. Custo: 1 requisição a mais por 1000 linhas.

## Import Metrizap do Operacional sobrescreve produtos do mesmo pedido

`server/src/routes/metrizap.js` grava linha a linha com `ON CONFLICT (conta, pedido)` (`metrizap_sales`, `UNIQUE(conta, pedido)` em `migrate-v115.sql`). O export Metrizap traz 1 linha por produto: num pedido com 2+ produtos, cada linha **sobrescreve** a anterior em silêncio — fica só o último produto e os valores dos outros somem. Mesmo defeito corrigido no Financeiro na v115.15 (ver `decisions.md`). **Correção esperada**: migration Postgres com chave `(conta, pedido, item_id, sku)` (ou coluna gerada como `linha_key`) e o `ON CONFLICT` correspondente.

## Boletos: `hojeISO()` usa UTC — depois das 21h (Brasil) o "hoje" já é amanhã

`pages/financeiro-boletos.html` define `hojeISO=()=>new Date().toISOString().slice(0,10)` (UTC). Entre 21:00 e 23:59 no horário de Brasília, `statusReal()` marca como **atrasada** a conta que vence hoje e o calendário/KPIs consideram o dia seguinte. As funcionalidades novas (botão WhatsApp e `financeiro-dividas-hoje.html`, via `js/dividasDia.js`) já usam a data local (`DividasDia.hojeLocal()`), então nesse horário a lista do WhatsApp pode divergir do chip "Atrasado" da tabela. **Correção esperada**: trocar `hojeISO` da página por `DividasDia.hojeLocal()` (ou equivalente local).

## Disparo manual de `queda-produtos` duplica o timer diário

`worker.js`: o alias `'queda-produtos' → 'checkQuedaProdutos'` chama a função que **se reagenda** no fim (`scheduleAt(6, 25, checkQuedaProdutos, …)`). Cada disparo manual (botão "▶ Executar" de `schedule.html` ou `PUBLISH worker:cmd`) cria mais uma cadeia de timer → a partir do dia seguinte o alerta sai 2× (3×…). Mesmo problema que o comentário do `CMD_ALIASES` já descreve pra `resumo-diario`/`fechamento-diario`. **Correção esperada**: separar `runQuedaProdutos()` (sem reagendar) de `checkQuedaProdutos()`, como foi feito em `runImportacaoMetrizap`/`runDividasPush` (v116), e apontar o alias pra `run…`.

## CORRIGIDO (v119) — E-mail: disparo manual duplicava o agendamento; lista de destinatários era recusada

1. **Disparo manual** do e-mail diário/semanal (botão "▶ Executar" de `schedule.html`/Monitor, `PUBLISH worker:cmd`, e os comandos `email-diario`/`email-semanal` do bot do Telegram) chamava `emailDailyReports()`/`emailRelatorioSemanal()`, que **se reagendam** no fim — cada disparo criava mais um timer, e o e-mail passava a sair 2× (3×…) por dia/semana até reiniciar o worker. Agora o manual chama `runEmailDailyReports`/`runEmailRelatorioSemanal` (sem reagendar); só o agendado se reagenda.
2. **`RESEND_TO_EMAIL` com vários endereços** ("a@x, b@y") ia pra API do Resend como UMA string — a API exige array pra mais de um destinatário, então o envio era recusado (o comentário de `fechamentoMensalEmail.js` já prometia "aceita lista separada por vírgula"). `resendClient.destinatarios()` agora quebra por `,`/`;` e manda array.

## CORRIGIDO (v179) — Margem por venda (Recebíveis): venda reembolsada/cancelada depois de aprovada continuava na memória

`margem_vendas_memoria` só grava pedido com pagamento `approved`, mas **não apaga nem marca** a linha quando o pagamento vira reembolsado/cancelado depois. Essas vendas continuam contando em "📈 Onde estou ganhando e onde estou perdendo" (vendas, faturamento e margem do anúncio/empresa). Achado na correção v178 (que só resolveu o custo dessas linhas). **Correção (v179)**: `ranking()` filtra na hora — só conta linha com pagamento `approved` em `ml_payments` **e** pedido não `cancelled` (sem coluna nova; sempre o status atual). As que ficaram de fora aparecem no rodapé da seção (`totais.canceladas`/`canceladas_faturamento`). A linha continua na memória (se o reembolso for desfeito, volta a contar).

## CORRIGIDO (v137) — Chat Shopee: conversa lida no app da Shopee continuava "não lida" no banco

`syncShopeeChat` (`marketplaceEventWorker.js`, 10 min) só busca as conversas **não lidas** (`get_conversation_list type=unread`, 25) e faz upsert; nunca zera `unread_count` das que sumiram da lista (lidas/respondidas direto no app). Só a resposta pelo dashboard zera. Efeito: o card "chat sem resposta" do Painel de Problemas (`/api/shopee/problemas`) pode contar conversas já resolvidas. A tela 🛍️ Shopee — atenção da Tela Telegram (v137) contorna lendo só linhas com `updated_at` < 25 min. **Corrigido (aprovado pelo usuário)**: depois de um sync bem-sucedido de uma loja, se a lista veio com menos de 25 (lista completa), `UPDATE shopee_chat SET unread_count=0 WHERE store_id=$1 AND unread_count>0 AND NOT conversation_id = ANY($2)`.

## A investigar — venda com tarifa R$ 0,00 vinda da Conciliação (v189.4, visto no Raio-X)

Print do usuário (27/11/2026): venda Full 4x **sem** o selo "estimado" (ou seja, `fonte_taxa='conciliacao'`) com tarifa R$ 0,00 no Raio-X/Resumo por Venda. Em `VENDA_DETALHE_SELECT` a Conciliação tem precedência (`c.tarifa_real IS NOT NULL`), então se `mp_account_movements` trouxer a linha `Payment` com `mp_fee_amount` 0/NULL a tarifa fica 0 e o botão 🔄 Atualizar (que só refaz pagamento/envio) **não muda** o valor. Hipóteses: tarifa de venda Full lançada em outra linha/descrição do relatório do MP; ou a regra que zera a linha extra igual ao frete do comprador (`CONCILIACAO_TARIFA_LATERAL`) pegando um caso real. **Correção esperada**: olhar `mp_account_movements` desse pedido em produção (todas as `description`, não só `Payment`) e ajustar o LATERAL (ex.: `NULLIF(tarifa_real, 0)` pra cair no pagamento/pedido, ou somar a descrição certa). Até lá: editar a tarifa à mão no Resumo por Venda.

## A confirmar ao vivo — `GET /items/:id/sale_price` no Monitor de Promoções (v193)

`ml.getItemSalePrice` segue o contrato documentado do ML (`/items/:id/sale_price?context=channel_marketplace` → `{amount, regular_amount, metadata.promotion_type}`), mas não foi testado contra a API real neste ambiente. Se responder 404/403 ou outro formato, o job cai no plano B (`/items/:id`, `original_price`/`sale_price`), que já é usado pela rota de promoção de 1 item. Conferir após o deploy: `journalctl -u ml-worker-novo | grep promo-monitor` (linha "N conferido(s)") e se `promo_monitor.fonte` é `sale_price`.

## A corrigir (front, visto em 06/12/2026) — Rankeamento: evento ao vivo some do card logo depois de aparecer

No `WS.on('ranking_event')` de `pages/rankeamento.html` o evento novo é inserido no topo da linha do tempo e em seguida `loadCards()` redesenha os cards — mas `renderPanel` só busca eventos de quem **não** está no cache `EVENTS[a.id]`, então o card volta a ser desenhado com o cache antigo e o evento recém-chegado **some** até recarregar a página (o contador/estatísticas atualizam, a linha da timeline não). Correção esperada (só front): no handler, `EVENTS[p.ranking_ad_id]` recebe o evento no início (`unshift`) antes do `loadCards()`. Não corrigido na v197.40 porque o pedido era só visual — aguardando o OK do usuário.

## Segurança — auditoria de 06/12/2026

> **v197.41 — CORRIGIDOS** (pedido do usuário): **2** WebSocket com login e filtro por papel (`ws/acesso.js`, ver `websocket.md`), **3** escape de HTML nos callbacks OAuth (`auth.js`/`shopeeAuth.js`/`tiktokAuth.js`), **4** escape do texto do comprador em Perguntas, Mensagens e no aviso flutuante de pergunta/mensagem de **todas** as páginas (`js/layout.js showToast` — também era XSS), **7** chave da extensão (`extensionKey.js`), **8** `/api/embalagem/debug` exige login, **9** bibliotecas (`npm audit fix` + `xlsx` 0.20.3 oficial no servidor e em `financeiro-vendas.html` + `overrides`) — sobram **3 moderadas** em `request`/`uuid`/`get-pixels`, dependência antiga do `escpos` (impressora térmica) que só roda ao carregar imagem por URL (não usado aqui; `uuid` não dá pra forçar porque o `request` usa `uuid/v4`), **10** bloqueio de IP após 3 senhas erradas (`auth-staff.md`). **Ainda abertos** (usuário não pediu): **5** OAuth aberto e **6** bot do Telegram aceitando qualquer chat; e a sessão de 180 dias que não cai ao trocar senha.

Revisão do código inteiro a pedido do usuário. **OK** (conferido): SQL sempre parametrizado (`ORDER BY`/`LIMIT` montados só a partir de listas fixas), senha com bcrypt, cookie de sessão `httpOnly`+`secure`+`sameSite=lax` (bloqueia CSRF de POST), webhooks Shopee/TikTok com assinatura, token do ML mascarado nos erros (`mlClient.semToken`), Tela Telegram com sanitizador próprio (`js/telegramHtml.js`), `execSync` só com comandos fixos. **Problemas, do mais grave ao menos grave:**

1. ~~Login desligado~~ — **conferido em 06/12/2026: `STAFF_AUTH_ENABLED=true` e `STAFF_JWT_SECRET` preenchido em produção.** OK. (O valor do segredo foi colado no chat na conferência → recomendado trocar: `openssl rand -hex 32` no `.env` + restart; todos logam de novo.)
2. **WebSocket `/ws` sem autenticação** (`ws/hub.js` aceita qualquer conexão e `/ws` está em `PUBLIC_PREFIXES`) — qualquer pessoa que conecte em `wss://<domínio>/ws` recebe ao vivo tudo o que o worker publica (vendas, valores, mensagens da Tela Telegram, rankeamento), **mesmo com o login ligado**. Correção: no `upgrade`/`connection`, validar o cookie `staff_session` (mesmo `jwt.verify` do `requireStaffAuth`) quando o gate estiver ligado; a TV usa o token da Tela.
3. **XSS refletido em `/auth/callback?error=...`** (`routes/auth.js` ~l.66 escreve `error` da URL no HTML sem escapar; rota pública, mesmo domínio do painel). Um link montado executa script como o admin logado (ex.: criar usuário admin via `/api/usuarios`). Correção: escapar (`esc`) `error` e as mensagens `e.message` nos HTMLs de `auth.js`/`shopeeAuth.js`/`tiktokAuth.js`.
4. **XSS armazenado na página Perguntas** (`pages/perguntas.html` l.87–104 monta `q.text`, `q.item_title`, `q.answer_text` com `innerHTML` sem escapar) — texto escrito por qualquer comprador no ML. Correção: `esc()` nesses campos (e `buyer_nickname` em `mensagens.html`).
5. **OAuth do ML aberto** — `/auth/login` é público e o callback faz `INSERT INTO stores` para QUALQUER conta que autorizar (sem `state` aleatório conferido): alguém de fora pode conectar a própria conta do ML como loja do sistema (dados misturados no painel/Telegram/financeiro, carga no worker). Correção: exigir sessão admin para `/auth/login` e um `state` aleatório guardado (Redis, 10 min) conferido no callback.
6. **Bot do Telegram aceita comando de qualquer chat** (`worker.js` `tgBotLoop` → `handleTgCommand` sem conferir `msg.chat.id` com `TELEGRAM_CHAT_ID`): qualquer um que ache o bot recebe `/status` (lojas + validade dos tokens) e dispara `/sync`/`/refresh`. Correção: ignorar mensagem de chat diferente do configurado.
7. **Rotas da extensão públicas** (`/extension/*`, `/extension/collect`): gravam em `analise_*` e fazem chamadas à API do ML com o token de uma loja sem nenhuma autenticação. Correção: chave da extensão (header) conferida no servidor.
8. **`/api/embalagem/debug/pedido/:shippingId` público** ("endpoint temporário", em `PUBLIC_PREFIXES`) — mostra título/variações do pedido para quem souber o nº de envio. Correção: remover da lista pública (ou apagar a rota).
9. **Dependências** (`npm audit --omit=dev`): 11 vulnerabilidades (3 críticas — `request` SSRF, `proxy-addr`, `form-data`; 4 altas — `body-parser`, `multer`, `ws`, `xlsx`). Todas com atualização disponível, exceto `xlsx` (a versão corrigida só sai pelo CDN do SheetJS). Correção: `npm audit fix` + trocar `xlsx` pela versão do SheetJS + rodar os testes.
10. **Login sem limite de tentativas** e **sessão de 180 dias que não cai ao trocar senha/excluir usuário** — já registrados como risco aceito (`auth-staff.md`); com o item 1 ligado, vale um limite simples (ex.: 10 tentativas/15 min por IP).

- **Provas — formato da API de reputação não confirmado** (08/12/2026): `GET /post-purchase/v1/claims/:id/affects-reputation` é lida de forma tolerante (`reputacaoDaRespostaMl`). Se a resposta real vier em outro formato, `afetou_reputacao` fica em branco, sem erro. Correção esperada: olhar `devolucao_provas.ml_reputacao_bruto` em produção e ajustar o parser.

### Corrigido 09/12/2026 — "às vezes demora muito para salvar" (Devoluções → Provas)
- **Causa provável:** a página Devoluções recarregava a lista inteira a cada `order_updated` (toda venda/alteração de pedido), mesmo com a aba Provas aberta, disputando o servidor/pool (10 conexões) com o salvar. Consultas das Provas medidas em produção: ~6 ms (não é o banco).
- **Correção:** `recarregarDevAoVivo` em `pages/devolucoes.html` agrupa os eventos (devolução 2 s, venda 30 s); com a aba Provas aberta ou a página em segundo plano só marca pendente e recarrega ao voltar.
- **Diagnóstico:** `server.js` registra `[lento]` para toda `/api` acima de 1,5 s, com o estado do pool (`esperando > 0` = faltou conexão). Ver: `journalctl -u ml-dashboard-novo | grep '\[lento\]'`. Se ainda aparecer lentidão, olhar esse log antes de mexer no pool.


- **Corrigido (16/12/2026) — Financeiro "carregando para sempre":** `supabaseFin.js` chamava o Supabase sem prazo; uma conexão travada no caminho (o Supabase nem recebia o pedido) deixava a tela vazia indefinidamente. Agora toda chamada REST tem prazo (leitura 15 s com 1 nova tentativa; gravação 30 s, sem repetir) e o erro chega na tela ("O Supabase não respondeu a tempo"). As chamadas de Storage (comprovantes) e a listagem de tabelas ainda não têm prazo.
