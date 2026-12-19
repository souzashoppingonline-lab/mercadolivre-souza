// Painel Vendas por Estado (Inteligência de Negócio) — para onde vão as vendas,
// base para estimar DIFAL num eventual Lucro Real. Só LEITURA do Postgres; o
// estado vem de `orders.buyer_state_name` (ML: do envio; Shopee: só com
// SHOPEE_ESTADO_COMPRADOR=true). Pedido sem estado entra nos totais e aparece em
// "sem estado" por marketplace — nunca é chutado. Amazon (legado) fica de fora,
// como no resto dos painéis. Montado em /api/vendas-estado. Ver .claude/api.md.
const express = require('express');
const pool = require('../db/pool');
const trib = require('../tributario');

const router = express.Router();

const PERIODOS = new Set(['hoje', 'ontem', '7', '30', '90']);
const NOMES_MP = { ML: 'Mercado Livre', SHOPEE: 'Shopee', TIKTOK: 'TikTok Shop' };
const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

// Janela do período e a de comparação (mesmo tamanho, imediatamente antes; "hoje"
// compara com ontem ATÉ O MESMO HORÁRIO). Tudo no fuso de São Paulo.
const JANELA = `
  WITH b AS (SELECT date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo' AS h0)
  SELECT CASE $1::text WHEN 'hoje' THEN h0 WHEN 'ontem' THEN h0 - interval '1 day' ELSE h0 - ($2::int - 1) * interval '1 day' END AS ini,
         CASE $1::text WHEN 'ontem' THEN h0 ELSE now() END AS fim,
         CASE $1::text WHEN 'hoje' THEN h0 - interval '1 day' WHEN 'ontem' THEN h0 - interval '2 days' ELSE h0 - (2 * $2::int - 1) * interval '1 day' END AS c_ini,
         CASE $1::text WHEN 'hoje' THEN now() - interval '1 day' WHEN 'ontem' THEN h0 - interval '1 day' ELSE h0 - ($2::int - 1) * interval '1 day' END AS c_fim
    FROM b`;

async function janela(periodo) {
  // dias vai como inteiro à parte (não "$1::int"): o Postgres pode pré-calcular um
  // ramo do CASE com constante e quebrar no cast de 'hoje'.
  const dias = /^\d+$/.test(periodo) ? Number(periodo) : 1;
  const { rows: [j] } = await pool.query(JANELA, [periodo, dias]);
  return j;
}
const FILTRO_MP = `COALESCE(m.code, 'ML') != 'AMAZON' AND ($3::text = '' OR COALESCE(m.code, 'ML') = $3)`;

async function montar(periodo, mp) {
  const j = await janela(periodo);
  const [{ rows }, { rows: [cmp] }, { rows: frete }] = await Promise.all([
    pool.query(
      `SELECT COALESCE(m.code, 'ML') AS mp, COALESCE(s.nickname, '—') AS loja, NULLIF(TRIM(o.buyer_state_name), '') AS estado,
              COUNT(*)::int AS pedidos, COALESCE(SUM(o.quantity), 0)::int AS unidades, COALESCE(SUM(o.total_amount), 0) AS fat
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id LEFT JOIN stores s ON s.id = o.store_id
        WHERE o.status != 'cancelled' AND o.date_created >= $1 AND o.date_created < $2 AND ${FILTRO_MP}
        GROUP BY 1, 2, 3`, [j.ini, j.fim, mp]),
    pool.query(
      `SELECT COUNT(*)::int AS pedidos, COALESCE(SUM(o.total_amount), 0) AS fat
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
        WHERE o.status != 'cancelled' AND o.date_created >= $1 AND o.date_created < $2 AND ${FILTRO_MP}`, [j.c_ini, j.c_fim, mp]),
    // Frete pago pelo vendedor, POR ENVIO (vários pedidos do mesmo carrinho dividem
    // um envio — somar por pedido contaria o frete de novo). Edição manual vence o
    // valor do envio (mesma regra do Resumo por Venda). Só envios com frete conhecido.
    // Só ML: a Shopee grava shipping_seller_cost = 0 (não é frete real). No Flex o ML
    // cobra R$ 0 do vendedor — o motoboy não entra aqui (ver business-rules.md, v85).
    pool.query(
      `SELECT estado, COUNT(*)::int AS envios, SUM(custo) AS frete, SUM(fat) AS fat FROM (
         SELECT COALESCE(o.shipping_id, o.ml_id) AS env, MAX(NULLIF(TRIM(o.buyer_state_name), '')) AS estado,
                MAX(COALESCE(o.frete_vendedor_manual, o.shipping_seller_cost)) AS custo, SUM(o.total_amount) AS fat
           FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
          WHERE o.status != 'cancelled' AND o.date_created >= $1 AND o.date_created < $2 AND ${FILTRO_MP} AND COALESCE(m.code, 'ML') = 'ML'
          GROUP BY 1 HAVING MAX(COALESCE(o.frete_vendedor_manual, o.shipping_seller_cost)) IS NOT NULL) x
        GROUP BY estado`, [j.ini, j.fim, mp]),
  ]);
  return agregar(rows, cmp, j, periodo, mp, frete);
}

