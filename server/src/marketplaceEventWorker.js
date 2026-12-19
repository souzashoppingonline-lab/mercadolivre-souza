// Consome eventos padronizados publicados por EventSources de marketplace
// (hoje: AmazonPollingEventSource e ShopeePollingEventSource, uma instância
// por conta cadastrada em `stores`) em filas BullMQ próprias por marketplace,
// totalmente desacopladas do dispatch table `handlers`/`processJob` do
// Mercado Livre em worker.js — este arquivo não altera nenhuma linha do
// pipeline ML existente.
// Ver .claude/decisions.md ("Marketplace Engine — EventSource").
const { Worker } = require('bullmq');
const IORedis = require('ioredis');
const env = require('./config/env');
const pool = require('./db/pool');
const redis = require('./db/redis');
const { publish } = require('./ws/hub');
const { tgNotify } = require('./notify');
const ranking = require('./ranking');
const taskEngine = require('./taskEngine'); // v97 — cartões automáticos da Agenda Trello pra Shopee (estoque/venda forte)
const { Scheduler } = require('./marketplaces/Scheduler');
const { AmazonPollingEventSource } = require('./marketplaces/amazon/AmazonPollingEventSource');
const { ShopeePollingEventSource } = require('./marketplaces/shopee/ShopeePollingEventSource');
const { TiktokPollingEventSource } = require('./marketplaces/tiktok/TiktokPollingEventSource');
const { MockClient, MockEventSource } = require('./marketplaces/mock/mockProvider');

const AMAZON_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15min — ajustável sem tocar no restante do pipeline
const SHOPEE_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15min — mesmo intervalo da Amazon na fase 1 (polling)
const TIKTOK_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15min — mesmo padrão de Amazon/Shopee; webhook (tempo real) já cobre o essencial
const MOCK_POLL_INTERVAL_MS = 2 * 60 * 1000; // 2min — mais rápido para dar feedback visível em dev
const SHOPEE_CHAT_INTERVAL_MS = 10 * 60 * 1000; // 10min — poll de mensagens não lidas do chat Shopee
const SHOPEE_CATALOG_INTERVAL_MS = Number(process.env.SHOPEE_CATALOG_INTERVAL_MS || 30 * 60 * 1000); // 30min — sync do catálogo (Product API)
const SHOPEE_PROMO_INTERVAL_MS = Number(process.env.SHOPEE_PROMO_INTERVAL_MS || 60 * 60 * 1000); // 1h — sync de promoções (alerta de vencimento é checkShopeeCampanhasVencendo, worker.js, 1x/dia)
const SHOPEE_VIOLATIONS_INTERVAL_MS = Number(process.env.SHOPEE_VIOLATIONS_INTERVAL_MS || 6 * 60 * 60 * 1000); // 6h — anúncios banidos por violação não mudam de status de repente, não precisa da mesma frequência do catálogo (30min)
const SHOPEE_VENDA_FORTE_INTERVAL_MS = Number(process.env.SHOPEE_VENDA_FORTE_INTERVAL_MS || 4 * 60 * 60 * 1000); // 4h — mesmo ritmo do syncTopVendas (ML), pra Agenda Trello (v97)
const SHOPEE_RETURNS_INTERVAL_MS = Number(process.env.SHOPEE_RETURNS_INTERVAL_MS || 60 * 60 * 1000); // 1h — sync de devoluções/reembolsos
const SHOPEE_RETURNS_LOOKBACK_DAYS = Number(process.env.SHOPEE_RETURNS_LOOKBACK_DAYS || 180); // histórico de devoluções (varrido em janelas de 15d)

// AMAZON_ENV=mock troca o cliente/EventSource real por um que fabrica pedidos
// de teste variados, sem depender do sandbox estático da Amazon (que só
// devolve um pedido fixo). Ver .claude/amazon.md.
// SEGURANÇA: o mock só liga com opt-in EXPLÍCITO (AMAZON_MOCK_ENABLED=true) —
// ter AMAZON_ENV=mock sozinho NÃO gera mais pedido de teste (evita vender
// fake em produção quando esquecem o .env em mock). Ver .claude/decisions.md.
const mockRequested = env.amazon?.env === 'mock';
const isMock = mockRequested && process.env.AMAZON_MOCK_ENABLED === 'true';

// Client Amazon (ou mock) por conta — chave é `stores.id`, não o código do
// marketplace, porque pode haver várias contas Amazon simultâneas. Populado
// em startMarketplaceEventWorkers() a partir das linhas de `stores` com
// marketplace_id=AMAZON.
const clients = new Map();

// Mesma ideia, mapa separado para contas Shopee (marketplace_id=SHOPEE).
const shopeeClients = new Map();

// Mesma ideia, mapa separado para contas TikTok Shop (marketplace_id=TIKTOK).
const tiktokClients = new Map();

// Vocabulário compartilhado de `orders.status` — ajuste fino de quais status
// da Amazon contam como "pago" fica para quando pedidos reais de sandbox/
// produção começarem a chegar (hoje sandbox só devolve dados de teste estáticos).
function mapAmazonStatus(orderStatus) {
  switch (orderStatus) {
    case 'Shipped':
    case 'PartiallyShipped':
    case 'Unshipped':
      return 'paid'; // Amazon só libera o pedido para o seller depois do pagamento capturado
    case 'Canceled':
      return 'cancelled';
    case 'Pending':
      return 'pending';
    default:
      return (orderStatus || '').toLowerCase();
  }
}

async function handleOrderEvent(evt) {
  const client = clients.get(evt.storeId);
  if (!client) { console.warn(`[marketplace-worker] sem client para storeId=${evt.storeId}`); return; }

  const { rows: mp } = await pool.query(`SELECT id FROM marketplaces WHERE code = $1`, [evt.marketplace]);
  const marketplaceId = mp[0]?.id;
  if (!marketplaceId) { console.warn(`[marketplace-worker] marketplace ${evt.marketplace} não cadastrado`); return; }

  const orderResp = await client.getOrder(evt.resourceId);
  const o = orderResp?.payload || orderResp;
  if (!o?.AmazonOrderId) { console.warn(`[marketplace-worker] resposta sem AmazonOrderId para ${evt.resourceId}`); return; }

  const status = mapAmazonStatus(o.OrderStatus);
  const totalAmount = Number(o.OrderTotal?.Amount || 0);

  const { rows: prevRows } = await pool.query(`SELECT status FROM orders WHERE ml_id = $1`, [o.AmazonOrderId]);
  const previousStatus = prevRows[0]?.status || null;

  await pool.query(
    `INSERT INTO orders (ml_id, marketplace_id, store_id, total_amount, status, date_created, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (ml_id) DO UPDATE SET
       marketplace_id = EXCLUDED.marketplace_id,
       total_amount = EXCLUDED.total_amount,
       status = EXCLUDED.status,
       updated_at = now()`,
    [o.AmazonOrderId, marketplaceId, evt.storeId, totalAmount, status, o.PurchaseDate || null]
  );

  await pool.query(
    `INSERT INTO amazon_order_data (order_id, amazon_order_id, seller_id, fulfillment_channel, order_type, raw_data, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (order_id) DO UPDATE SET
       fulfillment_channel = EXCLUDED.fulfillment_channel,
       order_type = EXCLUDED.order_type,
       raw_data = EXCLUDED.raw_data,
       updated_at = now()`,
    [o.AmazonOrderId, o.AmazonOrderId, evt.sellerId || null, o.FulfillmentChannel || null, o.OrderType || null, JSON.stringify(o)]
  );

  await redis.del('kpis:summary');
  await publish('order_updated', { id: o.AmazonOrderId, status, marketplace: 'AMAZON', storeId: evt.storeId });

  if (status === 'paid' && previousStatus !== 'paid') {
    console.log(`[marketplace-worker] ✅ nova venda Amazon (store_id=${evt.storeId}): ${o.AmazonOrderId} | R$ ${totalAmount}`);
  }
}

