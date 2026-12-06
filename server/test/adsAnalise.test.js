const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../src/adsAnalise');

test('periodo: presets e período anterior de mesmo tamanho', () => {
  const h = '2026-12-05';
  assert.deepStrictEqual([A.periodo('hoje', h).de, A.periodo('hoje', h).ate], ['2026-12-05', '2026-12-05']);
  assert.strictEqual(A.periodo('ontem', h).de, '2026-12-04');
  const p7 = A.periodo('7d', h);
  assert.deepStrictEqual([p7.de, p7.ate, p7.dias], ['2026-11-28', '2026-12-04', 7]);
  assert.deepStrictEqual([p7.anterior.de, p7.anterior.ate], ['2026-11-21', '2026-11-27']);
  assert.deepStrictEqual([A.periodo('mes', h).de, A.periodo('mes', h).ate], ['2026-12-01', '2026-12-05']);
  const ma = A.periodo('mes_ant', h);
  assert.deepStrictEqual([ma.de, ma.ate, ma.dias], ['2026-11-01', '2026-11-30', 30]);
  assert.strictEqual(A.periodo('custom', h, '2026-10-01', '2026-10-10').dias, 10);
  assert.strictEqual(A.periodo('custom', h, 'x', 'y').chave, '7d');   // inválido → 7 dias
});

test('kpis: ROAS, ACOS, TACOS, CPC, CTR, conversão e custo por venda', () => {
  const k = A.kpis({ cost: 177.95, total_amount: 4875.71, direct_amount: 4548.32, indirect_amount: 327.39, units: 30, prints: 42938, clicks: 308 }, 30000);
  assert.ok(Math.abs(k.roas - 27.4) < 0.01);
  assert.ok(Math.abs(k.acos - 3.65) < 0.01);
  assert.ok(Math.abs(k.tacos - 0.593) < 0.001);
  assert.ok(Math.abs(k.cpc - 0.578) < 0.001);
  assert.ok(Math.abs(k.ctr - 0.717) < 0.001);
  assert.ok(Math.abs(k.taxa_conversao - 9.74) < 0.01);
  assert.ok(Math.abs(k.investimento_por_venda - 5.93) < 0.01);
  const z = A.kpis({}, null);
  assert.strictEqual(z.roas, null); assert.strictEqual(z.tacos, null);
});

test('classificar: margem manda (PREJUÍZO), SEM RESULTADO, ESCALA, OTIMIZAR, MANTER', () => {
  const m = A.METAS_PADRAO;
  assert.strictEqual(A.classificar({ investimento: 50, vendas: 0 }, m).classe, 'SEM_RESULTADO');
  assert.strictEqual(A.classificar({ investimento: 5, vendas: 0 }, m).classe, 'MANTER');
  // ROAS 10 parece bom, mas ACOS 10% > margem 8% → prejuízo
  assert.strictEqual(A.classificar({ investimento: 100, vendas: 10, roas: 10, acos: 10, mc_pct: 8, lucro_ads: -20, cobertura_margem: 1, dias: 7 }, m).classe, 'PREJUIZO');
  assert.strictEqual(A.METAS_PADRAO.roas_meta, 20);   // pedido do usuário: ROAS < 20 alerta
  assert.strictEqual(A.classificar({ investimento: 100, vendas: 20, roas: 25, acos: 4, mc_pct: 20, lucro_ads: 300, cobertura_margem: 1, dias: 7 }, m).classe, 'ESCALA');
  assert.strictEqual(A.classificar({ investimento: 300, vendas: 5, roas: 4, acos: 25, mc_pct: 30, lucro_ads: 50, cobertura_margem: 1, share_investimento: 0.3, dias: 7 }, m).classe, 'OTIMIZAR');
  assert.strictEqual(A.classificar({ investimento: 40, vendas: 2, roas: 5, acos: 20, mc_pct: 30, lucro_ads: 5, cobertura_margem: 1, share_investimento: 0.02, dias: 7 }, m).classe, 'MANTER');
  // sem margem cadastrada: cai no ACOS × meta
  assert.strictEqual(A.classificar({ investimento: 100, vendas: 20, roas: 25, acos: 4, mc_pct: null, dias: 7 }, m).classe, 'ESCALA');
});

test('destaques por produto', () => {
  const m = A.METAS_PADRAO;
  assert.ok(A.destaques({ investimento: 10, vendas: 5, roas: 45 }, m).includes('eficiente'));
  assert.ok(A.destaques({ investimento: 80, vendas: 0, roas: 0 }, m, { p75Investimento: 50 }).includes('gasta_vende_pouco'));
  assert.ok(A.destaques({ impressoes: 5000, ctr: 0.1 }, m).includes('impressao_sem_clique'));
  assert.ok(A.destaques({ cliques: 80, taxa_conversao: 0.5 }, m).includes('clique_sem_conversao'));
  const d = A.destaques({ investimento: 30, vendas: 4, roas: 22, acos: 4.5, mc_pct: 4, lucro_apos_ads: -5 }, m);
  assert.ok(d.includes('roas_bom_margem_ruim')); assert.ok(d.includes('prejuizo_apos_ads'));
});