// Parte pura (testada em test/vendasEstado.test.js): linhas mp×loja×estado → painel.
function agregar(rows, cmp, j, periodo, mp, frete = []) {
  const porUf = new Map(), porMp = new Map(), porLoja = new Map(), semPorMp = new Map();
  let totP = 0, totF = 0;
  const soma = (map, key, base, p, f, u) => { const o = map.get(key) || { ...base, pedidos: 0, unidades: 0, fat: 0 }; o.pedidos += p; o.unidades += u; o.fat += f; map.set(key, o); };
  for (const r of rows) {
    const p = r.pedidos, f = Number(r.fat), u = Number(r.unidades || 0);
    totP += p; totF += f;
    soma(porMp, r.mp, { codigo: r.mp, nome: NOMES_MP[r.mp] || r.mp }, p, f, u);
    soma(porLoja, r.mp + '|' + r.loja, { loja: r.loja, marketplace: NOMES_MP[r.mp] || r.mp }, p, f, u);
    const uf = trib.ufDe(r.estado);
    if (uf) soma(porUf, uf, { uf, nome: trib.UFS[uf] }, p, f, u);
    else soma(semPorMp, r.mp, { codigo: r.mp, nome: NOMES_MP[r.mp] || r.mp }, p, f, u);
  }
  const fretePorUf = new Map();
  for (const r of frete) {
    const uf = trib.ufDe(r.estado); if (!uf) continue;
    const o = fretePorUf.get(uf) || { envios: 0, frete: 0, fat: 0 };
    o.envios += r.envios; o.frete += Number(r.frete); o.fat += Number(r.fat); fretePorUf.set(uf, o);
  }
  const comEstF = [...porUf.values()].reduce((s, x) => s + x.fat, 0);
  const estados = [...porUf.values()].map((x) => {
    const fr = fretePorUf.get(x.uf);
    return { ...x, fat: r2(x.fat), pct_fat: pct(x.fat, comEstF), ticket_medio: x.pedidos ? r2(x.fat / x.pedidos) : 0,
      aliquota_interestadual: trib.aliquotaInterestadualSP(x.uf),
      // frete_medio por envio; frete_pct = frete ÷ vendas desses mesmos envios. null = sem frete conhecido.
      frete_medio: fr && fr.envios ? r2(fr.frete / fr.envios) : null, frete_pct: fr && fr.fat > 0 ? pct(fr.frete, fr.fat) : null,
      envios_com_frete: fr ? fr.envios : 0 };
  }).sort((a, b) => b.fat - a.fat);
  const sp = porUf.get('SP') || { pedidos: 0, fat: 0 };
  const lista = (m) => [...m.values()].map((x) => ({ ...x, fat: r2(x.fat), pct_fat: pct(x.fat, totF) })).sort((a, b) => b.fat - a.fat);
  const sem = lista(semPorMp);
  return {
    periodo, marketplace: mp || null, de: j.ini, ate: j.fim, atualizado_em: new Date().toISOString(),
    totais: { pedidos: totP, fat: r2(totF), ticket_medio: totP ? r2(totF / totP) : 0,
      anterior: { pedidos: cmp.pedidos, fat: r2(cmp.fat), de: j.c_ini, ate: j.c_fim },
      var_fat: cmp.fat > 0 ? Math.round(((totF - cmp.fat) / cmp.fat) * 1000) / 10 : null,
      var_pedidos: cmp.pedidos > 0 ? Math.round(((totP - cmp.pedidos) / cmp.pedidos) * 1000) / 10 : null },
    estados,
    dentro_sp: { pedidos: sp.pedidos, fat: r2(sp.fat), pct_fat: pct(sp.fat, comEstF) },
    fora_sp: { pedidos: estados.reduce((s, x) => s + (x.uf === 'SP' ? 0 : x.pedidos), 0), fat: r2(comEstF - sp.fat), pct_fat: pct(comEstF - sp.fat, comEstF),
      ufs: estados.filter((x) => x.uf !== 'SP').length },
    sem_estado: { pedidos: sem.reduce((s, x) => s + x.pedidos, 0), fat: r2(sem.reduce((s, x) => s + x.fat, 0)), por_marketplace: sem },
    plataformas: lista(porMp),
    lojas: lista(porLoja),
  };
}