// Vocabulário compartilhado de `orders.status` para pedidos Shopee — a
// Shopee só libera o pedido para READY_TO_SHIP depois do pagamento
// confirmado, por isso os status "operacionais" (embalar/enviar/concluído)
// já contam como 'paid' (ver .claude/business-rules.md e 04-Orders.md da
// KB fornecida pelo usuário).
// Status em que o pedido já tem etiqueta/rastreio emitido (tracking existe).
// Antes disso (UNPAID/pago sem preparo) o get_tracking_number vem vazio.
const SHOPEE_SHIPPABLE = new Set(['READY_TO_SHIP', 'PROCESSED', 'RETRY_SHIP', 'SHIPPED', 'TO_CONFIRM_RECEIVE', 'COMPLETED']);

function mapShopeeStatus(orderStatus) {
  switch (orderStatus) {
    case 'READY_TO_SHIP':
    case 'PROCESSED':
    case 'SHIPPED':
    case 'COMPLETED':
      return 'paid';
    case 'CANCELLED':
    case 'IN_CANCEL':
      return 'cancelled';
    case 'UNPAID':
      return 'pending';
    default:
      return (orderStatus || '').toLowerCase();
  }
}

async function handleShopeeOrderEvent(evt) {
  const client = shopeeClients.get(evt.storeId);
  if (!client) { console.warn(`[marketplace-worker] sem client Shopee para storeId=${evt.storeId}`); return; }

  const { rows: mp } = await pool.query(`SELECT id FROM marketplaces WHERE code = $1`, [evt.marketplace]);
  const marketplaceId = mp[0]?.id;
  if (!marketplaceId) { console.warn(`[marketplace-worker] marketplace ${evt.marketplace} não cadastrado`); return; }

  const o = await client.getOrder(evt.resourceId);
  if (!o?.order_sn) { console.warn(`[marketplace-worker] resposta sem order_sn para ${evt.resourceId}`); return; }

  const status = mapShopeeStatus(o.order_status);
  const totalAmount = Number(o.total_amount || 0);

  const { rows: prevRows } = await pool.query(`SELECT status, buyer_state_name FROM orders WHERE ml_id = $1`, [o.order_sn]);
  const previousStatus = prevRows[0]?.status || null;
  const jaTemEstado = !!prevRows[0]?.buyer_state_name;

  await pool.query(
    `INSERT INTO orders (ml_id, marketplace_id, store_id, total_amount, status, date_created, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (ml_id) DO UPDATE SET
       marketplace_id = EXCLUDED.marketplace_id,
       total_amount = EXCLUDED.total_amount,
       status = EXCLUDED.status,
       updated_at = now()`,
    [o.order_sn, marketplaceId, evt.storeId, totalAmount, status, o.create_time ? new Date(o.create_time * 1000) : null]
  );

  // Estado/cidade do comprador (painel Vendas por Estado — DIFAL). Só com
  // SHOPEE_ESTADO_COMPRADOR=true e só 1 vez por pedido (quando ainda não tem
  // estado). Chamada separada e tolerante: se a Shopee recusar o campo sensível,
  // loga e segue — nunca derruba a sincronização do pedido.
  if (env.shopee.estadoComprador && !jaTemEstado) {
    try {
      const reg = await client.getRecipientRegion(o.order_sn);
      if (reg.state || reg.city) {
        await pool.query(
          `UPDATE orders SET buyer_state_name = COALESCE($2, buyer_state_name), buyer_city_name = COALESCE($3, buyer_city_name) WHERE ml_id = $1`,
          [o.order_sn, reg.state, reg.city]);
      }
    } catch (e) { console.warn(`[marketplace-worker] estado Shopee ${o.order_sn}: ${e.message}`); }
  }

  // v191: virou cancelado agora → aviso na hora (mesmo aviso/dedup do ML, canceladosDia.js).
  if (status === 'cancelled' && previousStatus && previousStatus !== 'cancelled') {
    await redis.del('telegram-tela:painel').catch(() => {});
    await require('./canceladosDia').avisarCanceladaNaHora({ pool, redis, tgNotify, mlId: o.order_sn });
  }

  // Busca sob-demanda: rastreio (Embalagem disponível assim que é gerado pela Shopee),
  // financeiro/escrow (líquido+taxas) e status de entrega. Tudo tolerante a falha —
  // nunca quebra o handler; COALESCE no upsert não apaga o que já estava se uma das
  // chamadas vier vazia. Tracking pode estar disponível antes do status READY_TO_SHIP.
  let trackingNumber = null, escrow = null, logisticsStatus = null;
  try { trackingNumber = await client.getTrackingNumber(o.order_sn); }
  catch (e) { console.warn(`[marketplace-worker] tracking Shopee ${o.order_sn}: ${e.message}`); }
  if (SHOPEE_SHIPPABLE.has(o.order_status)) {
    try { escrow = await client.getEscrowDetail(o.order_sn); }
    catch (e) { console.warn(`[marketplace-worker] escrow Shopee ${o.order_sn}: ${e.message}`); }
    try { logisticsStatus = (await client.getTrackingInfo(o.order_sn))?.logistics_status || null; }
    catch (e) { console.warn(`[marketplace-worker] tracking-info Shopee ${o.order_sn}: ${e.message}`); }
  }
  const inc = escrow?.order_income || {};
  const buyerTotal = escrow ? Number(inc.buyer_total_amount ?? 0) : null;
  const commissionFee = escrow ? Number(inc.commission_fee ?? 0) : null;
  const escrowAmount = escrow ? Number(inc.escrow_amount ?? 0) : null;
  const payMethod = escrow ? (inc.buyer_payment_method || null) : null;
  // Taxas líquidas (NET) — valor final descontado após rebates (mudança Shopee
  // dez/2025–fev/2026, ver .claude/shopee.md). NULL quando a API não devolve
  // (pedido/escrow anterior à mudança) → cálculo cai no bruto.
  const num = (v) => (v == null ? null : Number(v));
  const serviceFee = escrow ? num(inc.service_fee) : null;
  const netCommissionFee = escrow ? num(inc.net_commission_fee) : null;
  const netServiceFee = escrow ? num(inc.net_service_fee) : null;
  // seller_product_rebate é um objeto ({amount, *_offset}) — guarda como JSON.
  const sellerRebate = escrow && inc.seller_product_rebate != null ? JSON.stringify(inc.seller_product_rebate) : null;

  await pool.query(
    `INSERT INTO shopee_order_data (order_id, order_sn, shop_id, buyer_username, order_status, raw_data,
        tracking_number, buyer_total, commission_fee, escrow_amount, buyer_payment_method, escrow_raw, logistics_status,
        service_fee, net_commission_fee, net_service_fee, seller_product_rebate, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, now())
     ON CONFLICT (order_id) DO UPDATE SET
       shop_id = EXCLUDED.shop_id,
       buyer_username = EXCLUDED.buyer_username,
       order_status = EXCLUDED.order_status,
       raw_data = EXCLUDED.raw_data,
       tracking_number = COALESCE(EXCLUDED.tracking_number, shopee_order_data.tracking_number),
       buyer_total = COALESCE(EXCLUDED.buyer_total, shopee_order_data.buyer_total),
       commission_fee = COALESCE(EXCLUDED.commission_fee, shopee_order_data.commission_fee),
       escrow_amount = COALESCE(EXCLUDED.escrow_amount, shopee_order_data.escrow_amount),
       buyer_payment_method = COALESCE(EXCLUDED.buyer_payment_method, shopee_order_data.buyer_payment_method),
       escrow_raw = COALESCE(EXCLUDED.escrow_raw, shopee_order_data.escrow_raw),
       logistics_status = COALESCE(EXCLUDED.logistics_status, shopee_order_data.logistics_status),
       service_fee = COALESCE(EXCLUDED.service_fee, shopee_order_data.service_fee),
       net_commission_fee = COALESCE(EXCLUDED.net_commission_fee, shopee_order_data.net_commission_fee),
       net_service_fee = COALESCE(EXCLUDED.net_service_fee, shopee_order_data.net_service_fee),
       seller_product_rebate = COALESCE(EXCLUDED.seller_product_rebate, shopee_order_data.seller_product_rebate),
       updated_at = now()`,
    [o.order_sn, o.order_sn, client.cfg?.shopId || null, o.buyer_username || null, o.order_status || null, JSON.stringify(o),
     trackingNumber, buyerTotal, commissionFee, escrowAmount, payMethod, escrow ? JSON.stringify(escrow) : null, logisticsStatus,
     serviceFee, netCommissionFee, netServiceFee, sellerRebate]
  );

  await redis.del('kpis:summary');
  await publish('order_updated', { id: o.order_sn, status, marketplace: 'SHOPEE', storeId: evt.storeId });

  if (status === 'paid' && previousStatus !== 'paid') {
    console.log(`[marketplace-worker] ✅ nova venda Shopee (store_id=${evt.storeId}): ${o.order_sn} | R$ ${totalAmount}`);
    // Guard anti-pedido-antigo (mesmo racional do ML em worker.js): só notifica
    // no Telegram se a venda tem < 24h. Sem isso, o polling descobrindo um
    // pedido antigo (previousStatus nulo → 'paid') spammaria o Telegram — foi
    // exatamente o bug que o ML já tinha. create_time vem em segundos (epoch).
    const saleMs = o.create_time ? Number(o.create_time) * 1000 : 0;
    const isRecentEnough = saleMs && (Date.now() - saleMs < 24 * 60 * 60 * 1000);
    if (!isRecentEnough) {
      console.log(`[marketplace-worker] venda Shopee ${o.order_sn} tem mais de 24h — não notifica no Telegram (anti-pedido-antigo)`);
      return;
    }
    // Notifica no Telegram no mesmo tópico das vendas ML (tg_vendas) — respeita
    // o mesmo on/off, silêncio e throttle já configurados pelo usuário.
    try {
      const { rows: sn } = await pool.query(`SELECT nickname FROM stores WHERE id = $1`, [evt.storeId]);
      const loja = sn[0]?.nickname || `loja ${evt.storeId}`;
      const items = Array.isArray(o.item_list) ? o.item_list : [];
      const titulo = items[0]?.item_name || o.order_sn;
      const qtdItens = items.reduce((s, it) => s + (Number(it.model_quantity_purchased) || 0), 0) || items.length;
      const val = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalAmount);
      const tlog = require('./telegramLog'); // foto só na Tela Telegram (v126)
      const imagem = tlog.fotoGrande(items[0]?.image_info?.image_url) || await tlog.imagemDoItem(items[0]?.item_id);
      await tgNotify('tg_vendas', `🛒 <b>Nova venda!</b>\n🛍️ <b>Shopee</b>\n🏪 ${loja}\n📦 ${titulo}\n🔢 <b>${qtdItens} ${qtdItens === 1 ? 'unidade' : 'unidades'}</b>${items.length > 1 ? ` · ${items.length} produtos` : ''}\n💰 ${val}\n🔖 Pedido: ${o.order_sn}`, { imagem, itemId: items[0]?.item_id || null }); // itemId → foto abre o Raio-X (v189)
    } catch (e) {
      console.error('[marketplace-worker] tgNotify Shopee erro:', e.message);
    }
    // Rankeamento: se algum item deste pedido Shopee está em rankeamento, registra
    // a venda (tela + Telegram + marco), igual ao ML. Valor da linha = preço × qtd.
    for (const it of (Array.isArray(o.item_list) ? o.item_list : [])) {
      const mlId = it.item_id != null ? String(it.item_id) : null;
      if (!mlId) continue;
      const qtd = Number(it.model_quantity_purchased) || 1;
      const preco = Number(it.model_discounted_price ?? it.model_original_price ?? 0);
      try {
        await ranking.onSale({
          mlId, order: { id: o.order_sn },
          valorNum: preco * qtd,
          comprador: o.buyer_username || '—',
          saleDate: o.create_time ? new Date(Number(o.create_time) * 1000) : null,
        });
      } catch (e) { console.error('[ranking] onSale Shopee falhou:', e.message); }
    }
  }
}

