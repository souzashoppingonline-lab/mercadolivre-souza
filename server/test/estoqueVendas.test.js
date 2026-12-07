const { test } = require('node:test');
const assert = require('node:assert');
const E = require('../src/estoqueVendas');

test('calcular: média ponderada 7/15/30, duração e falta', () => {
  const c = E.calcular({ un7: 140, un15: 240, un30: 339, diasAtivo: 30, estoque: 138 });
  // 0,5×20 + 0,3×16 + 0,2×11,3 = 10 + 4,8 + 2,26 = 17,06/dia
  assert.ok(Math.abs(c.ritmo - 17.06) < 0.01);
  assert.strictEqual(c.proj30, 512);
  assert.strictEqual(Math.round(c.dura), 8);
  assert.strictEqual(c.falta, 374);
  const t = E.texto(c);
  assert.ok(t.includes('Vendas 15 dias: <b>240 un</b>\n📅 Vendas 7 dias: <b>140 un</b>'));
  assert.ok(!t.includes('Vendas 30 dias'));   // v197.50: retirada
  assert.ok(t.startsWith('\n' + E.SEP));
  assert.ok(t.includes('dura <b>~8 dias</b>'));
  assert.ok(t.includes('Próx. 30 dias: <b>~512 un</b>'));
  assert.ok(t.includes('faltam <b>~374</b>'));
});

test('calcular: anúncio novo divide pelos dias reais', () => {
  const c = E.calcular({ un7: 6, un15: 6, un30: 6, diasAtivo: 3, estoque: 100 });
  assert.strictEqual(c.ritmo, 2);   // 6 vendas em 3 dias em todas as janelas
  assert.strictEqual(c.proj30, 60);
  assert.ok(E.texto(c).includes('estoque cobre'));
});

test('texto: sem venda, sem estoque, acaba hoje', () => {
  assert.ok(E.texto(E.calcular({ estoque: 40 })).includes('estoque de 40 un parado'));
  assert.ok(E.texto(E.calcular({ un7: 7, un15: 15, un30: 30, estoque: 0 })).includes('Sem estoque'));
  assert.ok(E.texto(E.calcular({ un7: 70, un15: 150, un30: 300, estoque: 2 })).includes('acaba hoje'));
});

test('bloco: erro no banco não derruba o aviso', async () => {
  const pool = { query: async () => { throw new Error('x'); } };
  assert.strictEqual(await E.bloco(pool, 'MLB1', 5), '');
  const ok = { query: async () => ({ rows: [{ un7: 7, un15: 15, un30: 30, dias_ativo: 30 }] }) };
  assert.ok((await E.bloco(ok, 'MLB1', 30)).includes('Próx. 30 dias'));
});
