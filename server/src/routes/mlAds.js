// Página "ADS Campanha ML" (Operacional, v197.38) — /api/ml-ads. Só lê o banco (ads_* + orders + margem);
// a API do ML é chamada só pelo worker (adsSync.js). Ver .claude/api.md e .claude/mercadolivre.md.
//   GET   /resumo?periodo=hoje|ontem|7d|15d|30d|mes|mes_ant|custom&de&ate&store_id → tudo da página + período anterior
//   GET   /alertas?store_id                       → alertas (7 dias fechados × 7 anteriores)
//   GET   /diario?periodo…                        → gasto diário por empresa (investimento, faturamento total, TACOS)
//   GET   /dia?dia=AAAA-MM-DD&lojas=1,2             → drawer: tudo de um dia + dia anterior (comparativo)
//   POST  /analise-ia { periodo, de, ate, store_id } → Analista de ADS (IA só interpreta os números calculados)
//   GET   /analise-ia?periodo…                    → última análise salva do mesmo escopo
//   GET   /metas · PATCH /metas {acos_max, roas_meta, gasto_min_sem_venda, cpc_alta_pct, conv_queda_pct}
//   POST  /sync                                    → pede ao worker uma sincronização agora (comando ads-sync)
//   GET   /campanha/:id?periodo… · GET|POST /campanha/:id/analise-ia → drawer de UMA campanha + análise de IA dela
const express = require('express');
const pool = require('../db/pool');
const redis = require('../db/redis');
const A = require('../adsAnalise');
const D = require('../adsDados');
const router = express.Router();

const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const periodoDaQuery = (q) => A.periodo(String(q.periodo || '7d'), hojeSP(), q.de, q.ate);

router.get('/resumo', async (req, res) => {
  try {
    const p = periodoDaQuery(req.query), storeId = String(req.query.store_id || '');
    const metas = await D.lerMetas();
    const [atual, anterior] = await Promise.all([
      D.carregar({ de: p.de, ate: p.ate, storeId, metas }),
      D.carregar({ de: p.anterior.de, ate: p.anterior.ate, storeId, metas }),
    ]);
    res.json({ periodo: p, ...atual, anterior: { totais: anterior.totais, serie: anterior.serie }, variacao: A.variacao(atual.totais, anterior.totais) });
  } catch (e) { console.error('[ml-ads] resumo', e.message); res.status(500).json({ error: e.message }); }
});

// Drawer "detalhe do dia" (v197.46): tudo de UM dia (contas marcadas) + o dia anterior pra comparar. Só leitura.
//   GET /dia?dia=AAAA-MM-DD&lojas=1,2,3  (lojas vazio = todas)
const ISO = /^\d{4}-\d{2}-\d{2}$/;
router.get('/dia', async (req, res) => {
  try {
    const dia = String(req.query.dia || '');
    if (!ISO.test(dia) || isNaN(new Date(dia + 'T12:00:00Z'))) return res.status(400).json({ error: 'dia inválido — use AAAA-MM-DD' });
    const lojas = String(req.query.lojas || '').split(',').filter((x) => /^\d+$/.test(x)).join(',');
    const ant = new Date(dia + 'T12:00:00Z'); ant.setUTCDate(ant.getUTCDate() - 1); const diaAnt = ant.toISOString().slice(0, 10);
    const metas = await D.lerMetas();
    const [atual, anterior] = await Promise.all([
      D.carregar({ de: dia, ate: dia, storeId: lojas, metas, detalhe: true }),
      D.carregar({ de: diaAnt, ate: diaAnt, storeId: lojas, metas }),
    ]);
    const ativas = atual.campanhas.filter((c) => c.investimento > 0 || c.impressoes > 0);
    res.json({ dia, dia_anterior: diaAnt, lojas, metas, totais: atual.totais, porLoja: atual.porLoja, campanhas: ativas, produtos: atual.produtos,
      itens_campanha: atual.itens_campanha, sync: atual.sync, anterior: { totais: anterior.totais }, variacao: A.variacao(atual.totais, anterior.totais) });
  } catch (e) { console.error('[ml-ads] dia', e.message); res.status(500).json({ error: e.message }); }
});

// Aba "💸 Gasto diário": por dia × empresa (investimento, faturamento total, TACOS). Mesmo período da página.
router.get('/diario', async (req, res) => {
  try { const p = periodoDaQuery(req.query); res.json(await D.diario({ de: p.de, ate: p.ate })); }
  catch (e) { console.error('[ml-ads] diario', e.message); res.status(500).json({ error: e.message }); }
});

router.get('/alertas', async (req, res) => {
  try { res.json(await D.carregarAlertas({ storeId: String(req.query.store_id || ''), hoje: hojeSP() })); }
  catch (e) { console.error('[ml-ads] alertas', e.message); res.status(500).json({ error: e.message }); }
});

