// Responder pergunta do Mercado Livre — fonte única (antes repetido em routes/api.js e routes/webhookGateway.js).
// Ação pontual explícita do usuário (exceção documentada em architecture.md): chama o ML e marca a pergunta
// como respondida no banco. Lança erro com a mensagem do ML se ele recusar.
const pool = require('./db/pool');

async function responderPergunta(questionId, text, storeId = null) {
  const texto = String(text || '').trim();
  if (!texto) throw Object.assign(new Error('resposta vazia'), { status: 400 });
  if (texto.length > 2000) throw Object.assign(new Error('resposta passa de 2000 caracteres (limite do Mercado Livre)'), { status: 400 });
  if (!storeId) {
    const { rows } = await pool.query(`SELECT store_id FROM questions WHERE ml_id = $1 LIMIT 1`, [questionId]);
    if (!rows.length) throw Object.assign(new Error('pergunta não encontrada'), { status: 404 });
    storeId = rows[0].store_id;
  }
  const ml = require('./mlClient');
  await ml.answerQuestion(questionId, texto, storeId);
  await pool.query(`UPDATE questions SET answer_text = $2, status = 'ANSWERED', updated_at = now() WHERE ml_id = $1`, [questionId, texto]);
  return { ok: true, store_id: storeId };
}

module.exports = { responderPergunta };
