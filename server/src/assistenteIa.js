// Central do Assistente — fase 2: rascunhos da IA. Só ESCREVE o rascunho; publicar é outro clique (rotas).
// Regra do usuário: a IA não inventa dados. O que não estiver nos dados vira [confirmar: …] na resposta,
// e o botão de publicar fica bloqueado enquanto houver [confirmar …] no texto.
// Para escrever bem, lê o anúncio no ML (atributos + descrição) — ação pontual explícita (o usuário clicou
// "Escrever com IA"), mesma exceção de answerQuestion; se o ML falhar, segue só com o banco e avisa.
const pool = require('./db/pool');
const llm = require('./ai/llm');

const ATTR_UTEIS = 50;
function resumoAnuncio(item, desc) {
  const attrs = ((item && item.attributes) || []).filter((a) => a && a.name && a.value_name).slice(0, ATTR_UTEIS).map((a) => `${a.name}: ${a.value_name}`);
  const varis = ((item && item.variations) || []).slice(0, 20).map((v) => (v.attribute_combinations || []).map((a) => `${a.name}: ${a.value_name}`).join(', ')).filter(Boolean);
  return {
    atributos: attrs, variacoes: varis,
    descricao: desc && desc.plain_text ? String(desc.plain_text).slice(0, 3500) : null,
    condicao: item && item.condition, garantia: item && item.warranty,
    frete_gratis: item && item.shipping ? !!item.shipping.free_shipping : null, logistica: item && item.shipping ? item.shipping.logistic_type : null,
  };
}
async function lerAnuncioNoMl(itemId, storeId) {
  try {
    const ml = require('./mlClient');
    const [item, desc] = await Promise.all([ml.getItem(itemId, storeId), ml.getItemDescription(itemId, storeId).catch(() => null)]);
    return { ok: true, dados: resumoAnuncio(item, desc), item };
  } catch (e) { console.error('[assistente-ia] ler anúncio', itemId, e.message); return { ok: false, erro: e.message }; }
}

const SYSTEM_RESPOSTA = `Você escreve respostas de vendedor para perguntas de compradores no Mercado Livre, em português do Brasil.
Regras obrigatórias:
- Use SOMENTE os dados do JSON (anúncio, atributos, descrição, estoque, respostas anteriores do mesmo anúncio). Nunca invente medida, material, compatibilidade, prazo, validade ou qualquer fato.
- Se a resposta depende de algo que NÃO está nos dados, escreva no lugar exato o marcador [confirmar: o que precisa confirmar]. Não chute.
- Não prometa prazo de entrega (o Mercado Livre mostra o prazo no anúncio). Não passe telefone, e-mail, link, rede social nem peça contato fora do Mercado Livre (proibido pela plataforma).
- Tom cordial e direto, até 350 caracteres, comece com "Olá!" e termine agradecendo. Pode convidar a comprar sem exagero.
- Se as respostas anteriores do anúncio mostram um jeito de responder, siga o mesmo estilo.
- "correcoes_do_vendedor" mostra o que você escreveu (ia_escreveu) e como o vendedor corrigiu antes de publicar (voce_publicou): copie o tom, o tamanho, a saudação e a despedida dele. Use as correções só como ESTILO — nunca copie fatos de outro anúncio.
Responda APENAS com JSON: {"resposta": "...", "faltou": ["informação que faltou nos dados"], "confianca": "alta|media|baixa", "base": ["de onde tirou cada fato: atributo X, descrição, resposta anterior…"]}`;

