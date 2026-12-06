// Página "ADS Campanha ML" (v197.38) — cálculos PUROS (testados em test/adsAnalise.test.js):
// períodos, KPIs, classificação das campanhas, destaques por produto e alertas.
// Fontes: ads_item_dia (Product Ads, por dia/anúncio) · orders (faturamento TOTAL p/ TACOS) ·
// margem_vendas_memoria (margem REAL por venda: custo, imposto, tarifa, frete — a fórmula única de vendaMargem.js).
//
// Cuidado de leitura (pedido do usuário): "faturamento atribuído" é o que o ML ATRIBUI ao ADS (venda direta +
// indireta), NÃO é faturamento incremental nem dinheiro recebido. "Lucro após ADS" = margem de contribuição
// das vendas do anúncio no período (todas, já com custo/imposto/tarifa/frete) − investimento em ADS.
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const brl = (v) => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dec = (v, c = 1) => Number(v).toFixed(c).replace('.', ',');
const div = (a, b) => (Number(b) > 0 ? Number(a) / Number(b) : null);

// ROAS meta 20 (pedido do usuário: "ROAS abaixo de 20 deve ter alerta") → ACOS máximo coerente = 100 ÷ 20 = 5%.
const METAS_PADRAO = { acos_max: 5, roas_meta: 20, gasto_min_sem_venda: 20, cpc_alta_pct: 30, conv_queda_pct: 40 };
function lerMetas(valor) {
  let m = {};
  try { m = typeof valor === 'string' ? JSON.parse(valor || '{}') : (valor || {}); } catch (_) { m = {}; }
  const out = { ...METAS_PADRAO };
  for (const k of Object.keys(METAS_PADRAO)) if (Number(m[k]) > 0) out[k] = Number(m[k]);
  return out;
}

// ── Períodos (datas AAAA-MM-DD em São Paulo) ────────────────────────────────
const somaDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diasEntre = (de, ate) => Math.round((new Date(ate + 'T12:00:00Z') - new Date(de + 'T12:00:00Z')) / 86400000) + 1;
function periodo(chave, hoje, de = null, ate = null) {
  const ini = hoje.slice(0, 8) + '01';
  let p;
  switch (chave) {
    case 'hoje': p = { de: hoje, ate: hoje }; break;
    case 'ontem': p = { de: somaDias(hoje, -1), ate: somaDias(hoje, -1) }; break;
    case '15d': p = { de: somaDias(hoje, -15), ate: somaDias(hoje, -1) }; break;
    case '30d': p = { de: somaDias(hoje, -30), ate: somaDias(hoje, -1) }; break;
    case 'mes': p = { de: ini, ate: hoje }; break;
    case 'mes_ant': { const fimAnt = somaDias(ini, -1); p = { de: fimAnt.slice(0, 8) + '01', ate: fimAnt }; break; }
    case 'custom': if (/^\d{4}-\d{2}-\d{2}$/.test(de || '') && /^\d{4}-\d{2}-\d{2}$/.test(ate || '') && de <= ate) { p = { de, ate }; break; }
    // fallthrough
    default: p = { de: somaDias(hoje, -7), ate: somaDias(hoje, -1) }; chave = '7d';   // 7 dias FECHADOS
  }
  const dias = diasEntre(p.de, p.ate);
  return { chave, ...p, dias, anterior: { de: somaDias(p.de, -dias), ate: somaDias(p.de, -1) } };
}

// ── KPIs ─────────────────────────────────────────────────────────────────────
// a = somas { cost, total_amount, direct_amount, indirect_amount, units, prints, clicks } · fatTotal = faturamento total (orders)
function kpis(a = {}, fatTotal = null) {
  const cost = Number(a.cost) || 0, fat = Number(a.total_amount) || 0, units = Number(a.units) || 0;
  const prints = Number(a.prints) || 0, clicks = Number(a.clicks) || 0;
  const acos = div(cost * 100, fat), tacos = fatTotal != null ? div(cost * 100, fatTotal) : null;
  return {
    investimento: r2(cost), faturamento_ads: r2(fat), faturamento_direto: r2(a.direct_amount), faturamento_indireto: r2(a.indirect_amount),
    vendas: units, roas: div(fat, cost), acos, tacos, faturamento_total: fatTotal != null ? r2(fatTotal) : null,
    cpc: div(cost, clicks), ctr: div(clicks * 100, prints), impressoes: prints, cliques: clicks,
    conversoes: units, taxa_conversao: div(units * 100, clicks), investimento_por_venda: div(cost, units),
  };
}
function variacao(atual, anterior) {
  const v = {};
  for (const k of Object.keys(atual)) {
    const a = atual[k], b = anterior && anterior[k];
    v[k] = a != null && b != null && Number(b) !== 0 ? Math.round(((Number(a) - Number(b)) / Math.abs(Number(b))) * 1000) / 10 : null;
  }
  return v;
}

