const test = require('node:test');
const assert = require('node:assert');
const { classificarSalePrice, classificarItem, transicao, textoSaiuPromo, nomeTipo } = require('../src/promoMonitor');

test('sale_price: em promoção e sem promoção', () => {
  const p = classificarSalePrice({ amount: 119.99, regular_amount: 139.9, metadata: { promotion_type: 'SELLER_CAMPAIGN' } });
  assert.strictEqual(p.emPromo, true); assert.strictEqual(p.precoCheio, 139.9); assert.strictEqual(p.descontoPct, 14.2); assert.strictEqual(p.tipo, 'SELLER_CAMPAIGN');
  const s = classificarSalePrice({ amount: 139.9, regular_amount: null });
  assert.strictEqual(s.emPromo, false); assert.strictEqual(s.precoCheio, 139.9); assert.strictEqual(s.descontoPct, null);
  assert.strictEqual(classificarSalePrice(null), null);
});

test('plano B pelo anúncio: original_price e sale_price.type', () => {
  assert.strictEqual(classificarItem({ price: 80, original_price: 100 }).descontoPct, 20);
  assert.strictEqual(classificarItem({ price: 100, original_price: null }).emPromo, false);
  assert.strictEqual(classificarItem({ price: 90, sale_price: { type: 'promotion', amount: 90, regular_amount: 120 } }).precoCheio, 120);
});

test('transição e texto', () => {
  assert.strictEqual(transicao({ em_promo: true }, { emPromo: false }), 'saiu');
  assert.strictEqual(transicao({ em_promo: false }, { emPromo: true }), 'entrou');
  assert.strictEqual(transicao({ em_promo: true }, { emPromo: true }), null);
  assert.strictEqual(transicao(null, { emPromo: false }), null);   // 1ª conferência: só registra
  const t = textoSaiuPromo({ loja: 'UNIFULL', titulo: 'Ração <X>', itemId: 'MLB1', precoAgora: 139.9, precoPromo: 119.99, descontoPct: 14.2, unidades30: 120 });
  assert.match(t, /SAIU DA PROMOÇÃO/); assert.match(t, /R\$\s?139,90/); assert.match(t, /estava R\$\s?119,99 \(−14,2%\)/); assert.match(t, /~4\/dia/); assert.match(t, /Ração &lt;X&gt;/);
  assert.strictEqual(nomeTipo('LIGHTNING'), 'Oferta relâmpago');
});
