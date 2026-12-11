// Devoluções → aba "Provas / Recuperação" (v197.57, pedido do usuário 07/12/2026: "estamos perdendo muito dinheiro em devolução").
// Monta, item a item, a contestação de cada devolução: contraprova, o que houve, evidências (fotos/vídeos/documentos
// com legenda), status e o dinheiro (prejuízo confirmado / recuperado) + indicadores e PDF para enviar ao ML.
// Fase 5: /:id/ia (Análise IA, provasIa.js). Fase 4: /relatorios (mês a mês + reincidência) e /excel. Montado em /api/devolucao-provas (login) e /api/publico/prova (link/QR do PDF, sem login — token + assinatura com validade).
// Tabelas devolucao_provas / devolucao_prova_anexos (migrate-v144.sql). Regras puras em ../provasRegras.js,
// PDF em ../provaPdf.js. Só banco — nada chama a API do ML. Ver .claude/devolucao-provas.md.
const express = require('express');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const multer = require('multer');
const pool = require('../db/pool');
const { STATUS, FECHADOS, EXIGE_CHECKLIST, AGUARDANDO_DEV, SEM_PENDENCIA, MOTIVOS, ProvaInvalida, normalizarProva, novoMotivo, novaSituacao, tipoAnexo, comDatasTexto, checklistProva,
  validarFinalizacao, situacaoPrazo, sqlPrazoMl, diferencas, variacao, LINK_DIAS, linkPublico, conferirLink } = require('../provasRegras');
const { gerarPdfProvas } = require('../provaPdf');

