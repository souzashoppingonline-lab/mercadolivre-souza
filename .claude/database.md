# Banco de Dados — PostgreSQL

> Escopo: schema completo, migrations e convenções de acesso ao Postgres. Única fonte de verdade sobre tabelas/colunas — outros arquivos apenas citam nomes de tabela, sem repetir a lista de colunas. **Sempre que uma migration for criada/alterada, atualize este arquivo na mesma tarefa.**

## Convenções

- Todo acesso passa por `server/src/db/pool.js` (singleton `pg.Pool`).
- Só o **worker** escreve nas tabelas alimentadas por webhook (`orders`, `items`, `questions`, `messages`, `returns`, `item_changes`, `promotions`, `price_history`, `item_visits`, `store_metrics`, `item_performance`). As rotas REST (`routes/api.js`) fazem apenas leitura dessas tabelas, exceto endpoints explícitos de configuração manual (custo, imposto, frete do vendedor, notas de devolução) — listados em `api.md`.
- `ml_turbo_sales` é populada por upload manual de planilha (`routes/turbo.js`), não pelo worker.
- Migrations são SQL puro, idempotentes (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), aplicadas em ordem por `db/migrate.js`.

## Como migrar

```bash
cd server
node src/db/migrate.js
```

Arquivos aplicados, em ordem (lista em `db/migrate.js`): `schema.sql`, `migrate-v2.sql`, `v3`, `v4`, `v8`, `v9`, `v11`, `v12`, `v13`, `v14`, `v15`, `v16`, `v17`, `v18`, `v19`, `v20`, `v21`, `v22`, `v23`, `v24`, `v25`, `v26`, `v27`, `v28`, `v29`, … até `v86` (a lista completa e canônica está em `db/migrate.js` — cada arquivo roda isolado: se um falhar, loga e continua, pra um erro antigo não bloquear as migrations seguintes). **A cadeia inteira (82 arquivos) foi validada de ponta a ponta contra um Postgres 16 real nesta tarefa** (fresh install, 0 erros) — ver `known-bugs.md` pro gap de views `SELECT *` descoberto no processo. `v85` adiciona `orders.shipping_seller_reembolso`; `v86` adiciona `orders.frete_vendedor_manual`/`_by`/`_at` — ambas recriam `vw_ml_orders` na mesma migration (mesma disciplina de `v84`, ver `known-bugs.md`).

> **v5, v6, v7 e v10 não estão na lista de `migrate.js`** — o conteúdo delas (tabela `app_config`, tabela `promotions`, coluna `stores.imposto_pct`, índice único `messages.pack_id`) já foi incorporado em `schema.sql` diretamente. Os arquivos `migrate-v5.sql` a `migrate-v7.sql` e `migrate-v10.sql` continuam no repositório como registro histórico, mas rodar `migrate.js` do zero não depende deles. Ver `known-bugs.md` para o risco disso em bancos legados que nunca rodaram esses arquivos.

## Tabelas

### `marketplaces` — v15: catálogo de marketplaces suportados
```
id SERIAL PK, code TEXT UNIQUE  -- 'ML' | 'AMAZON' | 'SHOPEE' | 'MAGALU' | 'TIKTOK'
name TEXT, api_type TEXT        -- 'webhook' | 'polling'
enabled BOOLEAN DEFAULT true
created_at TIMESTAMPTZ
```
Referenciada por `marketplace_id` em `stores`/`orders`/`items`/`messages` (coluna discriminadora, v15). Todo dado pré-existente foi backfillado para `code='ML'`. Ver `decisions.md` ("Marketplace Engine — schema evolutivo").

### `stores` — lojas/contas autorizadas por marketplace (suporta múltiplas contas por marketplace — v16)
```
id BIGINT PK              -- user_id do Mercado Livre; para Amazon, id sintético 9000000001+;
                           -- para Shopee, id sintético 9100000001+; para TikTok Shop, 9200000001+
                           -- (faixas próprias, nunca colidem entre si)
nickname TEXT
level_id TEXT
access_token, refresh_token TEXT  -- reaproveitado por Amazon (refresh_token fixo), Shopee e TikTok Shop (ambos rotacionam via OAuth)
amazon_marketplace_id TEXT  -- v16: override por conta (país/marketplace Amazon); NULL usa AMAZON_MARKETPLACE_ID global
amazon_region TEXT          -- v16: override por conta (na|eu|fe); NULL usa AMAZON_REGION global
shopee_shop_id BIGINT       -- v18: shop_id real da Shopee (numérico, único) — índice único parcial (WHERE NOT NULL)
shopee_partner_id TEXT      -- v46: partner_id específico da Shopee por loja (multi-partner support); NULL usa global SHOPEE_PARTNER_ID
shopee_partner_key TEXT     -- v46: partner_key específico por loja (não implementado ainda; futuro v47+)
tiktok_shop_id TEXT         -- v94: shop_id real do TikTok Shop — índice único parcial (WHERE NOT NULL)
tiktok_shop_cipher TEXT     -- v94: shop_cipher exigido pela maioria dos endpoints da Shop API (ver tiktok.md)
token_expires_at TIMESTAMPTZ  -- Shopee: access_token expira em ~4h; refresh_token em ~30 dias (rotaciona a cada renovação)
active_listings INT, monthly_revenue NUMERIC   -- não populados automaticamente hoje
imposto_pct NUMERIC DEFAULT 0                  -- % de imposto usada no cálculo de margem
ml_client_id, ml_client_secret TEXT            -- credenciais próprias por loja (opcional)
refresh_failures INT DEFAULT 0                 -- v11: contagem de falhas consecutivas de refresh
last_refresh_error TEXT                        -- v11
marketplace_id INT FK marketplaces             -- v15
updated_at TIMESTAMPTZ
```

### `items` — anúncios
```
ml_id TEXT PK
store_id BIGINT FK stores
title, price, available_quantity, sold_quantity, status, category_id
thumbnail, permalink TEXT
logistic_type TEXT  -- v135: shipping.logistic_type atual (fulfillment/self_service/xd_drop_off/...), gravado por handleItem e syncPrecos; backfill inicial de item_seo_score.shipping_type; índice parcial WHERE logistic_type='fulfillment'. Base do Monitor do Full
cost NUMERIC DEFAULT 0            -- custo unitário (editável manualmente)
cost_updated_at TIMESTAMPTZ       -- v89: só gravado quando um HUMANO define o custo (PATCH /items/:id/custo
                                   -- ou /custos/:sku) — NUNCA pelo sync do worker. NULL = ninguém confirmou
                                   -- ainda, mesmo que `cost` já esteja em 0 (DEFAULT da coluna). É o sinal
                                   -- usado pela tarja "custo não cadastrado" em bi-vendas.html — `cost IS NULL`
                                   -- não servia, porque item recém-sincronizado já nasce com cost=0, não NULL.
original_price NUMERIC DEFAULT 0  -- v13: preço "de" quando em promoção
parent_item_id TEXT               -- item pai (variações) — preenchido por syncParentItems
marketplace_id INT FK marketplaces -- v15
package_dims JSONB                 -- v68: medidas da caixa cacheadas ({comprimento,largura,altura,peso,texto}),
                                   -- preenchidas pelo worker no handleItem a partir dos atributos PACKAGE_* do ML.
                                   -- Lidas pela página Embalagem sem GET ao ML (evita rate limit na bipagem).
margem_alvo_pct NUMERIC            -- v91: meta de margem de contribuição SÓ deste anúncio (Analista Ecom,
                                   -- ver modules.md). NULL = sem override, usa a margem alvo GLOBAL
                                   -- (app_config) — nunca copiada silenciosamente pro item. Editável em
                                   -- PATCH /api/bi/analista-ecom/item/:mlId/margem-alvo (valor null limpa
                                   -- o override).
frete NUMERIC                      -- v93: frete SÓ deste anúncio (Analista Ecom), mesmo padrão de
                                   -- margem_alvo_pct acima. NULL = sem override, usa o frete padrão
                                   -- GLOBAL (app_config). Editável em
                                   -- PATCH /api/bi/analista-ecom/item/:mlId/frete (valor null limpa
                                   -- o override).
observacao_embalagem TEXT          -- v101: frase livre pro embalador ("Frágil", "Conferir voltagem"...),
                                   -- cadastrada no modal de pages/produtos.html, mostrada como alerta
                                   -- na hora do bipe (pages/embalagem.html). NULL = sem observação
                                   -- (nada aparece no bipe). Editável em PATCH
                                   -- /api/items/:id/observacao-embalagem. Campo genérico (não amarrado
                                   -- a marketplace) — hoje só o modal ML escreve, mas a leitura na
                                   -- Embalagem já cobre item Shopee também. Ver embalagem.md.
updated_at TIMESTAMPTZ
```

