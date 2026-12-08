const { test } = require('node:test');
const assert = require('node:assert/strict');
const re = require('../src/ritmoEmbalagem');

test('ritmo embalagem: média por hora, projeção 8 h e tempo médio', () => {
  // dado real de 07/12/2026: 164 pacotes em 7,71 h
  const r = re.resumoDia({ pacotes: 164, pedidos: 170, tempo_medio_seg: 155, seg_trabalho: 27756, primeiro: '07:02', ultimo: '14:42' }, 'seg., 07/12');
  assert.equal(r.media_hora, 21.3);
  assert.equal(r.projecao_8h, 170);
  assert.equal(r.horas_trabalho, 7.71);
  assert.equal(r.pedidos, 170); assert.equal(r.dia, 'seg., 07/12');
});

test('ritmo embalagem: menos de 15 min de trabalho ou sem bipe → sem média', () => {
  assert.equal(re.resumoDia({ pacotes: 3, seg_trabalho: 600 }).media_hora, null);
  assert.equal(re.resumoDia({ pacotes: 0, seg_trabalho: 0 }).projecao_8h, null);
  assert.equal(re.resumoDia(null).pacotes, 0);
});

test('ritmo embalagem: antes das 11 h mostra o dia anterior; a partir das 11 h, hoje', () => {
  assert.equal(re.modoRitmo(7), 'anterior');
  assert.equal(re.modoRitmo(10), 'anterior');
  assert.equal(re.modoRitmo(11), 'hoje');
  assert.equal(re.modoRitmo(17), 'hoje');
  assert.equal(re.fmtTempo(155), '2 min 35 s'); assert.equal(re.fmtTempo(48), '48 s'); assert.equal(re.fmtTempo(120), '2 min');
  assert.equal(re.fmtHoras(7.71), '7h43');
  assert.match(re.SQL_DIA, /interval '30 minutes'/, 'pausa > 30 min não conta como trabalho');
});
