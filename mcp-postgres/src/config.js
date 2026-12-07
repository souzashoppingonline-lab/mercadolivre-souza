// Configuração do mcp-postgres — TUDO vem do ambiente (systemd EnvironmentFile=/etc/mcp-postgres/env).
// Nenhuma senha/token no código. Sem a variável obrigatória → o processo nem sobe (falha cedo e claro).
const num = (v, d) => (v == null || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
const obrig = (nome) => {
  const v = process.env[nome];
  if (!v) throw new Error(`variável de ambiente ${nome} não definida (ver deploy/env.example)`);
  return v;
};

export function carregarConfig() {
  const token = obrig('MCP_TOKEN');
  if (token.length < 32) throw new Error('MCP_TOKEN curto demais — use pelo menos 32 caracteres aleatórios (openssl rand -hex 32)');
  const urlToken = process.env.MCP_URL_TOKEN || null;   // opcional: endereço secreto p/ o conector do chat do Claude
  if (urlToken && (urlToken.length < 32 || !/^[A-Za-z0-9_-]+$/.test(urlToken))) throw new Error('MCP_URL_TOKEN precisa de 32+ caracteres [A-Za-z0-9_-] (openssl rand -hex 32)');
  if (urlToken && urlToken === token) throw new Error('MCP_URL_TOKEN tem que ser diferente do MCP_TOKEN');
  const escritaLigada = process.env.MCP_WRITE_ENABLED === '1';
  return {
    host: process.env.MCP_HOST || '127.0.0.1',            // nunca 0.0.0.0: a internet chega só via nginx (HTTPS)
    port: num(process.env.MCP_PORT, 8765),
    path: process.env.MCP_PATH || '/mcp',
    token,
    urlToken,
    allowedHosts: (process.env.MCP_ALLOWED_HOSTS || '127.0.0.1,localhost').split(',').map((s) => s.trim()).filter(Boolean),
    leitura: {
      host: process.env.PGHOST || '127.0.0.1',
      port: num(process.env.PGPORT, 5432),
      database: obrig('PGDATABASE'),
      user: process.env.PGUSER_READ || 'claude_readonly',
      password: obrig('PGPASSWORD_READ'),
    },
    escrita: escritaLigada ? {
      host: process.env.PGHOST || '127.0.0.1',
      port: num(process.env.PGPORT, 5432),
      database: obrig('PGDATABASE'),
      user: process.env.PGUSER_WRITE || 'claude_writer',
      password: obrig('PGPASSWORD_WRITE'),
      segredoCodigo: obrig('MCP_WRITE_SECRET'),              // assina o código de confirmação (preview → apply)
    } : null,
    limites: {
      maxLinhas: num(process.env.MCP_MAX_ROWS, 500),
      timeoutMs: num(process.env.MCP_STATEMENT_TIMEOUT_MS, 15000),
      maxConexoes: num(process.env.MCP_POOL_MAX, 4),           // o role tem CONNECTION LIMIT 5: sobra 1 pro psql de manutenção
      maxLinhasEscrita: num(process.env.MCP_WRITE_MAX_ROWS, 50),
      validadeCodigoMin: num(process.env.MCP_WRITE_CODE_MIN, 10),
      maxTamanhoSql: num(process.env.MCP_MAX_SQL_CHARS, 20000),
    },
    auditoria: process.env.MCP_AUDIT_FILE || '/var/log/mcp-postgres/audit.log',
    bloqueio: {
      limite: num(process.env.MCP_BLOCK_FAILS, 10),
      janelaMin: num(process.env.MCP_BLOCK_WINDOW_MIN, 15),
      minutos: num(process.env.MCP_BLOCK_MIN, 1440),
      liberados: process.env.MCP_BLOCK_ALLOW ?? '160.79.106.0/24',   // Anthropic (conector do chat + Claude Code na nuvem)
      arquivo: (process.env.MCP_STATE_DIR || process.env.STATE_DIRECTORY || '/var/lib/mcp-postgres') + '/bloqueios.json',
    },
  };
}
