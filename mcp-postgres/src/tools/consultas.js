// Consultas livres (SQL escrito pelo Claude) — passam pela validação estrutural + READ ONLY + timeout + limite.
import { z } from 'zod';
import { validarLeitura } from '../sqlGuard.js';
import { explicar } from '../db.js';
import { consultaInterna } from './comum.js';

const ro = { readOnlyHint: true, openWorldHint: false };

export function registrarConsultas(server, ctx, executar) {
  const { limites } = ctx.cfg;

  server.registerTool('db_query_readonly', {
    title: 'Consulta SQL (somente leitura)',
    description: `Executa 1 SELECT (ou WITH … SELECT) no banco de produção, em transação SOMENTE LEITURA, timeout de ${limites.timeoutMs / 1000}s, no máximo ${limites.maxLinhas} linhas (cortado=true se passou). `
      + 'Bloqueado: mais de 1 instrução, INSERT/UPDATE/DELETE/DDL, SELECT INTO, FOR UPDATE, funções de sistema, tabelas/colunas de credenciais. '
      + 'Use $1, $2… com "parametros" para valores. Datas de pedido estão em timestamptz (use AT TIME ZONE \'America/Sao_Paulo\').',
    inputSchema: {
      sql: z.string().describe('Uma única instrução SELECT/WITH'),
      parametros: z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(50).optional().describe('Valores para $1, $2…'),
      limite: z.number().int().min(1).max(limites.maxLinhas).optional().describe(`Máx. de linhas (padrão e teto ${limites.maxLinhas})`),
    },
    annotations: ro,
  }, ({ sql, parametros, limite }) => executar('db_query_readonly', { sql }, async () => {
    const { tipo } = await validarLeitura(sql, { maxChars: limites.maxTamanhoSql });
    if (tipo !== 'SelectStmt') throw new Error('para EXPLAIN use a ferramenta db_explain');
    const r = await consultaInterna(ctx, sql.replace(/;\s*$/, ''), parametros, limite);
    return { total: r.linhas.length, cortado: r.cortado, colunas: r.colunas, linhas: r.linhas };
  }));

  server.registerTool('db_explain', {
    title: 'Plano de execução (EXPLAIN)',
    description: 'Mostra o plano de execução de um SELECT. analisar=true roda a consulta de verdade (EXPLAIN ANALYZE, ainda somente leitura e com timeout) e mostra tempos reais e buffers.',
    inputSchema: {
      sql: z.string().describe('Um SELECT (sem a palavra EXPLAIN)'),
      analisar: z.boolean().default(false).describe('true = EXPLAIN ANALYZE + BUFFERS (executa a consulta)'),
    },
    annotations: ro,
  }, ({ sql, analisar }) => executar('db_explain', { sql, args: { analisar } }, async () => {
    const limpo = sql.replace(/;\s*$/, '');
    const { tipo } = await validarLeitura(limpo, { maxChars: limites.maxTamanhoSql });
    if (tipo !== 'SelectStmt') throw new Error('envie só o SELECT, sem EXPLAIN');
    const opc = analisar ? 'ANALYZE, BUFFERS, ' : '';
    const linhas = await explicar(ctx.pools.leitura, `EXPLAIN (${opc}VERBOSE, FORMAT TEXT) ${limpo}`, { timeoutMs: limites.timeoutMs });
    return { plano: linhas.map((l) => l['QUERY PLAN']).join('\n') };
  }));

  server.registerTool('db_table_stats', {
    title: 'Estatísticas das tabelas',
    description: 'Por tabela: linhas vivas/mortas, % mortas, varreduras sequenciais × por índice, tamanho (dados/índices), último VACUUM/ANALYZE. Bom para achar tabela sem índice ou precisando de VACUUM.',
    inputSchema: {
      tabela: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).optional().describe('Só esta tabela (vazio = todas)'),
      ordenar: z.enum(['tamanho', 'mortas', 'seq_scan']).default('tamanho'),
    },
    annotations: ro,
  }, ({ tabela, ordenar }) => executar('db_table_stats', { args: { tabela, ordenar } }, () => {
    const ordem = { tamanho: 'pg_total_relation_size(s.relid) DESC', mortas: 's.n_dead_tup DESC', seq_scan: 's.seq_scan DESC' }[ordenar];
    return consultaInterna(ctx, `
      SELECT s.relname AS tabela, s.n_live_tup AS linhas_vivas, s.n_dead_tup AS linhas_mortas,
             round(100.0 * s.n_dead_tup / NULLIF(s.n_live_tup + s.n_dead_tup, 0), 1) AS pct_mortas,
             s.seq_scan, s.idx_scan,
             pg_size_pretty(pg_relation_size(s.relid)) AS dados, pg_size_pretty(pg_indexes_size(s.relid)) AS indices,
             pg_size_pretty(pg_total_relation_size(s.relid)) AS total,
             GREATEST(s.last_vacuum, s.last_autovacuum) AS ultimo_vacuum, GREATEST(s.last_analyze, s.last_autoanalyze) AS ultimo_analyze
        FROM pg_stat_user_tables s
       WHERE s.schemaname = 'public' AND ($1::text IS NULL OR s.relname = $1)
       ORDER BY ${ordem}`, [tabela ?? null]);
  }));
}
