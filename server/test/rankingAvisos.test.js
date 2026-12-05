const test = require('node:test');
const assert = require('node:assert');
const av = require('../src/rankingAvisos');

const ad = { id: 1, ml_id: 'MLB123', title: 'Kit <Panelas>', fase: 'catalogo', sales_count: 21, milestone_every: 5, ciclo: 3 };

test('mudança de estágio mostra de → para e que o nº continua', () => {
  const m = av.fase(ad, 'rankeando', 'catalogo');
  assert.match(m, /🔀 <b>Mudou de estágio<\/b>/);
  assert.match(m, /🚀 Em rankeamento  ➜  <b>🏆 Catálogo \(Buy Box\)<\/b>/);
  assert.match(m, /21 venda\(s\) acumulada\(s\) — o nº continua/);
  assert.match(m, /Kit &lt;Panelas&gt;/);
  assert.match(m, /<code>MLB123<\/code>/);
});

test('ADS: só os campos que mudaram de verdade; nada mudou → null', () => {
  const antes = { ...ad, roas: '4.5', ads_investido: null, campanha_nome: 'Black' };
  const m = av.ads(ad, antes, { roas: '6', ads_investido: 120, campanha_nome: 'Black' });
  assert.match(m, /📈 ROAS: 4.5  ➜  <b>6<\/b>/);
  assert.match(m, /💸 Investido em ADS: —  ➜  <b>R\$\s120,00<\/b>/);
  assert.doesNotMatch(m, /Campanha:/);
  assert.equal(av.ads(ad, antes, { roas: 4.5 }), null);
  assert.equal(av.ads(ad, antes, { campanha_nome: 'Black' }), null);
});

test('entrou / reativado / pausa / saiu / nota / link', () => {
  assert.match(av.entrou({ ...ad, sales_count: 0 }), /➕ <b>Entrou no Rankeamento<\/b>[\s\S]*📍 Estágio: <b>🏆 Catálogo/);
  assert.doesNotMatch(av.entrou({ ...ad, sales_count: 0 }), /acumulada/);
  assert.match(av.entrou(ad, { reativado: true }), /Voltou pro Rankeamento[\s\S]*21 venda\(s\) acumulada/);
  assert.match(av.pausa(ad, false), /⏸️ <b>Acompanhamento pausado/);
  assert.match(av.saiu(ad), /Terminou com <b>21<\/b>/);
  assert.match(av.nota(ad, 'troquei <b>fotos</b>', 'fotos'), /Intervenção: 📸 Fotos[\s\S]*troquei &lt;b&gt;fotos/);
  assert.match(av.nota(ad, 'obs', null), /📝 <b>Anotação no card/);
  assert.match(av.link(ad, 'MLB999', 'catalogo', true), /➕ <code>MLB999<\/code> \(catalogo\)/);
});

test('visitas: rodada inteira vira UMA mensagem (maior variação primeiro)', () => {
  const avisos = require('../src/rankingAvisos');
  const lista = [
    { ml_id: 'MLB1', title: 'Anti Mofo Secar 180g Kit C/ 5un', de: 0, para: 2 },
    { ml_id: 'MLB2', title: 'Conjunto 6 Xícaras Com Pires', de: 68, para: 74 },
    { ml_id: 'MLB3', title: 'Kit 3 Potes Vidro Hermeticos', de: 27, para: 36 },
    { ml_id: 'MLB4', title: 'Pedigree Combo 6 Latas', de: 10, para: 4, despencou: true },
  ];
  const msgs = avisos.visitasResumo(lista, 'rankeando');
  assert.strictEqual(msgs.length, 1);
  const m = msgs[0];
  assert.match(m, /Visitas — 4 anúncio\(s\)/);
  assert.match(m, /⬆️ 3 subiram · ⬇️ 1 caíram/);
  assert.ok(m.indexOf('27 → <b>36</b> (+9)') < m.indexOf('68 → <b>74</b> (+6)'));   // +9 antes de +6
  assert.match(m, /⚠️ 10 → <b>4<\/b> \(-6\) <b>despencaram<\/b>/);
  assert.deepStrictEqual(avisos.visitasResumo([], 'rankeando'), []);
  // muitos anúncios → quebra em mais de uma mensagem, cada uma < 3800+linha
  const muitos = Array.from({ length: 120 }, (_, i) => ({ ml_id: 'MLB' + i, title: 'Produto com um título bem comprido número ' + i, de: i, para: i + 1 }));
  const partes = avisos.visitasResumo(muitos, 'ranqueado');
  assert.ok(partes.length > 1);
  assert.ok(partes.every(p => p.length <= 3900));
  assert.match(partes[1], /continuação/);
});

// v197.34 — ciclo de campanha nas mensagens (só Em rankeamento/Catálogo).
test('textoCiclo: mostra o ciclo só onde há ciclo e a virada no marco', () => {
  assert.strictEqual(av.textoCiclo('rankeando', 3), ' · 🔄 <b>Ciclo 3</b>');
  assert.strictEqual(av.textoCiclo('catalogo', null), ' · 🔄 <b>Ciclo 1</b>');
  assert.strictEqual(av.textoCiclo('ranqueado', 4), '');
  assert.ok(av.textoCiclo('rankeando', 2, true).includes('Ciclo 2 encerrado → agora <b>Ciclo 3</b>'));
});

// v197.36 — dados de ADS do card nas mensagens.
test('linhaAds: campanha/orçamento/ROAS do card; vazio fora de rankeando/catálogo', () => {
  assert.strictEqual(av.linhaAds({ fase: 'ranqueado', campanha_nome: 'X' }), '');
  assert.ok(av.linhaAds({ fase: 'rankeando' }).includes('nenhuma campanha cadastrada'));
  const l = av.linhaAds({ fase: 'catalogo', campanha_nome: 'Secar <Verão>', orcamento_diario: '15', roas: '8.5' });
  assert.ok(l.includes('campanha <b>Secar &lt;Verão&gt;</b>'));
  assert.ok(/R\$\s15,00\/dia/.test(l));
  assert.ok(/até R\$\s105,00 em 7 dias/.test(l));
  assert.ok(l.includes('ROAS 8,5'));
});
