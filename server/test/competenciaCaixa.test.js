const test = require('node:test');
const assert = require('node:assert');
const CC = require('../../js/competenciaCaixa.js');

test('classificar: categoria manda; motivo só desempata categoria genérica', () => {
  assert.strictEqual(CC.classificar('FATURA MERCADO LIVRE/FULL/ADS', 'x').id, 'marketplace');
  assert.strictEqual(CC.classificar('Cartão de Crédito', 'SANTANDER — Fornecedor Principal').id, 'cartao');
  assert.strictEqual(CC.classificar('PESSOAL', 'CARTAO DE CREDITO ITAU').id, 'pessoal');
  assert.strictEqual(CC.classificar('Geral', 'PAGAMENTO FLEX PEX DIA 20').id, 'marketplace');
  assert.strictEqual(CC.classificar('Imposto', 'DAS / RSOUZA').id, 'imposto');
  assert.strictEqual(CC.classificar('ALUGUEL', 'ALUGUEL AV').id, 'despesa');
  assert.strictEqual(CC.classificar('', '').id, 'despesa');
});

test('resumoMes: lucro competência × saldo do caixa do mês', () => {
  const r = CC.resumoMes({
    m: 11, y: 2026, dre: { rec: 1000, custoVar: 700, cmv: 400, desp: 100 },
    caixa: [
      { date: '2026-11-03', type: 'income', value: 800 },
      { date: '2026-11-10', type: 'expense', value: 500, category: 'FORNECEDOR' },
      { date: '2026-11-12', type: 'expense', value: 150, category: 'PESSOAL' },
      { date: '2026-10-30', type: 'income', value: 999 },          // outro mês: fora
    ],
    recebiveis: [{ date: '2026-11-28', value: 150, recebido: false }, { date: '2026-11-02', value: 90, recebido: true }],
    compras: [{ data_compra: '2026-11-05', valor_total: 600 }],
  });
  assert.strictEqual(r.lucro, 200);
  assert.strictEqual(r.entradas, 800);
  assert.strictEqual(r.saidas, 650);
  assert.strictEqual(r.saldo, 150);
  assert.strictEqual(r.diferenca, 50);
  assert.strictEqual(r.aLiberar, 150);
  assert.strictEqual(r.estoqueFormado, 200);
  assert.strictEqual(r.vendasNaoCaidas, 200);
  assert.deepStrictEqual(r.grupos.map((g) => g.id), ['estoque', 'pessoal']);
  const ex = CC.explicacoes(r, (v) => 'R$' + v);
  assert.ok(ex.some((e) => e.t.includes('Comprou')));
  assert.ok(ex.some((e) => e.t.includes('pessoais')));
});

test('resumoExtrato: usa o resumo mensal do OFX, ignora entre contas/aplicação', () => {
  const ofxMeses = [{ mes: '2026-11', entradas: 900, saidas: 700, lancamentos: 40, sem_categoria: 2, saldo_inicial: 1000, saldo_final: 1200,
    categorias: { entradas: [{ categoria: 'repasse_marketplace', total: 900 }, { categoria: 'entre_contas', total: 300 }],
      saidas: [{ categoria: 'fornecedores', total: 400 }, { categoria: 'pessoal', total: 100 }, { categoria: 'servicos', total: 200 }, { categoria: 'investimento', total: 50 }] } }];
  const r = CC.resumoExtrato({ m: 11, y: 2026, dre: { rec: 1000, custoVar: 700, cmv: 400, desp: 100 }, ofxMeses,
    nomes: { repasse_marketplace: { nome: 'Repasse de marketplace', ico: '🟡' } }, fluxoSaldo: 150 });
  assert.strictEqual(r.temExtrato, true);
  assert.strictEqual(r.lucro, 200);
  assert.strictEqual(r.saldo, 200);
  assert.strictEqual(r.diferenca, 0);
  assert.strictEqual(r.foraTotal, 350);
  assert.deepStrictEqual(r.entradasCat.map((c) => c.nome), ['Repasse de marketplace']);
  assert.deepStrictEqual(r.grupos.map((g) => g.id), ['estoque', 'despesa', 'pessoal']);
  assert.strictEqual(r.fluxoSaldo, 150);
  const sem = CC.resumoExtrato({ m: 12, y: 2026, dre: { rec: 10 }, ofxMeses });
  assert.strictEqual(sem.temExtrato, false);
});
