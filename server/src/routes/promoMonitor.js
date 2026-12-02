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
              v.u7, v.u30,
              pd.preco AS preco_desejado, pd.sem_promocao, pd.obs AS preco_desejado_obs, pd.atualizado_por AS preco_desejado_por, pd.atualizado_em AS preco_desejado_em
         FROM promo_monitor pm
         LEFT JOIN preco_desejado pd ON pd.item_id = pm.item_id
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
      // v197.1: foto do ML vem 'http://…mlstatic…' — numa página https alguns navegadores bloqueiam (sem foto).
      itens: rows.map((r) => ({ ...r, thumbnail: r.thumbnail ? String(r.thumbnail).replace(/^http:\/\//i, 'https://') : null, preco_atual: num(r.preco_atual), preco_cheio: num(r.preco_cheio), desconto_pct: num(r.desconto_pct),
        ultimo_preco_promo: num(r.ultimo_preco_promo), preco_desejado: num(r.preco_desejado) })),
    });
  } catch (e) {
    console.error('[api/promo-monitor]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Preço desejado (v193.2, pedido do usuário): o dono grava o preço em que quer o anúncio; o
// analista vê na tela e replica no ML. preco vazio/null = apaga. Quem gravou = usuário logado.
router.patch('/preco-desejado/:itemId', async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!/^[A-Z]{3}\d{5,15}$/i.test(itemId)) return res.status(400).json({ error: 'MLB inválido' });
    const bruto = req.body && req.body.preco;
    // v193.3: sem_promocao = o dono ranqueia esse anúncio SEM promoção (preço desejado = preço cheio).
    const semPromocao = !!(req.body && req.body.sem_promocao);
    const semPreco = bruto === null || bruto === '' || bruto === undefined;
    if (semPreco && !semPromocao) {
      await pool.query(`DELETE FROM preco_desejado WHERE item_id = $1`, [itemId]);
      return res.json({ ok: true, apagado: true });
    }
    const preco = semPreco ? null : Math.round(Number(bruto) * 100) / 100;
    if (preco !== null && (!Number.isFinite(preco) || preco <= 0 || preco > 1000000)) return res.status(400).json({ error: 'preço inválido' });
    const obs = req.body.obs ? String(req.body.obs).trim().slice(0, 300) : null;
    const por = req.staffUser?.username || null;
    const { rows } = await pool.query(
      `INSERT INTO preco_desejado (item_id, preco, sem_promocao, obs, atualizado_por, atualizado_em) VALUES ($1,$2,$3,$4,$5, now())
       ON CONFLICT (item_id) DO UPDATE SET preco = EXCLUDED.preco, sem_promocao = EXCLUDED.sem_promocao, obs = EXCLUDED.obs,
         atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()
       RETURNING item_id, preco, sem_promocao, obs, atualizado_por, atualizado_em`, [itemId, preco, semPromocao, obs, por]);
    res.json({ ok: true, ...rows[0], preco: rows[0].preco == null ? null : Number(rows[0].preco) });
  } catch (e) {
    console.error('[api/promo-monitor/preco-desejado]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// "🔄 Conferir agora" (v193.4): confere 1 anúncio no ML na hora (ação explícita do usuário —
// exceção permitida à regra de leitura sem mlClient), grava e avisa entrou/saiu igual ao job.
router.post('/conferir/:itemId', async (req, res) => {
  try {
    const itemId = String(req.params.itemId || '').trim();
    if (!/^[A-Z]{3}\d{5,15}$/i.test(itemId)) return res.status(400).json({ error: 'MLB inválido' });
    const pmd = require('../promoMonitorDados');
    const { rows: [it] } = await pool.query(pmd.SQL_ITENS, [itemId]);
    if (!it) return res.status(404).json({ error: 'anúncio não encontrado (ativo, ML, loja com token)' });
    const { rows: [prev] } = await pool.query(`SELECT * FROM promo_monitor WHERE item_id = $1`, [itemId]);
    const r = await pmd.conferirItem({ pool, ml: require('../mlClient'), tgNotify: require('../notify').tgNotify, it, prev: prev || null });
    if (!r.ok) return res.status(502).json({ error: 'o Mercado Livre não respondeu: ' + r.erro });
    if (r.ev) await require('../ws/hub').publish('promo_monitor', { item_id: itemId, evento: r.ev }).catch(() => {});
    res.json({ ok: true, evento: r.ev, em_promo: r.novo.emPromo, preco_atual: r.novo.precoAtual, preco_cheio: r.novo.precoCheio, desconto_pct: r.novo.descontoPct });
  } catch (e) {
    console.error('[api/promo-monitor/conferir]', e.message);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
