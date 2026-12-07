// Validação estrutural do SQL com o PARSER DO PRÓPRIO POSTGRES (libpg-query = libpg_query em WASM), não regex.
// É a 2ª de 3 travas: 1) permissões do role no banco (a que manda de verdade); 2) esta; 3) transação READ ONLY
// + statement_timeout. Mesmo que algo passe aqui, o banco recusa — e vice-versa.
import { parse } from 'libpg-query';

export class SqlRecusado extends Error {
  constructor(msg) { super(msg); this.name = 'SqlRecusado'; }
}

// Funções que nunca podem aparecer: efeito colateral (sessão, servidor, arquivos, outros bancos),
// travas, sequências, ou que executam SQL em texto (query_to_xml contornaria esta validação).
const FUNC_PROIBIDAS = new Set([
  'set_config', 'pg_sleep', 'pg_sleep_for', 'pg_sleep_until', 'pg_notify', 'nextval', 'setval', 'currval', 'lastval',
  'query_to_xml', 'query_to_xmlschema', 'query_to_xml_and_xmlschema', 'cursor_to_xml', 'cursor_to_xmlschema',
  'pg_reload_conf', 'pg_rotate_logfile', 'pg_promote', 'pg_switch_wal', 'pg_stat_reset', 'pg_stat_file',
  'pg_import_system_collations', 'binary_upgrade_set_next_pg_type_oid',
]);
const PREFIXOS_PROIBIDOS = ['pg_read_', 'pg_ls_', 'pg_file', 'lo_', 'dblink', 'pg_terminate', 'pg_cancel', 'pg_advisory',
  'pg_try_advisory', 'pg_create_', 'pg_drop_', 'pg_replication_', 'pg_logical_', 'pg_stat_reset', 'pg_backup', 'txid_'];
// Relações/colunas com credenciais. O banco já nega (GRANT por coluna) — aqui é só uma mensagem mais clara.
const RELACOES_PROIBIDAS = new Set(['staff_users', 'app_config', 'push_subscriptions', 'vw_ml_stores', 'ml_tokens',
  'pg_authid', 'pg_shadow', 'pg_user_mapping', 'pg_user_mappings']);
const COLUNAS_PROIBIDAS = new Set(['access_token', 'refresh_token', 'ml_client_secret', 'shopee_partner_key',
  'tiktok_shop_cipher', 'password_hash']);
const MODIFICAM = new Set(['InsertStmt', 'UpdateStmt', 'DeleteStmt', 'MergeStmt']);

// Percorre o AST inteiro chamando fn(tipoDoNó, nó).
function percorrer(no, fn) {
  if (Array.isArray(no)) { for (const x of no) percorrer(x, fn); return; }
  if (!no || typeof no !== 'object') return;
  for (const [k, v] of Object.entries(no)) {
    if (/^[A-Z]/.test(k) && v && typeof v === 'object' && !Array.isArray(v)) fn(k, v);
    percorrer(v, fn);
  }
}

const nomeFuncao = (fc) => (fc.funcname || []).map((n) => n.String?.sval || '').filter(Boolean).pop()?.toLowerCase() || '';

function checarNos(ast, { permitirModificacaoTopo = false } = {}) {
  percorrer(ast, (tipo, no) => {
    if (MODIFICAM.has(tipo) && !permitirModificacaoTopo) throw new SqlRecusado(`comando de alteração (${tipo.replace('Stmt', '').toUpperCase()}) não é permitido aqui`);
    if (tipo === 'FuncCall') {
      const f = nomeFuncao(no);
      if (FUNC_PROIBIDAS.has(f) || PREFIXOS_PROIBIDOS.some((p) => f.startsWith(p))) throw new SqlRecusado(`função não permitida: ${f}()`);
    }
    if (tipo === 'RangeVar' && RELACOES_PROIBIDAS.has(String(no.relname).toLowerCase())) throw new SqlRecusado(`tabela protegida (credenciais): ${no.relname}`);
    if (tipo === 'ColumnRef') {
      for (const f of no.fields || []) {
        const c = f.String?.sval?.toLowerCase();
        if (c && COLUNAS_PROIBIDAS.has(c)) throw new SqlRecusado(`coluna protegida (credencial): ${c}`);
      }
    }
    if (tipo === 'SelectStmt' && no.intoClause) throw new SqlRecusado('SELECT INTO cria tabela — não permitido');
    if (tipo === 'SelectStmt' && no.lockingClause) throw new SqlRecusado('FOR UPDATE/SHARE (trava de linhas) não é permitido');
  });
}

