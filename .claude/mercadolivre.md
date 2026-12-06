# Integração — Mercado Livre

> Escopo: como o sistema se autentica e conversa com a API do Mercado Livre — OAuth, cliente HTTP, webhooks recebidos. Para o que cada webhook faz no banco, ver `workers.md`. Para os endpoints REST expostos ao frontend, ver `api.md`. Esta é a única integração de marketplace implementada hoje — para o status de Shopee/Amazon ver `shopee.md`/`amazon.md`.

## OAuth — `server/src/routes/auth.js`

Fluxo Authorization Code padrão do ML:

1. `GET /auth/login[?store_id=X]` → redireciona para `https://auth.mercadolivre.com.br/authorization` com `client_id`/`redirect_uri` (padrão do `.env`, ou os próprios `stores.ml_client_id`/`ml_client_secret` se `store_id` foi passado e a loja tiver credenciais cadastradas via `PATCH /api/lojas/:id/credentials`).
2. `GET /auth/callback` (alias `GET /ml/callback`, ambos registrados porque o app ML tem `/ml/callback` cadastrado como redirect URI em produção) → troca `code` por tokens em `POST /oauth/token`, busca `GET /users/:user_id`, faz upsert em `stores` (chave primária = `user_id` do ML).
3. Token renovado automaticamente pelo worker antes de expirar — nunca pelo usuário manualmente, exceto reconexão completa via `/auth/login` quando o refresh token é invalidado.

### `refreshToken(storeId)` — exportado por `auth.js`, usado por `mlClient.js` e pelos syncs do worker

- Usa `stores.ml_client_id`/`ml_client_secret` se presentes, senão as credenciais globais do `.env`.
- **429 no refresh** → lança `OAUTH_RATE_LIMITED` imediatamente (nunca faz retry recursivo — isso já causou um loop infinito no passado, ver `decisions.md`).
- **400/401** → usa um padrão de *compare-and-swap* (CAS): incrementa `refresh_failures` só se o `refresh_token` lido no início da função ainda for o mesmo salvo no banco (`WHERE refresh_token = $oldRefreshToken`). Se o `rowCount` vier 0, significa que uma reconexão manual (`/auth/login`) já salvou um token novo enquanto essa chamada estava em voo — nesse caso o refresh falho é ignorado e o token novo do banco é retornado. Isso evita que uma corrida entre refresh automático e reconexão manual sobrescreva um token válido com erro.
- Com menos de 3 falhas consecutivas, lança erro `transient` (o worker deixa para a próxima janela). Na 3ª falha consecutiva, invalida definitivamente: `access_token=NULL`, `token_expires_at='1970-01-01'` (o "token epoch zero" citado em `workers.md`) e lança `TOKEN_INVALID`/`err.permanent=true` — a partir daí só reconexão manual resolve.
- **Sucesso** também usa CAS: só grava o novo token se o `refresh_token` no banco não mudou durante a chamada; caso contrário, devolve o token que já foi salvo pela reconexão concorrente.

### `GET /auth/config` — diagnóstico

Mostra `client_id`/`redirect_uri` configurados (nunca o secret) para comparar com o painel `developers.mercadolivre.com.br`. Existe porque o erro mais comum de integração é `redirect_uri` não bater exatamente (http vs https, barra final, porta) — o ML rejeita silenciosamente com "não foi possível conectar".

## Cliente da API — `server/src/mlClient.js`

Uso restrito: só `worker.js` e ações pontuais explícitas de rotas REST (responder pergunta, sync de promoção sob demanda) — nunca para popular listagens do dashboard (regra de arquitetura).