// ── Classificação das campanhas ──────────────────────────────────────────────
// c: { investimento, faturamento_ads, vendas, roas, acos, mc_pct (margem de contribuição % ponderada dos produtos,
//      null = sem custo cadastrado), lucro_ads (Σ faturamento atribuído × MC% − investimento), cobertura_margem (0..1),
//      share_investimento (0..1 do total do período), dias }
// Regra (business-rules.md): a MARGEM manda — ACOS acima da MC% = o ADS come o lucro da venda.
function classificar(c, metas = METAS_PADRAO) {
  const inv = Number(c.investimento) || 0, vendas = Number(c.vendas) || 0;
  if (inv <= 0) return { classe: 'SEM_GASTO', motivo: 'sem investimento no período' };
  if (vendas === 0) {
    return inv >= metas.gasto_min_sem_venda
      ? { classe: 'SEM_RESULTADO', motivo: `investiu ${brl(inv)} sem venda atribuída` }
      : { classe: 'MANTER', motivo: 'pouco investimento ainda — acompanhar' };
  }
  const temMargem = c.mc_pct != null && (c.cobertura_margem == null || c.cobertura_margem >= 0.5);
  const acos = Number(c.acos), roas = Number(c.roas) || 0;
  if (temMargem && (Number(c.lucro_ads) < 0 || acos > Number(c.mc_pct))) {
    return { classe: 'PREJUIZO', motivo: `ACOS ${dec(acos, 1)}% acima da margem de contribuição ${dec(Number(c.mc_pct), 1)}% — o ADS consome o lucro` };
  }
  const limiteAcos = temMargem ? Math.min(metas.acos_max, Number(c.mc_pct) * 0.6) : metas.acos_max;
  const vendasConsistentes = vendas >= Math.max(3, Math.ceil((Number(c.dias) || 7) / 3));
  if (roas >= metas.roas_meta && acos <= limiteAcos && vendasConsistentes && (!temMargem || Number(c.lucro_ads) > 0)) {
    return { classe: 'ESCALA', motivo: `ROAS ${dec(roas, 1)} · ACOS ${dec(acos, 1)}%${temMargem ? ` com margem ${dec(Number(c.mc_pct), 1)}%` : ''} · ${vendas} vendas` };
  }
  const caro = (Number(c.share_investimento) || 0) >= 0.1 || inv >= 100;
  if (caro && (roas < metas.roas_meta || acos > metas.acos_max)) {
    return { classe: 'OTIMIZAR', motivo: `investimento alto (${((Number(c.share_investimento) || 0) * 100).toFixed(0)}% do total) com ROAS ${dec(roas, 1)} abaixo da meta ${metas.roas_meta}` };
  }
  return { classe: 'MANTER', motivo: `ROAS ${dec(roas, 1)} · ACOS ${dec(acos, 1)}% — acompanhar` };
}

// ── Destaques por produto ────────────────────────────────────────────────────
// p: { investimento, vendas, roas, acos, impressoes, cliques, ctr, taxa_conversao, mc_pct, lucro_apos_ads }
// ctx: { p75Investimento }
function destaques(p, metas = METAS_PADRAO, ctx = {}) {
  const f = [];
  const inv = Number(p.investimento) || 0, vendas = Number(p.vendas) || 0, roas = Number(p.roas) || 0;
  if (vendas >= 3 && inv > 0 && roas >= metas.roas_meta * 2) f.push('eficiente');                         // vende bem gastando pouco
  if (inv >= Math.max(metas.gasto_min_sem_venda, Number(ctx.p75Investimento) || 0) && vendas <= 1) f.push('gasta_vende_pouco');
  if ((Number(p.impressoes) || 0) >= 1000 && p.ctr != null && Number(p.ctr) < 0.3) f.push('impressao_sem_clique');
  if ((Number(p.cliques) || 0) >= 50 && p.taxa_conversao != null && Number(p.taxa_conversao) < 1) f.push('clique_sem_conversao');
  if (roas >= metas.roas_meta && p.mc_pct != null && (Number(p.acos) > Number(p.mc_pct) || Number(p.lucro_apos_ads) < 0)) f.push('roas_bom_margem_ruim');
  if (p.lucro_apos_ads != null && Number(p.lucro_apos_ads) < 0 && inv > 0) f.push('prejuizo_apos_ads');
  return f;
}