### `orders` — pedidos (fonte webhook/polling-driven, não confundir com `ml_turbo_sales`)
```
ml_id TEXT PK                     -- v15: era BIGINT; convertido para TEXT porque IDs de pedido
                                   -- de outros marketplaces (ex: Amazon "902-1845936-3456781")
                                   -- não são numéricos. Continua chamado `ml_id` por ora (débito
                                   -- técnico consciente — ver decisions.md) mesmo guardando IDs
                                   -- de outros marketplaces.
store_id BIGINT FK stores
buyer_nickname, item_id, title TEXT
quantity INT, unit_price NUMERIC, total_amount NUMERIC
ml_fee NUMERIC                    -- tarifa de venda ML
shipping_type TEXT, shipping_cost NUMERIC          -- frete pago pelo comprador
shipping_seller_cost NUMERIC DEFAULT 0             -- v4: frete pago pelo vendedor (entrada manual)
status TEXT, cancelled_by TEXT, cancel_reason TEXT
date_created, date_closed TIMESTAMPTZ
raw_data JSONB                    -- payload completo do pedido (só preenchido pelo pipeline ML)
marketplace_id INT FK marketplaces -- v15
shipping_id TEXT                  -- v21: ID do envio do ML (order.shipping.id), indexado, NÃO único
                                   -- (um envio/pack pode agrupar mais de um pedido). Chave de busca
                                   -- da bipagem de etiqueta — ver embalagem.md. Só populado a partir
                                   -- de pedidos processados depois da v21 (sem backfill retroativo).
shipping_status, shipping_substatus TEXT       -- v33: status cru de /shipments/:id (pending/handling/
                                   -- ready_to_ship/shipped/delivered/cancelled/not_delivered),
                                   -- persistidos por handleShipment (worker.js), casando por
                                   -- shipping_id (não raw_data->>'shipment_id' — mecanismo antigo,
                                   -- ver decisions.md). Usado na coluna "Entrega" da Conciliação
                                   -- Bancária — ver conciliacao-bancaria.md e business-rules.md
                                   -- (mapeamento status→emoji/cor).
date_ready_to_ship, date_shipped, date_delivered TIMESTAMPTZ  -- v33: de status_history do shipment
shipping_last_updated TIMESTAMPTZ -- v33: last_updated do shipment
nf_status TEXT                    -- v111: 'emitida'/'pendente'/NULL (nunca checado). Só pedidos ML
                                   -- (FLEX/Mercado Envios, exclui Full) — Shopee não tem nota fiscal
                                   -- automática por aqui. Preenchido pelo job syncInvoiceStatus
                                   -- (worker.js), nunca por rota de leitura — ver workers.md.
nf_checked_at TIMESTAMPTZ         -- v111: quando o job checou pela última vez. NULL = nunca checado.
sla_cutoff TIMESTAMPTZ            -- v112: prazo máximo de despacho (SLA), de /shipments/:id/sla.
                                   -- "Horário de corte" na página expedicao.html. Preenchido pelo
                                   -- job syncShipmentSla (worker.js) — ver workers.md.
sla_checked_at TIMESTAMPTZ        -- v112: quando o job checou pela última vez.
finance_synced BOOLEAN DEFAULT false     -- v82: marcador da reconciliação automática de
                                   -- frete/tarifa. `ml_fee`/`shipping_seller_cost` acima
                                   -- já nascem com DEFAULT 0 (nunca NULL), então não dá
                                   -- pra usar essas colunas pra saber se um pedido ainda
                                   -- está pendente — só vira TRUE quando financeService
                                   -- confirma tarifa E frete do vendedor por uma chamada
                                   -- real (mesmo que o valor seja 0). Ver workers.md
                                   -- (financeReconciliationJob) e business-rules.md.
finance_sync_attempts INT DEFAULT 0      -- v82: reseta a 0 em todo sucesso; incrementa em
                                   -- toda tentativa que não conseguiu confirmar os dois
                                   -- lados — alimenta o backoff exponencial do job.
last_finance_sync_at TIMESTAMPTZ         -- v82: NULL = nunca tentou. Usado no backoff e
                                   -- no indicador "Última sincronização" da tela.
last_finance_sync_error TEXT             -- v82: mensagem da última falha (404/429/etc.)
tarifa_manual NUMERIC                    -- v84: edição manual da tarifa (botão ✏️ em
                                   -- bi-vendas.html) — maior precedência de todas as
                                   -- fontes em calcularMargemLinha/CASE WHEN (vence
                                   -- Conciliação/ml_payments/ml_fee). NULL = sem edição,
                                   -- usa o cálculo automático de sempre. Ver business-rules.md.
tarifa_manual_by TEXT                    -- v84: staff_user_name de quem editou (NULL ao remover)
tarifa_manual_at TIMESTAMPTZ             -- v84: quando editou (NULL ao remover)
shipping_seller_reembolso NUMERIC DEFAULT 0  -- v85: o que a API do ML de fato devolve ao
                                   -- vendedor no envio (senders[].save + senders[].compensation
                                   -- de /shipments/:id/costs — NUNCA receiver.save/promoted_amount,
                                   -- que é subsídio ao comprador). Capturada junto com
                                   -- shipping_seller_cost (mesma chamada, extração unificada
                                   -- em shipmentCosts.js). Usada só quando a flag "custo motoboy
                                   -- Flex" está ativa: freteVend = MAX(0, valor_motoboy − este
                                   -- campo). Ver business-rules.md.
frete_vendedor_manual NUMERIC            -- v86: edição manual do frete do vendedor (botão
                                   -- ✏️ em bi-vendas.html), mesmo escape hatch de
                                   -- tarifa_manual — maior precedência de todas as fontes
                                   -- (vence Conciliação/ml_payments/shipping_seller_cost e
                                   -- até a substituição do custo motoboy Flex). Precedência
                                   -- PRÓPRIA, independente de tarifa_manual. NULL = sem
                                   -- edição. Ver business-rules.md.
frete_vendedor_manual_by TEXT            -- v86: staff_user_name de quem editou (NULL ao remover)
frete_vendedor_manual_at TIMESTAMPTZ     -- v86: quando editou (NULL ao remover)
buyer_state_id TEXT                      -- v104: state.id do comprador (ex. "BR-BA"), de
                                   -- receiver_address.state em /shipments/:id — extraído
                                   -- de graça no handleShipment/syncShippingStatus (webhook
                                   -- de Status de Entrega), nenhuma chamada nova ao ML. Só
                                   -- ML (Shopee não expõe). Usado pro aviso "embale bem"
                                   -- fora de SP na Embalagem — ver embalagem.md.
buyer_state_name TEXT                    -- v104: state.name (ex. "Bahia"), mesma origem acima
buyer_city_name TEXT                     -- v140: receiver_address.city.name (mesma chamada do estado — handleShipment/syncShippingStatus;
                                   -- pedido antigo sem cidade até o próximo webhook do envio). Perfil do comprador (modal de Clientes).
updated_at TIMESTAMPTZ
```
Campos exclusivos de cada marketplace **não** ficam em `orders` — vão para uma tabela auxiliar por marketplace (`amazon_order_data`, `shopee_order_data`). `orders` só guarda os campos comuns entre marketplaces.

### `questions` — perguntas de compradores
```
ml_id BIGINT PK
store_id BIGINT FK stores
item_id, item_title, text, answer_text, status TEXT
date_created, updated_at TIMESTAMPTZ
tg_message_id BIGINT  -- message_id do Telegram, casa respostas via reply (v64; antes faltava — era known-bugs #1)
```

### `messages` — mensagens pós-venda
```
id BIGSERIAL PK
store_id BIGINT FK stores
pack_id TEXT              -- índice único messages_pack_id_unique (v64, com dedupe antes; exigido pelo ON CONFLICT do handleMessage. v10 original ficou fora da lista de migrate.js — era known-bugs #4)
buyer_nickname, last_message TEXT
unread INT DEFAULT 0      -- +1 por mensagem do comprador; 0 quando a loja responde (v150) e acertado pela API /messages/unread a cada 10 min; zerado 1× pela migrate-v131 (contador antigo acumulava)
marketplace_id INT FK marketplaces -- v15
last_message_date, updated_at TIMESTAMPTZ
```

### `returns` — devoluções/reclamações
```
id BIGSERIAL PK
store_id BIGINT FK stores
order_id TEXT FK orders   -- v15: acompanha a conversão de orders.ml_id para TEXT
buyer_nickname TEXT       -- v23: existia em produção sem migration rastreada, corrigido (ver decisions.md)
title, reason, status TEXT
amount NUMERIC
date, updated_at TIMESTAMPTZ
note  -- v23 (mesma correção): usado pelo endpoint PATCH /api/alertas/devolucoes/:id/note (anotação manual do time)
raw_data JSONB  -- v24: claim completa da API do ML (stage/type/players/resolution/etc) — mesmo padrão de orders.raw_data
prejuizo NUMERIC  -- v28: valor de prejuízo digitado manualmente pelo usuário (R$ perdido com a devolução) — NÃO vem da API do ML, PATCH /api/alertas/devolucoes/:id/prejuizo. NULL = ainda não avaliado (distinto de prejuízo zero)
abertura_chamado BOOLEAN  -- v43: flag manual "Abrir chamado" (checkbox na tabela de Devoluções), PATCH /api/alertas/devolucoes/:id/abertura-chamado. Sai como Sim/Não no CSV/PDF
claim_id TEXT  -- v59: id da reclamação ML (chave natural). ÍNDICE UNIQUE PARCIAL `returns_claim_id_uidx (claim_id) WHERE claim_id IS NOT NULL` → uma reclamação = UMA linha
last_synced_at TIMESTAMPTZ  -- v59: última vez que a claim foi reconsultada na API do ML
```
**v59 — dedup por `claim_id`:** antes desta migration os 3 pontos de gravação (`handlePostPurchase`, sync de métricas, `syncReturns`) faziam `INSERT ... ON CONFLICT DO NOTHING` sem constraint única → cada atualização da MESMA reclamação virava uma linha nova. A v59 adiciona `claim_id` + índice UNIQUE parcial, faz backfill do JSON, **colapsa as duplicatas existentes** (mantém a linha mais recente por `updated_at/date`, mesclando `prejuizo`/`note`/`abertura_chamado` de todas as cópias) e semeia `claim_history`. Toda gravação passou a ser upsert por `claim_id` via `server/src/claims.js`. Ver `decisions.md`. **Corrigido (v121):** a v59 falhava em TODO deploy (`duplicate key … returns_claim_id_uidx`) quando havia linha com `claim_id` NULL e `raw_data->>'id'` igual ao `claim_id` de outra linha — o backfill batia no índice, a migration inteira era desfeita e a devolução aparecia **duplicada** na tela (contagem/taxa infladas). Agora o backfill preenche só 1 linha por reclamação (e só se nenhuma tem esse `claim_id`), e as sobras são juntadas na linha oficial (mantém `prejuizo`/`note`/`abertura_chamado` de qualquer cópia; `return_videos.return_id` é repontado) e apagadas. Origem dessas linhas sem `claim_id` não identificada no código atual (só `claims.js` grava, sempre com `claim_id`) — provável resto do sistema antigo; a v59 limpa a cada deploy.

### `claim_history` — v59: timeline das reclamações
```
id BIGSERIAL PK
claim_id TEXT NOT NULL   -- índice claim_history_claim_idx (claim_id, created_at)
event_type TEXT          -- created | status_change | stage_change | resolution | note
status, substatus TEXT
description TEXT          -- texto legível pra timeline ("Reclamação encerrada")
payload_json JSONB       -- snapshot da claim naquele momento
created_at TIMESTAMPTZ
```
A tabela `returns` guarda só o **estado ATUAL** de cada reclamação; `claim_history` guarda **todas as transições** desde a criação. `upsertClaim()` (`claims.js`) grava um registro aqui só quando há transição real (status/stage/substatus muda) — não a cada poll idêntico, pra não crescer sem informação. Lido por `GET /api/alertas/devolucoes/:id/historico` (modal timeline na página de Devoluções).

### `claim_reasons` — v24: cache de tradução de reason_id
```
id TEXT PK         -- ex: "PNR9509"
detail TEXT        -- descrição em português, ex: "Me arrependi da compra" (vem de GET /marketplace/v2/claims/reasons/:id)
flow TEXT
updated_at TIMESTAMPTZ
```
Populado sob demanda por `resolveClaimReason()` (`worker.js`) na primeira vez que um `reason_id` novo aparece — evita rechamar a API pro mesmo código toda vez (rate limit real observado). Sem FK pra `returns` — é join por `id = returns.reason` na leitura (`GET /api/alertas/devolucoes`).

### `amazon_order_data` — v15: campos exclusivos de pedidos Amazon
```
order_id TEXT PK FK orders(ml_id)
amazon_order_id TEXT NOT NULL  -- índice único; hoje é sempre igual a order_id
seller_id TEXT
fulfillment_channel, order_type TEXT
raw_data JSONB                 -- resposta completa da Orders API (SP-API)
updated_at TIMESTAMPTZ
```
Gravada por `server/src/marketplaceEventWorker.js`. Mesmo papel do `orders.raw_data` no pipeline ML, mas isolada — `orders` continua marketplace-agnóstica.

### `shopee_order_data` — v18: campos exclusivos de pedidos Shopee
```
order_id TEXT PK FK orders(ml_id)
order_sn TEXT NOT NULL         -- índice único; hoje é sempre igual a order_id
shop_id BIGINT                 -- espelha stores.shopee_shop_id da conta dona do pedido
buyer_username TEXT
order_status TEXT              -- valor bruto da Shopee (UNPAID/READY_TO_SHIP/SHIPPED/COMPLETED/...), antes do mapeamento para orders.status
raw_data JSONB                 -- resposta completa de order/get_order_detail
tracking_number TEXT           -- v35: rastreio (BR...) da etiqueta Shopee; índice parcial (WHERE NOT NULL). Casa a etiqueta bipada→pedido na Embalagem
buyer_total NUMERIC             -- v36: financeiro (escrow). buyer_total_amount = quanto o comprador pagou
commission_fee NUMERIC          -- v36: comissão/taxa Shopee BRUTA do pedido
escrow_amount NUMERIC           -- v36: LÍQUIDO que o vendedor recebe (order_income.escrow_amount)
buyer_payment_method TEXT       -- v36: forma de pagamento (Pix, cartão, ...)
escrow_raw JSONB                -- v36: resposta completa de get_escrow_detail (auditoria)
logistics_status TEXT           -- v36: status de entrega geral (get_tracking_info.logistics_status)
service_fee NUMERIC             -- v44: taxa de serviço bruta (order_income.service_fee)
net_commission_fee NUMERIC      -- v44: comissão LÍQUIDA após rebates (valor final descontado)
net_service_fee NUMERIC         -- v44: taxa de serviço LÍQUIDA após rebates
seller_product_rebate JSONB     -- v44: abatimento/compensação ({amount, commission_fee_offset, service_fee_offset})
updated_at TIMESTAMPTZ
```
Gravada por `server/src/marketplaceEventWorker.js` (`handleShopeeOrderEvent`), mesmo papel de `amazon_order_data`.