async function rascunhoResposta(questionId, usuario) {
  const { rows: [q] } = await pool.query(`SELECT q.ml_id, q.store_id, q.item_id, q.item_title, q.text, q.status, i.title, i.price, i.available_quantity, i.logistic_type
                                            FROM questions q LEFT JOIN items i ON i.ml_id = q.item_id WHERE q.ml_id = $1`, [questionId]);
  if (!q) throw Object.assign(new Error('pergunta não encontrada'), { status: 404 });
  if (q.status !== 'UNANSWERED') throw Object.assign(new Error('essa pergunta já foi respondida'), { status: 409 });
  // Aprende com você (fase 3): as últimas respostas que você EDITOU antes de publicar viram exemplo do seu jeito.
  const [{ rows: anteriores }, ml, { rows: correcoes }] = await Promise.all([
    pool.query(`SELECT text AS pergunta, answer_text AS resposta FROM questions WHERE item_id = $1 AND status = 'ANSWERED' AND answer_text IS NOT NULL ORDER BY date_created DESC LIMIT 8`, [q.item_id]),
    q.item_id ? lerAnuncioNoMl(q.item_id, q.store_id) : Promise.resolve({ ok: false, erro: 'pergunta sem anúncio' }),
    pool.query(`SELECT texto AS ia_escreveu, texto_final AS voce_publicou FROM assistente_rascunhos
                 WHERE tipo = 'resposta' AND status = 'publicado' AND texto_final IS NOT NULL AND texto_final <> texto
                 ORDER BY decidido_em DESC LIMIT 6`),
  ]);
  const base = {
    pergunta: q.text,
    anuncio: { titulo: q.title || q.item_title, preco: q.price != null ? Number(q.price) : null, estoque: q.available_quantity, logistica: q.logistic_type, ...(ml.ok ? ml.dados : {}) },
    respostas_anteriores_do_anuncio: anteriores,
    correcoes_do_vendedor: correcoes,
  };
  const r = await llm.completeJson({ system: SYSTEM_RESPOSTA, user: JSON.stringify(base), maxTokens: 900, feature: 'assistente_resposta' });
  const resposta = String(r.resposta || '').trim();
  if (!resposta) throw new Error('A IA não devolveu resposta.');
  const extra = { faltou: r.faltou || [], confianca: r.confianca || null, base: r.base || [], leu_anuncio_no_ml: ml.ok, erro_ml: ml.ok ? null : ml.erro, aprendeu_com: correcoes.length, pergunta: q.text, anuncio: base.anuncio.titulo, item_id: q.item_id };
  const { rows: [row] } = await pool.query(`INSERT INTO assistente_rascunhos (tipo, ref, texto, extra, modelo, criado_por) VALUES ('resposta', $1, $2, $3, $4, $5) RETURNING *`,
    [String(questionId), resposta, JSON.stringify(extra), llm.DEFAULT_MODEL, usuario]);
  return row;
}

const SYSTEM_TITULO = `Você melhora títulos de anúncios do Mercado Livre, em português do Brasil.
Regras obrigatórias:
- Use SOMENTE palavras e fatos do JSON (título atual, marca, atributos, variações, descrição, categoria). Nunca invente característica, medida, quantidade, compatibilidade ou marca.
- Máximo de 60 caracteres. Ordem recomendada: produto + marca/modelo + característica principal + diferencial (quantidade, tamanho, cor…), sem repetir palavra.
- Proibido: palavras promocionais ("promoção", "oferta", "frete grátis", "barato", "melhor"), símbolos, CAIXA ALTA, emojis, nome de outra marca.
- Se o título atual já está bom, diga isso e devolva o mesmo título.
- Não afirme nada sobre volume de busca (você não tem esse dado).
Responda APENAS com JSON: {"titulo": "...", "porque": ["motivo 1, citando o dado usado", "..."], "manter_atual": true|false}`;

async function rascunhoTitulo(itemId, usuario) {
  const { rows: [it] } = await pool.query(`SELECT i.ml_id, i.store_id, i.title, i.category_id, q.score, q.brand, q.title_length, q.sales_30d, q.visits_30d
                                             FROM items i LEFT JOIN item_seo_score q ON q.item_id = i.ml_id WHERE i.ml_id = $1`, [itemId]);
  if (!it) throw Object.assign(new Error('anúncio não encontrado'), { status: 404 });
  const ml = await lerAnuncioNoMl(itemId, it.store_id);
  const base = { titulo_atual: it.title, marca: it.brand, categoria: it.category_id, nota_qualidade: it.score != null ? Number(it.score) : null,
    vendas_30d: it.sales_30d, visitas_30d: it.visits_30d, ...(ml.ok ? { atributos: ml.dados.atributos, variacoes: ml.dados.variacoes, descricao: ml.dados.descricao ? ml.dados.descricao.slice(0, 1500) : null } : {}) };
  const r = await llm.completeJson({ system: SYSTEM_TITULO, user: JSON.stringify(base), maxTokens: 700, feature: 'assistente_titulo' });
  let titulo = String(r.titulo || '').replace(/\s+/g, ' ').trim();
  if (!titulo) throw new Error('A IA não devolveu título.');
  const cortado = titulo.length > 60; if (cortado) titulo = titulo.slice(0, 60).replace(/\s+\S*$/, '').trim();
  const extra = { titulo_atual: it.title, porque: r.porque || [], manter_atual: !!r.manter_atual, cortado, leu_anuncio_no_ml: ml.ok, erro_ml: ml.ok ? null : ml.erro,
    permalink: ml.ok && ml.item ? ml.item.permalink : null, nota: base.nota_qualidade, item_id: itemId };
  const { rows: [row] } = await pool.query(`INSERT INTO assistente_rascunhos (tipo, ref, texto, extra, modelo, criado_por) VALUES ('titulo', $1, $2, $3, $4, $5) RETURNING *`,
    [itemId, titulo, JSON.stringify(extra), llm.DEFAULT_MODEL, usuario]);
  return row;
}

module.exports = { rascunhoResposta, rascunhoTitulo, resumoAnuncio };