// ── Alertas (7 dias fechados × 7 anteriores; "ontem" p/ orçamento) ──────────
// camps: [{ campaign_id, nome, loja, status, daily_budget, atual:{kpis}, anterior:{kpis}, ontem_investimento, mc_pct, lucro_ads, classe }]
// prods: [{ item_id, titulo, loja, investimento, lucro_apos_ads }]
function alertas({ camps = [], prods = [] }, metas = METAS_PADRAO) {
  const L = [];
  for (const c of camps) {
    const a = c.atual || {}, b = c.anterior || {}, nome = c.nome || `Campanha ${c.campaign_id}`;
    const base = { campaign_id: c.campaign_id, nome, loja: c.loja };
    if (Number(c.daily_budget) > 0 && Number(c.ontem_investimento) > Number(c.daily_budget) * 1.1) {
      L.push({ ...base, tipo: 'acima_orcamento', nivel: 'alto', texto: `gastou ${brl(c.ontem_investimento)} ontem — orçamento ${brl(c.daily_budget)}/dia` });
    }
    if (!(Number(a.investimento) > 0)) continue;
    if (Number(a.vendas) === 0 && Number(a.investimento) >= metas.gasto_min_sem_venda) {
      L.push({ ...base, tipo: 'sem_vendas', nivel: 'alto', texto: `${brl(a.investimento)} em 7 dias sem nenhuma venda atribuída` });
      continue;
    }
    // ROAS e ACOS medem a mesma coisa (ROAS 20 = ACOS 5%): um alerta só por campanha — ROAS baixo (com o ACOS no texto);
    // ACOS acima do limite só aparece sozinho se o usuário configurar metas que não batem entre si.
    const roasBaixo = a.roas != null && Number(a.investimento) >= metas.gasto_min_sem_venda && Number(a.roas) < metas.roas_meta;
    if (roasBaixo) {
      L.push({ ...base, tipo: 'roas_baixo', nivel: 'medio', texto: `ROAS ${dec(Number(a.roas), 1)} abaixo da meta ${metas.roas_meta}${a.acos != null ? ` (ACOS ${dec(Number(a.acos), 1)}% · limite ${metas.acos_max}%)` : ''}` });
    } else if (a.acos != null && Number(a.investimento) >= metas.gasto_min_sem_venda && Number(a.acos) > metas.acos_max) {
      L.push({ ...base, tipo: 'acos_alto', nivel: 'medio', texto: `ACOS ${dec(Number(a.acos), 1)}% acima do limite ${metas.acos_max}%` });
    }
    if (a.cpc != null && b.cpc != null && Number(a.cliques) >= 30 && Number(a.cpc) > Number(b.cpc) * (1 + metas.cpc_alta_pct / 100)) {
      L.push({ ...base, tipo: 'cpc_alta', nivel: 'medio', texto: `CPC subiu de R$ ${dec(Number(b.cpc), 2)} para R$ ${dec(Number(a.cpc), 2)}` });
    }
    if (a.taxa_conversao != null && b.taxa_conversao != null && Number(a.cliques) >= 50 && Number(a.taxa_conversao) < Number(b.taxa_conversao) * (1 - metas.conv_queda_pct / 100)) {
      L.push({ ...base, tipo: 'conversao_queda', nivel: 'medio', texto: `conversão caiu de ${dec(Number(b.taxa_conversao), 1)}% para ${dec(Number(a.taxa_conversao), 1)}%` });
    }
  }
  for (const p of prods) {
    if (p.lucro_apos_ads != null && Number(p.lucro_apos_ads) < 0 && Number(p.investimento) >= metas.gasto_min_sem_venda) {
      L.push({ item_id: p.item_id, nome: p.titulo, loja: p.loja, tipo: 'margem_negativa', nivel: 'alto', texto: `lucro após ADS de ${brl(p.lucro_apos_ads)} (investiu ${brl(p.investimento)})` });
    }
  }
  const ordem = { alto: 0, medio: 1 };
  return L.sort((x, y) => ordem[x.nivel] - ordem[y.nivel]);
}

const ROTULO_ALERTA = { acima_orcamento: '💸 Acima do orçamento', sem_vendas: '🚫 Sem vendas', roas_baixo: '📉 ROAS abaixo da meta', acos_alto: '🔺 ACOS acima do limite',
  cpc_alta: '💲 CPC subiu', conversao_queda: '🔻 Conversão caiu', margem_negativa: '🩸 Margem negativa após ADS' };
