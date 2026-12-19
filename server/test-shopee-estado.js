// Diagnóstico: a Shopee devolve o ESTADO do comprador para este app?
//
// O painel Vendas por Estado (DIFAL) precisa da UF de cada venda. No ML ela vem
// do envio; na Shopee está em `recipient_address`, que é campo SENSÍVEL — o app
// está como "Sem acesso a dados sensíveis". Este script pergunta à Shopee, para
// os 3 pedidos mais recentes de cada loja, e mostra SÓ estado e cidade (nome,
// telefone e endereço não são impressos nem gravados).
//
// Não grava nada no banco de pedidos. (Se o token da loja estiver vencendo, a
// renovação normal do token é salva em `stores`, igual o worker faz.)
//
//   cd /opt/ml-dashboard-novo/server && node test-shopee-estado.js
//
// Se aparecer estado nos pedidos → pode ligar SHOPEE_ESTADO_COMPRADOR=true no
// .env e reiniciar o ml-worker-novo. Se der erro/permissão ou vier mascarado
// ("****") → a Shopee não libera sem aprovar "Acesso a dados sensíveis".
require('dotenv').config();
const pool = require('./src/db/pool');
const env = require('./src/config/env');
const { getShopeeClientForStore } = require('./src/marketplaces/shopee/shopeeClient');

(async () => {
  const { rows: lojas } = await pool.query(
    `SELECT s.id, s.nickname FROM stores s JOIN marketplaces m ON m.id = s.marketplace_id
      WHERE m.code = 'SHOPEE' AND s.access_token IS NOT NULL ORDER BY s.id`);
  if (!lojas.length) { console.log('Nenhuma loja Shopee conectada.'); return pool.end(); }
  let comEstado = 0, total = 0;
  for (const loja of lojas) {
    console.log(`\n== ${loja.nickname} ==`);
    let client;
    try { client = await getShopeeClientForStore(pool, loja.id, env.shopee); }
    catch (e) { console.log(`  erro ao abrir a loja: ${e.message}`); continue; }
    const { rows: pedidos } = await pool.query(
      `SELECT ml_id FROM orders WHERE store_id = $1 ORDER BY date_created DESC NULLS LAST LIMIT 3`, [loja.id]);
    for (const p of pedidos) {
      total++;
      try {
        const r = await client.getRecipientRegion(p.ml_id);
        if (r.state) comEstado++;
        console.log(`  ${p.ml_id}: estado=${r.state || '(vazio/mascarado)'} cidade=${r.city || '(vazio/mascarado)'}`);
      } catch (e) { console.log(`  ${p.ml_id}: ERRO ${e.message}`); }
    }
  }
  console.log(`\nResultado: ${comEstado} de ${total} pedidos vieram com estado.`);
  console.log(comEstado ? '→ Pode ligar SHOPEE_ESTADO_COMPRADOR=true no .env e reiniciar o ml-worker-novo.'
                        : '→ A Shopee não liberou o estado para este app. Precisa pedir "Acesso a dados sensíveis" no console da Shopee.');
  await pool.end();
})().catch(async (e) => { console.error('Falhou:', e.message); await pool.end(); process.exit(1); });
