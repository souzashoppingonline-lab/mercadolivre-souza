// Login de acesso restrito (staff) — três papéis: 'admin' (acesso total,
// mesmo comportamento que o sistema sempre teve), 'embalagem' (só bipagem
// + vídeo de conferência) e 'shopee-demo' (só dashboard-shopee.html + API
// Shopee — conta pra revisor externo, ex. Shopee Open Platform, nunca vê
// dado do Mercado Livre/financeiro/embalagem). Ver .claude/auth-staff.md
// para a arquitetura completa e o botão de emergência (STAFF_AUTH_ENABLED=false).
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const pool = require('../db/pool');
const redis = require('../db/redis');

const router = express.Router();
const COOKIE_NAME = 'staff_session';

// Bloqueio de IP (segurança, 06/12/2026 — pedido do usuário: "3 tentativas bloqueia o IP"): cada senha errada
// soma em login:falhas:<IP> (Redis, expira em loginBloqueioMin). Ao chegar em loginMaxFalhas, o IP leva 429 até
// expirar — inclusive com a senha certa. Login certo antes disso zera o contador. req.ip é o IP real do visitante
// (trust proxy + X-Forwarded-For do nginx). Desbloquear na mão: redis-cli DEL login:falhas:<IP>.
const chaveFalhas = (ip) => `login:falhas:${ip || 'sem-ip'}`;
// O cliente Redis espera para sempre se o Redis cair (maxRetriesPerRequest: null) — prazo de 2 s para o login nunca travar.
const comPrazo = (p, ms = 2000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('redis sem resposta')), ms))]);
async function ipBloqueado(ip) {
  try {
    const n = Number(await comPrazo(redis.get(chaveFalhas(ip)))) || 0;
    if (n < env.staffAuth.loginMaxFalhas) return null;
    const ttl = await comPrazo(redis.ttl(chaveFalhas(ip)));
    return Math.max(1, Math.ceil((ttl > 0 ? ttl : env.staffAuth.loginBloqueioMin * 60) / 60));
  } catch (e) { console.error('[auth/staff] bloqueio (redis)', e.message); return null; }   // Redis fora → não trava o login
}
async function registrarFalha(ip) {
  try {
    const n = await comPrazo(redis.incr(chaveFalhas(ip)));
    await comPrazo(redis.expire(chaveFalhas(ip), env.staffAuth.loginBloqueioMin * 60));
    return n;
  } catch (e) { console.error('[auth/staff] falha (redis)', e.message); return 0; }
}

router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'usuário e senha são obrigatórios' });

    const bloqueadoMin = await ipBloqueado(req.ip);
    if (bloqueadoMin) {
      console.warn(`[auth/staff] login recusado — IP bloqueado: ${req.ip} (usuário "${String(username).slice(0, 40)}")`);
      return res.status(429).json({ error: `Muitas tentativas erradas — acesso bloqueado neste IP por ${bloqueadoMin} min.` });
    }

    const { rows } = await pool.query(
      `SELECT id, username, password_hash, role FROM staff_users WHERE username = $1`,
      [username]
    );
    const user = rows[0];
    const ok = user && await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      const n = await registrarFalha(req.ip), max = env.staffAuth.loginMaxFalhas;
      console.warn(`[auth/staff] senha errada ${n}/${max} — IP ${req.ip} (usuário "${String(username).slice(0, 40)}")`);
      if (n >= max) return res.status(429).json({ error: `Muitas tentativas erradas — acesso bloqueado neste IP por ${env.staffAuth.loginBloqueioMin} min.` });
      return res.status(401).json({ error: `usuário ou senha inválidos — ${max - n} tentativa(s) antes de bloquear este IP` });
    }
    try { await comPrazo(redis.del(chaveFalhas(req.ip))); } catch (_) { /* sem Redis: segue */ }

    const token = jwt.sign(
      { sub: user.id, username: user.username, role: user.role },
      env.staffAuth.jwtSecret,
      { expiresIn: `${env.staffAuth.sessionDays}d` }
    );
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: true, // domínio sempre HTTPS em produção (Let's Encrypt, ver deployment.md)
      sameSite: 'lax',
      maxAge: env.staffAuth.sessionDays * 24 * 60 * 60 * 1000,
    });
    res.json({ ok: true, username: user.username, role: user.role });
  } catch (e) {
    console.error('[auth/staff] POST /login', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return res.status(401).json({ error: 'não autenticado' });
  try {
    const payload = jwt.verify(token, env.staffAuth.jwtSecret);
    res.json({ username: payload.username, role: payload.role, modules: modulesForRole(payload.role) });
  } catch (e) {
    res.status(401).json({ error: 'sessão inválida ou expirada' });
  }
});