- `getAccessToken(storeId)`: se o token tem ≥5 min de validade, retorna direto; senão dispara `refreshToken`. Usa `refreshLocks` (Map de Promises) para deduplicar refreshes concorrentes do mesmo `storeId` — se dois handlers pedem o token do mesmo lojista ao mesmo tempo, só um POST de refresh é feito.
- `oauthCooldown` (Map storeId → timestamp): após um 429 no refresh, bloqueia novas tentativas de refresh daquela loja por 5 min — **exceto** se o token já expirou de fato (deixa tentar mesmo assim, já que não há nada a perder).
- `get(path, storeId, retries=1)`: 429 → lança na hora (para o backoff do BullMQ assumir, não bloquear o slot do worker com espera interna); 5xx → 1 retry automático após 2s; outros erros não-OK → lança.
- Endpoints usados hoje: `getItem`, `getOrder`, `getPayment` (`/collections/:id` — confirmado ao vivo que retorna o ciclo financeiro completo do pagamento: `money_release_date`, `released`, `net_received_amount`, taxas detalhadas, forma de pagamento; usado pela Conciliação Bancária, ver `conciliacao-bancaria.md`), `getBillingPeriods`/`getBillingDetails` (`/billing/integration/...` — API de Relatórios de Faturamento, `document_type=BILL` obrigatório, mesmo token OAuth do app ML), `getQuestion`, `answerQuestion` (`POST /answers`), `getMessage`, `getMessagesPack`, `getSellerReputation`, `getShipment`, `getShipmentCosts` (`/shipments/:id/costs` — `senders_cost`=frete do vendedor, `receiver_cost`=comprador; usado no `handleShipment` pra gravar `orders.shipping_seller_cost` em tempo real, ver `workers.md`/`finance.md`), `searchClaims` (`/post-purchase/v1/claims/search`), `getClaim` (`/post-purchase/v1/claims/:id`), `getClaimReason` (`/marketplace/v2/claims/reasons/:id` — traduz `reason_id` pra descrição em português, cacheado em `claim_reasons`, ver `database.md`/`decisions.md`), `getOffer` (`/seller-promotions/offers/:id`), `getItemPromotions` (`/seller-promotions/items/:id?app_version=v2` — todas as promoções ativas num item direto da API oficial, sem precisar já saber um `offer_id`; usado só pelo script de verificação `server/scripts/verificarPromocaoItem.js`, que compara com o que o webhook `public_offers` gravou em `promotions` — nunca um conector de terceiro), `searchOrders` (`/orders/search`), `getItemVisits` (`/items/:id/visits/time_window`), `getItemDescription` (`/items/:id/description`, campo `.plain_text` usado pra contar palavras — SEO Score, ver `business-rules.md`), `getCategoryAttributes` (`/categories/:id/attributes`, filtrado por `.tags.required` — atributos obrigatórios da categoria, cacheado 30 dias em `category_attributes_cache`, ver `database.md`), `getPriceToWin` (`/items/:id/price_to_win?version=v2` — status de buy-box, preço pra vencer, boosts faltando; Monitor de Buy-Box, ver `business-rules.md`/`decisions.md`), `getCatalogCompetitors` (`/products/:id/items` — lista de concorrentes do mesmo produto de catálogo, chamada só sob demanda, nunca no job diário). Chamadas ad-hoc adicionais (fora dessa lista de atalhos) usam `ml.get(path, storeId)` diretamente — ex.: `/item/:id/performance`, `/items/:id?include_attributes=all`, `/items/:id/promotions`, `/items/:id/deals/:dealId`, `/seller-promotions/users/:id/promotions`.
- **Aba Auditoria (Embalagem, v111)**: `getInvoicesByOrder` (`GET /orders/:id/invoices`) — nota fiscal de um pedido. O ML **não** tem endpoint de "pedidos sem nota", só consulta 1 por vez — por isso só é chamado pelo job em background `syncInvoiceStatus` (`workers.md`), nunca de rota de leitura. **Path não testado ao vivo neste ambiente** (sem token real) — ver `known-bugs.md`.
- **Página Expedição (v112, `pages/expedicao.html`)**: `getShipmentSla` (`GET /shipments/:id/sla`) — prazo máximo de despacho (horário de corte). Mesma restrição de "só 1 por vez" — só chamado pelo job `syncShipmentSla` (`workers.md`). **Path/formato da resposta não testados ao vivo** — ver `known-bugs.md`.
- **Adicionar Promoções (v108, `pages/promocoes.html`)**: `listSellerPromotions` (`/seller-promotions/users/:uid?app_version=v2` — **path corrigido ao vivo em produção**; a 1ª tentativa copiou o sufixo `/promotions` do trecho mudo de `GET /items/:id/promotion`, que nunca funcionou de verdade, ver `known-bugs.md`), `getPromotionItems` (`/seller-promotions/promotions/:promotionId/items` — idem, path corrigido), `addPromotionItem`/`removePromotionItem` (`POST`/`DELETE /seller-promotions/items/:itemId?promotion_id=&promotion_type=&app_version=v2`) — **estes dois de escrita seguem o contrato documentado da Seller Promotions API mas ainda não foram testados ao vivo**. Testar com 1 item de baixo risco antes de confiar em produção — ver `known-bugs.md`.
- **`GET /sites/MLB/search` (busca livre por palavra-chave) está bloqueada pra este app** — confirmado ao vivo: `403 {"message":"forbidden","error":"forbidden"}`, consistente mesmo após 20s de espera (não é rate limit passageiro, sem headers `x-ratelimit-*`). Não tentar de novo sem antes confirmar no painel de desenvolvedores do ML se o escopo foi liberado — ver `decisions.md`.

## Webhooks recebidos — `POST /webhooks/ml`

Payload esperado do ML: `{ topic, resource, user_id, application_id }`. `user_id` é usado como `store_id`. A rota responde `200` **antes** de qualquer processamento (requisito do ML — timeout curto), grava um registro `pending` em `webhook_logs` e enfileira o job (ver `workers.md` para o pipeline completo).

