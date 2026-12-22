// PGDAS-D: leitor do extrato (js/pgdas.js) e regras do RBT12 oficial. Dados fictícios no layout real.
const test = require('node:test');
const assert = require('node:assert');
const { parse, montarLinhas } = require('../../js/pgdas');
const t = require('../src/tributario');

const extrato = ({ rbt12 = '120.000,00 0,00 120.000,00', p = '', jan = '10.000,00' } = {}) => `Extrato do Simples Nacional
PGDAS-D 2018 Versão 2.2.32
CNPJ Básico: 11.222.333 Nome Empresarial: ALFA TESTE LTDA
Período de Apuração (PA): 01/2026
Total de Receitas Brutas (R$) Mercado Interno Mercado Externo Total
Receita Bruta do PA (RPA) - Competência 20.000,00 0,00 20.000,00
Receita bruta acumulada nos doze meses anteriores ao PA
${rbt12}
(RBT12)
Receita bruta acumulada nos doze meses anteriores ao PA
${p}
proporcionalizada (RBT12p)
Receita bruta acumulada no ano-calendário corrente (RBA) 20.000,00 0,00 20.000,00
2.2.1) Mercado Interno
01/2025 ${jan} 02/2025 10.000,00 03/2025 10.000,00 04/2025 10.000,00
05/2025 10.000,00 06/2025 10.000,00 07/2025 10.000,00 08/2025 10.000,00
09/2025 10.000,00 10/2025 10.000,00 11/2025 10.000,00 12/2025 10.000,00
2.2.2) Mercado Externo
01/2025 0,00 02/2025 0,00
2.3) Folha de Salários Anteriores (R$)
01/2025 999,00
4) Total Geral da Empresa
Total do Débito Declarado (exigível + suspenso) (R$)
1,00 1,00 1,00 1,00 1,00 1,00 1,00 1,00 8,00
Total do Débito Exigível (R$)
IRPJ CSLL COFINS PIS/Pasep INSS/CPP ICMS IPI ISS Total
44,00 28,00 101,92 22,08 332,00 272,00 0,00 0,00 800,00
5) Este item não se aplica`;

test('extrato: lê CNPJ, mês, receita, RBT12, DAS, PIS+COFINS e meses anteriores (sem a folha)', () => {
  const d = parse(extrato());
  assert.deepStrictEqual([d.cnpj_base, d.nome, d.periodo, d.receita, d.rbt12, d.das, d.pis_cofins, d.avisos], ['11222333', 'ALFA TESTE LTDA', '2026-01', 20000, 120000, 800, 124, []]);
  assert.strictEqual(Object.keys(d.receitas).length, 12);
  assert.strictEqual(d.receitas['2025-01'], 10000);
});
test('extrato: usa o RBT12 proporcionalizado e avisa quando a soma não bate ou falta valor', () => {
  assert.strictEqual(parse(extrato({ p: '240.000,00 0,00 240.000,00' })).rbt12, 240000);
  assert.match(parse(extrato({ jan: '9.000,00' })).avisos[0], /não bate com o RBT12/);
  assert.match(parse(extrato({ rbt12: '' })).avisos.join(), /RBT12/);
  assert.match(parse('Nota fiscal qualquer').erro, /não é o “Extrato/);
});
test('pedaços do pdf.js viram linhas na ordem de leitura', () => {
  const i = (str, x, y) => ({ str, transform: [1, 0, 0, 1, x, y] });
  assert.strictEqual(montarLinhas([i('B', 50, 100.5), i('C', 10, 90), i('A', 10, 100), i(' ', 0, 100)]), 'A B\nC');
});
test('RBT12 oficial: do mês, pela soma dos meses impressos, ou nenhum', () => {
  const d = parse(extrato()), regs = [d];
  assert.deepStrictEqual(t.rbt12Oficial(regs, '2026-01'), { rbt12: 120000, fonte: 'pgdas', periodo: '2026-01' });
  assert.deepStrictEqual(t.rbt12Oficial(regs, '2026-02'), { rbt12: 130000, fonte: 'pgdas_soma', periodo: '2026-01' });   // sai jan/25, entra jan/26
  assert.strictEqual(t.rbt12Oficial(regs, '2026-03'), null);
  assert.strictEqual(t.rbt12Atual(regs, '2026-05').fonte, 'pgdas_ultimo');
  assert.strictEqual(t.rbt12Atual([], '2026-05'), null);
});
test('validarPgdas: aceita o certo e explica o erro', () => {
  const ok = { cnpj_base: '11222333000181', periodo: '2026-01', rbt12: 120000, receita: 20000, das: 800, pis_cofins: 124, receitas: { '2025-12': 5, '2026-02': 9, lixo: 1 }, origem: 'pdf' };
  assert.deepStrictEqual(t.validarPgdas(ok, '2026-12').receitas, { '2025-12': 5 });
  assert.strictEqual(t.validarPgdas(ok, '2026-12').cnpj_base, '11222333');
  assert.throws(() => t.validarPgdas({ ...ok, cnpj_base: '' }, '2026-12'), /empresa/);
  assert.throws(() => t.validarPgdas({ ...ok, periodo: '2027-01' }, '2026-12'), /ainda não chegou/);
  assert.throws(() => t.validarPgdas({ ...ok, das: 30000 }, '2026-12'), /trocados/);
  assert.throws(() => t.validarPgdas({ ...ok, rbt12: null }, '2026-12'), /RBT12/);
});
test('mesInteiro e partilha do extrato no simulador', () => {
  assert.strictEqual(t.mesInteiro({ de: '2026-02-01', ate: '2026-02-28' }), '2026-02');
  assert.strictEqual(t.mesInteiro({ de: '2026-02-01', ate: '2026-02-27' }), null);
  const r = t.simularCbs({ receita: 20000, das: 800, faixa: 1, custo: 0, aliquota_cbs: 0, partilha_pct: 10 });
  assert.strictEqual(r.b.das_sem_cbs, 720);
  assert.strictEqual(r.partilha_pct, 10);
});