// Vocabulário compartilhado de `orders.status` pra pedidos TikTok Shop.
// ⚠️ Valores de order_status a confirmar contra uma resposta real (ver
// .claude/tiktok.md) — os usados aqui seguem o vocabulário documentado
// publicamente (AWAITING_SHIPMENT/IN_TRANSIT/DELIVERED/COMPLETED/CANCELLED).
// Enum de order_status DOCUMENTADO PELA TIKTOK (Order API overview, doc
// oficial) — 9 valores, com definição e máquina de estados completa:
// UNPAID → ON_HOLD → AWAITING_SHIPMENT → [PARTIALLY_SHIPPING] →
// AWAITING_COLLECTION → IN_TRANSIT → DELIVERED → COMPLETED, com CANCELLED
// alcançável de vários pontos (AWAITING_COLLECTION→CANCELLED só no mercado
// americano — não assumir que vale pro Brasil). O SDK de terceiro usado
// antes (ecomphp/tiktokshop-php) tinha só 8 desses 9 valores — faltava
// ON_HOLD, que é um estado real e comum (toda venda paga passa por ele
// durante 1h de período de arrependimento do comprador, antes de
// AWAITING_SHIPMENT). Sem esse case, ON_HOLD caía no `default` (vira uma
// string solta em vez de um status normalizado).
//
// ⚠️ Nuance NÃO totalmente resolvida: COMPLETED pode significar "entregue
// e finalizado" OU "reembolsado integralmente" — a doc mostra as duas
// transições (DELIVERED→COMPLETED normal, e AWAITING_COLLECTION/IN_TRANSIT
// →COMPLETED quando o pedido é 100% reembolsado antes de chegar). Mapear
// todo COMPLETED como 'paid' pode inflar levemente a receita nesse 2º
// caso — não corrigido agora porque exigiria consultar o valor reembolsado
// (Order Price Detail/Return API), fora do escopo da Fase 1. Registrado em
// .claude/known-bugs.md.
function mapTiktokStatus(orderStatus) {
  switch (orderStatus) {
    case 'ON_HOLD':
      // Pagamento capturado, mas o comprador ainda pode cancelar sem custo
      // (janela de arrependimento de 1h) — RECOMENDAÇÃO: tratar como
      // 'pending' em vez de 'paid' até passar dessa janela, mesmo padrão
      // cauteloso já usado pra UNPAID (evita contar venda que pode ser
      // desfeita de graça pelo comprador).
      return 'pending';
    case 'AWAITING_SHIPMENT':
    case 'AWAITING_COLLECTION':
    case 'PARTIALLY_SHIPPING':
    case 'IN_TRANSIT':
    case 'DELIVERED':
    case 'COMPLETED':
      return 'paid'; // TikTok Shop só libera o pedido pro seller depois do pagamento confirmado
    case 'CANCELLED':
      return 'cancelled';
    case 'UNPAID':
      return 'pending';
    default:
      return (orderStatus || '').toLowerCase();
  }
}