async function parseUm(sql, maxChars) {
  if (typeof sql !== 'string' || !sql.trim()) throw new SqlRecusado('SQL vazio');
  if (sql.length > maxChars) throw new SqlRecusado(`SQL grande demais (${sql.length} > ${maxChars} caracteres)`);
  let ast;
  try { ast = await parse(sql); } catch (e) { throw new SqlRecusado(`SQL inválido: ${e.message}`); }
  const stmts = ast.stmts || [];
  if (stmts.length !== 1) throw new SqlRecusado(`envie exatamente 1 instrução (recebi ${stmts.length})`);
  return stmts[0].stmt;
}

// Leitura: só SELECT (inclui WITH … SELECT, UNION, VALUES) ou EXPLAIN de um SELECT.
export async function validarLeitura(sql, { maxChars = 20000 } = {}) {
  const stmt = await parseUm(sql, maxChars);
  const tipo = Object.keys(stmt)[0];
  if (tipo === 'ExplainStmt') {
    const interno = Object.keys(stmt.ExplainStmt.query || {})[0];
    if (interno !== 'SelectStmt') throw new SqlRecusado('EXPLAIN só de SELECT');
  } else if (tipo !== 'SelectStmt') {
    throw new SqlRecusado(`só leitura: SELECT/WITH/EXPLAIN (recebi ${tipo.replace('Stmt', '').toUpperCase()})`);
  }
  checarNos(stmt);
  return { tipo, stmt };
}

// Escrita (ferramenta separada, outro role): UPDATE <tabela> SET … WHERE … | INSERT INTO <tabela> (…) VALUES …
// Sem DELETE/TRUNCATE/DDL, sem WITH, sem UPDATE … FROM, sem RETURNING do usuário (o servidor põe o dele),
// INSERT só com VALUES e no máximo ON CONFLICT DO NOTHING. A tabela precisa estar na lista liberada.
export async function validarEscrita(sql, { tabelas, maxChars = 20000 }) {
  const stmt = await parseUm(sql.replace(/;\s*$/, ''), maxChars);
  const tipo = Object.keys(stmt)[0];
  const n = stmt[tipo];
  if (tipo !== 'UpdateStmt' && tipo !== 'InsertStmt') throw new SqlRecusado(`correção aceita só UPDATE ou INSERT (recebi ${tipo.replace('Stmt', '').toUpperCase()})`);
  const rel = n.relation || {};
  if (rel.schemaname && rel.schemaname !== 'public') throw new SqlRecusado('só tabelas do schema public');
  const tabela = String(rel.relname || '');
  if (!tabelas.includes(tabela)) throw new SqlRecusado(`tabela "${tabela}" não está liberada para correção (liberadas: ${tabelas.join(', ') || 'nenhuma'})`);
  if (rel.alias) throw new SqlRecusado('não use apelido (alias) na tabela da correção');
  if (n.withClause) throw new SqlRecusado('WITH não é permitido em correção');
  if (n.returningList) throw new SqlRecusado('não use RETURNING — o servidor já devolve as linhas afetadas');
  if (tipo === 'UpdateStmt') {
    if (n.fromClause) throw new SqlRecusado('UPDATE … FROM não é permitido — use WHERE com subconsulta');
    if (!n.whereClause) throw new SqlRecusado('UPDATE sem WHERE não é permitido');
  } else {
    const sel = n.selectStmt?.SelectStmt;
    if (!sel || !sel.valuesLists || sel.fromClause) throw new SqlRecusado('INSERT só com VALUES (…)');
    if (n.onConflictClause && n.onConflictClause.action !== 'ONCONFLICT_NOTHING') throw new SqlRecusado('INSERT só aceita ON CONFLICT DO NOTHING');
  }
  // Partes internas: nada de outra alteração aninhada nem função proibida.
  const { relation, ...resto } = n;
  checarNos(resto);
  return { tipo, tabela, stmt };
}

// Para o "antes" de um UPDATE: SELECT * FROM <tabela> WHERE <mesma condição>, recortando a condição do
// texto original pela posição que o parser informa (o 1º token da condição) e voltando até a palavra WHERE.
export async function selectAntes(sql, validado) {
  if (validado.tipo !== 'UpdateStmt') return null;
  let min = Infinity;
  percorrer({ w: validado.stmt.UpdateStmt.whereClause }, (_t, no) => { if (Number.isInteger(no.location) && no.location >= 0) min = Math.min(min, no.location); });
  if (!Number.isFinite(min)) throw new SqlRecusado('não consegui localizar a condição WHERE');
  const antes = sql.slice(0, min);
  const m = [...antes.matchAll(/\bwhere\b/gi)].pop();
  if (!m) throw new SqlRecusado('não consegui localizar a condição WHERE');
  const cond = sql.slice(m.index + 5).replace(/;\s*$/, '').trim();
  const q = `SELECT * FROM public."${validado.tabela.replace(/"/g, '""')}" WHERE ${cond}`;
  await validarLeitura(q);   // garante que o recorte virou 1 SELECT válido
  return q;
}
