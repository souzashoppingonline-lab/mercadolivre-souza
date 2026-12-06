// Segurança (auditoria 06/12/2026): quem recebe o WebSocket, chave da extensão e escape de HTML.
const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../src/ws/acesso');

test('WebSocket: admin recebe tudo, embalagem só os tópicos dela, demo/sem papel é recusado', () => {
  assert.deepStrictEqual(A.acessoPorPapel('admin'), { tudo: true });
  const emb = A.acessoPorPapel('embalagem');
  assert.ok(A.podeReceber(emb, 'packing_video_saved'));
  assert.ok(!A.podeReceber(emb, 'kpis_updated'));
  assert.ok(!A.podeReceber(emb, 'telegram_mensagem'));
  assert.strictEqual(A.acessoPorPapel('shopee-demo'), null);
  assert.strictEqual(A.acessoPorPapel('tiktok-demo'), null);
  assert.strictEqual(A.acessoPorPapel(undefined), null);
  assert.ok(!A.podeReceber(null, 'nova_venda'));
});

test('WebSocket: TV (token da Tela) só recebe o que a tela usa; mensagem sem tópico só vai para admin', () => {
  const tv = { topicos: A.TOPICOS_TV };
  assert.ok(A.podeReceber(tv, 'telegram_mensagem'));
  assert.ok(!A.podeReceber(tv, 'nova_venda'));
  assert.ok(!A.podeReceber(tv, null));
  assert.ok(A.podeReceber({ tudo: true }, null));
});

test('WebSocket: leitura do cookie de sessão e comparação de token', () => {
  assert.strictEqual(A.lerCookie('a=1; staff_session=tok%2Bx; b=2', 'staff_session'), 'tok+x');
  assert.strictEqual(A.lerCookie('outro=1', 'staff_session'), null);
  assert.strictEqual(A.lerCookie(undefined, 'staff_session'), null);
  assert.ok(A.igual('abc123', 'abc123'));
  assert.ok(!A.igual('abc124', 'abc123'));
  assert.ok(!A.igual('', ''));              // token vazio nunca vale
});

test('Extensão: chave obrigatória e comparada exatamente', () => {
  const { chaveConfere } = require('../src/extensionKey');
  assert.ok(chaveConfere('k-123', 'k-123'));
  assert.ok(!chaveConfere('k-12', 'k-123'));
  assert.ok(!chaveConfere('', ''));          // servidor sem EXTENSION_KEY → nada passa
  assert.ok(!chaveConfere(undefined, 'k-123'));
});