router.get('/metas', async (req, res) => {
  try { res.json({ metas: await D.lerMetas(), padrao: A.METAS_PADRAO }); } catch (e) { res.status(500).json({ error: e.message }); }
});
router.patch('/metas', async (req, res) => {
  try {
    const atual = await D.lerMetas(), b = req.body || {}, novo = { ...atual };
    for (const k of Object.keys(A.METAS_PADRAO)) {
      if (b[k] == null || b[k] === '') continue;
      const v = Number(String(b[k]).replace(',', '.'));
      if (!(v > 0) || v > 10000) return res.status(400).json({ error: `Valor inválido para ${k}.` });
      novo[k] = v;
    }
    await pool.query(`INSERT INTO app_config (key, value) VALUES ('ads_metas', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(novo)]);
    res.json({ ok: true, metas: novo });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/sync', async (req, res) => {
  try { await redis.publish('worker:cmd', JSON.stringify({ cmd: 'ads-sync' })); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Analista de ADS (IA) ── a IA recebe SÓ números já calculados e devolve recomendações com evidência.
const escopo = (p, storeId) => `${p.de}|${p.ate}|${storeId || 'todas'}`;
router.get('/analise-ia', async (req, res) => {
  try {
    const p = periodoDaQuery(req.query), storeId = String(req.query.store_id || '');
    const { rows } = await pool.query(`SELECT analise, modelo, gerado_em FROM ads_ia_analises WHERE escopo = $1`, [escopo(p, storeId)]);
    res.json({ analise: rows[0] ? rows[0].analise : null, gerado_em: rows[0] ? rows[0].gerado_em : null, ia_configurada: require('../ai/llm').isConfigured() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

function baseIa(d) {
  const f = (v, c = 2) => (v == null ? null : Math.round(Number(v) * 10 ** c) / 10 ** c);
  const camp = (c) => ({ nome: c.nome, loja: c.loja, status: c.status, classe: c.classe, motivo: c.motivo, investimento: f(c.investimento), fat_atribuido: f(c.faturamento_ads),
    vendas: c.vendas, roas: f(c.roas), acos_pct: f(c.acos), cpc: f(c.cpc), ctr_pct: f(c.ctr), conv_pct: f(c.taxa_conversao), orcamento_dia: c.daily_budget,
    margem_contrib_pct: f(c.mc_pct, 1), lucro_estimado_vendas_atribuidas: f(c.lucro_ads) });
  const prod = (p) => ({ titulo: String(p.titulo || '').slice(0, 70), item_id: p.item_id, loja: p.loja, campanha: p.campanha, investimento: f(p.investimento),
    fat_atribuido: f(p.faturamento_ads), vendas_ads: p.vendas, roas: f(p.roas), acos_pct: f(p.acos), cpc: f(p.cpc), ctr_pct: f(p.ctr), conv_pct: f(p.taxa_conversao),
    impressoes: p.impressoes, cliques: p.cliques, margem_contrib_pct: f(p.mc_pct, 1), lucro_apos_ads: f(p.lucro_apos_ads), destaques: p.destaques });
  const ativas = d.campanhas.filter((c) => c.investimento > 0).sort((a, b) => b.investimento - a.investimento);
  const comDest = (k) => d.produtos.filter((p) => p.destaques.includes(k)).sort((a, b) => b.investimento - a.investimento).slice(0, 8).map(prod);
  return {
    periodo: { de: d.de, ate: d.ate }, metas: d.metas, totais: Object.fromEntries(Object.entries(d.totais).map(([k, v]) => [k, f(v)])),
    financeiro: d.financeiro, por_loja: d.porLoja.map((l) => ({ loja: l.loja, investimento: f(l.investimento), roas: f(l.roas), acos_pct: f(l.acos), tacos_pct: f(l.tacos), lucro_apos_ads: f(l.lucro_apos_ads) })),
    campanhas: ativas.slice(0, 25).map(camp),
    gasto_sem_venda: { total: f(d.campanhas.filter((c) => c.classe === 'SEM_RESULTADO').reduce((s, c) => s + c.investimento, 0)), campanhas: d.campanhas.filter((c) => c.classe === 'SEM_RESULTADO').slice(0, 10).map(camp) },
    produtos: { prejuizo_apos_ads: comDest('prejuizo_apos_ads'), gasta_vende_pouco: comDest('gasta_vende_pouco'), eficientes: comDest('eficiente'),
      roas_bom_margem_ruim: comDest('roas_bom_margem_ruim'), clique_sem_conversao: comDest('clique_sem_conversao'), impressao_sem_clique: comDest('impressao_sem_clique') },
  };
}
const SYSTEM = `Você é um analista sênior de Mercado Livre Ads (Product Ads) de um e-commerce brasileiro. Responda em português do Brasil.
Use SOMENTE os números do JSON recebido — nunca invente valores, campanhas ou produtos. Se faltar dado para uma pergunta, diga que faltou.
Faturamento "atribuído" é o que o ML atribui ao ADS (não é faturamento incremental nem lucro recebido). "lucro_apos_ads" e "lucro_estimado" já descontam custo do produto, imposto, tarifa, frete e o investimento em ADS.
Toda recomendação precisa citar o alvo (campanha ou produto), a evidência numérica, a ação concreta e o impacto financeiro estimado em R$ no mesmo período (com a conta explicada em uma frase). Seja direto.
Responda APENAS com JSON: {"resumo": "3-5 frases", "respostas": {"desperdicando": "...", "aumentar_orcamento": "...", "retirar_produtos": "...", "cpc_caro": "...", "potencial": "...", "gasto_sem_venda": "...", "compromete_margem": "..."}, "recomendacoes": [{"prioridade": 1, "tipo": "cortar|pausar|reduzir|aumentar|otimizar|revisar_preco", "alvo": "...", "loja": "...", "evidencia": "...", "acao": "...", "impacto_rs": 0, "impacto_explicacao": "..."}]} — no máximo 8 recomendações, ordenadas pelo impacto.`;

router.post('/analise-ia', async (req, res) => {
  try {
    const llm = require('../ai/llm');
    if (!llm.isConfigured()) return res.status(400).json({ error: 'IA não configurada — defina ANTHROPIC_API_KEY no .env do servidor.' });
    const p = periodoDaQuery(req.body || {}), storeId = String((req.body || {}).store_id || '');
    const d = await D.carregar({ de: p.de, ate: p.ate, storeId });
    if (!(d.totais.investimento > 0)) return res.status(400).json({ error: 'Sem investimento em ADS no período — nada para analisar.' });
    const base = baseIa(d);
    const analise = await llm.completeJson({ system: SYSTEM, user: JSON.stringify(base), maxTokens: Number(process.env.ANALISE_MAX_TOKENS || 4000), feature: 'ml_ads' });
    await pool.query(`INSERT INTO ads_ia_analises (escopo, analise, base, modelo, gerado_em) VALUES ($1,$2,$3,$4,now())
      ON CONFLICT (escopo) DO UPDATE SET analise=EXCLUDED.analise, base=EXCLUDED.base, modelo=EXCLUDED.modelo, gerado_em=now()`,
      [escopo(p, storeId), JSON.stringify(analise), JSON.stringify(base), llm.DEFAULT_MODEL]);
    res.json({ analise, gerado_em: new Date().toISOString() });
  } catch (e) { console.error('[ml-ads] analise-ia', e.message); res.status(500).json({ error: e.message }); }
});

// ── Detalhe de UMA campanha (11/12/2026, pedido do usuário: clicar na linha abre mais informações + análise de IA) ──
//   GET  /campanha/:id?periodo…&store_id   → campanha + anúncios dela + série diária + período anterior (variação)
//   GET  /campanha/:id/analise-ia?periodo… → última análise salva (escopo camp:<id>|de|ate)
//   POST /campanha/:id/analise-ia {periodo…} → gera a análise (IA só interpreta os números calculados)
const LOGISTICA = { fulfillment: 'Full', self_service: 'Flex', xd_drop_off: 'Mercado Envios (agência)', cross_docking: 'Mercado Envios (coleta)', drop_off: 'Mercado Envios', me2: 'Mercado Envios', me1: 'ME1' };
async function raioXItens(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await pool.query(
    `SELECT i.ml_id, i.price, i.original_price, i.available_quantity, i.logistic_type, i.status,
            s.score, s.pictures_count, s.has_video, s.title_length, s.description_word_count, s.has_gtin, s.has_brand, s.has_model,
            s.catalog_listing, s.required_attrs_total, s.required_attrs_missing, s.missing_required_attrs, s.visits_30d, s.sales_30d, s.conversion_rate, s.calculated_at
       FROM items i LEFT JOIN item_seo_score s ON s.item_id = i.ml_id WHERE i.ml_id = ANY($1::text[])`, [ids]);
  for (const r of rows) {
    const n = (v) => (v == null ? null : Number(v));
    const falta = [];
    if (r.score != null) {
      if (n(r.pictures_count) < 6) falta.push(`Fotos: ${r.pictures_count || 0} de 6 recomendadas`);
      if (!r.has_video) falta.push('Sem vídeo (clip)');
      if (n(r.required_attrs_missing) > 0) falta.push(`Atributos obrigatórios faltando: ${(r.missing_required_attrs || []).slice(0, 5).join(', ') || r.required_attrs_missing}`);
      if (n(r.title_length) < 55) falta.push(`Título curto (${r.title_length || 0} caracteres; ideal 55+)`);
      if (n(r.description_word_count) < 100) falta.push(`Descrição curta (${r.description_word_count || 0} palavras; ideal 100+)`);
      if (!r.has_gtin) falta.push('Sem código de barras (GTIN)');
      if (!r.has_brand) falta.push('Sem marca');
      if (!r.has_model) falta.push('Sem modelo');
    }
    if (n(r.available_quantity) != null && n(r.available_quantity) <= 5) falta.push(`Estoque baixo (${r.available_quantity} un.) — o ADS para quando zerar`);
    const promo = n(r.original_price) > n(r.price);
    out.set(r.ml_id, {
      estrategia: { preco: n(r.price), preco_de: promo ? n(r.original_price) : null, desconto_pct: promo ? Math.round((1 - n(r.price) / n(r.original_price)) * 100) : null,
        logistica: LOGISTICA[r.logistic_type] || r.logistic_type || null, estoque: n(r.available_quantity), status: r.status, catalogo: r.catalog_listing ?? null },
      qualidade: r.score == null ? null : { nota: n(r.score), fotos: n(r.pictures_count), video: !!r.has_video, titulo_caracteres: n(r.title_length),
        descricao_palavras: n(r.description_word_count), visitas_30d: n(r.visits_30d), vendas_30d: n(r.sales_30d), conversao_pct: n(r.conversion_rate), calculado_em: r.calculated_at },
      faltando: falta,
    });
  }
  return out;
}

async function detalheCampanha(id, q) {
  const p = periodoDaQuery(q), storeId = String(q.store_id || '');
  const metas = await D.lerMetas();
  const d = await D.carregar({ de: p.de, ate: p.ate, storeId, metas, detalhe: true });
  const c = d.campanhas.find((x) => String(x.campaign_id) === String(id));
  if (!c) return null;
  const P = [id, p.de, p.ate];
  // Disputa por impressões no período (v159): média ponderada pelas impressões elegíveis (prints ÷ % ganhas).
  const SQL_SHARE = `SELECT count(*)::int AS dias,
       sum(CASE WHEN impression_share > 0 THEN prints * 100.0 / impression_share END) AS eligiveis,
       sum(prints) FILTER (WHERE impression_share > 0) AS ganhas,
       sum(CASE WHEN impression_share > 0 THEN prints * 100.0 / impression_share * lost_by_budget / 100 END) AS perd_orc,
       sum(CASE WHEN impression_share > 0 THEN prints * 100.0 / impression_share * lost_by_rank / 100 END) AS perd_class,
       sum(CASE WHEN impression_share > 0 THEN prints * 100.0 / impression_share * top_impression_share / 100 END) AS topo,
       avg(impression_share) AS share_media, avg(lost_by_budget) AS orc_media, avg(lost_by_rank) AS class_media, avg(top_impression_share) AS topo_media
     FROM ads_campanha_dia WHERE campaign_id = $1 AND dia BETWEEN $2::date AND $3::date`;
  const shareDe = (x) => {
    if (!x || !x.dias) return null;
    const e = Number(x.eligiveis) || 0, pct = (v) => (v == null ? null : Math.round(Number(v) * 10) / 10);
    if (e > 0) return { dias: x.dias, ganhas: pct(x.ganhas * 100 / e), perdidas_orcamento: pct(x.perd_orc * 100 / e), perdidas_classificacao: pct(x.perd_class * 100 / e), topo: pct(x.topo * 100 / e) };
    return { dias: x.dias, ganhas: pct(x.share_media), perdidas_orcamento: pct(x.orc_media), perdidas_classificacao: pct(x.class_media), topo: pct(x.topo_media) };
  };
  const [{ rows: [sh] }, { rows: [shAnt] }, { rows: shSerie }] = await Promise.all([
    pool.query(SQL_SHARE, P), pool.query(SQL_SHARE, [id, p.anterior.de, p.anterior.ate]),
    pool.query(`SELECT to_char(dia, 'YYYY-MM-DD') AS dia, impression_share FROM ads_campanha_dia WHERE campaign_id = $1 AND dia BETWEEN $2::date AND $3::date ORDER BY dia`, P),
  ]);
  const disputa = shareDe(sh);
  if (disputa) { disputa.anterior = shareDe(shAnt); disputa.serie = shSerie.map((x) => ({ dia: x.dia, ganhas: x.impression_share == null ? null : Number(x.impression_share) })); }
  const [{ rows: serie }, { rows: [ant] }] = await Promise.all([
    pool.query(`SELECT to_char(dia, 'YYYY-MM-DD') AS dia, sum(prints)::int AS prints, sum(clicks)::int AS clicks, sum(cost) AS cost,
                       sum(direct_amount) AS direct_amount, sum(indirect_amount) AS indirect_amount, sum(total_amount) AS total_amount, sum(units)::int AS units
                  FROM ads_item_dia WHERE campaign_id = $1 AND dia BETWEEN $2::date AND $3::date GROUP BY dia ORDER BY dia`, P),
    pool.query(`SELECT sum(prints)::int AS prints, sum(clicks)::int AS clicks, sum(cost) AS cost, sum(direct_amount) AS direct_amount,
                       sum(indirect_amount) AS indirect_amount, sum(total_amount) AS total_amount, sum(units)::int AS units
                  FROM ads_item_dia WHERE campaign_id = $1 AND dia BETWEEN $2::date AND $3::date`, [id, p.anterior.de, p.anterior.ate]),
  ]);
  const prodPorItem = new Map(d.produtos.map((x) => [x.item_id, x]));
  const base = (d.itens_campanha || {})[String(id)] || [];
  // Raio-X de cada anúncio (pedido do usuário): estratégia (preço/promoção, logística, estoque), qualidade (item_seo_score,
  // calculado 1×/dia, sem IA) e o que está faltando — uma consulta só para todos os anúncios da campanha (índices: PKs).
  const rx = await raioXItens(base.map((i) => i.item_id));
  const itens = base.map((i) => {
    const pr = prodPorItem.get(i.item_id) || {};
    return { ...i, sku: pr.sku || null, estoque: pr.estoque ?? null, mc_pct: pr.mc_pct ?? null, lucro_apos_ads: pr.lucro_apos_ads ?? null, destaques: pr.destaques || [],
      raio_x: rx.get(i.item_id) || null };
  });
  const anterior = A.kpis(ant || {});
  return { periodo: p, metas, campanha: c, itens, serie: serie.map((s) => ({ dia: s.dia, ...A.kpis(s) })), anterior, variacao: A.variacao(c, anterior), disputa };
}
router.get('/campanha/:id(\\d+)', async (req, res) => {
  try {
    const r = await detalheCampanha(req.params.id, req.query);
    if (!r) return res.status(404).json({ error: 'campanha sem dados no período/conta escolhidos' });
    res.json(r);
  } catch (e) { console.error('[ml-ads] campanha', e.message); res.status(500).json({ error: e.message }); }
});
// Histórico diário da campanha (somas brutas) para o modal de cada indicador: hoje × ontem, 7/15/30 dias × anteriores.
// Uma consulta pelo índice ads_item_dia_camp_idx; o navegador calcula os KPIs de cada janela.
async function historicoCamp(id, dias = 61) {
  const hoje = hojeSP();
  const { rows } = await pool.query(`SELECT to_char(dia, 'YYYY-MM-DD') AS dia, sum(prints)::int AS prints, sum(clicks)::int AS clicks, sum(cost)::float8 AS cost,
                                            sum(total_amount)::float8 AS total_amount, sum(units)::int AS units
                                       FROM ads_item_dia WHERE campaign_id = $1 AND dia BETWEEN ($2::date - ($3::int - 1)) AND $2::date GROUP BY dia ORDER BY dia`, [id, hoje, dias]);
  return { hoje, serie: rows };
}
router.get('/campanha/:id(\\d+)/historico', async (req, res) => {
  try { res.json(await historicoCamp(req.params.id, Math.min(Math.max(parseInt(req.query.dias, 10) || 61, 2), 92))); }
  catch (e) { console.error('[ml-ads] historico', e.message); res.status(500).json({ error: e.message }); }
});
// Janelas iguais às do modal (fechadas terminam ontem; "hoje" = parcial de hoje × ontem).
const KM_METRICAS = { investimento: 'Investimento', faturamento_ads: 'Faturamento atribuído', vendas: 'Vendas', roas: 'ROAS', acos: 'ACOS', lucro: 'Lucro estimado',
  cpc: 'CPC', ctr: 'CTR', taxa_conversao: 'Conversão', impressoes: 'Impressões', cliques: 'Cliques' };
const KM_JANELAS = { hoje: 1, 7: 7, 15: 15, 30: 30 };
const somaDiaIso = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
function janelasKm(hoje) {
  const ontem = somaDiaIso(hoje, -1), dias = (fim, n) => Array.from({ length: n }, (_, k) => somaDiaIso(fim, k - n + 1)), J = {};
  for (const [k, n] of Object.entries(KM_JANELAS)) {
    if (k === 'hoje') J[k] = { atual: [hoje], anterior: [ontem] };
    else { const a = dias(ontem, n); J[k] = { atual: a, anterior: dias(somaDiaIso(a[0], -1), n) }; }
  }
  return J;
}
function kpiDias(mapa, dias, mc) {
  const t = { prints: 0, clicks: 0, cost: 0, total_amount: 0, units: 0 };
  dias.forEach((d) => { const x = mapa.get(d); if (x) Object.keys(t).forEach((k) => { t[k] += Number(x[k]) || 0; }); });
  const k = A.kpis(t);
  return { ...k, lucro: mc != null ? A.r2(t.total_amount * mc / 100 - t.cost) : null, dias_com_dados: dias.filter((d) => mapa.has(d)).length };
}
const escopoKm = (id, met, jan, hoje, storeId) => `kpi:${id}|${met}|${jan}|${hoje}|${storeId || 'todas'}`;
const SYSTEM_KM = `Você é um analista de dados de Mercado Livre Ads (Product Ads) de um e-commerce brasileiro. Responda em português do Brasil.
Sua tarefa é APENAS ANALISAR OS DADOS de UM indicador de UMA campanha em 4 comparações: hoje × ontem (hoje é parcial — o ADS do dia ainda não fechou), 7, 15 e 30 dias fechados × o mesmo tanto de dias antes.
Regras obrigatórias: use SOMENTE os números do JSON. Não invente valores, causas, eventos, concorrentes, sazonalidade ou qualquer fato que não esteja no JSON. Não dê recomendações nem ações. Toda frase cita o número em que se apoia. Se os dados não bastam para concluir algo, diga que os dados não mostram.
Diga se o indicador melhorou ou piorou em cada comparação, se curto e longo prazo vão na mesma direção, e quais outros indicadores do próprio JSON se moveram junto (ex.: ROAS caiu enquanto o CPC subiu de X para Y e a conversão caiu de A para B). "margem_contrib_pct": ACOS acima dela = venda no prejuízo (é um dado, use só se estiver no JSON).
Responda APENAS com JSON: {"veredito": "melhorou|piorou|estavel|misto", "resumo": "2-3 frases com números", "tendencia": "1 frase: curto × longo prazo, com números", "movimentos": ["indicador que andou junto, com os números antes → depois"]} — no máximo 5 itens em movimentos.`;
router.get('/campanha/:id(\\d+)/metrica-ia', async (req, res) => {
  try {
    const met = String(req.query.metrica || ''), jan = String(req.query.janela || '7');
    const { rows } = await pool.query(`SELECT analise, gerado_em FROM ads_ia_analises WHERE escopo = $1`, [escopoKm(req.params.id, met, jan, hojeSP(), String(req.query.store_id || ''))]);
    res.json({ analise: rows[0] ? rows[0].analise : null, gerado_em: rows[0] ? rows[0].gerado_em : null, ia_configurada: require('../ai/llm').isConfigured() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/campanha/:id(\\d+)/metrica-ia', async (req, res) => {
  try {
    const llm = require('../ai/llm');
    if (!llm.isConfigured()) return res.status(400).json({ error: 'IA não configurada — defina ANTHROPIC_API_KEY no .env do servidor.' });
    const q = req.body || {}, met = String(q.metrica || ''), jan = String(q.janela || '7'), storeId = String(q.store_id || '');
    if (!KM_METRICAS[met]) return res.status(400).json({ error: 'indicador inválido' });
    if (!KM_JANELAS[jan]) return res.status(400).json({ error: 'janela inválida (hoje, 7, 15 ou 30)' });
    const h = await historicoCamp(req.params.id, 61), J = janelasKm(h.hoje), mapa = new Map(h.serie.map((x) => [x.dia, x]));
    // dados da campanha (nome, metas, margem) nos últimos 30 dias fechados
    const r = await detalheCampanha(req.params.id, { periodo: 'custom', de: J['30'].atual[0], ate: J['30'].atual[29], store_id: storeId });
    if (!r) return res.status(404).json({ error: 'campanha sem dados nos últimos 30 dias' });
    const c = r.campanha, mc = c.mc_pct, f = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);
    const enxuto = (k) => ({ investimento: f(k.investimento), fat_atribuido: f(k.faturamento_ads), vendas: k.vendas, roas: f(k.roas), acos_pct: f(k.acos), lucro_estimado: f(k.lucro),
      cpc: f(k.cpc), ctr_pct: f(k.ctr), conv_pct: f(k.taxa_conversao), impressoes: k.impressoes, cliques: k.cliques, dias_com_dados: k.dias_com_dados });
    const comparacoes = {};
    for (const k of Object.keys(KM_JANELAS)) {
      const a = kpiDias(mapa, J[k].atual, mc), b = kpiDias(mapa, J[k].anterior, mc);
      comparacoes[k === 'hoje' ? 'hoje_x_ontem' : `${k}_dias`] = { atual: { de: J[k].atual[0], ate: J[k].atual[J[k].atual.length - 1], ...enxuto(a) },
        anterior: { de: J[k].anterior[0], ate: J[k].anterior[J[k].anterior.length - 1], ...enxuto(b) } };
    }
    const base = { indicador: KM_METRICAS[met], janela_escolhida: jan === 'hoje' ? 'hoje_x_ontem' : `${jan}_dias`, hoje: h.hoje, metas: r.metas,
      campanha: { nome: c.nome, status: c.status, estrategia: c.strategy || null, acos_alvo: c.acos_target ?? null, orcamento_dia: c.daily_budget, margem_contrib_pct: mc != null ? Math.round(mc * 10) / 10 : null },
      disputa_impressoes_30d_pct: r.disputa ? { ganhas: r.disputa.ganhas, perdidas_por_orcamento: r.disputa.perdidas_orcamento, perdidas_por_classificacao: r.disputa.perdidas_classificacao } : null,
      comparacoes };
    const analise = await llm.completeJson({ system: SYSTEM_KM, user: JSON.stringify(base), maxTokens: 1500, feature: 'ml_ads' });
    await pool.query(`INSERT INTO ads_ia_analises (escopo, analise, base, modelo, gerado_em) VALUES ($1,$2,$3,$4,now())
      ON CONFLICT (escopo) DO UPDATE SET analise=EXCLUDED.analise, base=EXCLUDED.base, modelo=EXCLUDED.modelo, gerado_em=now()`,
      [escopoKm(req.params.id, met, jan, h.hoje, storeId), JSON.stringify(analise), JSON.stringify(base), llm.DEFAULT_MODEL]);
    res.json({ analise, gerado_em: new Date().toISOString() });
  } catch (e) { console.error('[ml-ads] metrica-ia', e.message); res.status(500).json({ error: e.message }); }
});
const escopoCamp = (id, p, storeId) => `camp:${id}|${p.de}|${p.ate}|${storeId || 'todas'}`;
router.get('/campanha/:id(\\d+)/analise-ia', async (req, res) => {
  try {
    const p = periodoDaQuery(req.query), storeId = String(req.query.store_id || '');
    const { rows } = await pool.query(`SELECT analise, gerado_em FROM ads_ia_analises WHERE escopo = $1`, [escopoCamp(req.params.id, p, storeId)]);
    res.json({ analise: rows[0] ? rows[0].analise : null, gerado_em: rows[0] ? rows[0].gerado_em : null, ia_configurada: require('../ai/llm').isConfigured() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
const SYSTEM_CAMP = `Você é um analista sênior de Mercado Livre Ads (Product Ads) de um e-commerce brasileiro. Responda em português do Brasil.
Analise UMA campanha. Use SOMENTE os números do JSON recebido — nunca invente valores, anúncios ou causas sem evidência. Se faltar dado, diga que faltou.
"fat_atribuido" é o faturamento que o ML atribui ao ADS (não é lucro). "margem_contrib_pct" é a margem de contribuição do produto antes do ADS: ACOS acima dela = venda com prejuízo. "lucro_apos_ads" já desconta custo, imposto, tarifa, frete e o ADS.
Compare com o período anterior e com as metas (acos_max, roas_meta). Use também o raio-x de cada anúncio (estratégia: preço/promoção/logística/estoque; qualidade_nota 0–100; faltando_no_anuncio): anúncio com gasto e pouca conversão + qualidade baixa → recomendar o que completar no anúncio antes de gastar mais. Use a disputa por impressões (% ganhas, perdidas por orçamento, perdidas por classificação): perda por ORÇAMENTO com ACOS saudável → aumentar orçamento; perda por CLASSIFICAÇÃO → melhorar o anúncio (qualidade, preço, conversão) e/ou o ACOS alvo, não adianta só pôr mais orçamento. Toda ação cita o alvo (a campanha ou um anúncio pelo item_id/título), a evidência numérica, a ação concreta e o impacto estimado em R$ no mesmo período, com a conta em uma frase. Seja direto.
Responda APENAS com JSON: {"resumo": "3-4 frases: como a campanha está e por quê", "nota": 0-10, "veredito": "escalar|manter|otimizar|reduzir|pausar", "pontos_fortes": ["..."], "problemas": ["..."], "acoes": [{"prioridade": 1, "tipo": "aumentar_orcamento|reduzir_orcamento|pausar_anuncio|ajustar_acos_alvo|revisar_preco|melhorar_anuncio|manter", "alvo": "...", "evidencia": "...", "acao": "...", "impacto_rs": 0, "impacto_explicacao": "..."}], "atencao": "o que observar nos próximos dias"} — no máximo 6 ações, ordenadas pelo impacto.`;
router.post('/campanha/:id(\\d+)/analise-ia', async (req, res) => {
  try {
    const llm = require('../ai/llm');
    if (!llm.isConfigured()) return res.status(400).json({ error: 'IA não configurada — defina ANTHROPIC_API_KEY no .env do servidor.' });
    const q = req.body || {}, p = periodoDaQuery(q), storeId = String(q.store_id || '');
    const r = await detalheCampanha(req.params.id, q);
    if (!r) return res.status(404).json({ error: 'campanha sem dados no período/conta escolhidos' });
    if (!(r.campanha.investimento > 0)) return res.status(400).json({ error: 'Campanha sem investimento no período — nada para analisar.' });
    const f = (v, c = 2) => (v == null ? null : Math.round(Number(v) * 10 ** c) / 10 ** c);
    const c = r.campanha;
    const base = {
      periodo: { de: r.periodo.de, ate: r.periodo.ate }, metas: r.metas,
      campanha: { nome: c.nome, loja: c.loja, status: c.status, classe: c.classe, motivo_classe: c.motivo, estrategia: c.strategy || null, acos_alvo: c.acos_target ?? null,
        orcamento_dia: c.daily_budget, investimento: f(c.investimento), fat_atribuido: f(c.faturamento_ads), vendas: c.vendas, impressoes: c.impressoes, cliques: c.cliques,
        roas: f(c.roas), acos_pct: f(c.acos), tacos_pct: f(c.tacos), cpc: f(c.cpc), ctr_pct: f(c.ctr), conv_pct: f(c.taxa_conversao), margem_contrib_pct: f(c.mc_pct, 1),
        lucro_estimado: f(c.lucro_ads), anuncios: c.anuncios },
      disputa_impressoes_pct: r.disputa ? { ganhas: r.disputa.ganhas, perdidas_por_orcamento: r.disputa.perdidas_orcamento, perdidas_por_classificacao: r.disputa.perdidas_classificacao,
        no_topo: r.disputa.topo, periodo_anterior: r.disputa.anterior } : null,
      periodo_anterior: { investimento: f(r.anterior.investimento), fat_atribuido: f(r.anterior.faturamento_ads), vendas: r.anterior.vendas, roas: f(r.anterior.roas), acos_pct: f(r.anterior.acos), cpc: f(r.anterior.cpc), ctr_pct: f(r.anterior.ctr) },
      serie_diaria: r.serie.map((s) => ({ dia: s.dia, investimento: f(s.investimento), fat_atribuido: f(s.faturamento_ads), vendas: s.vendas, acos_pct: f(s.acos) })),
      anuncios: r.itens.slice(0, 20).map((i) => ({ item_id: i.item_id, titulo: String(i.titulo || '').slice(0, 70), investimento: f(i.investimento), fat_atribuido: f(i.faturamento_ads),
        vendas: i.vendas, roas: f(i.roas), acos_pct: f(i.acos), ctr_pct: f(i.ctr), conv_pct: f(i.taxa_conversao), cpc: f(i.cpc), margem_contrib_pct: f(i.mc_pct, 1),
        lucro_apos_ads: f(i.lucro_apos_ads), estoque: i.estoque, destaques: i.destaques,
        estrategia: i.raio_x ? i.raio_x.estrategia : null, qualidade_nota: i.raio_x && i.raio_x.qualidade ? i.raio_x.qualidade.nota : null,
        faltando_no_anuncio: i.raio_x ? i.raio_x.faltando : [] })),
    };
    const analise = await llm.completeJson({ system: SYSTEM_CAMP, user: JSON.stringify(base), maxTokens: Number(process.env.ANALISE_MAX_TOKENS || 3000), feature: 'ml_ads' });
    await pool.query(`INSERT INTO ads_ia_analises (escopo, analise, base, modelo, gerado_em) VALUES ($1,$2,$3,$4,now())
      ON CONFLICT (escopo) DO UPDATE SET analise=EXCLUDED.analise, base=EXCLUDED.base, modelo=EXCLUDED.modelo, gerado_em=now()`,
      [escopoCamp(req.params.id, p, storeId), JSON.stringify(analise), JSON.stringify(base), llm.DEFAULT_MODEL]);
    res.json({ analise, gerado_em: new Date().toISOString() });
  } catch (e) { console.error('[ml-ads] campanha analise-ia', e.message); res.status(500).json({ error: e.message }); }
});

module.exports = router;
module.exports.baseIa = baseIa;