// Fase 1 (pedido explícito do usuário: "saber as vendas") — só grava o
// pedido em orders/tiktok_order_data e notifica no Telegram, sem replicar
// ainda o financeiro/catálogo/chat que a Shopee acumulou depois de meses
// (ver .claude/tiktok.md e .claude/todo.md pro que fica pra depois).
async function handleTiktokOrderEvent(evt) {
  const client = tiktokClients.get(evt.storeId);
  if (!client) { console.warn(`[marketplace-worker] sem client TikTok para storeId=${evt.storeId}`); return; }

  const { rows: mp } = await pool.query(`SELECT id FROM marketplaces WHERE code = $1`, [evt.marketplace]);
  const marketplaceId = mp[0]?.id;
  if (!marketplaceId) { console.warn(`[marketplace-worker] marketplace ${evt.marketplace} não cadastrado`); return; }

  const o = await client.getOrder(evt.resourceId);
  // ⚠️ nomes de campo a confirmar contra uma resposta real (ver tiktokClient.js)
  const orderId = o?.id || o?.order_id;
  if (!orderId) { console.warn(`[marketplace-worker] resposta sem id de pedido para ${evt.resourceId}`); return; }

  const orderStatus = o.status || o.order_status;
  const status = mapTiktokStatus(orderStatus);
  const totalAmount = Number(o.payment?.total_amount ?? o.total_amount ?? 0);
  const createdAt = o.create_time ? new Date(Number(o.create_time) * 1000) : null;

  const { rows: prevRows } = await pool.query(`SELECT status FROM orders WHERE ml_id = $1`, [orderId]);
  const previousStatus = prevRows[0]?.status || null;

  await pool.query(
    `INSERT INTO orders (ml_id, marketplace_id, store_id, total_amount, status, date_created, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6, now())
     ON CONFLICT (ml_id) DO UPDATE SET
       marketplace_id = EXCLUDED.marketplace_id,
       total_amount = EXCLUDED.total_amount,
       status = EXCLUDED.status,
       updated_at = now()`,
    [orderId, marketplaceId, evt.storeId, totalAmount, status, createdAt]
  );

  await pool.query(
    `INSERT INTO tiktok_order_data (order_id, shop_id, order_status, raw_data, updated_at)
     VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (order_id) DO UPDATE SET
       shop_id = EXCLUDED.shop_id,
       order_status = EXCLUDED.order_status,
       raw_data = EXCLUDED.raw_data,
       updated_at = now()`,
    [orderId, client.cfg?.shopId || null, orderStatus || null, JSON.stringify(o)]
  );

  await redis.del('kpis:summary');
  await publish('order_updated', { id: orderId, status, marketplace: 'TIKTOK', storeId: evt.storeId });

  if (status === 'paid' && previousStatus !== 'paid') {
    console.log(`[marketplace-worker] ✅ nova venda TikTok Shop (store_id=${evt.storeId}): ${orderId} | R$ ${totalAmount}`);
    // Guard anti-pedido-antigo (mesmo padrão do ML/Shopee) — só notifica no
    // Telegram se a venda tem < 24h, pra não spammar num polling que descobre
    // pedido antigo na 1ª execução.
    const isRecentEnough = createdAt && (Date.now() - createdAt.getTime() < 24 * 60 * 60 * 1000);
    if (!isRecentEnough) return;
    try {
      const { rows: sn } = await pool.query(`SELECT nickname FROM stores WHERE id = $1`, [evt.storeId]);
      const loja = sn[0]?.nickname || `loja ${evt.storeId}`;
      const val = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalAmount);
      await tgNotify('tg_vendas', `🛒 <b>Nova venda!</b>\n🎵 <b>TikTok Shop</b>\n🏪 ${loja}\n💰 ${val}\n🔖 Pedido: ${orderId}`);
    } catch (e) {
      console.error('[marketplace-worker] tgNotify TikTok Shop erro:', e.message);
    }
  }
}

