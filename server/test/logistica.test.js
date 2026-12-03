const test = require('node:test');
const assert = require('node:assert');
const { grupoLogistica, montarUltimas } = require('../src/logistica');

test('grupo da logística e montagem por loja', () => {
  assert.strictEqual(grupoLogistica('fulfillment'), 'full');
  assert.strictEqual(grupoLogistica('self_service'), 'flex');
  assert.strictEqual(grupoLogistica('xd_drop_off'), 'coleta'); assert.strictEqual(grupoLogistica('cross_docking'), 'coleta');
  assert.strictEqual(grupoLogistica(''), null);
  const r = montarUltimas([
    { store_id: 1, loja: 'UNIFULL', grupo: 'full', title: 'A', total_amount: '79.9', quantity: 1, date_created: '2026-12-03T10:00:00Z', available_quantity: 12 },
    { store_id: 1, loja: 'UNIFULL', grupo: 'flex', title: 'B', total_amount: '50', quantity: 2, date_created: '2026-12-03T15:00:00Z' },
    { store_id: 2, loja: 'TOP', grupo: 'coleta', title: 'C', total_amount: '10', date_created: '2026-12-02T09:00:00Z' },
  ]);
  assert.strictEqual(r[0].loja, 'UNIFULL'); assert.strictEqual(r[0].full.estoque, 12); assert.strictEqual(r[0].flex.qtd, 2); assert.strictEqual(r[0].coleta, null);
  assert.strictEqual(r[0].ultima_em, '2026-12-03T15:00:00Z'); assert.strictEqual(r[1].coleta.valor, 10);
});
