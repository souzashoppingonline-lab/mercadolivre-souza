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
//   PUT  /api/assistente/fornecedor-item         → { item_id, fornecedor_id|null, ordem: 1 (principal, padrão) | 2 (alternativo) } liga/desliga o anúncio
//   Fase 4:
//   GET  /api/assistente/resultados              → ações medidas (7 dias antes × depois) + resumo por tipo
//   GET  /api/assistente/pedidos?abertos=1       → pedidos de compra
//   POST /api/assistente/pedidos                 → { fornecedor_id, para, assunto, corpo, itens[{item_id,titulo,qtd}], enviar: true|false }
//                                                   enviar=true manda pelo serviço de e-mail (Resend); false = você mandou do seu e-mail
//   PATCH /api/assistente/pedidos/:id            → { status: confirmado|chegou|concluido|cancelado, prazo_previsto?, obs? }
//   Habilidade "produtividade da embalagem":
//   GET  /api/assistente/embalagem?dia=AAAA-MM-DD   → análise do dia (padrão: regra de datas) + 30 dias de tendência
//   POST /api/assistente/perguntar { pergunta }     → IA responde só com os números calculados (sem IA: resposta pronta pelos números)
//   GET  /api/assistente/fila?pessoas=N             → fila de hoje (falta bipar) × capacidade: término e cortes
//   GET  /api/assistente/vendas?hoje=1              → vendas do dia × mesmo dia da semana passada, 7d × 7d, por loja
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
    // Fase 4: "Feito" num aviso de anúncios começa a medir se funcionou (7 dias antes × 7 dias depois).
    let medindo = 0;
    if (acao === 'feito') {
      try {
        const base = await cached(CACHE_KEY, CACHE_TTL, montarCards), c = base.cards.find((x) => x.id === card_id);
        if (c) medindo = await require('../assistenteResultado').registrar({ cardId: card_id, tipo: c.tipo, acao: c.titulo, itens: c.itens, usuario });
      } catch (e) { console.error('[assistente] registrar acompanhamento', e.message); }
    }
    res.json({ ok: true, medindo });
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
    await require('../assistenteResultado').registrar({ cardId: `titulo:${r.ref}`, tipo: 'titulo', acao: `Título trocado para: ${texto}`,
      itens: [{ item_id: r.ref, nome: (r.extra && r.extra.titulo_atual) || r.ref }], usuario: usuarioDe(req) }).catch((e) => console.error('[assistente] acompanhar título', e.message));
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
    const ordem = Number(req.body && req.body.ordem) === 2 ? 2 : 1;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(itemId)) return res.status(400).json({ error: 'anúncio inválido' });
    if (fid == null || fid === '') await pool.query(`DELETE FROM fornecedor_itens WHERE item_id = $1 AND ordem = $2`, [itemId, ordem]);
    else {
      const { rowCount } = await pool.query(`SELECT 1 FROM fornecedores WHERE id = $1`, [fid]);
      if (!rowCount) return res.status(404).json({ error: 'fornecedor não encontrado' });
      const { rows: [outro] } = await pool.query(`SELECT fornecedor_id FROM fornecedor_itens WHERE item_id = $1 AND ordem = $2`, [itemId, ordem === 1 ? 2 : 1]);
      if (outro && String(outro.fornecedor_id) === String(fid)) return res.status(400).json({ error: 'Esse fornecedor já é o ' + (ordem === 1 ? '2º' : 'principal') + ' deste produto — escolha outro.' });
      await pool.query(`INSERT INTO fornecedor_itens (item_id, ordem, fornecedor_id, ligado_por) VALUES ($1, $2, $3, $4)
                        ON CONFLICT (item_id, ordem) DO UPDATE SET fornecedor_id = EXCLUDED.fornecedor_id, ligado_por = EXCLUDED.ligado_por, ligado_em = now()`, [itemId, ordem, fid, usuarioDe(req)]);
    }
    limparCache(); res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Fase 4: resultados (funcionou?) e pedidos de compra ──
