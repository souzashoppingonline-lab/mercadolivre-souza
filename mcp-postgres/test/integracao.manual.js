// Teste ponta a ponta contra um servidor rodando (NÃO entra no npm test — precisa de banco):
//   MCP_URL=http://127.0.0.1:8765/mcp MCP_TOKEN=... node test/integracao.manual.js [--escrita "UPDATE …"]
// Lista as ferramentas, chama cada uma de leitura e confere as travas. Com --escrita, faz preview (não grava).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = new URL(process.env.MCP_URL || 'http://127.0.0.1:8765/mcp');
const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${process.env.MCP_TOKEN}` } } });
const client = new Client({ name: 'teste-integracao', version: '1.0.0' });
await client.connect(transport);
const { tools } = await client.listTools();
console.log(`${tools.length} ferramentas:`, tools.map((t) => t.name).join(', '));

let falhou = 0;
async function chamar(nome, args = {}, esperaErro = null) {
  const r = await client.callTool({ name: nome, arguments: args });
  const txt = r.content?.[0]?.text || '';
  const ok = esperaErro ? (r.isError && esperaErro.test(txt)) : !r.isError;
  if (!ok) falhou++;
  console.log(`${ok ? '✔' : '✘'} ${nome} ${JSON.stringify(args).slice(0, 80)} → ${txt.replace(/\s+/g, ' ').slice(0, 160)}`);
  return txt;
}

await chamar('db_health');
await chamar('db_list_schemas');
await chamar('db_list_tables', { schema: 'public' });
await chamar('db_describe_table', { tabela: 'stores' });
await chamar('db_list_indexes', { tabela: 'orders' });
await chamar('db_foreign_keys', {});
await chamar('db_table_stats', { ordenar: 'mortas' });
await chamar('db_query_readonly', { sql: "SELECT status, count(*) FROM orders WHERE date_created > $1 GROUP BY 1", parametros: ['2026-01-01'] });
await chamar('db_query_readonly', { sql: 'SELECT ml_id FROM orders', limite: 5 });
await chamar('db_query_readonly', { sql: 'SELECT generate_series(1, 1000) n' });
await chamar('db_explain', { sql: 'SELECT * FROM orders WHERE store_id = 1 ORDER BY date_created DESC LIMIT 10', analisar: true });
await chamar('sales_summary', { agrupar: 'semana' });
await chamar('sales_summary', { marketplace: 'SHOPEE', agrupar: 'nenhum' });
await chamar('sales_by_product', { limite: 5 });
await chamar('orders_analysis', { dimensao: 'hora' });
await chamar('orders_analysis', { dimensao: 'cancelamento' });
await chamar('accounts_summary', {});
await chamar('inventory_status', { situacao: 'baixo' });
await chamar('inventory_status', { situacao: 'parado', limite: 5 });
await chamar('inventory_by_account', {});
await chamar('marketplace_performance', {});
await chamar('advertising_performance', { agrupar: 'campanha', de: '2026-11-06', ate: '2026-12-05' });
await chamar('advertising_performance', { agrupar: 'dia', limite: 3, de: '2026-11-06', ate: '2026-12-05' });
// Travas (devem dar erro)
await chamar('db_query_readonly', { sql: 'DELETE FROM orders' }, /só leitura/);
await chamar('db_query_readonly', { sql: 'SELECT 1; SELECT 2' }, /exatamente 1/);
await chamar('db_query_readonly', { sql: 'SELECT access_token FROM stores' }, /credencial/);
await chamar('db_query_readonly', { sql: 'SELECT * FROM stores' }, /permission denied|permissão negada/);
await chamar('db_query_readonly', { sql: 'SELECT * FROM vw_ml_stores' }, /protegida/);
await chamar('db_query_readonly', { sql: 'SELECT count(*) FROM orders a, orders b, orders c' }, /timeout|cancel/i);
await chamar('db_query_readonly', { sql: 'SELECT * FROM orders FOR UPDATE' }, /FOR UPDATE/);

const i = process.argv.indexOf('--escrita');
if (i > 0) {
  const sql = process.argv[i + 1];
  const t = await chamar('db_write_preview', { sql, motivo: 'teste de integração' });
  if (process.argv.includes('--aplicar')) {
    const { codigo_confirmacao } = JSON.parse(t);
    await chamar('db_write_apply', { sql, codigo_confirmacao, motivo: 'teste de integração' });
    await chamar('db_write_apply', { sql, codigo_confirmacao: 'x.y', motivo: 'código falso' }, /inválido/);
  }
  await chamar('db_write_preview', { sql: "DELETE FROM items WHERE ml_id = 'x'", motivo: 'deve recusar' }, /só UPDATE ou INSERT/);
  await chamar('db_write_preview', { sql: 'UPDATE items SET cost = 1 WHERE true', motivo: 'muitas linhas' }, /mais de/);
}
await client.close();
console.log(falhou ? `\n${falhou} FALHA(S)` : '\nTudo certo.');
process.exit(falhou ? 1 : 0);