Tópicos que o ML pode enviar e que o sistema trata (mapeamento completo de handlers em `workers.md`): `orders_v2`, `payments`, `questions`, `messages`, `items`, `public_offers`, `post_purchase`, `items_prices`, `shipments`. Recebidos mas ignorados: `invoices`, `public_candidates`, `stock-locations`.

**`catalog_item_competition_status` (v88, ver `rankeamento.md` "Histórico em tempo real"):** handler registrado (`handleCatalogCompetitionStatus` → `ranking.onCatalogCompetitionUpdate`), mas **precisa ser habilitado no painel de desenvolvedor do Mercado Livre pra este app** — não confirmado se já está. Se não estiver habilitado, o ML nunca envia esse tópico e o handler nunca é chamado (sem qualquer impacto no resto do sistema — o job diário `sync-catalog-competition` continua sendo a fonte normal). Formato exato do `resource` também não confirmado ao vivo; a extração do `item_id` procura um `MLB\d+` em qualquer segmento do path, com fallback pro último segmento.

Tópicos recomendados a configurar no painel do app ML (de `server/README.md`): `orders_v2`, `questions`, `messages`, `items`, `payments`.

## Rate limiting da API do ML — como o sistema se protege

- **Atenção:** o rate limit do ML é por-APP. É "independente entre lojas" quando cada loja tem `ml_client_id`/`ml_client_secret` próprios (ver "Credenciais por loja" abaixo). **Produção atual (confirmado no banco): as três lojas têm app próprio** — RICOPI (`69923904…`), TOP_MIX (`14276422…`), UNIFULL (`88669942…`) — logo cada uma tem orçamento independente (~3000 req/min cada), **não** dividem. Lojas que caírem no app global do `.env` (sem `client_id` próprio) é que dividiriam.
- **Throttle por-app/por-loja (`mlClient.js`):** um token-bucket **por loja** (`rlBuckets`, chaveado por `storeId` = app, já que cada loja tem seu app), por onde passa toda chamada `get`/`post`. Default ~20 req/s sustentado com burst de 30 por loja (`ML_RL_BURST`/`ML_RL_RATE`). Ao receber 429, `rlPenalize(storeId)` drena só o bucket daquela loja → ela recua ~2s sem afetar as outras. **Por que por-loja e não global:** um bucket único estrangularia as três lojas juntas num teto mínimo, fazendo uma loja saudável esperar pela cota da loja saturada — errado quando os apps são independentes (ver `decisions.md`, correção do 3º deploy).
- **Circuit breaker por-loja (`mlClient.get`):** quando uma loja leva 429, o ML costuma penalizar o app *dela* inteiro por um tempo (429 em quase tudo daquela loja). `noteStore429`/`storeInCooldown` abrem um cooldown crescente por-loja (5s→10→20→40→60s teto) por cima de **todos os tópicos** — enquanto ativo, `get()` falha na hora sem tocar no ML nem renovar token. O 1º sucesso (`noteStoreOk`) zera. Isso impede que os 5 retries do BullMQ (que são **por tópico**) continuem batendo num app já penalizado e mantendo a penalidade viva — era o que fazia o flood persistir mesmo com o throttle global. Complementa o `apiCooldown` por-`topic:storeId` do worker (que só liga *depois* de esgotar os retries).
- O limiter por-loja do BullMQ (`limiter: 3 req/3s` × `concurrency: 3` = ~60 req/min/loja) continua existindo como 2ª camada, mas **não** enxerga as chamadas dos jobs agendados (billing, shipping, top-vendas, reprocess) — por isso o throttle global é a proteção real.
- 429 em chamadas normais → backoff exponencial do BullMQ (5 tentativas) → cooldown de 5 min por `topic:storeId` se esgotar tentativas.
- 429 no refresh de token (OAuth) → cooldown de 5 min por loja (histórico: já foi 35 min, reduzido — ver `decisions.md`).
- **Jobs pesados espaçados:** `syncBillingCharges` (endpoint que mais dá 429) roda a cada 3h (`ML_BILLING_INTERVAL_MIN`, era 30 min) — as cobranças mudam pouco ao longo do dia, não compensava a pressão no orçamento por-app.

## Credenciais por loja

Cada loja pode ter `ml_client_id`/`ml_client_secret` próprios (`stores.ml_client_id/ml_client_secret`, configurável via `PATCH /api/lojas/:id/credentials`). Se ausentes, usa as credenciais globais do `.env` (`ML_CLIENT_ID`/`ML_CLIENT_SECRET`). Isso permite múltiplas lojas com apps ML diferentes (rate limits independentes de verdade) sem precisar de múltiplos `.env`.


