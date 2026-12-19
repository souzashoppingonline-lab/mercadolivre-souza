// Painel Vendas por Estado (routes/vendasEstado.js): agregação mp × loja × estado.
const { test } = require('node:test');
const assert = require('node:assert');
const { agregar } = require('../src/routes/vendasEstado');

const J = { ini: 'a', fim: 'b', c_ini: 'c', c_fim: 'd' };
const linhas = [
  { mp: 'ML', loja: 'UNIFULL', estado: 'São Paulo', pedidos: 6, fat: '600' },
  { mp: 'ML', loja: 'RICOPI', estado: 'sao paulo', pedidos: 2, fat: '200' },
  { mp: 'ML', loja: 'UNIFULL', estado: 'Bahia', pedidos: 1, fat: '100' },
  { mp: 'ML', loja: 'UNIFULL', estado: 'Paraná', pedidos: 1, fat: '100' },
  { mp: 'SHOPEE', loja: 'Shopee UNIFULL', estado: null, pedidos: 4, fat: '250' },
];

test('soma por UF (nome com/sem acento), % só sobre quem tem estado e alíquota interestadual', () => {
  const d = agregar(linhas, { pedidos: 10, fat: '1000' }, J, 'hoje', '');
  assert.deepStrictEqual(d.estados.map((x) => [x.uf, x.pedidos, x.fat, x.pct_fat, x.aliquota_interestadual]),
    [['SP', 8, 800, 80, null], ['BA', 1, 100, 10, 7], ['PR', 1, 100, 10, 12]]);
  assert.deepStrictEqual(d.fora_sp, { pedidos: 2, fat: 200, pct_fat: 20, ufs: 2 });
  assert.strictEqual(d.dentro_sp.pct_fat, 80);
});

test('pedido sem estado entra no total e em sem_estado por marketplace — nunca é chutado', () => {
  const d = agregar(linhas, { pedidos: 10, fat: '1000' }, J, 'hoje', '');
  assert.strictEqual(d.totais.pedidos, 14);
  assert.strictEqual(d.totais.fat, 1250);
  assert.deepStrictEqual(d.sem_estado.por_marketplace.map((x) => [x.codigo, x.pedidos, x.fat]), [['SHOPEE', 4, 250]]);
  assert.deepStrictEqual(d.plataformas.map((x) => [x.nome, x.fat, x.pct_fat]), [['Mercado Livre', 1000, 80], ['Shopee', 250, 20]]);
  assert.strictEqual(d.lojas[0].loja, 'UNIFULL');
  assert.strictEqual(d.totais.var_fat, 25);
  assert.strictEqual(d.totais.var_pedidos, 40);
});

test('sem base de comparação → variação null (não inventa %)', () => {
  const d = agregar([], { pedidos: 0, fat: '0' }, J, 'ontem', 'ML');
  assert.strictEqual(d.totais.var_fat, null);
  assert.deepStrictEqual(d.estados, []);
  assert.strictEqual(d.fora_sp.pct_fat, 0);
});

test('ticket médio por estado e frete por envio (null quando não há frete conhecido)', () => {
  const frete = [{ estado: 'São Paulo', envios: 4, frete: '40', fat: '400' }, { estado: 'Bahia', envios: 1, frete: '20', fat: '100' }];
  const d = agregar(linhas, { pedidos: 10, fat: '1000' }, J, 'hoje', '', frete);
  const sp = d.estados.find((x) => x.uf === 'SP'), ba = d.estados.find((x) => x.uf === 'BA'), pr = d.estados.find((x) => x.uf === 'PR');
  assert.strictEqual(sp.ticket_medio, 100);
  assert.deepStrictEqual([sp.frete_medio, sp.frete_pct, sp.envios_com_frete], [10, 10, 4]);
  assert.deepStrictEqual([ba.frete_medio, ba.frete_pct], [20, 20]);
  assert.deepStrictEqual([pr.frete_medio, pr.frete_pct, pr.envios_com_frete], [null, null, 0]);
});

test('variantes do nome do estado para casar orders.buyer_state_name', () => {
  const { variantesUf } = require('../src/routes/vendasEstado');
  assert.deepStrictEqual(variantesUf('SP'), ['são paulo', 'sao paulo', 'sp', 'br-sp']);
});

test('variação por estado: compara com o período anterior; estado novo = null', () => {
  const { agregar } = require('../src/routes/vendasEstado');
  const linhas = [{ mp: 'ML', loja: 'A', estado: 'São Paulo', pedidos: 2, unidades: 2, fat: '120' },
    { mp: 'ML', loja: 'A', estado: 'Bahia', pedidos: 1, unidades: 1, fat: '50' }];
  const d = agregar(linhas, { pedidos: 1, fat: 100, estados: [{ estado: 'SP', pedidos: 1, fat: '100' }] }, J, '7', '');
  const sp = d.estados.find((x) => x.uf === 'SP'), ba = d.estados.find((x) => x.uf === 'BA');
  assert.equal(sp.var_fat, 20); assert.equal(sp.anterior_fat, 100);
  assert.equal(ba.var_fat, null); assert.equal(ba.anterior_fat, 0);
});

test('agregarCidades: capital × interior, sem cidade fora dos %, acento não duplica', () => {
  const { agregarCidades } = require('../src/routes/vendasEstado');
  const r = agregarCidades([
    { estado: 'São Paulo', cidade: 'São Paulo', pedidos: 3, fat: '300' },
    { estado: 'SP', cidade: 'Sao Paulo', pedidos: 1, fat: '100' },
    { estado: 'São Paulo', cidade: 'Campinas', pedidos: 1, fat: '100' },
    { estado: 'São Paulo', cidade: null, pedidos: 5, fat: '500' },
    { estado: 'Bahia', cidade: 'Salvador', pedidos: 1, fat: '50' },
  ], 'SP');
  assert.equal(r.cidades.length, 2);
  assert.equal(r.cidades[0].cidade, 'São Paulo'); assert.equal(r.cidades[0].pedidos, 4); assert.equal(r.cidades[0].capital, true);
  assert.equal(r.capital.pct_fat, 80); assert.equal(r.interior.pct_fat, 20);
  assert.equal(r.sem_cidade.pedidos, 5); assert.equal(r.cobertura, 50);
});

test('agregarEvolucao: 12 meses, faixas SP/12%/7%/sem estado, mês atual parcial', () => {
  const { agregarEvolucao } = require('../src/routes/vendasEstado');
  const m = agregarEvolucao([
    { mes: '2026-12', estado: 'São Paulo', pedidos: 2, fat: '200' },
    { mes: '2026-12', estado: 'Rio de Janeiro', pedidos: 1, fat: '100' },
    { mes: '2026-12', estado: 'Bahia', pedidos: 1, fat: '100' },
    { mes: '2026-12', estado: null, pedidos: 1, fat: '100' },
    { mes: '2025-01', estado: 'Bahia', pedidos: 9, fat: '900' }, // fora da janela
  ], '2026-12');
  assert.equal(m.length, 12); assert.equal(m[0].mes, '2026-01'); assert.equal(m[11].mes, '2026-12');
  const d = m[11];
  assert.equal(d.parcial, true); assert.equal(d.fat, 500); assert.equal(d.cobertura, 80);
  assert.equal(d.sp.pct_com_estado, 50); assert.equal(d.a12.pct_com_estado, 25); assert.equal(d.a7.pct_com_estado, 25);
  assert.equal(m[0].fat, 0); assert.equal(m[0].parcial, false);
});
