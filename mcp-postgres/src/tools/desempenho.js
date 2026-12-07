// Desempenho — marketplaces (orders × período anterior de mesmo tamanho) e ADS do Mercado Livre
// (ads_item_dia = métricas diárias por anúncio; ads_campanhas = nome/status/orçamento/metas da campanha).
// ACOS = gasto ÷ receita do ADS × 100; ROAS = receita do ADS ÷ gasto; TACOS = gasto ÷ faturamento TOTAL (orders) × 100.
import { z } from 'zod';
import { consultaInterna, zPeriodo, zFiltros, periodo, filtroPedidos, JOIN_MK } from './comum.js';

const ro = { readOnlyHint: true, openWorldHint: false };
const diasEntre = (ini, fim) => Math.round((Date.parse(fim) - Date.parse(ini)) / 86400000) + 1;
const menosDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') - n * 86400000).toISOString().slice(0, 10);

export function registrarDesempenho(server, ctx, executar) {
  server.registerTool('marketplace_performance', {
    title: 'Desempenho por marketplace',
    description: 'Por marketplace: pedidos, faturamento, unidades, ticket médio, % de cancelamento, participação no faturamento e variação contra o período anterior de mesmo tamanho.',
    inputSchema: { ...zPeriodo, store_id: zFiltros.store_id },
    annotations: ro,
  }, (a) => executar('marketplace_performance', { args: a }, async () => {
    const p = periodo(a);
    const n = diasEntre(p.ini, p.fim);
    const ant = { ini: menosDias(p.ini, n), fim: menosDias(p.ini, 1) };
    const sql = (f) => `
      SELECT mk.code AS marketplace, count(*) FILTER (WHERE o.status <> 'cancelled') AS pedidos,
             round(COALESCE(sum(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0), 2) AS faturamento,
             COALESCE(sum(o.quantity) FILTER (WHERE o.status <> 'cancelled'), 0) AS unidades,
             round(100.0 * count(*) FILTER (WHERE o.status = 'cancelled') / NULLIF(count(*), 0), 2) AS pct_cancelados
        FROM orders o ${JOIN_MK} WHERE ${f.where} GROUP BY 1`;
    const fa = filtroPedidos(p, a), fb = filtroPedidos(ant, a);
    const [atual, anterior] = await Promise.all([consultaInterna(ctx, sql(fa), fa.params, 50), consultaInterna(ctx, sql(fb), fb.params, 50)]);
    const totalFat = atual.linhas.reduce((s, l) => s + Number(l.faturamento), 0);
    const var_ = (x, y) => (Number(y) > 0 ? Math.round((Number(x) / Number(y) - 1) * 1000) / 10 : null);
    const linhas = atual.linhas.map((l) => {
      const b = anterior.linhas.find((x) => x.marketplace === l.marketplace) || {};
      return { ...l, ticket_medio: Number(l.pedidos) ? Math.round(Number(l.faturamento) / Number(l.pedidos) * 100) / 100 : null,
        pct_faturamento: totalFat ? Math.round(Number(l.faturamento) / totalFat * 1000) / 10 : null,
        faturamento_anterior: b.faturamento ?? 0, var_faturamento_pct: var_(l.faturamento, b.faturamento),
        pedidos_anterior: b.pedidos ?? 0, var_pedidos_pct: var_(l.pedidos, b.pedidos) };
    }).sort((x, y) => Number(y.faturamento) - Number(x.faturamento));
    return { periodo: p, periodo_anterior: ant, linhas };
  }));

  server.registerTool('advertising_performance', {
    title: 'Desempenho de ADS (Mercado Livre)',
    description: 'Product Ads do ML por campanha, anúncio ou dia: gasto, impressões, cliques, CTR, CPC, receita e unidades do ADS, ACOS, ROAS — e no resumo o TACOS (gasto ÷ faturamento total das lojas no período).',
    inputSchema: { ...zPeriodo, store_id: zFiltros.store_id,
      agrupar: z.enum(['campanha', 'anuncio', 'dia']).default('campanha'),
      limite: z.number().int().min(1).max(500).default(50) },
    annotations: ro,
  }, (a) => executar('advertising_performance', { args: a }, async () => {
    const p = periodo(a);
    const params = [p.ini, p.fim];
    let w = 'd.dia BETWEEN $1::date AND $2::date';
    if (a.store_id) { params.push(a.store_id); w += ` AND d.store_id = $${params.length}::bigint`; }
    const met = `round(sum(d.cost), 2) AS gasto, sum(d.prints) AS impressoes, sum(d.clicks) AS cliques,
                 round(100.0 * sum(d.clicks) / NULLIF(sum(d.prints), 0), 2) AS ctr_pct,
                 round(sum(d.cost) / NULLIF(sum(d.clicks), 0), 2) AS cpc,
                 round(sum(d.total_amount), 2) AS receita_ads, sum(d.units) AS unidades_ads,
                 round(100 * sum(d.cost) / NULLIF(sum(d.total_amount), 0), 2) AS acos_pct,
                 round(sum(d.total_amount) / NULLIF(sum(d.cost), 0), 2) AS roas`;
    const grupo = {
      campanha: { sel: `d.campaign_id, max(c.nome) AS campanha, max(c.status) AS status, max(c.daily_budget) AS orcamento_dia, max(c.acos_target) AS acos_meta, max(c.roas_target) AS roas_meta, d.store_id`, by: 'd.campaign_id, d.store_id', ord: 'gasto DESC' },
      anuncio: { sel: `d.item_id, max(i.title) AS titulo, max(c.nome) AS campanha, d.store_id`, by: 'd.item_id, d.store_id', ord: 'gasto DESC' },
      dia: { sel: 'd.dia', by: 'd.dia', ord: 'd.dia' },
    }[a.agrupar];
    const det = await consultaInterna(ctx, `
      SELECT ${grupo.sel}, ${met}
        FROM ads_item_dia d LEFT JOIN ads_campanhas c ON c.campaign_id = d.campaign_id LEFT JOIN items i ON i.ml_id = d.item_id
       WHERE ${w} GROUP BY ${grupo.by} ORDER BY ${grupo.ord}`, params, a.limite);
    const res = await consultaInterna(ctx, `
      WITH ads AS (SELECT ${met} FROM ads_item_dia d WHERE ${w}),
           fat AS (SELECT round(COALESCE(sum(o.total_amount), 0), 2) AS faturamento_total FROM orders o
                    WHERE o.status <> 'cancelled' AND o.date_created >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
                      AND o.date_created < ($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'
                      AND COALESCE(o.marketplace_id, (SELECT id FROM marketplaces WHERE code = 'ML')) = (SELECT id FROM marketplaces WHERE code = 'ML')
                      ${a.store_id ? 'AND o.store_id = $3::bigint' : ''})
      SELECT ads.*, fat.faturamento_total, round(100 * ads.gasto / NULLIF(fat.faturamento_total, 0), 2) AS tacos_pct FROM ads, fat`, params, 1);
    return { periodo: p, resumo: res.linhas[0], agrupado_por: a.agrupar, total: det.linhas.length, cortado: det.cortado, linhas: det.linhas };
  }));
}
