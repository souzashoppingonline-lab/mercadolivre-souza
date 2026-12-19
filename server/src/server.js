require('dotenv').config();
const path = require('path');
const express = require('express');
const http = require('http');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const apiRoutes = require('./routes/api');
const turboRoutes = require('./routes/turbo');
const metrizapRoutes = require('./routes/metrizap');
const amazonRoutes = require('./routes/amazon');
const shopeeRoutes = require('./routes/shopee');
const tasksRoutes = require('./routes/tasks');
const embalagemRoutes = require('./routes/embalagem');
const webhookGateway = require('./routes/webhookGateway');
const authRoutes = require('./routes/auth');
const shopeeAuthRoutes = require('./routes/shopeeAuth');
const tiktokAuthRoutes = require('./routes/tiktokAuth');
const tiktokRoutes = require('./routes/tiktok');
const { router: staffAuthRoutes, requireStaffAuth } = require('./routes/staffAuth');
const wsHub = require('./ws/hub');

const app = express();
// Atrás do nginx (SSL termination — nginx fala HTTPS com o mundo, HTTP com o
// Node). Sem isso, req.protocol SEMPRE vem 'http' (conexão real nginx→Node),
// mesmo a nginx já mandando `X-Forwarded-Proto: $scheme` corretinho (ver
// deployment.md) — o Express só confia nesses headers com trust proxy ligado.
// Causa raiz real: TODA assinatura de webhook Shopee (HMAC sobre pushUrl,
// ver shopeeWebhook.js) vinha calculada com "http://..." em vez de
// "https://...", batendo errado com a assinatura que a Shopee gera pra cima
// da URL https:// real — rejeitando 100% dos webhooks silenciosamente
// (sistema dependia só do polling de 15min). Descoberto investigando por que
// pedido recém-criado nunca sincronizava a tempo do bipe na Embalagem.
app.set('trust proxy', 1);
app.use(cors());
// Requisição lenta (09/12/2026 — "às vezes demora muito para salvar"): registra no log toda /api que passa de 1,5 s, com a
// situação do pool do Postgres (esperando > 0 = faltou conexão). Diagnóstico: journalctl -u ml-dashboard-novo | grep '\[lento\]'
app.use('/api', (req, res, next) => {
  const t0 = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - t0;
    if (ms < 1500) return;
    const pool = require('./db/pool');
    console.warn(`[lento] ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms}ms · pool total=${pool.totalCount} livre=${pool.idleCount} esperando=${pool.waitingCount}`);
  });
  next();
});
// Webhook Shopee ("Mecanismo de Empurra") — montado ANTES do express.json()
// global porque a validação de assinatura precisa do corpo CRU (o router usa
// express.raw()). Isolado do gateway ML; público (não passa pelo gate de auth,
// que só é registrado abaixo). Ver routes/shopeeWebhook.js e .claude/shopee.md.
app.use('/webhooks/shopee', require('./routes/shopeeWebhook'));
// Webhook TikTok Shop — mesma disciplina (corpo cru, montado antes do
// express.json() global). Ver routes/tiktokWebhook.js e .claude/tiktok.md.
app.use('/webhooks/tiktok', require('./routes/tiktokWebhook'));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Chrome Extension — fora do gate de staff (sem cookie), protegida pela chave X-Extension-Key
// (EXTENSION_KEY no .env — segurança, 06/12/2026). Vale para /extension/collect e /extension/*.
app.use('/extension', require('./extensionKey').requireExtensionKey);
app.use('/extension/collect', require('./routes/extensionCollect'));
// Análise de Produtos — extensão lê o produto ativo e envia os anúncios coletados.
app.use('/extension', require('./routes/extensionAnalise'));

// Print Agent — rotas consumidas pelo agente da expedição (headless, sem cookie).
// Auth por token de estação, então ficam ANTES do gate de staff. Ver .claude/print-agent.md.
app.use('/print-agent', require('./routes/printAgent'));

// Login de acesso restrito (staff) — ver .claude/auth-staff.md. Desligado
// por padrão (STAFF_AUTH_ENABLED=false); a própria função já ignora tudo
// quando o gate está desligado, então isso é seguro mesmo antes de criar
// o 1º usuário admin.
app.use(requireStaffAuth);
app.use('/auth/staff', staffAuthRoutes);