### `shopee_chat` — v37: conversas de chat Shopee (não respondidas)
```
conversation_id TEXT PK
store_id BIGINT
buyer_name TEXT
unread_count INT
last_message TEXT
last_message_type TEXT
last_message_time BIGINT       -- timestamp em NANOSSEGUNDOS (formato Shopee)
latest_message_id TEXT
notified_message_id TEXT       -- dedup do Telegram (último já notificado)
to_id TEXT                     -- v38: user_id do comprador (destinatário do send_message)
updated_at TIMESTAMPTZ
```
Preenchida pelo job `syncShopeeChat` (`marketplaceEventWorker`, 10min). Índice parcial `unread_count>0`. `to_id` (v38) habilita **responder o cliente dentro da plataforma** (`send_message`) — ver `shopee.md` e as rotas `/api/shopee/chat/*` em `api.md`. O `tracking_number` (v35) é buscado via `ShopeeClient.getTrackingNumber` só quando o pedido está em status "embarcável" (`SHOPEE_SHIPPABLE`) — antes disso a Logistics API não tem rastreio. Backfill dos pedidos antigos: `server/backfill-shopee-tracking.js`.

### `shopee_item_data` — v39: catálogo Shopee (campos exclusivos por item)
```
item_id TEXT PK                -- = items.ml_id (item_id da Shopee)
store_id BIGINT
item_sku TEXT                  -- SKU pai
has_model BOOLEAN              -- tem variações?
variation_count INT
price_min NUMERIC              -- menor current_price entre variações
price_max NUMERIC
stock_total INT                -- soma do estoque disponível das variações
models JSONB                   -- [{model_id, model_name, model_sku, current_price, original_price, stock, model_status}]
tier_variation JSONB           -- estrutura das variações (nome + opções + imagem)
category_id BIGINT
description TEXT
raw JSONB                      -- get_item_base_info bruto
updated_at TIMESTAMPTZ
```
Campos COMUNS do item ficam em `items` (title/price/available_quantity/status/category_id/thumbnail, `marketplace_id=SHOPEE`). Preenchida pelo job `syncShopeeCatalog` (`marketplaceEventWorker`, 30min) via Product API. Fundação de anúncios/precificador/estoque/SEO/tarefas/promoções. Ver `shopee.md`.

### `shopee_item_cost` — v40: custo por variação Shopee (Precificador)
```
item_id TEXT      -- = items.ml_id           ┐ PK
model_id BIGINT   -- 0 = item sem variação   ┘ (item_id, model_id)
cost NUMERIC
updated_at TIMESTAMPTZ
```
Custo digitado na tela do Precificador (a Shopee não fornece custo). **Separada** de `shopee_item_data` de propósito: o sync de catálogo reescreve `shopee_item_data.models` a cada 30min, então o custo morreria junto. Por variação porque custos diferem (ex: 1/2/3/4 peças). Ver `shopee.md`.

### `shopee_promotions` — v41: promoções Shopee (descontos + vouchers) com prazos
```
tipo TEXT       -- 'discount' | 'voucher'   ┐ PK
promo_id TEXT   -- discount_id | voucher_id ┘ (tipo, promo_id)
store_id BIGINT
name TEXT
code TEXT               -- voucher_code (null p/ desconto)
start_time BIGINT       -- epoch s
end_time BIGINT         -- epoch s (o "prazo")
desconto TEXT           -- resumo legível (12% / R$5)
status TEXT             -- upcoming | ongoing | expired
raw JSONB
expiry_alert_min_days SMALLINT     -- v95: menor "dias restantes" já alertado (5..1); NULL = fora da janela
expiry_alert_expired_date DATE     -- v95: data (America/Sao_Paulo) do último alerta "vencida" — 1x/dia
updated_at TIMESTAMPTZ
```
Preenchida pelo job `syncShopeePromos` (`marketplaceEventWorker`, 1h — só sincroniza, não alerta). Alimenta a página **Promoções** (`/api/shopee/promocoes`) e o alerta de vencimento (`checkShopeeCampanhasVencendo`, `worker.js`, 1x/dia — Telegram+e-mail). **v95** trocou o antigo `expiry_notified` (dedup único <24h/Telegram) pelas duas colunas acima, pra suportar o alerta granular 5/4/3/2/1 dias + repetição diária pós-vencimento. Ver `shopee.md`/`workers.md`.

### `shopee_item_violations` — v96: anúncios Shopee banidos por violação de conteúdo
```
item_id TEXT        ┐ PK
store_id BIGINT      ┘ (item_id, store_id)
title TEXT
thumbnail TEXT
item_status TEXT    -- 'BANNED' (único status varrido hoje)
raw JSONB
updated_at TIMESTAMPTZ
```
Preenchida pelo job `syncShopeeItemViolations` (`marketplaceEventWorker`, 6h) — reusa `listAllItems('BANNED')`+`getItemsBaseInfo`, os MESMOS métodos do sync de catálogo normal (`syncShopeeCatalog`), sem nenhuma API nova. Não entra em `items`/`shopee_item_data` (essas duas assumem `item_status='NORMAL'`). A cada rodada, quem não está mais banido é removido (item reativado pela Shopee some sozinho). Alimenta o Painel de Problemas (`violacao_conteudo`). Ver `shopee.md`.

### `shopee_returns` — v42: devoluções/reembolsos Shopee (Returns API)
```
return_sn TEXT PK
store_id BIGINT
order_sn TEXT
status TEXT              -- REQUESTED/PROCESSING/ACCEPTED/CANCELLED/CLOSED/...
reason TEXT             -- código (CHANGE_MIND...)
text_reason TEXT        -- texto do comprador
refund_amount NUMERIC
currency TEXT
buyer_username TEXT
item_id TEXT
item_name TEXT          -- 1º item da devolução
create_time BIGINT      -- epoch s
update_time BIGINT
raw JSONB
notified BOOLEAN        -- dedup do alerta Telegram
updated_at TIMESTAMPTZ
```
Preenchida pelo job `syncShopeeReturns` (`marketplaceEventWorker`, 1h; a Shopee limita a busca a janelas de 15 dias). Alimenta as categorias `reclamacoes`/`reembolsos` do Painel de Problemas (`/api/shopee/problemas`) e o alerta Telegram de devolução nova. Ver `shopee.md`.

### `marketplace_sync_state` — v15: cursor de "última sincronização" para EventSources de polling
```
marketplace_id INT FK marketplaces, source_key TEXT   -- PK composta
last_synced_at TIMESTAMPTZ
updated_at TIMESTAMPTZ
```
Usada por `AmazonPollingEventSource`/`ShopeePollingEventSource` — `source_key = stores.id` (uma linha por conta, não mais `'default'` desde o suporte a múltiplas contas na v16). **Não confundir** com `schedule_jobs`/`schedule_runs` — aquelas guardam status/histórico de execução de cron; esta guarda um cursor de dados (até quando já foi sincronizado).

### `webhook_logs` — auditoria de todo webhook recebido
```
id BIGSERIAL PK
topic, resource TEXT NOT NULL
store_id BIGINT
status TEXT DEFAULT 'pending'   -- pending | processed | failed | skipped
error TEXT
received_at, processed_at TIMESTAMPTZ
```
`status='skipped'` ocorre quando o worker está em cooldown de 429 para aquele tópico+loja (ver `workers.md`).

### `schedule_jobs` — estado atual de cada sync agendado (1 linha por job)
```
name TEXT PK, cron TEXT, last_run TIMESTAMPTZ, duration_ms INT, status TEXT
```

### `schedule_runs` — histórico de execuções (v12)
```
id SERIAL PK, job_name TEXT, started_at/finished_at TIMESTAMPTZ, duration_ms INT
status TEXT, report JSONB, error_msg TEXT
```

### `store_metrics` — snapshot diário de reputação
```
id SERIAL PK, store_id BIGINT, level_id, power_seller_status TEXT
transactions_completed INT
positive/negative/neutral_ratings_pct NUMERIC
claims_pct, delayed_pct, cancellations_pct NUMERIC  -- v125: as 3 taxas da cor da reputação (seller_reputation.metrics.*.rate × 100); null se o ML não mandou
collected_at TIMESTAMPTZ
```

### `price_history` — mudanças de preço por item
```
id SERIAL PK, store_id BIGINT, item_id TEXT
old_price, new_price NUMERIC, changed_at TIMESTAMPTZ
```

### `item_visits` — visitas diárias por anúncio
```
id SERIAL PK, store_id BIGINT, item_id TEXT
visits INT, date DATE
UNIQUE(item_id, date)
```

### `item_changes` — trilha de auditoria de alterações de anúncio
```
id SERIAL PK, item_id TEXT, store_id BIGINT
changes JSONB    -- array de { field, old, new }
changed_at TIMESTAMPTZ
```

### `item_performance` — score de qualidade do anúncio (v14)
```
id SERIAL PK, store_id BIGINT, item_id TEXT UNIQUE
score NUMERIC(5,2), level TEXT, level_wording TEXT
pending_count INT, buckets JSONB DEFAULT '[]'
calculated_at, synced_at TIMESTAMPTZ
```

### `item_seo_score` — v25: SEO Score determinístico por anúncio (Qualidade de Anúncio, ML-only)
```
id SERIAL PK, store_id BIGINT FK stores, item_id TEXT UNIQUE FK items(ml_id)
category_id TEXT, brand TEXT
pictures_count INT, has_video BOOLEAN, title_length INT, description_word_count INT
has_gtin, has_brand, has_model BOOLEAN
is_full BOOLEAN, shipping_type TEXT           -- shipping_type é o valor bruto de item.shipping.logistic_type;
                                                -- is_full = (shipping_type === 'fulfillment')
catalog_listing BOOLEAN
required_attrs_total INT, required_attrs_missing INT, missing_required_attrs TEXT[]
visits_30d INT, sales_30d INT, conversion_rate NUMERIC
photos_score, video_score, title_score, description_score,
gtin_score, brand_score, model_score, full_score, catalog_score,
attributes_score, conversion_score, visits_score NUMERIC(5,2)  -- subscores individuais (auditoria/UI)
score NUMERIC(5,2)             -- soma ponderada final (ver business-rules.md, pesos normalizados)
calculated_at TIMESTAMPTZ
```
Populada 1x/dia pelo job `sync-seo-score` (`worker.js`, 04:30 — ver `workers.md`). `attributes_score` recebe nota máxima quando `required_attrs_total = 0` (categoria sem atributo obrigatório não deve penalizar o anúncio). Fórmula pura em `server/src/seoScore.js`, **nunca IA** — decisão explícita do usuário, ver `decisions.md`.

### `item_seo_score_history` — v25: série histórica do score, para o gráfico de evolução
```
id BIGSERIAL PK, item_id TEXT, store_id BIGINT
score NUMERIC(5,2), captured_at TIMESTAMPTZ DEFAULT now()
```
Um insert por item a cada execução do job `sync-seo-score` (append-only, sem upsert) — base de `GET /api/qualidade-anuncio/:itemId/historico` e `GET /api/qualidade-anuncio/historico-medio`.

### `category_attributes_cache` — v25: cache dos atributos obrigatórios por categoria ML
```
category_id TEXT PK, required_ids TEXT[], updated_at TIMESTAMPTZ DEFAULT now()
```
Populado sob demanda por `getRequiredAttrsForCategory()` (`worker.js`) a partir de `GET /categories/:id/attributes`, com TTL de 30 dias (`CATEGORY_ATTRS_CACHE_DAYS`) — evita rechamar a API pra mesma categoria em todo item durante o `sync-seo-score`. Mesmo padrão de cache-por-categoria já usado em `claim_reasons` (cache por código).

