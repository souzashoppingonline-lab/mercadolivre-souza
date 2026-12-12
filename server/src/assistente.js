// Central do Assistente — fase 1 (só leitura). Monta os avisos (cards) a partir do que o sistema JÁ calcula:
// resumo de ontem, estoque que vai acabar, ADS, qualidade de anúncio, extrato bancário e perguntas.
// Nada aqui chama o Mercado Livre nem altera dado: o card leva à tela onde a ação é feita.
// Cada fonte roda isolada — se uma falhar, as outras aparecem e a falha vai em `fontes`.
const crypto = require('crypto');
const pool = require('./db/pool');
const { getResumoDiarioData, getRupturaEstoque } = require('./reports');

const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const assinar = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 16);
const n = (v) => Number(v) || 0;
const brl = (v) => n(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const horasDesde = (d) => (Date.now() - new Date(d).getTime()) / 36e5;

async function cardResumo() {
  const { porLoja } = await getResumoDiarioData();
  const pedidos = porLoja.reduce((s, r) => s + n(r.pedidos), 0), receita = porLoja.reduce((s, r) => s + n(r.receita), 0);
  const { rows: [q] } = await pool.query(`SELECT COUNT(*)::int AS n FROM questions WHERE status = 'UNANSWERED'`);
  const dia = hojeSP();
  return [{
    id: `resumo:${dia}`, tipo: 'resumo', prioridade: 'info', titulo: 'Resumo de ontem',
    texto: pedidos ? `${pedidos} pedidos e ${brl(receita)} em vendas ontem.` : 'Nenhum pedido registrado ontem.',
    numeros: [{ rot: 'pedidos', val: pedidos }, { rot: 'faturamento', val: brl(receita) }, { rot: 'perguntas abertas', val: q.n }],
    itens: porLoja.slice(0, 6).map((r) => ({ nome: r.nickname, det: `${n(r.pedidos)} pedidos · ${brl(r.receita)}` })),
    link: { href: 'periodo.html', rot: 'Ver vendas' }, assinatura: dia,
  }];
}

async function cardEstoque() {
  const { items } = await getRupturaEstoque({ dias: 7 });
  if (!items.length) return [];
  const top = items.slice(0, 8), urgente = items.filter((i) => i.dias_restantes < 3).length;
  return [{
    id: 'estoque:ruptura', tipo: 'estoque', prioridade: urgente ? 'alta' : 'media',
    titulo: `${items.length} anúncio(s) que vendem bem vão acabar em menos de 7 dias`,
    texto: urgente ? `${urgente} acaba(m) em menos de 3 dias no ritmo atual.` : 'Repor antes de perder venda.',
    numeros: [{ rot: 'vão acabar', val: items.length }, { rot: 'menos de 3 dias', val: urgente }, { rot: 'un. sugeridas', val: items.reduce((s, i) => s + n(i.sugestao_compra), 0) }],
    itens: top.map((i) => ({ nome: i.title, det: `${i.loja} · estoque ${i.stock} · ${i.dias_restantes} dia(s) · comprar ~${i.sugestao_compra} un.`, item_id: i.ml_id, nivel: i.dias_restantes < 3 ? 'alta' : 'media' })),
    link: { href: 'reposicao.html', rot: 'Abrir reposição' }, assinatura: assinar(top.map((i) => [i.ml_id, i.dias_restantes])),
  }];
}

async function cardAds() {
  const { carregarAlertas } = require('./adsDados');
  const { alertas } = await carregarAlertas({ storeId: '', hoje: hojeSP() });
  if (!alertas.length) return [];
  const pausar = alertas.filter((a) => a.tipo === 'sem_vendas' || a.tipo === 'margem_negativa');
  const altos = alertas.filter((a) => a.nivel === 'alto').length;
  return [{
    id: 'ads:alertas', tipo: 'ads', prioridade: altos ? 'alta' : 'media', titulo: `${alertas.length} ajuste(s) de ADS para revisar`,
    texto: pausar.length ? `${pausar.length} gastando sem vender ou com prejuízo após ADS (últimos 7 dias fechados).` : 'Campanhas fora das metas nos últimos 7 dias fechados.',
    numeros: [{ rot: 'alertas', val: alertas.length }, { rot: 'urgentes', val: altos }, { rot: 'sem venda / prejuízo', val: pausar.length }],
    itens: alertas.slice(0, 8).map((a) => ({ nome: a.nome, det: `${a.loja || ''} · ${a.texto}`, nivel: a.nivel === 'alto' ? 'alta' : 'media' })),
    link: { href: 'ads-campanha-ml.html', rot: 'Abrir ADS' }, assinatura: assinar(alertas.map((a) => [a.tipo, a.campaign_id || a.item_id])),
  }];
}

// Anúncio que VENDE (vendas 30d > 0) com nota de qualidade baixa (< 50): o que falta é objetivo (fotos, vídeo, atributos…).
async function cardQualidade() {
  const { rows } = await pool.query(`
    SELECT q.item_id, i.title, q.score, q.pictures_count, q.has_video, q.title_length, q.description_word_count,
           COALESCE(array_length(q.missing_required_attrs, 1), 0) AS faltam_attrs, q.sales_30d
      FROM item_seo_score q JOIN items i ON i.ml_id = q.item_id
     WHERE i.status = 'active' AND q.score < 50 AND COALESCE(q.sales_30d, 0) > 0
     ORDER BY q.sales_30d DESC LIMIT 8`);
  if (!rows.length) return [];
  const falta = (r) => [r.pictures_count != null && r.pictures_count < 6 && `${r.pictures_count} foto(s)`, r.has_video === false && 'sem vídeo',
    r.faltam_attrs > 0 && `${r.faltam_attrs} atributo(s) obrigatório(s)`, r.title_length != null && r.title_length < 55 && 'título curto',
    r.description_word_count != null && r.description_word_count < 100 && 'descrição curta'].filter(Boolean);
  return [{
    id: 'qualidade:baixa', tipo: 'qualidade', prioridade: 'media', titulo: `${rows.length} anúncio(s) que vendem estão com qualidade baixa`,
    texto: 'Nota abaixo de 50. Completar o anúncio tende a melhorar posição e conversão.',
    numeros: [{ rot: 'anúncios', val: rows.length }, { rot: 'menor nota', val: Math.round(Math.min(...rows.map((r) => n(r.score)))) }],
    itens: rows.map((r) => ({ nome: r.title, det: `nota ${Math.round(n(r.score))} · ${n(r.sales_30d)} vendas em 30 dias${falta(r).length ? ' · falta: ' + falta(r).join(', ') : ''}`, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}` })),
    link: { href: 'qualidade-anuncio.html', rot: 'Abrir qualidade' }, assinatura: assinar(rows.map((r) => [r.item_id, Math.round(n(r.score))])),
  }];
}

async function cardFinanceiro() {
  const { rows: [m] } = await pool.query(`SELECT mes, alertas, sem_categoria, saldo_final FROM ofx_resumos_mensais WHERE conta_id = 0 ORDER BY mes DESC LIMIT 1`);
  if (!m || !(n(m.alertas) > 0 || n(m.sem_categoria) > 0)) return [];
  return [{
    id: `financeiro:${m.mes}`, tipo: 'financeiro', prioridade: n(m.alertas) ? 'media' : 'info', titulo: `Extrato de ${m.mes.slice(5, 7)}/${m.mes.slice(0, 4)} precisa de atenção`,
    texto: [n(m.alertas) && `${m.alertas} alerta(s) (pagamento em dobro, saldo baixo ou fora do padrão)`, n(m.sem_categoria) && `${m.sem_categoria} lançamento(s) sem categoria`].filter(Boolean).join(' · ') + '.',
    numeros: [{ rot: 'alertas', val: n(m.alertas) }, { rot: 'sem categoria', val: n(m.sem_categoria) }, { rot: 'saldo no fim', val: brl(m.saldo_final) }],
    itens: [], link: { href: 'financeiro-extrato-ofx.html', rot: 'Abrir extrato' }, assinatura: assinar([m.mes, m.alertas, m.sem_categoria]),
  }];
}

async function cardPerguntas() {
  const { rows } = await pool.query(`
    SELECT q.ml_id, q.item_id, q.item_title, q.text, q.date_created, s.nickname AS loja
      FROM questions q LEFT JOIN stores s ON s.id = q.store_id
     WHERE q.status = 'UNANSWERED' ORDER BY q.date_created ASC LIMIT 10`);
  if (!rows.length) return [];
  const { rows: [t] } = await pool.query(`SELECT COUNT(*)::int AS n FROM questions WHERE status = 'UNANSWERED'`);
  const velha = horasDesde(rows[0].date_created);
  return [{
    id: 'perguntas:abertas', tipo: 'perguntas', prioridade: velha > 12 ? 'alta' : 'media', titulo: `${t.n} pergunta(s) sem resposta`,
    texto: `A mais antiga espera há ${velha >= 24 ? Math.floor(velha / 24) + ' dia(s)' : Math.max(1, Math.round(velha)) + ' h'}. Resposta rápida ajuda a converter.`,
    numeros: [{ rot: 'sem resposta', val: t.n }, { rot: 'mais antiga (h)', val: Math.round(velha) }],
    itens: rows.map((r) => ({ question_id: String(r.ml_id), item_id: r.item_id, nome: r.item_title || 'Anúncio', det: `${r.loja || ''} · "${String(r.text || '').slice(0, 140)}"`, nivel: horasDesde(r.date_created) > 12 ? 'alta' : 'media' })),
    link: { href: 'perguntas.html', rot: 'Responder perguntas' }, assinatura: assinar(rows.map((r) => r.ml_id)),
  }];
}

const FONTES = { resumo: cardResumo, perguntas: cardPerguntas, estoque: cardEstoque, ads: cardAds, qualidade: cardQualidade, financeiro: cardFinanceiro };
const ORDEM = { alta: 0, media: 1, info: 2 };

async function montarCards() {
  const fontes = {}, cards = [];
  await Promise.all(Object.entries(FONTES).map(async ([nome, fn]) => {
    const t0 = Date.now();
    try { const c = await fn(); cards.push(...c); fontes[nome] = { ok: true, cards: c.length, ms: Date.now() - t0 }; }
    catch (e) { console.error(`[assistente] fonte ${nome}:`, e.message); fontes[nome] = { ok: false, erro: e.message }; }
  }));
  cards.sort((a, b) => ORDEM[a.prioridade] - ORDEM[b.prioridade] || Object.keys(FONTES).indexOf(a.tipo) - Object.keys(FONTES).indexOf(b.tipo));
  return { gerado_em: new Date().toISOString(), cards, fontes };
}

module.exports = { montarCards, FONTES };