// Frontend reads exclusively from here.
app.use('/api', apiRoutes);
app.use('/api/turbo', turboRoutes);
// Vendas e Custos (pages/vendas.html) — fonte Metrizap, substitui o Turbo nessa página.
app.use('/api/metrizap', metrizapRoutes);
// Dashboard Amazon — isolado, não reutiliza nada do ML (ver routes/amazon.js).
app.use('/api/amazon', amazonRoutes);
// Dashboard Shopee — mesmo padrão isolado da Amazon (ver routes/shopee.js).
app.use('/api/shopee', shopeeRoutes);
// Dashboard TikTok Shop — mesmo padrão isolado da Amazon/Shopee (ver routes/tiktok.js).
app.use('/api/tiktok', tiktokRoutes);
// Agenda Trello — quadro Kanban independente (ver .claude/task-engine.md).
app.use('/api/tasks', tasksRoutes);
// Embalagem — bipagem de etiqueta + vídeo de conferência (ver .claude/embalagem.md).
app.use('/api/embalagem', embalagemRoutes);
// Print Agent — gestão (enfileirar impressão + estações). Ver .claude/print-agent.md.
app.use('/api/print', require('./routes/print'));
// Análise de Produtos — cadastro + fila de coleta (lado dashboard). Ver .claude/analise-produtos.md.
app.use('/api/analise', require('./routes/analise'));
// Rankeamento de anúncios novos — acompanha cada venda/alteração (ver .claude/rankeamento.md).
app.use('/api/ranking', require('./routes/ranking'));
app.use('/api/promo-monitor', require('./routes/promoMonitor'));   // v193 Monitor de Promoções
app.use('/api/ml-ads', require('./routes/mlAds'));
app.use('/api/vendas-estado', require('./routes/vendasEstado'));   // Vendas por Estado (mapa + DIFAL, só leitura)
app.use('/api/assistente', require('./routes/assistente'));   // v160 Central do Assistente (fase 1, só leitura)   // v197.38 página ADS Campanha ML (Operacional)
app.use('/api/transmissao', require('./routes/transmissao'));   // v196 Reativar clientes / Canal de transmissão
// Módulo Financeiro — lê do Supabase separado, read-only (só admin — ver MODULES). Ver .claude/modules.md.
// Push da página Dívidas do Dia (PWA) — antes de /api/financeiro pra não cair
// nas rotas genéricas dele; mesmo gate do módulo Financeiro. Ver .claude/api.md.
app.use('/api/financeiro/push', require('./routes/push'));
// Saldo informado das contas (janela de Pagar da Dívidas do Dia) — ver routes/saldoContas.js.
app.use('/api/financeiro/saldo-contas', require('./routes/saldoContas'));
// Vídeo de devolução (gravado na página Devoluções) + link público de vídeo
// (devolução/embalagem) pra mandar pro ML sem login. Ver .claude/embalagem.md.
const devolucaoVideos = require('./routes/devolucaoVideos');
app.use('/api/devolucao-videos', devolucaoVideos.router);
app.use('/api/publico/video', devolucaoVideos.publicRouter);
// Devoluções → Provas (v197.57): contestação item a item + PDF; link/QR público das evidências. Ver .claude/devolucao-provas.md.
const devolucaoProvas = require('./routes/devolucaoProvas');
app.use('/api/devolucao-provas', devolucaoProvas.router);
app.use('/api/publico/prova', devolucaoProvas.publicRouter);
// Tela Telegram (TV): mensagens copiadas do Telegram — com login ou link da TV (token). Ver .claude/frontend.md.
const telegramTela = require('./routes/telegramTela');
app.use('/api/telegram-tela', telegramTela.router);
app.use('/api/publico/telegram-tela', telegramTela.publicRouter);
// Extrato Bancário (OFX) — antes de /api/financeiro (mesmo gate do módulo). Ver .claude/extrato-ofx.md.
app.use('/api/financeiro/extrato-ofx', require('./routes/extratoOfx'));
// Análise Tributária (v186) — antes de /api/financeiro (mesmo gate do módulo). Ver .claude/analise-tributaria.md.
app.use('/api/financeiro/tributario', require('./routes/tributario'));
app.use('/api/financeiro', require('./routes/financeiro'));
// IA Estrategista (v122) — antes de /api/bi pra não cair no router geral do BI; mesmo gate (admin).
app.use('/api/bi/ia-estrategista', require('./routes/iaEstrategista'));
app.use('/api/bi', require('./routes/bi'));
// Agente Financeiro — relatórios sob demanda cruzando Postgres operacional +
// Supabase Financeiro. Fica sob /api/bi (mesmo gate de módulo do BI, não do
// Financeiro — ver .claude/decisions.md). Ver .claude/modules.md.
app.use('/api/bi/agente-financeiro', require('./routes/agenteFinanceiro'));
// Inteligência de Vendas — ranking de produtos (mais vendidos/baixo giro/
// margem) sobre sales_entries_detail do Supabase Financeiro. Mesmo gate
// /api/bi acima (admin). Ver .claude/modules.md.
app.use('/api/bi/vendas', require('./routes/biVendas'));
// Gestão de usuários de acesso restrito — só admin (gate em staffAuth.js).
app.use('/api/usuarios', require('./routes/staffUsers'));