### `catalog_competition` — v26: Monitor de Buy-Box (concorrência de catálogo), 1 linha por item
```
id SERIAL PK, store_id BIGINT FK stores, item_id TEXT UNIQUE FK items(ml_id)
catalog_product_id TEXT
status TEXT               -- valor cru de price_to_win.status (ex: "competing"); "ganhando" é decidido
                           -- comparando winner_item_id = item_id, não por esta string (só um valor
                           -- confirmado ao vivo — ver decisions.md)
current_price, price_to_win NUMERIC
winner_item_id TEXT, winner_price NUMERIC
boosts_missing TEXT[]     -- ids dos boosts com status='opportunity' na resposta (ex: fulfillment, free_shipping)
consistent BOOLEAN, visit_share TEXT
calculated_at TIMESTAMPTZ
```
Escopo: só itens com `item_seo_score.catalog_listing = true` (v25) — subconjunto dos itens ativos. Populada 1x/dia pelo job `sync-catalog-competition` (`worker.js`, 04:50 — ver `workers.md`), 1 chamada por item (`GET /items/:id/price_to_win?version=v2`). **Não** guarda a lista de concorrentes (isso é buscado sob demanda, ver `api.md` — `GET /qualidade-anuncio/:itemId/concorrentes`). Ver `decisions.md` pro porquê deste módulo não usa busca por palavra-chave (API `/sites/MLB/search` bloqueada — 403 confirmado ao vivo).

### `catalog_competition_history` — v26: série histórica do status/preço de buy-box
```
id BIGSERIAL PK, item_id TEXT, store_id BIGINT
status TEXT, current_price, price_to_win NUMERIC
captured_at TIMESTAMPTZ DEFAULT now()
```
Um insert por item a cada execução do job `sync-catalog-competition` (append-only, mesmo padrão de `item_seo_score_history`).

### `promo_monitor` / `promo_monitor_eventos` — v136: Monitor de Promoções
`migrate-v136.sql`. **`promo_monitor`** (1 linha por anúncio, `item_id` PK): `store_id`, `em_promo`, `preco_atual` (o que o comprador paga), `preco_cheio`, `desconto_pct`, `promo_tipo`, `ultimo_preco_promo` (preço da última promoção — "estava R$ X"), `entrou_em`, `saiu_em`, `verificado_em`, `fonte` (`sale_price`|`item`), `erro`. **`promo_monitor_eventos`**: `item_id`, `store_id`, `evento` (`entrou`|`saiu`), `preco_antes`, `preco_depois`, `desconto_pct`, `em`. Gravadas só pelo job `checkPromocoes` (worker, 30 min). Índices: `promo_monitor(saiu_em DESC) WHERE em_promo=false`, `promo_monitor_eventos(em DESC)`.

### `cliente_perfil_ia` — v140: última análise da IA do perfil do comprador (modal de Clientes)
```
buyer_nickname TEXT, escopo TEXT DEFAULT 'todas'  -- PK (buyer_nickname, escopo); escopo = store_id filtrado ou 'todas'
analise JSONB     -- resposta normalizada (clientePerfilIa.normalizar): perfil, tipo, confianca, padroes, risco_perda, motivo_risco,
                  -- melhor_dia_semana, melhor_horario, data_sugerida, por_que_essa_data, estrategia, mensagem_sugerida,
                  -- produtos_destacar, oferta_sugerida, alertas
base JSONB        -- o que a IA recebeu (montarEntrada — sem o apelido)
pedidos INT, modelo TEXT, gerado_por TEXT, gerado_em TIMESTAMPTZ
```
v140 também recria `vw_ml_orders` (mesma definição) pra view enxergar `buyer_city_name` no mesmo `migrate`.

### `transmissao_envios` — v139: registro de envio no Canal de transmissão do ML (aba 📣 Reativar)
```
id BIGSERIAL PK
store_id BIGINT FK stores (ON DELETE CASCADE)
enviado_em TIMESTAMPTZ DEFAULT now()
enviado_por TEXT      -- usuário logado (staff)
obs TEXT              -- o que foi enviado (opcional, até 300)
clientes_30 INT       -- quantos clientes estavam 30+ dias sem comprar na loja no momento
```
Índice `(store_id, enviado_em DESC)`. O envio em si é no painel do ML (a API não expõe o canal — `GET /users/:id/followers` = 404, confirmado 02/12/2026). v139 também cria `orders_buyer_nickname_idx (buyer_nickname, date_created DESC)` (Clientes: lista, modal e Reativar) e as chaves `app_config` `tg_transmissao='true'` e `transmissao_lembrete_dias='1,4'`.

**v141** (`migrate-v141.sql`): só dado — `app_config.acompanhamento_produtos` (JSON da lista de produtos acompanhados no Telegram, ver `workers.md` → `checkAcompanhamento`), `ON CONFLICT DO NOTHING`.

### `preco_desejado` — v137: preço em que o dono quer o anúncio (Monitor de Promoções)
`migrate-v137.sql`. `item_id` TEXT PK, `preco` NUMERIC > 0 (**v138**: opcional), **`sem_promocao` BOOLEAN (v138)** — anúncio ranqueado sem promoção, `obs`, `atualizado_por` (username do login), `atualizado_em`. Gravada só por `PATCH /api/promo-monitor/preco-desejado/:itemId` (o job `checkPromocoes` nunca escreve aqui). Lida em `GET /api/promo-monitor` (LEFT JOIN).

### `promotions` — histórico de status de promoções por oferta
```
id SERIAL PK, store_id BIGINT, offer_id TEXT, item_id, item_title TEXT
status, previous_status TEXT
original_price, promo_price, discount_pct NUMERIC
changed_at TIMESTAMPTZ, raw_data JSONB
```

### `ml_turbo_sales` — fonte financeira oficial (planilha, não webhook)
25 colunas — ver `finance.md` para o significado de cada campo e o mapeamento de aliases da planilha. `sale_id` é `UNIQUE` (chave de upsert).

### `metrizap_contas` / `metrizap_sales` / `metrizap_ads_manual` — v115: fonte de "Vendas e Custos" (`pages/vendas.html`), ver `finance.md`
```
metrizap_contas
  id SERIAL PK
  conta TEXT UNIQUE NOT NULL        -- ID numérico da conta (coluna "Conta" do Excel)
  nome TEXT NOT NULL                -- nome amigável, cadastrado manualmente (o Excel só traz o ID)
  marketplace TEXT DEFAULT 'Mercado Livre'
  created_at TIMESTAMPTZ DEFAULT now()

metrizap_sales                      -- 1 linha por venda, igual à aba "Vendas" do Excel Metrizap
  id SERIAL PK
  pedido TEXT NOT NULL
  data_venda TIMESTAMPTZ
  marketplace TEXT
  conta TEXT                        -- vem do formulário de upload (dropdown), NÃO da coluna "Conta" do Excel — ver finance.md
  pacote TEXT                       -- "Pacote / envio conjunto"
  item_id, sku, produto TEXT
  quantidade INT DEFAULT 1
  situacao TEXT                     -- "Venda", "Cancelada" etc. (texto livre do Metrizap)
  status_marketplace TEXT
  venda_afiliado BOOLEAN DEFAULT false
  comissao_afiliado NUMERIC DEFAULT 0
  logistica TEXT                    -- ex. "xd_drop_off", "fulfillment"
  comprador TEXT
  valor_pago_comprador, faturamento, tarifa, frete_vendedor, frete_comprador,
  imposto, custo_produto, prejuizo_devolucao NUMERIC DEFAULT 0
  motivo_prejuizo TEXT
  lucro NUMERIC DEFAULT 0
  margem_pct NUMERIC DEFAULT 0      -- recalculado na importação (lucro/faturamento×100), não lido da planilha
  link_anuncio TEXT
  created_at, updated_at TIMESTAMPTZ DEFAULT now()
  UNIQUE(conta, pedido)             -- chave do upsert — NÃO é UNIQUE(pedido) sozinho: com múltiplas
                                     -- empresas/marketplaces (ML, TikTok Shop, Amazon) o número do
                                     -- pedido não é garantidamente único entre contas diferentes
  índices: data_venda DESC, conta, sku, situacao

metrizap_ads_manual                 -- Ads não vem na planilha — lançamento manual por empresa+dia
  id SERIAL PK
  conta TEXT NOT NULL
  data_ref DATE NOT NULL
  valor NUMERIC DEFAULT 0
  updated_at TIMESTAMPTZ DEFAULT now()
  UNIQUE(conta, data_ref)           -- 1 valor por empresa por dia; reimportar o mesmo dia atualiza
```

### `ml_payments` — v29/v30: pagamento por pedido (Conciliação Bancária, Fase 1)
```
id BIGSERIAL PK
payment_id BIGINT UNIQUE NOT NULL
order_id TEXT FK orders(ml_id)
store_id BIGINT FK stores
status, status_detail TEXT
transaction_amount NUMERIC
date_created, date_approved TIMESTAMPTZ
net_received_amount NUMERIC    -- v30: valor líquido (já com taxas descontadas)
money_release_date TIMESTAMPTZ -- v30: quando o Mercado Pago libera o dinheiro
released TEXT                  -- v30: valor cru da API ("no"/"yes")
marketplace_fee, mercadopago_fee, discount_fee, coupon_fee, finance_fee NUMERIC  -- v30
amount_refunded NUMERIC        -- v30
alert_notified_at TIMESTAMPTZ  -- v32: dedup do alerta Telegram de divergência (tg_conciliacao), mesmo padrão de tasks.overdue_notified_at
raw_data JSONB           -- resposta completa de /collections/:id
created_at, updated_at TIMESTAMPTZ
```
Gravada por `handlePayment` (`worker.js`) a cada webhook `payments` — antes esse handler só usava `/collections/:id` pra achar o `order_id` e descartava o resto. **Só dados novos a partir do deploy da v29, sem backfill de pagamentos antigos** (pedido explícito do usuário). **Os campos de liberação/taxa (v30) foram adicionados depois de confirmar ao vivo que `/collections/:id` já retorna `money_release_date`/`net_received_amount`/`released` — sem precisar de credencial Mercado Pago separada**, correção de uma suposição inicial errada (ver `decisions.md`). Job diário `sync-payment-releases` (`workers.md`) reconsulta pagamentos com `released != 'yes'`, já que essa transição não necessariamente gera um novo webhook do ML. Ver `conciliacao-bancaria.md`.

### `margem_vendas_memoria` — v132: memória da margem de cada venda (Recebíveis Mercado Pago API)
```
order_id TEXT PK, store_id BIGINT, item_id, title, sku TEXT
data_venda, data_liberacao TIMESTAMPTZ, liberado BOOLEAN (todos os pagamentos aprovados do pedido released='yes')
qtd INT, faturamento, bruto, recebido (Σ net_received_amount), custo, imposto, tarifa, frete, margem, mc_pct NUMERIC
custo_ausente BOOLEAN, fonte_taxa TEXT, alertas TEXT[] ('prejuizo'|'sem_custo'|'recebido_baixo'|'sem_pedido')
retroativo BOOLEAN (1ª foto tirada > 2 dias depois da liberação → custo de hoje, não da época)
gravado_em, atualizado_em TIMESTAMPTZ   -- índices: data_venda, item_id
```
1 foto por pedido, gravada por `margemVendas.gravarMemoria()` (worker 05:35 + 2 min após o boot; cmd `margem-memoria`; por anúncio logo após cadastrar custo). Margem vem da fórmula única (`vendaMargem.js`) — a tabela só **congela** o resultado: depois de liberado não é reescrito (custo/imposto da época), **exceto** se `custo_ausente` (refeito quando o custo é preenchido). Ver `decisions.md` (v159) e `modules.md`.