async function startMarketplaceEventWorkers() {
  const connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null, keepAlive: 10000, enableOfflineQueue: false });

  const wAmazon = new Worker('marketplace-events-amazon', (job) => handleOrderEvent(job.data), {
    connection,
    concurrency: 2,
  });
  wAmazon.on('failed', (job, err) => console.error('[marketplace-worker] failed', job?.id, err.message));
  wAmazon.on('error', (err) => console.error('[marketplace-worker] error:', err.message));
  console.log('[marketplace-worker] started queue marketplace-events-amazon');

  const wShopee = new Worker('marketplace-events-shopee', (job) => handleShopeeOrderEvent(job.data), {
    connection,
    concurrency: 2,
  });
  wShopee.on('failed', (job, err) => console.error('[marketplace-worker] failed', job?.id, err.message));
  wShopee.on('error', (err) => console.error('[marketplace-worker] error:', err.message));
  console.log('[marketplace-worker] started queue marketplace-events-shopee');

  const wTiktok = new Worker('marketplace-events-tiktok', (job) => handleTiktokOrderEvent(job.data), {
    connection,
    concurrency: 2,
  });
  wTiktok.on('failed', (job, err) => console.error('[marketplace-worker] failed', job?.id, err.message));
  wTiktok.on('error', (err) => console.error('[marketplace-worker] error:', err.message));
  console.log('[marketplace-worker] started queue marketplace-events-tiktok');

  const scheduler = new Scheduler();

  // Uma EventSource por conta Amazon cadastrada — suporta múltiplas contas
  // (cada linha de `stores` com marketplace_id=AMAZON é uma conta), não só a
  // store sentinela original. Ver .claude/decisions.md.
  // AMAZON_ENV=mock sem opt-in explícito = Amazon totalmente desligada aqui:
  // não gera pedido de teste (mock off) e não cai no polling real (que só daria
  // erro com credenciais de sandbox). Some qualquer "venda da Amazon" fantasma.
  const amazonOff = mockRequested && !isMock;
  const { rows: amazonStores } = amazonOff ? { rows: [] } : await pool.query(
    `SELECT id, nickname, refresh_token, amazon_marketplace_id, amazon_region
     FROM stores WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code = 'AMAZON')`
  );
  if (amazonOff) {
    console.warn('[marketplace-worker] AMAZON_ENV=mock sem AMAZON_MOCK_ENABLED=true — Amazon desativada, nenhum pedido de teste será gerado');
  } else if (!amazonStores.length) {
    console.warn('[marketplace-worker] nenhuma conta Amazon cadastrada em `stores` — nada para sincronizar');
  }
  const mockClient = isMock ? new MockClient() : null; // stateless o bastante pra ser compartilhado entre contas
  for (const store of amazonStores) {
    const source = isMock ? new MockEventSource(store) : new AmazonPollingEventSource(store);
    clients.set(store.id, isMock ? mockClient : source.client);
    scheduler.register(source, { intervalMs: isMock ? MOCK_POLL_INTERVAL_MS : AMAZON_POLL_INTERVAL_MS });
    console.log(`[marketplace-worker] conta Amazon registrada: ${store.nickname} (store_id=${store.id})`);
  }

  // Mesma ideia para contas Shopee (marketplace_id=SHOPEE) — fase 1 usa
  // polling (ShopeePollingEventSource), mesmo padrão da Amazon. Ver .claude/shopee.md.
  // Cada loja pode ter seu próprio partner_id/key (v46+) ou cai para o global do .env.
  const { rows: shopeeStores } = await pool.query(
    `SELECT id, nickname, shopee_shop_id, access_token, refresh_token, token_expires_at,
            shopee_partner_id, shopee_partner_key
     FROM stores WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code = 'SHOPEE')`
  );
  if (!shopeeStores.length) {
    console.warn('[marketplace-worker] nenhuma conta Shopee cadastrada em `stores` — nada para sincronizar (autorize uma loja em /auth/shopee/login)');
  }
  for (const store of shopeeStores) {
    const source = new ShopeePollingEventSource(store);
    shopeeClients.set(store.id, source.client);
    scheduler.register(source, { intervalMs: SHOPEE_POLL_INTERVAL_MS });
    console.log(`[marketplace-worker] conta Shopee registrada: ${store.nickname} (store_id=${store.id})`);
  }

  // Mesma ideia para contas TikTok Shop (marketplace_id=TIKTOK) — Fase 1,
  // polling + webhook (TiktokPollingEventSource), mesmo padrão da Shopee.
  // Ver .claude/tiktok.md.
  const { rows: tiktokStores } = await pool.query(
    `SELECT id, nickname, tiktok_shop_id, tiktok_shop_cipher, access_token, refresh_token, token_expires_at
     FROM stores WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code = 'TIKTOK')`
  );
  if (!tiktokStores.length) {
    console.warn('[marketplace-worker] nenhuma conta TikTok Shop cadastrada em `stores` — nada para sincronizar (autorize uma loja em /auth/tiktok/login)');
  }
  for (const store of tiktokStores) {
    const source = new TiktokPollingEventSource(store);
    tiktokClients.set(store.id, source.client);
    scheduler.register(source, { intervalMs: TIKTOK_POLL_INTERVAL_MS });
    console.log(`[marketplace-worker] conta TikTok Shop registrada: ${store.nickname} (store_id=${store.id})`);
  }

  scheduler.startAll().catch((err) => console.error('[marketplace-worker] scheduler startAll falhou:', err.message));

  // Chat Shopee — poll de conversas não lidas a cada 10 min, notifica no Telegram
  // as mensagens novas (dedup + guard de 24h). Isolado do pipeline ML.
  if (shopeeStores.length) {
    syncShopeeChat().catch((e) => console.warn('[marketplace-worker] chat Shopee 1º run:', e.message));
    setInterval(() => syncShopeeChat().catch((e) => console.warn('[marketplace-worker] chat Shopee:', e.message)), SHOPEE_CHAT_INTERVAL_MS);

    // Catálogo Shopee (Product API) — sincroniza itens/preço/estoque/variações
    // pra tabela items + shopee_item_data. Fundação de anúncios/precificador/
    // estoque em massa/SEO/tarefas/promoções. Isolado do pipeline ML.
    syncShopeeCatalog().catch((e) => console.warn('[marketplace-worker] catálogo Shopee 1º run:', e.message));
    setInterval(() => syncShopeeCatalog().catch((e) => console.warn('[marketplace-worker] catálogo Shopee:', e.message)), SHOPEE_CATALOG_INTERVAL_MS);

    // Promoções Shopee (descontos + vouchers) — sincroniza prazos e alerta no
    // Telegram quando uma promoção está perto de vencer. Isolado do pipeline ML.
    syncShopeePromos().catch((e) => console.warn('[marketplace-worker] promoções Shopee 1º run:', e.message));
    setInterval(() => syncShopeePromos().catch((e) => console.warn('[marketplace-worker] promoções Shopee:', e.message)), SHOPEE_PROMO_INTERVAL_MS);

    // Devoluções/reembolsos Shopee (Returns API) — sync + alerta Telegram de nova.
    syncShopeeReturns().catch((e) => console.warn('[marketplace-worker] devoluções Shopee 1º run:', e.message));
    setInterval(() => syncShopeeReturns().catch((e) => console.warn('[marketplace-worker] devoluções Shopee:', e.message)), SHOPEE_RETURNS_INTERVAL_MS);

    // Anúncios banidos por violação de conteúdo — reusa listAllItems/
    // getItemsBaseInfo (mesmos do catálogo normal), só com item_status
    // diferente. Alimenta o Painel de Problemas. Isolado do pipeline ML.
    syncShopeeItemViolations().catch((e) => console.warn('[marketplace-worker] violações Shopee 1º run:', e.message));
    setInterval(() => syncShopeeItemViolations().catch((e) => console.warn('[marketplace-worker] violações Shopee:', e.message)), SHOPEE_VIOLATIONS_INTERVAL_MS);

    // Agenda Trello (v97) — Regra 3: produto vendendo bem (>=10un/24h). Só
    // lê `orders` já sincronizado (webhook/polling) — nenhuma chamada à Shopee.
    checkShopeeVendasFortes().catch((e) => console.warn('[marketplace-worker] venda forte Shopee 1º run:', e.message));
    setInterval(() => checkShopeeVendasFortes().catch((e) => console.warn('[marketplace-worker] venda forte Shopee:', e.message)), SHOPEE_VENDA_FORTE_INTERVAL_MS);
  }
}

