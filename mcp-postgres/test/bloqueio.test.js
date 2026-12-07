import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarBloqueio } from '../src/bloqueio.js';
import { paisDoIp, carregarGeo } from '../src/geo.js';

test('bloqueio: 10 tokens errados → bloqueia, grava em disco e continua bloqueado após "reiniciar"', () => {
  const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bloq-')), 'bloqueios.json');
  const b = criarBloqueio({ limite: 10, janelaMin: 15, bloqueioMin: 1440, arquivo: arq });
  for (let i = 1; i <= 9; i++) assert.equal(b.falhou('1.2.3.4', { cliente: 'curl/8' }), false);
  assert.equal(b.bloqueado('1.2.3.4'), false);
  assert.equal(b.falhou('1.2.3.4', { cliente: 'curl/8' }), true);   // 10ª → bloqueou agora
  assert.equal(b.bloqueado('1.2.3.4'), true);
  assert.equal(b.falhou('1.2.3.4'), false);                          // já bloqueado: não conta de novo
  assert.equal(b.bloqueado('5.6.7.8'), false);
  const l = b.lista();
  assert.equal(l.length, 1); assert.equal(l[0].tentativas, 10); assert.equal(l[0].cliente, 'curl/8');
  assert.ok(Date.parse(l[0].ate) - Date.now() > 23.9 * 3600e3);
  const depois = criarBloqueio({ limite: 10, janelaMin: 15, bloqueioMin: 1440, arquivo: arq });   // "restart"
  assert.equal(depois.bloqueado('1.2.3.4'), true);
});

test('país do IP: base local, IP privado = rede local', async () => {
  await carregarGeo();
  assert.equal(paisDoIp('177.71.1.1').codigo, 'BR');
  assert.equal(paisDoIp('177.71.1.1').nome, 'Brasil');
  assert.equal(paisDoIp('177.71.1.1').bandeira, '🇧🇷');
  assert.equal(paisDoIp('8.8.8.8').codigo, 'US');
  assert.equal(paisDoIp('::ffff:177.71.1.1').codigo, 'BR');
  assert.equal(paisDoIp('127.0.0.1').codigo, null);
  assert.match(paisDoIp('10.0.0.5').nome, /rede local/);
  assert.equal(paisDoIp(null), null);
});

test('faixa liberada (160.79.106.0/24): registra mas nunca bloqueia; vizinha fora da faixa bloqueia', () => {
  const b = criarBloqueio({ limite: 3, liberados: '160.79.106.0/24' });
  for (let i = 0; i < 20; i++) assert.equal(b.falhou('160.79.106.247'), false);
  assert.equal(b.bloqueado('160.79.106.247'), false);
  assert.equal(b.liberado('::ffff:160.79.106.10'), true);
  assert.equal(b.liberado('160.79.107.1'), false);
  b.falhou('160.79.107.1'); b.falhou('160.79.107.1');
  assert.equal(b.falhou('160.79.107.1'), true);
  assert.equal(b.bloqueado('160.79.107.1'), true);
  assert.deepEqual(b.faixasLiberadas, ['160.79.106.0/24']);
  const sem = criarBloqueio({ limite: 3, liberados: '' });
  sem.falhou('160.79.106.1'); sem.falhou('160.79.106.1');
  assert.equal(sem.falhou('160.79.106.1'), true);
});
