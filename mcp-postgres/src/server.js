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
import { registrarAnuncios } from './tools/anuncios.js';
import { carregarGeo, paisDoIp } from './geo.js';
import { criarBloqueio } from './bloqueio.js';

const VERSAO = '1.4.0';
const cfg = carregarConfig();
const pools = criarPools(cfg);
const audit = criarAuditoria(cfg.auditoria);
const stats = { inicio: Date.now(), chamadas: 0, erros: 0, ultimaChamada: null, authFalhas: 0 };
// Monitoramento de acesso (v1.1, pedido do usuário): as últimas 300 chamadas em memória (some no restart — o
// histórico completo fica na auditoria em arquivo). Só o começo do SQL (160 caracteres), nunca o resultado.
const ACESSOS_MAX = 300;
const acessos = [];
function registrarAcesso(ev) {
  acessos.push({ ts: new Date().toISOString(), ip: ev.ip || null, cliente: ev.cliente || null, via: ev.via || null, ferramenta: ev.ferramenta,
    ok: !!ev.ok, ms: ev.ms ?? null, linhas: ev.linhas ?? null, erro: ev.erro ? String(ev.erro).slice(0, 160) : null,
    sql: ev.sql ? String(ev.sql).replace(/\s+/g, ' ').slice(0, 160) : null });
  if (acessos.length > ACESSOS_MAX) acessos.shift();
}
const auditComStats = (ev) => {
  if (ev.ferramenta !== 'correcao_gravada') { stats.chamadas++; if (!ev.ok) stats.erros++; stats.ultimaChamada = new Date().toISOString(); }
  registrarAcesso(ev); audit(ev);
};
const ctx = { cfg, pools, audit: auditComStats };

// Um McpServer por requisição (modo sem sessão, recomendado pelo SDK para servidores stateless).
function criarServidorMcp(ip, cliente, via) {
  const server = new McpServer({ name: 'mcp-postgres-ml-dashboard', version: VERSAO }, {
    instructions: 'Banco PostgreSQL de produção do ML Dashboard (vendas ML/Shopee/TikTok). Consultas são somente leitura, '
      + `máx. ${cfg.limites.maxLinhas} linhas e ${cfg.limites.timeoutMs / 1000}s. Comece por db_list_tables/db_describe_table antes de escrever SQL. `
      + 'Datas: timestamptz, use America/Sao_Paulo. Faturamento = SUM(total_amount) com status <> \'cancelled\'. '
      + 'Anúncios com erro (devolução/cancelamento/prejuízo): anuncios_com_problema; erros anotados: anuncio_feedbacks. '
      + (cfg.escrita ? 'Correções: db_write_preview → mostrar ao usuário → só após aprovação explícita, db_write_apply.' : 'Correções desligadas.'),
  });
  const executar = criarExecutor({ audit: (ev) => auditComStats({ ip, cliente, via, ...ev }) });
  registrarBanco(server, ctx, executar);
  registrarConsultas(server, ctx, executar);
  registrarVendas(server, ctx, executar);
  registrarEstoque(server, ctx, executar);
  registrarDesempenho(server, ctx, executar);
  registrarAnuncios(server, ctx, executar);
  registrarCorrecoes(server, { ...ctx, audit: (ev) => auditComStats({ ip, cliente, via, ...ev }) }, executar);
  return server;
}

// Bloqueio por IP (v1.3): 10 tokens errados em 15 min → 429 por 24 h, gravado em disco (ver bloqueio.js).
const bloq = criarBloqueio({ limite: cfg.bloqueio.limite, janelaMin: cfg.bloqueio.janelaMin, bloqueioMin: cfg.bloqueio.minutos, arquivo: cfg.bloqueio.arquivo, liberados: cfg.bloqueio.liberados });
const bloqueado = (ip) => bloq.bloqueado(ip);
await carregarGeo();
// Comparação em tempo constante (hash dos dois lados → mesmo tamanho).
const igual = (x, y) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(x)).digest(), crypto.createHash('sha256').update(String(y)).digest());
function tokenOk(header) {
  const m = /^Bearer\s+(.+)$/i.exec(header || '');
  return !!m && igual(m[1].trim(), cfg.token);
}
// Endereço secreto (v1.2, pedido do usuário): o conector do chat normal do Claude (claude.ai/app) não manda cabeçalho,
// então o 2º token vai no caminho /mcp/<MCP_URL_TOKEN>. Token separado do Claude Code: dá p/ trocar um sem mexer no outro.
const urlOk = (segredo) => !!cfg.urlToken && !!segredo && igual(segredo, cfg.urlToken);