// ── Autorização de MÓDULOS (reutilizável) ──────────────────────────────
// Fonte de verdade de quais papéis acessam cada módulo do sistema. Para
// autorizar/restringir um módulo, ou adicionar um novo, edite SÓ este objeto:
//   roles: '*'        → todos os papéis logados
//   roles: ['admin']  → só esses papéis
//   pages/apiPrefixes → o que pertence ao módulo (gate + esconder no frontend)
// O Operacional é o "resto" (tudo que não cai num módulo restrito). Ver
// .claude/modules.md e .claude/auth-staff.md.
const MODULES = {
  operacional: { label: 'Operacional', roles: '*', pages: [], apiPrefixes: [] },
  financeiro:  { label: 'Financeiro', roles: ['admin'], pages: ['/pages/financeiro.html'], apiPrefixes: ['/api/financeiro'] },
  bi:          { label: 'Inteligência de Negócio', roles: ['admin'], pages: ['/pages/inteligencia-negocio.html', '/pages/bi-vendas.html', '/pages/bi-margem.html', '/pages/bi-margem-produtos.html', '/pages/bi-margem-portfolio.html', '/pages/bi-margem-frete.html', '/pages/bi-margem-estoque.html', '/pages/bi-margem-acoes.html', '/pages/bi-rankeamento.html', '/pages/agente-financeiro.html', '/pages/analista-ecom.html', '/pages/inteligencia-vendas.html', '/pages/bi-ia-estrategista.html'], apiPrefixes: ['/api/bi'] },
};

function roleCanModule(role, key) {
  const m = MODULES[key];
  if (!m) return false;
  return m.roles === '*' || m.roles.includes(role);
}
// Chaves dos módulos que o papel pode ver (usado por /me e pelo frontend).
function modulesForRole(role) {
  return Object.keys(MODULES).filter((k) => roleCanModule(role, k));
}
// Módulo RESTRITO ao qual um path pertence (null = comum/Operacional).
function restrictedModuleForPath(p) {
  for (const [key, m] of Object.entries(MODULES)) {
    if (m.roles === '*') continue;
    if ((m.pages || []).includes(p)) return key;
    if ((m.apiPrefixes || []).some((pre) => p === pre || p.startsWith(pre + '/'))) return key;
  }
  return null;
}

// ── Middleware global — protege API + páginas estáticas ────────────────
// Caminhos que NUNCA passam por este gate, mesmo com o gate ligado: fluxos
// que não são iniciados por uma sessão de staff logada (webhooks do ML,
// callbacks de OAuth do ML/Shopee, o próprio login) e o WebSocket (eventos
// de notificação leves, não dados completos — ver known-bugs.md/decisions.md
// se isso precisar mudar no futuro).
// /politica-de-privacidade, /politica-seguranca e /protecao_dados_pessoais:
// páginas públicas exigidas pelo cadastro de apps de marketplace (TikTok
// Shop Partner Center, Shopee Open Platform...) — um revisor externo
// precisa abrir sem login, mesmo com o gate ligado.
// '/api/publico': link público de vídeo (token aleatório de 32 hex) — ver routes/devolucaoVideos.js.
// '/pages/tela-telegram.html' + '/js/telegramHtml.js': a página da TV é toda autocontida (sem dado no HTML); os dados vêm de /api/publico/telegram-tela com token.
// '/api/embalagem/debug' SAIU daqui (segurança, 06/12/2026): mostrava dados do pedido sem login.
// '/ws' continua aqui porque o WebSocket faz a própria checagem (cookie/token) em ws/hub.js.
const PUBLIC_PREFIXES = ['/webhooks', '/auth', '/ml', '/health', '/ws', '/api/publico', '/pages/tela-telegram.html', '/js/telegramHtml.js', '/pages/login.html', '/favicon.ico', '/politica-de-privacidade', '/politica-seguranca', '/protecao_dados_pessoais'];
// Além de /api/embalagem/*, o papel 'embalagem' também precisa disso:
const EMBALAGEM_EXTRA_API = ['/api/lojas']; // dropdown de loja na aba Conferência do Dia
const EMBALAGEM_EXTRA_PAGES = ['/pages/embalagem.html', '/pages/expedicao.html', '/pages/embalagem-consulta.html'];
const EMBALAGEM_ASSET_PREFIXES = ['/css/', '/js/', '/favicon'];

// Papel 'shopee-demo' — só a página/API do dashboard Shopee (ver
// pages/dashboard-shopee.html, routes/shopee.js). Usado por um revisor
// externo (ex. Shopee Open Platform) que não deve ver nenhum outro dado.
const SHOPEE_DEMO_PAGES = ['/pages/dashboard-shopee.html', '/pages/shopee-vendas.html', '/pages/shopee-anuncios.html', '/pages/shopee-financeiro.html', '/pages/shopee-chat.html', '/pages/shopee-lojas.html', '/pages/shopee-precos-estoque.html', '/pages/shopee-precificador.html', '/pages/shopee-promocoes.html', '/pages/shopee-problemas.html', '/pages/shopee-performance.html', '/pages/shopee-ia-socio.html', '/pages/shopee-score.html', '/pages/shopee-devolucoes.html'];
const SHOPEE_DEMO_ASSET_PREFIXES = ['/css/', '/js/', '/favicon'];

