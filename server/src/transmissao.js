// Reativar clientes + lembrete do Canal de transmissão do ML (v196). Regras e texto puros
// (testados em server/test/transmissao.test.js); I/O em routes/transmissao.js e no worker
// (checkTransmissao, 10:05). O envio é feito pelo dono no painel do ML — a API não expõe o canal.

const DIA = 86400000;
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const BRL = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Faixa de "sumido" pelos dias desde a última compra. < 30 = ativo (fora da lista).
function faixa(dias) {
  if (dias == null || dias < 30) return null;
  if (dias < 60) return '30-60';
  if (dias < 90) return '60-90';
  return '90+';
}

// '1,4' → [1,4] (0=domingo … 6=sábado); lixo é ignorado; vazio = nenhum dia (lembrete desligado).
function lerDias(valor) {
  return [...new Set(String(valor || '').split(',').filter((x) => x.trim() !== '').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort((a, b) => a - b);
}
const nomesDias = (dias) => dias.map((d) => DIAS_SEMANA[d]).join(', ');

// Dia da semana em São Paulo (o servidor pode estar em UTC).
function diaSemanaSP(data = new Date()) {
  const n = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(data);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(n);
}

const diasDesde = (iso, agora = Date.now()) => (iso ? Math.floor((agora - new Date(iso).getTime()) / DIA) : null);

// lojas: [{ loja, a30, a60, a90, gasto, ultimo_envio, produtos:[{title, clientes}] }]
// Loja que já registrou envio HOJE (< 20 h) não entra; nenhuma loja → '' (não manda nada).
function textoLembrete(lojas = [], agora = Date.now(), minCompras = null) {
  const pend = lojas.filter((l) => (l.a30 + l.a60 + l.a90) > 0 && !(l.ultimo_envio && diasDesde(l.ultimo_envio, agora) === 0 && (agora - new Date(l.ultimo_envio).getTime()) < 20 * 3600000));
  if (!pend.length) return '';
  const partes = ['📣 <b>Hora do Canal de transmissão</b>', `Clientes que já compraram${minCompras > 1 ? ` <b>${minCompras}+ vezes</b>` : ''} e <b>sumiram há 30+ dias</b> — mande uma comunicação pros seguidores no painel do Mercado Livre (Canal de transmissão).`];
  for (const l of pend) {
    const tot = l.a30 + l.a60 + l.a90, d = diasDesde(l.ultimo_envio, agora);
    partes.push(`\n🏪 <b>${esc(String(l.loja || '').replace(/_+/g, ' ').trim())}</b> — ${tot} cliente(s) sem comprar · já gastaram ${BRL(l.gasto)}`
      + `\n   30–60 d: ${l.a30} · 60–90 d: ${l.a60} · 90+ d: ${l.a90}`
      + `\n   🗓️ Último envio registrado: ${d == null ? 'nenhum' : d === 0 ? 'hoje' : `há ${d} dia(s)`}`
      + (l.produtos && l.produtos.length ? `\n   💡 O que eles mais compravam: ${l.produtos.slice(0, 3).map((p) => esc(String(p.title || '').slice(0, 40))).join(' · ')}` : ''));
  }
  partes.push('\n✅ Enviou? Marque em Clientes → 📣 Reativar.');
  return partes.join('\n');
}

module.exports = { faixa, lerDias, nomesDias, diaSemanaSP, diasDesde, textoLembrete, DIAS_SEMANA };
