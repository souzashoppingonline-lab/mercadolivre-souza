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

module.exports = router;
module.exports.baseIa = baseIa;
