const test = require('node:test');
const assert = require('node:assert');
const { faixa, lerDias, nomesDias, diaSemanaSP, textoLembrete } = require('../src/transmissao');

test('faixas e dias do lembrete', () => {
  assert.strictEqual(faixa(10), null); assert.strictEqual(faixa(30), '30-60'); assert.strictEqual(faixa(59), '30-60');
  assert.strictEqual(faixa(60), '60-90'); assert.strictEqual(faixa(200), '90+');
  assert.deepStrictEqual(lerDias('4, 1,x,9,1'), [1, 4]); assert.deepStrictEqual(lerDias(''), []);
  assert.strictEqual(nomesDias([1, 4]), 'seg, qui');
  assert.strictEqual(diaSemanaSP(new Date('2026-12-03T02:00:00Z')), 3);   // 23h de quarta em SP (UTC já é quinta)
});

test('texto do lembrete', () => {
  const agora = new Date('2026-12-03T13:00:00Z').getTime();
  const t = textoLembrete([
    { loja: 'UNIFULL_MULTIMERCADO', a30: 40, a60: 25, a90: 80, gasto: 12345.6, ultimo_envio: '2026-11-26T13:00:00Z', produtos: [{ title: 'Anti Mofo <180g>' }, { title: 'Cinta' }] },
    { loja: 'RICOPI', a30: 3, a60: 0, a90: 0, gasto: 300, ultimo_envio: '2026-12-03T11:00:00Z' },   // já enviou hoje
    { loja: 'TOP_MIX', a30: 0, a60: 0, a90: 0, gasto: 0 },                                           // ninguém sumido
  ], agora);
  assert.match(t, /Hora do Canal de transmissão/); assert.match(t, /UNIFULL MULTIMERCADO<\/b> — 145 cliente\(s\)/);
  assert.match(t, /há 7 dia\(s\)/); assert.match(t, /Anti Mofo &lt;180g&gt; · Cinta/);
  assert.doesNotMatch(t, /RICOPI/); assert.doesNotMatch(t, /TOP MIX/);
  assert.strictEqual(textoLembrete([{ loja: 'X', a30: 0, a60: 0, a90: 0 }], agora), '');
});
