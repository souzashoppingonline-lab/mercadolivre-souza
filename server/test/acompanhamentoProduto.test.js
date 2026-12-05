const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../src/acompanhamentoProduto');

const agora = new Date('2026-12-10T15:00:00-03:00');
const dia = (d) => A.diaSP(agora, d);

test('lerConfig: ignora inválidos e inativos', () => {
  assert.deepStrictEqual(A.lerConfig('xx'), []);
  const c = A.lerConfig(JSON.stringify([{ nome: 'Secar', itens: ['MLB1'], min_dia: 15 }, { nome: 'sem itens', itens: [] }, { nome: 'off', itens: ['MLB2'], ativo: false }]));
  assert.strictEqual(c.length, 1);
  assert.strictEqual(c[0].min_dia, 15);
});

test('analisar: 7 dias fechados (sem hoje), cobertura e abaixo do mínimo', () => {
  const vendas = [];
  for (let d = -7; d <= -1; d++) vendas.push({ dia: dia(d), unidades: 10, faturamento: 1650 });   // 70 un
  for (let d = -14; d <= -8; d++) vendas.push({ dia: dia(d), unidades: 20, faturamento: 3300 });  // 140 un
  vendas.push({ dia: dia(0), unidades: 50, faturamento: 8250 });                                // hoje não entra
  const a = A.analisar({ vendas, estoque: 138, minDia: 15, agora });
  assert.strictEqual(a.un7, 70);
  assert.strictEqual(a.ritmo, 10);
  assert.strictEqual(a.variacao, -50);
  assert.strictEqual(a.cobertura, 13);
  assert.strictEqual(a.hojeUn, 50);
  assert.strictEqual(a.abaixo, true);
  const t = A.textoAviso({ nome: 'Secar <24un>', minDia: 15, tipo: 'alerta', a, prevMes: { mes: '2027-01', unidades: 620 } });
  assert.ok(t.includes('Ritmo caiu'));
  assert.ok(t.includes('&lt;24un&gt;'));
  assert.ok(t.includes('Estoque acaba em ~13'));
  assert.ok(t.includes('Projeção 2027-01: 620 un'));
});

test('analisar: sem vendas → cobertura nula, acima quando min_dia = 0', () => {
  const a = A.analisar({ vendas: [], estoque: 10, minDia: 0, agora });
  assert.strictEqual(a.cobertura, null);
  assert.strictEqual(a.abaixo, false);
  assert.ok(A.textoAviso({ nome: 'X', minDia: 0, tipo: 'semanal', a }).includes('sem venda nos últimos 7 dias'));
});
