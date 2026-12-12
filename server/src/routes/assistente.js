// Central do Assistente (fase 1) — ver .claude/assistente.md. Só lê o banco; nenhuma chamada ao Mercado Livre.
//   GET  /api/assistente/cards        → { gerado_em, cards[], ocultos, fontes } (cards já sem os feitos/silenciados)
//   POST /api/assistente/acao         → { card_id, acao: feito|silenciar|reabrir, dias?, assinatura?, tipo?, titulo? }
//   GET  /api/assistente/historico    → últimas 100 decisões
//   Fase 2 (rascunhos da IA — ver assistente.md):
//   GET  /api/assistente/rascunho?tipo=resposta|titulo&ref=   → último rascunho em aberto (ou null) + ia_configurada
//   POST /api/assistente/rascunho/resposta/:questionId        → IA escreve a resposta (não publica)
//   POST /api/assistente/rascunho/titulo/:itemId              → IA sugere o título (não altera o anúncio)
//   POST /api/assistente/rascunho/:id/publicar  { texto }     → resposta: publica no ML (bloqueia se tiver [confirmar …])
//   POST /api/assistente/rascunho/:id/usado     { texto }     → título: você aplicou no ML; registra
//   POST /api/assistente/rascunho/:id/descartar
//   Fase 3 (fornecedores para o pedido de compra):
//   GET  /api/assistente/fornecedores            → lista (com nº de anúncios ligados)
//   POST /api/assistente/fornecedores            → cria { nome, email?, contato?, telefone?, prazo_dias?, obs? }
//   PUT  /api/assistente/fornecedores/:id        → edita (mesmos campos)
//   DELETE /api/assistente/fornecedores/:id      → apaga (e as ligações)
//   PUT  /api/assistente/fornecedor-item         → { item_id, fornecedor_id|null } liga/desliga o anúncio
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

