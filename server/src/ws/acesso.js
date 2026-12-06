// Regras puras de quem recebe o quê no WebSocket (segurança, 06/12/2026) — usadas por ws/hub.js, testadas em
// server/test/segurancaAcesso.test.js. Sem banco/Redis aqui de propósito (teste não pode depender de conexão).
const crypto = require('crypto');

const COOKIE_NAME = 'staff_session';
// Tela Telegram da TV (link com ?token=): só o que a página usa pra atualizar.
const TOPICOS_TV = new Set(['telegram_mensagem', 'question_received', 'message_received']);
// Papel embalagem: só o que Embalagem/Expedição usam (nada de faturamento/financeiro).
const TOPICOS_EMBALAGEM = new Set(['packing_video_saved', 'nova_venda']);

function lerCookie(header, nome) {
  for (const parte of String(header || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) { try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch (_) { return null; } }
  }
  return null;
}
const igual = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return y.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };
// admin → tudo · embalagem → tópicos da Embalagem · shopee-demo/tiktok-demo/outros → nada (conexão recusada)
function acessoPorPapel(role) {
  if (role === 'admin') return { tudo: true };
  if (role === 'embalagem') return { topicos: TOPICOS_EMBALAGEM };
  return null;
}
const podeReceber = (acesso, topico) => !!acesso && (acesso.tudo === true || (!!topico && !!acesso.topicos && acesso.topicos.has(topico)));

module.exports = { COOKIE_NAME, TOPICOS_TV, TOPICOS_EMBALAGEM, lerCookie, igual, acessoPorPapel, podeReceber };