// Nomes com que a UF pode estar gravada em orders.buyer_state_name (minúsculo).
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function variantesUf(uf) {
  const nome = trib.UFS[uf];
  return [...new Set([nome.toLowerCase(), semAcento(nome), uf.toLowerCase(), 'br-' + uf.toLowerCase()])];
}

// Top anúncios vendidos para 1 estado + quanto das vendas de cada anúncio vai para lá
// (ajuda a decidir o que mandar pro Full de cada região).
async function produtosDoEstado(uf, periodo, mp) {
  const j = await janela(periodo);
  const { rows } = await pool.query(
    `WITH base AS (
       SELECT o.item_id, lower(trim(o.buyer_state_name)) = ANY($4::text[]) AS aqui, o.quantity, o.total_amount, o.store_id, o.title
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
        WHERE o.status != 'cancelled' AND o.date_created >= $1 AND o.date_created < $2 AND ${FILTRO_MP} AND o.item_id IS NOT NULL)
     SELECT b.item_id, COALESCE(MAX(i.title), MAX(b.title)) AS titulo, MAX(i.thumbnail) AS foto, MAX(s.nickname) AS loja,
            COUNT(*) FILTER (WHERE b.aqui)::int AS pedidos, COALESCE(SUM(b.quantity) FILTER (WHERE b.aqui), 0)::int AS unidades,
            COALESCE(SUM(b.total_amount) FILTER (WHERE b.aqui), 0) AS fat, COALESCE(SUM(b.quantity), 0)::int AS unidades_total
       FROM base b LEFT JOIN items i ON i.ml_id = b.item_id LEFT JOIN stores s ON s.id = b.store_id
      GROUP BY b.item_id HAVING COUNT(*) FILTER (WHERE b.aqui) > 0
      ORDER BY fat DESC LIMIT 10`, [j.ini, j.fim, mp, variantesUf(uf)]);
  return { uf, nome: trib.UFS[uf], periodo, produtos: rows.map((r) => ({ ...r, fat: r2(r.fat),
    pct_do_anuncio: r.unidades_total ? pct(r.unidades, r.unidades_total) : 0 })) };
}

const lerFiltros = (q) => ({
  periodo: PERIODOS.has(String(q.periodo)) ? String(q.periodo) : 'hoje',
  mp: ['ML', 'SHOPEE', 'TIKTOK'].includes(String(q.marketplace || '').toUpperCase()) ? String(q.marketplace).toUpperCase() : '',
});

// GET /api/vendas-estado?periodo=hoje|ontem|7|30|90&marketplace=ML|SHOPEE|TIKTOK
router.get('/', async (req, res) => {
  try {
    const { periodo, mp } = lerFiltros(req.query);
    // 20 s: a tela recarrega a cada venda nova (WebSocket) — o cache segura rajadas.
    // require tardio: carregar o Redis no topo prende o processo nos testes da parte pura.
    const { cached } = require('../db/cached');
    res.json(await cached(`vendas-estado:${periodo}:${mp}`, 20, () => montar(periodo, mp)));
  } catch (e) {
    console.error('[vendas-estado]', e.message);
    res.status(500).json({ error: 'Não foi possível montar o painel de vendas por estado. Tente de novo em instantes.' });
  }
});

// GET /api/vendas-estado/produtos?uf=BA&periodo=…&marketplace=…
router.get('/produtos', async (req, res) => {
  try {
    const uf = String(req.query.uf || '').toUpperCase();
    if (!trib.UFS[uf]) return res.status(400).json({ error: 'Estado inválido — use a sigla, ex.: BA.' });
    const { periodo, mp } = lerFiltros(req.query);
    const { cached } = require('../db/cached');
    res.json(await cached(`vendas-estado:produtos:${uf}:${periodo}:${mp}`, 60, () => produtosDoEstado(uf, periodo, mp)));
  } catch (e) {
    console.error('[vendas-estado/produtos]', e.message);
    res.status(500).json({ error: 'Não foi possível listar os produtos deste estado. Tente de novo em instantes.' });
  }
});

module.exports = router;
module.exports.agregar = agregar;
module.exports.variantesUf = variantesUf;
