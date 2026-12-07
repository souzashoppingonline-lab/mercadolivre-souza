import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarLeitura, validarEscrita, selectAntes, SqlRecusado } from '../src/sqlGuard.js';

const recusa = async (p, re) => assert.rejects(p, (e) => e instanceof SqlRecusado && (!re || re.test(e.message)));

test('leitura: aceita SELECT, WITH, UNION, EXPLAIN de SELECT', async () => {
  for (const q of ['SELECT 1', 'select * from orders where store_id = $1;', 'WITH x AS (SELECT 1 a) SELECT a FROM x',
    'SELECT 1 UNION ALL SELECT 2', 'EXPLAIN SELECT * FROM orders', "SELECT now() AT TIME ZONE 'America/Sao_Paulo'"]) {
    await validarLeitura(q);
  }
});

test('leitura: bloqueia escrita, DDL, múltiplas instruções e truques', async () => {
  await recusa(validarLeitura('SELECT 1; SELECT 2'), /exatamente 1/);
  await recusa(validarLeitura('SELECT 1; DROP TABLE orders'), /exatamente 1/);
  await recusa(validarLeitura('DELETE FROM orders'), /só leitura/);
  await recusa(validarLeitura('UPDATE items SET cost = 0'), /só leitura/);
  await recusa(validarLeitura('INSERT INTO items VALUES (1)'), /só leitura/);
  await recusa(validarLeitura('DROP TABLE orders'), /só leitura/);
  await recusa(validarLeitura('ALTER TABLE orders ADD x int'), /só leitura/);
  await recusa(validarLeitura('TRUNCATE orders'), /só leitura/);
  await recusa(validarLeitura('CREATE TABLE x (a int)'), /só leitura/);
  await recusa(validarLeitura('GRANT ALL ON orders TO public'), /só leitura/);
  await recusa(validarLeitura('SET statement_timeout = 0'), /só leitura/);
  await recusa(validarLeitura('COPY orders TO STDOUT'), /só leitura/);
  await recusa(validarLeitura('BEGIN'), /só leitura/);
  await recusa(validarLeitura('WITH d AS (DELETE FROM orders RETURNING *) SELECT * FROM d'), /DELETE/);
  await recusa(validarLeitura('EXPLAIN ANALYZE DELETE FROM orders'), /EXPLAIN só de SELECT/);
  await recusa(validarLeitura('SELECT * INTO nova FROM orders'), /SELECT INTO/);
  await recusa(validarLeitura('SELECT * FROM orders FOR UPDATE'), /FOR UPDATE/);
  await recusa(validarLeitura("SELECT set_config('default_transaction_read_only','off',false)"), /set_config/);
  await recusa(validarLeitura('SELECT pg_sleep(100)'), /pg_sleep/);
  await recusa(validarLeitura("SELECT pg_read_file('/etc/passwd')"), /pg_read_file/);
  await recusa(validarLeitura("SELECT * FROM dblink('x','y') AS t(a int)"), /dblink/);
  await recusa(validarLeitura("SELECT query_to_xml('delete from orders', true, true, '')"), /query_to_xml/);
  await recusa(validarLeitura('SELECT pg_terminate_backend(1)'), /pg_terminate/);
  await recusa(validarLeitura("SELECT nextval('x')"), /nextval/);
  await recusa(validarLeitura('SELECT lo_import(1)'), /lo_import/);
  await recusa(validarLeitura('SELECT access_token FROM stores'), /credencial/);
  await recusa(validarLeitura('SELECT s.refresh_token FROM stores s'), /credencial/);
  await recusa(validarLeitura('SELECT * FROM staff_users'), /protegida/);
  await recusa(validarLeitura('SELECT * FROM public.app_config'), /protegida/);
  await recusa(validarLeitura('SELECT (SELECT password_hash FROM x LIMIT 1)'), /credencial/);
  await recusa(validarLeitura('SELEC 1'), /inválido/);
  await recusa(validarLeitura(''), /vazio/);
  await recusa(validarLeitura('SELECT 1', { maxChars: 3 }), /grande/);
});

test('escrita: aceita só UPDATE com WHERE e INSERT VALUES em tabela liberada', async () => {
  const tabelas = ['items', 'sku_costs'];
  const u = await validarEscrita("UPDATE items SET cost = 10.5 WHERE ml_id = 'MLB1';", { tabelas });
  assert.equal(u.tabela, 'items');
  await validarEscrita("INSERT INTO sku_costs (sku, cost) VALUES ('A', 1), ('B', 2) ON CONFLICT DO NOTHING", { tabelas });
  await recusa(validarEscrita('UPDATE items SET cost = 1', { tabelas }), /sem WHERE/);
  await recusa(validarEscrita("UPDATE orders SET status = 'x' WHERE ml_id = '1'", { tabelas }), /não está liberada/);
  await recusa(validarEscrita("DELETE FROM items WHERE ml_id = '1'", { tabelas }), /só UPDATE ou INSERT/);
  await recusa(validarEscrita('TRUNCATE items', { tabelas }), /só UPDATE ou INSERT/);
  await recusa(validarEscrita('DROP TABLE items', { tabelas }), /só UPDATE ou INSERT/);
  await recusa(validarEscrita("UPDATE items SET cost = 1 WHERE ml_id = '1'; DELETE FROM items", { tabelas }), /exatamente 1/);
  await recusa(validarEscrita('UPDATE items SET cost = o.unit_price FROM orders o WHERE o.item_id = items.ml_id', { tabelas }), /FROM/);
  await recusa(validarEscrita("UPDATE items SET cost = 1 WHERE ml_id = '1' RETURNING *", { tabelas }), /RETURNING/);
  await recusa(validarEscrita("WITH x AS (SELECT 1) UPDATE items SET cost = 1 WHERE ml_id = '1'", { tabelas }), /WITH/);
  await recusa(validarEscrita('INSERT INTO items SELECT * FROM items', { tabelas }), /VALUES/);
  await recusa(validarEscrita("INSERT INTO sku_costs (sku) VALUES ('a') ON CONFLICT (sku) DO UPDATE SET cost = 1", { tabelas }), /DO NOTHING/);
  await recusa(validarEscrita("UPDATE items SET cost = (SELECT pg_sleep(1))::text::numeric WHERE ml_id = '1'", { tabelas }), /pg_sleep/);
  await recusa(validarEscrita("UPDATE items SET cost = 1 WHERE ml_id IN (SELECT item_id FROM (DELETE FROM orders RETURNING item_id) d)", { tabelas }));
  await recusa(validarEscrita("UPDATE other.items SET cost = 1 WHERE ml_id = '1'", { tabelas }), /public/);
});

test('escrita: monta o SELECT do "antes" com a mesma condição', async () => {
  const tabelas = ['items'];
  const sql = "UPDATE items SET observacao_embalagem = 'onde where vai' WHERE (ml_id = 'MLB1' OR ml_id = 'MLB2') AND cost IS NULL;";
  const v = await validarEscrita(sql, { tabelas });
  const q = await selectAntes(sql.replace(/;$/, ''), v);
  assert.equal(q, `SELECT * FROM public."items" WHERE (ml_id = 'MLB1' OR ml_id = 'MLB2') AND cost IS NULL`);
  const ins = await validarEscrita("INSERT INTO items (ml_id) VALUES ('x')", { tabelas });
  assert.equal(await selectAntes("INSERT INTO items (ml_id) VALUES ('x')", ins), null);
});