// Poll das conversas de chat Shopee não lidas → grava em shopee_chat e notifica
// no Telegram (tópico tg_mensagens, mesmo das mensagens ML). Dedup por
// notified_message_id + guard de 24h (não spammar conversa antiga no 1º run —
// mesmo racional do anti-pedido-antigo das vendas).
async function syncShopeeChat() {
  for (const [storeId, client] of shopeeClients) {
    let convs;
    try { convs = await client.getConversationList('unread', 25); }
    catch (e) { console.warn(`[marketplace-worker] chat Shopee store ${storeId}: ${e.message}`); continue; }
    for (const c of convs || []) {
      if (!c.conversation_id) continue;
      const unread = Number(c.unread_count || 0);
      const latestId = String(c.latest_message_id || '');
      const buyer = c.to_name || String(c.to_id || '');
      const lastText = c.latest_message_content?.text || `(${c.latest_message_type || 'mensagem'})`;
      const toId = c.to_id != null ? String(c.to_id) : null; // user_id do comprador (pra responder via send_message)
      const { rows } = await pool.query(
        `INSERT INTO shopee_chat (conversation_id, store_id, buyer_name, unread_count, last_message, last_message_type, last_message_time, latest_message_id, to_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
         ON CONFLICT (conversation_id, store_id) DO UPDATE SET
           buyer_name=EXCLUDED.buyer_name, unread_count=EXCLUDED.unread_count,
           last_message=EXCLUDED.last_message, last_message_type=EXCLUDED.last_message_type,
           last_message_time=EXCLUDED.last_message_time, latest_message_id=EXCLUDED.latest_message_id,
           to_id=COALESCE(EXCLUDED.to_id, shopee_chat.to_id),
           updated_at=now()
         RETURNING notified_message_id`,
        [c.conversation_id, storeId, buyer, unread, lastText, c.latest_message_type || null, c.last_message_timestamp || null, latestId, toId]
      );
      const notifiedId = rows[0]?.notified_message_id;
      // last_message_timestamp vem em NANOSSEGUNDOS → ms. Só notifica se < 24h.
      const tsMs = Number(c.last_message_timestamp || 0) / 1e6;
      const recente = tsMs && (Date.now() - tsMs < 24 * 60 * 60 * 1000);
      if (unread > 0 && latestId && latestId !== notifiedId && recente) {
        await tgNotify('tg_mensagens', `💬 <b>Mensagem Shopee não respondida</b>\n👤 ${buyer}\n📩 ${unread} não lida(s)\n📝 ${String(lastText).slice(0, 200)}`);
        await pool.query(`UPDATE shopee_chat SET notified_message_id=$1 WHERE conversation_id=$2 AND store_id=$3`, [latestId, c.conversation_id, storeId]);
      } else if (unread > 0 && latestId && latestId !== notifiedId && !recente) {
        // conversa antiga: marca como notificada sem mandar Telegram (evita spam retroativo)
        await pool.query(`UPDATE shopee_chat SET notified_message_id=$1 WHERE conversation_id=$2 AND store_id=$3`, [latestId, c.conversation_id, storeId]);
      }
    }
    // Conversa que saiu da lista de não lidas (lida/respondida direto no app da
    // Shopee) → zera aqui; antes ficava "não lida" pra sempre no banco. Só quando
    // a lista veio completa (< 25 = página única); senão não dá pra saber.
    if ((convs || []).length < 25) {
      const ids = (convs || []).map((c) => String(c.conversation_id)).filter(Boolean);
      const { rowCount } = await pool.query(
        `UPDATE shopee_chat SET unread_count = 0, updated_at = now()
          WHERE store_id = $1 AND unread_count > 0 AND NOT (conversation_id = ANY($2::text[]))`, [storeId, ids]);
      if (rowCount) console.log(`[marketplace-worker] chat Shopee store ${storeId}: ${rowCount} conversa(s) lida(s) fora do sistema → zeradas`);
    }
  }
}

// Sincroniza o catálogo Shopee (Product API) → items (campos comuns) +
// shopee_item_data (SKU/variações/preço+estoque por variação). Fonte de preço/
// estoque é o get_model_list (autoritativo). Isolado do pipeline ML.
async function syncShopeeCatalog() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const { rows: mp } = await pool.query(`SELECT id FROM marketplaces WHERE code = 'SHOPEE'`);
  const marketplaceId = mp[0]?.id;
  if (!marketplaceId) return;

  for (const [storeId, client] of shopeeClients) {
    let items;
    try { items = await client.listAllItems('NORMAL', 100); }
    catch (e) { console.warn(`[catalog] loja ${storeId} get_item_list: ${e.message}`); continue; }
    if (!items.length) { console.log(`[catalog] loja ${storeId}: sem itens ativos`); continue; }

    // Nome da loja pro cartão da Agenda Trello (Regra 1, v97) — 1 query por
    // loja, fora do loop de itens (não repete por item).
    const { rows: storeRow } = await pool.query(`SELECT nickname FROM stores WHERE id = $1`, [storeId]);
    const storeName = storeRow[0]?.nickname || `loja ${storeId}`;

    // Detalhe base em lotes de 50 (limite do get_item_base_info).
    const baseById = new Map();
    const ids = items.map((i) => i.item_id);
    for (let i = 0; i < ids.length; i += 50) {
      try {
        const list = await client.getItemsBaseInfo(ids.slice(i, i + 50));
        for (const it of list) baseById.set(it.item_id, it);
      } catch (e) { console.warn(`[catalog] loja ${storeId} base_info: ${e.message}`); }
      await sleep(300);
    }

    let ok = 0;
    for (const it of items) {
      const base = baseById.get(it.item_id);
      if (!base) continue;

      // Preço/estoque/variações via get_model_list (autoritativo — ver diagnóstico).
      let models = [], tier = [];
      try { const ml = await client.getModelList(it.item_id); models = ml.model || []; tier = ml.tier_variation || []; }
      catch (e) { /* segue com o que o base_info tiver */ }
      await sleep(200);

      const prices = models.map((m) => Number(m.price_info?.[0]?.current_price)).filter((n) => !Number.isNaN(n));
      const baseInfoPrice = Number(base.price_info?.[0]?.current_price);
      const priceMin = prices.length ? Math.min(...prices) : (Number.isNaN(baseInfoPrice) ? null : baseInfoPrice);
      const priceMax = prices.length ? Math.max(...prices) : priceMin;
      const stockTotal = models.length
        ? models.reduce((a, m) => a + (Number(m.stock_info_v2?.summary_info?.total_available_stock) || 0), 0)
        : (Number(base.stock_info_v2?.summary_info?.total_available_stock) || 0);
      const modelsCompact = models.map((m) => ({
        model_id: m.model_id, model_name: m.model_name, model_sku: m.model_sku,
        current_price: m.price_info?.[0]?.current_price ?? null,
        original_price: m.price_info?.[0]?.original_price ?? null,
        stock: m.stock_info_v2?.summary_info?.total_available_stock ?? 0,
        model_status: m.model_status,
      }));
      const image = base.image?.image_url_list?.[0] || tier?.[0]?.option_list?.[0]?.image?.image_url || null;
      const status = base.item_status === 'NORMAL' ? 'active' : (base.item_status === 'UNLIST' ? 'paused' : 'closed');
      const catStr = base.category_id != null ? String(base.category_id) : null;

      // Campos COMUNS → items (reaproveita a tabela do ML; anúncios/produtos já leem daqui).
      await pool.query(
        `INSERT INTO items (ml_id, store_id, title, price, available_quantity, status, category_id, thumbnail, marketplace_id, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
         ON CONFLICT (ml_id, store_id) DO UPDATE SET
           title=EXCLUDED.title, price=EXCLUDED.price,
           available_quantity=EXCLUDED.available_quantity, status=EXCLUDED.status,
           category_id=EXCLUDED.category_id, thumbnail=EXCLUDED.thumbnail,
           marketplace_id=EXCLUDED.marketplace_id, updated_at=now()`,
        [String(it.item_id), storeId, base.item_name || null, priceMin, stockTotal, status, catStr, image, marketplaceId]
      );

      // Campos EXCLUSIVOS da Shopee → shopee_item_data.
      await pool.query(
        `INSERT INTO shopee_item_data (item_id, store_id, item_sku, has_model, variation_count, price_min, price_max, stock_total, models, tier_variation, category_id, description, raw, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
         ON CONFLICT (item_id, store_id) DO UPDATE SET
           item_sku=EXCLUDED.item_sku, has_model=EXCLUDED.has_model,
           variation_count=EXCLUDED.variation_count, price_min=EXCLUDED.price_min, price_max=EXCLUDED.price_max,
           stock_total=EXCLUDED.stock_total, models=EXCLUDED.models, tier_variation=EXCLUDED.tier_variation,
           category_id=EXCLUDED.category_id, description=EXCLUDED.description, raw=EXCLUDED.raw, updated_at=now()`,
        [String(it.item_id), storeId, base.item_sku || null, !!base.has_model, modelsCompact.length,
         priceMin, priceMax, stockTotal, JSON.stringify(modelsCompact), JSON.stringify(tier),
         base.category_id != null ? base.category_id : null, base.description || null, JSON.stringify(base)]
      );

      // Agenda Trello (v97) — Regra 1 (estoque crítico), mesma regra/threshold
      // já usada pro ML, só que disparada aqui (sync de catálogo, 30min) em
      // vez de por webhook (Shopee não tem um webhook granular por item).
      if (status === 'active') {
        const stockTask = await taskEngine.checkStock({
          itemId: String(it.item_id), title: base.item_name, availableQuantity: stockTotal,
          permalink: null, storeId, storeName, marketplace: 'Shopee', marketplaceCode: 'SHOPEE', source: 'shopee',
        });
        if (stockTask?.created) await publish('task_created', { id: stockTask.id, rule_key: 'estoque_critico', title: 'Repor estoque urgente' });
      }
      ok++;
    }
    console.log(`[catalog] loja ${storeId}: ${ok}/${items.length} itens Shopee sincronizados`);
  }
}

