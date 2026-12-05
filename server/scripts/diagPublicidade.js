// Diagnóstico AO VIVO da API de Publicidade (Product Ads) do Mercado Livre — SÓ LEITURA (GET).
// Pedido do usuário (05/12/2026): mostrar nas mensagens se o anúncio está em campanha de publicidade,
// quanto gastou nos últimos 7 dias e a média por dia. A API nunca foi validada com as contas reais
// (ver decisions.md "Inteligência de Vendas v115.8"); este script descobre quais endpoints respondem.
//
// Uso (no SERVIDOR, onde estão os tokens):  node server/scripts/diagPublicidade.js <MLB...> [store_id]
const pool = require('../src/db/pool');
const ml = require('../src/mlClient');

const dia = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const curto = (x) => { const s = JSON.stringify(x); return s.length > 1800 ? s.slice(0, 1800) + ' …(cortado)' : s; };

async function tenta(nome, path, storeId, headers) {
  try { const d = await ml.get(path, storeId, 0, headers); console.log(`\n✅ ${nome}\n   GET ${path}\n   ${curto(d)}`); return d; }
  catch (e) { console.log(`\n❌ ${nome}\n   GET ${path}\n   ${String(e.message).slice(0, 400)}`); return null; }
}

async function main() {
  const [itemId, storeArg] = process.argv.slice(2);
  if (!itemId) { console.error('Uso: node server/scripts/diagPublicidade.js <MLB...> [store_id]'); process.exit(1); }
  let storeId = storeArg;
  if (!storeId) {
    const { rows } = await pool.query('SELECT store_id FROM items WHERE ml_id = $1', [itemId]);
    if (!rows.length) { console.error('Item não está em items — passe o store_id.'); process.exit(1); }
    storeId = rows[0].store_id;
  }
  console.log(`Item ${itemId} · loja ${storeId} · período ${dia(-7)} a ${dia(-1)}`);
  const v1 = { 'Api-Version': '1' }, v2 = { 'Api-Version': '2' };
  const met = 'clicks,prints,cost,cpc,acos,direct_amount,indirect_amount,total_amount,units_quantity';
  const per = `date_from=${dia(-7)}&date_to=${dia(-1)}`;

  const adv = await tenta('1. Anunciante (advertiser) Product Ads', '/advertising/advertisers?product_id=PADS', storeId, v1);
  const a0 = adv && adv.advertisers && adv.advertisers[0];
  const advId = a0 && (a0.advertiser_id || a0.id), site = (a0 && a0.site_id) || 'MLB';
  await tenta('2. Anúncio do item com métricas (v2)', `/advertising/${site}/product_ads/ads/${itemId}?${per}&metrics=${met}`, storeId, v2);
  if (advId) {
    await tenta('3. Busca do item no anunciante (v2)', `/advertising/${site}/advertisers/${advId}/product_ads/ads/search?limit=5&${per}&metrics=${met}&metrics_summary=true&filters[item_id]=${itemId}`, storeId, v2);
    const camps = await tenta('4. Campanhas do anunciante (v2)', `/advertising/${site}/advertisers/${advId}/product_ads/campaigns/search?limit=5&${per}&metrics=cost,acos,total_amount`, storeId, v2);
    const c0 = camps && camps.results && camps.results[0];
    if (c0 && c0.id) await tenta('5. Uma campanha com métricas diárias (v2)', `/advertising/${site}/product_ads/campaigns/${c0.id}?${per}&metrics=cost,clicks,acos&aggregation_type=DAILY`, storeId, v2);
  }
  await tenta('6. Item no Product Ads (legado)', `/advertising/product_ads/items/${itemId}`, storeId, v1);
  await tenta('7. Campanhas ativas (legado)', '/advertising/product_ads/campaigns?status=active&limit=5', storeId, v1);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
