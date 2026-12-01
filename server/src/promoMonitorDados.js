// Monitor de Promoções (v193.4) — conferência de 1 anúncio no ML + gravação + aviso. Usado pelo
// job checkPromocoes (worker, a cada 30 min, todos os que vendem) e pelo botão "🔄 Conferir agora"
// (POST /api/promo-monitor/conferir/:itemId) — uma regra só. Regras puras em ./promoMonitor.js.
const promoMonitor = require('./promoMonitor');

// Anúncios ML ativos com dados pro aviso. `$1` = item_id (null = todos que venderam em 30 dias).
const SQL_ITENS = `
  SELECT i.ml_id, i.store_id, i.title, i.permalink, s.nickname AS loja, v.u30,
         COALESCE(pd.sem_promocao, false) AS sem_promocao, pd.preco AS preco_desejado
    FROM items i JOIN stores s ON s.id = i.store_id
    LEFT JOIN preco_desejado pd ON pd.item_id = i.ml_id
    JOIN LATERAL (SELECT COALESCE(SUM(quantity), 0)::int AS u30 FROM orders o
                   WHERE o.item_id = i.ml_id AND o.status <> 'cancelled' AND o.date_created >= now() - interval '30 days') v ON true
    LEFT JOIN marketplaces m ON m.id = i.marketplace_id
   WHERE i.status = 'active' AND COALESCE(m.code, 'ML') = 'ML' AND s.access_token IS NOT NULL
     AND ($1::text IS NOT NULL OR v.u30 > 0) AND ($1::text IS NULL OR i.ml_id = $1)
   ORDER BY v.u30 DESC LIMIT 600`;

// Confere 1 anúncio (`it` = linha de SQL_ITENS, `prev` = linha atual de promo_monitor ou null).
// Devolve { ok, ev ('entrou'|'saiu'|null), erro, novo }.
async function conferirItem({ pool, ml, tgNotify, it, prev }) {
  let novo = null, erro = null;
  try { novo = promoMonitor.classificarSalePrice(await ml.getItemSalePrice(it.ml_id, it.store_id)); } catch (e) { erro = e.message; }
  if (!novo) {
    try { novo = promoMonitor.classificarItem(await ml.getItem(it.ml_id, it.store_id)); erro = null; } catch (e) { erro = e.message; }
  }
  if (!novo) {
    await pool.query(`INSERT INTO promo_monitor (item_id, store_id, erro, verificado_em) VALUES ($1,$2,$3,now())
                      ON CONFLICT (item_id) DO UPDATE SET erro = EXCLUDED.erro`, [it.ml_id, it.store_id, String(erro || 'sem resposta').slice(0, 300)]);
    return { ok: false, ev: null, erro: erro || 'sem resposta', novo: null };
  }
  const p = prev || null;
  const ev = promoMonitor.transicao(p, novo);
  await pool.query(
    `INSERT INTO promo_monitor (item_id, store_id, em_promo, preco_atual, preco_cheio, desconto_pct, promo_tipo, ultimo_preco_promo, entrou_em, saiu_em, verificado_em, fonte, erro)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), $11, NULL)
     ON CONFLICT (item_id) DO UPDATE SET store_id = EXCLUDED.store_id, em_promo = EXCLUDED.em_promo, preco_atual = EXCLUDED.preco_atual,
       preco_cheio = EXCLUDED.preco_cheio, desconto_pct = EXCLUDED.desconto_pct, promo_tipo = EXCLUDED.promo_tipo,
       ultimo_preco_promo = COALESCE(EXCLUDED.ultimo_preco_promo, promo_monitor.ultimo_preco_promo),
       entrou_em = COALESCE(EXCLUDED.entrou_em, promo_monitor.entrou_em), saiu_em = COALESCE(EXCLUDED.saiu_em, promo_monitor.saiu_em),
       verificado_em = now(), fonte = EXCLUDED.fonte, erro = NULL`,
    [it.ml_id, it.store_id, novo.emPromo, novo.precoAtual, novo.precoCheio, novo.descontoPct, novo.tipo,
     novo.emPromo ? novo.precoAtual : null, ev === 'entrou' || (!p && novo.emPromo) ? new Date() : null, ev === 'saiu' ? new Date() : null, novo.fonte]);
  // Mantém items.original_price coerente pras outras telas.
  await pool.query(`UPDATE items SET original_price = $1 WHERE ml_id = $2`, [novo.emPromo ? novo.precoCheio : 0, it.ml_id]);
  if (ev) {
    await pool.query(`INSERT INTO promo_monitor_eventos (item_id, store_id, evento, preco_antes, preco_depois, desconto_pct) VALUES ($1,$2,$3,$4,$5,$6)`,
      [it.ml_id, it.store_id, ev, p.preco_atual, novo.precoAtual, ev === 'saiu' ? p.desconto_pct : novo.descontoPct]);
    const base = { loja: it.loja, titulo: it.title, itemId: it.ml_id, permalink: it.permalink, unidades30: it.u30 };
    if (ev === 'saiu' && !it.sem_promocao) {   // marcado "sem promoção": sair é o esperado
      await tgNotify('tg_promocoes', promoMonitor.textoSaiuPromo({ ...base, precoAgora: novo.precoAtual, precoPromo: p.preco_atual, descontoPct: p.desconto_pct }));
    }
    if (ev === 'entrou') {   // v193.4: entrada também avisa (pedido do usuário — log na Tela Telegram)
      await tgNotify('tg_promocoes', promoMonitor.textoEntrouPromo({ ...base, precoAgora: novo.precoAtual, precoCheio: novo.precoCheio,
        descontoPct: novo.descontoPct, tipo: novo.tipo, precoDesejado: it.preco_desejado == null ? null : Number(it.preco_desejado), semPromocao: it.sem_promocao }));
    }
  }
  return { ok: true, ev, erro: null, novo };
}

module.exports = { SQL_ITENS, conferirItem };