function textoTelegram(lista, { loja = 'todas as contas' } = {}) {
  if (!lista.length) return '';
  const L = [`📣 <b>ADS Campanha ML — alertas</b> (${lista.length}) · ${loja}`, '<i>7 dias fechados × 7 anteriores</i>', ''];
  lista.slice(0, 15).forEach((a) => L.push(`${ROTULO_ALERTA[a.tipo] || a.tipo} · <b>${String(a.nome || '').replace(/[<>&]/g, '').slice(0, 60)}</b>${a.loja ? ` (${a.loja})` : ''}\n   ${a.texto}`));
  if (lista.length > 15) L.push(`… +${lista.length - 15} na página ADS Campanha ML`);
  return L.join('\n');
}

function percentil(valores, p) {
  const v = valores.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return 0;
  return v[Math.min(v.length - 1, Math.floor((p / 100) * v.length))];
}

// ── Gasto diário (aba "💸 Gasto diário", v197.45) ── junta, por dia e por empresa, o investimento em ADS
// (ads_item_dia) e o faturamento TOTAL de vendas (orders, todas — base do TACOS). Dias sem dado viram zero (a
// linha do gráfico não "pula" dias). Só empresas com investimento no período entram (as 3 que anunciam).
//   ads: [{dia, store_id, cost, fat_ads, vendas}]  fat: [{dia, store_id, fat}]  lojas: [{id, nickname}]
function montarDiario({ de, ate, ads = [], fat = [], lojas = [] }) {
  const nome = new Map(lojas.map((l) => [String(l.id), l.nickname || String(l.id)]));
  const chave = (d, s) => `${d}|${s}`;
  const A = new Map(), F = new Map(), invLoja = new Map();
  for (const r of ads) { const k = chave(r.dia, r.store_id); const o = A.get(k) || { inv: 0, fatAds: 0, vendas: 0 };
    o.inv += Number(r.cost) || 0; o.fatAds += Number(r.fat_ads) || 0; o.vendas += Number(r.vendas) || 0; A.set(k, o);
    invLoja.set(String(r.store_id), (invLoja.get(String(r.store_id)) || 0) + (Number(r.cost) || 0)); }
  for (const r of fat) F.set(chave(r.dia, r.store_id), (F.get(chave(r.dia, r.store_id)) || 0) + (Number(r.fat) || 0));
  const ids = [...invLoja.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const dias = [];
  for (let d = de, n = 0; d <= ate && n < 400; d = somaDias(d, 1), n++) {
    const por = {}, tot = { investimento: 0, fat_total: 0, fat_ads: 0, vendas: 0 };
    for (const id of ids) {
      const a = A.get(chave(d, id)) || { inv: 0, fatAds: 0, vendas: 0 }, f = F.get(chave(d, id)) || 0;
      por[id] = { investimento: r2(a.inv), fat_total: r2(f), fat_ads: r2(a.fatAds), vendas: a.vendas, tacos: div(a.inv * 100, f) };
      tot.investimento += a.inv; tot.fat_total += f; tot.fat_ads += a.fatAds; tot.vendas += a.vendas;
    }
    dias.push({ dia: d, por_loja: por, total: { investimento: r2(tot.investimento), fat_total: r2(tot.fat_total), fat_ads: r2(tot.fat_ads), vendas: tot.vendas,
      tacos: div(tot.investimento * 100, tot.fat_total), acos: div(tot.investimento * 100, tot.fat_ads) } });
  }
  const lojasOut = ids.map((id) => {
    const inv = dias.reduce((s, x) => s + x.por_loja[id].investimento, 0), f = dias.reduce((s, x) => s + x.por_loja[id].fat_total, 0);
    return { id, nome: nome.get(id) || id, investimento: r2(inv), fat_total: r2(f), tacos: div(inv * 100, f) };
  });
  const inv = dias.reduce((s, x) => s + x.total.investimento, 0), ft = dias.reduce((s, x) => s + x.total.fat_total, 0);
  const comGasto = dias.filter((x) => x.total.investimento > 0);
  const maior = dias.reduce((m, x) => (!m || x.total.investimento > m.total.investimento ? x : m), null);
  return { de, ate, lojas: lojasOut, dias,
    totais: { investimento: r2(inv), fat_total: r2(ft), tacos: div(inv * 100, ft), dias: dias.length, dias_com_gasto: comGasto.length,
      media_dia: comGasto.length ? r2(inv / comGasto.length) : 0, maior_dia: maior && maior.total.investimento > 0 ? { dia: maior.dia, investimento: maior.total.investimento } : null } };
}

module.exports = { montarDiario, METAS_PADRAO, lerMetas, periodo, kpis, variacao, classificar, destaques, alertas, textoTelegram, ROTULO_ALERTA, percentil, r2, div };
