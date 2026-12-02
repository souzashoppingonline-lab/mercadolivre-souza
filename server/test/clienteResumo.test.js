const test = require('node:test');
const assert = require('node:assert');
const { resumirCliente, nomePagamento } = require('../src/clienteResumo');

const P = (o) => ({ status: 'paid', quantity: 1, store_id: 1, loja: 'UNIFULL', ...o });

test('resumo do cliente: totais, intervalo, produtos, lojas, pagamento e cancelados', () => {
  const r = resumirCliente([
    P({ item_id: 'MLB1', title: 'Cinta', total_amount: 100, date_created: '2026-10-01T12:00:00Z', buyer_state_name: 'Bahia', payment_type: 'bank_transfer', payment_method_id: 'pix' }),
    P({ item_id: 'MLB2', title: 'Prato', total_amount: 50, date_created: '2026-10-01T15:00:00Z', buyer_state_name: 'Bahia', payment_type: 'bank_transfer', payment_method_id: 'pix' }),
    P({ item_id: 'MLB1', title: 'Cinta', total_amount: 120, quantity: 2, date_created: '2026-10-21T12:00:00Z', loja: 'RICOPI', payment_type: 'credit_card', payment_method_id: 'visa' }),
    P({ item_id: 'MLB3', title: 'X', total_amount: 80, status: 'cancelled', date_created: '2026-10-25T12:00:00Z' }),
  ], [{ title: 'Cinta', reason: 'Defeito', status: 'closed', amount: '100', date: '2026-10-10' }]);
  assert.strictEqual(r.pedidos, 3); assert.strictEqual(r.gasto, 270); assert.strictEqual(r.ticket, 90); assert.strictEqual(r.unidades, 4);
  assert.strictEqual(r.dias_compra, 2); assert.strictEqual(r.intervalo_dias, 20);
  assert.strictEqual(r.estado, 'Bahia');
  assert.deepStrictEqual(r.produtos.map((p) => [p.item_id, p.vezes, p.unidades, p.valor]), [['MLB1', 2, 3, 220], ['MLB2', 1, 1, 50]]);
  assert.deepStrictEqual(r.lojas.map((l) => [l.loja, l.pedidos]), [['UNIFULL', 2], ['RICOPI', 1]]);
  assert.deepStrictEqual(r.pagamentos[0], { nome: 'Pix', n: 2 });
  assert.deepStrictEqual(r.cancelados, { qtd: 1, valor: 80 });
  assert.strictEqual(r.devolucoes[0].amount, 100);
});

test('cliente de uma compra só e nomes de pagamento', () => {
  const r = resumirCliente([P({ total_amount: 10, date_created: '2026-11-01T10:00:00Z' })]);
  assert.strictEqual(r.intervalo_dias, null); assert.strictEqual(r.estado, null); assert.deepStrictEqual(r.pagamentos, []);
  assert.strictEqual(resumirCliente([]).ticket, 0);
  assert.strictEqual(nomePagamento('ticket', 'bolbradesco'), 'Boleto');
  assert.strictEqual(nomePagamento('account_money', 'account_money'), 'Saldo Mercado Pago');
  assert.strictEqual(nomePagamento(null, null), null);
});

test('perfil de compras: horário, dia, ritmo e atraso (v197)', () => {
  const { perfilCompras } = require('../src/clienteResumo');
  // 4 voltas a cada ~30 dias, sempre por volta de 20h (SP = 23h UTC), começo do mês
  const ped = ['2026-07-02T23:10:00Z', '2026-08-01T23:30:00Z', '2026-08-01T23:40:00Z', '2026-09-02T22:50:00Z', '2026-10-03T23:05:00Z']
    .map((d) => ({ date_created: d }));
  const p = perfilCompras(ped, new Date('2026-12-02T15:00:00Z').getTime());
  assert.strictEqual(p.compras, 5); assert.strictEqual(p.dias_de_compra, 4);
  assert.deepStrictEqual(p.intervalos_dias, [30, 32, 31]); assert.strictEqual(p.intervalo_mediano, 31);
  assert.strictEqual(p.regularidade, 'regular');
  assert.strictEqual(p.turno_mais_comum.turno, 'noite'); assert.strictEqual(p.hora_mais_comum.hora, 20);
  assert.strictEqual(p.periodo_mes_mais_comum.periodo, 'início do mês (1–10)');
  assert.strictEqual(p.dias_entre_primeira_e_ultima, 93);
  assert.strictEqual(p.proxima_compra_esperada, '2026-11-03');
  assert.strictEqual(p.dias_sem_comprar, 59); assert.strictEqual(p.atraso_dias, 28); assert.strictEqual(p.situacao, 'atrasado');
  assert.strictEqual(perfilCompras([]), null);
  assert.strictEqual(perfilCompras([{ date_created: '2026-11-30T12:00:00Z' }], new Date('2026-12-02T12:00:00Z').getTime()).situacao, 'só uma volta');
});