// Papel 'tiktok-demo' — mesmo padrão do 'shopee-demo': só as páginas/API do
// TikTok Shop, pra dar acesso a um revisor externo (TikTok Shop Partner
// Center, "eles não precisarem testar o aplicativo inteiro" — pedido
// explícito do usuário) sem expor nenhum outro dado do sistema.
const TIKTOK_DEMO_PAGES = ['/pages/dashboard-tiktok.html', '/pages/tiktok-vendas.html', '/pages/tiktok-anuncios.html'];
const TIKTOK_DEMO_ASSET_PREFIXES = ['/css/', '/js/', '/favicon'];

// Caminhos que exigem papel 'admin' e não pertencem a um módulo (MODULES é
// para os 3 módulos do sistema; isto aqui é gestão de acesso). A tela de
// usuários cria/remove credenciais — nenhum papel além de admin pode nem
// carregá-la, muito menos chamar a API.
const ADMIN_ONLY = ['/pages/usuarios.html', '/api/usuarios'];
function isAdminOnlyPath(p) {
  return ADMIN_ONLY.some(prefix => p === prefix || p.startsWith(prefix + '/'));
}

function isPublicPath(p) {
  return PUBLIC_PREFIXES.some(prefix => p === prefix || p.startsWith(prefix + '/'));
}

function isEmbalagemAllowed(p, method) {
  if (p.startsWith('/api/embalagem')) return true;
  if (EMBALAGEM_EXTRA_API.includes(p)) return true;
  if (EMBALAGEM_EXTRA_PAGES.includes(p)) return true;
  if (EMBALAGEM_ASSET_PREFIXES.some(prefix => p.startsWith(prefix))) return true;
  // Impressão automática da etiqueta (print agent) — a própria tela de
  // Embalagem chama estas duas, então sem elas o funcionário não imprime:
  // enfileirar o job e listar as estações pra escolher a impressora do PC.
  // Só estes dois verbos: cadastrar estação e ver a fila seguem sendo de admin.
  if (p === '/api/print/jobs' && method === 'POST') return true;
  if (p === '/api/print/stations' && method === 'GET') return true;
  return false;
}

function isShopeeDemoAllowed(p) {
  if (p.startsWith('/api/shopee')) return true;
  if (SHOPEE_DEMO_PAGES.includes(p)) return true;
  if (SHOPEE_DEMO_ASSET_PREFIXES.some(prefix => p.startsWith(prefix))) return true;
  return false;
}

function isTiktokDemoAllowed(p) {
  if (p.startsWith('/api/tiktok')) return true;
  if (TIKTOK_DEMO_PAGES.includes(p)) return true;
  if (TIKTOK_DEMO_ASSET_PREFIXES.some(prefix => p.startsWith(prefix))) return true;
  return false;
}

function requireStaffAuth(req, res, next) {
  if (!env.staffAuth.enabled) return next(); // botão de emergência — gate desligado
  if (isPublicPath(req.path)) return next();

  const isApiOrWebhook = req.path.startsWith('/api/');
  const token = req.cookies?.[COOKIE_NAME];
  let payload = null;
  if (token) {
    try { payload = jwt.verify(token, env.staffAuth.jwtSecret); } catch (e) { payload = null; }
  }

  if (!payload) {
    if (isApiOrWebhook) return res.status(401).json({ error: 'não autenticado' });
    return res.redirect('/pages/login.html');
  }

  if (payload.role === 'embalagem' && !isEmbalagemAllowed(req.path, req.method)) {
    if (isApiOrWebhook) return res.status(403).json({ error: 'acesso restrito — esse usuário só tem permissão pra Embalagem' });
    return res.redirect('/pages/embalagem.html');
  }

  if (payload.role === 'shopee-demo' && !isShopeeDemoAllowed(req.path)) {
    if (isApiOrWebhook) return res.status(403).json({ error: 'acesso restrito — esse usuário só tem permissão pro dashboard Shopee' });
    return res.redirect('/pages/dashboard-shopee.html');
  }

  if (payload.role === 'tiktok-demo' && !isTiktokDemoAllowed(req.path)) {
    if (isApiOrWebhook) return res.status(403).json({ error: 'acesso restrito — esse usuário só tem permissão pro dashboard TikTok Shop' });
    return res.redirect('/pages/dashboard-tiktok.html');
  }

  // Gestão de usuários: só admin, qualquer que seja o papel do resto.
  if (isAdminOnlyPath(req.path) && payload.role !== 'admin') {
    if (isApiOrWebhook) return res.status(403).json({ error: 'acesso restrito — só administradores gerenciam usuários' });
    return res.redirect('/');
  }

  // Autorização de módulos: se o path pertence a um módulo restrito e o papel
  // não tem acesso, bloqueia (API) ou volta pro Operacional (página). Vale pra
  // qualquer papel — hoje Financeiro/BI são só 'admin' (ver MODULES).
  const mod = restrictedModuleForPath(req.path);
  if (mod && !roleCanModule(payload.role, mod)) {
    if (isApiOrWebhook) return res.status(403).json({ error: `acesso restrito ao módulo ${MODULES[mod].label}` });
    return res.redirect('/');
  }

  req.staffUser = payload;
  next();
}

module.exports = { router, requireStaffAuth };
