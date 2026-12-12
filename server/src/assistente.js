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

// ── Fase 3 (v162): movimento de vendas, conversão, promoção, catálogo e pedido ao fornecedor ──
// Limites de conversão = os do Analista Ecom (fonte única): boa ≥ 5%, ruim < 1%, tráfego relevante ≥ 100 visitas/30d.
const { CONVERSAO_BOA, CONVERSAO_RUIM, VISITAS_30D_RELEVANTES } = require('./analistaEcom');
const pct = (v) => `${(n(v) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const dataBR = (d) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');

// Vendas por anúncio em 3 janelas: últimos 7 dias, 8–37 dias atrás (30 dias antes) e 38–120 dias atrás.
const SQL_JANELAS = `
  WITH v AS (
    SELECT o.item_id,
           SUM(o.quantity) FILTER (WHERE o.date_created >= now() - interval '7 days')                                              AS u7,
           SUM(o.quantity) FILTER (WHERE o.date_created <  now() - interval '7 days'  AND o.date_created >= now() - interval '37 days')  AS u30a,
           SUM(o.quantity) FILTER (WHERE o.date_created <  now() - interval '37 days' AND o.date_created >= now() - interval '120 days') AS u90a,
           MAX(o.date_created) AS ultima
      FROM vw_ml_orders o
     WHERE o.status <> 'cancelled' AND o.item_id IS NOT NULL AND o.date_created >= now() - interval '120 days'
     GROUP BY o.item_id)
  SELECT v.*, i.title, i.available_quantity, i.price, COALESCE(s.nickname, '—') AS loja
    FROM v JOIN vw_ml_items i ON i.ml_id = v.item_id LEFT JOIN vw_ml_stores s ON s.id = i.store_id
   WHERE i.status = 'active'`;

async function cardsMovimento() {
  const { rows } = await pool.query(SQL_JANELAS);
  const cards = [];
  // Parou de vender: vendia ≥ 1 por semana (≥ 4 em 30 dias) e zerou nos últimos 7 dias, COM estoque (sem estoque é ruptura).
  const parou = rows.filter((r) => n(r.u30a) >= 4 && !n(r.u7) && n(r.available_quantity) > 0).sort((a, b) => n(b.u30a) - n(a.u30a));
  if (parou.length) {
    cards.push({
      id: 'vendas:parou', tipo: 'movimento', prioridade: parou.some((r) => n(r.u30a) >= 10) ? 'alta' : 'media',
      titulo: `${parou.length} anúncio(s) pararam de vender`, texto: 'Vendiam toda semana nos 30 dias anteriores e não venderam nada nos últimos 7 dias — com estoque.',
      numeros: [{ rot: 'pararam', val: parou.length }, { rot: 'un. que vendiam em 30 dias', val: parou.reduce((s, r) => s + n(r.u30a), 0) }],
      itens: parou.slice(0, 10).map((r) => ({ nome: r.title, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`, nivel: n(r.u30a) >= 10 ? 'alta' : 'media',
        det: `${r.loja} · ${n(r.u30a)} un. nos 30 dias antes · 0 nos últimos 7 · última venda ${dataBR(r.ultima)} · estoque ${r.available_quantity}` })),
      link: { href: 'rankeamento.html', rot: 'Abrir rankeamento' }, assinatura: assinar(parou.slice(0, 10).map((r) => r.item_id)),
    });
  }
  // Voltou a vender: vendeu nos últimos 7 dias, nada nos 30 anteriores, mas já tinha vendido antes (38–120 dias).
  const voltou = rows.filter((r) => n(r.u7) > 0 && !n(r.u30a) && n(r.u90a) > 0).sort((a, b) => n(b.u7) - n(a.u7));
  if (voltou.length) {
    cards.push({
      id: 'vendas:voltou', tipo: 'movimento', prioridade: 'info', titulo: `${voltou.length} anúncio(s) voltaram a vender`,
      texto: 'Venderam nos últimos 7 dias depois de 30 dias parados. Bom momento para conferir estoque e preço.',
      numeros: [{ rot: 'voltaram', val: voltou.length }, { rot: 'un. em 7 dias', val: voltou.reduce((s, r) => s + n(r.u7), 0) }],
      itens: voltou.slice(0, 10).map((r) => ({ nome: r.title, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`,
        det: `${r.loja} · ${n(r.u7)} un. em 7 dias · estava parado há 30+ dias · estoque ${r.available_quantity}` })),
      link: { href: 'rankeamento.html', rot: 'Abrir rankeamento' }, assinatura: assinar(voltou.slice(0, 10).map((r) => r.item_id)),
    });
  }
  return cards;
}

// O que melhorar num anúncio — só fatos que o sistema tem (qualidade, promoção, catálogo).
function sugestoes(r) {
  return [r.em_promo === false && 'sem promoção', r.perde_catalogo && `preço para ganhar o catálogo ${brl(r.price_to_win)} (você: ${brl(r.current_price)})`,
    r.pictures_count != null && r.pictures_count < 6 && `só ${r.pictures_count} foto(s)`, r.has_video === false && 'sem vídeo',
    n(r.faltam_attrs) > 0 && `${r.faltam_attrs} atributo(s) obrigatório(s) faltando`, r.title_length != null && r.title_length < 55 && 'título curto',
    r.description_word_count != null && r.description_word_count < 100 && 'descrição curta'].filter(Boolean);
}
const SQL_CONVERSAO = `
  SELECT q.item_id, i.title, COALESCE(s.nickname, '—') AS loja, q.visits_30d, q.sales_30d, q.conversion_rate, q.pictures_count, q.has_video, q.title_length,
         q.description_word_count, COALESCE(array_length(q.missing_required_attrs, 1), 0) AS faltam_attrs, pm.em_promo,
         cc.current_price, cc.price_to_win, (cc.item_id IS NOT NULL AND cc.winner_item_id IS DISTINCT FROM cc.item_id) AS perde_catalogo
    FROM item_seo_score q JOIN items i ON i.ml_id = q.item_id LEFT JOIN stores s ON s.id = i.store_id
    LEFT JOIN promo_monitor pm ON pm.item_id = q.item_id LEFT JOIN catalog_competition cc ON cc.item_id = q.item_id
   WHERE i.status = 'active' AND q.visits_30d >= $1`;

async function cardsConversao() {
  const { rows } = await pool.query(SQL_CONVERSAO, [VISITAS_30D_RELEVANTES]);
  const cards = [], conv = (r) => (r.conversion_rate != null ? n(r.conversion_rate) : (n(r.visits_30d) ? n(r.sales_30d) / n(r.visits_30d) : 0));
  // Muita visita e pouca venda: ≥ 100 visitas em 30 dias e conversão < 1%, com sugestão de melhoria.
  const ruins = rows.filter((r) => conv(r) < CONVERSAO_RUIM).sort((a, b) => n(b.visits_30d) - n(a.visits_30d));
  if (ruins.length) {
    cards.push({
      id: 'conversao:baixa', tipo: 'conversao', prioridade: 'media', titulo: `${ruins.length} anúncio(s) com muita visita e pouca venda`,
      texto: `${VISITAS_30D_RELEVANTES}+ visitas em 30 dias e conversão abaixo de ${pct(CONVERSAO_RUIM)}. A visita já chega — falta convencer (preço, fotos, promoção, catálogo).`,
      numeros: [{ rot: 'anúncios', val: ruins.length }, { rot: 'visitas sem venda (30d)', val: ruins.reduce((s, r) => s + Math.max(0, n(r.visits_30d) - n(r.sales_30d)), 0) }],
      itens: ruins.slice(0, 10).map((r) => { const sg = sugestoes(r); return { nome: r.title, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`, nivel: 'media',
        det: `${r.loja} · ${n(r.visits_30d)} visitas · ${n(r.sales_30d)} vendas · conversão ${pct(conv(r))}${sg.length ? ' · melhorar: ' + sg.join(', ') : ''}` }; }),
      link: { href: 'analista-ecom.html', rot: 'Abrir Analista Ecom' }, assinatura: assinar(ruins.slice(0, 10).map((r) => r.item_id)),
    });
  }
  // Análise de conversão: quem converte bem (≥ 5%) × quem não converte (< 1%) — para comparar o que os bons têm.
  const bons = rows.filter((r) => conv(r) >= CONVERSAO_BOA).sort((a, b) => conv(b) - conv(a));
  if (rows.length && (bons.length || ruins.length)) {
    const media = rows.reduce((s, r) => s + n(r.sales_30d), 0) / Math.max(1, rows.reduce((s, r) => s + n(r.visits_30d), 0));
    cards.push({
      id: 'conversao:analise', tipo: 'conversao', prioridade: 'info', titulo: 'Análise de conversão dos anúncios (30 dias)',
      texto: `Entre ${rows.length} anúncios com ${VISITAS_30D_RELEVANTES}+ visitas: ${bons.length} convertem bem (≥ ${pct(CONVERSAO_BOA)}), ${ruins.length} quase não convertem (< ${pct(CONVERSAO_RUIM)}). Média geral ${pct(media)}.`,
      numeros: [{ rot: 'convertem bem', val: bons.length }, { rot: 'não convertem', val: ruins.length }, { rot: 'conversão média', val: pct(media) }],
      itens: [...bons.slice(0, 5).map((r) => ({ nome: `✅ ${r.title}`, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`,
        det: `${r.loja} · conversão ${pct(conv(r))} · ${n(r.visits_30d)} visitas · ${n(r.sales_30d)} vendas${r.em_promo ? ' · em promoção' : ''}${r.has_video ? ' · tem vídeo' : ''}` })),
      ...ruins.slice(0, 5).map((r) => ({ nome: `❌ ${r.title}`, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`, nivel: 'media',
        det: `${r.loja} · conversão ${pct(conv(r))} · ${n(r.visits_30d)} visitas · ${n(r.sales_30d)} vendas` }))],
      link: { href: 'analista-ecom.html', rot: 'Abrir Analista Ecom' }, assinatura: assinar([bons.length, ruins.length, ...bons.slice(0, 5).map((r) => r.item_id)]),
    });
  }
  return cards;
}

