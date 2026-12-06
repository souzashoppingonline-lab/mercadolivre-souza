// Chave da extensão Chrome (segurança, 06/12/2026 — known-bugs "Segurança" item 7).
// As rotas /extension/* ficam fora do login (a extensão não tem cookie), então antes qualquer
// pessoa gravava anúncios na Análise de Produtos e usava o token do ML por elas. Agora toda
// chamada precisa do header X-Extension-Key igual a EXTENSION_KEY (.env), comparado em tempo
// constante. Sem EXTENSION_KEY configurada → 503 (fechado por padrão).
const crypto = require('crypto');
const env = require('./config/env');

function chaveConfere(enviada, certa) {
  const a = Buffer.from(String(enviada || '')), b = Buffer.from(String(certa || ''));
  return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireExtensionKey(req, res, next) {
  if (req.method === 'OPTIONS') return next();   // preflight CORS (o cors() global responde)
  if (!env.extensionKey) return res.status(503).json({ error: 'EXTENSION_KEY não configurada no servidor (.env).' });
  if (!chaveConfere(req.get('x-extension-key'), env.extensionKey)) {
    console.warn(`[extension] chave inválida — ${req.method} ${req.originalUrl} de ${req.ip}`);
    return res.status(401).json({ error: 'Chave da extensão inválida — confira o campo "Chave da extensão" no popup.' });
  }
  next();
}

module.exports = { requireExtensionKey, chaveConfere };
