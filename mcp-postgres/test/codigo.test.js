import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarCodigo, conferirCodigo } from '../src/tools/correcoes.js';
import { SqlRecusado } from '../src/sqlGuard.js';

const S = 'segredo-de-teste-com-tamanho-suficiente';
const SQL = "UPDATE items SET cost = 1 WHERE ml_id = 'MLB1'";

test('código de confirmação: confere SQL, validade e assinatura', () => {
  const c = gerarCodigo(S, SQL, 3, 10, 1000);
  assert.equal(conferirCodigo(S, c, SQL, 2000), 3);
  assert.equal(conferirCodigo(S, c, SQL + ';', 2000), 3);                      // ; no fim não muda
  assert.throws(() => conferirCodigo(S, c, SQL.replace('1', '2'), 2000), (e) => e instanceof SqlRecusado && /diferente/.test(e.message));
  assert.throws(() => conferirCodigo(S, c, SQL, 1000 + 11 * 60000), /vencido/);
  assert.throws(() => conferirCodigo('outro-segredo', c, SQL, 2000), /inválido/);
  assert.throws(() => conferirCodigo(S, c.slice(0, -2) + 'xx', SQL, 2000), /inválido/);
  assert.throws(() => conferirCodigo(S, '', SQL, 2000), /inválido/);
});