const router = express.Router();
const publicRouter = express.Router();
const STORAGE_ROOT = path.join(__dirname, '..', '..', 'storage', 'devolucao-provas');
const MAX_ARQUIVOS = 20;

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(STORAGE_ROOT, new Date().toISOString().slice(0, 10));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname || '').toLowerCase().match(/^\.[a-z0-9]{1,5}$/) || [''])[0];
      cb(null, `prova_${String(req.params.id).replace(/\D/g, '')}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 300 * 1024 * 1024, files: MAX_ARQUIVOS },   // 300MB = limite do nginx (client_max_body_size)
  fileFilter: (req, file, cb) => cb(tipoAnexo(file.mimetype) ? null : new Error(`tipo de arquivo não aceito: ${file.mimetype}`), !!tipoAnexo(file.mimetype)),
});

const fb = require('../anuncioFeedback');
const erro = (res, rota, e) => {
  if (e instanceof ProvaInvalida || e instanceof fb.FeedbackInvalido) return res.status(400).json({ error: e.message });
  if (e.code === '23505') return res.status(409).json({ error: 'já existe uma ocorrência para este pedido' });
  console.error(`[api/devolucao-provas] ${rota}`, e.message);
  return res.status(500).json({ error: e.message });
};
const baseUrl = (req) => process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const usuarioDe = (req) => (req.staffUser && req.staffUser.username) || null;
const FECH_SQL = `(${FECHADOS.map((s) => `'${s}'`).join(',')})`;
const PEND_SQL = `(${SEM_PENDENCIA.map((s) => `'${s}'`).join(',')})`;   // fora das pendências/prazos: encerradas + aguardando devolução (v153)

const prazoMl = sqlPrazoMl;   // SQL em provasRegras (o job de alerta usa o mesmo)
const PRAZO_EFETIVO = `COALESCE(pv.prazo_contestacao, ${prazoMl('pv.claim_id')})`;

// Filtro comum (lista/indicadores/PDF): período pela DATA DA OCORRÊNCIA, loja, status, motivo, busca e pendência.
// Excluídas (apagado_em) nunca aparecem.
function filtro(q) {
  const w = ['pv.apagado_em IS NULL'], p = [];
  if (DATA.test(q.de || '')) { p.push(q.de); w.push(`pv.data_ocorrencia >= $${p.length}::date`); }
  if (DATA.test(q.ate || '')) { p.push(q.ate); w.push(`pv.data_ocorrencia <= $${p.length}::date`); }
  if (/^\d+$/.test(q.store_id || '')) { p.push(q.store_id); w.push(`pv.store_id = $${p.length}::bigint`); }
  if (STATUS[q.status]) { p.push(q.status); w.push(`pv.status = $${p.length}`); }
  // Seleção manual (checkbox na lista → PDF em lote só das marcadas)
  const ids = String(q.ids || '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x)).slice(0, 200);
  if (ids.length) { p.push(ids); w.push(`pv.id = ANY($${p.length}::bigint[])`); }
  if (/^[a-z0-9_]{1,40}$/.test(q.situacao || '')) { p.push(q.situacao); w.push(`pv.situacao = $${p.length}`); }   // status personalizado (v152)
  if (/^[a-z0-9_]{1,40}$/.test(q.motivo || '')) { p.push(q.motivo); w.push(`pv.motivo = $${p.length}`); }
  if (q.q && String(q.q).trim()) {
    p.push(`%${String(q.q).trim()}%`);
    w.push(`(pv.order_id ILIKE $${p.length} OR pv.titulo ILIKE $${p.length} OR pv.claim_id ILIKE $${p.length} OR pv.sku ILIKE $${p.length}
             OR pv.item_id ILIKE $${p.length} OR pv.comprador ILIKE $${p.length})`);
  }
  // Central de pendências ("incompletas" depende do checklist → filtrada em JS na lista, aqui só tira as fechadas)
  if (q.pendencia === 'urgentes') w.push(`pv.status NOT IN ${PEND_SQL} AND ${PRAZO_EFETIVO} <= now() + interval '2 days' AND NOT ${SQL_AGUARDANDO}`);
  if (q.pendencia === 'aguardando') w.push(`pv.status = 'contestacao_aberta'`);
  if (q.pendencia === 'prejuizo_sem_contestacao') w.push(`pv.status = 'prejuizo_confirmado' AND pv.contestacao_em IS NULL`);
  if (q.pendencia === 'incompletas') w.push(`pv.status NOT IN ${PEND_SQL} AND NOT ${SQL_AGUARDANDO}`);
  if (q.pendencia === 'aguardando_voce') w.push(SQL_AGUARDANDO);
  // Fase (08/12): aba Provas = abertas; aba Finalizados = encerradas (devolução concluída / recuperado / prejuízo).
  if (q.fase === 'abertas') w.push(`pv.status NOT IN ${PEND_SQL}`);
  if (q.fase === 'aguardando_devolucao') w.push(`pv.status = '${AGUARDANDO_DEV}'`);
  // Atendimento humano (08/12/2026): só provas prontas (prova finalizada / contestação aberta) — "em análise" fica em Pendências e prazos.
  if (q.fase === 'atendimento') w.push(`pv.status IN ('prova_finalizada', 'contestacao_aberta')`);
  if (q.fase === 'finalizadas') w.push(`pv.status IN ${FECH_SQL}`);
  if (q.pendencia === 'encerradas_ml') w.push(`pv.status NOT IN ${PEND_SQL} AND pv.ml_resultado IS NOT NULL`);
  return { where: 'WHERE ' + w.join(' AND '), params: p };
}


// Link temporário das evidências (null se o servidor não tiver segredo configurado — a tela avisa).
const linkDe = (req) => (token) => { try { return linkPublico(baseUrl(req), token); } catch (_) { return null; } };

// Motivos padronizados (tabela devolucao_motivos, v146 — o usuário pode adicionar). Cache de 60 s em memória,
// limpo ao cadastrar. Sem a tabela (migration ainda não rodou) cai na base fixa de provasRegras.
let cacheMotivos = null;
async function carregarMotivos() {
  if (cacheMotivos && cacheMotivos.ate > Date.now()) return cacheMotivos.mapa;
  try {
    const { rows } = await pool.query(`SELECT chave, label FROM devolucao_motivos WHERE ativo ORDER BY ordem, label`);
    cacheMotivos = { mapa: Object.fromEntries(rows.map((r) => [r.chave, r.label])), ate: Date.now() + 60000 };
    return cacheMotivos.mapa;
  } catch (e) {
    if (e.code === '42P01') return MOTIVOS;
    throw e;
  }
}

// Situações = status personalizados (v152). { chave: { label, status_base } }; cache 60 s, limpo ao cadastrar.
let cacheSituacoes = null;
async function carregarSituacoes() {
  if (cacheSituacoes && cacheSituacoes.ate > Date.now()) return cacheSituacoes.mapa;
  try {
    const { rows } = await pool.query(`SELECT chave, label, status_base FROM devolucao_situacoes WHERE ativo ORDER BY ordem, label`);
    cacheSituacoes = { mapa: Object.fromEntries(rows.map((r) => [r.chave, { label: r.label, status_base: r.status_base }])), ate: Date.now() + 60000 };
    return cacheSituacoes.mapa;
  } catch (e) {
    if (e.code === '42P01') return Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, { label: v.label, status_base: k }]));
    throw e;
  }
}
const labelSituacao = (sit, chave, status) => (sit[chave] && sit[chave].label) || (STATUS[status] || {}).label || status;

// Linha da lista/detalhe → datas em texto + checklist + situação do prazo (só conta prazo de caso ainda aberto).
function enriquecer(r, motivos = MOTIVOS, situacoes = {}) {
  const p = comDatasTexto(r);
  p.checklist = checklistProva(p, { fotos: Number(r.fotos || 0), videos: Number(r.videos || 0), documentos: Number(r.documentos || 0) });
  p.prazo = SEM_PENDENCIA.includes(p.status) ? null : situacaoPrazo(r.prazo_efetivo);
  p.motivo_label = p.motivo ? (motivos[p.motivo] || p.motivo) : null;
  p.situacao_label = labelSituacao(situacoes, r.situacao, r.status);
  p.aguardando_intervencao = r.criado_por === 'sistema' && !r.intervencao_em;
  return p;
}

// Histórico/auditoria: só INSERT. `client` pode ser o pool ou a transação.
// Toda chamada daqui é AÇÃO DE PESSOA (os jobs do sistema gravam o histórico direto em provasAlerta.js) → marca a
// 1ª intervenção: a ocorrência criada pelo sistema sai de "Reclamações com prazo e sem prova" (v150).
async function registrar(client, provaId, tipo, descricao, { dados = null, chamado = null, usuario = null } = {}) {
  await client.query(
    `INSERT INTO devolucao_prova_historico (prova_id, tipo, descricao, chamado_numero, dados, usuario) VALUES ($1,$2,$3,$4,$5,$6)`,
    [provaId, tipo, descricao || null, chamado, dados ? JSON.stringify(dados) : null, usuario]);
  await client.query(`UPDATE devolucao_provas SET intervencao_em = COALESCE(intervencao_em, now()) WHERE id = $1`, [provaId]);
}
// Ocorrência criada pelo sistema que ninguém tocou ainda → continua na lista "sem prova" (pedido do usuário, 08/12).
const SQL_AGUARDANDO = `(pv.criado_por = 'sistema' AND pv.intervencao_em IS NULL)`;

// ── Motivos padronizados (v146): listar e cadastrar novo ─────────────────────────────────────────────
router.get('/motivos', async (req, res) => {
  try { res.json({ motivos: await carregarMotivos() }); } catch (e) { erro(res, 'GET /motivos', e); }
});
router.post('/motivos', async (req, res) => {
  try {
    const m = novoMotivo(req.body && req.body.label);
    const { rows: ja } = await pool.query(`SELECT chave, label, ativo FROM devolucao_motivos WHERE chave = $1 OR lower(label) = lower($2)`, [m.chave, m.label]);
    if (ja.length) {
      if (!ja[0].ativo) await pool.query(`UPDATE devolucao_motivos SET ativo = true WHERE chave = $1`, [ja[0].chave]);
      cacheMotivos = null;
      return res.json({ chave: ja[0].chave, label: ja[0].label, existente: true, motivos: await carregarMotivos() });
    }
    await pool.query(`INSERT INTO devolucao_motivos (chave, label, ordem, criado_por) VALUES ($1, $2, 100, $3)`, [m.chave, m.label, usuarioDe(req)]);
    cacheMotivos = null;
    res.json({ ...m, motivos: await carregarMotivos() });
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'rode a migration (node src/db/migrate.js) para cadastrar motivos' });
    erro(res, 'POST /motivos', e);
  }
});

// ── Anúncios (v149): relatório por anúncio + feedback de erros (equipe/devolução/Claude) ─────────────
// Fonte única: função SQL relatorio_anuncios(de, ate, loja) — a mesma que o Claude lê pela MCP (vw_anuncio_problemas).
const periodoAnuncios = (q) => {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const ate = DATA.test(q.ate || '') ? q.ate : hoje;
  const de = DATA.test(q.de || '') ? q.de : new Date(Date.parse(ate + 'T12:00:00Z') - 89 * 86400000).toISOString().slice(0, 10);
  return { de, ate, store: /^\d+$/.test(q.store_id || '') ? q.store_id : null };
};
async function relatorioAnuncios(q, limite = 300) {
  const p = periodoAnuncios(q);
  const so = q.todos === '1' ? '' : 'WHERE pontos > 0';
  const busca = q.q && String(q.q).trim() ? String(q.q).trim() : null;
  const { rows } = await pool.query(
    `SELECT * FROM relatorio_anuncios($1::date, $2::date, $3::bigint) ${so ? so + ' AND' : 'WHERE'}
       ($4::text IS NULL OR item_id ILIKE '%' || $4 || '%' OR titulo ILIKE '%' || $4 || '%' OR sku ILIKE '%' || $4 || '%')
      ORDER BY pontos DESC, devolucoes DESC, cancelados DESC LIMIT ${Number(limite)}`, [p.de, p.ate, p.store, busca]);
  return { periodo: p, itens: rows };
}
router.get('/anuncios', async (req, res) => {
  try {
    const r = await relatorioAnuncios(req.query);
    const soma = (k) => r.itens.reduce((t, x) => t + Number(x[k] || 0), 0);
    const { rows: [fbs] } = await pool.query(`SELECT count(*) FILTER (WHERE status IN ('pendente','em_correcao'))::int AS pendentes,
                                                     count(*) FILTER (WHERE status = 'corrigido')::int AS corrigidos FROM anuncio_feedbacks`);
    res.json({ ...r, categorias: fb.CATEGORIAS, status_feedback: fb.STATUS_FB,
      resumo: { anuncios: r.itens.length, com_diagnostico: r.itens.filter((x) => x.diagnostico).length, vendas: soma('vendas'),
        cancelados: soma('cancelados'), cancel_comprador: soma('cancel_comprador'), cancel_mediacao: soma('cancel_mediacao'), cancel_envio: soma('cancel_envio'),
        valor_cancelado: Math.round(soma('valor_cancelado') * 100) / 100, devolucoes: soma('devolucoes'), prejuizo: Math.round(soma('prejuizo') * 100) / 100,
        recuperado: Math.round(soma('recuperado') * 100) / 100, feedbacks_pendentes: fbs.pendentes, feedbacks_corrigidos: fbs.corrigidos } });
  } catch (e) { erro(res, 'GET /anuncios', e); }
});
router.get('/anuncios/excel', async (req, res) => {
  try {
    const XLSX = require('xlsx');
    const r = await relatorioAnuncios(req.query, 5000);
    const { rows: fbs } = await pool.query(`SELECT * FROM anuncio_feedbacks ORDER BY created_at DESC LIMIT 5000`);
    const wb = XLSX.utils.book_new();
    const aba = (d, nome, w) => { const ws = XLSX.utils.json_to_sheet(d.length ? d : [{ '': 'Sem dados' }]); ws['!cols'] = w.map((x) => ({ wch: x })); XLSX.utils.book_append_sheet(wb, ws, nome); };
    const n = (v) => (v == null ? null : Number(v));
    aba(r.itens.map((a) => ({ 'Anúncio': a.item_id, Loja: a.loja || '', SKU: a.sku || '', 'Título': a.titulo || '', 'Pedidos': a.pedidos_total, 'Vendas': a.vendas,
      'Unidades': a.unidades, 'Faturamento (R$)': n(a.faturamento), 'Cancelados': a.cancelados, '% cancel.': n(a.cancel_pct), 'Cancel. comprador': a.cancel_comprador,
      'Cancel. mediação': a.cancel_mediacao, 'Cancel. envio': a.cancel_envio, 'Cancel. outros': a.cancel_outros, 'Valor cancelado (R$)': n(a.valor_cancelado),
      'Devoluções': a.devolucoes, 'Devol. abertas': a.devolucoes_abertas, '% devol.': n(a.devolucao_pct), 'Motivo mais comum': a.motivo_devolucao || '',
      'Valor devolvido (R$)': n(a.valor_devolvido), 'Prejuízo (R$)': n(a.prejuizo), 'Recuperado (R$)': n(a.recuperado), 'Provas abertas': a.provas_abertas,
      'Erros anotados': a.feedbacks, 'Erros pendentes': a.feedbacks_pendentes, 'Pontos': a.pontos, 'Diagnóstico': a.diagnostico || '' })), 'Anúncios',
    [16, 20, 14, 45, 8, 8, 8, 14, 10, 8, 10, 10, 10, 10, 14, 10, 10, 8, 40, 14, 12, 12, 10, 10, 10, 8, 60]);
    aba(fbs.map((f) => ({ 'Anúncio': f.item_id, SKU: f.sku || '', 'Título': f.titulo || '', Categoria: fb.CATEGORIAS[f.categoria] || f.categoria, 'Erro': f.descricao,
      Origem: f.origem, Pedido: f.order_id || '', Status: fb.STATUS_FB[f.status] || f.status, 'Correção': f.correcao || '', 'Criado por': f.criado_por || '',
      'Criado em': new Date(f.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }), 'Resolvido por': f.resolvido_por || '',
      'Resolvido em': f.resolvido_em ? new Date(f.resolvido_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '' })), 'Erros anotados',
    [16, 14, 40, 24, 60, 10, 18, 12, 50, 14, 18, 14, 18]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="anuncios_perdas_${r.periodo.de}_a_${r.periodo.ate}.xlsx"`);
    res.send(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  } catch (e) { erro(res, 'GET /anuncios/excel', e); }
});
router.get('/feedbacks', async (req, res) => {
  try {
    const w = [], p = [];
    if (req.query.item_id) { p.push(String(req.query.item_id).toUpperCase()); w.push(`f.item_id = $${p.length}`); }
    if (fb.STATUS_FB[req.query.status]) { p.push(req.query.status); w.push(`f.status = $${p.length}`); }
    if (req.query.abertos === '1') w.push(`f.status IN ('pendente','em_correcao')`);
    const { rows } = await pool.query(
      `SELECT f.*, s.nickname AS loja FROM anuncio_feedbacks f LEFT JOIN stores s ON s.id = f.store_id
        ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY (f.status IN ('pendente','em_correcao')) DESC, f.created_at DESC LIMIT 500`, p);
    res.json({ itens: rows, categorias: fb.CATEGORIAS, status: fb.STATUS_FB });
  } catch (e) { erro(res, 'GET /feedbacks', e); }
});
router.post('/feedbacks', async (req, res) => {
  try {
    const f = fb.normalizarFeedback(req.body || {});
    const { rows: [o] } = await pool.query(
      `SELECT store_id, title, raw_data->'order_items'->0->'item'->>'seller_sku' AS sku FROM orders WHERE item_id = $1 ORDER BY date_created DESC LIMIT 1`, [f.item_id]);
    const { rows } = await pool.query(
      `INSERT INTO anuncio_feedbacks (item_id, store_id, sku, titulo, categoria, descricao, origem, order_id, prova_id, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [f.item_id, o ? o.store_id : null, o ? o.sku : null, o ? o.title : null, f.categoria, f.descricao, f.origem, f.order_id, f.prova_id, usuarioDe(req)]);
    if (f.prova_id) await registrar(pool, f.prova_id, 'nota', `Erro anotado no anúncio ${f.item_id}: ${fb.CATEGORIAS[f.categoria]} — ${f.descricao.slice(0, 200)}`, { usuario: usuarioDe(req) });
    res.json(rows[0]);
  } catch (e) { erro(res, 'POST /feedbacks', e); }
});
router.patch('/feedbacks/:fid(\\d+)', async (req, res) => {
  try {
    const { rows: [ant] } = await pool.query(`SELECT * FROM anuncio_feedbacks WHERE id = $1`, [req.params.fid]);
    if (!ant) return res.status(404).json({ error: 'anotação não encontrada' });
    const m = fb.mudancaFeedback(req.body || {}, ant);
    const { rows } = await pool.query(
      `UPDATE anuncio_feedbacks SET status = $2, correcao = $3, updated_at = now(),
              resolvido_por = CASE WHEN $4 THEN $5 ELSE NULL END, resolvido_em = CASE WHEN $4 THEN COALESCE(resolvido_em, now()) ELSE NULL END
        WHERE id = $1 RETURNING *`, [ant.id, m.status, m.correcao, m.fechado, usuarioDe(req)]);
    res.json(rows[0]);
  } catch (e) { erro(res, 'PATCH /feedbacks/:fid', e); }
});

// ── Contraprovas que funcionaram (08/12/2026): textos de casos "Recuperado", os do mesmo motivo primeiro ──
// Viram modelos no "Usar modelo…" e referência para a IA (buscarContraprovasRecuperadas).
async function buscarContraprovasRecuperadas(motivo, excetoId, limite) {
  const { rows } = await pool.query(
    `SELECT pv.id, pv.order_id, s.nickname AS loja, pv.motivo, pv.valor_recuperado, pv.contra_prova,
            to_char(pv.data_conclusao, 'DD/MM/YYYY') AS concluido
       FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id
      WHERE pv.status = 'recuperado' AND pv.apagado_em IS NULL AND length(trim(COALESCE(pv.contra_prova, ''))) > 40
        AND ($2::bigint IS NULL OR pv.id <> $2::bigint)
      ORDER BY (pv.motivo IS NOT DISTINCT FROM $1) DESC, pv.valor_recuperado DESC NULLS LAST, pv.data_conclusao DESC NULLS LAST
      LIMIT $3`, [motivo || null, excetoId || null, limite]);
  return rows;
}
router.get('/modelos', async (req, res) => {
  try {
    const [motivos, situacoes] = await Promise.all([carregarMotivos(), carregarSituacoes()]);
    const rows = await buscarContraprovasRecuperadas(/^[a-z0-9_]{1,40}$/.test(req.query.motivo || '') ? req.query.motivo : null,
      /^\d+$/.test(req.query.exceto || '') ? req.query.exceto : null, 8);
    res.json({ itens: rows.map((r) => ({ ...r, motivo_label: r.motivo ? (motivos[r.motivo] || r.motivo) : null, mesmo_motivo: !!req.query.motivo && r.motivo === req.query.motivo })) });
  } catch (e) { erro(res, 'GET /modelos', e); }
});

// ── Modelos de frases (v157): biblioteca para a disputa com a IA/atendimento do ML e para contraprovas ──────
router.get('/modelos-texto', async (req, res) => {
  try {
    const tipo = ['mensagem_ml', 'contraprova'].includes(req.query.tipo) ? req.query.tipo : null;
    const { rows } = await pool.query(
      `SELECT id, titulo, texto, tipo, funcionou, usos, criado_por, created_at FROM devolucao_modelos_texto
        WHERE ativo AND ($1::text IS NULL OR tipo = $1) ORDER BY funcionou DESC, usos DESC, id DESC LIMIT 200`, [tipo]);
    res.json({ itens: rows });
  } catch (e) { erro(res, 'GET /modelos-texto', e); }
});
router.post('/modelos-texto', async (req, res) => {
  try {
    const b = req.body || {};
    const titulo = String(b.titulo || '').trim().slice(0, 80), texto = String(b.texto || '').trim().slice(0, 6000);
    const tipo = ['mensagem_ml', 'contraprova'].includes(b.tipo) ? b.tipo : 'mensagem_ml';
    if (titulo.length < 3) return res.status(400).json({ error: 'dê um nome ao modelo (3 a 80 letras)' });
    if (texto.length < 10) return res.status(400).json({ error: 'o texto do modelo está vazio' });
    const { rows } = await pool.query(
      `INSERT INTO devolucao_modelos_texto (titulo, texto, tipo, funcionou, criado_por) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, titulo, texto, tipo, funcionou, usos`, [titulo, texto, tipo, !!b.funcionou, usuarioDe(req)]);
    res.json(rows[0]);
  } catch (e) { erro(res, 'POST /modelos-texto', e); }
});
router.patch('/modelos-texto/:mid(\\d+)', async (req, res) => {
  try {
    const b = req.body || {};
    if (b.uso) await pool.query(`UPDATE devolucao_modelos_texto SET usos = usos + 1 WHERE id = $1`, [req.params.mid]);
    if (b.funcionou !== undefined) await pool.query(`UPDATE devolucao_modelos_texto SET funcionou = $2 WHERE id = $1`, [req.params.mid, !!b.funcionou]);
    if (b.excluir) await pool.query(`UPDATE devolucao_modelos_texto SET ativo = false WHERE id = $1`, [req.params.mid]);   // some da lista; fica no banco
    // Editar nome/texto (10/12/2026, pedido do usuário)
    if (b.titulo !== undefined || b.texto !== undefined) {
      const titulo = String(b.titulo || '').trim().slice(0, 80), texto = String(b.texto || '').trim().slice(0, 6000);
      if (titulo.length < 3) return res.status(400).json({ error: 'dê um nome ao modelo (3 a 80 letras)' });
      if (texto.length < 10) return res.status(400).json({ error: 'o texto do modelo está vazio' });
      await pool.query(`UPDATE devolucao_modelos_texto SET titulo = $2, texto = $3 WHERE id = $1 AND ativo`, [req.params.mid, titulo, texto]);
    }
    res.json({ ok: true });
  } catch (e) { erro(res, 'PATCH /modelos-texto', e); }
});

// ── Configurações (v158): data de início do controle ────────────────────────────────────────────────
router.get('/config', async (req, res) => {
  try { res.json({ inicio_controle: await require('../provasConfig').inicioControle() }); } catch (e) { erro(res, 'GET /config', e); }
});
router.put('/config', async (req, res) => {
  try {
    const d = (req.body && req.body.inicio_controle) || '';
    res.json({ inicio_controle: await require('../provasConfig').salvarInicio(d) });
  } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); erro(res, 'PUT /config', e); }
});

// ── Situações / status personalizados (v152) ────────────────────────────────────────────────────────
router.get('/situacoes', async (req, res) => {
  try { res.json({ situacoes: await carregarSituacoes(), base: STATUS }); } catch (e) { erro(res, 'GET /situacoes', e); }
});
router.post('/situacoes', async (req, res) => {
  try {
    const n = novaSituacao(req.body && req.body.label, req.body && req.body.status_base);
    const { rows: ja } = await pool.query(`SELECT chave, label, ativo FROM devolucao_situacoes WHERE chave = $1 OR lower(label) = lower($2)`, [n.chave, n.label]);
    if (ja.length) {
      if (!ja[0].ativo) await pool.query(`UPDATE devolucao_situacoes SET ativo = true WHERE chave = $1`, [ja[0].chave]);
      cacheSituacoes = null;
      return res.json({ chave: ja[0].chave, label: ja[0].label, existente: true, situacoes: await carregarSituacoes() });
    }
    await pool.query(`INSERT INTO devolucao_situacoes (chave, label, status_base, ordem, criado_por)
                      VALUES ($1, $2, $3, (SELECT COALESCE(max(ordem), 0) + 1 FROM devolucao_situacoes WHERE status_base = $3), $4)`,
      [n.chave, n.label, n.status_base, usuarioDe(req)]);
    cacheSituacoes = null;
    res.json({ ...n, situacoes: await carregarSituacoes() });
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'rode a migration (node src/db/migrate.js) para cadastrar status' });
    erro(res, 'POST /situacoes', e);
  }
});

// ── Autopreencher pelo nº do pedido (aceita o pack/"pedido de venda" e o nº do envio) ─────────────────
// Também devolve: ocorrência já existente (evita duplicidade), reincidência do comprador e prazo da reclamação.
// Localizar venda pelo número (10/12/2026 — busca do topo da aba Provas): nº do pedido, do pacote, do envio ou da reclamação.
// Tudo por índice: devolucao_provas.order_id (uidx), orders.ml_id (PK), pack_id (idx_orders_pack_id, v156), shipping_id.
// Devolve a ocorrência (se houver, com a aba onde ela está) e o pedido no sistema (para criar uma ocorrência nova).
router.get('/localizar/:num', async (req, res) => {
  try {
    const num = String(req.params.num || '').replace(/[^0-9A-Za-z-]/g, '');
    if (num.length < 4 || num.length > 40) return res.status(400).json({ error: 'digite o número do pedido' });
    const { rows: ped } = await pool.query(
      `SELECT o.ml_id FROM orders o WHERE o.ml_id = $1
        UNION SELECT o.ml_id FROM orders o WHERE o.raw_data->>'pack_id' = $1
        UNION SELECT o.ml_id FROM orders o WHERE o.shipping_id = $1 LIMIT 20`, [num]);
    const ids = [num, ...ped.map((r) => r.ml_id)];
    const { rows: provas } = await pool.query(
      `SELECT pv.id, pv.order_id, pv.status, pv.situacao FROM devolucao_provas pv
        WHERE pv.apagado_em IS NULL AND (pv.order_id = ANY($1::text[]) OR pv.claim_id = $2) ORDER BY pv.id DESC LIMIT 5`, [ids, num]);
    const sit = await carregarSituacoes();
    const aba = (st) => (FECHADOS.includes(st) ? 'finalizados' : st === AGUARDANDO_DEV ? 'aguardando' : st === 'em_analise' ? 'pendencias' : 'provas');
    res.json({
      provas: provas.map((p) => ({ ...p, situacao_label: labelSituacao(sit, p.situacao, p.status), aba: aba(p.status) })),
      pedidos: ped.map((r) => r.ml_id),
    });
  } catch (e) { erro(res, 'GET /localizar', e); }
});

router.get('/buscar-pedido/:num', async (req, res) => {
  try {
    const num = String(req.params.num || '').trim().replace(/[^0-9A-Za-z-]/g, '');
    if (!num) return res.status(400).json({ error: 'número inválido' });
    const { rows } = await pool.query(
      `SELECT o.ml_id AS order_id, o.store_id, s.nickname AS loja, o.item_id, o.title AS titulo, o.total_amount,
              o.raw_data->'order_items'->0->'item'->>'seller_sku' AS sku, o.buyer_nickname AS comprador,
              to_char(o.date_created AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data_venda,
              r.id AS return_id, r.claim_id, r.amount AS valor_devolucao, r.status AS status_reclamacao,
              COALESCE(cr.detail, r.reason) AS motivo_ml, to_char(r.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data_reclamacao,
              ${prazoMl('r.claim_id')} AS prazo_ml,
              (SELECT id FROM devolucao_provas WHERE order_id = o.ml_id AND apagado_em IS NULL ORDER BY id DESC LIMIT 1) AS prova_existente,
              (SELECT count(*)::int FROM returns rr JOIN orders oo ON oo.ml_id = rr.order_id
                WHERE o.buyer_nickname IS NOT NULL AND oo.buyer_nickname = o.buyer_nickname AND rr.order_id <> o.ml_id) AS reincidencia_comprador,
              (SELECT count(*)::int FROM returns rr JOIN orders oo ON oo.ml_id = rr.order_id
                WHERE oo.item_id = o.item_id AND rr.date >= now() - interval '90 days') AS devolucoes_anuncio_90d
         FROM orders o
         LEFT JOIN stores s ON s.id = o.store_id
         LEFT JOIN LATERAL (SELECT * FROM returns r WHERE r.order_id = o.ml_id ORDER BY r.date DESC NULLS LAST LIMIT 1) r ON true
         LEFT JOIN claim_reasons cr ON cr.id = r.reason
        WHERE o.ml_id = $1 OR o.raw_data->>'pack_id' = $1 OR o.shipping_id = $1
        ORDER BY o.date_created DESC LIMIT 5`, [num]);
    if (!rows.length) return res.status(404).json({ error: 'pedido não encontrado no sistema — preencha loja e título à mão' });
    res.json({ pedidos: rows.map((r) => ({ ...r, prazo: situacaoPrazo(r.prazo_ml) })) });
  } catch (e) { erro(res, 'GET /buscar-pedido', e); }
});

// ── Lista ────────────────────────────────────────────────────────────────────────────────────────────
// Venda Full (v155): a escolha à mão vale; sem ela, a logística do pedido (orders.shipping_type = fulfillment).
const SQL_FULL_AUTO = `(SELECT lower(COALESCE(ofu.shipping_type, '')) LIKE '%fulfillment%' FROM orders ofu WHERE ofu.ml_id = pv.order_id LIMIT 1)`;
const SQL_FULL = `(CASE WHEN pv.full_manual IS NOT NULL THEN pv.full_manual = 'sim' ELSE COALESCE(${SQL_FULL_AUTO}, false) END)`;
const SELECT_LISTA = `
  SELECT pv.*, s.nickname AS loja, ${PRAZO_EFETIVO} AS prazo_efetivo, ${SQL_FULL} AS is_full, COALESCE(${SQL_FULL_AUTO}, false) AS full_auto,
         -- Datas para o analista (11/12/2026): quando o comprador abriu a reclamação e quando abrimos o chamado no ML
         COALESCE((SELECT min(rc.date) FROM returns rc WHERE rc.claim_id = pv.claim_id),
                  (SELECT min(ro.date) FROM returns ro WHERE ro.order_id = pv.order_id)) AS data_reclamacao,
         (SELECT min(hc.created_at) FROM devolucao_prova_historico hc WHERE hc.prova_id = pv.id AND hc.tipo = 'chamado') AS chamado_em,
         COALESCE(a.fotos, 0) AS fotos, COALESCE(a.videos, 0) AS videos, COALESCE(a.documentos, 0) AS documentos, a.capa,
         (SELECT count(*)::int FROM returns rr JOIN orders oo ON oo.ml_id = rr.order_id
           WHERE pv.comprador IS NOT NULL AND oo.buyer_nickname = pv.comprador AND rr.order_id <> pv.order_id) AS reincidencia_comprador,
         ia.prob AS ia_prob, ia.created_at AS ia_em
    FROM devolucao_provas pv
    LEFT JOIN LATERAL (SELECT (resultado->>'probabilidade_documentacao_completa')::int AS prob, created_at FROM devolucao_prova_ia
                        WHERE prova_id = pv.id ORDER BY created_at DESC LIMIT 1) ia ON true
    LEFT JOIN stores s ON s.id = pv.store_id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE tipo = 'foto') AS fotos, count(*) FILTER (WHERE tipo = 'video') AS videos,
             count(*) FILTER (WHERE tipo = 'documento') AS documentos,
             (array_agg(id ORDER BY ordem, id) FILTER (WHERE tipo = 'foto'))[1] AS capa
        FROM devolucao_prova_anexos WHERE prova_id = pv.id AND apagado_em IS NULL) a ON true`;

router.get('/', async (req, res) => {
  try {
    const { where, params } = filtro(req.query);
    const { rows } = await pool.query(`${SELECT_LISTA} ${where} ORDER BY pv.data_ocorrencia DESC, pv.id DESC LIMIT 500`, params);
    const [motivos, situacoes] = await Promise.all([carregarMotivos(), carregarSituacoes()]);
    let itens = rows.map((r) => enriquecer(r, motivos, situacoes));
    if (req.query.pendencia === 'incompletas') itens = itens.filter((p) => !p.checklist.completa);
    if (req.query.pendencia === 'urgentes') itens.sort((a, b) => (a.prazo ? a.prazo.dias : 1e9) - (b.prazo ? b.prazo.dias : 1e9));
    res.json({ itens, status: STATUS, motivos, situacoes });
  } catch (e) { erro(res, 'GET /', e); }
});

// ── Central de pendências e prazos ───────────────────────────────────────────────────────────────────
// Contagens dos 4 cartões + devoluções com prazo correndo SEM ocorrência (o caso mais perigoso: ninguém documentou).
router.get('/pendencias', async (req, res) => {
  try {
    const [abertas, c, semProva] = await Promise.all([
      pool.query(`${SELECT_LISTA} WHERE pv.apagado_em IS NULL AND pv.status NOT IN ${PEND_SQL}`),
      pool.query(`SELECT count(*) FILTER (WHERE status = 'contestacao_aberta')::int AS aguardando,
                         count(*) FILTER (WHERE status = 'prejuizo_confirmado' AND contestacao_em IS NULL)::int AS prejuizo_sem_contestacao,
                         COALESCE(sum(prejuizo) FILTER (WHERE status = 'prejuizo_confirmado' AND contestacao_em IS NULL), 0) AS valor_sem_contestacao,
                         count(*) FILTER (WHERE status NOT IN ${PEND_SQL} AND ml_resultado IS NOT NULL)::int AS encerradas_ml
                    FROM devolucao_provas WHERE apagado_em IS NULL`),
      pool.query(`SELECT * FROM (
                    SELECT r.order_id, r.claim_id, COALESCE(o.title, r.title) AS titulo, s.nickname AS loja, r.amount, r.date AS data_reclamacao,
                           lower(COALESCE(o.shipping_type, '')) LIKE '%fulfillment%' AS is_full,
                           COALESCE(cr.detail, r.reason) AS motivo, ${prazoMl('r.claim_id')} AS prazo_ml,
                           (SELECT pv.id FROM devolucao_provas pv WHERE pv.order_id = r.order_id AND pv.apagado_em IS NULL LIMIT 1) AS prova_id
                      FROM returns r LEFT JOIN orders o ON o.ml_id = r.order_id
                      LEFT JOIN stores s ON s.id = COALESCE(o.store_id, r.store_id) LEFT JOIN claim_reasons cr ON cr.id = r.reason
                     WHERE r.status = 'opened' AND r.order_id IS NOT NULL
                       AND ($1::date IS NULL OR r.date >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo')
                       AND NOT EXISTS (SELECT 1 FROM devolucao_provas pv WHERE pv.order_id = r.order_id AND pv.apagado_em IS NULL
                                          AND NOT ${SQL_AGUARDANDO})) x
                   WHERE prazo_ml IS NOT NULL ORDER BY prazo_ml LIMIT 50`, [await require('../provasConfig').inicioControle()]),
    ]);
    const [motivos, situacoes] = await Promise.all([carregarMotivos(), carregarSituacoes()]);
    // Só entram nos cartões/prazos as ocorrências em que alguém já interveio; as criadas pelo sistema e ainda
    // intocadas ficam em "Reclamações com prazo e sem prova" (semProva, abaixo).
    const lista = abertas.rows.map((r) => enriquecer(r, motivos, situacoes)).filter((p) => !p.aguardando_intervencao);
    const incompletas = lista.filter((p) => !p.checklist.completa);
    const urgentes = lista.filter((p) => p.prazo && ['vencido', 'urgente'].includes(p.prazo.nivel));
    const semProvaComPrazo = semProva.rows.map((r) => ({ ...r, prazo: situacaoPrazo(r.prazo_ml) }));
    res.json({
      incompletas: incompletas.length, urgentes: urgentes.length, aguardando: c.rows[0].aguardando,
      prejuizo_sem_contestacao: c.rows[0].prejuizo_sem_contestacao, valor_sem_contestacao: Number(c.rows[0].valor_sem_contestacao),
      encerradas_ml: c.rows[0].encerradas_ml,   // reclamação fechada no ML com sugestão de resultado esperando confirmação
      // prazos (08/12/2026): só as "em análise" (com ou sem prazo), da mais urgente — etapa de fazer as provas. Prova pronta
      // (prova finalizada / contestação aberta) sai daqui e fica na aba "Prova / abrir chamado" (atendimento humano).
      prazos: lista.filter((p) => p.status === 'em_analise').sort((a, b) => (a.prazo ? a.prazo.dias : 1e9) - (b.prazo ? b.prazo.dias : 1e9)).slice(0, 100)
        .map((p) => ({ id: p.id, order_id: p.order_id, loja: p.loja, titulo: p.titulo, status: p.status, situacao_label: p.situacao_label, prazo: p.prazo, checklist: p.checklist, anotacoes_internas: p.anotacoes_internas, is_full: p.is_full,
          data_reclamacao: p.data_reclamacao, chamado_em: p.chamado_em, contestacao_em: p.contestacao_em })),
      sem_prova_com_prazo: semProvaComPrazo,
      sem_prova_urgentes: semProvaComPrazo.filter((r) => r.prazo && ['vencido', 'urgente'].includes(r.prazo.nivel)).length,
    });
  } catch (e) { erro(res, 'GET /pendencias', e); }
});

// ── Indicadores ──────────────────────────────────────────────────────────────────────────────────────
// Dinheiro conta pela data de CONCLUSÃO (quando o prejuízo/recuperação se consolidou); sem conclusão, pela ocorrência.
// Índice de recuperação = recuperado ÷ (recuperado + prejuízo confirmado) — quanto do dinheiro em disputa voltou.
const INDICE = `round(100.0 * COALESCE(sum(pv.valor_recuperado), 0)
  / NULLIF(COALESCE(sum(pv.valor_recuperado), 0) + COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0), 0), 1)`;
router.get('/indicadores', async (req, res) => {
  try {
    // Início do controle (v158): indicadores e "sem prova" não olham antes dele
    const inicio = await require('../provasConfig').inicioControle();
    req.query = { ...req.query, de: require('../provasConfig').maiorData(DATA.test(req.query.de || '') ? req.query.de : null, inicio) || '' };
    const { where, params } = filtro({ ...req.query, status: '', q: '', pendencia: '' });
    const [motivos, situacoes] = await Promise.all([carregarMotivos(), carregarSituacoes()]);
    const base = `FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id ${where}`;
    const totalDevParams = [];
    const wDev = [];
    if (DATA.test(req.query.de || '')) { totalDevParams.push(req.query.de); wDev.push(`r.date >= ($${totalDevParams.length}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'`); }
    if (DATA.test(req.query.ate || '')) { totalDevParams.push(req.query.ate); wDev.push(`r.date < ($${totalDevParams.length}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`); }
    if (/^\d+$/.test(req.query.store_id || '')) { totalDevParams.push(req.query.store_id); wDev.push(`r.store_id = $${totalDevParams.length}::bigint`); }
    const wDevSql = wDev.length ? 'AND ' + wDev.join(' AND ') : '';
    const [tot, porStatus, porLoja, porProduto, porMotivo, mensal, devs, anuncios, pendentes] = await Promise.all([
      pool.query(`SELECT count(*)::int AS ocorrencias,
                         count(*) FILTER (WHERE pv.contestacao_em IS NOT NULL OR pv.status = 'contestacao_aberta')::int AS contestacoes,
                         COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0) AS prejuizo_confirmado,
                         COALESCE(sum(pv.valor_recuperado), 0) AS valor_recuperado, ${INDICE} AS indice_recuperacao,
                         count(*) FILTER (WHERE pv.afetou_reputacao = 'sim')::int AS afetaram_reputacao ${base}`, params),
      pool.query(`SELECT pv.status, count(*)::int AS qtd ${base} GROUP BY 1`, params),
      pool.query(`SELECT COALESCE(s.nickname, '(sem loja)') AS loja, count(*)::int AS ocorrencias,
                         COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0) AS prejuizo,
                         COALESCE(sum(pv.valor_recuperado), 0) AS recuperado, ${INDICE} AS indice ${base} GROUP BY 1 ORDER BY 3 DESC, 2 DESC LIMIT 20`, params),
      pool.query(`SELECT COALESCE(NULLIF(pv.titulo, ''), '(sem título)') AS produto, max(pv.sku) AS sku, count(*)::int AS ocorrencias,
                         COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0) AS prejuizo,
                         COALESCE(sum(pv.valor_recuperado), 0) AS recuperado, ${INDICE} AS indice ${base} GROUP BY 1 ORDER BY 4 DESC, 3 DESC LIMIT 10`, params),
      pool.query(`SELECT COALESCE(pv.motivo, 'sem_motivo') AS motivo, count(*)::int AS ocorrencias,
                         COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0) AS prejuizo ${base} GROUP BY 1 ORDER BY 2 DESC`, params),
      pool.query(`SELECT to_char(date_trunc('month', COALESCE(pv.data_conclusao, pv.data_ocorrencia)), 'YYYY-MM') AS mes, count(*)::int AS ocorrencias,
                         COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0) AS prejuizo,
                         COALESCE(sum(pv.valor_recuperado), 0) AS recuperado
                    FROM devolucao_provas pv
                   WHERE pv.apagado_em IS NULL
                     AND COALESCE(pv.data_conclusao, pv.data_ocorrencia) >= date_trunc('month', COALESCE($1::date, CURRENT_DATE)) - interval '11 months'
                     AND COALESCE(pv.data_conclusao, pv.data_ocorrencia) < date_trunc('month', COALESCE($1::date, CURRENT_DATE)) + interval '1 month'
                     AND ($2::bigint IS NULL OR pv.store_id = $2::bigint)
                   GROUP BY 1 ORDER BY 1`, [DATA.test(req.query.ate || '') ? req.query.ate : null, /^\d+$/.test(req.query.store_id || '') ? req.query.store_id : null]),
      pool.query(`SELECT count(*)::int AS total FROM returns r ${wDev.length ? 'WHERE ' + wDev.join(' AND ') : ''}`, totalDevParams),
      // Controle de perdas: anúncios que MAIS geram devolução no período (devoluções do ML × vendas do anúncio no período,
      // prejuízo lançado na devolução e motivo mais comum). Base = returns (todas as devoluções, documentadas ou não).
      pool.query(`WITH d AS (
                    SELECT o.item_id, max(COALESCE(o.title, r.title)) AS titulo, max(s.nickname) AS loja, count(*)::int AS devolucoes,
                           COALESCE(sum(r.prejuizo), 0) AS prejuizo, COALESCE(sum(r.amount), 0) AS valor_devolvido,
                           mode() WITHIN GROUP (ORDER BY COALESCE(cr.detail, r.reason)) AS motivo_comum
                      FROM returns r JOIN orders o ON o.ml_id = r.order_id
                      LEFT JOIN stores s ON s.id = o.store_id LEFT JOIN claim_reasons cr ON cr.id = r.reason
                     WHERE o.item_id IS NOT NULL
                       AND ($1::date IS NULL OR r.date >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo')
                       AND ($2::date IS NULL OR r.date < ($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
                       AND ($3::bigint IS NULL OR o.store_id = $3::bigint)
                     GROUP BY o.item_id ORDER BY devolucoes DESC, prejuizo DESC LIMIT 10)
                  SELECT d.*, v.vendas, round(100.0 * d.devolucoes / NULLIF(v.vendas, 0), 1) AS taxa_pct,
                         (SELECT count(*)::int FROM devolucao_provas pv WHERE pv.item_id = d.item_id AND pv.apagado_em IS NULL) AS provas
                    FROM d LEFT JOIN LATERAL (
                      SELECT count(*)::int AS vendas FROM orders o WHERE o.item_id = d.item_id AND o.status <> 'cancelled'
                         AND o.date_created >= COALESCE(($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo', now() - interval '90 days')
                         AND o.date_created < COALESCE(($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo', now())) v ON true
                   ORDER BY d.devolucoes DESC, d.prejuizo DESC`,
        [DATA.test(req.query.de || '') ? req.query.de : null, DATA.test(req.query.ate || '') ? req.query.ate : null,
         /^\d+$/.test(req.query.store_id || '') ? req.query.store_id : null]),
      // Devoluções do período SEM ocorrência documentada (o que ainda falta contestar). Só as ABERTAS no ML (11/12/2026,
      // pedido do usuário: "os que estão fechados pode retirar") — encerrada não tem mais o que contestar.
      pool.query(`SELECT r.order_id, COALESCE(o.title, r.title) AS titulo, s.nickname AS loja, COALESCE(cr.detail, r.reason) AS motivo,
                         r.status, r.amount, r.claim_id, to_char(r.date AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS data,
                         (SELECT pv.id FROM devolucao_provas pv WHERE pv.order_id = r.order_id AND pv.apagado_em IS NULL LIMIT 1) AS prova_id
                    FROM returns r LEFT JOIN orders o ON o.ml_id = r.order_id LEFT JOIN stores s ON s.id = COALESCE(o.store_id, r.store_id)
                    LEFT JOIN claim_reasons cr ON cr.id = r.reason
                   WHERE r.order_id IS NOT NULL AND r.status = 'opened'
                     AND NOT EXISTS (SELECT 1 FROM devolucao_provas pv WHERE pv.order_id = r.order_id AND pv.apagado_em IS NULL
                                        AND NOT ${SQL_AGUARDANDO}) ${wDevSql}
                   ORDER BY r.date DESC LIMIT 30`, totalDevParams),
    ]);
    const t = tot.rows[0];
    const prej = Number(t.prejuizo_confirmado), rec = Number(t.valor_recuperado);
    const qtd = (st) => (porStatus.rows.find((r) => r.status === st) || {}).qtd || 0;
    res.json({
      total_devolucoes: devs.rows[0].total, ocorrencias: t.ocorrencias, contestacoes: t.contestacoes, afetaram_reputacao: t.afetaram_reputacao,
      prejuizo_confirmado: prej, valor_recuperado: rec, saldo_prejuizo: Math.round((prej - rec) * 100) / 100,
      indice_recuperacao: t.indice_recuperacao == null ? null : Number(t.indice_recuperacao),
      por_status: Object.fromEntries(porStatus.rows.map((r) => [r.status, r.qtd])),
      por_loja: porLoja.rows, por_produto: porProduto.rows, mensal: mensal.rows,
      por_motivo: porMotivo.rows.map((r) => ({ ...r, label: r.motivo === 'sem_motivo' ? 'Sem motivo informado' : (motivos[r.motivo] || r.motivo) })),
      anuncios_devolucao: anuncios.rows, sem_prova: pendentes.rows,
      inicio_controle: inicio,
      sucesso_contestacao: { recuperadas: qtd('recuperado'), perdidas: qtd('prejuizo_confirmado'),
        taxa_pct: qtd('recuperado') + qtd('prejuizo_confirmado') ? Math.round(qtd('recuperado') / (qtd('recuperado') + qtd('prejuizo_confirmado')) * 1000) / 10 : null },
    });
  } catch (e) { erro(res, 'GET /indicadores', e); }
});

// ── Relatórios (fase 4): comparativo mês a mês + reincidência ────────────────────────────────────────
// Mês a mês (12 meses terminando no mês do "até"): devoluções do ML, ocorrências, contestações abertas, prejuízo,
// recuperado, saldo e índice. Dinheiro pelo mês de CONCLUSÃO (mesma regra dos indicadores); contagens pelo mês do fato.
async function comparativoMensal(ate, storeId) {
  const { rows } = await pool.query(
    `WITH m AS (SELECT generate_series(date_trunc('month', COALESCE($1::date, CURRENT_DATE)) - interval '11 months',
                                       date_trunc('month', COALESCE($1::date, CURRENT_DATE)), interval '1 month')::date AS ini),
          pv AS (SELECT * FROM devolucao_provas WHERE apagado_em IS NULL AND ($2::bigint IS NULL OR store_id = $2::bigint))
     SELECT to_char(m.ini, 'YYYY-MM') AS mes,
            (SELECT count(*)::int FROM returns r WHERE ($2::bigint IS NULL OR r.store_id = $2::bigint)
               AND r.date >= m.ini::timestamp AT TIME ZONE 'America/Sao_Paulo'
               AND r.date < (m.ini + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo') AS devolucoes,
            (SELECT count(*)::int FROM pv WHERE date_trunc('month', pv.data_ocorrencia) = m.ini) AS ocorrencias,
            (SELECT count(*)::int FROM pv WHERE date_trunc('month', pv.contestacao_em) = m.ini) AS contestacoes,
            (SELECT COALESCE(sum(prejuizo), 0) FROM pv WHERE status = 'prejuizo_confirmado'
               AND date_trunc('month', COALESCE(pv.data_conclusao, pv.data_ocorrencia)) = m.ini) AS prejuizo,
            (SELECT COALESCE(sum(valor_recuperado), 0) FROM pv
               WHERE date_trunc('month', COALESCE(pv.data_conclusao, pv.data_ocorrencia)) = m.ini) AS recuperado
       FROM m ORDER BY m.ini`,
    [DATA.test(ate || '') ? ate : null, /^\d+$/.test(storeId || '') ? storeId : null]);
  return rows.map((r) => {
    const prej = Number(r.prejuizo), rec = Number(r.recuperado);
    return { ...r, prejuizo: prej, recuperado: rec, saldo: Math.round((prej - rec) * 100) / 100,
      indice: prej + rec > 0 ? Math.round(rec / (prej + rec) * 1000) / 10 : null };
  });
}

// Reincidência no período: compradores com 2+ devoluções e anúncios com devolução repetida (base = returns, documentadas ou não).
async function reincidencia(q) {
  const p = [DATA.test(q.de || '') ? q.de : null, DATA.test(q.ate || '') ? q.ate : null, /^\d+$/.test(q.store_id || '') ? q.store_id : null];
  const per = `($1::date IS NULL OR r.date >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo')
           AND ($2::date IS NULL OR r.date < ($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')
           AND ($3::bigint IS NULL OR r.store_id = $3::bigint)`;
  const [compr, anun] = await Promise.all([
    pool.query(`SELECT COALESCE(r.buyer_nickname, o.buyer_nickname) AS comprador, count(*)::int AS devolucoes,
                       count(DISTINCT o.item_id)::int AS anuncios, COALESCE(sum(r.amount), 0) AS valor, COALESCE(sum(r.prejuizo), 0) AS prejuizo,
                       max(s.nickname) AS loja, to_char(max(r.date) AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS ultima,
                       array_agg(r.order_id ORDER BY r.date DESC) AS pedidos
                  FROM returns r LEFT JOIN orders o ON o.ml_id = r.order_id LEFT JOIN stores s ON s.id = r.store_id
                 WHERE COALESCE(r.buyer_nickname, o.buyer_nickname) IS NOT NULL AND ${per}
                 GROUP BY 1 HAVING count(*) >= 2 ORDER BY 2 DESC, 5 DESC LIMIT 30`, p),
    pool.query(`SELECT o.item_id, max(COALESCE(o.title, r.title)) AS titulo, max(s.nickname) AS loja,
                       max(o.raw_data->'order_items'->0->'item'->>'seller_sku') AS sku, count(*)::int AS devolucoes,
                       count(DISTINCT COALESCE(r.buyer_nickname, o.buyer_nickname))::int AS compradores,
                       COALESCE(sum(r.prejuizo), 0) AS prejuizo,
                       mode() WITHIN GROUP (ORDER BY COALESCE(cr.detail, r.reason)) AS motivo_comum
                  FROM returns r JOIN orders o ON o.ml_id = r.order_id LEFT JOIN stores s ON s.id = r.store_id
                  LEFT JOIN claim_reasons cr ON cr.id = r.reason
                 WHERE o.item_id IS NOT NULL AND ${per}
                 GROUP BY o.item_id HAVING count(*) >= 2 ORDER BY 5 DESC, 7 DESC LIMIT 30`, p),
  ]);
  return { compradores: compr.rows.map((r) => ({ ...r, pedidos: (r.pedidos || []).slice(0, 5) })), anuncios: anun.rows };
}

// Full × não Full no período (v155) — mesma base do "Por status".
async function porFull(q) {
  const { where, params } = filtro({ de: q.de, ate: q.ate, store_id: q.store_id });
  const { rows } = await pool.query(
    `SELECT ${SQL_FULL} AS full, count(*)::int AS ocorrencias,
            COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0)::float AS prejuizo,
            COALESCE(sum(pv.valor_recuperado), 0)::float AS recuperado
       FROM devolucao_provas pv ${where} GROUP BY 1 ORDER BY 1 DESC`, params);
  return rows;
}
// Levantamento por status (inclui os personalizados) no período — ocorrências pela data da ocorrência (v152, 08/12).
async function porSituacao(q) {
  const { where, params } = filtro({ de: q.de, ate: q.ate, store_id: q.store_id });
  const { rows } = await pool.query(
    `SELECT COALESCE(pv.situacao, pv.status) AS situacao, pv.status, count(*)::int AS ocorrencias,
            COALESCE(sum(pv.prejuizo) FILTER (WHERE pv.status = 'prejuizo_confirmado'), 0) AS prejuizo,
            COALESCE(sum(pv.valor_recuperado), 0) AS recuperado
       FROM devolucao_provas pv ${where} GROUP BY 1, 2 ORDER BY 3 DESC`, params);
  const sit = await carregarSituacoes();
  return rows.map((r) => ({ ...r, label: labelSituacao(sit, r.situacao, r.status), base_label: (STATUS[r.status] || {}).label || r.status,
    prejuizo: Number(r.prejuizo), recuperado: Number(r.recuperado) }));
}
router.get('/relatorios', async (req, res) => {
  try {
    const [mensal, reinc, porSit] = await Promise.all([comparativoMensal(req.query.ate, req.query.store_id), reincidencia(req.query), porSituacao(req.query)]);
    const porFl = await porFull(req.query);
    const atual = mensal[mensal.length - 1], anterior = mensal[mensal.length - 2];
    const campos = ['devolucoes', 'ocorrencias', 'contestacoes', 'prejuizo', 'recuperado', 'saldo'];
    res.json({
      mensal,
      comparativo: { mes_atual: atual.mes, mes_anterior: anterior.mes,
        itens: Object.fromEntries(campos.map((c) => [c, { atual: atual[c], anterior: anterior[c], variacao_pct: variacao(atual[c], anterior[c]) }])) },
      reincidencia: reinc,
      por_situacao: porSit,
      por_full: porFl,
    });
  } catch (e) { erro(res, 'GET /relatorios', e); }
});

// ── Exportação Excel (fase 4): ocorrências do filtro + resumos (loja, produto, motivo, mês a mês, reincidência) ──
router.get('/excel', async (req, res) => {
  try {
    const XLSX = require('xlsx');
    const { where, params } = filtro(req.query);
    const { rows } = await pool.query(`${SELECT_LISTA} ${where} ORDER BY pv.data_ocorrencia DESC, pv.id DESC LIMIT 5000`, params);
    const [motivos, situacoes] = await Promise.all([carregarMotivos(), carregarSituacoes()]);
    let itens = rows.map((r) => enriquecer(r, motivos, situacoes));
    if (req.query.pendencia === 'incompletas') itens = itens.filter((p) => !p.checklist.completa);
    const n = (v) => (v == null || v === '' ? null : Number(v));
    const dataBR = (d) => (d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : '');
    const ocorr = itens.map((p) => ({
      'Pedido': p.order_id, 'Loja': p.loja || '', 'Full': p.is_full ? 'FULL' : '', 'Anúncio': p.item_id || '', 'SKU': p.sku || '', 'Título': p.titulo || '',
      'Comprador': p.comprador || '', 'Reclamação': p.claim_id || '', 'Motivo': p.motivo_label || '', 'Status': p.situacao_label || (STATUS[p.status] || {}).label || p.status,
      'Status base': (STATUS[p.status] || {}).label || p.status,
      'Data da ocorrência': dataBR(p.data_ocorrencia), 'Data da reclamação': p.data_reclamacao ? new Date(p.data_reclamacao).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '',
      'Chamado aberto em': p.chamado_em ? new Date(p.chamado_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : dataBR(p.contestacao_em),
      'Contestação aberta em': dataBR(p.contestacao_em), 'Data de conclusão': dataBR(p.data_conclusao),
      'Prazo': p.prazo ? new Date(p.prazo.prazo).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '',
      'Dias restantes': p.prazo ? p.prazo.dias : null, 'Prejuízo (R$)': n(p.prejuizo), 'Recuperado (R$)': n(p.valor_recuperado),
      'Afetou reputação': p.afetou_reputacao === 'sim' ? 'Sim' : p.afetou_reputacao === 'nao' ? 'Não' : '',
      'Checklist': `${p.checklist.ok}/${p.checklist.total}`, 'Falta': p.checklist.faltando.join(', '),
      'Fotos': Number(p.fotos), 'Vídeos': Number(p.videos), 'Documentos': Number(p.documentos), 'Link do vídeo': p.video_link || '',
      'Comprador reincidente': Number(p.reincidencia_comprador) || 0, 'Analisado por': p.analisado_por || '', 'Criado por': p.criado_por || '',
      'O que houve': p.o_que_houve || '', 'Contraprova': p.contra_prova || '', 'Anotações internas': p.anotacoes_internas || '',
    }));
    // Resumos agregados das MESMAS ocorrências exportadas (bate com a aba Ocorrências)
    const agrupar = (chave) => {
      const m = new Map();
      for (const p of itens) {
        const k = chave(p) || '(vazio)';
        const a = m.get(k) || { ocorr: 0, prej: 0, rec: 0 };
        a.ocorr += 1; if (p.status === 'prejuizo_confirmado') a.prej += Number(p.prejuizo || 0); a.rec += Number(p.valor_recuperado || 0);
        m.set(k, a);
      }
      return [...m.entries()].sort((x, y) => y[1].prej - x[1].prej).map(([k, a]) => ({ Grupo: k, 'Ocorrências': a.ocorr,
        'Prejuízo (R$)': Math.round(a.prej * 100) / 100, 'Recuperado (R$)': Math.round(a.rec * 100) / 100,
        'Índice de recuperação (%)': a.prej + a.rec > 0 ? Math.round(a.rec / (a.prej + a.rec) * 1000) / 10 : null }));
    };
    const [mensal, reinc, porSit] = await Promise.all([comparativoMensal(req.query.ate, req.query.store_id), reincidencia(req.query), porSituacao(req.query)]);
    const wb = XLSX.utils.book_new();
    const aba = (dados, nome, larguras) => {
      const ws = XLSX.utils.json_to_sheet(dados.length ? dados : [{ '': 'Sem dados no filtro' }]);
      if (larguras) ws['!cols'] = larguras.map((w) => ({ wch: w }));
      XLSX.utils.book_append_sheet(wb, ws, nome);
    };
    aba(ocorr, 'Ocorrências', [18, 20, 15, 14, 40, 16, 14, 26, 20, 12, 12, 12, 18, 8, 12, 12, 10, 9, 40, 6, 6, 6, 30, 10, 14, 14, 60, 60]);
    aba((await porFull(req.query)).map((x) => ({ Venda: x.full ? 'FULL' : 'Não Full', 'Ocorrências': x.ocorrencias, 'Prejuízo (R$)': x.prejuizo, 'Recuperado (R$)': x.recuperado })),
      'Full', [14, 12, 14, 15]);
    aba(porSit.map((x) => ({ Status: x.label, 'Funciona como': x.base_label, 'Ocorrências': x.ocorrencias, 'Prejuízo (R$)': x.prejuizo, 'Recuperado (R$)': x.recuperado })),
      'Por status', [30, 22, 12, 14, 15]);
    aba(agrupar((p) => p.loja).map(({ Grupo, ...r }) => ({ Loja: Grupo, ...r })), 'Por loja', [24, 12, 14, 14, 22]);
    aba(agrupar((p) => p.titulo).map(({ Grupo, ...r }) => ({ Produto: Grupo, ...r })), 'Por produto', [50, 12, 14, 14, 22]);
    aba(agrupar((p) => p.motivo_label).map(({ Grupo, ...r }) => ({ Motivo: Grupo, ...r })), 'Por motivo', [32, 12, 14, 14, 22]);
    aba(mensal.map((m) => ({ 'Mês': `${m.mes.slice(5)}/${m.mes.slice(0, 4)}`, 'Devoluções ML': m.devolucoes, 'Ocorrências': m.ocorrencias,
      'Contestações': m.contestacoes, 'Prejuízo (R$)': m.prejuizo, 'Recuperado (R$)': m.recuperado, 'Saldo (R$)': m.saldo,
      'Índice de recuperação (%)': m.indice })), 'Mês a mês', [10, 14, 12, 13, 14, 15, 12, 22]);
    aba(reinc.compradores.map((c) => ({ Comprador: c.comprador, 'Devoluções': c.devolucoes, 'Anúncios': c.anuncios, 'Valor (R$)': Number(c.valor),
      'Prejuízo (R$)': Number(c.prejuizo), Loja: c.loja || '', 'Última': c.ultima, 'Pedidos': c.pedidos.join(', ') })), 'Compradores reincidentes', [22, 11, 9, 12, 13, 22, 11, 60]);
    aba(reinc.anuncios.map((a) => ({ 'Anúncio': a.item_id, SKU: a.sku || '', 'Título': a.titulo, Loja: a.loja || '', 'Devoluções': a.devolucoes,
      'Compradores': a.compradores, 'Prejuízo (R$)': Number(a.prejuizo), 'Motivo mais comum': a.motivo_comum || '' })), 'Anúncios reincidentes', [16, 14, 50, 22, 11, 12, 13, 40]);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const de = DATA.test(req.query.de || '') ? req.query.de : 'inicio', ate = DATA.test(req.query.ate || '') ? req.query.ate : hojeSPData();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="provas_devolucao_${de}_a_${ate}.xlsx"`);
    res.send(buf);
  } catch (e) { erro(res, 'GET /excel', e); }
});
const hojeSPData = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// ── PDF de várias ocorrências (filtro de período/loja/status): cada uma começa em página nova ─────────
async function carregarCompletas(where, params) {
  const { rows: provas } = await pool.query(
    `SELECT pv.*, s.nickname AS loja, ${SQL_FULL} AS is_full FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id ${where}
      ORDER BY pv.data_ocorrencia, pv.id LIMIT 200`, params);
  if (!provas.length) return [];
  const { rows: anexos } = await pool.query(
    `SELECT * FROM devolucao_prova_anexos WHERE prova_id = ANY($1::bigint[]) AND apagado_em IS NULL ORDER BY ordem, id`, [provas.map((p) => p.id)]);
  const [motivos, situacoes] = await Promise.all([carregarMotivos(), carregarSituacoes()]);
  return provas.map((p) => ({ ...comDatasTexto(p), motivo_label: p.motivo ? (motivos[p.motivo] || p.motivo) : null,
    situacao_label: labelSituacao(situacoes, p.situacao, p.status),
    anexos: anexos.filter((a) => String(a.prova_id) === String(p.id)) }));
}
function enviarPdf(res, nome) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
}
const opcoesPdf = (req) => ({ linkDe: linkDe(req), validadeDias: LINK_DIAS });
router.get('/pdf', async (req, res) => {
  try {
    const { where, params } = filtro(req.query);
    let ocorr = await carregarCompletas(where, params);
    if (req.query.pendencia === 'incompletas') ocorr = ocorr.filter((p) => !checklistProva(p, { fotos: p.anexos.length }).completa);
    // Nome do arquivo = nº do(s) pedido(s) (pedido do usuário); muitos → "pedidos_<1º>_e_mais_N".
    const nums = ocorr.map((o) => String(o.order_id).replace(/[^0-9A-Za-z-]/g, ''));
    enviarPdf(res, nums.length === 1 ? `${nums[0]}.pdf` : nums.length && nums.length <= 3 ? `${nums.join('_')}.pdf`
      : nums.length ? `pedidos_${nums[0]}_e_mais_${nums.length - 1}.pdf` : 'provas_devolucao.pdf');
    await gerarPdfProvas(res, ocorr, opcoesPdf(req));
  } catch (e) { if (!res.headersSent) erro(res, 'GET /pdf', e); else { console.error('[api/devolucao-provas] PDF', e.message); res.end(); } }
});
router.get('/:id(\\d+)/pdf', async (req, res) => {
  try {
    const ocorr = await carregarCompletas('WHERE pv.id = $1 AND pv.apagado_em IS NULL', [req.params.id]);
    if (!ocorr.length) return res.status(404).json({ error: 'ocorrência não encontrada' });
    enviarPdf(res, `${String(ocorr[0].order_id).replace(/[^0-9A-Za-z-]/g, '')}.pdf`);   // título = nº do pedido
    await gerarPdfProvas(res, ocorr, opcoesPdf(req));
  } catch (e) { if (!res.headersSent) erro(res, 'GET /:id/pdf', e); else { console.error('[api/devolucao-provas] PDF', e.message); res.end(); } }
});

// ── Uma ocorrência ───────────────────────────────────────────────────────────────────────────────────
router.get('/:id(\\d+)', async (req, res) => {
  try {
    const { rows } = await pool.query(`${SELECT_LISTA} WHERE pv.id = $1 AND pv.apagado_em IS NULL`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'ocorrência não encontrada' });
    const o = enriquecer(rows[0], await carregarMotivos(), await carregarSituacoes());
    const { rows: anexos } = await pool.query(
      `SELECT id, prova_id, tipo, mime, nome_original, file_size, sha256, legenda, ordem, token, enviado_por, created_at
         FROM devolucao_prova_anexos WHERE prova_id = $1 AND apagado_em IS NULL ORDER BY ordem, id`, [req.params.id]);
    const link = linkDe(req);
    // link_publico = temporário (QR/ML); link_interno = sempre disponível com login (achar o vídeo depois, pedido do usuário)
    o.anexos = anexos.map(({ token, ...a }) => ({ ...a, link_publico: link(token),
      link_interno: `${baseUrl(req)}/api/devolucao-provas/anexos/${a.id}/arquivo` }));
    o.link_validade_dias = LINK_DIAS;
    // Horário da embalagem (bipagem) deste pedido — preenche {embalagem} nos modelos (vídeos ficam 30 dias; índice GIN em order_ids)
    const { rows: [emb] } = await pool.query(
      `SELECT min(created_at - make_interval(secs => COALESCE(duration_seconds, 0))) AS inicio, max(created_at) AS fim
         FROM packing_videos WHERE order_ids @> ARRAY[$1::text]`, [o.order_id]).catch(() => ({ rows: [{}] }));
    o.embalagem = emb && emb.fim ? { inicio: emb.inicio, fim: emb.fim } : null;
    res.json(o);
  } catch (e) { erro(res, 'GET /:id', e); }
});

// ── Análise IA (fase 5) ─────────────────────────────────────────────────────────────────────────────
// POST /:id/ia → chama a IA com os fatos registrados + até 4 fotos; o código confere a resposta (provasIa.posProcessar)
// e guarda cada análise em devolucao_prova_ia. GET /:id/ia → últimas análises. Sem ANTHROPIC_API_KEY → 503 claro.
router.get('/:id(\\d+)/ia', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, resultado, checklist, fotos_enviadas, modelo, usuario, created_at FROM devolucao_prova_ia
        WHERE prova_id = $1 ORDER BY created_at DESC LIMIT 5`, [req.params.id]);
    res.json({ itens: rows, configurada: require('../ai/llm').isConfigured() });
  } catch (e) { erro(res, 'GET /:id/ia', e); }
});
router.post('/:id(\\d+)/ia', async (req, res) => {
  const llm = require('../ai/llm');
  const provasIa = require('../provasIa');
  try {
    if (!llm.isConfigured()) return res.status(503).json({ error: 'IA não configurada — defina ANTHROPIC_API_KEY no .env do servidor e reinicie.' });
    const { rows } = await pool.query(`${SELECT_LISTA} WHERE pv.id = $1 AND pv.apagado_em IS NULL`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'ocorrência não encontrada' });
    const p = enriquecer(rows[0], await carregarMotivos(), await carregarSituacoes());
    const [{ rows: anexos }, { rows: recl }, { rows: hist }] = await Promise.all([
      pool.query(`SELECT tipo, mime, file_path, legenda FROM devolucao_prova_anexos WHERE prova_id = $1 AND apagado_em IS NULL ORDER BY ordem, id`, [p.id]),
      pool.query(`SELECT COALESCE(cr.detail, r.reason) AS motivo, r.status, r.amount AS valor,
                         to_char(r.date AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY') AS data
                    FROM returns r LEFT JOIN claim_reasons cr ON cr.id = r.reason
                   WHERE ($1::text IS NOT NULL AND r.claim_id = $1) OR r.order_id = $2 ORDER BY r.date DESC NULLS LAST LIMIT 1`, [p.claim_id, p.order_id]),
      p.claim_id ? pool.query(`SELECT to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI') || ' — ' || COALESCE(description, event_type) AS d
                                  FROM claim_history WHERE claim_id = $1 ORDER BY created_at LIMIT 15`, [p.claim_id]) : { rows: [] },
    ]);
    // Até 3 contraprovas que já recuperaram dinheiro (mesmo motivo primeiro) — referência de argumento/tom para a IA.
    const exemplos = (await buscarContraprovasRecuperadas(p.motivo, p.id, 3)).filter((x) => !p.motivo || x.motivo === p.motivo);
    const { conteudo, checklist, fotosEnviadas } = provasIa.montarConteudo(p, anexos,
      { reclamacao: recl[0], historicoMl: hist.map((h) => h.d), reincidencia: Number(p.reincidencia_comprador) || 0, exemplos });
    const texto = await llm.complete({
      system: provasIa.SISTEMA, user: conteudo, maxTokens: 8000, model: provasIa.MODELO, feature: 'devolucao_provas',
      extra: { output_config: { effort: 'medium', format: { type: 'json_schema', schema: provasIa.SCHEMA } } },
    });
    let bruto;
    try { bruto = JSON.parse(texto); } catch (_) { throw new Error('A IA devolveu uma resposta incompleta. Tente de novo.'); }
    const resultado = provasIa.posProcessar(bruto, checklist);
    const usuario = usuarioDe(req);
    const { rows: [salvo] } = await pool.query(
      `INSERT INTO devolucao_prova_ia (prova_id, resultado, checklist, fotos_enviadas, modelo, usuario) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, resultado, checklist, fotos_enviadas, modelo, usuario, created_at`,
      [p.id, JSON.stringify(resultado), JSON.stringify(checklist), fotosEnviadas, provasIa.MODELO, usuario]);
    await registrar(pool, p.id, 'ia', `Análise da IA: documentação ${resultado.probabilidade_documentacao_completa}% completa`, { usuario });
    res.json(salvo);
  } catch (e) {
    if (e.code === 'AI_NOT_CONFIGURED') return res.status(503).json({ error: e.message });
    erro(res, 'POST /:id/ia', e);
  }
});

// Histórico do pedido: auditoria + chamados, do mais novo ao mais antigo.
router.get('/:id(\\d+)/historico', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, tipo, descricao, chamado_numero, dados, usuario, created_at FROM devolucao_prova_historico
        WHERE prova_id = $1 ORDER BY created_at DESC, id DESC LIMIT 300`, [req.params.id]);
    res.json({ itens: rows });
  } catch (e) { erro(res, 'GET /:id/historico', e); }
});
// Registrar chamado aberto no ML (nº + anotação) ou anotação livre.
router.post('/:id(\\d+)/historico', async (req, res) => {
  try {
    const b = req.body || {};
    const tipo = b.tipo === 'chamado' ? 'chamado' : 'nota';
    const descricao = String(b.descricao || '').trim().slice(0, 2000);
    const chamado = String(b.chamado_numero || '').trim().slice(0, 60) || null;
    if (tipo === 'chamado' && !chamado) throw new ProvaInvalida('informe o número do chamado');
    if (tipo === 'nota' && !descricao) throw new ProvaInvalida('escreva a anotação');
    const { rows } = await pool.query(`SELECT id FROM devolucao_provas WHERE id = $1 AND apagado_em IS NULL`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'ocorrência não encontrada' });
    await registrar(pool, req.params.id, tipo, descricao, { chamado, usuario: usuarioDe(req) });
    res.json({ ok: true });
  } catch (e) { erro(res, 'POST /:id/historico', e); }
});

// Prejuízo confirmado também vai para returns.prejuizo (decisão do usuário: os relatórios atuais continuam batendo).
async function sincronizarPrejuizoDevolucao(client, p) {
  if (p.status !== 'prejuizo_confirmado' || !p.prejuizo) return;
  await client.query(
    `UPDATE returns SET prejuizo = $1, updated_at = now()
      WHERE id = COALESCE($2::bigint, (SELECT id FROM returns WHERE order_id = $3 ORDER BY date DESC NULLS LAST LIMIT 1))`,
    [p.prejuizo, p.return_id || null, p.order_id]);
}

// Liga a ocorrência à devolução/reclamação do pedido (se existir) e pega loja/título/anúncio/SKU/comprador do pedido.
async function completarDoPedido(client, dados) {
  const { rows } = await client.query(
    `SELECT o.ml_id, o.store_id, o.item_id, o.title, o.buyer_nickname, o.raw_data->'order_items'->0->'item'->>'seller_sku' AS sku,
            r.id AS return_id, r.claim_id
       FROM orders o LEFT JOIN LATERAL (SELECT id, claim_id FROM returns WHERE order_id = o.ml_id ORDER BY date DESC NULLS LAST LIMIT 1) r ON true
      WHERE o.ml_id = $1 OR o.raw_data->>'pack_id' = $1 LIMIT 1`, [dados.order_id]);
  if (!rows.length) return { ...dados, return_id: null, claim_id: null, item_id: null, sku: null, comprador: null };
  const o = rows[0];
  return { ...dados, order_id: o.ml_id, store_id: dados.store_id || (o.store_id != null ? String(o.store_id) : null),
    titulo: dados.titulo || o.title, item_id: o.item_id, sku: o.sku, comprador: o.buyer_nickname, return_id: o.return_id, claim_id: o.claim_id };
}

const COLS = ['return_id', 'store_id', 'order_id', 'claim_id', 'item_id', 'sku', 'comprador', 'titulo', 'motivo', 'contra_prova', 'o_que_houve', 'anotacoes_internas', 'situacao',
  'video_link', 'status', 'prejuizo', 'valor_recuperado', 'data_ocorrencia', 'data_conclusao', 'prazo_contestacao', 'contestacao_em', 'aguardando_desde', 'afetou_reputacao', 'full_manual', 'mensagem_ml'];
// Campos que entram na auditoria (os automáticos do pedido ficam de fora — não são escolha do usuário).
const AUDITADOS = ['order_id', 'store_id', 'titulo', 'motivo', 'contra_prova', 'o_que_houve', 'anotacoes_internas', 'video_link', 'prejuizo', 'valor_recuperado',
  'data_ocorrencia', 'data_conclusao', 'prazo_contestacao', 'afetou_reputacao', 'full_manual', 'mensagem_ml'];
const TEXTO_LONGO = ['contra_prova', 'o_que_houve', 'anotacoes_internas', 'mensagem_ml'];
const resumoAuditoria = (dif) => Object.fromEntries(Object.entries(dif).map(([k, [a, d]]) =>
  [k, TEXTO_LONGO.includes(k) ? [a ? `${String(a).slice(0, 120)}${String(a).length > 120 ? '…' : ''}` : null, d ? `${String(d).slice(0, 120)}${String(d).length > 120 ? '…' : ''}` : null] : [a, d]]));

router.post('/', async (req, res) => {
  const client = await pool.connect();
  try {
    const dados = await completarDoPedido(client, normalizarProva(req.body || {}, null, undefined, await carregarMotivos(), await carregarSituacoes()));
    validarFinalizacao(dados, null, { fotos: 0, videos: 0 });
    const { rows: ja } = await client.query(`SELECT id FROM devolucao_provas WHERE order_id = $1 AND apagado_em IS NULL LIMIT 1`, [dados.order_id]);
    if (ja.length) return res.status(409).json({ error: `já existe uma ocorrência para o pedido ${dados.order_id}`, prova_existente: ja[0].id });
    const usuario = usuarioDe(req);
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO devolucao_provas (${COLS.join(', ')}, criado_por, atualizado_por, analisado_por, intervencao_em)
       VALUES (${COLS.map((_, i) => `$${i + 1}`).join(', ')}, $${COLS.length + 1}, $${COLS.length + 1}, $${COLS.length + 2}, now()) RETURNING *`,
      [...COLS.map((c) => dados[c] ?? null), usuario, EXIGE_CHECKLIST.includes(dados.status) ? usuario : null]);
    await registrar(client, rows[0].id, 'criada', `Ocorrência criada (${STATUS[rows[0].status].label})`, { usuario });
    await sincronizarPrejuizoDevolucao(client, rows[0]);
    await client.query('COMMIT');
    res.json(comDatasTexto(rows[0]));
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); erro(res, 'POST /', e); } finally { client.release(); }
});

