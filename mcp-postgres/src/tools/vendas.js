// Ferramentas de vendas — tabelas reais: orders (1 linha por pedido, PK ml_id), marketplaces, stores, store_metrics, items.
// Regras do projeto (.claude/finance.md): faturamento = SUM(total_amount) dos pedidos com status <> 'cancelled';
// pedido sem marketplace_id = ML. MARGEM NÃO é calculada aqui — a fórmula única fica no backend (vendaMargem.js).
import { z } from 'zod';
import { consultaInterna, zPeriodo, zFiltros, periodo, filtroPedidos, JOIN_MK, TZ } from './comum.js';

const ro = { readOnlyHint: true, openWorldHint: false };
const zLimite = z.number().int().min(1).max(500).default(50);

export function registrarVendas(server, ctx, executar) {
  server.registerTool('sales_summary', {
    title: 'Resumo de vendas',
    description: 'Pedidos, faturamento (sem cancelados), unidades, ticket médio e cancelamentos no período — total e por dia/semana/mês. Datas no horário de Brasília.',
    inputSchema: { ...zPeriodo, ...zFiltros, agrupar: z.enum(['dia', 'semana', 'mes', 'nenhum']).default('dia') },
    annotations: ro,
  }, (a) => executar('sales_summary', { args: a }, async () => {
    const p = periodo(a);
    const { where, params } = filtroPedidos(p, a);
    const agg = `count(*) FILTER (WHERE o.status <> 'cancelled') AS pedidos,
                 round(COALESCE(sum(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0), 2) AS faturamento,
                 COALESCE(sum(o.quantity) FILTER (WHERE o.status <> 'cancelled'), 0) AS unidades,
                 round(COALESCE(sum(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0) / NULLIF(count(*) FILTER (WHERE o.status <> 'cancelled'), 0), 2) AS ticket_medio,
                 count(*) FILTER (WHERE o.status = 'cancelled') AS cancelados,
                 round(COALESCE(sum(o.total_amount) FILTER (WHERE o.status = 'cancelled'), 0), 2) AS valor_cancelado`;
    const total = await consultaInterna(ctx, `SELECT ${agg} FROM orders o ${JOIN_MK} WHERE ${where}`, params, 1);
    let serie = null;
    if (a.agrupar !== 'nenhum') {
      const trunc = { dia: 'day', semana: 'week', mes: 'month' }[a.agrupar];
      serie = (await consultaInterna(ctx, `SELECT date_trunc('${trunc}', o.date_created AT TIME ZONE '${TZ}')::date AS periodo, ${agg}
          FROM orders o ${JOIN_MK} WHERE ${where} GROUP BY 1 ORDER BY 1`, params, 500)).linhas;
    }
    return { periodo: p, filtros: { store_id: a.store_id || 'todas', marketplace: a.marketplace || 'todos' }, total: total.linhas[0], serie };
  }));

  server.registerTool('sales_by_product', {
    title: 'Vendas por produto (anúncio)',
    description: 'Ranking de anúncios no período: pedidos, unidades, faturamento, preço médio, % do faturamento, estoque atual e status do anúncio (items).',
    inputSchema: { ...zPeriodo, ...zFiltros, ordenar: z.enum(['faturamento', 'unidades', 'pedidos']).default('faturamento'), limite: zLimite },
    annotations: ro,
  }, (a) => executar('sales_by_product', { args: a }, async () => {
    const p = periodo(a);
    const { where, params } = filtroPedidos(p, a);
    const r = await consultaInterna(ctx, `
      WITH v AS (
        SELECT o.item_id, max(o.title) AS titulo, mk.code AS marketplace, o.store_id,
               count(*) AS pedidos, sum(o.quantity) AS unidades, round(sum(o.total_amount), 2) AS faturamento
          FROM orders o ${JOIN_MK}
         WHERE ${where} AND o.status <> 'cancelled'
         GROUP BY o.item_id, mk.code, o.store_id)
      SELECT v.item_id, v.titulo, v.marketplace, v.store_id, s.nickname AS loja, v.pedidos, v.unidades, v.faturamento,
             round(v.faturamento / NULLIF(v.unidades, 0), 2) AS preco_medio,
             round(100 * v.faturamento / NULLIF(sum(v.faturamento) OVER (), 0), 2) AS pct_faturamento,
             i.available_quantity AS estoque_atual, i.status AS status_anuncio, i.logistic_type
        FROM v LEFT JOIN items i ON i.ml_id = v.item_id LEFT JOIN stores s ON s.id = v.store_id
       ORDER BY v.${a.ordenar} DESC NULLS LAST`, params, a.limite);
    return { periodo: p, total: r.linhas.length, cortado: r.cortado, linhas: r.linhas };
  }));

  server.registerTool('orders_analysis', {
    title: 'Análise de pedidos',
    description: 'Quebra dos pedidos do período por uma dimensão: status, logística (shipping_type), hora do dia, dia da semana, estado do comprador, motivo de cancelamento ou status de envio.',
    inputSchema: { ...zPeriodo, ...zFiltros,
      dimensao: z.enum(['status', 'logistica', 'hora', 'dia_semana', 'estado', 'cancelamento', 'status_envio']).default('status') },
    annotations: ro,
  }, (a) => executar('orders_analysis', { args: a }, async () => {
    const p = periodo(a);
    const { where, params } = filtroPedidos(p, a);
    const dim = {
      status: 'o.status',
      logistica: "COALESCE(o.shipping_type, '(sem)')",
      hora: `extract(hour FROM o.date_created AT TIME ZONE '${TZ}')::int`,
      dia_semana: `to_char(o.date_created AT TIME ZONE '${TZ}', 'ID-Dy')`,
      estado: "COALESCE(o.buyer_state_name, '(sem estado)')",
      cancelamento: "COALESCE(o.cancel_reason, '(sem motivo)') || COALESCE(' · por ' || o.cancelled_by, '')",
      status_envio: "COALESCE(o.shipping_status, '(sem)')",
    }[a.dimensao];
    const soCancelados = a.dimensao === 'cancelamento' ? "AND o.status = 'cancelled'" : '';
    const r = await consultaInterna(ctx, `
      SELECT ${dim} AS grupo, count(*) AS pedidos,
             count(*) FILTER (WHERE o.status = 'cancelled') AS cancelados,
             COALESCE(sum(o.quantity), 0) AS unidades, round(COALESCE(sum(o.total_amount), 0), 2) AS valor,
             round(100.0 * count(*) / NULLIF(sum(count(*)) OVER (), 0), 2) AS pct_pedidos
        FROM orders o ${JOIN_MK} WHERE ${where} ${soCancelados}
       GROUP BY 1 ORDER BY ${['hora', 'dia_semana'].includes(a.dimensao) ? '1' : '2 DESC'}`, params, 500);
    return { periodo: p, dimensao: a.dimensao, linhas: r.linhas };
  }));

  server.registerTool('accounts_summary', {
    title: 'Resumo por conta/loja',
    description: 'Cada loja/conta: marketplace, reputação (último store_metrics), anúncios ativos, pedidos, faturamento, unidades e % de cancelamento no período. Não expõe tokens.',
    inputSchema: { ...zPeriodo },
    annotations: ro,
  }, (a) => executar('accounts_summary', { args: a }, async () => {
    const p = periodo(a);
    const { where, params } = filtroPedidos(p, {});
    const r = await consultaInterna(ctx, `
      WITH v AS (
        SELECT o.store_id, count(*) FILTER (WHERE o.status <> 'cancelled') AS pedidos,
               round(COALESCE(sum(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0), 2) AS faturamento,
               COALESCE(sum(o.quantity) FILTER (WHERE o.status <> 'cancelled'), 0) AS unidades,
               round(100.0 * count(*) FILTER (WHERE o.status = 'cancelled') / NULLIF(count(*), 0), 2) AS pct_cancelados
          FROM orders o ${JOIN_MK} WHERE ${where} GROUP BY o.store_id),
      m AS (SELECT DISTINCT ON (store_id) store_id, level_id, power_seller_status, claims_pct, delayed_pct, cancellations_pct, collected_at
              FROM store_metrics ORDER BY store_id, collected_at DESC),
      a AS (SELECT store_id, count(*) FILTER (WHERE status = 'active') AS anuncios_ativos FROM items GROUP BY store_id)
      SELECT s.id AS store_id, s.nickname AS loja, mk.code AS marketplace,
             COALESCE(m.level_id, s.level_id) AS reputacao, m.power_seller_status AS mercadolider,
             m.claims_pct AS pct_reclamacoes, m.delayed_pct AS pct_atrasos, m.cancellations_pct AS pct_cancelamentos_ml, m.collected_at AS metricas_em,
             COALESCE(a.anuncios_ativos, 0) AS anuncios_ativos,
             COALESCE(v.pedidos, 0) AS pedidos, COALESCE(v.faturamento, 0) AS faturamento, COALESCE(v.unidades, 0) AS unidades, v.pct_cancelados
        FROM stores s
        LEFT JOIN marketplaces mk ON mk.id = COALESCE(s.marketplace_id, (SELECT id FROM marketplaces WHERE code = 'ML'))
        LEFT JOIN v ON v.store_id = s.id LEFT JOIN m ON m.store_id = s.id LEFT JOIN a ON a.store_id = s.id
       ORDER BY COALESCE(v.faturamento, 0) DESC`, params, 200);
    return { periodo: p, linhas: r.linhas };
  }));
}
