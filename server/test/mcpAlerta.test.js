const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mensagemBloqueioMcp } = require('../src/mcpAlerta');

test('aviso de IP bloqueado no MCP: IP, país, tentativas, programa e como desbloquear (HTML escapado)', () => {
  const m = mensagemBloqueioMcp({ ip: '1.2.3.4', tentativas: 10, cliente: 'curl/<8>', via: 'endereco',
    ate: '2026-12-08T03:00:00.000Z', bloqueado_em: '2026-12-07T03:00:00.000Z', pais: { codigo: 'US', nome: 'Estados Unidos', bandeira: '🇺🇸' } },
  { tentativas: 10, janela_min: 15, horas: 24 });
  assert.match(m, /IP bloqueado/);
  assert.match(m, /<code>1\.2\.3\.4<\/code> · 🇺🇸 Estados Unidos/);
  assert.match(m, /10 tentativas com token errado em até 15 min/);
  assert.match(m, /curl\/&lt;8&gt;/);
  assert.match(m, /endereço do conector/);
  assert.match(m, /Bloqueado até 08\/12, 00:00 \(24 h\)/);
  assert.match(m, /bloqueios\.json &amp;&amp; sudo systemctl restart mcp-postgres/);
});