// Anúncio que vende e está sem promoção (Monitor de Promoções, conferido a cada 30 min) — primeiro os que saíram há pouco.
async function cardPromocao() {
  const { rows } = await pool.query(`
    WITH v AS (SELECT item_id, SUM(quantity) AS u30 FROM vw_ml_orders WHERE status <> 'cancelled' AND date_created >= now() - interval '30 days' GROUP BY item_id)
    SELECT pm.item_id, i.title, COALESCE(s.nickname, '—') AS loja, pm.preco_atual, pm.ultimo_preco_promo, pm.saiu_em, v.u30
      FROM promo_monitor pm JOIN v ON v.item_id = pm.item_id JOIN items i ON i.ml_id = pm.item_id LEFT JOIN stores s ON s.id = i.store_id
     WHERE pm.em_promo = false AND i.status = 'active'
     ORDER BY (pm.saiu_em >= now() - interval '7 days') DESC NULLS LAST, v.u30 DESC LIMIT 60`);
  if (!rows.length) return [];
  const saiu = rows.filter((r) => r.saiu_em && Date.now() - new Date(r.saiu_em).getTime() < 7 * 864e5);
  return [{
    id: 'promocao:sem', tipo: 'promocao', prioridade: saiu.length ? 'media' : 'info', titulo: `${rows.length} anúncio(s) que vendem estão sem promoção`,
    texto: saiu.length ? `${saiu.length} saíram de promoção nos últimos 7 dias — confira se foi de propósito.` : 'Avalie entrar numa campanha do Mercado Livre para ganhar destaque.',
    numeros: [{ rot: 'sem promoção', val: rows.length }, { rot: 'saíram em 7 dias', val: saiu.length }],
    itens: rows.slice(0, 10).map((r) => ({ nome: r.title, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`, nivel: saiu.includes(r) ? 'media' : '',
      det: `${r.loja} · ${n(r.u30)} un. em 30 dias · preço ${brl(r.preco_atual)}${r.saiu_em ? ` · saiu da promoção em ${dataBR(r.saiu_em)}${r.ultimo_preco_promo ? ` (estava ${brl(r.ultimo_preco_promo)})` : ''}` : ''}` })),
    link: { href: 'promocoes.html', rot: 'Abrir promoções' }, assinatura: assinar(saiu.map((r) => r.item_id).concat(rows.length)),
  }];
}

// Perdeu o catálogo: anúncio de catálogo em que o vencedor é outro (monitor de buy-box, 1×/dia às 04:50).
async function cardCatalogo() {
  const { rows } = await pool.query(`
    SELECT cc.item_id, i.title, COALESCE(s.nickname, '—') AS loja, cc.current_price, cc.price_to_win, cc.winner_price, cc.boosts_missing, cc.calculated_at, q.sales_30d,
           (SELECT MAX(h.captured_at) FROM catalog_competition_history h WHERE h.item_id = cc.item_id AND h.status IS DISTINCT FROM cc.status) AS mudou_em
      FROM catalog_competition cc JOIN items i ON i.ml_id = cc.item_id LEFT JOIN stores s ON s.id = i.store_id LEFT JOIN item_seo_score q ON q.item_id = cc.item_id
     WHERE i.status = 'active' AND cc.winner_item_id IS NOT NULL AND cc.winner_item_id <> cc.item_id
     ORDER BY COALESCE(q.sales_30d, 0) DESC LIMIT 30`);
  if (!rows.length) return [];
  const BOOST = { fulfillment: 'Full', free_shipping: 'frete grátis', free_installments: 'parcelamento sem juros', same_day_shipping: 'entrega no dia' };
  return [{
    id: 'catalogo:perdendo', tipo: 'catalogo', prioridade: rows.some((r) => n(r.sales_30d) > 0) ? 'alta' : 'media', titulo: `${rows.length} anúncio(s) fora do 1º lugar do catálogo`,
    texto: 'Outro vendedor está ganhando a compra. Abaixo, o preço para ganhar e o que falta (dados do monitor de catálogo, conferido 1× por dia).',
    numeros: [{ rot: 'perdendo', val: rows.length }, { rot: 'que vendiam (30d)', val: rows.filter((r) => n(r.sales_30d) > 0).length }],
    itens: rows.slice(0, 10).map((r) => ({ nome: r.title, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`, nivel: n(r.sales_30d) > 0 ? 'alta' : 'media',
      det: `${r.loja} · você ${brl(r.current_price)}${r.price_to_win ? ` · para ganhar ${brl(r.price_to_win)} (${brl(n(r.price_to_win) - n(r.current_price))})` : ''}${r.winner_price ? ` · vencedor ${brl(r.winner_price)}` : ''}${(r.boosts_missing || []).length ? ' · falta: ' + r.boosts_missing.map((b) => BOOST[b] || b).join(', ') : ''} · ${n(r.sales_30d)} vendas em 30d` })),
    link: { href: 'qualidade-anuncio.html', rot: 'Abrir qualidade / catálogo' }, assinatura: assinar(rows.map((r) => [r.item_id, n(r.price_to_win)])),
  }];
}

