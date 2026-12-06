// Shared WebSocket hub. The HTTP server attaches clients here; the worker
// process publishes events via Redis pub/sub so both processes stay in sync
// even when running on separate machines/containers.
const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const redis = require('../db/redis');
const pool = require('../db/pool');
const env = require('../config/env');

const CHANNEL = 'ml:ws:broadcast';
const clients = new Set();
const subscriber = redis.duplicate();

// ── Autorização da conexão (segurança, 06/12/2026 — known-bugs "Segurança" item 2) ──
// Antes qualquer pessoa conectava em /ws e recebia TODO evento ao vivo (vendas, valores,
// mensagens), mesmo com o login ligado. Agora, com STAFF_AUTH_ENABLED=true:
//   • admin (cookie staff_session válido)  → todos os tópicos
//   • embalagem                             → só os tópicos que a Embalagem/Expedição usa
//   • Tela Telegram da TV (?token= da Tela) → só os tópicos que a TV usa
//   • demais (sem sessão, shopee-demo, tiktok-demo) → conexão recusada (401)
// Com o gate desligado (botão de emergência) continua aberto, como o resto do sistema.
const { COOKIE_NAME, TOPICOS_TV, lerCookie, igual, acessoPorPapel, podeReceber } = require('./acesso');
let tvCache = { valor: null, em: 0 };
async function tokenTv() {
  if (Date.now() - tvCache.em < 60000) return tvCache.valor;
  const { rows } = await pool.query(`SELECT value FROM app_config WHERE key = 'telegram_tela_token'`);
  tvCache = { valor: (rows[0] && rows[0].value) || null, em: Date.now() };
  return tvCache.valor;
}
// → { tudo: true } | { topicos: Set } | null (recusa)
async function autorizar(req) {
  if (!env.staffAuth.enabled) return { tudo: true };
  const sessao = lerCookie(req.headers.cookie, COOKIE_NAME);
  if (sessao) {
    try {
      const acesso = acessoPorPapel(jwt.verify(sessao, env.staffAuth.jwtSecret).role);
      if (acesso) return acesso;
    } catch (_) { /* sessão inválida/expirada → tenta o token da TV */ }
  }
  const tv = new URL(req.url, 'http://local').searchParams.get('token');
  if (tv) { const certo = await tokenTv(); if (certo && igual(tv, certo)) return { topicos: TOPICOS_TV }; }
  return null;
}

function attach(server) {
  const wss = new WebSocket.Server({
    server, path: '/ws',
    verifyClient: (info, cb) => {
      autorizar(info.req)
        .then((acesso) => { if (!acesso) return cb(false, 401, 'não autenticado'); info.req.wsAcesso = acesso; cb(true); })
        .catch((e) => { console.error('[ws] autorização', e.message); cb(false, 500, 'erro'); });
    },
  });

  // Ping nativo WS a cada 30s para manter conexão viva no nginx/proxy
  const pingTimer = setInterval(() => {
    for (const socket of clients) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.ping();
      } else {
        clients.delete(socket);
      }
    }
  }, 30000);

  wss.on('close', () => clearInterval(pingTimer));

  wss.on('connection', (socket, req) => {
    socket.acesso = (req && req.wsAcesso) || null;
    clients.add(socket);
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('close', () => clients.delete(socket));
    socket.on('message', (data) => {
      try {
        const msg = JSON.parse(data);
        if (msg.type === 'ping') socket.send(JSON.stringify({ topic: 'pong', payload: {} }));
      } catch {}
    });
  });

  subscriber.subscribe(CHANNEL);
  subscriber.on('message', (_channel, message) => {
    let topico = null;
    try { topico = JSON.parse(message).topic; } catch (_) { /* mensagem sem JSON: só admin recebe */ }
    for (const socket of clients) {
      if (socket.readyState === WebSocket.OPEN && podeReceber(socket.acesso, topico)) socket.send(message);
    }
  });

  return wss;
}

// Called by workers (possibly a different process) to push an update.
async function publish(topic, payload) {
  await redis.publish(CHANNEL, JSON.stringify({ topic, payload }));
}

module.exports = {
  attach, publish };
