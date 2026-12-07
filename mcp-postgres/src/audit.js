// Auditoria: 1 linha JSON por chamada de ferramenta (quando, quem/IP, ferramenta, SQL, linhas, tempo, erro).
// NUNCA grava o resultado da consulta (dados de cliente) — exceto nas CORREÇÕES, onde o "antes" e o "depois"
// das linhas alteradas ficam gravados de propósito: é o que permite desfazer uma correção.
// Arquivo: MCP_AUDIT_FILE (padrão /var/log/mcp-postgres/audit.log, rotação pelo logrotate) + resumo no journal.
import fs from 'node:fs';
import path from 'node:path';

export function criarAuditoria(arquivo) {
  let stream = null;
  try {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    stream = fs.createWriteStream(arquivo, { flags: 'a', mode: 0o640 });
    stream.on('error', (e) => { console.error('[audit] não consegui gravar em', arquivo, '-', e.message); stream = null; });
  } catch (e) {
    console.error('[audit] arquivo de auditoria indisponível (', e.message, ') — só journal');
  }
  return function registrar(evento) {
    const linha = { ts: new Date().toISOString(), ...evento };
    if (linha.sql && linha.sql.length > 4000) linha.sql = linha.sql.slice(0, 4000) + '…';
    console.log(`[audit] ${linha.ferramenta} ${linha.ok ? 'ok' : 'ERRO'} ${linha.ms ?? '-'}ms linhas=${linha.linhas ?? '-'}${linha.erro ? ' erro=' + linha.erro : ''}`);
    if (stream) stream.write(JSON.stringify(linha) + '\n');
  };
}