// Anúncios banidos por violação de conteúdo — reaproveita EXATAMENTE os
// mesmos métodos do client usados em syncShopeeCatalog (listAllItems +
// getItemsBaseInfo), só pedindo item_status='BANNED' em vez de 'NORMAL'.
// Nenhuma API nova precisou ser integrada — a Shopee já devolve isso pelo
// mesmo get_item_list/get_item_base_info. Não entra em `items`/
// `shopee_item_data` (essas duas tabelas assumem NORMAL); fica em
// `shopee_item_violations`, tabela própria (v96). A cada sync, o SET de
// banidos é recalculado do zero — item que deixou de ser banido (seller
// corrigiu e a Shopee reativou) é removido daqui automaticamente.
async function syncShopeeItemViolations() {
  const { rows: mp } = await pool.query(`SELECT id FROM marketplaces WHERE code = 'SHOPEE'`);
  if (!mp[0]?.id) return;

  for (const [storeId, client] of shopeeClients) {
    let banidos;
    try { banidos = await client.listAllItems('BANNED', 100); }
    catch (e) { console.warn(`[violations] loja ${storeId} get_item_list(BANNED): ${e.message}`); continue; }

    if (!banidos.length) {
      await pool.query(`DELETE FROM shopee_item_violations WHERE store_id = $1`, [storeId]);
      console.log(`[violations] loja ${storeId}: nenhum anúncio banido`);
      continue;
    }

    const baseById = new Map();
    const ids = banidos.map((i) => i.item_id);
    for (let i = 0; i < ids.length; i += 50) {
      try {
        const list = await client.getItemsBaseInfo(ids.slice(i, i + 50));
        for (const it of list) baseById.set(it.item_id, it);
      } catch (e) { console.warn(`[violations] loja ${storeId} base_info: ${e.message}`); }
      await new Promise((r) => setTimeout(r, 300));
    }

    for (const it of banidos) {
      const base = baseById.get(it.item_id);
      const image = base?.image?.image_url_list?.[0] || null;
      await pool.query(
        `INSERT INTO shopee_item_violations (item_id, store_id, title, thumbnail, item_status, raw, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6, now())
         ON CONFLICT (item_id, store_id) DO UPDATE SET
           title=EXCLUDED.title, thumbnail=EXCLUDED.thumbnail, item_status=EXCLUDED.item_status,
           raw=EXCLUDED.raw, updated_at=now()`,
        [String(it.item_id), storeId, base?.item_name || null, image, 'BANNED', JSON.stringify(base || it)]
      );
    }
    // Remove quem estava banido antes e não está mais nesta varredura.
    await pool.query(
      `DELETE FROM shopee_item_violations WHERE store_id = $1 AND item_id != ALL($2::text[])`,
      [storeId, banidos.map((i) => String(i.item_id))]
    );
    console.log(`[violations] loja ${storeId}: ${banidos.length} anúncio(s) banido(s) por violação`);
  }
}

// Agenda Trello (v97) — Regra 3: produto vendendo bem. Só lê `orders` (já
// sincronizado via evento/polling) — zero chamada à Shopee. Roda pra TODAS
// as lojas Shopee de uma vez (1 query), não por loja como as outras funções
// acima, porque não precisa de client nenhum aqui.
async function checkShopeeVendasFortes() {
  const { rows: mp } = await pool.query(`SELECT id FROM marketplaces WHERE code = 'SHOPEE'`);
  const marketplaceId = mp[0]?.id;
  if (!marketplaceId) return;

  const { rows } = await pool.query(
    `SELECT o.item_id, MAX(o.title) AS title, o.store_id, SUM(o.quantity) AS unidades
     FROM orders o
     WHERE o.marketplace_id = $1 AND o.status != 'cancelled'
       AND o.date_created >= now() - interval '24 hours' AND o.item_id IS NOT NULL
     GROUP BY o.item_id, o.store_id
     HAVING SUM(o.quantity) >= 10`,
    [marketplaceId]
  );
  if (!rows.length) { console.log('[venda-forte] nenhum produto Shopee vendendo forte nas últimas 24h'); return; }

  const storeNames = new Map();
  for (const r of rows) {
    if (!storeNames.has(r.store_id)) {
      const { rows: sn } = await pool.query(`SELECT nickname FROM stores WHERE id = $1`, [r.store_id]);
      storeNames.set(r.store_id, sn[0]?.nickname || `loja ${r.store_id}`);
    }
    const vendaTask = await taskEngine.checkVendaForte({
      itemId: r.item_id, title: r.title, unidades24h: Number(r.unidades),
      storeId: r.store_id, storeName: storeNames.get(r.store_id), link: null,
    });
    if (vendaTask?.created) await publish('task_created', { id: vendaTask.id, rule_key: 'venda_forte_shopee', title: `Produto vendendo bem: ${r.title || r.item_id}` });
  }
  console.log(`[venda-forte] ${rows.length} produto(s) Shopee vendendo forte nas últimas 24h`);
}

// Resumo legível do desconto de um voucher (reward_type: 1=valor fixo, 2=%).
function voucherDesconto(v) {
  if (Number(v.reward_type) === 2 && v.percentage != null) return `${v.percentage}%`;
  if (v.discount_amount != null) return `R$${v.discount_amount}`;
  return '—';
}

function promoStatus(startS, endS) {
  const now = Math.floor(Date.now() / 1000);
  if (now < Number(startS)) return 'upcoming';
  if (now > Number(endS)) return 'expired';
  return 'ongoing';
}

