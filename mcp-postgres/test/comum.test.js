import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodo, filtroPedidos } from '../src/tools/comum.js';

test('período: padrão 30 dias, valida ordem e máximo', () => {
  const p = periodo({ ate: '2026-12-07' });
  assert.deepEqual(p, { ini: '2026-11-08', fim: '2026-12-07' });
  assert.throws(() => periodo({ de: '2026-12-08', ate: '2026-12-07' }), /depois/);
  assert.throws(() => periodo({ de: '2025-01-01', ate: '2026-12-07' }), /400/);
});

test('filtro de pedidos: parâmetros na ordem certa', () => {
  const f = filtroPedidos({ ini: '2026-12-01', fim: '2026-12-07' }, { store_id: '123', marketplace: 'ML' });
  assert.deepEqual(f.params, ['2026-12-01', '2026-12-07', '123', 'ML']);
  assert.match(f.where, /o\.store_id = \$3::bigint/);
  assert.match(f.where, /mk\.code = \$4/);
});
