// Histórico do Product Ads (ML) — página "ADS Campanha ML" (v197.38). Só GET, autenticação existente (mlClient).
//   sincronizarLoja({ dias, campanhas }) → por loja: anunciante (1 GET) + campanhas (paginado) + para cada dia
//   `…/product_ads/ads/search?date_from=D&date_to=D&metrics=…` (paginado de 50) → ads_item_dia.
//   Reprocessar um dia SUBSTITUI a loja/dia (transação) — nunca duplica. Anúncio com tudo zerado no dia não é gravado.
//   diasFaltando() → dias sem sync na janela (backfill sem rebuscar o que já existe).
// Endpoints validados com token real em 05/12/2026 (mercadolivre.md → Publicidade).
const { anunciante, paginar, diaSP, METRICAS } = require('./adsItem');
const num = (v) => Number(v) || 0;

async function sincronizarCampanhas({ pool, ml, storeId, adv }) {
  const site = adv.site_id || 'MLB';
  const lista = await paginar(ml, storeId, `/advertising/${site}/advertisers/${adv.advertiser_id}/product_ads/campaigns/search?date_from=${diaSP(-1)}&date_to=${diaSP(-1)}&metrics=cost`);
  for (const c of lista) {
    await pool.query(
      `INSERT INTO ads_campanhas (campaign_id, store_id, advertiser_id, nome, status, strategy, acos_target, roas_target, budget, daily_budget, criada_em, alterada_em, atualizado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
       ON CONFLICT (campaign_id) DO UPDATE SET store_id=EXCLUDED.store_id, advertiser_id=EXCLUDED.advertiser_id, nome=EXCLUDED.nome, status=EXCLUDED.status,
         strategy=EXCLUDED.strategy, acos_target=EXCLUDED.acos_target, roas_target=EXCLUDED.roas_target, budget=EXCLUDED.budget, daily_budget=EXCLUDED.daily_budget,
         criada_em=EXCLUDED.criada_em, alterada_em=EXCLUDED.alterada_em, atualizado_em=now()`,
      [c.id, storeId, adv.advertiser_id, c.name || null, c.status || null, c.strategy || null, c.acos_target ?? null, c.roas_target ?? null,
        c.budget ?? null, c.daily_budget ?? null, c.date_created || null, c.last_updated || null]);
  }
  return lista.length;
}

// Disputa por impressões por campanha no dia (v159): ganhas / perdidas por orçamento / perdidas por classificação.
// Falha aqui NUNCA derruba o sync do dia (só registra no log) — é informação extra.
const METRICAS_SHARE = 'prints,impression_share,top_impression_share,lost_impression_share_by_budget,lost_impression_share_by_ad_rank';
function normalizarShare(m) {
  const v = (k) => (m[k] == null || m[k] === '' ? null : Number(m[k]));
  let s = v('impression_share'), t = v('top_impression_share'), b = v('lost_impression_share_by_budget'), r = v('lost_impression_share_by_ad_rank');
  // A API pode mandar fração (0,12) ou % (12): se ganhas + perdidas somam ~1, é fração → vira %.
  const soma = (s || 0) + (b || 0) + (r || 0);
  if (soma > 0 && soma <= 1.5) [s, t, b, r] = [s, t, b, r].map((x) => (x == null ? null : x * 100));
  return { s, t, b, r };
}
async function sincronizarShareDia({ pool, ml, storeId, adv, dia }) {
  const site = adv.site_id || 'MLB';
  const camps = await paginar(ml, storeId, `/advertising/${site}/advertisers/${adv.advertiser_id}/product_ads/campaigns/search?date_from=${dia}&date_to=${dia}&metrics=${METRICAS_SHARE}`);
  let n = 0;
  for (const c of camps) {
    const m = c.metrics || {};
    const { s, t, b, r } = normalizarShare(m);
    if (s == null && b == null && r == null) continue;
    await pool.query(
      `INSERT INTO ads_campanha_dia (campaign_id, dia, store_id, prints, impression_share, top_impression_share, lost_by_budget, lost_by_rank, atualizado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
       ON CONFLICT (campaign_id, dia) DO UPDATE SET store_id=EXCLUDED.store_id, prints=EXCLUDED.prints, impression_share=EXCLUDED.impression_share,
         top_impression_share=EXCLUDED.top_impression_share, lost_by_budget=EXCLUDED.lost_by_budget, lost_by_rank=EXCLUDED.lost_by_rank, atualizado_em=now()`,
      [c.id, storeId, dia, num(m.prints) || null, s, t, b, r]);
    n++;
  }
  return n;
}