### `ml_billing_charges` — v29: cobrança oficial de tarifa ML/MP (Conciliação Bancária, Fase 1)
```
id BIGSERIAL PK
detail_id BIGINT UNIQUE NOT NULL
store_id BIGINT FK stores
billing_group TEXT       -- 'ML' | 'MP'
period_key TEXT           -- ex: '2026-07-01'
transaction_detail TEXT    -- descrição em português da API (ex: "Tarifa por campanha de publicidade")
detail_type TEXT            -- ex: 'CHARGE'
detail_sub_type TEXT         -- código curto (ex: 'PADS', 'CFWA')
detail_amount NUMERIC
creation_date_time TIMESTAMPTZ
raw_data JSONB
created_at TIMESTAMPTZ
```
Populada pelo job `syncBillingCharges` (`worker.js`, a cada 30min) via `GET /billing/integration/periods/key/{key}/group/{group}/details` — só o período em aberto atual, nunca período fechado/histórico. Sem tabela de cursor: relê a 1ª página a cada execução e usa `ON CONFLICT (detail_id) DO NOTHING` (idempotente) — decisão consciente de não depender da semântica não confirmada do cursor `last_id` dessa API. Sem coluna `order_id`: os campos `sales_info`/`shipping_info` que ligariam uma cobrança a uma venda específica vieram `null` em toda amostra observada até agora. Ver `conciliacao-bancaria.md`/`decisions.md`.

### `app_config` — configuração key/value (Telegram, etc.)
```
key TEXT PK, value TEXT DEFAULT '', updated_at TIMESTAMPTZ
```
Chaves usadas hoje: `telegram_bot_token`, `telegram_chat_id`, `tg_vendas`, `tg_servicos`, `tg_recursos`, `tg_reposicao`, `tg_perguntas`, `tg_mensagens`, `tg_promocoes`, `tg_devolucoes`, `tg_anuncios`, `tg_tarefas`, `tg_conciliacao`, `tg_token`, `tg_fila`, `tg_429`, `tg_infra`, `tg_resumo`, `tg_outlier`, `tg_topvendas`, `tg_interval`, `silence_start`, `silence_end`, `email_resumo`, `email_topvendas`, `email_semanal`, `imposto_flex_ativo` (vendas Flex não cobram imposto por padrão — `false` se ausente, ver `business-rules.md`; não precisou de migration, `app_config` já é key/value livre).

### `sku_costs` — custo por SKU (compartilhado entre lojas)
```
sku TEXT PK, cost NUMERIC DEFAULT 0, updated_at TIMESTAMPTZ
```
Ao salvar via `PATCH /api/custos/:sku`, o mesmo valor também é gravado em `items.cost` para o `ml_id` correspondente (join implícito por SKU == `ml_id` no uso atual — não há coluna `sku` em `items`).

### `tasks` — v19: cartões da Agenda Trello (Kanban), módulo independente
```
id BIGSERIAL PK
title TEXT NOT NULL, description TEXT
board_column TEXT DEFAULT 'a_fazer'  -- a_fazer | em_andamento | finalizado | excluido
priority TEXT DEFAULT 'media'        -- alta | media | baixa
marketplace_id INT FK marketplaces
store_id BIGINT FK stores
item_id TEXT                  -- referência solta (sem FK) a items.ml_id/orders.item_id —
                               -- a tarefa sobrevive mesmo se o anúncio for removido/alterado
source TEXT DEFAULT 'sistema' -- mercado_livre | amazon | shopee | sistema | manual
rule_key TEXT                 -- chave da regra automática que gerou o cartão (ex: 'estoque_critico',
                               -- 'score_baixo'); NULL em tarefas manuais — usada pelo TaskEngine pra
                               -- deduplicar (ver task-engine.md)
status TEXT DEFAULT 'aberto'  -- aberto | concluido
tags TEXT[] DEFAULT '{}'
assigned_to TEXT, due_date TIMESTAMPTZ  -- "Prazo" no frontend (pages/agenda-trello.html) — badge do card fica
                                        -- vermelho quando due_date < now() e board_column ainda aberto
overdue_notified_at TIMESTAMPTZ  -- v27: dedup do alerta Telegram de atraso (job checkTarefasAtrasadas,
                                  -- 08:15) — notifica 1x por vencimento, não repete todo dia. Resetado
                                  -- pra NULL sempre que due_date é alterado via PATCH (prazo adiado)
metadata JSONB DEFAULT '{}'   -- dados extras da regra automática (SKU, score, link do anúncio, etc.)
created_at, updated_at, completed_at TIMESTAMPTZ
```
Índice parcial `(rule_key, item_id) WHERE board_column != 'excluido'` (predicado ajustado na v20 — dedup agora bloqueia recriação em qualquer status que não seja Excluído, inclusive Finalizado; antes só bloqueava enquanto o cartão estava aberto) — dedup rápido do TaskEngine. Não reaproveita nenhuma tabela existente (`orders`/`items`) — módulo 100% independente, ver `task-engine.md`.

### `task_comments` — v19: comentários por cartão
```
id BIGSERIAL PK, task_id BIGINT FK tasks ON DELETE CASCADE
author TEXT, text TEXT NOT NULL
created_at TIMESTAMPTZ
```

### `packing_videos` — v21: vídeos de conferência de embalagem
```
id BIGSERIAL PK
shipping_id TEXT NOT NULL         -- mesma chave bipada da etiqueta (ver embalagem.md)
order_ids TEXT[] NOT NULL         -- pode ter mais de 1 (pack — vários pedidos no mesmo envio)
file_path TEXT NOT NULL           -- caminho absoluto em server/storage/embalagem-videos/ (fora do git)
duration_seconds INT
store_id BIGINT FK stores
staff_user_id INT                 -- v81: quem embalou (sem FK — o vídeo sobrevive à exclusão do usuário)
staff_user_name TEXT              -- v81: nome no momento da bipagem (snapshot; não segue rename do usuário)
created_at TIMESTAMPTZ
```
Índice `packing_videos(staff_user_id, created_at DESC)` (v81) — as abas Relatórios e Relatório do Dia filtram/agrupam por embalador dentro de um período. **As colunas de embalador só passaram a existir na v81**: `POST /finalizar` já as inseria e `/relatorio` já as lia, mas nenhuma migration as criava (a doc atribuía à v45, que é da chave composta da Shopee) — num banco criado do zero pelo `migrate.js` o INSERT do vídeo falhava e virava `embalagem_errors('db_insert')`.

Sem FK entre `order_ids` e `orders.ml_id` (é `TEXT[]`, não dá pra fazer FK de array em Postgres) — a integridade é só de convenção, resolvida via `= ANY(order_ids)` nas queries. Apagado automaticamente (arquivo + linha) 30 dias após `created_at` pelo job `cleanupPackingVideos` (ver `workers.md`).

### `staff_users` — v22: login de acesso restrito (funcionários), ver `auth-staff.md`
```
id SERIAL PK
username TEXT UNIQUE NOT NULL
password_hash TEXT NOT NULL     -- bcrypt
role TEXT NOT NULL DEFAULT 'admin'   -- admin | embalagem
created_at TIMESTAMPTZ
```
Sem FK pra nenhuma outra tabela — módulo de autenticação totalmente isolado do domínio ML/Amazon/Shopee. Sem UI de gerenciamento; criar/atualizar usuário é via `server/scripts/createStaffUser.js`.

### `mp_account_movements` — movimentos da conta Mercado Pago (v34, Conciliação fase 2)
```
id BIGSERIAL PK
store_id BIGINT FK stores
movement_hash TEXT UNIQUE       -- md5(store|source_id|description|release_date|credit|debit|balance) — dedup entre relatórios com range sobreposto
release_date TIMESTAMPTZ
source_id TEXT                  -- payment_id/collection id (casa com ml_payments.payment_id)
order_id TEXT                   -- EXTERNAL_REFERENCE/ORDER_ID (casa com orders.ml_id)
pack_id, shipping_id TEXT
record_type TEXT               -- Release | Initial available balance | Total (grosso)
description TEXT               -- fino: Payment | Cash withdrawal (saque) | Refund | Mediation | reserve_for_dispute | Shipping fee | Reserve for payout | ...
net_credit_amount, net_debit_amount, gross_amount, mp_fee_amount, shipping_fee_amount, coupon_amount NUMERIC
balance NUMERIC               -- saldo acumulado após o movimento
payment_method, sale_detail TEXT
report_file TEXT              -- arquivo de origem (auditoria)
raw_line JSONB
created_at TIMESTAMPTZ
```
Cada linha do `release_report` do Mercado Pago (o extrato da conta). Populada pelo job `mp-reports` (`mpReports.js`, ver `workers.md`). Fonte das abas Extrato/Saques/Conciliação automática e da confirmação "transferido pro banco" — o saque é `description='Cash withdrawal'`. Só dados a partir do que os relatórios cobrem (a UNIFULL tem 67 relatórios semanais; contas novas geram sob demanda).

### `mp_reports_imported` — controle de idempotência dos relatórios (v34)
```
store_id BIGINT, report_type TEXT, file_name TEXT, row_count INT, imported_at TIMESTAMPTZ
PRIMARY KEY (store_id, file_name)
```
Garante que cada arquivo de relatório é baixado/parseado 1x só. Complementa o `movement_hash` (que dedupa movimento a movimento entre relatórios sobrepostos).

## Views ML-only (v17)

```sql
CREATE VIEW vw_ml_orders AS SELECT * FROM orders WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code='ML') OR marketplace_id IS NULL;
CREATE VIEW vw_ml_items  AS SELECT * FROM items  WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code='ML') OR marketplace_id IS NULL;
CREATE VIEW vw_ml_stores AS SELECT * FROM stores WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code='ML') OR marketplace_id IS NULL;
```
Toda leitura (`FROM`/`JOIN`) em `routes/api.js` usa essas views em vez das tabelas diretamente — telas construídas só para o ML (a maioria hoje) não misturam pedidos/itens/lojas de outros marketplaces. Os `UPDATE`s pontuais (custo, imposto, frete vendedor) continuam direto nas tabelas reais, escopados por ID específico. Ver `decisions.md` ("Marketplace Engine — schema evolutivo", efeito colateral corrigido na v17).

## Índices relevantes

`orders(store_id, status)`, `orders(date_created)`, `items(store_id, status)`, `webhook_logs(topic)`, `webhook_logs(status)`, `item_changes(item_id, changed_at DESC)`, `item_changes(store_id, changed_at DESC)`, `store_metrics(store_id, collected_at DESC)`, `price_history(item_id, changed_at DESC)`, `item_visits(item_id, date DESC)`, `item_visits(store_id, date DESC)`, `ml_turbo_sales(sale_date DESC / account / sku / item_code / state / order_status)`, `promotions(store_id, changed_at DESC)`, `promotions(offer_id, changed_at DESC)`, `schedule_runs(job_name, started_at DESC)`, `item_performance(store_id)`, `item_performance(score)`, `orders(marketplace_id)`, `items(marketplace_id)`, `stores(marketplace_id)` (v15), `amazon_order_data(amazon_order_id)` único (v15), `stores(shopee_shop_id)` único parcial e `shopee_order_data(order_sn)` único (v18), `shopee_order_data(tracking_number)` parcial (v35), `tasks(board_column)`, `tasks(source)`, `tasks(priority)`, `tasks(store_id)`, `tasks(rule_key, item_id)` parcial (v19, predicado ajustado na v20), `task_comments(task_id, created_at)` (v19), `orders(shipping_id)`, `packing_videos(shipping_id)`, `packing_videos(created_at)`, `packing_videos(order_ids)` GIN (v21), `staff_users(username)` único (v22), `item_seo_score(store_id)`, `item_seo_score(score)`, `item_seo_score(category_id)`, `item_seo_score_history(item_id, captured_at)` (v25), `catalog_competition(store_id)`, `catalog_competition(status)`, `catalog_competition_history(item_id, captured_at)` (v26), `packing_videos(shipping_id)` GIN trigram via extensão `pg_trgm` (v113 — busca parcial de rastreio em `GET /api/embalagem/videos`, ver `api.md`/`embalagem.md`), `shopee_item_data(item_sku)` e `orders((raw_data->'order_items'->0->'item'->>'seller_sku'))` (v114 — busca por SKU em `GET /api/embalagem/produtos/buscar`, ver `api.md`/`embalagem.md`).

