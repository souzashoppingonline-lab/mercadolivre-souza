const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../src/adsItem');

test('linha: campanha ativa com gasto, média/dia, ACOS e vendas pelo ADS', () => {
  const l = A.linha({ campaign_name: 'Secar <Verão>', campaign_status: 'active', ad_status: 'active', cost_7d: '177.95', acos_7d: '3.65', units_7d: 30, daily_budget: '40' });
  assert.ok(l.startsWith('\n📣 ADS: <b>Secar &lt;Verão&gt;</b> (ativa)'));
  assert.ok(/gasto 7d <b>R\$\s177,95<\/b> · <b>R\$\s25,42\/dia<\/b>/.test(l));
  assert.ok(l.includes('ACOS 3,65%'));
  assert.ok(l.includes('30 venda(s) pelo ADS'));
  assert.ok(/orçamento R\$\s40,00\/dia/.test(l));
});

test('linha: pausada, fora de campanha e loja não sincronizada', () => {
  assert.ok(A.linha({ campaign_name: 'X', campaign_status: 'paused', ad_status: 'active', cost_7d: 0 }).includes('⏸️ pausada'));
  assert.strictEqual(A.linha(null), '\n📣 ADS: <i>fora de campanha</i>');
  assert.strictEqual(A.linha(null, { lojaSincronizada: false }), '');
});

test('sincronizarLoja: pagina, junta campanha e grava por anúncio (mock)', async () => {
  const chamadas = [];
  const ml = { get: async (path, store, r, h) => {
    chamadas.push([path, h && h['Api-Version']]);
    if (path.startsWith('/advertising/advertisers')) return { advertisers: [{ advertiser_id: 9, site_id: 'MLB' }] };
    if (path.includes('/campaigns/search')) return { paging: { total: 1 }, results: [{ id: 5, name: 'Camp', status: 'active', daily_budget: 20 }] };
    if (path.includes('/ads/search')) {
      const off = Number(/offset=(\d+)/.exec(path)[1]);
      const tot = 51; const n = Math.min(50, tot - off);
      return { paging: { total: tot }, results: Array.from({ length: n }, (_, i) => ({ item_id: 'MLB' + (off + i), campaign_id: 5, status: 'active', metrics: { cost: 1, units_quantity: 1, total_amount: 10, acos: 10 } })) };
    }
    throw new Error('inesperado ' + path);
  } };
  const sqls = [];
  const cx = { query: async (q, v) => { sqls.push([q.trim().split(/\s+/)[0], v]); return { rows: [] }; }, release() {} };
  const pool = { connect: async () => cx, query: async () => ({ rows: [] }) };
  const r = await A.sincronizarLoja({ pool, ml, storeId: 1 });
  assert.deepStrictEqual(r, { itens: 51, campanhas: 1 });
  assert.strictEqual(chamadas.filter((c) => c[0].includes('/ads/search')).length, 2);
  assert.strictEqual(chamadas[0][1], '1');
  assert.ok(chamadas.slice(1).every((c) => c[1] === '2'));
  const ins = sqls.filter((x) => x[0] === 'INSERT' && x[1] && x[1][0] && String(x[1][0]).startsWith('MLB'));
  assert.strictEqual(ins.length, 51);
  assert.strictEqual(ins[0][1][4], 'Camp');
  assert.ok(sqls.some((x) => x[0] === 'COMMIT'));
});
