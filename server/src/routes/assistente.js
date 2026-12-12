// Central do Assistente (fase 1) — ver .claude/assistente.md. Só lê o banco; nenhuma chamada ao Mercado Livre.
//   GET  /api/assistente/cards        → { gerado_em, cards[], ocultos, fontes } (cards já sem os feitos/silenciados)
//   POST /api/assistente/acao         → { card_id, acao: feito|silenciar|reabrir, dias?, assinatura?, tipo?, titulo? }
//   GET  /api/assistente/historico    → últimas 100 decisões
const express = require('express');
const pool = require('../db/pool');
const { cached } = require('../db/cached');
const { montarCards } = require('../assistente');

const router = express.Router();
const usuarioDe = (req) => (req.staffUser && req.staffUser.username) || null;
const CACHE_KEY = 'assistente:cards', CACHE_TTL = 120;   // 2 min: as fontes mudam devagar (sync/jobs)

router.get('/cards', async (req, res) => {
  try {
    const base = await cached(CACHE_KEY, CACHE_TTL, montarCards);
    const { rows } = await pool.query(`SELECT card_id, acao, assinatura, ate FROM assistente_acoes`);
    const acoes = new Map(rows.map((r) => [r.card_id, r]));
    const agora = Date.now();
    const visiveis = base.cards.filter((c) => {
      const a = acoes.get(c.id); if (!a) return true;
      if (a.acao === 'silenciado') return !(a.ate && new Date(a.ate).getTime() > agora);
      return a.assinatura !== c.assinatura;   // feito: volta quando o conteúdo mudar
    });
    res.json({ gerado_em: base.gerado_em, cards: visiveis, ocultos: base.cards.length - visiveis.length, fontes: base.fontes });
  } catch (e) { console.error('[assistente] cards', e.message); res.status(500).json({ error: e.message }); }
});

router.post('/acao', async (req, res) => {
  try {
    const { card_id, acao, assinatura = null, tipo = null, titulo = null } = req.body || {};
    if (!card_id || typeof card_id !== 'string' || card_id.length > 120) return res.status(400).json({ error: 'card_id inválido' });
    if (!['feito', 'silenciar', 'reabrir'].includes(acao)) return res.status(400).json({ error: 'ação inválida (feito, silenciar ou reabrir)' });
    const usuario = usuarioDe(req);
    if (acao === 'reabrir') await pool.query(`DELETE FROM assistente_acoes WHERE card_id = $1`, [card_id]);
    else {
      const dias = acao === 'silenciar' ? Math.min(Math.max(parseInt(req.body.dias, 10) || 1, 1), 30) : null;
      await pool.query(`INSERT INTO assistente_acoes (card_id, acao, assinatura, ate, usuario, atualizado_em)
                        VALUES ($1, $2, $3, CASE WHEN $4::int IS NULL THEN NULL ELSE now() + make_interval(days => $4::int) END, $5, now())
                        ON CONFLICT (card_id) DO UPDATE SET acao = EXCLUDED.acao, assinatura = EXCLUDED.assinatura, ate = EXCLUDED.ate, usuario = EXCLUDED.usuario, atualizado_em = now()`,
      [card_id, acao === 'feito' ? 'feito' : 'silenciado', assinatura, dias, usuario]);
    }
    await pool.query(`INSERT INTO assistente_historico (card_id, tipo, titulo, acao, usuario) VALUES ($1, $2, $3, $4, $5)`,
      [card_id, tipo, titulo ? String(titulo).slice(0, 200) : null, acao === 'silenciar' ? `silenciar ${Math.min(Math.max(parseInt(req.body.dias, 10) || 1, 1), 30)}d` : acao, usuario]);
    res.json({ ok: true });
  } catch (e) { console.error('[assistente] acao', e.message); res.status(500).json({ error: e.message }); }
});

router.get('/historico', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT card_id, tipo, titulo, acao, usuario, criado_em FROM assistente_historico ORDER BY criado_em DESC LIMIT 100`);
    res.json({ historico: rows });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