async function sincronizarDia({ pool, ml, storeId, adv, dia }) {
  const site = adv.site_id || 'MLB';
  const ads = await paginar(ml, storeId, `/advertising/${site}/advertisers/${adv.advertiser_id}/product_ads/ads/search?date_from=${dia}&date_to=${dia}&metrics=${METRICAS}`);
  const linhas = ads.filter((a) => a.item_id).map((a) => {
    const m = a.metrics || {};
    return { item: a.item_id, camp: a.campaign_id || null, prints: num(m.prints), clicks: num(m.clicks), cost: num(m.cost),
      da: num(m.direct_amount), ia: num(m.indirect_amount), ta: num(m.total_amount),
      du: num(m.direct_units_quantity), iu: num(m.indirect_units_quantity), u: num(m.units_quantity) };
  }).filter((l) => l.prints || l.clicks || l.cost || l.ta || l.u);
  const cx = await pool.connect();
  try {
    await cx.query('BEGIN');
    await cx.query('DELETE FROM ads_item_dia WHERE store_id = $1 AND dia = $2', [storeId, dia]);
    for (const l of linhas) {
      await cx.query(
        `INSERT INTO ads_item_dia (dia, item_id, store_id, campaign_id, prints, clicks, cost, direct_amount, indirect_amount, total_amount, direct_units, indirect_units, units, atualizado_em)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
         ON CONFLICT (dia, item_id) DO UPDATE SET store_id=EXCLUDED.store_id, campaign_id=EXCLUDED.campaign_id, prints=EXCLUDED.prints, clicks=EXCLUDED.clicks,
           cost=EXCLUDED.cost, direct_amount=EXCLUDED.direct_amount, indirect_amount=EXCLUDED.indirect_amount, total_amount=EXCLUDED.total_amount,
           direct_units=EXCLUDED.direct_units, indirect_units=EXCLUDED.indirect_units, units=EXCLUDED.units, atualizado_em=now()`,
        [dia, l.item, storeId, l.camp, l.prints, l.clicks, l.cost, l.da, l.ia, l.ta, l.du, l.iu, l.u]);
    }
    await cx.query(`INSERT INTO ads_sync_dias (store_id, dia, anuncios, erro, atualizado_em) VALUES ($1,$2,$3,NULL,now())
      ON CONFLICT (store_id, dia) DO UPDATE SET anuncios=EXCLUDED.anuncios, erro=NULL, atualizado_em=now()`, [storeId, dia, linhas.length]);
    await cx.query('COMMIT');
  } catch (e) { await cx.query('ROLLBACK').catch(() => {}); throw e; } finally { cx.release(); }
  return linhas.length;
}

// Dias (AAAA-MM-DD) da janela [hoje-n+1 … ontem] que a loja ainda não tem (ou que deram erro).
async function diasFaltando(pool, storeId, n) {
  const { rows } = await pool.query(
    `SELECT to_char(d, 'YYYY-MM-DD') AS dia FROM generate_series((now() AT TIME ZONE 'America/Sao_Paulo')::date - $2::int,
            (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1, interval '1 day') d
      WHERE NOT EXISTS (SELECT 1 FROM ads_sync_dias s WHERE s.store_id = $1 AND s.dia = d::date AND s.erro IS NULL)
      ORDER BY d DESC`, [storeId, n]);
  return rows.map((r) => r.dia);
}

// dias: lista AAAA-MM-DD | { backfill: N } completa os que faltam nos últimos N dias. Erro num dia não para os outros.
async function sincronizarLoja({ pool, ml, storeId, dias = [], backfill = 0, campanhas = true, log = console.log }) {
  const adv = await anunciante(ml, storeId);
  if (!adv) return { semAnunciante: true, campanhas: 0, dias: 0, anuncios: 0, erros: 0 };
  const nCamp = campanhas ? await sincronizarCampanhas({ pool, ml, storeId, adv }) : 0;
  const lista = [...new Set([...dias, ...(backfill ? await diasFaltando(pool, storeId, backfill) : [])])];
  let anuncios = 0, erros = 0;
  for (const dia of lista) {
    try {
      anuncios += await sincronizarDia({ pool, ml, storeId, adv, dia });
      try { await sincronizarShareDia({ pool, ml, storeId, adv, dia }); } catch (e) { log(`[ads-hist] loja ${storeId} dia ${dia} disputa de impressões: ${e.message}`); }
    }
    catch (e) {
      erros++; log(`[ads-hist] loja ${storeId} dia ${dia}: ${e.message}`);
      await pool.query(`INSERT INTO ads_sync_dias (store_id, dia, erro, atualizado_em) VALUES ($1,$2,$3,now())
        ON CONFLICT (store_id, dia) DO UPDATE SET erro=EXCLUDED.erro, atualizado_em=now()`, [storeId, dia, String(e.message).slice(0, 400)]).catch(() => {});
      if (/429|cooldown/.test(e.message)) break;   // rate limit: para esta loja, a próxima rodada continua
    }
  }
  return { campanhas: nCamp, dias: lista.length, anuncios, erros };
}

module.exports = { sincronizarLoja, sincronizarDia, sincronizarCampanhas, sincronizarShareDia, normalizarShare, diasFaltando };
