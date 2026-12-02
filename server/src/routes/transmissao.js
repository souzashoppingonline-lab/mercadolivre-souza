// Reativar clientes / Canal de transmissão do ML (v196) — aba "📣 Reativar" em Clientes.
//   GET   /api/transmissao/reativar?store_id&ordem&faixa   → sumidos 30+ dias por loja, lista, o que eles compravam, último envio, dias do lembrete
//   POST  /api/transmissao/enviado {store_id, obs} → registra "enviei a comunicação hoje" (o envio é no painel do ML)
//   PATCH /api/transmissao/lembrete {dias:[0..6]} → dias da semana do lembrete (Telegram tg_transmissao, 10:05)
// Só banco. Regras em ../transmissao.js; ver .claude/business-rules.md ("Reativar clientes").
const express = require('express');
const pool = require('../db/pool');
const { carregarReativar } = require('../transmissaoDados');
const { lerDias, faixa } = require('../transmissao');
const router = express.Router();

router.get('/reativar', async (req, res) => {
  try {
    const storeId = req.query.store_id ? String(req.query.store_id) : '';
    const [d, cfg] = await Promise.all([
      carregarReativar({ pool, storeId, ordem: String(req.query.ordem || 'valor'), faixa: String(req.query.faixa || '') }),
      pool.query(`SELECT key, value FROM app_config WHERE key IN ('transmissao_lembrete_dias','tg_transmissao')`),
    ]);
    const m = Object.fromEntries(cfg.rows.map((r) => [r.key, r.value]));
    d.clientes.forEach((c) => { c.faixa = faixa(c.dias); });
    res.json({ ...d, lembrete: { dias: lerDias(m.transmissao_lembrete_dias ?? '1,4'), ativo: m.tg_transmissao !== 'false', hora: '10:05' } });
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
    const { rows: [{ n }] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM vw_ml_orders WHERE status <> 'cancelled' AND buyer_nickname <> '' AND store_id = $1::bigint
          AND date_created >= now() - interval '365 days' GROUP BY buyer_nickname HAVING MAX(date_created) < now() - interval '30 days') x`, [storeId]);
    const { rows: [r] } = await pool.query(
      `INSERT INTO transmissao_envios (store_id, enviado_por, obs, clientes_30) VALUES ($1,$2,$3,$4) RETURNING *`,
      [storeId, req.staffUser?.username || null, obs, n]);
    res.json({ ok: true, envio: r });
  } catch (e) {
    console.error('[api/transmissao/enviado]', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.patch('/lembrete', async (req, res) => {
  try {
    const dias = lerDias(Array.isArray(req.body?.dias) ? req.body.dias.join(',') : req.body?.dias);
    await pool.query(`INSERT INTO app_config (key, value, updated_at) VALUES ('transmissao_lembrete_dias', $1, now())
                      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [dias.join(',')]);
    res.json({ ok: true, dias });
  } catch (e) {
    console.error('[api/transmissao/lembrete]', e.message);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
