// ADS (Product Ads do ML) por anúncio — v197.37 (pedido do usuário: "trazer se o anúncio está em campanha
// de ADS, quanto está gastando nos últimos 7 dias e a média por dia").
//   sincronizarLoja() → worker (syncAdsItens 06:15): 1 anunciante + campanhas + anúncios (paginado) da loja,
//                       métricas dos 7 dias FECHADOS (ontem para trás), grava ads_item_metrics. Só GET.
//   linha()           → PURO (testado): texto "📣 ADS: …" das mensagens.
//   linhaDoItem()     → lê ads_item_metrics (1 query) — mensagens nunca chamam a API do ML.
const esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const BRL = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0);
const num = (v) => (v == null || v === '' ? null : Number(v));
const V1 = { 'Api-Version': '1' }, V2 = { 'Api-Version': '2' };
const METRICAS = 'clicks,prints,cost,cpc,acos,direct_amount,indirect_amount,total_amount,units_quantity';
const PAGINA = 50, MAX_PAGINAS = 60;   // até 3.000 anúncios/campanhas por loja

const diaSP = (delta) => new Date(Date.now() + delta * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

async function paginar(ml, storeId, base) {
  const out = [];
  for (let p = 0; p < MAX_PAGINAS; p++) {
    const d = await ml.get(`${base}&limit=${PAGINA}&offset=${p * PAGINA}`, storeId, 1, V2);
    const r = (d && d.results) || [];
    out.push(...r);
    const total = d && d.paging ? Number(d.paging.total) : 0;
    if (!r.length || out.length >= total) break;
  }
  return out;
}

// Anunciante Product Ads da loja (1 GET). null = loja sem Product Ads.
async function anunciante(ml, storeId) {
  const adv = await ml.get('/advertising/advertisers?product_id=PADS', storeId, 1, V1);
  return ((adv && adv.advertisers) || []).find((x) => !x.site_id || x.site_id === 'MLB') || null;
}

async function sincronizarLoja({ pool, ml, storeId }) {
  const de = diaSP(-7), ate = diaSP(-1);
  const a0 = await anunciante(ml, storeId);
  if (!a0) {
    await pool.query(`INSERT INTO ads_sync_lojas (store_id, advertiser_id, itens, campanhas, erro, atualizado_em) VALUES ($1,NULL,0,0,'sem anunciante Product Ads',now())
      ON CONFLICT (store_id) DO UPDATE SET advertiser_id=NULL, itens=0, campanhas=0, erro=EXCLUDED.erro, atualizado_em=now()`, [storeId]);
    return { itens: 0, campanhas: 0, semAnunciante: true };
  }
  const advId = a0.advertiser_id, site = a0.site_id || 'MLB', per = `date_from=${de}&date_to=${ate}`;
  const campanhas = await paginar(ml, storeId, `/advertising/${site}/advertisers/${advId}/product_ads/campaigns/search?${per}&metrics=cost,acos,total_amount`);
  const camp = new Map(campanhas.map((c) => [String(c.id), c]));
  const ads = await paginar(ml, storeId, `/advertising/${site}/advertisers/${advId}/product_ads/ads/search?${per}&metrics=${METRICAS}`);
  const cx = await pool.connect();
  try {
    await cx.query('BEGIN');
    await cx.query('DELETE FROM ads_item_metrics WHERE store_id = $1', [storeId]);   // anúncio que saiu do ADS some
    for (const ad of ads) {
      if (!ad.item_id) continue;
      const c = camp.get(String(ad.campaign_id)) || {}, m = ad.metrics || {};
      await cx.query(
        `INSERT INTO ads_item_metrics (item_id, store_id, advertiser_id, campaign_id, campaign_name, campaign_status, ad_status, daily_budget, acos_target, strategy,
                                       cost_7d, clicks_7d, prints_7d, units_7d, amount_7d, acos_7d, periodo_de, periodo_ate, atualizado_em)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,now())
         ON CONFLICT (item_id) DO UPDATE SET store_id=EXCLUDED.store_id, advertiser_id=EXCLUDED.advertiser_id, campaign_id=EXCLUDED.campaign_id,
           campaign_name=EXCLUDED.campaign_name, campaign_status=EXCLUDED.campaign_status, ad_status=EXCLUDED.ad_status, daily_budget=EXCLUDED.daily_budget,
           acos_target=EXCLUDED.acos_target, strategy=EXCLUDED.strategy, cost_7d=EXCLUDED.cost_7d, clicks_7d=EXCLUDED.clicks_7d, prints_7d=EXCLUDED.prints_7d,
           units_7d=EXCLUDED.units_7d, amount_7d=EXCLUDED.amount_7d, acos_7d=EXCLUDED.acos_7d, periodo_de=EXCLUDED.periodo_de, periodo_ate=EXCLUDED.periodo_ate, atualizado_em=now()`,
        [ad.item_id, storeId, advId, ad.campaign_id || null, c.name || null, c.status || null, ad.status || null, num(c.daily_budget), num(c.acos_target), c.strategy || null,
          num(m.cost) || 0, num(m.clicks) || 0, num(m.prints) || 0, num(m.units_quantity) || 0, num(m.total_amount) || 0, num(m.acos), de, ate]);
    }
    await cx.query(`INSERT INTO ads_sync_lojas (store_id, advertiser_id, itens, campanhas, erro, atualizado_em) VALUES ($1,$2,$3,$4,NULL,now())
      ON CONFLICT (store_id) DO UPDATE SET advertiser_id=EXCLUDED.advertiser_id, itens=EXCLUDED.itens, campanhas=EXCLUDED.campanhas, erro=NULL, atualizado_em=now()`,
      [storeId, advId, ads.length, campanhas.length]);
    await cx.query('COMMIT');
  } catch (e) { await cx.query('ROLLBACK').catch(() => {}); throw e; } finally { cx.release(); }
  return { itens: ads.length, campanhas: campanhas.length };
}

// row = linha de ads_item_metrics (ou null) · lojaSincronizada = a loja do anúncio já passou pelo sync
function linha(row, { lojaSincronizada = true } = {}) {
  if (!row) return lojaSincronizada ? '\n📣 ADS: <i>fora de campanha</i>' : '';
  const ativo = row.ad_status === 'active' && (!row.campaign_status || row.campaign_status === 'active');
  const nome = row.campaign_name ? `<b>${esc(row.campaign_name)}</b>` : 'campanha';
  const custo = Number(row.cost_7d) || 0, porDia = custo / 7;
  const p = [`${nome} (${ativo ? 'ativa' : '⏸️ pausada'})`, `gasto 7d <b>${BRL(custo)}</b> · <b>${BRL(porDia)}/dia</b>`];
  if (row.acos_7d != null && custo > 0) p.push(`ACOS ${String(Math.round(Number(row.acos_7d) * 100) / 100).replace('.', ',')}%`);
  if (Number(row.units_7d) > 0) p.push(`${row.units_7d} venda(s) pelo ADS`);
  if (Number(row.daily_budget) > 0) p.push(`orçamento ${BRL(row.daily_budget)}/dia`);
  return '\n📣 ADS: ' + p.join(' · ');
}

async function linhaDoItem(pool, itemId) {
  if (!itemId) return '';
  try {
    const { rows } = await pool.query(
      `SELECT m.*, (SELECT 1 FROM ads_sync_lojas l JOIN items i ON i.store_id = l.store_id WHERE i.ml_id = $1 AND l.erro IS NULL LIMIT 1) AS loja_ok
         FROM (SELECT 1) x LEFT JOIN ads_item_metrics m ON m.item_id = $1`, [itemId]);
    const r = rows[0] || {};
    return linha(r.item_id ? r : null, { lojaSincronizada: !!r.loja_ok });
  } catch (e) { console.warn('[ads] linha do item:', e.message); return ''; }
}

module.exports = { sincronizarLoja, linha, linhaDoItem, anunciante, paginar, diaSP, METRICAS, V1, V2 };