// ── Fase 2: rascunhos da IA ──
const redis = require('../db/redis');
const limparCache = () => redis.del(CACHE_KEY).catch(() => {});
const TEM_CONFIRMAR = /\[\s*confirmar/i;
const historico = (ref, tipo, titulo, acao, usuario) => pool.query(`INSERT INTO assistente_historico (card_id, tipo, titulo, acao, usuario) VALUES ($1, $2, $3, $4, $5)`,
  [ref, tipo, titulo ? String(titulo).slice(0, 200) : null, acao, usuario]);

router.get('/rascunho', async (req, res) => {
  try {
    const tipo = String(req.query.tipo || ''), ref = String(req.query.ref || '');
    if (!['resposta', 'titulo'].includes(tipo) || !ref) return res.status(400).json({ error: 'tipo e ref obrigatórios' });
    const { rows } = await pool.query(`SELECT * FROM assistente_rascunhos WHERE tipo = $1 AND ref = $2 AND status = 'rascunho' ORDER BY criado_em DESC LIMIT 1`, [tipo, ref]);
    res.json({ rascunho: rows[0] || null, ia_configurada: require('../ai/llm').isConfigured() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
for (const [tipo, fn] of [['resposta', 'rascunhoResposta'], ['titulo', 'rascunhoTitulo']]) {
  router.post(`/rascunho/${tipo}/:ref`, async (req, res) => {
    try {
      if (!require('../ai/llm').isConfigured()) return res.status(400).json({ error: 'IA não configurada — defina ANTHROPIC_API_KEY no .env do servidor.' });
      const ref = String(req.params.ref || '');
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(ref)) return res.status(400).json({ error: 'referência inválida' });
      // gera de novo: o rascunho anterior em aberto vira descartado (fica no histórico de rascunhos)
      await pool.query(`UPDATE assistente_rascunhos SET status = 'descartado', decidido_em = now(), decidido_por = $3 WHERE tipo = $1 AND ref = $2 AND status = 'rascunho'`, [tipo, ref, usuarioDe(req)]);
      const r = await require('../assistenteIa')[fn](ref, usuarioDe(req));
      res.json({ rascunho: r });
    } catch (e) { console.error(`[assistente] rascunho ${tipo}`, e.message); res.status(e.status || 500).json({ error: e.message }); }
  });
}
async function rascunhoAberto(id) {
  const { rows: [r] } = await pool.query(`SELECT * FROM assistente_rascunhos WHERE id = $1`, [id]);
  if (!r) throw Object.assign(new Error('rascunho não encontrado'), { status: 404 });
  if (r.status !== 'rascunho') throw Object.assign(new Error(`esse rascunho já foi ${r.status}`), { status: 409 });
  return r;
}
router.post('/rascunho/:id(\\d+)/publicar', async (req, res) => {
  try {
    const r = await rascunhoAberto(req.params.id);
    if (r.tipo !== 'resposta') return res.status(400).json({ error: 'só resposta de pergunta é publicada por aqui' });
    const texto = String((req.body && req.body.texto) || r.texto).trim();
    if (TEM_CONFIRMAR.test(texto)) return res.status(400).json({ error: 'Ainda tem [confirmar: …] no texto — complete a informação antes de publicar.' });
    await require('../perguntas').responderPergunta(r.ref, texto);   // publica no ML (ação explícita) e marca no banco
    await pool.query(`UPDATE assistente_rascunhos SET status = 'publicado', texto_final = $2, decidido_por = $3, decidido_em = now() WHERE id = $1`, [r.id, texto, usuarioDe(req)]);
    await historico(`pergunta:${r.ref}`, 'perguntas', (r.extra && r.extra.pergunta) || 'Resposta', texto === r.texto ? 'publicou resposta da IA' : 'publicou resposta (editada)', usuarioDe(req));
    limparCache(); res.json({ ok: true });
  } catch (e) { console.error('[assistente] publicar', e.message); res.status(e.status || 500).json({ error: e.message }); }
});
router.post('/rascunho/:id(\\d+)/usado', async (req, res) => {
  try {
    const r = await rascunhoAberto(req.params.id);
    const texto = String((req.body && req.body.texto) || r.texto).trim().slice(0, 200);
    await pool.query(`UPDATE assistente_rascunhos SET status = 'usado', texto_final = $2, decidido_por = $3, decidido_em = now() WHERE id = $1`, [r.id, texto, usuarioDe(req)]);
    await historico(`titulo:${r.ref}`, 'qualidade', texto, 'título aplicado no ML (manual)', usuarioDe(req));
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
router.post('/rascunho/:id(\\d+)/descartar', async (req, res) => {
  try {
    const r = await rascunhoAberto(req.params.id);
    await pool.query(`UPDATE assistente_rascunhos SET status = 'descartado', decidido_por = $2, decidido_em = now() WHERE id = $1`, [r.id, usuarioDe(req)]);
    await historico(`${r.tipo === 'resposta' ? 'pergunta' : 'titulo'}:${r.ref}`, r.tipo === 'resposta' ? 'perguntas' : 'qualidade', r.texto, 'descartou rascunho da IA', usuarioDe(req));
    res.json({ ok: true });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// ── Fase 3: fornecedores ──
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function dadosFornecedor(b = {}) {
  const t = (v, max) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
  const f = { nome: t(b.nome, 120), email: t(b.email, 160), contato: t(b.contato, 80), telefone: t(b.telefone, 40), obs: t(b.obs, 500),
    prazo_dias: b.prazo_dias == null || b.prazo_dias === '' ? null : parseInt(b.prazo_dias, 10) };
  if (!f.nome || f.nome.length < 2) throw Object.assign(new Error('Informe o nome do fornecedor (2 letras ou mais).'), { status: 400 });
  if (f.email && !EMAIL_OK.test(f.email)) throw Object.assign(new Error('E-mail inválido — confira (ex.: compras@fornecedor.com.br).'), { status: 400 });
  if (f.prazo_dias != null && !(f.prazo_dias >= 0 && f.prazo_dias <= 365)) throw Object.assign(new Error('Prazo em dias entre 0 e 365.'), { status: 400 });
  return f;
}
const dup = (e) => (e.code === '23505' ? Object.assign(new Error('Já existe um fornecedor com esse nome.'), { status: 409 }) : e);
router.get('/fornecedores', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT f.*, (SELECT COUNT(*)::int FROM fornecedor_itens fi WHERE fi.fornecedor_id = f.id) AS itens FROM fornecedores f ORDER BY lower(f.nome)`);
    res.json({ fornecedores: rows });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/fornecedores', async (req, res) => {
  try {
    const f = dadosFornecedor(req.body);
    const { rows: [r] } = await pool.query(`INSERT INTO fornecedores (nome, email, contato, telefone, prazo_dias, obs) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [f.nome, f.email, f.contato, f.telefone, f.prazo_dias, f.obs]).catch((e) => { throw dup(e); });
    limparCache(); res.json({ fornecedor: r });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
router.put('/fornecedores/:id(\\d+)', async (req, res) => {
  try {
    const f = dadosFornecedor(req.body);
    const { rows: [r] } = await pool.query(`UPDATE fornecedores SET nome=$2, email=$3, contato=$4, telefone=$5, prazo_dias=$6, obs=$7, atualizado_em=now() WHERE id=$1 RETURNING *`,
      [req.params.id, f.nome, f.email, f.contato, f.telefone, f.prazo_dias, f.obs]).catch((e) => { throw dup(e); });
    if (!r) return res.status(404).json({ error: 'fornecedor não encontrado' });
    limparCache(); res.json({ fornecedor: r });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
router.delete('/fornecedores/:id(\\d+)', async (req, res) => {
  try {
    const { rowCount } = await pool.query(`DELETE FROM fornecedores WHERE id = $1`, [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'fornecedor não encontrado' });
    console.log(`[assistente] fornecedor ${req.params.id} apagado por ${usuarioDe(req) || '—'}`);
    limparCache(); res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/fornecedor-item', async (req, res) => {
  try {
    const itemId = String((req.body && req.body.item_id) || ''), fid = req.body && req.body.fornecedor_id;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(itemId)) return res.status(400).json({ error: 'anúncio inválido' });
    if (fid == null || fid === '') await pool.query(`DELETE FROM fornecedor_itens WHERE item_id = $1`, [itemId]);
    else {
      const { rowCount } = await pool.query(`SELECT 1 FROM fornecedores WHERE id = $1`, [fid]);
      if (!rowCount) return res.status(404).json({ error: 'fornecedor não encontrado' });
      await pool.query(`INSERT INTO fornecedor_itens (item_id, fornecedor_id, ligado_por) VALUES ($1, $2, $3)
                        ON CONFLICT (item_id) DO UPDATE SET fornecedor_id = EXCLUDED.fornecedor_id, ligado_por = EXCLUDED.ligado_por, ligado_em = now()`, [itemId, fid, usuarioDe(req)]);
    }
    limparCache(); res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