## Relação `items.parent_item_id` (variações)

Anúncios com variações têm um item "pai" (`parent_item_id`). O worker preenche essa coluna via job noturno `syncParentItems` (multiget na API do ML, 20 IDs por lote). Consultas de performance/curva ABC agrupam por `COALESCE(parent_item_id, ml_id)` para não fragmentar vendas entre variações — ver `GET /produtos/performance` em `api.md`.

## Print Agent — `print_stations`, `print_jobs` (v49)

Impressão automática de etiquetas (ver `.claude/print-agent.md`).

- **`print_stations`** (`id` BIGSERIAL PK, `name`, `store_id`→stores, `token` UNIQUE, `printer_name`, `last_seen`, `created_at`) — cada PC/impressora da expedição. `token` é o segredo que o agente usa.
- **`print_jobs`** (`id` BIGSERIAL PK, `station_id`→print_stations, `store_id`→stores, `shipping_id`, `label` JSONB, `status` [pending/printing/printed/error], `attempts`, `error`, `created_at`, `claimed_at`, `printed_at`) — fila de impressão. O PDF não é guardado: é regerado de `label` via `generateLabelPDF`. Índices: `(station_id,status)`, `(status)`.

## Análise de Produtos — `analise_products`, `analise_product_ads`, `analise_active_collection` (v50)

Ver `.claude/analise-produtos.md`.
- **`analise_products`** — produto, fornecedor, preco_compra, taxa_mp, imposto, frete_entrada, embalagem, observacoes, status (`EM_ANALISE`/`ANALISADO`), timestamps. Fase 3 IA (v54): `ai_result` JSONB (seções comentários/financeiro/decisão), `ai_score` INT (0-100), `ai_analyzed_at`. Criativos (v55): `ai_creativos` JSONB (7 briefs de imagem), `ai_creativos_at`.
- **`ai_usage_log`** (v56) — log de custo por chamada de IA: `model`, `feature` (`analise`/`criativos`), `product_id`, `input_tokens`, `output_tokens`, `cost_usd`, `created_at`. Índice `(created_at)`.
- **`ai_settings`** (v56) — linha única (id=1, CHECK id=1): `balance_usd`, `balance_set_at` (saldo informado pelo usuário, base da estimativa de "quanto ainda dá").
- **`analise_product_ads`** — anúncio concorrente coletado pela extensão (FK product_id ON DELETE CASCADE, `UNIQUE (product_id, ml_id)`). Colunas `is_full`/`is_flex` (não `full`/`flex` — reservado); `observacoes` (v51, anotação livre); `comentarios_texto` (v52, comentários MANUAIS colados pelo operador); `comentarios_auto` (v53, comentários VISÍVEIS capturados pela extensão — distintos de `comentarios`, contagem numérica); vendas reais do Shopping de Preço (v57, preenchidas à mão): `vendas_7d`/`preco_medio_7d`, `vendas_15d`/`preco_medio_15d`, `vendas_21d`/`preco_medio_21d`, `vendas_30d`/`preco_medio_30d`; `link` + `monitorar` (v58); **`last_checked_at` (v66)** — quando a extensão recoletou por último (a fila de monitoramento automático pede os mais antigos, recoleta 1×/dia); `raw` JSONB com o payload cru. Índices `(product_id)` e `idx_analise_ads_monitor_check (monitorar, last_checked_at NULLS FIRST) WHERE ml_id IS NOT NULL`.
- **`analise_monitor_snapshots`** (v58) — snapshot diário de cada MLB concorrente (monitoramento): `ml_id`, `snap_date` (UNIQUE `ml_id+snap_date`), `preco`, `preco_original`, `status`, `available_quantity`, `sold_quantity`, `sold_delta`, `visits_day`, `listing_type`, `logistic_type`, `free_shipping`, `health`, `catalog`, `seller_id`, `raw`. Índice `(ml_id, snap_date)`.
- **`analise_monitor_alerts`** (v60) — mudanças detectadas sobre os snapshots (camada de aviso): `ml_id`, `product_id`, `alert_type` (`price_up`/`price_down`/`stock_out`/`stock_back`/`paused`/`closed`/`sales_spike`), `old_value`, `new_value`, `delta_pct`, `message`, `notified`, `created_at`. Índices `(ml_id, created_at DESC)` e `(product_id, created_at DESC)`. Gravada por `detectAndAlert` em `analise/monitor.js`; lida em `GET /produtos/:id` (`anuncio.monitor.alertas`). Ver `analise-produtos.md`.
- **`analise_active_collection`** — linha única (id=1, CHECK id=1) com `product_id` do produto ativo de coleta (a extensão lê daqui).

## `embalagem_errors` — erros de embalagem (v65)
```
id BIGSERIAL PK
error_type TEXT           -- upload|video_grande|arquivo_ausente|sem_shipping_id|db_insert
shipping_id TEXT, order_ids TEXT[], store_id BIGINT, store_nickname TEXT
staff_user_name TEXT, detail TEXT, file_path TEXT, created_at TIMESTAMPTZ
```
Registrada por `logEmbalagemError` no `POST /api/embalagem/finalizar` sempre que salvar o vídeo falha. Lida pela aba "Erros" (`GET /embalagem/erros`).

### `ranking_ads` / `ranking_events` / `ranking_ciclos` / `ranking_ad_links` / `ranking_ads_alerts` — v69/v72/v73/v74/v75/v76/v77/v78/v79/v80: Rankeamento de anúncios (ver `rankeamento.md`)
```
ranking_ads:
id SERIAL PK, ml_id TEXT UNIQUE FK items(ml_id) ON DELETE CASCADE, store_id BIGINT FK stores
title TEXT, active BOOLEAN DEFAULT true            -- active=false = pausado (mantém histórico)
sales_count INT, first_sale_at, last_sale_at TIMESTAMPTZ
base_price NUMERIC                                 -- preço ao entrar em rankeamento (referência)
last_price, last_available_quantity, last_status   -- últimos valores (detecção de mudança)
last_visits INT, last_seo_score NUMERIC, last_buybox BOOLEAN  -- semeados pelo snapshot
last_highlight_pos INT                             -- v70: posição nos Mais Vendidos da categoria (NULL=fora)
fase TEXT DEFAULT 'rankeando'                       -- v71/v76/v80/v88: 'rankeando' | 'ranqueado' | 'monitoramento' | 'recuperacao' | 'catalogo' (idx_ranking_ads_fase)
ranqueado_em TIMESTAMPTZ                            -- v71: quando passou pra fase 2
monitoramento_started_at TIMESTAMPTZ                -- v77: quando entrou em fase 'monitoramento' (nil se nunca entrou); rastreia dias em monitoramento no card
recuperacao_started_at TIMESTAMPTZ                  -- v80: quando entrou em fase 'recuperacao'; separa as vendas "depois da intervenção" (vendas_na_fase) e ancora a idempotência do alerta sem_resultado
catalogo_started_at TIMESTAMPTZ                     -- v88: quando entrou em fase 'catalogo' (Buy Box); mesmo padrão de monitoramento_started_at/recuperacao_started_at, nunca limpo ao sair
nivel INT DEFAULT 1                                 -- v78: nível de progressão (1 + sales_count / 10), mostrado em RANQUEADO
ciclo INT DEFAULT 1                                -- v72: ciclo atual de rankeamento (1,2,3…); só em fase 'rankeando'
campanha_nome TEXT                                 -- v74: nome da campanha de ADS do ciclo (MANUAL; substituiu o campo ADS R$)
ads_investido, roas, orcamento_diario NUMERIC      -- v72: métricas de ADS do ciclo (roas/orçamento MANUAIS; ads_investido legado, fora do card)
preco_anterior, preco_atual NUMERIC                -- v73: transição de preço do ciclo (MANUAIS; ao trocar ciclo, atual→anterior)
ciclo_iniciado_em TIMESTAMPTZ DEFAULT now()        -- v72: início do ciclo atual (backfill=started_at)
milestone_every INT DEFAULT 5                       -- marco a cada N vendas
started_at, created_at, updated_at TIMESTAMPTZ
-- idx_ranking_ads_active

ranking_events:
id SERIAL PK, ranking_ad_id INT FK ranking_ads ON DELETE CASCADE, ml_id TEXT
event_type TEXT   -- venda|preco|estoque|status|qualidade|buybox|visitas|marco|destaque|esfriou|sem_resultado (v80)
message TEXT, detail JSONB, created_at TIMESTAMPTZ
tg_pendente BOOLEAN NOT NULL DEFAULT false  -- v121: aviso que caiu no silêncio, ainda não enviado (índice parcial ranking_events_tg_pendente_idx)
-- detail.fase (venda, desde v120+): estágio no momento da venda
-- event_type também: entrou|fase|pausa|marco_cfg|ads|ciclo|nota|link (v121, ações do card)
-- idx_ranking_events_ad (ranking_ad_id, created_at DESC)

ranking_notes:  -- v76: log de alterações/anotações por card (usado no estágio Monitoramento)
id SERIAL PK, ranking_ad_id INT FK ranking_ads ON DELETE CASCADE
texto TEXT NOT NULL, created_at TIMESTAMPTZ
tipo TEXT                                          -- v80: titulo|keywords|fotos|descricao|preco|ads|atributos|frete|outro. NULL = anotação livre (v76)
baseline JSONB                                     -- v80: métricas no momento da intervenção {visitas,conversao,score,vendas,preco,at}; o efeito é calculado na LEITURA (atual − baseline), não gravado
-- idx_ranking_notes_ad (ranking_ad_id, created_at DESC)

ranking_ad_links:  -- v75: ml_id extra vinculado a um card (anúncio de catálogo + tradicional do mesmo produto)
id SERIAL PK, ranking_ad_id INT FK ranking_ads ON DELETE CASCADE
ml_id TEXT NOT NULL UNIQUE      -- ml_id vinculado; venda dele conta no card principal
tipo TEXT DEFAULT 'catalogo', created_at TIMESTAMPTZ
-- idx_ranking_ad_links_ad (ranking_ad_id)

ranking_ciclos:  -- v72: histórico dos ciclos encerrados (1 linha por "Novo ciclo")
id SERIAL PK, ranking_ad_id INT FK ranking_ads ON DELETE CASCADE
ciclo INT                                          -- número do ciclo encerrado
campanha_nome TEXT                                 -- v74: snapshot do nome da campanha
ads_investido, roas, orcamento_diario NUMERIC      -- snapshot dos manuais do ciclo
preco_anterior, preco_atual NUMERIC                -- v73: snapshot da transição de preço do ciclo
sales_count INT, faturamento NUMERIC               -- vendas e faturamento ACUMULADOS no momento da troca (soma dos ranking_events)
iniciado_em, encerrado_em, created_at TIMESTAMPTZ
-- idx_ranking_ciclos_ad (ranking_ad_id, ciclo DESC)

ranking_ads_alerts:  -- v79: avisos agendados de revisão de ADS
id SERIAL PK, ranking_ad_id INT FK ranking_ads ON DELETE CASCADE
scheduled_at TIMESTAMPTZ NOT NULL                 -- quando disparar o alerta
message TEXT                                       -- observação opcional do usuário
notified_at TIMESTAMPTZ                           -- NULL até o job sincronizar e enviar via Telegram
created_at, updated_at TIMESTAMPTZ
-- UQ (ranking_ad_id, scheduled_at) — impede duplicatas
-- idx_ranking_alerts_scheduled (scheduled_at, notified_at) WHERE notified_at IS NULL
```
Preenchidas por `server/src/ranking.js` (hooks no `handleOrder`/`handleItem` + job `sync-ranking`). Lidas por `/api/ranking/*`.

