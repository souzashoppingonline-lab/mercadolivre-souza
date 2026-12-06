// Página "ADS Campanha ML" (v197.38) — leitura do banco (só Postgres; nunca chama a API do ML).
// Usado pelas rotas /api/ml-ads e pelo worker (alertas no Telegram). Cálculos puros em adsAnalise.js.
//   carregar({ de, ate, storeId }) → { totais, campanhas[], produtos[], porLoja[], serie[], financeiro, sync }
// Margem: margem_vendas_memoria (margem REAL de cada venda — mesma fórmula de vendaMargem.js, com custo,
// imposto, tarifa e frete). MC% do anúncio = margem ÷ faturamento das vendas dele no período; sem venda na
// memória no período → MC% dos últimos 60 dias (marcado `mc_fonte: '60d'`). Sem custo cadastrado → null.
const pool = require('./db/pool');
const A = require('./adsAnalise');

const n = (v) => Number(v) || 0;
// Período em timestamptz de São Paulo (usa os índices de date_created).
const JANELA = (de, ate) => `o.date_created >= (${de}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
                             AND o.date_created < (${ate}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`;
// Mesmo critério de venda válida do ranking de margem (margemVendas.ranking): pagamento aprovado e pedido não cancelado.
const VALIDA = `EXISTS (SELECT 1 FROM ml_payments p WHERE p.order_id = m.order_id AND p.status = 'approved')
                AND NOT EXISTS (SELECT 1 FROM orders o2 WHERE o2.ml_id = m.order_id AND o2.status = 'cancelled')`;

async function lerMetas() {
  const { rows } = await pool.query(`SELECT value FROM app_config WHERE key = 'ads_metas'`).catch(() => ({ rows: [] }));
  return A.lerMetas(rows[0] && rows[0].value);
}

