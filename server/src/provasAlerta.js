// Devoluções → Provas (v197.57): lembrete de TODA SEXTA às 9h no Telegram (tópico tg_devolucoes) para abrir chamado
// das provas prontas ("Prova finalizada"). Pedido do usuário 07/12/2026. Agendado no worker (agendarSextaProvas).
// mensagemSextaProvas é pura (testada); alertaSextaProvas consulta o banco e envia.
const escTg = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ehSextaSP = (agora = new Date()) => agora.toLocaleDateString('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }) === 'Fri';

// prontas = provas em "Prova finalizada"; abertas = em "Contestação aberta" (só a contagem, para acompanhar)
function mensagemSextaProvas({ prontas = [], abertas = 0, emAnalise = 0 }) {
  const linhas = [`📂 <b>Sexta-feira — dia de abrir chamado das devoluções</b>`];
  if (!prontas.length) {
    linhas.push('Nenhuma prova pronta para contestar hoje ✅');
  } else {
    linhas.push(`<b>${prontas.length}</b> prova(s) finalizada(s) esperando chamado no Mercado Livre:`);
    for (const p of prontas.slice(0, 15)) {
      linhas.push(`• ${escTg(p.loja || 'loja ?')} · pedido <code>${escTg(p.order_id)}</code> · ${escTg(String(p.titulo || '').slice(0, 45))}${p.valor ? ` · ${brl(p.valor)}` : ''}`);
    }
    if (prontas.length > 15) linhas.push(`… e mais ${prontas.length - 15}`);
    linhas.push('Baixe o PDF de cada uma em Devoluções → aba Provas e anexe no chamado.');
  }
  if (abertas) linhas.push(`⏳ ${abertas} contestação(ões) aberta(s) aguardando resposta do ML.`);
  if (emAnalise) linhas.push(`✍️ ${emAnalise} ocorrência(s) ainda em análise (terminar a documentação).`);
  return linhas.join('\n');
}

async function alertaSextaProvas({ pool, tgNotify, agora = new Date(), forcar = false }) {
  if (!forcar && !ehSextaSP(agora)) return false;
  const [{ rows: prontas }, { rows: [c] }] = await Promise.all([
    pool.query(`SELECT pv.order_id, pv.titulo, COALESCE(pv.prejuizo, o.total_amount) AS valor, s.nickname AS loja
                  FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id LEFT JOIN orders o ON o.ml_id = pv.order_id
                 WHERE pv.status = 'prova_finalizada' AND pv.apagado_em IS NULL ORDER BY pv.data_ocorrencia`),
    pool.query(`SELECT count(*) FILTER (WHERE status = 'contestacao_aberta')::int AS abertas,
                       count(*) FILTER (WHERE status = 'em_analise')::int AS em_analise FROM devolucao_provas WHERE apagado_em IS NULL`),
  ]);
  await tgNotify('tg_devolucoes', mensagemSextaProvas({ prontas, abertas: c.abertas, emAnalise: c.em_analise }));
  console.log(`[provas-sexta] lembrete enviado (${prontas.length} prontas)`);
  return true;
}

// Retenção dos vídeos enviados às Provas: 3 meses (pedido do usuário, 07/12/2026 — o vídeo "oficial" fica no Google
// Drive, pelo link do campo). Apaga o ARQUIVO do disco, mantém a linha (marcada expurgado_em/apagado_em) e registra no
// histórico. Fotos e documentos não expiram. Chamado 1x/dia pelo worker (03:40).
const RETENCAO_VIDEO_DIAS = 90;
async function limparVideosProvas({ pool, fsp = require('fs/promises') }) {
  const { rows } = await pool.query(
    `SELECT id, prova_id, file_path, legenda FROM devolucao_prova_anexos
      WHERE tipo = 'video' AND expurgado_em IS NULL AND created_at < now() - make_interval(days => $1) LIMIT 500`, [RETENCAO_VIDEO_DIAS]);
  let apagados = 0, erros = 0;
  for (const v of rows) {
    try { await fsp.unlink(v.file_path); } catch (e) { if (e.code !== 'ENOENT') { console.warn('[provas-videos] unlink', e.message); erros++; continue; } }
    await pool.query(`UPDATE devolucao_prova_anexos SET expurgado_em = now(), apagado_em = COALESCE(apagado_em, now()),
                             apagado_por = COALESCE(apagado_por, 'retencao-3-meses') WHERE id = $1`, [v.id]);
    await pool.query(`INSERT INTO devolucao_prova_historico (prova_id, tipo, descricao, usuario) VALUES ($1, 'anexo', $2, 'sistema')`,
      [v.prova_id, `Vídeo apagado automaticamente após 3 meses${v.legenda ? ` — ${v.legenda}` : ''}`]);
    apagados++;
  }
  console.log(`[provas-videos] ${apagados} vídeo(s) com mais de ${RETENCAO_VIDEO_DIAS} dias apagado(s), ${erros} erro(s)`);
  return { apagados, erros };
}

// ── "Nenhuma reclamação esquecida" (pedido do usuário, 08/12/2026) ──────────────────────────────────
// Toda reclamação ABERTA no ML sem ocorrência vira uma ocorrência "Em análise", já com pedido, loja, título,
// comprador, motivo do comprador e prazo (o prazo vem da reclamação — PRAZO_EFETIVO). Se o pedido já teve
// ocorrência (mesmo excluída), NÃO recria — respeita a exclusão feita pelo usuário. Roda a cada 15 min (worker).
async function garantirOcorrencias({ pool }) {
  const { rows } = await pool.query(
    `INSERT INTO devolucao_provas (return_id, store_id, order_id, claim_id, item_id, sku, comprador, titulo, o_que_houve,
                                   status, data_ocorrencia, criado_por)
     SELECT DISTINCT ON (r.order_id) r.id, COALESCE(o.store_id, r.store_id), r.order_id, r.claim_id, o.item_id,
            o.raw_data->'order_items'->0->'item'->>'seller_sku', COALESCE(r.buyer_nickname, o.buyer_nickname), COALESCE(o.title, r.title),
            CASE WHEN COALESCE(cr.detail, r.reason) IS NOT NULL
                 THEN 'Motivo informado pelo comprador no Mercado Livre: "' || COALESCE(cr.detail, r.reason) || '".' END,
            'em_analise', COALESCE((r.date AT TIME ZONE 'America/Sao_Paulo')::date, CURRENT_DATE), 'sistema'
       FROM returns r
       LEFT JOIN orders o ON o.ml_id = r.order_id
       LEFT JOIN claim_reasons cr ON cr.id = r.reason
      WHERE r.status = 'opened' AND r.order_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM devolucao_provas pv WHERE pv.order_id = r.order_id)
      ORDER BY r.order_id, r.date DESC
     ON CONFLICT DO NOTHING
     RETURNING id, claim_id`);
  for (const r of rows) {
    await pool.query(`INSERT INTO devolucao_prova_historico (prova_id, tipo, descricao, usuario) VALUES ($1, 'criada', $2, 'sistema')`,
      [r.id, `Criada automaticamente pela reclamação ${r.claim_id || ''} do Mercado Livre (Em análise)`.replace('  ', ' ')]);
  }
  if (rows.length) console.log(`[provas-auto] ${rows.length} ocorrência(s) criada(s) de reclamações abertas`);
  return rows.length;
}

// ── Alerta de prazo no Telegram (< 48 h e < 12 h, 1x cada por ocorrência) ───────────────────────────
const fmtFalta = (horas) => (horas < 0 ? `venceu há ${Math.abs(Math.round(horas))} h` : horas < 24 ? `faltam ${Math.max(0, Math.round(horas))} h` : `faltam ${Math.floor(horas / 24)} d ${Math.round(horas % 24)} h`);
// casos = [{ loja, order_id, titulo, horas, faltando: [itens do checklist] }]; nivel '48h' | '12h'
function mensagemPrazo(casos, nivel) {
  const cab = nivel === '12h' ? '🚨 <b>Última chamada — contestação vence em menos de 12 h</b>' : '⏰ <b>Prazo de contestação acabando (menos de 48 h)</b>';
  const linhas = [cab];
  for (const c of casos.slice(0, 15)) {
    linhas.push(`• ${escTg(c.loja || 'loja ?')} · pedido <code>${escTg(c.order_id)}</code> · ${escTg(String(c.titulo || '').slice(0, 40))} · <b>${fmtFalta(c.horas)}</b>`
      + (c.faltando && c.faltando.length ? `\n   ↳ falta: ${escTg(c.faltando.join(', '))}` : '\n   ↳ prova completa ✅ — abrir chamado'));
  }
  if (casos.length > 15) linhas.push(`… e mais ${casos.length - 15}`);
  linhas.push('Abra em Devoluções → Provas / Recuperação → Pendências e prazos.');
  return linhas.join('\n');
}

async function alertaPrazos({ pool, tgNotify, tgNotifyForce }) {
  const { checklistProva, sqlPrazoMl, FECHADOS } = require('./provasRegras');
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT pv.*, s.nickname AS loja, COALESCE(pv.prazo_contestacao, ${sqlPrazoMl('pv.claim_id')}) AS prazo_efetivo,
              (SELECT count(*) FILTER (WHERE tipo = 'foto') FROM devolucao_prova_anexos a WHERE a.prova_id = pv.id AND a.apagado_em IS NULL)::int AS fotos,
              (SELECT count(*) FILTER (WHERE tipo = 'video') FROM devolucao_prova_anexos a WHERE a.prova_id = pv.id AND a.apagado_em IS NULL)::int AS videos
         FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id
        WHERE pv.apagado_em IS NULL AND pv.status <> ALL($1::text[])
          AND (pv.alerta_48h_em IS NULL OR pv.alerta_12h_em IS NULL)) x
      WHERE prazo_efetivo IS NOT NULL AND prazo_efetivo <= now() + interval '48 hours' AND prazo_efetivo >= now() - interval '24 hours'
      ORDER BY prazo_efetivo`, [FECHADOS]);
  const caso = (p) => ({ id: p.id, loja: p.loja, order_id: p.order_id, titulo: p.titulo,
    horas: (new Date(p.prazo_efetivo).getTime() - Date.now()) / 3600000, faltando: checklistProva(p, { fotos: p.fotos, videos: p.videos }).faltando });
  const n12 = rows.filter((p) => !p.alerta_12h_em && new Date(p.prazo_efetivo).getTime() - Date.now() <= 12 * 3600000).map(caso);
  const ids12 = new Set(n12.map((c) => String(c.id)));
  const n48 = rows.filter((p) => !p.alerta_48h_em && !ids12.has(String(p.id))).map(caso);
  let enviados = 0;
  // 12 h fura o silêncio (urgente); 48 h respeita. Só marca como avisado se a mensagem saiu de verdade.
  if (n12.length && await (tgNotifyForce || tgNotify)('tg_devolucoes', mensagemPrazo(n12, '12h'))) {
    await pool.query(`UPDATE devolucao_provas SET alerta_12h_em = now(), alerta_48h_em = COALESCE(alerta_48h_em, now()) WHERE id = ANY($1::bigint[])`, [n12.map((c) => c.id)]);
    enviados += n12.length;
  }
  if (n48.length && await tgNotify('tg_devolucoes', mensagemPrazo(n48, '48h'))) {
    await pool.query(`UPDATE devolucao_provas SET alerta_48h_em = now() WHERE id = ANY($1::bigint[])`, [n48.map((c) => c.id)]);
    enviados += n48.length;
  }
  if (enviados) console.log(`[provas-prazo] alerta de prazo enviado (${enviados} caso(s))`);
  return enviados;
}

module.exports = { mensagemSextaProvas, alertaSextaProvas, ehSextaSP, limparVideosProvas, RETENCAO_VIDEO_DIAS,
  garantirOcorrencias, mensagemPrazo, alertaPrazos };
