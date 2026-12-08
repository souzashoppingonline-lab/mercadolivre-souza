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

module.exports = { mensagemSextaProvas, alertaSextaProvas, ehSextaSP, limparVideosProvas, RETENCAO_VIDEO_DIAS };