// Pedido ao fornecedor: itens da ruptura agrupados pelo fornecedor ligado (fornecedor_itens). O e-mail é montado aqui
// (texto fixo, sem IA); a tela abre no seu e-mail ou copia — o sistema não envia sozinho.
async function cardsFornecedor() {
  const { items } = await getRupturaEstoque({ dias: 10 });
  if (!items.length) return [];
  const ids = items.map((i) => i.ml_id);
  const [{ rows: liga }, { rows: custo }, { rows: jaPedidos }] = await Promise.all([
    pool.query(`SELECT fi.item_id, fi.ordem, f.id, f.nome, f.email, f.contato, f.telefone, f.prazo_dias FROM fornecedor_itens fi JOIN fornecedores f ON f.id = fi.fornecedor_id WHERE fi.item_id = ANY($1)`, [ids]),
    pool.query(`SELECT ml_id, cost FROM items WHERE ml_id = ANY($1)`, [ids]),
    // fase 4: produto que já está num pedido em aberto não entra de novo no pedido sugerido
    pool.query(`SELECT DISTINCT x->>'item_id' AS item_id FROM pedidos_compra p, jsonb_array_elements(p.itens) x WHERE p.status IN ('enviado', 'confirmado', 'chegou') AND x->>'item_id' = ANY($1)`, [ids]),
  ]);
  const pedido = new Set(jaPedidos.map((r) => r.item_id));
  const forn = new Map(liga.filter((r) => r.ordem === 1).map((r) => [r.item_id, r])), alt = new Map(liga.filter((r) => r.ordem === 2).map((r) => [r.item_id, r])), cst = new Map(custo.map((r) => [r.ml_id, n(r.cost)]));
  const grupos = new Map(), sem = [];
  for (const it of items) {
    if (!(n(it.sugestao_compra) > 0) || pedido.has(it.ml_id)) continue;
    const f = forn.get(it.ml_id);
    if (!f) { sem.push(it); continue; }
    if (!grupos.has(f.id)) grupos.set(f.id, { f, itens: [] });
    grupos.get(f.id).itens.push(it);
  }
  const cards = [];
  for (const { f, itens } of grupos.values()) {
    const total = itens.reduce((s, it) => s + n(it.sugestao_compra) * (cst.get(it.ml_id) || 0), 0);
    const linhas = itens.map((it) => `- ${it.sugestao_compra} un. — ${it.title} (${it.ml_id})${cst.get(it.ml_id) ? ` — último custo ${brl(cst.get(it.ml_id))}` : ''}`);
    const corpo = `Bom dia${f.contato ? ', ' + f.contato : ''}.\n\nGostaria de fazer o seguinte pedido:\n\n${linhas.join('\n')}\n\nPode confirmar disponibilidade, preço e quando consegue faturar?\n\nObrigado.`;
    cards.push({
      id: `fornecedor:${f.id}`, tipo: 'fornecedor', prioridade: itens.some((it) => it.dias_restantes < 3) ? 'alta' : 'media',
      titulo: `Pedido para ${f.nome}: ${itens.length} produto(s) acabando`, texto: `${itens.reduce((s, it) => s + n(it.sugestao_compra), 0)} un. sugeridas${total ? ` · ~${brl(total)} pelo último custo` : ''}${f.prazo_dias ? ` · prazo de entrega ${f.prazo_dias} dia(s)` : ''}.`,
      numeros: [{ rot: 'produtos', val: itens.length }, { rot: 'un. sugeridas', val: itens.reduce((s, it) => s + n(it.sugestao_compra), 0) }, ...(total ? [{ rot: 'valor estimado', val: brl(total) }] : [])],
      itens: itens.map((it) => { const a2 = alt.get(it.ml_id);
        return { nome: it.title, item_id: it.ml_id, nivel: it.dias_restantes < 3 ? 'alta' : 'media', segundo_fornecedor: a2 ? a2.id : null, fornecedor_principal: f.id,
          alternativo: a2 ? { nome: a2.nome, telefone: a2.telefone || null, email: a2.email || null } : null,
          det: `${it.loja} · estoque ${it.stock} · ${it.dias_restantes} dia(s) · pedir ${it.sugestao_compra} un.` }; }),
      pedido: { telefone: f.telefone || '', fornecedor_id: f.id, fornecedor_nome: f.nome, itens: itens.map((it) => ({ item_id: it.ml_id, titulo: it.title, qtd: it.sugestao_compra })), email: f.email || '', assunto: `Pedido — ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, corpo },
      link: { href: 'reposicao.html', rot: 'Abrir reposição' }, assinatura: assinar(itens.map((it) => [it.ml_id, it.sugestao_compra])),
    });
  }
  if (sem.length) {
    cards.push({
      id: 'fornecedor:sem', tipo: 'fornecedor', prioridade: 'info', titulo: `${sem.length} produto(s) acabando sem fornecedor ligado`,
      texto: 'Ligue cada produto ao fornecedor (uma vez só) para o assistente montar o pedido por e-mail.',
      numeros: [{ rot: 'sem fornecedor', val: sem.length }],
      itens: sem.slice(0, 15).map((it) => ({ nome: it.title, item_id: it.ml_id, ligar_fornecedor: true, segundo_fornecedor: alt.has(it.ml_id) ? alt.get(it.ml_id).id : null, det: `${it.loja} · ${it.dias_restantes} dia(s) · pedir ${it.sugestao_compra} un.` })),
      link: null, assinatura: assinar(sem.map((it) => it.ml_id)),
    });
  }
  return cards;
}

// ── Fase 4: pedidos de compra em andamento e "funcionou?" ──
const ST_PED = { enviado: '📤 enviado', confirmado: '✅ confirmado', chegou: '📦 chegou' };
async function cardsPedidos() {
  const { rows } = await pool.query(`SELECT *, to_char(prazo_previsto, 'YYYY-MM-DD') AS prazo_txt FROM pedidos_compra WHERE status IN ('enviado', 'confirmado', 'chegou') ORDER BY enviado_em`);
  if (!rows.length) return [];
  const ids = [...new Set(rows.flatMap((p) => (p.itens || []).map((x) => x.item_id)))];
  const [{ rows: est }, rup] = await Promise.all([
    pool.query(`SELECT ml_id, available_quantity FROM items WHERE ml_id = ANY($1)`, [ids]),
    getRupturaEstoque({ dias: 60, minVendaDia: 0 }),
  ]);
  const estoque = new Map(est.map((r) => [r.ml_id, r.available_quantity])), dias = new Map(rup.items.map((r) => [r.ml_id, r.dias_restantes]));
  const hoje = hojeSP();
  return rows.map((p) => {
    const prazo = p.prazo_txt, prazoBR = prazo ? prazo.split('-').reverse().join('/') : null;   // data pura (sem fuso)
    const atrasado = !!prazo && p.status !== 'chegou' && prazo < hoje;
    const diasAteChegar = prazo ? Math.round((Date.parse(prazo + 'T12:00:00Z') - Date.parse(hoje + 'T12:00:00Z')) / 864e5) : null;
    const prev = !!prazo;
    // "vai acabar antes de chegar": dias de estoque (ritmo atual) < dias até a previsão
    const acaba = (p.itens || []).filter((x) => diasAteChegar != null && p.status !== 'chegou' && dias.has(x.item_id) && dias.get(x.item_id) < diasAteChegar);
    // estoque entrou: todo item subiu pelo menos metade da quantidade pedida desde o pedido
    const entrou = (p.itens || []).length && (p.itens || []).every((x) => x.estoque_no_pedido != null && n(estoque.get(x.item_id)) >= n(x.estoque_no_pedido) + Math.ceil(n(x.qtd) / 2));
    const alertas = [atrasado && `⏰ previsão era ${prazoBR} e ainda não chegou`, acaba.length && `🔥 ${acaba.length} produto(s) acabam antes da mercadoria chegar`,
      entrou && '✅ o estoque já subiu — pode concluir'].filter(Boolean);
    return {
      id: `pedido:${p.id}`, tipo: 'pedidos', prioridade: atrasado || acaba.length ? 'alta' : entrou ? 'media' : 'info',
      titulo: `Pedido #${p.id} — ${p.fornecedor_nome || 'fornecedor'} · ${ST_PED[p.status]}`,
      texto: `Enviado em ${dataBR(p.enviado_em)} (${p.via === 'sistema' ? 'pelo sistema' : 'do seu e-mail'})${prev ? ` · previsão ${prazoBR}${diasAteChegar != null && p.status !== 'chegou' ? ` (${diasAteChegar >= 0 ? 'faltam ' + diasAteChegar : Math.abs(diasAteChegar) + ' dia(s) de atraso'})` : ''}` : ' · sem previsão'}.${alertas.length ? ' ' + alertas.join(' · ') : ''}`,
      numeros: [{ rot: 'produtos', val: (p.itens || []).length }, { rot: 'unidades', val: (p.itens || []).reduce((s, x) => s + n(x.qtd), 0) }],
      itens: (p.itens || []).map((x) => ({ nome: x.titulo || x.item_id, item_id: x.item_id, nivel: acaba.includes(x) ? 'alta' : '',
        det: `pedido ${x.qtd} un. · estoque no pedido ${x.estoque_no_pedido ?? '—'} → agora ${estoque.has(x.item_id) ? estoque.get(x.item_id) : '—'}${dias.has(x.item_id) ? ` · dura ~${dias.get(x.item_id)} dia(s)` : ''}` })),
      pedido_compra: { id: p.id, status: p.status, prazo_previsto: prazo, entrou: !!entrou },
      link: null, assinatura: assinar([p.status, prazo, alertas]),
    };
  });
}

async function cardResultado() {
  const { veredito } = require('./assistenteResultado');
  const { rows } = await pool.query(`SELECT id, tipo, acao, item_id, item_titulo, feito_em, antes, depois FROM assistente_acompanhamentos
                                       WHERE medido_em >= now() - interval '14 days' ORDER BY medido_em DESC LIMIT 40`);
  if (!rows.length) return [];
  const lista = rows.map((r) => ({ ...r, ...veredito(r) }));
  const m = lista.filter((r) => r.resultado === 'melhorou').length, pi = lista.filter((r) => r.resultado === 'piorou').length;
  const ROT = { melhorou: '📈 melhorou', piorou: '📉 piorou', igual: '➖ igual' };
  return [{
    id: 'resultado:recente', tipo: 'resultado', prioridade: 'info', titulo: `Funcionou? ${lista.length} ação(ões) medidas: ${m} melhoraram, ${pi} pioraram`,
    texto: '7 dias antes × 7 dias depois de você marcar "Feito". Mostra o que mudou — não prova a causa (estação, concorrência e ADS também mexem).',
    numeros: [{ rot: 'melhoraram', val: m }, { rot: 'pioraram', val: pi }, { rot: 'iguais', val: lista.length - m - pi }],
    itens: lista.slice(0, 12).map((r) => { const b = r.antes || {}, d = r.depois || {};
      return { nome: `${ROT[r.resultado]} · ${r.item_titulo || r.item_id}`, item_id: r.item_id, link: `anuncio-raio-x.html?item=${encodeURIComponent(r.item_id)}`, nivel: r.resultado === 'piorou' ? 'media' : '',
        det: `${r.acao || r.tipo} · feito em ${dataBR(r.feito_em)} · vendas ${n(b.un)} → ${n(d.un)}${b.conversao != null && d.conversao != null ? ` · conversão ${b.conversao}% → ${d.conversao}%` : ''} · faturamento ${brl(b.fat)} → ${brl(d.fat)}` }; }),
    link: null, assinatura: assinar(lista.map((r) => r.id)),
  }];
}

// Produtividade da embalagem (dia pela regra: segunda/domingo → sábado; senão ontem).
const hMin = (m) => { m = Math.round(Number(m) || 0); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') + 'min' : ''}`; };
async function cardEmbalagem() {
  const a = await require('./embalagemProdutividade').analisar();
  const e = a.equipe; if (!e.pedidos) return [];
  const d = a.dia.split('-').reverse().join('/');
  return [{
    id: `embalagem:${a.dia}`, tipo: 'embalagem', prioridade: a.tendencia && a.tendencia.direcao === 'piorando' ? 'media' : 'info',
    titulo: `Embalagem em ${d}: ${e.pedidos} pedido(s), ${e.tempo_medio_min != null ? String(e.tempo_medio_min).replace('.', ',') + ' min por pedido' : 'sem tempo gravado'}`,
    texto: `${e.pedidos_por_hora_pessoa != null ? `Ritmo real de ${String(e.pedidos_por_hora_pessoa).replace('.', ',')} pedidos/hora por pessoa (~${e.capacidade_operacional_8h_pessoa} em 8 h). ` : ''}${e.capacidade_teorica_8h != null ? `Teto teórico ${e.capacidade_teorica_8h} em 8 h (só tempo de embalar). ` : ''}${a.tendencia ? `Tendência: ${a.tendencia.direcao}.` : ''}`,
    numeros: [{ rot: 'pedidos', val: e.pedidos }, { rot: 'min por pedido', val: e.tempo_medio_min != null ? String(e.tempo_medio_min).replace('.', ',') : '—' },
      { rot: 'pedidos/hora (pessoa)', val: e.pedidos_por_hora_pessoa != null ? String(e.pedidos_por_hora_pessoa).replace('.', ',') : '—' }, { rot: 'em 8 h (real)', val: e.capacidade_operacional_8h_pessoa ?? '—' }],
    itens: a.embaladores.map((p) => ({ nome: p.quem, det: `${p.pedidos} pedido(s) · ${p.tempo_medio_min != null ? String(p.tempo_medio_min).replace('.', ',') + ' min/pedido' : 'sem tempo'} · ${p.pedidos_por_hora != null ? String(p.pedidos_por_hora).replace('.', ',') + ' pedidos/hora' : 'pouco tempo para medir ritmo'} · ${hMin(p.ativo_min)} trabalhando${p.pausas ? ` · ${p.pausas} pausa(s) (${hMin(p.pausas_min)})` : ''}` })),
    analise_embalagem: true, link: { href: 'embalagem.html', rot: 'Abrir Embalagem' }, assinatura: a.dia,
  }];
}

// Fila de hoje × capacidade (aparece enquanto houver pedido faltando bipar).
async function cardFila() {
  const f = await require('./embalagemProdutividade').fila();
  if (!f.pendentes) return [];
  return [{
    id: `fila:${f.hoje}`, tipo: 'embalagem', prioridade: f.alerta || f.vencidos ? 'alta' : 'media',
    titulo: `Faltam ${f.pendentes} pedido(s) para bipar hoje${f.termina_as ? ` — com ${f.pessoas} pessoa(s) termina ~${f.termina_as}` : ''}`,
    texto: f.alerta || (f.ritmo_pessoa_hora ? `Ritmo de ${String(f.ritmo_pessoa_hora).replace('.', ',')} pedidos/hora por pessoa (${f.ritmo_de}).` : 'Sem ritmo medido para estimar o término.'),
    numeros: [{ rot: 'faltam bipar', val: f.pendentes }, { rot: 'embalando agora', val: f.embalando_agora }, { rot: 'termina (estimado)', val: f.termina_as || '—' }, ...(f.vencidos ? [{ rot: 'corte vencido', val: f.vencidos }] : [])],
    itens: [...f.projecao.map((p) => ({ nome: `${p.pessoas} pessoa(s)`, det: p.termina_as ? `termina ~${p.termina_as} (${String(p.horas).replace('.', ',')} h de trabalho)` : 'sem ritmo' })),
      ...f.por_corte.map((c) => ({ nome: `Corte ${c.horario}`, nivel: c.da_tempo === false ? 'alta' : '', det: `${c.pedidos_ate} pedido(s) até lá · ${c.da_tempo == null ? '—' : c.da_tempo ? `dá tempo com ${f.pessoas}` : `não dá com ${f.pessoas} — precisa de ${c.pessoas_necessarias}`}` }))],
    fila_embalagem: true, link: { href: 'embalagem.html', rot: 'Abrir Embalagem' }, assinatura: assinar([f.pendentes, f.alerta]),
  }];
}

const FONTES = { resumo: cardResumo, fila: cardFila, embalagem: cardEmbalagem, perguntas: cardPerguntas, estoque: cardEstoque, pedidos: cardsPedidos, fornecedor: cardsFornecedor, resultado: cardResultado, movimento: cardsMovimento, catalogo: cardCatalogo,
  conversao: cardsConversao, promocao: cardPromocao, ads: cardAds, qualidade: cardQualidade, financeiro: cardFinanceiro };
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
