// Devoluções → Provas (v197.57): lembrete de TODA SEXTA às 9h no Telegram (tópico tg_devolucoes) para abrir chamado
// das provas prontas ("Prova finalizada"). Pedido do usuário 07/12/2026. Agendado no worker (agendarSextaProvas).
// mensagemSextaProvas é pura (testada); alertaSextaProvas consulta o banco e envia.
const escTg = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ehSextaSP = (agora = new Date()) => agora.toLocaleDateString('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }) === 'Fri';

// Rotina de sexta completa (pedido do usuário, 08/12/2026) — 4 blocos + links. Pura (testada).
// d = { prontas:[{id,loja,order_id,titulo,valor}], prazos:[{loja,order_id,titulo,horas,status}],
//       semEvidencia:[{loja,order_id,faltando:[]}], encerradasMl:[{loja,order_id,sugestao}], aguardando, base }
const LIM = 10;
const STATUS_CURTO = { em_analise: 'em análise', prova_finalizada: 'pronta', contestacao_aberta: 'contestação aberta' };
function mensagemSextaProvas({ prontas = [], prazos = [], semEvidencia = [], encerradasMl = [], aguardando = 0, abertas, emAnalise, base = '' }) {
  if (abertas != null && aguardando === 0) aguardando = abertas;   // compatível com a chamada antiga
  const mais = (lista) => (lista.length > LIM ? [`   … e mais ${lista.length - LIM}`] : []);
  const L = ['📂 <b>Sexta-feira — rotina de contestação</b>'];
  L.push('', `1️⃣ <b>Abrir chamado</b> — ${prontas.length ? `${prontas.length} prova(s) pronta(s)` : 'nenhuma prova pronta ✅'}`);
  for (const p of prontas.slice(0, LIM)) L.push(`• ${escTg(p.loja || 'loja ?')} · <code>${escTg(p.order_id)}</code> · ${escTg(String(p.titulo || '').slice(0, 40))}${p.valor ? ` · ${brl(p.valor)}` : ''}`);
  L.push(...mais(prontas));
  if (prontas.length && base) L.push(`📄 <a href="${base}/api/devolucao-provas/pdf?ids=${prontas.map((p) => p.id).join(',')}">Baixar o PDF do lote</a> (com login)`);
  L.push('', `2️⃣ <b>Prazos da semana</b> — ${prazos.length ? `${prazos.length} caso(s) vencem em até 7 dias` : 'nenhum prazo nos próximos 7 dias ✅'}`);
  for (const p of prazos.slice(0, LIM)) L.push(`• ${p.horas <= 48 ? '🔴' : '🟡'} ${escTg(p.loja || 'loja ?')} · <code>${escTg(p.order_id)}</code> · <b>${fmtFalta(p.horas)}</b> · ${STATUS_CURTO[p.status] || escTg(p.status)}`);
  L.push(...mais(prazos));
  L.push('', `3️⃣ <b>Sem evidência suficiente</b> — ${semEvidencia.length ? `${semEvidencia.length} caso(s)` : 'nenhum ✅'}`);
  for (const p of semEvidencia.slice(0, LIM)) L.push(`• ${escTg(p.loja || 'loja ?')} · <code>${escTg(p.order_id)}</code> · falta: ${escTg((p.faltando || []).join(', '))}`);
  L.push(...mais(semEvidencia));
  if (encerradasMl.length) {
    L.push('', `4️⃣ <b>Encerradas no ML — confirmar resultado</b> — ${encerradasMl.length}`);
    for (const p of encerradasMl.slice(0, LIM)) L.push(`• ${escTg(p.loja || 'loja ?')} · <code>${escTg(p.order_id)}</code> · sugestão: <b>${p.sugestao === 'recuperado' ? 'Recuperado' : 'Prejuízo confirmado'}</b>`);
    L.push(...mais(encerradasMl));
  }
  if (aguardando) L.push('', `⏳ ${aguardando} contestação(ões) aguardando resposta do ML.`);
  if (emAnalise) L.push(`✍️ ${emAnalise} ocorrência(s) ainda em análise.`);
  if (base) L.push('', `🔗 <a href="${base}/pages/devolucoes.html#provas/pendencias">Abrir a central de Provas / Recuperação</a>`);
  return L.join('\n');
}

async function alertaSextaProvas({ pool, tgNotify, agora = new Date(), forcar = false }) {
  if (!forcar && !ehSextaSP(agora)) return false;
  const { checklistProva, sqlPrazoMl, SEM_PENDENCIA } = require('./provasRegras');   // aguardando devolução não é pendência (v153)
  const base = process.env.DASH_URL || 'https://multimixvendas.duckdns.org';
  const { rows } = await pool.query(
    `SELECT pv.id, pv.order_id, pv.titulo, pv.status, pv.prejuizo, pv.contra_prova, pv.o_que_houve, pv.item_id, pv.sku, pv.ml_resultado,
            s.nickname AS loja, o.total_amount, COALESCE(pv.prazo_contestacao, ${sqlPrazoMl('pv.claim_id')}) AS prazo_efetivo,
            (SELECT count(*) FILTER (WHERE tipo = 'foto') FROM devolucao_prova_anexos a WHERE a.prova_id = pv.id AND a.apagado_em IS NULL)::int AS fotos,
            (SELECT count(*) FILTER (WHERE tipo = 'video') FROM devolucao_prova_anexos a WHERE a.prova_id = pv.id AND a.apagado_em IS NULL)::int AS videos
       FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id LEFT JOIN orders o ON o.ml_id = pv.order_id
      WHERE pv.apagado_em IS NULL AND pv.status <> ALL($1::text[])
      ORDER BY pv.data_ocorrencia`, [SEM_PENDENCIA]);
  const agoraMs = agora.getTime();
  const horas = (p) => (new Date(p.prazo_efetivo).getTime() - agoraMs) / 3600000;
  const dados = {
    base,
    prontas: rows.filter((p) => p.status === 'prova_finalizada').map((p) => ({ id: p.id, loja: p.loja, order_id: p.order_id, titulo: p.titulo, valor: p.prejuizo || p.total_amount })),
    prazos: rows.filter((p) => p.prazo_efetivo && horas(p) <= 7 * 24 && horas(p) >= -24).sort((a, b) => horas(a) - horas(b))
      .map((p) => ({ loja: p.loja, order_id: p.order_id, titulo: p.titulo, horas: horas(p), status: p.status })),
    semEvidencia: rows.map((p) => ({ p, ck: checklistProva(p, { fotos: p.fotos, videos: p.videos }) })).filter((x) => !x.ck.completa)
      .map((x) => ({ loja: x.p.loja, order_id: x.p.order_id, faltando: x.ck.faltando })),
    encerradasMl: rows.filter((p) => p.ml_resultado).map((p) => ({ loja: p.loja, order_id: p.order_id, sugestao: p.ml_resultado.status_sugerido })),
    aguardando: rows.filter((p) => p.status === 'contestacao_aberta').length,
    emAnalise: rows.filter((p) => p.status === 'em_analise').length,
  };
  await tgNotify('tg_devolucoes', mensagemSextaProvas(dados));
  console.log(`[provas-sexta] rotina enviada (${dados.prontas.length} prontas, ${dados.prazos.length} prazos, ${dados.semEvidencia.length} sem evidência)`);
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
                                   status, situacao, data_ocorrencia, criado_por)
     SELECT DISTINCT ON (r.order_id) r.id, COALESCE(o.store_id, r.store_id), r.order_id, r.claim_id, o.item_id,
            o.raw_data->'order_items'->0->'item'->>'seller_sku', COALESCE(r.buyer_nickname, o.buyer_nickname), COALESCE(o.title, r.title),
            CASE WHEN COALESCE(cr.detail, r.reason) IS NOT NULL
                 THEN 'Motivo informado pelo comprador no Mercado Livre: "' || COALESCE(cr.detail, r.reason) || '".' END,
            'em_analise', 'em_analise', COALESCE((r.date AT TIME ZONE 'America/Sao_Paulo')::date, CURRENT_DATE), 'sistema'
       FROM returns r
       LEFT JOIN orders o ON o.ml_id = r.order_id
       LEFT JOIN claim_reasons cr ON cr.id = r.reason
      WHERE r.status = 'opened' AND r.order_id IS NOT NULL
        AND ($1::date IS NULL OR r.date >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo')   -- início do controle (v158)
        AND NOT EXISTS (SELECT 1 FROM devolucao_provas pv WHERE pv.order_id = r.order_id)
      ORDER BY r.order_id, r.date DESC
     ON CONFLICT DO NOTHING
     RETURNING id, claim_id`, [await require('./provasConfig').inicioControle()]);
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
  const { checklistProva, sqlPrazoMl, SEM_PENDENCIA } = require('./provasRegras');   // aguardando devolução não é pendência (v153)
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT pv.*, s.nickname AS loja, COALESCE(pv.prazo_contestacao, ${sqlPrazoMl('pv.claim_id')}) AS prazo_efetivo,
              (SELECT count(*) FILTER (WHERE tipo = 'foto') FROM devolucao_prova_anexos a WHERE a.prova_id = pv.id AND a.apagado_em IS NULL)::int AS fotos,
              (SELECT count(*) FILTER (WHERE tipo = 'video') FROM devolucao_prova_anexos a WHERE a.prova_id = pv.id AND a.apagado_em IS NULL)::int AS videos
         FROM devolucao_provas pv LEFT JOIN stores s ON s.id = pv.store_id
        WHERE pv.apagado_em IS NULL AND pv.status <> ALL($1::text[])
          AND (pv.alerta_48h_em IS NULL OR pv.alerta_12h_em IS NULL)) x
      WHERE prazo_efetivo IS NOT NULL AND prazo_efetivo <= now() + interval '48 hours' AND prazo_efetivo >= now() - interval '24 hours'
      ORDER BY prazo_efetivo`, [SEM_PENDENCIA]);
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

// ── Resultado e reputação vindos do ML (pedido do usuário, 08/12/2026) ───────────────────────────────
// 1) Reclamação da ocorrência ABERTA fechou no ML (returns.status='closed' + resolution) → grava a SUGESTÃO de status
//    em ml_resultado (o usuário confirma na tela), registra no histórico e avisa no Telegram. Só banco, sem API.
// 2) Reputação: consulta GET /post-purchase/v1/claims/:id/affects-reputation (mlClient, worker) e preenche
//    afetou_reputacao SÓ quando ainda está em branco (não sobrescreve o que o usuário marcou). Até 15 por rodada;
//    reclamação aberta é reconsultada a cada 6 h; fechada e já respondida não consulta mais.
async function sincronizarResultadoMl({ pool, ml, tgNotify }) {
  const { sugestaoResultadoMl, reputacaoDaRespostaMl, FECHADOS } = require('./provasRegras');
  const { rows: fechadas } = await pool.query(
    `SELECT pv.id, pv.order_id, pv.prejuizo, s.nickname AS loja, r.raw_data->'resolution' AS resolution, r.amount
       FROM devolucao_provas pv JOIN returns r ON r.claim_id = pv.claim_id LEFT JOIN stores s ON s.id = pv.store_id
      WHERE pv.apagado_em IS NULL AND pv.ml_resultado_em IS NULL AND pv.status <> ALL($1::text[])
        AND r.status = 'closed' AND jsonb_typeof(r.raw_data->'resolution') = 'object'
      LIMIT 100`, [FECHADOS]);
  const avisos = [];
  for (const p of fechadas) {
    const sug = sugestaoResultadoMl(p.resolution, { valor: p.prejuizo || p.amount });
    if (!sug) continue;
    await pool.query(`UPDATE devolucao_provas SET ml_resultado = $2, ml_resultado_em = now() WHERE id = $1`, [p.id, JSON.stringify(sug)]);
    await pool.query(`INSERT INTO devolucao_prova_historico (prova_id, tipo, descricao, dados, usuario) VALUES ($1, 'nota', $2, $3, 'sistema')`,
      [p.id, `Reclamação encerrada no ML. Sugestão: ${sug.status_sugerido === 'recuperado' ? 'Recuperado' : 'Prejuízo confirmado'} — ${sug.explicacao}`, JSON.stringify({ resolution: p.resolution })]);
    avisos.push({ ...p, sug });
  }
  if (avisos.length && tgNotify) {
    const linhas = ['🏁 <b>Reclamações encerradas no Mercado Livre — confirme o resultado</b>'];
    for (const a of avisos.slice(0, 15)) linhas.push(`• ${escTg(a.loja || 'loja ?')} · <code>${escTg(a.order_id)}</code> · sugestão: <b>${a.sug.status_sugerido === 'recuperado' ? 'Recuperado ✅' : 'Prejuízo confirmado ❌'}</b>\n   ↳ ${escTg(a.sug.explicacao)}`);
    if (avisos.length > 15) linhas.push(`… e mais ${avisos.length - 15}`);
    linhas.push('Abra a ocorrência em Devoluções → Provas / Recuperação e clique em "Aplicar sugestão".');
    await tgNotify('tg_devolucoes', linhas.join('\n'));
  }

  let reput = 0;
  if (ml) {
    const { rows: rep } = await pool.query(
      `SELECT pv.id, pv.claim_id, COALESCE(pv.store_id, r.store_id) AS store_id, r.status AS claim_status
         FROM devolucao_provas pv JOIN returns r ON r.claim_id = pv.claim_id
        WHERE pv.apagado_em IS NULL AND pv.claim_id IS NOT NULL AND pv.afetou_reputacao IS NULL
          AND (pv.ml_reputacao_em IS NULL OR (r.status = 'opened' AND pv.ml_reputacao_em < now() - interval '6 hours')
               OR (r.status = 'closed' AND pv.ml_reputacao_bruto IS NULL AND pv.ml_reputacao_em < now() - interval '6 hours'))
        ORDER BY pv.ml_reputacao_em NULLS FIRST LIMIT 15`);
    for (const p of rep) {
      let resp = null;
      try { resp = await ml.get(`/post-purchase/v1/claims/${encodeURIComponent(p.claim_id)}/affects-reputation`, p.store_id); }
      catch (e) { console.warn(`[provas-ml] reputação claim ${p.claim_id}:`, e.message); }
      const val = reputacaoDaRespostaMl(resp);
      await pool.query(`UPDATE devolucao_provas SET ml_reputacao_bruto = $2, ml_reputacao_em = now(),
                               afetou_reputacao = COALESCE(afetou_reputacao, $3) WHERE id = $1`, [p.id, resp ? JSON.stringify(resp) : null, val]);
      if (val) {
        reput++;
        await pool.query(`INSERT INTO devolucao_prova_historico (prova_id, tipo, descricao, dados, usuario) VALUES ($1, 'alteracao', $2, $3, 'sistema')`,
          [p.id, `Reputação preenchida pelo Mercado Livre: ${val === 'sim' ? 'afetou' : 'não afetou'}`, JSON.stringify({ afetou_reputacao: [null, val] })]);
      }
    }
  }
  if (avisos.length || reput) console.log(`[provas-ml] ${avisos.length} resultado(s) sugerido(s), ${reput} reputação(ões) preenchida(s)`);
  return { resultados: avisos.length, reputacoes: reput };
}

module.exports = { mensagemSextaProvas, alertaSextaProvas, ehSextaSP, limparVideosProvas, RETENCAO_VIDEO_DIAS,
  garantirOcorrencias, mensagemPrazo, alertaPrazos, sincronizarResultadoMl };
