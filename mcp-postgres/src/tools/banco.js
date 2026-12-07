// Ferramentas de estrutura do banco (catálogo do Postgres). Só leitura de pg_catalog/information_schema.
import { z } from 'zod';
import { consultaInterna } from './comum.js';

const zSchema = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).default('public').describe('Schema (padrão public)');
const zTabela = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).describe('Nome da tabela');
const ro = { readOnlyHint: true, openWorldHint: false };

export function registrarBanco(server, ctx, executar) {
  server.registerTool('db_health', {
    title: 'Saúde do banco',
    description: 'Versão, tamanho do banco, uptime, conexões (total/ativas), cache hit, usuário atual e se a sessão é somente leitura.',
    inputSchema: {}, annotations: ro,
  }, () => executar('db_health', {}, async () => {
    const r = await consultaInterna(ctx, `
      SELECT version() AS versao, current_database() AS banco, current_user AS usuario,
             pg_size_pretty(pg_database_size(current_database())) AS tamanho,
             date_trunc('second', now() - pg_postmaster_start_time()) AS uptime,
             (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()) AS conexoes,
             (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active') AS conexoes_ativas,
             current_setting('max_connections') AS max_connections,
             (SELECT round(100.0 * sum(blks_hit) / NULLIF(sum(blks_hit) + sum(blks_read), 0), 2) FROM pg_stat_database WHERE datname = current_database()) AS cache_hit_pct,
             current_setting('transaction_read_only') AS somente_leitura,
             current_setting('statement_timeout') AS statement_timeout, now() AS agora`, [], 1);
    return r.linhas[0];
  }));

  server.registerTool('db_list_schemas', {
    title: 'Listar schemas', description: 'Schemas do banco (sem os internos pg_*/information_schema) e quantas tabelas cada um tem.',
    inputSchema: {}, annotations: ro,
  }, () => executar('db_list_schemas', {}, () => consultaInterna(ctx, `
      SELECT n.nspname AS schema, count(c.oid) FILTER (WHERE c.relkind IN ('r','p')) AS tabelas,
             count(c.oid) FILTER (WHERE c.relkind IN ('v','m')) AS views
        FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace = n.oid
       WHERE n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'
       GROUP BY 1 ORDER BY 1`, [])));

  server.registerTool('db_list_tables', {
    title: 'Listar tabelas', description: 'Tabelas e views de um schema: tipo, linhas estimadas, tamanho total e se o usuário do MCP pode ler (pode_ler=false → protegida, ex.: credenciais).',
    inputSchema: { schema: zSchema }, annotations: ro,
  }, ({ schema }) => executar('db_list_tables', { args: { schema } }, () => consultaInterna(ctx, `
      SELECT c.relname AS tabela,
             CASE c.relkind WHEN 'r' THEN 'tabela' WHEN 'p' THEN 'tabela particionada' WHEN 'v' THEN 'view' WHEN 'm' THEN 'view materializada' END AS tipo,
             GREATEST(c.reltuples, 0)::bigint AS linhas_estimadas,
             pg_size_pretty(pg_total_relation_size(c.oid)) AS tamanho,
             has_table_privilege(c.oid, 'SELECT') OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND has_column_privilege(c.oid, a.attnum, 'SELECT')) AS pode_ler,
             obj_description(c.oid, 'pg_class') AS comentario
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m')
       ORDER BY pg_total_relation_size(c.oid) DESC`, [schema])));

  server.registerTool('db_describe_table', {
    title: 'Descrever tabela', description: 'Colunas de uma tabela (tipo, nulo, padrão, comentário, se pode ler) + chave primária. Colunas com pode_ler=false são protegidas (credenciais).',
    inputSchema: { tabela: zTabela, schema: zSchema }, annotations: ro,
  }, ({ tabela, schema }) => executar('db_describe_table', { args: { tabela, schema } }, async () => {
    const cols = await consultaInterna(ctx, `
      SELECT a.attname AS coluna, format_type(a.atttypid, a.atttypmod) AS tipo, NOT a.attnotnull AS aceita_nulo,
             pg_get_expr(d.adbin, d.adrelid) AS padrao, col_description(a.attrelid, a.attnum) AS comentario,
             has_column_privilege(a.attrelid, a.attnum, 'SELECT') AS pode_ler,
             EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = a.attrelid AND i.indisprimary AND a.attnum = ANY(i.indkey)) AS chave_primaria
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY a.attnum`, [schema, tabela]);
    if (!cols.linhas.length) return { erro: `tabela ${schema}.${tabela} não encontrada` };
    return { tabela: `${schema}.${tabela}`, colunas: cols.linhas };
  }));

  server.registerTool('db_list_indexes', {
    title: 'Listar índices', description: 'Índices (de uma tabela ou do schema todo): definição, tamanho, nº de usos (idx_scan) — índice com 0 usos é candidato a remoção.',
    inputSchema: { tabela: zTabela.optional(), schema: zSchema }, annotations: ro,
  }, ({ tabela, schema }) => executar('db_list_indexes', { args: { tabela, schema } }, () => consultaInterna(ctx, `
      SELECT t.relname AS tabela, i.relname AS indice, pg_get_indexdef(i.oid) AS definicao,
             ix.indisunique AS unico, ix.indisprimary AS primario, pg_size_pretty(pg_relation_size(i.oid)) AS tamanho,
             s.idx_scan AS usos
        FROM pg_index ix
        JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        LEFT JOIN pg_stat_user_indexes s ON s.indexrelid = i.oid
       WHERE n.nspname = $1 AND ($2::text IS NULL OR t.relname = $2)
       ORDER BY t.relname, i.relname`, [schema, tabela ?? null])));

  server.registerTool('db_foreign_keys', {
    title: 'Chaves estrangeiras', description: 'Chaves estrangeiras (de uma tabela ou do schema): coluna(s), tabela referenciada, ON DELETE/UPDATE.',
    inputSchema: { tabela: zTabela.optional(), schema: zSchema }, annotations: ro,
  }, ({ tabela, schema }) => executar('db_foreign_keys', { args: { tabela, schema } }, () => consultaInterna(ctx, `
      SELECT t.relname AS tabela, c.conname AS restricao, r.relname AS referencia, pg_get_constraintdef(c.oid) AS definicao
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid JOIN pg_class r ON r.oid = c.confrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE c.contype = 'f' AND n.nspname = $1 AND ($2::text IS NULL OR t.relname = $2 OR r.relname = $2)
       ORDER BY t.relname, c.conname`, [schema, tabela ?? null])));
}