const app = createMcpExpressApp({ host: cfg.host, allowedHosts: cfg.allowedHosts });   // já traz express.json() + validação do Host
app.set('trust proxy', 'loopback');   // IP real vem do nginx local (X-Forwarded-For); de fora ninguém fala direto

app.get('/health', async (_req, res) => {
  let banco = 'ok';
  try { await pools.leitura.query('SELECT 1'); } catch (e) { banco = 'erro: ' + e.message; }
  res.json({ ok: banco === 'ok', servico: 'mcp-postgres', versao: VERSAO, uptime_s: Math.round((Date.now() - stats.inicio) / 1000),
    banco, escrita_ligada: !!cfg.escrita, endereco_secreto: !!cfg.urlToken, chamadas: stats.chamadas, erros: stats.erros, ultima_chamada: stats.ultimaChamada,
    tokens_recusados: stats.authFalhas });
});

// Monitoramento de acesso: só local (o nginx publica apenas /mcp-pg). Lido pela Saúde do Sistema do dashboard.
// Por origem = IP + cliente nas últimas 24 h (das chamadas em memória); bloqueados = IPs com 10+ tokens errados.
app.get('/acessos', (_req, res) => {
  const desde = Date.now() - 24 * 3600 * 1000;
  const porOrigem = new Map();
  for (const a of acessos) {
    if (Date.parse(a.ts) < desde) continue;
    const k = `${a.ip}|${a.cliente || ''}|${a.via || ''}`;
    const o = porOrigem.get(k) || { ip: a.ip, cliente: a.cliente, via: a.via, chamadas: 0, erros: 0, tokens_recusados: 0, primeiro: a.ts, ultimo: a.ts };
    if (a.ferramenta === '(token recusado)') o.tokens_recusados++; else { o.chamadas++; if (!a.ok) o.erros++; }
    o.ultimo = a.ts; porOrigem.set(k, o);
  }
  // País calculado na leitura (local, rápido) — não fica guardado em cada evento.
  const comPais = (o) => ({ ...o, pais: paisDoIp(o.ip), liberado: bloq.liberado(o.ip) || undefined });
  res.json({ eventos: acessos.slice(-100).reverse().map(comPais),
    origens: [...porOrigem.values()].sort((x, y) => y.ultimo.localeCompare(x.ultimo)).map(comPais),
    bloqueados: bloq.lista().map(comPais), bloqueio: { tentativas: cfg.bloqueio.limite, janela_min: cfg.bloqueio.janelaMin, horas: cfg.bloqueio.minutos / 60, faixas_liberadas: bloq.faixasLiberadas },
    guardados: acessos.length, desde: acessos[0]?.ts || null });
});

async function atender(req, res, autorizado, via) {
  const ip = req.ip;
  const cliente = String(req.headers['user-agent'] || '').slice(0, 80) || null;   // ex.: claude-code/2.x
  if (bloqueado(ip)) return res.status(429).json({ jsonrpc: '2.0', error: { code: -32001, message: 'IP bloqueado por excesso de tentativas' }, id: null });
  if (!autorizado) {
    stats.authFalhas++;
    const bloqueouAgora = bloq.falhou(ip, { cliente, via });
    const erro = bloqueouAgora ? `IP BLOQUEADO por ${cfg.bloqueio.minutos / 60} h (${cfg.bloqueio.limite} tokens errados)` : 'token inválido';
    audit({ ferramenta: '(auth)', ok: false, ip, cliente, via, erro });
    if (bloqueouAgora) console.warn(`[bloqueio] IP ${ip} bloqueado (${cliente || 'sem user-agent'})`);
    registrarAcesso({ ferramenta: '(token recusado)', ok: false, ip, cliente, via, erro });
    return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'não autorizado' }, id: null });
  }
  const server = criarServidorMcp(ip, cliente, via);
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('[mcp] erro na requisição:', e);
    if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'erro interno' }, id: null });
  }
}
app.post(cfg.path, (req, res) => atender(req, res, tokenOk(req.headers.authorization), 'token'));
app.post(`${cfg.path}/:segredo`, (req, res) => atender(req, res, urlOk(req.params.segredo), 'endereco'));
// Sem sessão: GET (stream SSE) e DELETE (fim de sessão) não se aplicam.
const naoPermitido = (_req, res) => res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'método não permitido' }, id: null });
app.get(cfg.path, naoPermitido);
app.delete(cfg.path, naoPermitido);
app.get(`${cfg.path}/:segredo`, naoPermitido);
app.delete(`${cfg.path}/:segredo`, naoPermitido);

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
