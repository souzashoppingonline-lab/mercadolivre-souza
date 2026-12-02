// Reativar clientes / Canal de transmissão do ML (v196) — aba "📣 Reativar" em Clientes.
//   GET   /api/transmissao/reativar?store_id&ordem&faixa(a,b)&gasto_min&item_id   → sumidos 30+ dias por loja, lista, o que eles compravam, último envio, dias do lembrete
//   POST  /api/transmissao/enviado {store_id, obs} → registra "enviei a comunicação hoje" (o envio é no painel do ML)
//   PATCH /api/transmissao/lembrete {dias?:[0..6], min_compras?} → dias do lembrete (tg_transmissao, 10:05) e mínimo de compras (padrão 3)
// Só banco. Regras em ../transmissao.js; ver .claude/business-rules.md ("Reativar clientes").
const express = require('express');
const pool = require('../db/pool');
const { carregarReativar, lerMinCompras } = require('../transmissaoDados');
const { lerDias, faixa } = require('../transmissao');
const router = express.Router();

router.get('/reativar', async (req, res) => {
  try {
    const storeId = req.query.store_id ? String(req.query.store_id) : '';
    const cfg = await pool.query(`SELECT key, value FROM app_config WHERE key IN ('transmissao_lembrete_dias','tg_transmissao','transmissao_min_compras')`);
    const m = Object.fromEntries(cfg.rows.map((r) => [r.key, r.value]));
    const minCompras = lerMinCompras(m.transmissao_min_compras);
    const d = await carregarReativar({ pool, storeId, ordem: String(req.query.ordem || 'valor'), faixa: String(req.query.faixa || ''),
      minCompras, gastoMin: req.query.gasto_min, itemId: req.query.item_id ? String(req.query.item_id).trim() : null });
    d.clientes.forEach((c) => { c.faixa = faixa(c.dias); });
    res.json({ ...d, min_compras: minCompras, lembrete: { dias: lerDias(m.transmissao_lembrete_dias ?? '1,4'), ativo: m.tg_transmissao !== 'false', hora: '10:05' } });
  } catch (e) {
    console.error('[api/transmissao/reativar]', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.post('/enviado', async (req, res) => {
  try {
    const storeId = String(req.body?.store_id || '').trim();
    if (!/^\d+$/.test(storeId)) return res.status(400).json({ error: 'escolha a loja' });
    const obs = String(req.body?.obs || '').trim().slice(0, 300) || null;
    const { rows: cfgMin } = await pool.query(`SELECT value FROM app_config WHERE key = 'transmissao_min_compras'`);
    const { rows: [{ n }] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM vw_ml_orders WHERE status <> 'cancelled' AND buyer_nickname <> '' AND store_id = $1::bigint
          AND date_created >= now() - interval '365 days' GROUP BY buyer_nickname
          HAVING MAX(date_created) < now() - interval '30 days' AND COUNT(*) >= $2) x`, [storeId, lerMinCompras(cfgMin[0] && cfgMin[0].value)]);
    const { rows: [r] } = await pool.query(
      `INSERT INTO transmissao_envios (store_id, enviado_por, obs, clientes_30) VALUES ($1,$2,$3,$4) RETURNING *`,
      [storeId, req.staffUser?.username || null, obs, n]);
    res.json({ ok: true, envio: r });
  } catch (e) {
    console.error('[api/transmissao/enviado]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// v196.3: também `min_compras` (regra "só quem fez N+ compras", padrão 3) — salva só o que vier.
router.patch('/lembrete', async (req, res) => {
  try {
    const salvar = (k, v) => pool.query(`INSERT INTO app_config (key, value, updated_at) VALUES ($1, $2, now())
                      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [k, String(v)]);
    const out = { ok: true };
    if (req.body?.dias !== undefined) {
      out.dias = lerDias(Array.isArray(req.body.dias) ? req.body.dias.join(',') : req.body.dias);
      await salvar('transmissao_lembrete_dias', out.dias.join(','));
    }
    if (req.body?.min_compras !== undefined) { out.min_compras = lerMinCompras(req.body.min_compras); await salvar('transmissao_min_compras', out.min_compras); }
    res.json(out);
  } catch (e) {
    console.error('[api/transmissao/lembrete]', e.message);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
