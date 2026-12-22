// Executa a rota /simulador-cbs de verdade (banco, Redis e Supabase falsos): pega erro de ligação
// entre rota e regras puras, que o teste das regras sozinhas não vê (já derrubou o simulador uma vez).
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const Module = require('module');
const orig = Module._load;
const pool = { query: async (sql) => {
  if (/FROM stores s/.test(sql)) return { rows: [{ id: 1, nickname: 'ALFA_LOJA', mkt: 'ML' }] };
  if (/AS frete/.test(sql)) return { rows: [{ store_id: 1, frete: 5000 }] };
  if (/receita_com_custo/.test(sql)) return { rows: [{ store_id: 1, receita: 100000, receita_com_custo: 100000, custo: 50000, tarifa: 10000 }] };
  if (/AS receita/.test(sql)) return { rows: [{ store_id: 1, receita: 600000, pedidos: 10, desde: new Date(Date.now() - 364 * 86400000) }] };
  return { rows: [], rowCount: 0 };
} };
Module._load = function (req) {
  if (/db\/pool$/.test(req)) return pool;
  if (/db\/redis$/.test(req)) return { del: async () => {} };
  if (/db\/cached$/.test(req)) return { cached: (k, ttl, fn) => fn() };
  if (/db\/supabaseFin$/.test(req)) return { isConfigured: () => true, selectRows: async (t) => (t === 'stores' ? [{ id: 'a', name: 'ALFA', cnpj: '11222333000181' }] : []) };
  return orig.apply(this, arguments);
};
const express = require('express');
const rota = require('../src/routes/tributario');
Module._load = orig;

test('GET /simulador-cbs responde com e sem período', async () => {
  const srv = http.createServer(express().use(rota)).listen(0);
  try {
    const get = async (q) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/simulador-cbs${q}`); return { status: r.status, corpo: await r.json() }; };
    const ano = await get('');
    assert.strictEqual(ano.status, 200, JSON.stringify(ano.corpo));
    assert.strictEqual(ano.corpo.empresas[0].receita, 600000);
    const mes = await get('?de=2026-11');
    assert.strictEqual(mes.status, 200, JSON.stringify(mes.corpo));
    assert.deepStrictEqual(mes.corpo.periodo, { de: '2026-11-01', ate: '2026-11-30', dias: 30 });
    assert.strictEqual(mes.corpo.empresas[0].receita, 100000);
    assert.ok(mes.corpo.empresas[0].a.das > 0);
    assert.strictEqual((await get('?de=2026-11-30&ate=2026-11-01')).status, 400);
  } finally { srv.close(); }
});