### `business_insights` — status das Ações Recomendadas (Inteligência de Margem, v83)
```
id SERIAL PK
item_id TEXT NOT NULL, tipo TEXT NOT NULL             -- mesma dupla de acoes[].item_id/tipo (routes/bi.js) — identidade estável entre recálculos
status TEXT DEFAULT 'pendente'                        -- pendente | em_andamento | concluida | descartada
nota TEXT, updated_by TEXT                            -- staff_user_name de quem mudou por último
created_at, updated_at TIMESTAMPTZ
concluida_em TIMESTAMPTZ                              -- v87: CARIMBO de quando entrou em 'concluida' (nunca
                                                       -- valor calculado). NULL sempre que sai de 'concluida'
                                                       -- de novo — reentrar depois começa janela nova, não
                                                       -- reaproveita a antiga. Reenviar status='concluida' com
                                                       -- o status já concluída (ex.: só editando nota) NÃO
                                                       -- reseta o carimbo. Alimenta o antes×depois OBSERVADO
                                                       -- de GET /margem/acoes-feedback. Ver business-rules.md.
-- UQ (item_id, tipo)
-- idx_business_insights_item (item_id)
```
As ações em si (`acoes[]` de `GET /api/bi/margem`) continuam 100% recalculadas a cada request, nunca persistidas — só o status marcado manualmente pela analista é gravado aqui. Sem coluna de histórico de transições nem valor de resultado real congelado — o efeito antes×depois (v87) é sempre recalculado a partir de `concluida_em` + os pedidos crus, nunca uma "verdade" gravada. Lida/escrita por `GET`/`PATCH /api/bi/margem/acoes-status`, feedback em `GET /api/bi/margem/acoes-feedback`.

### `pricing_category_fees` — v90: tarifa % do Mercado Livre por categoria (Analista Ecom, ver `modules.md`)
```
category_id TEXT PK                                   -- ex. 'MLB1276', mesmo id de items.category_id
category_name TEXT                                    -- cacheado no momento do cadastro (evita lookup toda leitura)
fee_percentage NUMERIC NOT NULL
created_at, updated_at TIMESTAMPTZ DEFAULT now()
```
Tarifa é política do próprio Mercado Livre POR CATEGORIA — vale pra qualquer loja que liste ali, por isso não é por `store_id`. Categoria sem linha aqui = `tarifa_ausente=true` em `analistaEcom.js` (nunca assume uma % default). Custo/frete/margem alvo viraram override POR ANÚNCIO em `items` (v91/v93, ver acima) quando cadastrados, senão caem nos 3 escalares globais em `app_config` (sem migration pra eles). CRUD da tarifa via `POST`/`DELETE /api/bi/analista-ecom/tarifas-categoria*`.

### `category_names_cache` — v92: nome REAL da categoria do Mercado Livre (Analista Ecom, ver `modules.md`/`workers.md`)
```
category_id TEXT PK
name        TEXT NOT NULL
updated_at  TIMESTAMPTZ DEFAULT now()
```
Mesmo padrão de cache-por-categoria de `category_attributes_cache` (v25), mas SEM expiração — nome de categoria do ML praticamente não muda, então só busca de novo se ainda não tem linha (nunca rechama a API só pra confirmar o mesmo valor). Populado por `getCategoryName()` dentro do job `sync-seo-score` (`worker.js`), que já itera categoria por item todo dia — nunca por uma rota HTTP de leitura (regra de arquitetura: `mlClient.js` só é chamado do worker ou de ações pontuais, nunca de leitura de listagem). `GET /api/bi/analista-ecom` faz `COALESCE(cnc.name, pcf.category_name)` — o nome real do ML tem prioridade sobre o texto livre digitado ao cadastrar uma tarifa; sem nenhum dos dois cacheados ainda, o filtro cai no `category_id` numérico cru.

### `push_subscriptions` — v116: aparelhos inscritos no push da página Dívidas do Dia (ver `workers.md`, `checkDividasPush`)

`migrate-v116.sql`. Uma linha por navegador/aparelho (`PushSubscription`): `endpoint TEXT UNIQUE` (URL do serviço de push do Google/Apple/Mozilla), `p256dh`, `auth` (chaves do navegador pra criptografar), `topico` (`'dividas'`, índice), `user_agent`, `created_at`, `last_success_at`, `fail_count`, `last_error`. Gravada por `POST /api/financeiro/push/inscrever` (upsert por `endpoint`, zera `fail_count`); apagada por `/cancelar` ou quando o envio volta 404/410 (o navegador desfez a inscrição). As chaves VAPID do servidor ficam em `app_config` (`push_vapid_public`, `push_vapid_private`), geradas por `pushService.chaves()` no 1º uso — nenhum passo no `.env`.

### `return_videos` / `video_links` — v117: vídeo de devolução + link público de vídeo (ver `embalagem.md`)

`migrate-v117.sql`. **`return_videos`**: um vídeo gravado na página Devoluções — `return_id` (= `returns.id`, sem FK de propósito), `order_id`/`claim_id` (copiados de `returns` no upload), `file_path`, `mime` (`video/mp4`|`video/webm`), `file_size`, `duration_seconds`, `staff_user_name`, `observacao`, `created_at`; índices em `return_id` e `created_at`. Apagado aos 90 dias por `cleanupReturnVideos`. **`video_links`**: `token` (PK, 32 hex aleatórios), `tipo` (`devolucao`|`embalagem`), `video_id` (`return_videos.id` ou `packing_videos.id`), `UNIQUE(tipo, video_id)` — 1 link por vídeo; órfãos (vídeo apagado) limpos pelo mesmo job.

### `conta_saldos_informados` — v118: saldo REAL das contas bancárias, digitado por quem paga (ver `business-rules.md`)

`migrate-v118.sql`. Uma linha por informe (histórico): `conta_id` (TEXT = `contas_bancarias.id` do Supabase), `valor` NUMERIC(14,2), `informado_em` (default now()), `informado_por`. Índice `(conta_id, informado_em DESC)` — a rota usa o mais recente por conta (`DISTINCT ON`). Fica no Postgres do sistema (não no Supabase do Financeiro) porque é dado operacional desta tela, não do ERP.

### `buybox_mudancas` / `buybox_alerta_estado` — v119: Buy Box no Telegram (ver `workers.md`)

`migrate-v119.sql`. **`buybox_mudancas`**: uma linha por alteração detectada ao gravar `catalog_competition` (`catalogCompetition.js` → `buyboxMudancas.detectarMudancas`): `store_id`, `item_id`, `tipo` (`status`|`preco_vencedor`|`novo_vencedor`|`seu_preco`), `de`, `para` (texto), `created_at`, `enviado_em` (NULL = pendente; índice parcial nos pendentes). **`buybox_alerta_estado`**: `item_id` PK, `chave` (ganhando/perdendo/compartilhando/sem_concorrencia) e `reportado_em` do último relatório das 08:30 — base do bloco "mudou desde o último relatório".

### `telegram_mensagens` — v120: cópia de TODA mensagem do Telegram pra Tela Telegram (TV)

`migrate-v120.sql`. Uma linha por mensagem: `id` BIGSERIAL, `topico` (`tg_*`, `bot`, `teste`…), `texto` (até 8.000 chars, HTML do Telegram), `html` (bool — `false` = texto puro), `direcao` (`saida` = o sistema mandou | `entrada` = comando que chegou no bot), `autor` (nome de quem mandou o comando), `imagem` (v126, `migrate-v126.sql`: URL da foto do anúncio no "🛒 Nova venda!" ML/Shopee — só a tela mostra; o Telegram recebe só texto), `criado_em`. Índice `criado_em DESC`. Gravada por `telegramLog.registrarMensagem` depois de cada envio que deu certo. Apagada aos 30 dias (`cleanupTelegramMensagens`, 03:55).

**v134** (`migrate-v134.sql`): + `item_id` TEXT (MLB do anúncio) — preenchido só na "Nova venda!" do ML (`fotoVenda.itemId` em `handleOrder` → `notify.js` `extra.itemId` → `registrarMensagem({itemId})`); a Tela Telegram transforma a foto em link pro Raio-X do anúncio. Mensagens antigas/outros tópicos ficam NULL.

### `ia_estrategista_analises` / `ia_estrategista_acoes` — v122: IA Estrategista (ver `modules.md`)

`migrate-v122.sql`. **`ia_estrategista_analises`**: cada GERAR NOVA ANÁLISE (LLM) — `ranking_ad_id` (sem FK, histórico sobrevive à remoção do card), `ml_id`, `periodo_dias`, `input_hash` (sha1 do contexto enviado à IA — mesma entrada em 24h reaproveita), `prioridade`, `categoria` (A–G), `diagnostico` JSONB (snapshot do motor), `ia` JSONB (resposta), `modelo`, `criado_por`, `created_at`; índice `(ranking_ad_id, created_at DESC)`. **`ia_estrategista_acoes`**: recomendação registrada — `ranking_ad_id`, `ml_id`, `produto`, `analise_id`, `categoria`, `problema`, `acao`, `responsavel`, `status` (`pendente`\|`em_execucao`\|`concluida`\|`descartada`, CHECK), `observacao` (o que foi feito), `resultado_observado`, `executada_em` (carimbo da conclusão, mesma regra de `business_insights.concluida_em`), `criado_por`, `created_at`, `updated_at`; índices `(ranking_ad_id, created_at DESC)` e `status`. **v123** (`migrate-v123.sql`): `status_desde` (quando entrou no status atual — base da cobrança de ação parada; não muda ao editar observação/resultado), `resultado_auto_em` (quando o sistema lançou sozinho o antes × depois, 1 vez por conclusão; zera ao concluir de novo). **`ia_estrategista_estado`**: `ranking_ad_id` PK, `prioridade`, `atualizado_em` — última prioridade conhecida, detecta "entrou em Crítico (80+)".

### `frases_do_dia` — v124: frase do dia da Tela Telegram

`migrate-v124.sql`. `dia` DATE PK (fuso SP), `frase`, `origem` (`ia` | `reserva`), `created_at`. Gerada na 1ª vez que o painel é pedido no dia (`fraseDoDia.obterFraseDoDia`); o histórico inteiro é usado pra garantir que nunca repete (comparação normalizada sem acento/pontuação).

### `ofx_contas` / `ofx_importacoes` / `ofx_lancamentos` / `ofx_regras` / `ofx_resumos_mensais` / `ofx_analises_ia` — v127: Extrato Bancário (OFX)

`migrate-v127.sql`, Postgres do servidor (não Supabase). Detalhes e regras em `extrato-ofx.md`.
- `ofx_contas` (id, banco_id, banco_nome, agencia, conta, tipo_conta, apelido) — UNIQUE (banco_id, agencia, conta), com `''` no lugar de NULL.
- `ofx_importacoes` (conta_id, arquivo_nome, dt_inicio, dt_fim, saldo_final, saldo_final_em, lidos, novos, importado_por, importado_em) — 1 por conta de cada arquivo.
- `ofx_lancamentos` (conta_id, chave, fitid, data, valor com sinal, mes_competencia [v129, NULL = mês da data], tipo, descricao, contraparte, contraparte_chave, categoria, categoria_origem auto|aprendido|manual, importacao_id) — UNIQUE (conta_id, chave); índices em data, (conta_id, data), contraparte_chave.
- `ofx_regras` (contraparte_chave PK, categoria, apelido, atualizado_por, atualizado_em) — o que o usuário ensinou.
- `ofx_resumos_mensais` (mes, conta_id [0 = todas] PK; entradas, saidas, resultado, saldo_inicial, saldo_final, menor_saldo, tarifas, lancamentos, sem_categoria, categorias JSONB, alertas [v128], atualizado_em) — visão mês a mês salva.
- `ofx_analises_ia` (mes, conta_id PK; analise JSONB {pontos, recomendacoes}, modelo, gerado_em).
- `ofx_categorias_custom` (v133): id TEXT PK (`u_…`), nome, ico, sentido (`entrada`\|`saida`), criado_por, criado_em — categorias criadas pelo usuário, somadas às fixas de `ofxCategorias.js` (ver `extrato-ofx.md`).


