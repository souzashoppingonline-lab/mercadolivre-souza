// Monitor de Promoções (v193) — GET /api/promo-monitor?store_id&busca
// Só lê o banco: o estado vem do job checkPromocoes (worker, a cada 30 min) em promo_monitor.
// Página: pages/promocoes.html, aba "Monitor (agora)". Regras em .claude/business-rules.md.
const express = require('express');
const pool = require('../db/pool');
const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const storeId = req.query.store_id ? String(req.query.store_id) : null;
    const busca = String(req.query.busca || '').trim();
    const params = [storeId, busca ? `%${busca}%` : null];
    const { rows } = await pool.query(
      `SELECT pm.item_id, pm.store_id, pm.em_promo, pm.preco_atual, pm.preco_cheio, pm.desconto_pct, pm.promo_tipo,
              pm.ultimo_preco_promo, pm.entrou_em, pm.saiu_em, pm.verificado_em, pm.erro,
              i.title, i.thumbnail, i.permalink, i.available_quantity, s.nickname AS loja,
              v.u7, v.u30
         FROM promo_monitor pm
         JOIN items i ON i.ml_id = pm.item_id
         LEFT JOIN stores s ON s.id = pm.store_id
         LEFT JOIN LATERAL (SELECT COALESCE(SUM(quantity) FILTER (WHERE date_created >= now() - interval '7 days'), 0)::int AS u7,
                                   COALESCE(SUM(quantity), 0)::int AS u30
                              FROM orders o WHERE o.item_id = pm.item_id AND o.status <> 'cancelled' AND o.date_created >= now() - interval '30 days') v ON true
        WHERE i.status = 'active'
          AND ($1::text IS NULL OR pm.store_id::text = $1)
          AND ($2::text IS NULL OR i.title ILIKE $2 OR pm.item_id ILIKE $2)
        ORDER BY v.u30 DESC NULLS LAST
        LIMIT 1000`, params);
    const hojeIni = `date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'`;
    const { rows: [ev] } = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE evento = 'saiu' AND em >= ${hojeIni})::int AS saiu_hoje,
              COUNT(*) FILTER (WHERE evento = 'entrou' AND em >= ${hojeIni})::int AS entrou_hoje
         FROM promo_monitor_eventos WHERE em >= now() - interval '2 days' AND ($1::text IS NULL OR store_id::text = $1)`, [storeId]);
    const ultima = rows.reduce((m, r) => (r.verificado_em && (!m || r.verificado_em > m) ? r.verificado_em : m), null);
    const num = (v) => (v == null ? null : Number(v));
    res.json({
      resumo: { total: rows.length, em_promo: rows.filter((r) => r.em_promo).length, sem_promo: rows.filter((r) => !r.em_promo).length,
        saiu_hoje: ev.saiu_hoje, entrou_hoje: ev.entrou_hoje, verificado_em: ultima },
      itens: rows.map((r) => ({ ...r, preco_atual: num(r.preco_atual), preco_cheio: num(r.preco_cheio), desconto_pct: num(r.desconto_pct),
        ultimo_preco_promo: num(r.ultimo_preco_promo) })),
    });
  } catch (e) {
    console.error('[api/promo-monitor]', e.message);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