## Publicidade (Product Ads) — diagnóstico (v197.35)

Pedido do usuário: nas mensagens, mostrar se o anúncio está em campanha de publicidade, gasto dos últimos 7 dias e média/dia. A API de Publicidade **nunca foi validada** com as contas reais (ver `decisions.md` → Inteligência de Vendas v115.8; `GET /api/publicidade` é só sondagem). `mlClient.get(path, storeId, retries, headers)` passou a aceitar cabeçalhos extras (a API exige `Api-Version`). Script só leitura `server/scripts/diagPublicidade.js <MLB> [store_id]` testa: anunciante (`/advertising/advertisers?product_id=PADS`, v1), anúncio do item com métricas (`/advertising/MLB/product_ads/ads/:item`, v2), busca no anunciante, campanhas e endpoints legados. **Próximo passo**: com a saída real, implementar sync diário (worker, 1 chamada por loja — nunca na hora da mensagem) e a linha `📣 Publicidade` nas mensagens.

**Validado em 05/12/2026 (v197.37)** com `diagPublicidade.js` no servidor: funcionam `GET /advertising/advertisers?product_id=PADS` (v1), `GET /advertising/MLB/product_ads/ads/:item` (v2, com `metrics`), `GET /advertising/MLB/advertisers/:adv/product_ads/ads/search` (v2, `filters[item_id]`, `metrics_summary`), `…/product_ads/campaigns/search` (v2; traz name, status, strategy, acos_target, daily_budget) e `GET /advertising/MLB/product_ads/campaigns/:id?aggregation_type=DAILY` (v2). **Legados** `/advertising/product_ads/items/:id` e `/advertising/product_ads/campaigns` = 404. `acos` vem em % (3.65 = 3,65%). Cuidado: o 404 do ML ecoa a URL com `?access_token=` — `mlClient.semToken()` agora mascara o token em toda mensagem de erro (get/post/delete).


## Product Ads — auditoria completa (v197.38, página ADS Campanha ML)

**Autenticação**: a mesma de tudo (`mlClient.get`, token OAuth por loja em `stores`, refresh automático, throttle e cooldown de 429 por loja). Nada novo de auth. Contas: as lojas ML de `vw_ml_stores` com token — UNIFULL_MULTIMERCADO, TOP_MIX_, RICOPI_MULTIMERCADO (= R Souza). Cada loja tem 1 anunciante Product Ads (`advertiser_id`), descoberto a cada sync.

| Endpoint (GET) | Api-Version | Campos usados |
|---|---|---|
| `/advertising/advertisers?product_id=PADS` | 1 | `advertiser_id`, `site_id`, `advertiser_name` |
| `/advertising/MLB/advertisers/:adv/product_ads/campaigns/search` (paginado 50) | 2 | `id`, `name`, `status`, `strategy`, `acos_target`, `roas_target`, `budget`, `daily_budget`, `date_created`, `last_updated` |
| `/advertising/MLB/advertisers/:adv/product_ads/ads/search?date_from=D&date_to=D&metrics=…` (paginado 50) | 2 | por anúncio: `item_id`, `campaign_id`, `status` + `metrics`: `prints`, `clicks`, `cost`, `cpc`, `acos`, `direct_amount`, `indirect_amount`, `total_amount`, `direct_units_quantity`, `indirect_units_quantity`, `units_quantity` (`metrics_summary` também existe) |
| `/advertising/MLB/product_ads/campaigns/:id?aggregation_type=DAILY` | 2 | diário da campanha (+ `impression_share`, `lost_impression_share_by_budget/ad_rank`) — **validado, não usado** (as métricas da campanha saem da soma dos anúncios) |
| `/advertising/MLB/product_ads/ads/:item` | 2 | o anúncio sozinho com métricas (usado só no diagnóstico) |

**Métricas — direto da API**: investimento (`cost`), impressões (`prints`), cliques, faturamento atribuído (`total_amount` = direto + indireto), vendas/conversões (`units_quantity`), CPC, ACOS (em %).
**Calculadas** (`adsAnalise.kpis`): ROAS = faturamento ÷ investimento · CTR = cliques ÷ impressões · taxa de conversão = unidades ÷ cliques · investimento por venda = investimento ÷ unidades.
**De outra fonte (nosso banco)**: TACOS = investimento ÷ faturamento TOTAL (`orders`, vendas com e sem ADS) · margem de contribuição / lucro após ADS = `margem_vendas_memoria` (custo, imposto, tarifa, frete por venda — Financeiro). **Não existe na API**: faturamento incremental (o ML atribui, não mede incremento) e lucro recebido.
**Limites**: "conversões" do ML são unidades vendidas atribuídas (não pedidos); a atribuição ainda muda por alguns dias → o sync reprocessa os 3 últimos dias fechados.