router.patch('/:id(\\d+)', async (req, res) => {
  const client = await pool.connect();
  try {
    const { rows: atual } = await client.query(`SELECT * FROM devolucao_provas WHERE id = $1 AND apagado_em IS NULL`, [req.params.id]);
    if (!atual.length) return res.status(404).json({ error: 'ocorrência não encontrada' });
    const ant = atual[0];
    let dados = normalizarProva(req.body || {}, ant, undefined, await carregarMotivos(), await carregarSituacoes());
    if (dados.order_id !== ant.order_id) dados = await completarDoPedido(client, dados);
    else dados = { ...dados, return_id: ant.return_id, claim_id: ant.claim_id, item_id: ant.item_id, sku: ant.sku, comprador: ant.comprador };
    const { rows: [cont] } = await client.query(
      `SELECT count(*) FILTER (WHERE tipo = 'foto')::int AS fotos, count(*) FILTER (WHERE tipo = 'video')::int AS videos
         FROM devolucao_prova_anexos WHERE prova_id = $1 AND apagado_em IS NULL`, [req.params.id]);
    validarFinalizacao(dados, ant, cont);
    const usuario = usuarioDe(req);
    // Quem analisou = quem levou a prova para "finalizada"/"contestação" (responsabilidade operacional).
    const analisadoPor = EXIGE_CHECKLIST.includes(dados.status) && !EXIGE_CHECKLIST.includes(ant.status) ? usuario : ant.analisado_por;
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE devolucao_provas SET ${COLS.map((c, i) => `${c} = $${i + 1}`).join(', ')}, atualizado_por = $${COLS.length + 1},
              analisado_por = $${COLS.length + 2}, updated_at = now(), intervencao_em = COALESCE(intervencao_em, now())
        WHERE id = $${COLS.length + 3} RETURNING *`, [...COLS.map((c) => dados[c] ?? null), usuario, analisadoPor, req.params.id]);
    if (rows[0].status !== ant.status || (rows[0].situacao || null) !== (ant.situacao || null)) {
      const sit = await carregarSituacoes();
      await registrar(client, ant.id, 'status', `${labelSituacao(sit, ant.situacao, ant.status)} → ${labelSituacao(sit, rows[0].situacao, rows[0].status)}`,
        { dados: { status: [ant.status, rows[0].status], situacao: [ant.situacao, rows[0].situacao] }, usuario });
    }
    const dif = diferencas(ant, rows[0], AUDITADOS);
    if (Object.keys(dif).length) await registrar(client, ant.id, 'alteracao', `Alterado: ${Object.keys(dif).join(', ')}`, { dados: resumoAuditoria(dif), usuario });
    await sincronizarPrejuizoDevolucao(client, rows[0]);
    await client.query('COMMIT');
    res.json(comDatasTexto(rows[0]));
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); erro(res, 'PATCH /:id', e); } finally { client.release(); }
});

// Exclusão LÓGICA: a ocorrência some da tela, mas linha, histórico e arquivos ficam (auditoria / evita perda).
router.delete('/:id(\\d+)', async (req, res) => {
  try {
    const usuario = usuarioDe(req);
    const { rowCount } = await pool.query(
      `UPDATE devolucao_provas SET apagado_em = now(), apagado_por = $2 WHERE id = $1 AND apagado_em IS NULL`, [req.params.id, usuario]);
    if (!rowCount) return res.status(404).json({ error: 'ocorrência não encontrada' });
    await registrar(pool, req.params.id, 'excluida', 'Ocorrência excluída (fica guardada no banco)', { usuario });
    res.json({ ok: true });
  } catch (e) { erro(res, 'DELETE /:id', e); }
});

// ── Evidências ───────────────────────────────────────────────────────────────────────────────────────
const sha256Arquivo = (arq) => new Promise((ok, falha) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(arq).on('data', (d) => h.update(d)).on('error', falha).on('end', () => ok(h.digest('hex')));
});
// multipart: arquivos em `arquivos` + campos `legendas` e `tipos` (JSON, na mesma ordem dos arquivos).
router.post('/:id(\\d+)/anexos', (req, res, next) => upload.array('arquivos', MAX_ARQUIVOS)(req, res, (err) => {
  if (!err) return next();
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Falha ao receber os arquivos: ' + err.message });
}), async (req, res) => {
  const files = req.files || [];
  const apagar = () => Promise.all(files.map((f) => fsp.unlink(f.path).catch(() => {})));
  try {
    if (!files.length) return res.status(400).json({ error: 'nenhum arquivo recebido' });
    const { rows: ex } = await pool.query(`SELECT id FROM devolucao_provas WHERE id = $1 AND apagado_em IS NULL`, [req.params.id]);
    if (!ex.length) { await apagar(); return res.status(404).json({ error: 'ocorrência não encontrada' }); }
    const lista = (k) => { try { const v = JSON.parse(req.body[k] || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
    const legendas = lista('legendas'), tipos = lista('tipos');
    const usuario = usuarioDe(req);
    const { rows: o } = await pool.query(`SELECT COALESCE(max(ordem), 0) AS m FROM devolucao_prova_anexos WHERE prova_id = $1`, [req.params.id]);
    let ordem = Number(o[0].m);
    const criados = [];
    for (const [i, f] of files.entries()) {
      const { rows } = await pool.query(
        `INSERT INTO devolucao_prova_anexos (prova_id, tipo, file_path, mime, nome_original, file_size, sha256, legenda, ordem, token, enviado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, prova_id, tipo, mime, nome_original, file_size, legenda, ordem, created_at`,
        [req.params.id, tipoAnexo(f.mimetype, tipos[i]), f.path, f.mimetype, String(f.originalname || '').slice(0, 200), f.size,
         await sha256Arquivo(f.path), String(legendas[i] || '').trim().slice(0, 300) || null, ++ordem, crypto.randomBytes(16).toString('hex'), usuario]);
      criados.push(rows[0]);
    }
    const porTipo = criados.reduce((m, a) => ({ ...m, [a.tipo]: (m[a.tipo] || 0) + 1 }), {});
    await registrar(pool, req.params.id, 'anexo', `Evidências enviadas: ${Object.entries(porTipo).map(([t, n]) => `${n} ${t}${n > 1 ? 's' : ''}`).join(', ')}`,
      { dados: { arquivos: criados.map((a) => a.nome_original) }, usuario });
    await pool.query(`UPDATE devolucao_provas SET updated_at = now() WHERE id = $1`, [req.params.id]);
    res.json({ ok: true, anexos: criados });
  } catch (e) { await apagar(); erro(res, 'POST /:id/anexos', e); }
});

router.patch('/anexos/:aid(\\d+)', async (req, res) => {
  try {
    const { rows: ant } = await pool.query(`SELECT prova_id, legenda, tipo, mime FROM devolucao_prova_anexos WHERE id = $1 AND apagado_em IS NULL`, [req.params.aid]);
    if (!ant.length) return res.status(404).json({ error: 'evidência não encontrada' });
    const a = ant[0], usuario = usuarioDe(req);
    // Trocar foto ↔ documento (08/12/2026): só para imagem — foto entra no PDF e conta no checklist; documento vira link + QR.
    if (req.body && req.body.tipo !== undefined) {
      const tipo = String(req.body.tipo);
      if (!['foto', 'documento'].includes(tipo)) return res.status(400).json({ error: 'tipo deve ser foto ou documento' });
      if (tipo === 'foto' && !/^image\//.test(a.mime)) return res.status(400).json({ error: 'só imagem pode virar foto' });
      if (tipo !== a.tipo) {
        await pool.query(`UPDATE devolucao_prova_anexos SET tipo = $1 WHERE id = $2`, [tipo, req.params.aid]);
        await registrar(pool, a.prova_id, 'anexo', `Evidência marcada como ${tipo}`, { dados: { tipo: [a.tipo, tipo] }, usuario });
      }
    }
    if (req.body && req.body.legenda !== undefined) {
      const nova = String(req.body.legenda || '').trim().slice(0, 300) || null;
      await pool.query(`UPDATE devolucao_prova_anexos SET legenda = $1 WHERE id = $2`, [nova, req.params.aid]);
      if ((a.legenda || null) !== nova) await registrar(pool, a.prova_id, 'alteracao', 'Legenda de evidência alterada', { dados: { legenda: [a.legenda, nova] }, usuario });
    }
    const { rows } = await pool.query(`SELECT id, legenda, tipo FROM devolucao_prova_anexos WHERE id = $1`, [req.params.aid]);
    res.json(rows[0]);
  } catch (e) { erro(res, 'PATCH /anexos/:aid', e); }
});

// Exclusão LÓGICA da evidência: some da tela/PDF e o link para de abrir, mas o arquivo fica no disco.
router.delete('/anexos/:aid(\\d+)', async (req, res) => {
  try {
    const usuario = usuarioDe(req);
    const { rows } = await pool.query(
      `UPDATE devolucao_prova_anexos SET apagado_em = now(), apagado_por = $2 WHERE id = $1 AND apagado_em IS NULL
       RETURNING prova_id, tipo, nome_original, legenda`, [req.params.aid, usuario]);
    if (!rows.length) return res.status(404).json({ error: 'evidência não encontrada' });
    const a = rows[0];
    await registrar(pool, a.prova_id, 'anexo', `Evidência removida: ${a.tipo}${a.legenda ? ` — ${a.legenda}` : ''}`, { dados: { arquivo: a.nome_original }, usuario });
    res.json({ ok: true });
  } catch (e) { erro(res, 'DELETE /anexos/:aid', e); }
});

function servirAnexo(res, a, download) {
  const abs = path.resolve(a.file_path);
  if (!abs.startsWith(path.resolve(STORAGE_ROOT) + path.sep)) return res.status(404).send('Arquivo não encontrado.');
  const fim = (err) => { if (err && !res.headersSent) res.status(404).send('Arquivo não encontrado.'); };
  res.type(a.mime);
  if (download) return res.download(abs, a.nome_original || path.basename(abs), fim);
  res.sendFile(abs, fim);
}
router.get('/anexos/:aid(\\d+)/arquivo', async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM devolucao_prova_anexos WHERE id = $1 AND apagado_em IS NULL`, [req.params.aid]);
    if (!rows.length) return res.status(404).json({ error: 'evidência não encontrada' });
    servirAnexo(res, rows[0], req.query.download === '1');
  } catch (e) { erro(res, 'GET /anexos/:aid/arquivo', e); }
});

// ── Público (link/QR Code do PDF, sem login): GET /api/publico/prova/:token?e=<validade>&s=<assinatura> ──
// Link TEMPORÁRIO: só abre com a assinatura certa e antes de vencer (LINK_DIAS a partir de quando o PDF/link foi gerado).
publicRouter.get('/:token([0-9a-f]{32})', async (req, res) => {
  try {
    res.set('X-Robots-Tag', 'noindex');
    res.set('Cache-Control', 'private, no-store');
    const situacao = conferirLink(req.params.token, req.query.e, req.query.s);
    if (situacao === 'expirado') return res.status(410).send('Este link expirou. Peça ao vendedor um link novo.');
    if (situacao !== 'ok') return res.status(404).send('Link inválido.');
    const { rows } = await pool.query(`SELECT * FROM devolucao_prova_anexos WHERE token = $1 AND apagado_em IS NULL`, [req.params.token]);
    if (!rows.length) return res.status(404).send('Link inválido ou evidência removida.');
    servirAnexo(res, rows[0], req.query.download === '1');
  } catch (e) {
    console.error('[api/publico/prova]', e.message);
    res.status(500).send('Erro ao abrir a evidência.');
  }
});

module.exports = { router, publicRouter };