test('alertas: orçamento, sem vendas, ROAS/ACOS, CPC, conversão e margem negativa', () => {
  const m = A.METAS_PADRAO;
  const l = A.alertas({
    camps: [
      { campaign_id: 1, nome: 'A', daily_budget: 10, ontem_investimento: 15, atual: { investimento: 60, vendas: 0 } },
      { campaign_id: 2, nome: 'B', atual: { investimento: 200, vendas: 10, roas: 3, acos: 33, cpc: 1.5, cliques: 120, taxa_conversao: 2 }, anterior: { cpc: 1, taxa_conversao: 5 } },
    ],
    prods: [{ item_id: 'MLB1', titulo: 'X', investimento: 40, lucro_apos_ads: -12 }],
  }, m);
  const tipos = l.map((x) => x.tipo);
  ['acima_orcamento', 'sem_vendas', 'roas_baixo', 'cpc_alta', 'conversao_queda', 'margem_negativa'].forEach((t) => assert.ok(tipos.includes(t), t));
  assert.strictEqual(l[0].nivel, 'alto');
  assert.ok(A.textoTelegram(l).includes('ADS Campanha ML — alertas'));
  assert.strictEqual(A.textoTelegram([]), '');
});

test('lerMetas: aceita JSON parcial e ignora inválidos', () => {
  const m = A.lerMetas('{"acos_max":10,"roas_meta":"x"}');
  assert.strictEqual(m.acos_max, 10); assert.strictEqual(m.roas_meta, 20);
});

test('alertas: ROAS baixo e ACOS alto viram UM alerta; valores em R$ com vírgula', () => {
  const l = A.alertas({ camps: [{ campaign_id: 1, nome: 'X', atual: { investimento: 423.5, vendas: 3, roas: 15, acos: 6.7 } }] }, A.METAS_PADRAO);
  assert.deepStrictEqual(l.map((x) => x.tipo), ['roas_baixo']);
  assert.ok(l[0].texto.includes('ROAS 15,0 abaixo da meta 20 (ACOS 6,7% · limite 5%)'));
  const s = A.alertas({ camps: [{ campaign_id: 2, nome: 'Y', atual: { investimento: 423.5, vendas: 0 } }] }, A.METAS_PADRAO);
  assert.ok(/R\$ 423,50 em 7 dias/.test(s[0].texto));
  // metas que não batem entre si (ROAS 2, ACOS 5%): ACOS alto aparece sozinho
  const m = A.lerMetas({ roas_meta: 2, acos_max: 5 });
  assert.deepStrictEqual(A.alertas({ camps: [{ campaign_id: 3, nome: 'Z', atual: { investimento: 100, vendas: 5, roas: 10, acos: 10 } }] }, m).map((x) => x.tipo), ['acos_alto']);
});

test('montarDiario: dias sem dado viram zero, TACOS por empresa e total, só empresas que investiram', () => {
  const r = A.montarDiario({ de: '2026-12-01', ate: '2026-12-03',
    ads: [{ dia: '2026-12-01', store_id: '1', cost: 50, fat_ads: 500, vendas: 3 }, { dia: '2026-12-03', store_id: '1', cost: 30, fat_ads: 100, vendas: 1 },
      { dia: '2026-12-01', store_id: '2', cost: 20, fat_ads: 80, vendas: 1 }],
    fat: [{ dia: '2026-12-01', store_id: '1', fat: 1000 }, { dia: '2026-12-01', store_id: '2', fat: 400 }, { dia: '2026-12-02', store_id: '1', fat: 600 },
      { dia: '2026-12-02', store_id: '9', fat: 999 }],
    lojas: [{ id: '1', nickname: 'UNIFULL' }, { id: '2', nickname: 'TOP MIX' }, { id: '9', nickname: 'SEM ADS' }] });
  assert.deepStrictEqual(r.dias.map((d) => d.dia), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepStrictEqual(r.lojas.map((l) => l.nome), ['UNIFULL', 'TOP MIX']);          // SEM ADS fica de fora
  assert.strictEqual(r.dias[0].total.investimento, 70);
  assert.ok(Math.abs(r.dias[0].total.tacos - 5) < 1e-9);                                 // 70 / 1400
  assert.strictEqual(r.dias[1].total.investimento, 0); assert.strictEqual(r.dias[1].total.tacos, 0);
  assert.strictEqual(r.dias[2].por_loja['1'].tacos, null);                               // gastou sem vender
  assert.strictEqual(r.totais.investimento, 100); assert.strictEqual(r.totais.dias_com_gasto, 2); assert.strictEqual(r.totais.media_dia, 50);
  assert.deepStrictEqual(r.totais.maior_dia, { dia: '2026-12-01', investimento: 70 });
});
