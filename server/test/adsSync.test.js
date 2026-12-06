const { test } = require('node:test');
const assert = require('node:assert');
const S = require('../src/adsSync');

function mlFake(paginas) {
  return { get: async (path, store, r, h) => {
    if (path.startsWith('/advertising/advertisers')) return { advertisers: [{ advertiser_id: 9, site_id: 'MLB' }] };
    if (path.includes('/campaigns/search')) return { paging: { total: 1 }, results: [{ id: 5, name: 'C', status: 'active', daily_budget: 30 }] };
    const off = Number(/offset=(\d+)/.exec(path)[1]); return paginas(off);
  } };
}
function poolFake() {
  const q = [];
  const cx = { query: async (sql, v) => { q.push([sql.trim().split(/\s+/).slice(0, 3).join(' '), v]); return { rows: [] }; }, release() {} };
  return { q, pool: { connect: async () => cx, query: async (sql, v) => { q.push([sql.trim().split(/\s+/).slice(0, 3).join(' '), v]); return { rows: [] }; } } };
}

test('sincronizarDia: substitui a loja/dia (DELETE + INSERT na transação) e ignora anúncio zerado', async () => {
  const { q, pool } = poolFake();
  const ml = mlFake(() => ({ paging: { total: 3 }, results: [
    { item_id: 'MLB1', campaign_id: 5, metrics: { prints: 100, clicks: 3, cost: 2.5, total_amount: 50, units_quantity: 1 } },
    { item_id: 'MLB2', campaign_id: 5, metrics: { prints: 0, clicks: 0, cost: 0, total_amount: 0, units_quantity: 0 } },
    { item_id: null, metrics: {} }] }));
  const n = await S.sincronizarDia({ pool, ml, storeId: 1, adv: { advertiser_id: 9, site_id: 'MLB' }, dia: '2026-12-04' });
  assert.strictEqual(n, 1);
  const ops = q.map((x) => x[0]);
  assert.strictEqual(ops[0], 'BEGIN');
  assert.ok(ops[1].startsWith('DELETE FROM ads_item_dia'));
  assert.strictEqual(q.filter((x) => x[0].startsWith('INSERT INTO ads_item_dia')).length, 1);
  assert.strictEqual(ops[ops.length - 1], 'COMMIT');
});

test('sincronizarLoja: erro num dia não para os outros; 429 para a loja', async () => {
  const { pool } = poolFake();
  let chamadas = 0;
  const ml = mlFake(() => { chamadas++; if (chamadas === 1) throw new Error('HTTP 500'); return { paging: { total: 0 }, results: [] }; });
  const r = await S.sincronizarLoja({ pool, ml, storeId: 1, dias: ['2026-12-04', '2026-12-03'], log: () => {} });
  assert.deepStrictEqual([r.dias, r.erros, r.campanhas], [2, 1, 1]);
  let c2 = 0;
  const ml429 = mlFake(() => { c2++; throw new Error('HTTP 429 (rate limited)'); });
  const r2 = await S.sincronizarLoja({ pool, ml: ml429, storeId: 1, dias: ['2026-12-04', '2026-12-03', '2026-12-02'], campanhas: false, log: () => {} });
  assert.strictEqual(c2, 1); assert.strictEqual(r2.erros, 1);
});
