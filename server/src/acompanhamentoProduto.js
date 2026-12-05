// Acompanhamento de produto no Telegram (v197.29, pedido do usuário: "acompanhe semanalmente e avise no
// Telegram se o ritmo cair abaixo de 15/dia" — Secar Antimofo 80g 24un, 3 anúncios ML somados).
// PURO (sem banco/Telegram): o worker (`acompanharProdutos`) busca as vendas e manda o texto.
// Config em app_config `acompanhamento_produtos` (JSON): [{ nome, itens:[MLB…], min_dia, prev_mes? }]
//   min_dia  = abaixo disso (média dos últimos 7 dias FECHADOS) → alerta
//   prev_mes = { mes:'AAAA-MM', unidades } — projeção combinada, mostrada no resumo semanal
const esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const BRL = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

function lerConfig(valor) {
  let lista;
  try { lista = JSON.parse(valor || '[]'); } catch (_) { return []; }
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((x) => x && x.nome && Array.isArray(x.itens) && x.itens.length)
    .map((x) => ({ nome: String(x.nome), itens: x.itens.map(String), min_dia: Number(x.min_dia) || 0, prev_mes: x.prev_mes || null, ativo: x.ativo !== false }))
    .filter((x) => x.ativo);
}

// Dia AAAA-MM-DD em São Paulo, deslocado `delta` dias.
function diaSP(base = new Date(), delta = 0) {
  return new Date(base.getTime() + delta * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

// vendas: [{ dia:'AAAA-MM-DD', unidades, faturamento }] (dias sem venda podem faltar) · estoque: unidades disponíveis
// Janela = 7 dias FECHADOS (ontem para trás) — hoje ainda está pela metade e puxaria a média pra baixo.
function analisar({ vendas = [], estoque = 0, minDia = 0, agora = new Date() }) {
  const mapa = new Map(vendas.map((v) => [String(v.dia).slice(0, 10), v]));
  const soma = (de, ate) => {   // de/ate = deslocamentos em dias (negativos), inclusivo
    let un = 0, fat = 0;
    for (let d = de; d <= ate; d++) { const v = mapa.get(diaSP(agora, d)); if (v) { un += Number(v.unidades) || 0; fat += Number(v.faturamento) || 0; } }
    return { un, fat };
  };
  const a = soma(-7, -1), b = soma(-14, -8), hoje = soma(0, 0);
  const ritmo = a.un / 7, ritmoAnt = b.un / 7;
  const variacao = b.un ? Math.round(((a.un - b.un) / b.un) * 100) : null;
  const cobertura = ritmo > 0 ? Math.floor(Number(estoque || 0) / ritmo) : null;
  return {
    un7: a.un, fat7: a.fat, un7ant: b.un, ritmo: r1(ritmo), ritmoAnt: r1(ritmoAnt), variacao,
    hojeUn: hoje.un, estoque: Number(estoque) || 0, cobertura,
    abaixo: minDia > 0 && ritmo < minDia, ticket: a.un ? a.fat / a.un : null,
  };
}

function linhasBase(a) {
  const v = a.variacao == null ? '' : ` (${a.variacao >= 0 ? '▲' : '▼'} ${Math.abs(a.variacao)}% vs 7 dias anteriores)`;
  const cob = a.cobertura == null ? 'sem venda nos últimos 7 dias' : `dá pra ~<b>${a.cobertura} dia(s)</b> no ritmo atual`;
  return [
    `📈 Últimos 7 dias: <b>${a.un7} un</b> · <b>${r1(a.ritmo).toLocaleString('pt-BR')}/dia</b>${v}`,
    `💰 Faturamento 7 dias: ${BRL(a.fat7)}${a.ticket ? ` · ticket ${BRL(a.ticket)}` : ''}`,
    `📦 Estoque: <b>${a.estoque} un</b> — ${cob}`,
    `🕐 Hoje até agora: ${a.hojeUn} un`,
  ];
}

// tipo: 'alerta' (caiu abaixo do mínimo) · 'voltou' (subiu de novo) · 'semanal' (resumo de segunda)
function textoAviso({ nome, minDia, tipo, a, prevMes = null }) {
  const tit = tipo === 'alerta' ? `🔻 <b>Ritmo caiu — ${esc(nome)}</b>\nAbaixo de <b>${minDia}/dia</b> (média dos últimos 7 dias).`
    : tipo === 'voltou' ? `✅ <b>Ritmo voltou — ${esc(nome)}</b>\nDe novo acima de <b>${minDia}/dia</b>.`
      : `📊 <b>Acompanhamento semanal — ${esc(nome)}</b>\nMínimo combinado: ${minDia}/dia · ${a.abaixo ? '🔴 ABAIXO' : '🟢 acima'}`;
  const L = [tit, '', ...linhasBase(a)];
  if (prevMes && prevMes.unidades) {
    const por = prevMes.unidades / 31;
    L.push(`🎯 Projeção ${esc(prevMes.mes)}: ${prevMes.unidades} un (~${r1(por).toLocaleString('pt-BR')}/dia) — ritmo atual ${a.ritmo >= por ? 'acima' : 'abaixo'} da projeção`);
  }
  if (a.cobertura != null && a.cobertura < 15) L.push(`⚠️ Estoque acaba em ~${a.cobertura} dia(s) — reponha (Full leva 1–2 semanas).`);
  return L.join('\n');
}

module.exports = { lerConfig, analisar, textoAviso, diaSP };
