const test = require('node:test');
const assert = require('node:assert');
const { montarEntrada, montarPrompt, normalizar } = require('../src/clientePerfilIa');
const { resumirCliente } = require('../src/clienteResumo');

test('entrada da IA leva perfil sem o apelido e normaliza a resposta', () => {
  const resumo = resumirCliente([
    { status: 'paid', total_amount: 100, quantity: 1, item_id: 'MLB1', title: 'Anti Mofo', date_created: '2026-09-02T23:00:00Z', buyer_state_name: 'Bahia', buyer_city_name: 'Salvador', loja: 'UNIFULL', buyer_nickname: 'FULANO123' },
    { status: 'paid', total_amount: 100, quantity: 1, item_id: 'MLB1', title: 'Anti Mofo', date_created: '2026-10-02T23:00:00Z', buyer_state_name: 'Bahia', loja: 'UNIFULL', buyer_nickname: 'FULANO123' },
  ], [], new Date('2026-12-02T12:00:00Z').getTime());
  const e = montarEntrada({ resumo, hoje: new Date('2026-12-02T12:00:00Z') });
  assert.strictEqual(e.local.cidade, 'Salvador'); assert.strictEqual(e.ritmo.mediano, 30); assert.deepStrictEqual(e.datas_de_compra, ['2026-09-02', '2026-10-02']);
  assert.doesNotMatch(montarPrompt(e), /FULANO123/);
  const n = normalizar({ perfil: 'x', risco_perda: 'ALTO', data_sugerida: 'amanhã', estrategia: 'só um', padroes: null, confianca: 'baixa' });
  assert.strictEqual(n.risco_perda, 'alto'); assert.strictEqual(n.data_sugerida, null); assert.deepStrictEqual(n.estrategia, ['só um']); assert.deepStrictEqual(n.padroes, []);
});
