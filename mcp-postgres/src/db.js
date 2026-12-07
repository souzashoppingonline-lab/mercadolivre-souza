// Acesso ao PostgreSQL. Duas pools separadas, com roles diferentes:
//   leitura → claude_readonly (só SELECT; transação READ ONLY; cursor limita as linhas sem reescrever o SQL)
//   escrita → claude_writer   (só UPDATE/INSERT nas tabelas liberadas; usada SÓ pelas ferramentas db_write_*)
import pg from 'pg';

// Tipos que o pg devolve como string ficam string (numeric/bigint não perdem precisão); datas viram ISO no JSON.
export function criarPools(cfg) {
  const base = (c) => ({ ...c, max: cfg.limites.maxConexoes, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000,
    application_name: 'mcp-postgres', statement_timeout: cfg.limites.timeoutMs, query_timeout: cfg.limites.timeoutMs + 2000 });
  const leitura = new pg.Pool(base(cfg.leitura));
  leitura.on('error', (e) => console.error('[db] erro na pool de leitura:', e.message));
  let escrita = null;
  if (cfg.escrita) {
    const { segredoCodigo, ...conn } = cfg.escrita;
    escrita = new pg.Pool({ ...base(conn), max: 1 });
    escrita.on('error', (e) => console.error('[db] erro na pool de escrita:', e.message));
  }
  return { leitura, escrita };
}

async function emTransacao(pool, timeoutMs, readOnly, fn) {
  const c = await pool.connect();
  try {
    await c.query(readOnly ? 'BEGIN TRANSACTION READ ONLY' : 'BEGIN');
    await c.query(`SET LOCAL statement_timeout = ${Number(timeoutMs) | 0}`);
    await c.query(`SET LOCAL idle_in_transaction_session_timeout = ${(Number(timeoutMs) | 0) + 5000}`);
    return await fn(c);
  } finally {
    await c.query('ROLLBACK').catch(() => {});   // leitura nunca precisa de COMMIT; escrita faz o próprio COMMIT antes
    c.release();
  }
}

// SELECT com no máximo `max` linhas. Cursor + FETCH max+1 → sabe se cortou, sem envolver o SQL num subselect.
export async function consultar(pool, sql, params, { max, timeoutMs }) {
  return emTransacao(pool, timeoutMs, true, async (c) => {
    await c.query(`DECLARE mcp_cur NO SCROLL CURSOR FOR\n${sql}`, params || []);
    const r = await c.query(`FETCH ${Number(max) + 1} FROM mcp_cur`);
    const cortado = r.rows.length > max;
    return { colunas: r.fields.map((f) => f.name), linhas: cortado ? r.rows.slice(0, max) : r.rows, cortado };
  });
}

// EXPLAIN não pode ir num cursor; roda direto (também dentro de READ ONLY + timeout).
export async function explicar(pool, sql, { timeoutMs }) {
  return emTransacao(pool, timeoutMs, true, async (c) => (await c.query(sql)).rows);
}

// Escrita: fn recebe o client já em BEGIN; ela decide COMMIT. Sem COMMIT → ROLLBACK no finally.
export async function escrever(pool, { timeoutMs }, fn) {
  if (!pool) throw new Error('correções desligadas neste servidor (MCP_WRITE_ENABLED != 1)');
  return emTransacao(pool, timeoutMs, false, fn);
}
