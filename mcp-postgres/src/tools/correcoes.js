// CORREÇÕES (escrita controlada) — 2 passos obrigatórios, outro role do banco (claude_writer):
//   1) db_write_preview: valida, executa numa transação e DESFAZ (ROLLBACK); devolve antes/depois + código.
//   2) db_write_apply:   só com o código do preview (mesmo SQL, mesma qtd. de linhas, válido por N min) → COMMIT.
// O usuário aprova no chat entre 1 e 2. Antes/depois ficam na auditoria (permite desfazer).
// Travas: só UPDATE/INSERT em tabelas liberadas (MCP_WRITE_TABLES + GRANT no banco), UPDATE exige WHERE,
// sem DELETE/TRUNCATE/DDL, máx. MCP_WRITE_MAX_ROWS linhas, timeout, desligável com MCP_WRITE_ENABLED=0.
import crypto from 'node:crypto';
import { z } from 'zod';
import { validarEscrita, selectAntes, SqlRecusado } from '../sqlGuard.js';
import { escrever } from '../db.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const hash = (s) => crypto.createHash('sha256').update(s.replace(/;\s*$/, '').trim()).digest('hex');

export function gerarCodigo(segredo, sql, linhas, validadeMin, agora = Date.now()) {
  const payload = b64({ h: hash(sql), n: linhas, exp: agora + validadeMin * 60000 });
  return `${payload}.${crypto.createHmac('sha256', segredo).update(payload).digest('base64url')}`;
}
export function conferirCodigo(segredo, codigo, sql, agora = Date.now()) {
  const [payload, assin] = String(codigo || '').split('.');
  const esperado = crypto.createHmac('sha256', segredo).update(payload || '').digest('base64url');
  if (!payload || !assin || assin.length !== esperado.length || !crypto.timingSafeEqual(Buffer.from(assin), Buffer.from(esperado))) throw new SqlRecusado('código de confirmação inválido — rode db_write_preview de novo');
  const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (agora > d.exp) throw new SqlRecusado('código de confirmação vencido — rode db_write_preview de novo');
  if (d.h !== hash(sql)) throw new SqlRecusado('o SQL é diferente do que foi pré-visualizado — rode db_write_preview de novo');
  return d.n;
}

export function registrarCorrecoes(server, ctx, executar) {
  const { cfg } = ctx;
  if (!cfg.escrita) return;   // escrita desligada: as ferramentas nem aparecem para o Claude
  const tabelas = (process.env.MCP_WRITE_TABLES || '').split(',').map((s) => s.trim()).filter(Boolean);
  const max = cfg.limites.maxLinhasEscrita;

  // Executa a correção dentro da transação: "antes" (UPDATE), a instrução com RETURNING *, confere limite.
  async function rodar(c, sql, validado) {
    const limpo = sql.replace(/;\s*$/, '').trim();
    let antes = null;
    const qAntes = await selectAntes(limpo, validado);
    if (qAntes) {
      antes = (await c.query(`${qAntes}\nLIMIT ${max + 1}`)).rows;
      if (antes.length > max) throw new SqlRecusado(`a correção afetaria mais de ${max} linhas — restrinja o WHERE`);
    }
    const r = await c.query(`${limpo}\nRETURNING *`);   // \n: um comentário -- no fim do SQL não engole o RETURNING
    if (r.rowCount > max) throw new SqlRecusado(`a correção afetaria ${r.rowCount} linhas (máx. ${max})`);
    return { antes, depois: r.rows, linhas: r.rowCount };
  }

  server.registerTool('db_write_preview', {
    title: 'Correção — pré-visualizar (não grava)',
    description: `PASSO 1 de uma correção no banco. Valida 1 UPDATE (com WHERE) ou INSERT … VALUES em tabela liberada (${tabelas.join(', ') || 'nenhuma'}), executa numa transação e DESFAZ. `
      + `Devolve as linhas antes/depois e um código. Máx. ${max} linhas. OBRIGATÓRIO: mostrar o antes/depois ao usuário e só chamar db_write_apply depois que ele aprovar explicitamente no chat.`,
    inputSchema: { sql: z.string().describe('1 UPDATE … SET … WHERE … ou INSERT INTO … (…) VALUES (…)'), motivo: z.string().min(5).max(500).describe('Por que esta correção (vai para a auditoria)') },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, ({ sql, motivo }) => executar('db_write_preview', { sql, args: { motivo } }, async () => {
    const v = await validarEscrita(sql, { tabelas, maxChars: cfg.limites.maxTamanhoSql });
    const r = await escrever(ctx.pools.escrita, { timeoutMs: cfg.limites.timeoutMs }, (c) => rodar(c, sql, v));   // sem COMMIT → ROLLBACK
    const codigo = gerarCodigo(cfg.escrita.segredoCodigo, sql, r.linhas, cfg.limites.validadeCodigoMin);
    return { tabela: v.tabela, tipo: v.tipo === 'UpdateStmt' ? 'UPDATE' : 'INSERT', linhas_afetadas: r.linhas, antes: r.antes, depois: r.depois,
      codigo_confirmacao: codigo, valido_por_min: cfg.limites.validadeCodigoMin, gravado: false,
      proximo_passo: 'Mostre antes/depois ao usuário. Só com a aprovação dele, chame db_write_apply com o MESMO sql e este código.' };
  }));

  server.registerTool('db_write_apply', {
    title: 'Correção — aplicar (GRAVA no banco)',
    description: 'PASSO 2: grava a correção pré-visualizada. Exige o MESMO sql e o codigo_confirmacao do db_write_preview (vence em poucos minutos). Só chame depois que o usuário aprovar explicitamente no chat. Se o nº de linhas mudou desde o preview, nada é gravado.',
    inputSchema: { sql: z.string(), codigo_confirmacao: z.string(), motivo: z.string().min(5).max(500) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, ({ sql, codigo_confirmacao, motivo }) => executar('db_write_apply', { sql, args: { motivo } }, async () => {
    const esperadas = conferirCodigo(cfg.escrita.segredoCodigo, codigo_confirmacao, sql);
    const v = await validarEscrita(sql, { tabelas, maxChars: cfg.limites.maxTamanhoSql });
    const r = await escrever(ctx.pools.escrita, { timeoutMs: cfg.limites.timeoutMs }, async (c) => {
      const x = await rodar(c, sql, v);
      if (x.linhas !== esperadas) throw new SqlRecusado(`o nº de linhas mudou desde o preview (${esperadas} → ${x.linhas}) — nada foi gravado; rode o preview de novo`);
      await c.query('COMMIT');
      return x;
    });
    ctx.audit({ ferramenta: 'correcao_gravada', ok: true, tabela: v.tabela, sql, motivo, linhas: r.linhas, antes: r.antes, depois: r.depois });
    return { gravado: true, tabela: v.tabela, linhas_afetadas: r.linhas, depois: r.depois, desfazer: 'o "antes" das linhas ficou na auditoria (correcao_gravada)' };
  }));
}