router.get('/resultados', async (req, res) => {
  try {
    const { veredito } = require('../assistenteResultado');
    const [{ rows }, { rows: [pend] }] = await Promise.all([
      pool.query(`SELECT id, card_id, tipo, acao, item_id, item_titulo, usuario, feito_em, antes, depois, medido_em FROM assistente_acompanhamentos
                   WHERE medido_em IS NOT NULL AND medido_em >= now() - interval '90 days' ORDER BY medido_em DESC LIMIT 300`),
      pool.query(`SELECT COUNT(*)::int AS n, MIN(medir_em) AS proximo FROM assistente_acompanhamentos WHERE medido_em IS NULL`),
    ]);
    const lista = rows.map((r) => ({ ...r, ...veredito(r) }));
    const porTipo = {};
    for (const r of lista) {
      const t = porTipo[r.tipo] || (porTipo[r.tipo] = { tipo: r.tipo, total: 0, melhorou: 0, piorou: 0, igual: 0, soma_delta: 0 });
      t.total++; t[r.resultado]++; t.soma_delta += r.delta_vendas_pct;
    }
    res.json({ resultados: lista, por_tipo: Object.values(porTipo).map((t) => ({ ...t, media_delta_vendas_pct: Math.round(t.soma_delta / t.total) })),
      medindo: pend.n, proxima_medicao: pend.proximo });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const STATUS_PEDIDO = { confirmado: 'confirmado_em', chegou: 'chegou_em', concluido: 'concluido_em', cancelado: 'cancelado_em' };
const ABERTOS = ['enviado', 'confirmado', 'chegou'];
router.get('/pedidos', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM pedidos_compra ${req.query.abertos ? `WHERE status = ANY($1)` : ''} ORDER BY enviado_em DESC LIMIT 200`, req.query.abertos ? [ABERTOS] : []);
    res.json({ pedidos: rows });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
const htmlDoTexto = (t) => `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/\n/g, '<br>')}</div>`;
router.post('/pedidos', async (req, res) => {
  try {
    const b = req.body || {}, usuario = usuarioDe(req), enviar = !!b.enviar;
    const para = String(b.para || '').trim(), assunto = String(b.assunto || '').trim().slice(0, 200), corpo = String(b.corpo || '').trim().slice(0, 20000);
    const itens = (Array.isArray(b.itens) ? b.itens : []).filter((x) => x && x.item_id).slice(0, 100)
      .map((x) => ({ item_id: String(x.item_id).slice(0, 40), titulo: String(x.titulo || '').slice(0, 200), qtd: Math.max(0, parseInt(x.qtd, 10) || 0) }));
    if (!itens.length) return res.status(400).json({ error: 'pedido sem produtos' });
    if (!corpo) return res.status(400).json({ error: 'mensagem vazia' });
    if (enviar && !EMAIL_OK.test(para)) return res.status(400).json({ error: 'E-mail do fornecedor inválido — confira o campo "Para".' });
    const { rows: [f] } = b.fornecedor_id ? await pool.query(`SELECT id, nome, prazo_dias FROM fornecedores WHERE id = $1`, [b.fornecedor_id]) : { rows: [] };
    // estoque de cada item no momento do pedido — para saber depois se a mercadoria entrou
    const { rows: est } = await pool.query(`SELECT ml_id, available_quantity FROM items WHERE ml_id = ANY($1)`, [itens.map((x) => x.item_id)]);
    const em = new Map(est.map((r) => [r.ml_id, r.available_quantity])); itens.forEach((x) => { x.estoque_no_pedido = em.get(x.item_id) ?? null; });
    let emailId = null;
    if (enviar) {
      const resend = require('../resendClient');
      const copia = resend.destinatarios(process.env.RESEND_TO_EMAIL);   // você recebe cópia e o fornecedor responde para você
      const primeiro = copia ? String(Array.isArray(copia) ? copia[0] : copia).split(',')[0].trim() : null;
      try {
        const r = await resend.sendEmail({ to: para, subject: assunto || 'Pedido', html: htmlDoTexto(corpo), text: corpo, avisar: false,
          replyTo: process.env.PEDIDO_REPLY_TO || primeiro || undefined, bcc: copia || undefined });
        emailId = r && r.id ? String(r.id) : null;
      } catch (e) { return res.status(502).json({ error: `O e-mail não saiu: ${e.message}`, dica: resend.explicarErroEmail(e.message) }); }
    }
    const { rows: [p] } = await pool.query(`INSERT INTO pedidos_compra (fornecedor_id, fornecedor_nome, itens, para, assunto, corpo, via, email_id, enviado_por, prazo_previsto)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $10::int IS NULL THEN NULL ELSE (now() AT TIME ZONE 'America/Sao_Paulo')::date + $10::int END) RETURNING *`,
      [f ? f.id : null, f ? f.nome : (b.fornecedor_nome || null), JSON.stringify(itens), para || null, assunto || null, corpo, enviar ? 'sistema' : 'manual', emailId, usuario, f ? f.prazo_dias : null]);
    await historico(`pedido:${p.id}`, 'fornecedor', `Pedido para ${p.fornecedor_nome || 'fornecedor'} (${itens.length} produto(s))`, enviar ? 'pedido enviado pelo sistema' : 'pedido enviado do seu e-mail', usuario);
    limparCache(); res.json({ pedido: p });
  } catch (e) { console.error('[assistente] pedido', e.message); res.status(500).json({ error: e.message }); }
});
router.patch('/pedidos/:id(\\d+)', async (req, res) => {
  try {
    const b = req.body || {}, st = b.status ? String(b.status) : null;
    if (st && !STATUS_PEDIDO[st]) return res.status(400).json({ error: 'status inválido (confirmado, chegou, concluido ou cancelado)' });
    const prazo = b.prazo_previsto === undefined ? undefined : (b.prazo_previsto ? String(b.prazo_previsto).slice(0, 10) : null);
    if (prazo && !/^\d{4}-\d{2}-\d{2}$/.test(prazo)) return res.status(400).json({ error: 'previsão de chegada inválida (use a data, ex.: 20/12/2026)' });
    const { rows: [p] } = await pool.query(`UPDATE pedidos_compra SET
        status = COALESCE($2, status), ${st ? `${STATUS_PEDIDO[st]} = COALESCE(${STATUS_PEDIDO[st]}, now()),` : ''}
        prazo_previsto = CASE WHEN $3 THEN $4::date ELSE prazo_previsto END, obs = COALESCE($5, obs), atualizado_em = now()
      WHERE id = $1 RETURNING *`, [req.params.id, st, prazo !== undefined, prazo, b.obs ? String(b.obs).slice(0, 500) : null]);
    if (!p) return res.status(404).json({ error: 'pedido não encontrado' });
    if (st) await historico(`pedido:${p.id}`, 'fornecedor', `Pedido para ${p.fornecedor_nome || 'fornecedor'}`, `pedido ${st}`, usuarioDe(req));
    limparCache(); res.json({ pedido: p });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Habilidade: produtividade da embalagem (embalagemProdutividade.js) ──
const EP = require('../embalagemProdutividade');
router.get('/embalagem', async (req, res) => {
  try {
    const dia = req.query.dia ? String(req.query.dia).slice(0, 10) : EP.diaPadrao();
    res.json(await cached(`assistente:embalagem:${dia}`, 300, () => EP.analisar(dia)));
  } catch (e) { console.error('[assistente] embalagem', e.message); res.status(e.status || 500).json({ error: e.message }); }
});

// Habilidades que a pergunta aciona: embalagem (produtividade + fila de hoje) e vendas. Fora delas → diz o que sabe responder.
const RE_EMBALAGEM = /embal|empacot|bipa|expedi|produtiv|funcion[aá]ri|embalador|capacidade|pedidos? por (hora|pessoa)|equipe|fila|corte|d[aá] tempo|termin/i;
const RE_FILA = /fila|falta|faltam|corte|d[aá] tempo|termin|hoje|agora|restam/i;
const RE_VENDAS = /vend|fatur|receita|ticket|loja|marketplace|semana passada|caiu|cresceu/i;
const RE_FORTE_EMB = /embal|empacot|bipa|expedi|embalador/i;
function habilidadeDa(q) {
  if (RE_FORTE_EMB.test(q)) return 'embalagem';
  if (RE_VENDAS.test(q)) return 'vendas';
  if (RE_EMBALAGEM.test(q)) return 'embalagem';
  return null;
}
const REGRAS_COMUNS = `Responda em português do Brasil, direto, como um gerente de operação. Use SOMENTE os números do JSON — nunca invente número, nome, data ou causa. Se a pergunta não puder ser respondida com esses dados, diga isso claramente.
Responda APENAS com JSON: {"resposta": "2 a 6 frases", "destaques": [{"rotulo": "...", "valor": "..."}]} — até 6 destaques com os números principais (valores já formatados em pt-BR, R$ quando for dinheiro).`;
const SYSTEM_PERGUNTA = `Você é o assistente operacional de um e-commerce brasileiro (Mercado Livre e Shopee). ${REGRAS_COMUNS}
Dados: "dados" (produtividade da embalagem do dia analisado), "calculos" (contas já feitas para a pergunta) e, quando houver, "fila" (pedidos que faltam bipar HOJE × capacidade).
Regras:
- Sempre diga a data analisada (ou "hoje" para a fila).
- "capacidade_teorica_8h" (480 min ÷ tempo médio) é um TETO só com o tempo de embalar — nunca apresente como produtividade real. A estimativa realista é "capacidade_operacional_8h" (pedidos por hora observados × 8).
- Para "quantos funcionários para N pedidos", use "calculos.pessoas_para" (já arredondado para cima), pela capacidade operacional.
- Para fila/término/corte use "fila": pendentes, termina_as (com fila.pessoas), projecao por pessoas, por_corte (da_tempo, pessoas_necessarias) e "alerta". Diga de onde veio o ritmo (fila.ritmo_de). Se houver alerta, comece por ele.
- Para "melhorando ou piorando", use "dados.tendencia"; se for null, diga que ainda não há dias suficientes.
- Comparando embaladores, use pedidos_por_hora e tempo_medio_min; avise se algum trabalhou pouco tempo.
- Explique em 1 frase que início/fim vêm da gravação da embalagem.`;
const SYSTEM_VENDAS = `Você é o assistente comercial de um e-commerce brasileiro (Mercado Livre, Shopee e outros marketplaces). ${REGRAS_COMUNS}
Dados: "vendas" — dia analisado (total), mesmo dia da semana passada (semana_passada, variacao_pct), 7 dias fechados × 7 anteriores, e "lojas" (cada loja nos dois recortes, com variação e diferença em R$).
Regras:
- Sempre diga o dia analisado e com qual dia comparou. Se "parcial_ate" existir, o dia ainda não acabou: diga "até HH:MM" e que a comparação é até a mesma hora.
- "Qual loja caiu": use "lojas_que_cairam_no_dia" e "lojas_que_cairam_7d" (já ordenadas da maior queda em R$), cite a diferença em R$ e em %.
- Um dia isolado oscila; quando a variação do dia e a de 7 dias apontarem para lados diferentes, diga isso.
- Faturamento = valor dos pedidos não cancelados (não é lucro).`;
function calculosDaPergunta(q, a) {
  const c = {};
  const meta = q.match(/(\d{1,5})\s*(pedidos|envios|pacotes)/i), func = q.match(/(\d{1,3})\s*(funcion|pessoa|embalador)/i);
  if (meta && /quant[oa]s?\s+(funcion|pessoa|embalador)|precis/i.test(q)) c.pessoas_para = EP.pessoasPara(Number(meta[1]), a);
  if (func) { const n = Number(func[1]); c.capacidade_de_n_pessoas = { funcionarios: n,
    operacional_8h: a.equipe.capacidade_operacional_8h_pessoa != null ? a.equipe.capacidade_operacional_8h_pessoa * n : null,
    teorica_8h: a.equipe.capacidade_teorica_8h != null ? a.equipe.capacidade_teorica_8h * n : null }; }
  return c;
}
const nb = (v) => String(v).replace('.', ',');
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function respostaSemIa(a, calc, q = '', f = null) {
  const e = a.equipe, d = a.dia.split('-').reverse().join('/');
  const partes = [];
  if (f) {
    partes.push(f.alerta ? `⚠️ ${f.alerta}` : '');
    partes.push(f.pendentes ? `Hoje faltam ${f.pendentes} pedido(s) para bipar.${f.termina_as ? ` Com ${f.pessoas} pessoa(s) no ritmo de ${nb(f.ritmo_pessoa_hora)} pedidos/hora (${f.ritmo_de}), termina por volta das ${f.termina_as}.` : ''}` : 'Hoje não há pedidos faltando bipar.');
  }
  if (!e.pedidos && !f) return `Não há embalagens registradas em ${d}.`;
  if (e.pedidos && (!f || !RE_FILA.test(q) || /ontem|tempo m[eé]dio|produtiv|capacidade|8 ?h|funcion/i.test(q))) {
    partes.push(`Em ${d} foram embalados ${e.pedidos} pedido(s) em ${e.envios} envio(s), por ${e.embaladores} embalador(es).`,
      e.tempo_medio_min != null ? `Tempo médio de ${nb(e.tempo_medio_min)} min por pedido.` : '',
      e.pedidos_por_hora_pessoa != null ? `Ritmo real: ${nb(e.pedidos_por_hora_pessoa)} pedidos por hora por pessoa → cerca de ${e.capacidade_operacional_8h_pessoa} pedidos em 8 h (estimativa realista).` : '',
      e.capacidade_teorica_8h != null ? `Teto teórico (só tempo de embalar): ${e.capacidade_teorica_8h} pedidos em 8 h.` : '');
  }
  if (calc.pessoas_para && calc.pessoas_para.pela_operacional) partes.push(`Para ${calc.pessoas_para.meta} pedidos/dia: ${calc.pessoas_para.pela_operacional} pessoa(s).`);
  if (calc.capacidade_de_n_pessoas && calc.capacidade_de_n_pessoas.operacional_8h != null) partes.push(`${calc.capacidade_de_n_pessoas.funcionarios} pessoa(s): ~${calc.capacidade_de_n_pessoas.operacional_8h} pedidos em 8 h.`);
  const rank = a.embaladores.filter((p) => p.pedidos_por_hora != null).sort((x, y) => y.pedidos_por_hora - x.pedidos_por_hora);
  if (/quem|qual funcion|qual embalador|maior|melhor|mais r[aá]pid|ranking/i.test(q) && rank.length) partes.push(`Mais produtivo: ${rank.map((p) => `${p.quem} ${nb(p.pedidos_por_hora)} pedidos/hora (${nb(p.tempo_medio_min)} min/pedido)`).join(' · ')}.`);
  if (a.tendencia && /melhor|pior|tend/i.test(q)) partes.push(`Tendência: ${a.tendencia.direcao} (${a.tendencia.pedidos_por_hora_anterior} → ${a.tendencia.pedidos_por_hora_recente} pedidos/hora por pessoa).`);
  return partes.filter(Boolean).join(' ');
}
function respostaVendasSemIa(v) {
  const d = v.dia.split('-').reverse().join('/'), c = v.comparado_com.split('-').reverse().join('/');
  const sinal = (x) => (x == null ? '' : ` (${x > 0 ? '+' : ''}${nb(x)}%)`);
  const quedas = v.lojas.filter((l) => l.diferenca_dia < 0).sort((p, q) => p.diferenca_dia - q.diferenca_dia).slice(0, 3);
  return [`${v.parcial_ate ? `Hoje até ${v.parcial_ate}` : `Em ${d}`}: ${brl(v.total.faturamento)} em ${v.total.pedidos} pedido(s), ticket médio ${v.total.ticket_medio != null ? brl(v.total.ticket_medio) : '—'}.`,
    `No mesmo dia da semana passada (${c}${v.parcial_ate ? ', até a mesma hora' : ''}): ${brl(v.semana_passada.faturamento)}${sinal(v.variacao_pct)}.`,
    `Últimos 7 dias: ${brl(v.ultimos_7.faturamento)} × ${brl(v.anteriores_7.faturamento)} nos 7 anteriores${sinal(v.variacao_7d_pct)}.`,
    quedas.length ? `Lojas que caíram no dia: ${quedas.map((l) => `${l.loja} ${brl(l.diferenca_dia)}${sinal(l.variacao_dia_pct)}`).join(' · ')}.` : 'Nenhuma loja caiu no dia.'].join(' ');
}
router.post('/perguntar', async (req, res) => {
  try {
    const q = String((req.body && req.body.pergunta) || '').trim().slice(0, 500);
    if (q.length < 3) return res.status(400).json({ error: 'Escreva a pergunta.' });
    const hab = habilidadeDa(q);
    if (!hab) return res.json({ habilidade: null, resposta: 'Por enquanto eu respondo sobre vendas (quanto vendi, comparado à semana passada, qual loja caiu) e sobre a embalagem (pedidos embalados, tempo médio, capacidade, quantas pessoas preciso, fila de hoje e horário de corte). Os outros assuntos estão nos avisos abaixo.' });
    const llm = require('../ai/llm');
    const pedirIa = async (system, payload, feature) => {
      if (!llm.isConfigured()) return null;
      try { const r = await llm.completeJson({ system, user: JSON.stringify(payload), maxTokens: 900, feature }); return r && r.resposta ? r : null; }
      catch (e) { console.error('[assistente] perguntar IA', e.message); return null; }   // sem IA → resposta pelos números
    };
    if (hab === 'vendas') {
      const hoje = /\bhoje\b|agora|at[eé] agora/i.test(q);
      const v = await cached(`assistente:vendas:${hoje ? 'hoje' : 'ontem'}`, hoje ? 120 : 600, () => require('../vendasResumo').analisar({ hoje }));
      const r = await pedirIa(SYSTEM_VENDAS, { pergunta: q, vendas: { ...v, serie: undefined } }, 'assistente_vendas');
      return res.json({ habilidade: 'vendas', via: r ? 'ia' : 'numeros', resposta: r ? String(r.resposta) : respostaVendasSemIa(v), destaques: r && Array.isArray(r.destaques) ? r.destaques.slice(0, 6) : null, vendas: v });
    }
    const dia = req.body.dia ? String(req.body.dia).slice(0, 10) : EP.diaPadrao();
    const querFila = RE_FILA.test(q);
    const [a, f] = await Promise.all([cached(`assistente:embalagem:${dia}`, 300, () => EP.analisar(dia)), querFila ? EP.fila({ pessoas: (q.match(/(\d{1,2})\s*(pessoa|funcion|embalador)/i) || [])[1] }) : null]);
    const calc = calculosDaPergunta(q, a);
    const r = await pedirIa(SYSTEM_PERGUNTA, { pergunta: q, dados: { ...a, serie: a.serie.slice(-14) }, calculos: calc, fila: f }, 'assistente_embalagem');
    res.json({ habilidade: 'embalagem', via: r ? 'ia' : 'numeros', resposta: r ? String(r.resposta) : respostaSemIa(a, calc, q, f), destaques: r && Array.isArray(r.destaques) ? r.destaques.slice(0, 6) : null, calculos: calc, analise: a, fila: f });
  } catch (e) { console.error('[assistente] perguntar', e.message); res.status(e.status || 500).json({ error: e.message }); }
});

router.get('/fila', async (req, res) => {
  try { res.json(await EP.fila({ pessoas: req.query.pessoas })); }
  catch (e) { console.error('[assistente] fila', e.message); res.status(500).json({ error: e.message }); }
});
router.get('/vendas', async (req, res) => {
  try { const hoje = req.query.hoje === '1'; res.json(await cached(`assistente:vendas:${hoje ? 'hoje' : 'ontem'}`, hoje ? 120 : 600, () => require('../vendasResumo').analisar({ hoje }))); }
  catch (e) { console.error('[assistente] vendas', e.message); res.status(500).json({ error: e.message }); }
});

module.exports = router;
