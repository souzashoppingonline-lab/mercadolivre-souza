// Ferramentas de estoque — tabelas reais: items (available_quantity, status, logistic_type, cost, price) + orders (ritmo).
// Ritmo = unidades vendidas (não canceladas) nos últimos 30 dias ÷ 30. Cobertura = estoque ÷ ritmo (dias).
import { z } from 'zod';
import { consultaInterna, zFiltros } from './comum.js';

const ro = { readOnlyHint: true, openWorldHint: false };

const BASE = `
  WITH v AS (
    SELECT item_id, sum(quantity) AS vendidas_30d, max(date_created) AS ultima_venda
      FROM orders WHERE status <> 'cancelled' AND date_created >= now() - interval '30 days' GROUP BY item_id),
  i AS (
    SELECT it.ml_id, it.title, it.store_id, s.nickname AS loja, mk.code AS marketplace, it.status, it.logistic_type,
           it.available_quantity AS estoque, it.price, it.cost,
           COALESCE(v.vendidas_30d, 0) AS vendidas_30d, v.ultima_venda,
           round(COALESCE(v.vendidas_30d, 0) / 30.0, 2) AS ritmo_dia,
           CASE WHEN COALESCE(v.vendidas_30d, 0) > 0 THEN round(it.available_quantity / (v.vendidas_30d / 30.0), 1) END AS cobertura_dias
      FROM items it
      LEFT JOIN v ON v.item_id = it.ml_id
      LEFT JOIN stores s ON s.id = it.store_id
      LEFT JOIN marketplaces mk ON mk.id = COALESCE(it.marketplace_id, (SELECT id FROM marketplaces WHERE code = 'ML')))`;

export function registrarEstoque(server, ctx, executar) {
  server.registerTool('inventory_status', {
    title: 'Situação do estoque',
    description: 'Anúncios com estoque, vendas de 30 dias, ritmo/dia e cobertura em dias. situacao: sem_estoque (ativo ou pausado com 0 un e vendeu em 30d), baixo (cobertura ≤ dias_cobertura), parado (tem estoque e 0 venda em 30d), todos.',
    inputSchema: { ...zFiltros,
      situacao: z.enum(['baixo', 'sem_estoque', 'parado', 'todos']).default('baixo'),
      dias_cobertura: z.number().min(1).max(180).default(15).describe('Limite de "estoque baixo" em dias'),
      limite: z.number().int().min(1).max(500).default(100) },
    annotations: ro,
  }, (a) => executar('inventory_status', { args: a }, async () => {
    const params = [];
    const w = [];
    if (a.store_id) { params.push(a.store_id); w.push(`store_id = $${params.length}::bigint`); }
    if (a.marketplace) { params.push(a.marketplace); w.push(`marketplace = $${params.length}`); }
    if (a.situacao === 'baixo') { params.push(a.dias_cobertura); w.push(`status = 'active' AND cobertura_dias IS NOT NULL AND cobertura_dias <= $${params.length}`); }
    if (a.situacao === 'sem_estoque') w.push("status IN ('active', 'paused') AND estoque = 0 AND vendidas_30d > 0");
    if (a.situacao === 'parado') w.push("status = 'active' AND estoque > 0 AND vendidas_30d = 0");
    if (!w.length) w.push('true');
    const ordem = { baixo: 'cobertura_dias ASC', sem_estoque: 'vendidas_30d DESC', parado: 'estoque * COALESCE(cost, price) DESC NULLS LAST', todos: 'vendidas_30d DESC' }[a.situacao];
    const r = await consultaInterna(ctx, `${BASE}
      SELECT ml_id AS item_id, title AS titulo, loja, marketplace, status, logistic_type, estoque, vendidas_30d, ritmo_dia,
             cobertura_dias, ultima_venda, price AS preco, cost AS custo
        FROM i WHERE ${w.join(' AND ')} ORDER BY ${ordem}`, params, a.limite);
    return { situacao: a.situacao, total: r.linhas.length, cortado: r.cortado, linhas: r.linhas };
  }));

  server.registerTool('inventory_by_account', {
    title: 'Estoque por conta',
    description: 'Por loja/conta e tipo de logística (Full × próprio): anúncios ativos, unidades em estoque, valor do estoque a custo e a preço de venda, anúncios sem estoque e sem custo cadastrado.',
    inputSchema: { ...zFiltros },
    annotations: ro,
  }, (a) => executar('inventory_by_account', { args: a }, async () => {
    const params = [];
    const w = ["status IN ('active', 'paused')"];
    if (a.store_id) { params.push(a.store_id); w.push(`store_id = $${params.length}::bigint`); }
    if (a.marketplace) { params.push(a.marketplace); w.push(`marketplace = $${params.length}`); }
    const r = await consultaInterna(ctx, `${BASE}
      SELECT store_id, loja, marketplace,
             CASE WHEN logistic_type = 'fulfillment' THEN 'Full' ELSE 'próprio' END AS estoque_em,
             count(*) FILTER (WHERE status = 'active') AS anuncios_ativos,
             COALESCE(sum(estoque), 0) AS unidades,
             round(COALESCE(sum(estoque * cost), 0), 2) AS valor_a_custo,
             round(COALESCE(sum(estoque * price), 0), 2) AS valor_a_preco,
             count(*) FILTER (WHERE estoque = 0) AS sem_estoque,
             count(*) FILTER (WHERE cost IS NULL AND estoque > 0) AS sem_custo_cadastrado,
             COALESCE(sum(vendidas_30d), 0) AS vendidas_30d
        FROM i WHERE ${w.join(' AND ')}
       GROUP BY 1, 2, 3, 4 ORDER BY valor_a_preco DESC`, params, 200);
    return { linhas: r.linhas };
  }));
}
