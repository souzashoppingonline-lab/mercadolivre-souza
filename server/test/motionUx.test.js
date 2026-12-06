// Regras de front (06/12/2026): solid drawing (volume conservado nas poses) e Lei de Postel (entrada liberal, saída canônica).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
require('../../js/motion.js');
require('../../js/ux.js');
const { Motion, UX } = globalThis;

test('solid drawing: poses prontas conservam volume (sx×sy entre 0,9 e 1,1)', () => {
  for (const [nome, lista] of Object.entries(Motion.POSES)) assert.deepStrictEqual(Motion.volume(lista), [], nome);
  assert.deepStrictEqual(Motion.volume([{ pose: 'balão', sx: 1.5, sy: 1.2 }]), ['balão']);
});

test('solid drawing: @keyframes ss-* de css/style.css conservam volume', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../css/style.css'), 'utf8');
  const ruins = [];
  for (const m of css.matchAll(/@keyframes (ss-[\w-]+)\s*\{(.*)\}\s*$/gm)) {
    for (const s of m[2].matchAll(/scale\(([\d.]+),\s*([\d.]+)\)/g)) {
      const sx = Number(s[1]), sy = Number(s[2]);
      if (sx !== sy && Math.abs(sx * sy - 1) > 0.1) ruins.push(`${m[1]} scale(${sx}, ${sy})`);
    }
  }
  assert.deepStrictEqual(ruins, []);
});

test('Lei de Postel: UX.numero aceita como a pessoa digita', () => {
  const casos = { 'R$ 1.234,56': 1234.56, '1234.56': 1234.56, '1,234.56': 1234.56, '10,5%': 10.5, '1.234': 1234, '1.234.567': 1234567,
    ' 7 ': 7, '-3,5': -3.5, '(120,00)': -120, 'R$10': 10, '0,99': 0.99, '1,5': 1.5 };
  for (const [e, v] of Object.entries(casos)) assert.strictEqual(UX.numero(e), v, e);
  for (const e of ['', 'abc', '12a', null]) assert.strictEqual(UX.numero(e), null, String(e));
});

test('Lei de Postel: UX.data aceita dd/mm/aaaa, d/m/aa, ISO — e rejeita data impossível', () => {
  assert.strictEqual(UX.data('05/12/2026'), '2026-12-05');
  assert.strictEqual(UX.data('5/12/26'), '2026-12-05');
  assert.strictEqual(UX.data('5-12-2026'), '2026-12-05');
  assert.strictEqual(UX.data('2026-12-05T10:00:00Z'), '2026-12-05');
  assert.strictEqual(UX.data('31/02/2026'), null);
  assert.strictEqual(UX.data('ontem'), null);
});

test('Limiar de Doherty: UX.aguardar dá retorno na hora e só gira depois de 400 ms', async () => {
  const cls = new Set();
  const el = { disabled: false, classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) }, setAttribute() {}, removeAttribute() {} };
  const rapida = UX.aguardar(el, Promise.resolve(42));
  assert.strictEqual(el.disabled, true);
  assert.strictEqual(await rapida, 42);
  assert.strictEqual(el.disabled, false); assert.ok(!cls.has('ux-esperando'));
  const lenta = UX.aguardar(el, new Promise((ok) => setTimeout(() => ok('x'), 60)), { ms: 20 });
  await new Promise((ok) => setTimeout(ok, 35));
  assert.ok(cls.has('ux-esperando'));
  assert.strictEqual(await lenta, 'x'); assert.ok(!cls.has('ux-esperando'));
});

test('arcos: Motion.arcoPoses sobe acima da reta no meio, chega no destino e conserva volume', () => {
  const l = Motion.arcoPoses(200, 0, 40);
  const meio = l.find((q) => q.em === .5);
  assert.strictEqual(meio.ty, -40);                       // topo da curva
  assert.deepStrictEqual([l[4].tx, l[4].ty], [200, 0]);   // chegou
  assert.deepStrictEqual(Motion.volume(l), []);
});
