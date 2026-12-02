// Reativar clientes (v196) — leitura do banco compartilhada entre GET /api/transmissao/reativar
// (aba "📣 Reativar" em Clientes) e o lembrete do worker (checkTransmissao). Só banco, sem ML.
// "Sumido" = par (comprador, loja) cuja ÚLTIMA compra não cancelada foi há 30+ dias (janela 365 d):
// o Canal de transmissão do ML é por loja, então quem sumiu da loja A conta pra A mesmo comprando na B.

const CTE = `
  WITH o AS (
    SELECT buyer_nickname, store_id, item_id, title, total_amount, date_created FROM vw_ml_orders
     WHERE status <> 'cancelled' AND buyer_nickname IS NOT NULL AND buyer_nickname <> ''
       AND ($1 = '' OR store_id = $1::bigint) AND date_created >= now() - interval '365 days'),
  c AS (
    SELECT buyer_nickname, store_id, COUNT(*)::int AS pedidos, SUM(total_amount) AS gasto, MAX(date_created) AS ultima, MIN(date_created) AS primeira,
           FLOOR(EXTRACT(EPOCH FROM now() - MAX(date_created)) / 86400)::int AS dias
      FROM o GROUP BY buyer_nickname, store_id HAVING MAX(date_created) < now() - interval '30 days'),
  bi AS (
    SELECT o.buyer_nickname, o.store_id, o.item_id, MAX(o.title) AS title, SUM(o.total_amount) AS v
      FROM o JOIN c USING (buyer_nickname, store_id) GROUP BY o.buyer_nickname, o.store_id, o.item_id)`;

// Ordem da lista (v196.1, pedido do usuário) — whitelist, nunca SQL vindo da tela.
const ORDENS = {
  valor: 'c.gasto DESC',
  mais_compras: 'c.pedidos DESC, c.gasto DESC',   // comprou mais vezes
  recente: 'c.primeira DESC',        // cliente mais recente = 1ª compra mais nova
  antigo: 'c.primeira ASC',          // cliente mais antigo = 1ª compra mais velha
  mais_dias: 'c.dias DESC, c.gasto DESC',
  menos_dias: 'c.dias ASC, c.gasto DESC',
};
const FAIXAS = { '30-60': 'c.dias < 60', '60-90': 'c.dias >= 60 AND c.dias < 90', '90+': 'c.dias >= 90' };

async function carregarReativar({ pool, storeId = '', limite = 300, ordem = 'valor', faixa = '' }) {
  const st = String(storeId || '');
  const orderBy = ORDENS[ordem] || ORDENS.valor, filtro = FAIXAS[faixa] ? `WHERE ${FAIXAS[faixa]}` : '';
  const [porLoja, clientes, produtos, envios] = await Promise.all([
    pool.query(`${CTE}
      SELECT c.store_id, s.nickname AS loja,
             COUNT(*) FILTER (WHERE dias < 60)::int AS a30, COUNT(*) FILTER (WHERE dias >= 60 AND dias < 90)::int AS a60,
             COUNT(*) FILTER (WHERE dias >= 90)::int AS a90, COALESCE(SUM(gasto), 0) AS gasto
        FROM c JOIN stores s ON s.id = c.store_id GROUP BY c.store_id, s.nickname ORDER BY COUNT(*) DESC`, [st]),
    pool.query(`${CTE},
      top AS (SELECT DISTINCT ON (buyer_nickname, store_id) buyer_nickname, store_id, title FROM bi ORDER BY buyer_nickname, store_id, v DESC)
      SELECT c.buyer_nickname AS nickname, c.store_id, s.nickname AS loja, c.pedidos, c.gasto, c.ultima, c.primeira, c.dias, top.title AS produto
        FROM c JOIN stores s ON s.id = c.store_id LEFT JOIN top USING (buyer_nickname, store_id)
       ${filtro} ORDER BY ${orderBy} LIMIT $2`, [st, limite]),
    pool.query(`${CTE}
      SELECT bi.item_id, MAX(bi.title) AS title, COUNT(DISTINCT bi.buyer_nickname)::int AS clientes, SUM(bi.v) AS valor,
             i.status, i.price, i.available_quantity, i.thumbnail, i.permalink, pm.em_promo, pm.desconto_pct
        FROM bi LEFT JOIN items i ON i.ml_id = bi.item_id LEFT JOIN promo_monitor pm ON pm.item_id = bi.item_id
       GROUP BY bi.item_id, i.status, i.price, i.available_quantity, i.thumbnail, i.permalink, pm.em_promo, pm.desconto_pct
       ORDER BY COUNT(DISTINCT bi.buyer_nickname) DESC, SUM(bi.v) DESC LIMIT 12`, [st]),
    pool.query(`SELECT DISTINCT ON (store_id) store_id, enviado_em, enviado_por, obs FROM transmissao_envios
                 WHERE ($1 = '' OR store_id = $1::bigint) ORDER BY store_id, enviado_em DESC`, [st]),
  ]);
  const ult = new Map(envios.rows.map((e) => [String(e.store_id), e]));
  return {
    lojas: porLoja.rows.map((l) => ({ ...l, gasto: Number(l.gasto), ultimo_envio: ult.get(String(l.store_id))?.enviado_em || null, ultimo_envio_por: ult.get(String(l.store_id))?.enviado_por || null })),
    clientes: clientes.rows.map((c) => ({ ...c, gasto: Number(c.gasto) })),
    produtos: produtos.rows.map((p) => ({ ...p, valor: Number(p.valor), price: p.price == null ? null : Number(p.price), desconto_pct: p.desconto_pct == null ? null : Number(p.desconto_pct) })),
  };
}

module.exports = { carregarReativar, ORDENS, FAIXAS };
