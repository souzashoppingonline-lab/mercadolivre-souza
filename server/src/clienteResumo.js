// Clientes (v195) — resumo de UM comprador pro modal da página Clientes. Cálculo puro
// (testável em server/test/clienteResumo.test.js); o I/O fica em GET /api/clientes/:nickname.
// Entrada: pedidos do comprador (vw_ml_orders + loja/foto/pagamento) e devoluções (returns).

const DIA = 86400000;
const CANCELADO = 'cancelled';

// Forma de pagamento do ML (payment_type / payment_method_id de ml_payments) → nome curto.
function nomePagamento(tipo, metodo) {
  const m = String(metodo || '').toLowerCase(), t = String(tipo || '').toLowerCase();
  if (m === 'pix' || t === 'bank_transfer') return 'Pix';
  if (t === 'credit_card') return 'Cartão de crédito';
  if (t === 'debit_card') return 'Cartão de débito';
  if (t === 'ticket' || m.startsWith('bol')) return 'Boleto';
  if (t === 'account_money') return 'Saldo Mercado Pago';
  if (t === 'digital_currency' || m === 'consumer_credits') return 'Mercado Crédito';
  return metodo || tipo || null;
}

function contar(lista, chave) {
  const m = new Map();
  for (const x of lista) { const k = chave(x); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([nome, n]) => ({ nome, n }));
}

function resumirCliente(pedidos = [], devolucoes = []) {
  const validos = pedidos.filter((p) => p.status !== CANCELADO);
  const cancelados = pedidos.filter((p) => p.status === CANCELADO);
  const num = (v) => Number(v) || 0;
  const gasto = validos.reduce((s, p) => s + num(p.total_amount), 0);
  const datas = validos.map((p) => new Date(p.date_created).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
  // Dias DISTINTOS de compra (pacote com 3 itens no mesmo dia = 1 volta do cliente).
  const dias = [...new Set(datas.map((t) => Math.floor(t / DIA)))];
  const intervalo = dias.length > 1 ? Math.round((dias[dias.length - 1] - dias[0]) / (dias.length - 1)) : null;

  const porItem = new Map();
  for (const p of validos) {
    const k = p.item_id || p.title;
    const r = porItem.get(k) || { item_id: p.item_id, title: p.title, thumbnail: p.thumbnail || null, vezes: 0, unidades: 0, valor: 0, ultima: null };
    r.vezes += 1; r.unidades += num(p.quantity) || 1; r.valor += num(p.total_amount);
    if (!r.ultima || p.date_created > r.ultima) r.ultima = p.date_created;
    if (!r.thumbnail && p.thumbnail) r.thumbnail = p.thumbnail;
    porItem.set(k, r);
  }
  const porLoja = new Map();
  for (const p of validos) {
    const k = p.loja || String(p.store_id || '—');
    const r = porLoja.get(k) || { loja: k, pedidos: 0, valor: 0 };
    r.pedidos += 1; r.valor += num(p.total_amount); porLoja.set(k, r);
  }
  const arred = (v) => Math.round(v * 100) / 100;
  return {
    pedidos: validos.length,
    gasto: arred(gasto),
    ticket: validos.length ? arred(gasto / validos.length) : 0,
    unidades: validos.reduce((s, p) => s + (num(p.quantity) || 1), 0),
    primeira: datas.length ? new Date(datas[0]).toISOString() : null,
    ultima: datas.length ? new Date(datas[datas.length - 1]).toISOString() : null,
    dias_compra: dias.length,
    intervalo_dias: intervalo,                       // a cada quantos dias volta (null = comprou 1 dia só)
    estado: (contar(validos, (p) => p.buyer_state_name)[0] || {}).nome || null,
    produtos: [...porItem.values()].map((r) => ({ ...r, valor: arred(r.valor) })).sort((a, b) => b.valor - a.valor),
    lojas: [...porLoja.values()].map((r) => ({ ...r, valor: arred(r.valor) })).sort((a, b) => b.valor - a.valor),
    pagamentos: contar(validos, (p) => nomePagamento(p.payment_type, p.payment_method_id)),
    cancelados: { qtd: cancelados.length, valor: arred(cancelados.reduce((s, p) => s + num(p.total_amount), 0)) },
    devolucoes: devolucoes.map((d) => ({ title: d.title, reason: d.reason, status: d.status, amount: d.amount == null ? null : num(d.amount), date: d.date })),
  };
}

module.exports = { resumirCliente, nomePagamento };