### `ads_item_metrics` / `ads_sync_lojas` — v142: ADS (Product Ads) por anúncio (v197.37)

`migrate-v142.sql`. Preenchidas 1×/dia pelo worker (`syncAdsItens`, ver `workers.md`).
- `ads_item_metrics` (item_id PK, store_id, advertiser_id, campaign_id, campaign_name, campaign_status, ad_status, daily_budget, acos_target, strategy, cost_7d, clicks_7d, prints_7d, units_7d [diretas+indiretas], amount_7d [receita atribuída], acos_7d [% como o ML devolve], periodo_de, periodo_ate, atualizado_em) — 7 dias FECHADOS. A loja é regravada inteira a cada sync (anúncio que saiu do ADS some). Índice `(store_id)`.
- `ads_sync_lojas` (store_id PK, advertiser_id, itens, campanhas, erro, atualizado_em) — diferencia "📣 fora de campanha" (loja sincronizada, item ausente) de "ainda não sincronizado" (sem linha → mensagem não mostra ADS).


### `ads_campanhas` / `ads_item_dia` / `ads_sync_dias` / `ads_ia_analises` — v143: página ADS Campanha ML (v197.38)

`migrate-v143.sql` (+ chaves `app_config` `ads_metas` = `{"acos_max":5,"roas_meta":20,"gasto_min_sem_venda":20,"cpc_alta_pct":30,"conv_queda_pct":40}` e `tg_ads='true'`).
- `ads_campanhas` (campaign_id PK, store_id, advertiser_id, nome, status, strategy, acos_target, roas_target, budget, daily_budget, criada_em, alterada_em, atualizado_em) — metadados da API, upsert a cada sync.
- `ads_item_dia` (PK `(dia, item_id)`; store_id, campaign_id, prints, clicks, cost, direct_amount, indirect_amount, total_amount, direct_units, indirect_units, units, atualizado_em) — métricas DIÁRIAS por anúncio. Reprocessar um dia apaga e regrava a loja/dia numa transação (nunca duplica); linhas com tudo zerado não são gravadas. Índices `(store_id, dia)`, `(campaign_id, dia)`. Campanha = soma dos anúncios dela.
- `ads_sync_dias` (PK `(store_id, dia)`; anuncios, erro, atualizado_em) — última sincronização de cada loja/dia (data/hora mostrada na tela; base do backfill: só busca o que falta).
- `ads_ia_analises` (escopo PK `de|ate|loja`, analise JSONB, base JSONB, modelo, gerado_em) — última análise do Analista de ADS.

### `devolucao_provas` / `devolucao_prova_anexos` / `devolucao_prova_historico` — v144: Devoluções → Provas / Recuperação (v197.57)

`migrate-v144.sql`. O detalhe das regras está em `devolucao-provas.md`.

**`devolucao_provas`**: uma ocorrência por pedido. Índice único parcial `uidx_devprovas_order (order_id) WHERE apagado_em IS NULL`.
- Ligação com o pedido: `return_id` (sem FK), `store_id`, `order_id`, `claim_id`, `item_id`, `sku`, `comprador`.
- Conteúdo: `titulo`, `motivo` (CHECK, 10 motivos), `contra_prova`, `o_que_houve`, `video_link` (Google Drive).
- `status`: CHECK com 6 valores.
- Dinheiro: `prejuizo`, `valor_recuperado`.
- Datas: `data_ocorrencia` e `data_conclusao` (DATE), `prazo_contestacao` (timestamptz, manual), `contestacao_em`.
- `afetou_reputacao` ('sim'/'nao'/NULL).
- Pessoas: `criado_por`, `analisado_por`, `atualizado_por`.
- Exclusão lógica: `apagado_em`, `apagado_por`.

**`devolucao_prova_anexos`**: evidências, com FK em cascata.
- Tipo e arquivo: `tipo` ('foto'/'video'/'documento'), `file_path`, `mime`, `sha256`, `legenda`, `ordem`.
- `token` UNIQUE: identifica o arquivo no link temporário.
- Exclusão lógica: `apagado_em`, `apagado_por`.
- `expurgado_em`: o arquivo foi apagado do disco (vídeo após 3 meses).

**`devolucao_prova_historico`**: auditoria e chamados. Só recebe INSERT.
- `tipo`: criada/alteracao/status/anexo/chamado/nota/excluida.
- Também grava `descricao`, `chamado_numero`, `dados` (jsonb `{campo:[antes,depois]}`) e `usuario`.

### `devolucao_prova_ia` — v145: Análise IA das Provas (fase 5)

`migrate-v145.sql`. Guarda uma linha por análise (não sobrescreve):
- `prova_id`: FK em cascata.
- `resultado`: jsonb já conferido pelo código.
- `checklist`: jsonb com o checklist do momento da análise.
- `fotos_enviadas`, `modelo`, `usuario`, `created_at`.

A mesma migration troca o CHECK de `devolucao_prova_historico.tipo` para aceitar `'ia'`.

### `devolucao_motivos` — v146: motivos editáveis das Provas

`migrate-v146.sql`. Colunas:
- `chave` PK (slug);
- `label` UNIQUE;
- `ordem`: os 10 originais vêm primeiro (1–9, "Outro" = 999); os novos têm ordem 100;
- `ativo`, `criado_por`, `created_at`.

A migration troca o CHECK de `devolucao_provas.motivo` (v144) pela FK `devolucao_provas_motivo_fk` (ON UPDATE CASCADE). Os 10 motivos da base entram como semente.

### `devolucao_provas` — v147: `alerta_48h_em`, `alerta_12h_em`

Colunas TIMESTAMPTZ que guardam o dedup dos alertas de prazo no Telegram (`provasAlerta.alertaPrazos`).

### `devolucao_provas` — v148: resultado e reputação vindos do ML

Colunas novas:
- `ml_resultado` (JSONB): sugestão quando a reclamação fecha.
- `ml_resultado_em`.
- `ml_reputacao_bruto` (JSONB): resposta crua da API de reputação.
- `ml_reputacao_em`: última consulta.

Detalhes em `devolucao-provas.md`.

### `anuncio_feedbacks` + função `relatorio_anuncios` + visão `vw_anuncio_problemas` — v149

**`anuncio_feedbacks`**: erros anotados por anúncio.
- Identificação: `item_id`, `store_id`, `sku`, `titulo`.
- Conteúdo: `categoria` (CHECK com 11), `descricao`, `origem` (equipe/devolucao/claude/sistema), `order_id`, `prova_id`.
- Andamento: `status` (pendente/em_correcao/corrigido/descartado), `correcao`, `criado_por`, `resolvido_por`, `resolvido_em`, timestamps.

**`relatorio_anuncios(p_de date, p_ate date, p_store bigint)`**: função SQL STABLE, relatório por anúncio. É a fonte única da sub-aba Anúncios e do MCP. Colunas descritas em `devolucao-provas.md`.

**`vw_anuncio_problemas`**: últimos 90 dias, só com `pontos > 0`.

### `devolucao_provas.intervencao_em` — v150

Data da 1ª ação de uma pessoa na ocorrência. NULL + `criado_por='sistema'` = criada pelo sistema e ainda intocada; ela fica na lista "sem prova". A migration preenche o retroativo e cria o índice parcial `idx_devprovas_aguardando`.

### `devolucao_provas.anotacoes_internas` — v151

Texto interno da equipe. Fica fora do PDF e da IA.

### `devolucao_situacoes` + `devolucao_provas.situacao` — v152

Status personalizados. Colunas:
- `chave` PK;
- `label` UNIQUE, com CHECK de 3 a 30 caracteres;
- `status_base`: CHECK entre os 6 status;
- `ordem`, `ativo`, `criado_por`.

`devolucao_provas.situacao` tem FK para a tabela (ON UPDATE CASCADE). O retroativo preenche `situacao = status`.

### Status `aguardando_devolucao` + `devolucao_provas.aguardando_desde` — v153
- 7º status base `aguardando_devolucao` (CHECK de `devolucao_provas.status` e de `devolucao_situacoes.status_base` recriados com ele).
- Situações novas: `aguardando_devolucao` "Aguardando devolução" e `produto_recebido` "Produto recebido" (→ devolução concluída).
- v154: situação `recebido_com_prejuizo` "Recebido com prejuízo" (→ prejuízo confirmado).
- v164: `fornecedor_itens.ordem` (1 principal, 2 alternativo; CHECK) e PK trocada para `(item_id, ordem)` — 2º fornecedor por anúncio.
- v165: `items.ncm` (TEXT, 8 dígitos sem pontos, CHECK `items_ncm_ck`) e `items.ncm_updated_at` — NCM preenchido à mão no card Cadastro fiscal da Análise Tributária.
- v166: tabela `tributario_pgdas` (PK `cnpj_base` 8 dígitos + `periodo` AAAA-MM; `rbt12`, `receita`, `das`, `pis_cofins`, `receitas` JSONB {mês: receita}, `origem` pdf/manual, `enviado_por`, `updated_at`) — só os números do extrato do Simples; o PDF não é guardado.
- v163: `assistente_acompanhamentos` (id, card_id, tipo, acao, item_id, item_titulo, usuario, feito_em, medir_em, antes jsonb, depois jsonb, medido_em; índices parcial `medir_em WHERE medido_em IS NULL` e `medido_em DESC`) e `pedidos_compra` (id, fornecedor_id ON DELETE SET NULL, fornecedor_nome, status enviado|confirmado|chegou|concluido|cancelado, itens jsonb [{item_id,titulo,qtd,estoque_no_pedido}], para, assunto, corpo, via sistema|manual, email_id, enviado_em, enviado_por, prazo_previsto, confirmado_em, chegou_em, concluido_em, cancelado_em, obs, atualizado_em; índice parcial dos abertos) — fase 4 da Central do Assistente.
- v162: `fornecedores` (id, nome único sem caixa, email, contato, telefone, prazo_dias, obs, criado_em, atualizado_em) e `fornecedor_itens` (item_id PK → fornecedor_id ON DELETE CASCADE, ligado_por, ligado_em) — pedido ao fornecedor da Central do Assistente.
- v161: `assistente_rascunhos` (id, tipo resposta|titulo, ref, texto, texto_final, extra jsonb, status rascunho|publicado|usado|descartado, modelo, criado_por, decidido_por, criado_em, decidido_em; índice (tipo, ref, criado_em DESC)) — rascunhos da IA da Central do Assistente.
- v160: `assistente_acoes` (card_id PK, acao feito|silenciado, assinatura, ate, usuario, atualizado_em) e `assistente_historico` (id, card_id, tipo, titulo, acao, usuario, criado_em; índice criado_em DESC) — Central do Assistente (`assistente.md`).
- v159: `ads_campanha_dia` (campaign_id, dia PK; store_id, prints, impression_share, top_impression_share, lost_by_budget, lost_by_rank em %, atualizado_em; índice (store_id, dia)) — disputa por impressões por campanha/dia (sync de ADS).
- v158: `app_config` key `provas_inicio_controle` = '2026-12-11' (data de início do controle das Provas).
- v157: tabela `devolucao_modelos_texto` (id, titulo 3–80, texto 10–6000, tipo mensagem_ml|contraprova, funcionou, ativo, usos, criado_por, created_at; índice (tipo, ativo)) + `devolucao_provas.mensagem_ml TEXT`.
- v156: índice `idx_orders_pack_id ON orders ((raw_data->>'pack_id')) WHERE ... IS NOT NULL` — busca por nº do pacote sem varrer `orders` (antes ~4 s em produção).
- v155: `full_manual TEXT` ('sim'/'nao'; NULL = automático). Venda Full efetiva = `full_manual` ou, sem ele, `orders.shipping_type LIKE '%fulfillment%'` (calculado na leitura: `is_full`, `full_auto`).
- `aguardando_desde DATE`: dia em que entrou em aguardando devolução (preenchido pela regra; fica como histórico).
