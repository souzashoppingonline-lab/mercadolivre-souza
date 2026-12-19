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

async function montar(periodo, mp) {
  // dias vai como inteiro à parte (não "$1::int"): o Postgres pode pré-calcular um
  // ramo do CASE com constante e quebrar no cast de 'hoje'.
  const dias = /^\d+$/.test(periodo) ? Number(periodo) : 1;
  const { rows: [j] } = await pool.query(JANELA, [periodo, dias]);
  const filtroMp = `COALESCE(m.code, 'ML') != 'AMAZON' AND ($3::text = '' OR COALESCE(m.code, 'ML') = $3)`;
  const [{ rows }, { rows: [cmp] }] = await Promise.all([
    pool.query(
      `SELECT COALESCE(m.code, 'ML') AS mp, COALESCE(s.nickname, '—') AS loja, NULLIF(TRIM(o.buyer_state_name), '') AS estado,
              COUNT(*)::int AS pedidos, COALESCE(SUM(o.total_amount), 0) AS fat
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id LEFT JOIN stores s ON s.id = o.store_id
        WHERE o.status != 'cancelled' AND o.date_created >= $1 AND o.date_created < $2 AND ${filtroMp}
        GROUP BY 1, 2, 3`, [j.ini, j.fim, mp]),
    pool.query(
      `SELECT COUNT(*)::int AS pedidos, COALESCE(SUM(o.total_amount), 0) AS fat
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
        WHERE o.status != 'cancelled' AND o.date_created >= $1 AND o.date_created < $2 AND ${filtroMp}`, [j.c_ini, j.c_fim, mp]),
  ]);

  return agregar(rows, cmp, j, periodo, mp);
}

// Parte pura (testada em test/vendasEstado.test.js): linhas mp×loja×estado → painel.
function agregar(rows, cmp, j, periodo, mp) {
  const porUf = new Map(), porMp = new Map(), porLoja = new Map(), semPorMp = new Map();
  let totP = 0, totF = 0;
  const soma = (map, key, base, p, f) => { const o = map.get(key) || { ...base, pedidos: 0, fat: 0 }; o.pedidos += p; o.fat += f; map.set(key, o); };
  for (const r of rows) {
    const p = r.pedidos, f = Number(r.fat);
    totP += p; totF += f;
    soma(porMp, r.mp, { codigo: r.mp, nome: NOMES_MP[r.mp] || r.mp }, p, f);
    soma(porLoja, r.mp + '|' + r.loja, { loja: r.loja, marketplace: NOMES_MP[r.mp] || r.mp }, p, f);
    const uf = trib.ufDe(r.estado);
    if (uf) soma(porUf, uf, { uf, nome: trib.UFS[uf] }, p, f);
    else soma(semPorMp, r.mp, { codigo: r.mp, nome: NOMES_MP[r.mp] || r.mp }, p, f);
  }
  const comEstF = [...porUf.values()].reduce((s, x) => s + x.fat, 0);
  const estados = [...porUf.values()].map((x) => ({ ...x, fat: r2(x.fat), pct_fat: pct(x.fat, comEstF),
    aliquota_interestadual: trib.aliquotaInterestadualSP(x.uf) })).sort((a, b) => b.fat - a.fat);
  const sp = porUf.get('SP') || { pedidos: 0, fat: 0 };
  const lista = (m) => [...m.values()].map((x) => ({ ...x, fat: r2(x.fat), pct_fat: pct(x.fat, totF) })).sort((a, b) => b.fat - a.fat);
  const sem = lista(semPorMp);
  return {
    periodo, marketplace: mp || null, de: j.ini, ate: j.fim, atualizado_em: new Date().toISOString(),
    totais: { pedidos: totP, fat: r2(totF),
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

// GET /api/vendas-estado?periodo=hoje|ontem|7|30|90&marketplace=ML|SHOPEE|TIKTOK
router.get('/', async (req, res) => {
  try {
    const periodo = PERIODOS.has(String(req.query.periodo)) ? String(req.query.periodo) : 'hoje';
    const mp = ['ML', 'SHOPEE', 'TIKTOK'].includes(String(req.query.marketplace || '').toUpperCase()) ? String(req.query.marketplace).toUpperCase() : '';
    // 20 s: a tela recarrega a cada venda nova (WebSocket) — o cache segura rajadas.
    // require tardio: carregar o Redis no topo prende o processo nos testes da parte pura.
    const { cached } = require('../db/cached');
    res.json(await cached(`vendas-estado:${periodo}:${mp}`, 20, () => montar(periodo, mp)));
  } catch (e) {
    console.error('[vendas-estado]', e.message);
    res.status(500).json({ error: 'Não foi possível montar o painel de vendas por estado. Tente de novo em instantes.' });
  }
});

module.exports = router;
module.exports.agregar = agregar;