// Sincroniza promoções Shopee (descontos + ofertas relâmpago/Shop Flash Sale
// + vouchers) pra shopee_promotions —
// só sincronização, sem alertar aqui. O alerta de vencimento (5/4/3/2/1 dias +
// 1x/dia depois de vencida, Telegram+e-mail) é `checkShopeeCampanhasVencendo`
// em worker.js — roda 1x/dia direto na tabela (não depende do que a API
// devolve como 'ongoing'/'upcoming', porque uma campanha já vencida some
// desses filtros e nunca mais seria vista se o alerta ficasse aqui dentro).
// Isolado do pipeline ML.
async function syncShopeePromos() {
  const nowS = Math.floor(Date.now() / 1000);
  for (const [storeId, client] of shopeeClients) {
    const { rows: storeRow } = await pool.query(`SELECT nickname FROM stores WHERE id = $1`, [storeId]);
    const storeName = storeRow[0]?.nickname || `loja ${storeId}`;
    const promos = [];
    try {
      const [ongoing, upcoming] = await Promise.all([
        client.getDiscountList('ongoing'),
        client.getDiscountList('upcoming'),
      ]);
      for (const d of [...ongoing, ...upcoming]) {
        promos.push({
          tipo: 'discount', promo_id: String(d.discount_id), name: d.discount_name, code: null,
          start_time: d.start_time, end_time: d.end_time, desconto: null,
          status: d.status || promoStatus(d.start_time, d.end_time), raw: d,
        });
      }
    } catch (e) { console.warn(`[promos] loja ${storeId} descontos: ${e.message}`); }

    // Shop Flash Sale (v99) — a "oferta relâmpago" DE VERDADE (ver
    // shopeeClient.js). type 1=ongoing, 0=upcoming. Não tem `name` próprio
    // na API (é um slot de horário, não uma campanha nomeada pelo vendedor
    // como 'discount'/'voucher') — sintetiza um nome a partir do horário.
    try {
      const [ongoingFS, upcomingFS] = await Promise.all([
        client.getShopFlashSaleList(1),
        client.getShopFlashSaleList(0),
      ]);
      for (const fs of [...ongoingFS, ...upcomingFS]) {
        const inicio = new Date(Number(fs.start_time) * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
        promos.push({
          tipo: 'flash_sale', promo_id: String(fs.flash_sale_id), name: `Oferta Relâmpago ${inicio}`, code: null,
          start_time: fs.start_time, end_time: fs.end_time, desconto: null,
          status: promoStatus(fs.start_time, fs.end_time), raw: fs,
        });
      }
    } catch (e) { console.warn(`[promos] loja ${storeId} oferta relâmpago (Shop Flash Sale): ${e.message}`); }

    try {
      const vouchers = await client.getVoucherList('all');
      for (const v of vouchers) {
        if (Number(v.end_time) < nowS) continue; // ignora vouchers já expirados (não polui)
        promos.push({
          tipo: 'voucher', promo_id: String(v.voucher_id), name: v.voucher_name, code: v.voucher_code,
          start_time: v.start_time, end_time: v.end_time, desconto: voucherDesconto(v),
          status: promoStatus(v.start_time, v.end_time), raw: v,
        });
      }
    } catch (e) { console.warn(`[promos] loja ${storeId} vouchers: ${e.message}`); }

    for (const p of promos) {
      await pool.query(
        `INSERT INTO shopee_promotions (tipo, promo_id, store_id, name, code, start_time, end_time, desconto, status, raw, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
         ON CONFLICT (tipo, promo_id, store_id) DO UPDATE SET
           name=EXCLUDED.name, code=EXCLUDED.code,
           start_time=EXCLUDED.start_time, end_time=EXCLUDED.end_time, desconto=EXCLUDED.desconto,
           status=EXCLUDED.status, raw=EXCLUDED.raw, updated_at=now()`,
        [p.tipo, p.promo_id, storeId, p.name, p.code, p.start_time, p.end_time, p.desconto, p.status, JSON.stringify(p.raw)]
      );

      // Agenda Trello — Regra 4 (cartão pra campanha ATIVA) REMOVIDA a pedido
      // do usuário (v105): promoção não é um problema/tarefa, só um estado
      // do anúncio — poluía o quadro sem necessidade. shopee_promotions
      // continua sincronizado normal, só parou de virar cartão. Ver
      // task-engine.md/decisions.md.
    }
    console.log(`[promos] loja ${storeId}: ${promos.length} promoção(ões) sincronizada(s)`);
  }
}

// Sincroniza devoluções/reembolsos Shopee (Returns API) → shopee_returns e
// alerta no Telegram as novas (< 24h, dedup por notified). Isolado do ML.
async function syncShopeeReturns() {
  const nowS = Math.floor(Date.now() / 1000);
  for (const [storeId, client] of shopeeClients) {
    let returns;
    try { returns = await client.listRecentReturns(SHOPEE_RETURNS_LOOKBACK_DAYS); }
    catch (e) { console.warn(`[returns] loja ${storeId}: ${e.message}`); continue; }
    for (const r of returns || []) {
      if (!r.return_sn) continue;
      const it = (r.item || [])[0] || {};
      const { rows } = await pool.query(
        `INSERT INTO shopee_returns (return_sn, store_id, order_sn, status, reason, text_reason, refund_amount, currency, buyer_username, item_id, item_name, create_time, update_time, raw, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
         ON CONFLICT (return_sn, store_id) DO UPDATE SET
           status=EXCLUDED.status, text_reason=EXCLUDED.text_reason, refund_amount=EXCLUDED.refund_amount,
           update_time=EXCLUDED.update_time, raw=EXCLUDED.raw, updated_at=now()
         RETURNING notified`,
        [r.return_sn, storeId, r.order_sn || null, r.status || null, r.reason || null, r.text_reason || null,
         r.refund_amount != null ? Number(r.refund_amount) : null, r.currency || null, r.user?.username || null,
         it.item_id != null ? String(it.item_id) : null, it.name || null, r.create_time || null, r.update_time || null, JSON.stringify(r)]
      );
      const notified = rows[0]?.notified;
      const createdMs = Number(r.create_time || 0) * 1000;
      const recente = createdMs && (Date.now() - createdMs < 24 * 60 * 60 * 1000);
      const aberta = !['CANCELLED', 'CLOSED'].includes(r.status);
      if (aberta && recente && !notified) {
        const val = r.refund_amount != null ? `R$ ${Number(r.refund_amount).toFixed(2).replace('.', ',')}` : '';
        await tgNotify('tg_vendas', `↩️ <b>Devolução Shopee</b>\n📦 Pedido ${r.order_sn || ''}\n📝 ${it.name || ''}\n💸 Reembolso ${val}\n🗣️ ${String(r.text_reason || r.reason || '').slice(0, 160)}`);
        await pool.query(`UPDATE shopee_returns SET notified=true WHERE return_sn=$1 AND store_id=$2`, [r.return_sn, storeId]);
      } else if (!notified) {
        // devolução antiga: marca como notificada sem mandar Telegram (evita spam retroativo no 1º run)
        await pool.query(`UPDATE shopee_returns SET notified=true WHERE return_sn=$1 AND store_id=$2`, [r.return_sn, storeId]);
      }
    }
    console.log(`[returns] loja ${storeId}: ${(returns || []).length} devolução(ões) sincronizada(s)`);
  }
}

// mapShopeeStatus exportada (função pura, sem efeito colateral) pra
// server/src/routes/embalagem.js reaproveitar no fallback ao vivo de bipagem
// (liveLookupNewShopeeOrder) sem duplicar a tabela de mapeamento de status.
// syncShopeeCatalog exportada pro botão manual "Atualizar anúncios" do
// Precificador (worker.js chama via worker:cmd — reaproveita `shopeeClients`,
// que só existe no processo worker depois do startMarketplaceEventWorkers()).
module.exports = { startMarketplaceEventWorkers, mapShopeeStatus, syncShopeeCatalog };