// Only Mercado Livre talks to this.
app.use('/webhooks', webhookGateway);

// Shopee OAuth — mesmo padrão do ML, fluxo de assinatura HMAC próprio (ver
// .claude/shopee.md). Montada antes de '/auth' para não competir com as
// rotas do ML nesse mesmo prefixo.
app.use('/auth/shopee', shopeeAuthRoutes);
// TikTok Shop OAuth — mesmo padrão do ML/Shopee, fluxo grant_type=authorized_code
// próprio do TikTok Shop (ver .claude/tiktok.md).
app.use('/auth/tiktok', tiktokAuthRoutes);
// OAuth flow — store owners visit /auth/login once to authorize.
app.use('/auth', authRoutes);
// ML app has /ml/callback configured as redirect_uri
app.use('/ml', authRoutes);

app.get('/health', (req, res) => res.json({ ok: true }));

const staticRoot = path.join(__dirname, '..', '..');

// Páginas públicas exigidas por cadastro de app de marketplace (TikTok Shop
// Partner Center, Shopee Open Platform...) — precisam abrir SEM login mesmo
// com STAFF_AUTH_ENABLED=true (whitelisted em staffAuth.js PUBLIC_PREFIXES)
// e sem cair no SPA fallback (que serviria index.html em vez da página).
// Rota explícita (não fica em /pages/, viram URL "limpa" sem .html — é o que
// os formulários de cadastro pedem). Ver .claude/backend.md.
app.get('/politica-de-privacidade', (req, res) => res.sendFile(path.join(staticRoot, 'politica-de-privacidade.html')));
app.get('/politica-seguranca', (req, res) => res.sendFile(path.join(staticRoot, 'politica-seguranca.html')));
app.get('/protecao_dados_pessoais', (req, res) => res.sendFile(path.join(staticRoot, 'protecao_dados_pessoais.html')));

// Estático (index.html, css/, js/, pages/, assets/) — antes servido direto
// pelo nginx (bypassando este processo); passou a ser servido pelo Express
// pra que requireStaffAuth (montado acima) consiga proteger o CARREGAMENTO
// das páginas, não só as chamadas /api. O nginx precisa trocar seu
// `location /` de "root ..." para "proxy_pass http://127.0.0.1:PORT;" — ver
// .claude/auth-staff.md e .claude/deployment.md.
app.use(express.static(staticRoot));
// SPA fallback (equivalente ao try_files $uri $uri/ /index.html; do nginx),
// mas só pra navegação de página (não pra /api, /webhooks, /auth, /ml, /ws
// que já têm suas próprias rotas e devem retornar 404 normalmente se não
// existirem).
app.get('*', (req, res, next) => {
  const p = req.path;
  if (p.startsWith('/api') || p.startsWith('/webhooks') || p.startsWith('/auth') || p.startsWith('/ml') || p.startsWith('/ws') || p.startsWith('/print-agent') || p.startsWith('/extension') || p === '/health') {
    return next();
  }
  res.sendFile(path.join(staticRoot, 'index.html'));
});

const server = http.createServer(app);
wsHub.attach(server);

server.listen(env.port, () => {
  console.log(`[server] listening on :${env.port}`);
  console.log(`[server] REST API:    http://localhost:${env.port}/api`);
  console.log(`[server] Webhook URL: http://localhost:${env.port}/webhooks/ml`);
  console.log(`[server] WebSocket:   ws://localhost:${env.port}/ws`);
  // Saúde do Sistema — heartbeat 'server' (o worker é quem alerta). Ver health.js.
  try { require('./health').startHeartbeat('server'); } catch (e) { console.warn('[health] heartbeat server falhou:', e.message); }
});

server.keepAliveTimeout = 3600000;
server.headersTimeout   = 3601000;
