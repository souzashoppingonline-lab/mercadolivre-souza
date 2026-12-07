// mcp-postgres — servidor MCP (Streamable HTTP, sem sessão) para o Claude Code consultar o PostgreSQL do ML Dashboard.
// Escuta SÓ em 127.0.0.1; a internet chega via nginx (HTTPS) e o Windows também pode usar túnel SSH.
// Toda requisição em /mcp exige "Authorization: Bearer <MCP_TOKEN>". /health é aberto (só status, sem dados).
import crypto from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { carregarConfig } from './config.js';
import { criarPools } from './db.js';
import { criarAuditoria } from './audit.js';
import { criarExecutor } from './tools/comum.js';
import { registrarBanco } from './tools/banco.js';
import { registrarConsultas } from './tools/consultas.js';
import { registrarVendas } from './tools/vendas.js';
import { registrarEstoque } from './tools/estoque.js';
import { registrarDesempenho } from './tools/desempenho.js';
import { registrarCorrecoes } from './tools/correcoes.js';

const VERSAO = '1.0.0';
const cfg = carregarConfig();
const pools = criarPools(cfg);
const audit = criarAuditoria(cfg.auditoria);
const stats = { inicio: Date.now(), chamadas: 0, erros: 0, ultimaChamada: null, authFalhas: 0 };
const auditComStats = (ev) => { stats.chamadas++; if (!ev.ok) stats.erros++; stats.ultimaChamada = new Date().toISOString(); audit(ev); };
const ctx = { cfg, pools, audit: auditComStats };

// Um McpServer por requisição (modo sem sessão, recomendado pelo SDK para servidores stateless).
function criarServidorMcp(ip) {
  const server = new McpServer({ name: 'mcp-postgres-ml-dashboard', version: VERSAO }, {
    instructions: 'Banco PostgreSQL de produção do ML Dashboard (vendas ML/Shopee/TikTok). Consultas são somente leitura, '
      + `máx. ${cfg.limites.maxLinhas} linhas e ${cfg.limites.timeoutMs / 1000}s. Comece por db_list_tables/db_describe_table antes de escrever SQL. `
      + 'Datas: timestamptz, use America/Sao_Paulo. Faturamento = SUM(total_amount) com status <> \'cancelled\'. '
      + (cfg.escrita ? 'Correções: db_write_preview → mostrar ao usuário → só após aprovação explícita, db_write_apply.' : 'Correções desligadas.'),
  });
  const executar = criarExecutor({ audit: (ev) => auditComStats({ ip, ...ev }) });
  registrarBanco(server, ctx, executar);
  registrarConsultas(server, ctx, executar);
  registrarVendas(server, ctx, executar);
  registrarEstoque(server, ctx, executar);
  registrarDesempenho(server, ctx, executar);
  registrarCorrecoes(server, { ...ctx, audit: (ev) => auditComStats({ ip, ...ev }) }, executar);
  return server;
}

// Bloqueio simples por IP: 10 tokens errados em 15 min → 429 por 15 min (freia força bruta pela internet).
const falhas = new Map();
function bloqueado(ip) {
  const f = falhas.get(ip);
  if (!f) return false;
  if (Date.now() - f.desde > 15 * 60000) { falhas.delete(ip); return false; }
  return f.n >= 10;
}
function tokenOk(header) {
  const m = /^Bearer\s+(.+)$/i.exec(header || '');
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  const b = crypto.createHash('sha256').update(cfg.token).digest();
  return crypto.timingSafeEqual(a, b);
}

const app = createMcpExpressApp({ host: cfg.host, allowedHosts: cfg.allowedHosts });   // já traz express.json() + validação do Host
app.set('trust proxy', 'loopback');   // IP real vem do nginx local (X-Forwarded-For); de fora ninguém fala direto

app.get('/health', async (_req, res) => {
  let banco = 'ok';
  try { await pools.leitura.query('SELECT 1'); } catch (e) { banco = 'erro: ' + e.message; }
  res.json({ ok: banco === 'ok', servico: 'mcp-postgres', versao: VERSAO, uptime_s: Math.round((Date.now() - stats.inicio) / 1000),
    banco, escrita_ligada: !!cfg.escrita, chamadas: stats.chamadas, erros: stats.erros, ultima_chamada: stats.ultimaChamada,
    tokens_recusados: stats.authFalhas });
});

app.post(cfg.path, async (req, res) => {
  const ip = req.ip;
  if (bloqueado(ip)) return res.status(429).json({ jsonrpc: '2.0', error: { code: -32001, message: 'muitas tentativas — aguarde 15 min' }, id: null });
  if (!tokenOk(req.headers.authorization)) {
    const f = falhas.get(ip) || { n: 0, desde: Date.now() };
    f.n++; falhas.set(ip, f); stats.authFalhas++;
    audit({ ferramenta: '(auth)', ok: false, ip, erro: 'token inválido' });
    return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'não autorizado' }, id: null });
  }
  const server = criarServidorMcp(ip);
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('[mcp] erro na requisição:', e);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'erro interno' }, id: null });
  }
});
// Sem sessão: GET (stream SSE) e DELETE (fim de sessão) não se aplicam.
const naoPermitido = (_req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'método não permitido' }, id: null });
app.get(cfg.path, naoPermitido);
app.delete(cfg.path, naoPermitido);

const http = app.listen(cfg.port, cfg.host, () => {
  console.log(`[mcp-postgres] v${VERSAO} em http://${cfg.host}:${cfg.port}${cfg.path} · leitura=${cfg.leitura.user} · escrita=${cfg.escrita ? cfg.escrita.user : 'desligada'} · auditoria=${cfg.auditoria}`);
});
async function parar(sinal) {
  console.log(`[mcp-postgres] ${sinal} — encerrando`);
  http.close();
  await Promise.allSettled([pools.leitura.end(), pools.escrita?.end()]);
  process.exit(0);
}
process.on('SIGTERM', () => parar('SIGTERM'));
process.on('SIGINT', () => parar('SIGINT'));