// storeId: '' (todas), um id, ou VÁRIOS separados por vírgula (v197.46 — drawer do Gasto diário filtra por empresas marcadas).
// detalhe: true devolve também `itens_campanha` (gasto/métricas de cada anúncio dentro de cada campanha).
async function carregar({ de, ate, storeId = '', metas = null, detalhe = false }) {
  metas = metas || await lerMetas();
  const loja = String(storeId || '');
  const listaLojas = loja ? loja.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const P = [de, ate, listaLojas];
  const FILTRO = `d.dia BETWEEN $1::date AND $2::date AND ($3::text[] IS NULL OR d.store_id::text = ANY($3::text[]))`;
  const [{ rows: linhas }, { rows: serieAds }, { rows: serieFat }, { rows: lojas }, { rows: camps }, { rows: sync }] = await Promise.all([
    pool.query(`SELECT d.campaign_id, d.item_id, d.store_id, SUM(d.prints)::bigint AS prints, SUM(d.clicks)::bigint AS clicks, SUM(d.cost) AS cost,
                       SUM(d.direct_amount) AS direct_amount, SUM(d.indirect_amount) AS indirect_amount, SUM(d.total_amount) AS total_amount, SUM(d.units)::int AS units
                  FROM ads_item_dia d WHERE ${FILTRO} GROUP BY 1, 2, 3`, P),
    pool.query(`SELECT to_char(d.dia, 'YYYY-MM-DD') AS dia, SUM(d.prints)::bigint AS prints, SUM(d.clicks)::bigint AS clicks, SUM(d.cost) AS cost,
                       SUM(d.total_amount) AS total_amount, SUM(d.units)::int AS units
                  FROM ads_item_dia d WHERE ${FILTRO} GROUP BY d.dia ORDER BY d.dia`, P),
    pool.query(`SELECT to_char((o.date_created AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS dia, o.store_id, SUM(o.total_amount) AS fat
                  FROM orders o
                 WHERE ${JANELA('$1', '$2')} AND o.status <> 'cancelled' AND o.store_id IN (SELECT id FROM vw_ml_stores)
                   AND ($3::text[] IS NULL OR o.store_id::text = ANY($3::text[]))
                 GROUP BY 1, 2`, P),
    pool.query(`SELECT id, nickname FROM vw_ml_stores ORDER BY nickname`),
    pool.query(`SELECT * FROM ads_campanhas WHERE ($1::text[] IS NULL OR store_id::text = ANY($1::text[]))`, [listaLojas]),
    pool.query(`SELECT s.store_id, MAX(s.atualizado_em) AS ultima, MIN(s.dia) FILTER (WHERE s.erro IS NULL) AS desde,
                       COUNT(*) FILTER (WHERE s.erro IS NULL)::int AS dias_ok, COUNT(*) FILTER (WHERE s.erro IS NOT NULL)::int AS dias_erro,
                       (array_agg(s.erro ORDER BY s.atualizado_em DESC) FILTER (WHERE s.erro IS NOT NULL))[1] AS ultimo_erro
                  FROM ads_sync_dias s GROUP BY s.store_id`),
  ]);
  const nomeLoja = new Map(lojas.map((l) => [String(l.id), l.nickname]));
  const itemIds = [...new Set(linhas.map((l) => l.item_id))];

  // Faturamento TOTAL (todas as vendas, não só ADS) e margem real por anúncio — base do TACOS e do lucro.
  const [{ rows: fatItens }, { rows: memPer }, { rows: mem60 }, { rows: infoItens }] = itemIds.length ? await Promise.all([
    pool.query(`SELECT o.item_id, SUM(o.total_amount) AS fat, SUM(o.quantity)::int AS un FROM orders o
                 WHERE ${JANELA('$1', '$2')} AND o.status <> 'cancelled' AND o.item_id = ANY($3) GROUP BY 1`, [de, ate, itemIds]),
    pool.query(`SELECT m.item_id, SUM(m.faturamento) AS fat, SUM(m.margem) AS margem, SUM(m.custo) AS custo, SUM(m.imposto) AS imposto,
                       SUM(m.tarifa) AS tarifa, SUM(m.frete) AS frete, COUNT(*)::int AS vendas, COUNT(*) FILTER (WHERE m.custo_ausente)::int AS sem_custo, MAX(m.sku) AS sku
                  FROM margem_vendas_memoria m
                 WHERE m.item_id = ANY($3) AND m.data_venda >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
                   AND m.data_venda < ($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo' AND m.margem IS NOT NULL AND ${VALIDA}
                 GROUP BY 1`, [de, ate, itemIds]),
    pool.query(`SELECT m.item_id, SUM(m.faturamento) AS fat, SUM(m.margem) AS margem, COUNT(*)::int AS vendas,
                       COUNT(*) FILTER (WHERE m.custo_ausente)::int AS sem_custo, MAX(m.sku) AS sku
                  FROM margem_vendas_memoria m
                 WHERE m.item_id = ANY($1) AND m.data_venda >= now() - interval '60 days' AND m.margem IS NOT NULL AND ${VALIDA}
                 GROUP BY 1`, [itemIds]),
    pool.query(`SELECT ml_id, title, thumbnail, permalink, store_id, available_quantity FROM items WHERE ml_id = ANY($1)`, [itemIds]),
  ]) : [{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }];
  const fatMap = new Map(fatItens.map((r) => [r.item_id, r]));
  const memMap = new Map(memPer.map((r) => [r.item_id, r]));
  const m60Map = new Map(mem60.map((r) => [r.item_id, r]));
  const infoMap = new Map(infoItens.map((r) => [r.ml_id, r]));
  const campMap = new Map(camps.map((c) => [String(c.campaign_id), c]));

  // MC% do anúncio: período (se a memória tem venda com custo) → senão 60 dias → senão null (sem custo cadastrado).
  const cacheMg = new Map();
  const margemDoItem = (id) => { if (!cacheMg.has(id)) cacheMg.set(id, calcMg(id)); return cacheMg.get(id); };
  const calcMg = (id) => {
    const p = memMap.get(id), s = m60Map.get(id);
    if (p && n(p.fat) > 0 && n(p.sem_custo) < n(p.vendas)) return { mc_pct: n(p.margem) / n(p.fat) * 100, fonte: 'periodo', sem_custo: n(p.sem_custo) > 0, mem: p };
    if (s && n(s.fat) > 0 && n(s.sem_custo) < n(s.vendas)) return { mc_pct: n(s.margem) / n(s.fat) * 100, fonte: '60d', sem_custo: n(s.sem_custo) > 0, mem: p || null };
    return { mc_pct: null, fonte: null, sem_custo: true, mem: p || null };
  };

  // ── Produtos (anúncio) ──
  const porItem = new Map();
  for (const l of linhas) {
    const x = porItem.get(l.item_id) || { item_id: l.item_id, store_id: l.store_id, campanhas: new Map(), prints: 0, clicks: 0, cost: 0, direct_amount: 0, indirect_amount: 0, total_amount: 0, units: 0 };
    ['prints', 'clicks', 'cost', 'direct_amount', 'indirect_amount', 'total_amount', 'units'].forEach((k) => { x[k] += n(l[k]); });
    if (l.campaign_id) x.campanhas.set(String(l.campaign_id), (x.campanhas.get(String(l.campaign_id)) || 0) + n(l.cost));
    porItem.set(l.item_id, x);
  }
  const produtos = [...porItem.values()].map((x) => {
    const info = infoMap.get(x.item_id) || {}, fat = fatMap.get(x.item_id), mg = margemDoItem(x.item_id);
    const fatTotal = fat ? n(fat.fat) : 0;
    const campPrincipal = [...x.campanhas.entries()].sort((a, b) => b[1] - a[1])[0];
    const c = campPrincipal ? campMap.get(campPrincipal[0]) : null;
    const k = A.kpis(x, fatTotal);
    const mc = mg.mc_pct != null ? fatTotal * mg.mc_pct / 100 : null;
    return {
      item_id: x.item_id, titulo: info.title || x.item_id, thumb: info.thumbnail ? String(info.thumbnail).replace(/^http:\/\//i, 'https://') : null,
      permalink: info.permalink || null, estoque: info.available_quantity ?? null, sku: (mg.mem && mg.mem.sku) || (m60Map.get(x.item_id) || {}).sku || null,
      store_id: x.store_id, loja: nomeLoja.get(String(x.store_id)) || String(x.store_id),
      campaign_id: campPrincipal ? campPrincipal[0] : null, campanha: c ? c.nome : null, n_campanhas: x.campanhas.size,
      ...k, mc_pct: mg.mc_pct, mc_fonte: mg.fonte, sem_custo: mg.sem_custo, margem_contribuicao: mc != null ? A.r2(mc) : null,
      lucro_apos_ads: mc != null ? A.r2(mc - x.cost) : null,
      lucro_ads: mg.mc_pct != null ? A.r2(x.total_amount * mg.mc_pct / 100 - x.cost) : null,   // só as vendas ATRIBUÍDAS
      acos_equilibrio: mg.mc_pct,   // ACOS acima disso = cada venda do ADS dá prejuízo
    };
  });
  const p75 = A.percentil(produtos.map((p) => p.investimento), 75);
  produtos.forEach((p) => { p.destaques = A.destaques(p, metas, { p75Investimento: p75 }); });

  // ── Campanhas (todas as da API, mesmo sem gasto no período) ──
  const porCamp = new Map();
  for (const l of linhas) {
    const id = String(l.campaign_id || 'sem');
    const x = porCamp.get(id) || { campaign_id: l.campaign_id, store_id: l.store_id, itens: new Set(), prints: 0, clicks: 0, cost: 0, direct_amount: 0, indirect_amount: 0, total_amount: 0, units: 0, fatMc: 0, fatComMc: 0, lucroAds: 0, custoSemMc: 0 };
    ['prints', 'clicks', 'cost', 'direct_amount', 'indirect_amount', 'total_amount', 'units'].forEach((k) => { x[k] += n(l[k]); });
    x.itens.add(l.item_id);
    const mg = margemDoItem(l.item_id);
    if (mg.mc_pct != null) { x.fatMc += n(l.total_amount) * mg.mc_pct; x.fatComMc += n(l.total_amount); x.lucroAds += n(l.total_amount) * mg.mc_pct / 100 - n(l.cost); }
    else x.custoSemMc += n(l.cost);   // sem margem: o gasto ainda conta contra o lucro (conservador)
    porCamp.set(id, x);
  }
  for (const c of camps) if (!porCamp.has(String(c.campaign_id))) porCamp.set(String(c.campaign_id), { campaign_id: c.campaign_id, store_id: c.store_id, itens: new Set(), prints: 0, clicks: 0, cost: 0, direct_amount: 0, indirect_amount: 0, total_amount: 0, units: 0, fatMc: 0, fatComMc: 0, lucroAds: 0, custoSemMc: 0 });
  const investTotal = linhas.reduce((s, l) => s + n(l.cost), 0);
  const campanhas = [...porCamp.values()].map((x) => {
    const c = campMap.get(String(x.campaign_id)) || {};
    const fatTotal = [...x.itens].reduce((s, id) => s + n((fatMap.get(id) || {}).fat), 0);
    const k = A.kpis(x, x.itens.size ? fatTotal : null);
    const mc_pct = x.fatComMc > 0 ? x.fatMc / x.fatComMc : null;
    const linha = {
      campaign_id: x.campaign_id, nome: c.nome || (x.campaign_id ? `Campanha ${x.campaign_id}` : 'Sem campanha'), status: c.status || null,
      strategy: c.strategy || null, acos_target: c.acos_target != null ? n(c.acos_target) : null, roas_target: c.roas_target != null ? n(c.roas_target) : null,
      daily_budget: c.daily_budget != null ? n(c.daily_budget) : null, store_id: x.store_id, loja: nomeLoja.get(String(x.store_id)) || String(x.store_id),
      anuncios: x.itens.size, ...k, mc_pct, cobertura_margem: x.total_amount > 0 ? x.fatComMc / x.total_amount : null,
      lucro_ads: mc_pct != null ? A.r2(x.lucroAds - x.custoSemMc) : null,
      share_investimento: investTotal > 0 ? x.cost / investTotal : 0,
    };
    linha.dias = A.periodo('custom', ate, de, ate).dias;
    Object.assign(linha, A.classificar(linha, metas));
    return linha;
  });

  // ── Totais, por loja, série diária e financeiro ──
  const soma = (arr) => arr.reduce((s, l) => { ['prints', 'clicks', 'cost', 'direct_amount', 'indirect_amount', 'total_amount', 'units'].forEach((k) => { s[k] = (s[k] || 0) + n(l[k]); }); return s; }, {});
  const fatTotalGeral = serieFat.reduce((s, r) => s + n(r.fat), 0);
  const totais = A.kpis(soma(linhas), fatTotalGeral);
  const porLoja = lojas.map((l) => {
    const ls = linhas.filter((x) => String(x.store_id) === String(l.id));
    const fat = serieFat.filter((r) => String(r.store_id) === String(l.id)).reduce((s, r) => s + n(r.fat), 0);
    const sy = sync.find((s) => String(s.store_id) === String(l.id));
    return { store_id: l.id, loja: l.nickname, ...A.kpis(soma(ls), fat), lucro_apos_ads: A.r2(produtos.filter((p) => String(p.store_id) === String(l.id) && p.lucro_apos_ads != null).reduce((s, p) => s + p.lucro_apos_ads, 0)),
      sync: sy ? { ultima: sy.ultima, desde: sy.desde, dias_ok: sy.dias_ok, dias_erro: sy.dias_erro, ultimo_erro: sy.ultimo_erro } : null };
  }).filter((l) => (!listaLojas || listaLojas.includes(String(l.store_id))) && (l.investimento > 0 || l.sync));   // só contas com ADS ou já sincronizadas
  const fatDia = new Map(); serieFat.forEach((r) => fatDia.set(r.dia, (fatDia.get(r.dia) || 0) + n(r.fat)));
  const serie = serieAds.map((d) => ({ dia: d.dia, ...A.kpis(d, fatDia.get(d.dia) ?? 0) }));
  // Financeiro: vendas (todas) dos anúncios que estão no ADS, pela memória de margem do período.
  const memTot = memPer.reduce((s, m) => { ['fat', 'custo', 'imposto', 'tarifa', 'frete', 'margem'].forEach((k) => { s[k] = (s[k] || 0) + n(m[k]); }); s.vendas += n(m.vendas); s.sem_custo += n(m.sem_custo); return s; }, { vendas: 0, sem_custo: 0 });
  const financeiro = {
    vendas_com_margem: memTot.vendas, vendas_sem_custo: memTot.sem_custo, faturamento: A.r2(memTot.fat), custo_produto: A.r2(memTot.custo), impostos: A.r2(memTot.imposto),
    tarifas: A.r2(memTot.tarifa), frete: A.r2(memTot.frete), margem_contribuicao: A.r2(memTot.margem), investimento_ads: totais.investimento,
    lucro_liquido_estimado: A.r2(n(memTot.margem) - totais.investimento),
    lucro_apos_ads_produtos: A.r2(produtos.filter((p) => p.lucro_apos_ads != null).reduce((s, p) => s + p.lucro_apos_ads, 0)),
  };
  const syncGeral = {
    ultima: sync.reduce((m, s) => (!m || new Date(s.ultima) > new Date(m) ? s.ultima : m), null),
    lojas: sync.map((s) => ({ store_id: s.store_id, loja: nomeLoja.get(String(s.store_id)) || String(s.store_id), ultima: s.ultima, desde: s.desde, dias_ok: s.dias_ok, dias_erro: s.dias_erro, ultimo_erro: s.ultimo_erro })),
  };
  const out = { de, ate, store_id: loja, metas, totais, campanhas, produtos, porLoja, serie, financeiro, sync: syncGeral };
  if (detalhe) {
    // Anúncio dentro de cada campanha (o mesmo anúncio pode estar em mais de uma) — base do "abrir campanha" no drawer.
    const ic = {};
    for (const l of linhas) {
      const id = String(l.campaign_id || 'sem'), info = infoMap.get(l.item_id) || {};
      (ic[id] = ic[id] || []).push({ item_id: l.item_id, titulo: info.title || l.item_id, thumb: info.thumbnail ? String(info.thumbnail).replace(/^http:\/\//i, 'https://') : null, ...A.kpis(l) });
    }
    Object.values(ic).forEach((arr) => arr.sort((a, b) => b.investimento - a.investimento));
    out.itens_campanha = ic;
  }
  return out;
}

// Alertas: 7 dias fechados × 7 anteriores + gasto de ontem por campanha (orçamento).
async function carregarAlertas({ storeId = '', hoje }) {
  const metas = await lerMetas();
  const p = A.periodo('7d', hoje);
  const [atual, ant, { rows: ontem }] = await Promise.all([
    carregar({ de: p.de, ate: p.ate, storeId, metas }),
    carregar({ de: p.anterior.de, ate: p.anterior.ate, storeId, metas }),
    pool.query(`SELECT campaign_id, SUM(cost) AS cost FROM ads_item_dia WHERE dia = $1::date AND ($2::text = '' OR store_id::text = $2) GROUP BY 1`, [p.ate, String(storeId || '')]),
  ]);
  const antMap = new Map(ant.campanhas.map((c) => [String(c.campaign_id), c]));
  const ontemMap = new Map(ontem.map((r) => [String(r.campaign_id), n(r.cost)]));
  const camps = atual.campanhas.filter((c) => c.campaign_id).map((c) => ({
    campaign_id: c.campaign_id, nome: c.nome, loja: c.loja, status: c.status, daily_budget: c.daily_budget,
    atual: c, anterior: antMap.get(String(c.campaign_id)) || {}, ontem_investimento: ontemMap.get(String(c.campaign_id)) || 0,
  }));
  const prods = atual.produtos.map((x) => ({ item_id: x.item_id, titulo: x.titulo, loja: x.loja, investimento: x.investimento, lucro_apos_ads: x.lucro_apos_ads }));
  return { periodo: p, metas, alertas: A.alertas({ camps, prods }, metas) };
}

// Aba "💸 Gasto diário" (v197.45): investimento e faturamento total por dia × empresa — 2 GROUP BYs, montagem em adsAnalise.montarDiario.
async function diario({ de, ate }) {
  const [{ rows: ads }, { rows: fat }, { rows: lojas }] = await Promise.all([
    pool.query(`SELECT to_char(d.dia, 'YYYY-MM-DD') AS dia, d.store_id::text AS store_id, SUM(d.cost) AS cost, SUM(d.total_amount) AS fat_ads, SUM(d.units)::int AS vendas
                  FROM ads_item_dia d WHERE d.dia BETWEEN $1::date AND $2::date GROUP BY 1, 2`, [de, ate]),
    pool.query(`SELECT to_char((o.date_created AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS dia, o.store_id::text AS store_id, SUM(o.total_amount) AS fat
                  FROM orders o WHERE ${JANELA('$1', '$2')} AND o.status <> 'cancelled' AND o.store_id IN (SELECT id FROM vw_ml_stores)
                 GROUP BY 1, 2`, [de, ate]),
    pool.query(`SELECT id::text AS id, nickname FROM vw_ml_stores ORDER BY nickname`),
  ]);
  return A.montarDiario({ de, ate, ads, fat, lojas });
}

module.exports = { carregar, carregarAlertas, lerMetas, diario };
