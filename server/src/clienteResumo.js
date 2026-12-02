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

// ── Perfil de datas/horários do comprador (v197) — base do bloco "🧭 Perfil" e da análise da IA ──
const TZ = 'America/Sao_Paulo';
const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
function partesSP(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23', weekday: 'short', day: 'numeric' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { hora: Number(p.hour) % 24, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), dia: Number(p.day) };
}
const turno = (h) => (h < 6 ? 'madrugada' : h < 12 ? 'manhã' : h < 18 ? 'tarde' : 'noite');
const periodoMes = (d) => (d <= 10 ? 'início do mês (1–10)' : d <= 20 ? 'meio do mês (11–20)' : 'fim do mês (21–31)');
const mediana = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
function maisComum(lista) {
  const m = new Map(); lista.forEach((v) => m.set(v, (m.get(v) || 0) + 1));
  const [v, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  return v == null ? null : { valor: v, n, pct: Math.round((100 * n) / lista.length) };
}

// pedidos válidos → padrão de quando compra. `agora` injetável (testes).
function perfilCompras(validos, agora = Date.now()) {
  const ts = validos.map((p) => new Date(p.date_created).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
  if (!ts.length) return null;
  const partes = ts.map((t) => partesSP(new Date(t).toISOString()));
  // Dias distintos de compra (pacote no mesmo dia = 1 volta) → intervalos entre voltas.
  const diasCompra = [...new Set(ts.map((t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ })))];
  const tsDias = diasCompra.map((d) => new Date(`${d}T12:00:00Z`).getTime());
  const intervalos = tsDias.slice(1).map((t, i) => Math.round((t - tsDias[i]) / DIA));
  const med = mediana(intervalos);
  const media = intervalos.length ? Math.round(intervalos.reduce((s, x) => s + x, 0) / intervalos.length) : null;
  // Regularidade: desvio relativo dos intervalos (< 0,35 = regular; > 0,8 = irregular).
  let regularidade = null;
  if (intervalos.length >= 2 && media > 0) {
    const dp = Math.sqrt(intervalos.reduce((s, x) => s + (x - media) ** 2, 0) / intervalos.length);
    const cv = dp / media; regularidade = cv < 0.35 ? 'regular' : cv <= 0.8 ? 'variável' : 'irregular';
  }
  const primeira = ts[0], ultima = ts[ts.length - 1];
  const span = Math.round((ultima - primeira) / DIA);
  const semComprar = Math.floor((agora - ultima) / DIA);
  const proxima = med ? new Date(new Date(`${diasCompra[diasCompra.length - 1]}T12:00:00Z`).getTime() + med * DIA).toISOString().slice(0, 10) : null;
  const atraso = med ? semComprar - med : null;
  const hora = maisComum(partes.map((p) => p.hora)), dow = maisComum(partes.map((p) => p.dow));
  const tur = maisComum(partes.map((p) => turno(p.hora))), per = maisComum(partes.map((p) => periodoMes(p.dia)));
  const porTurno = ['madrugada', 'manhã', 'tarde', 'noite'].map((t) => ({ turno: t, n: partes.filter((p) => turno(p.hora) === t).length }));
  const porDiaSemana = DIAS_SEMANA.map((nome, i) => ({ dia: nome, n: partes.filter((p) => p.dow === i).length }));
  return {
    compras: ts.length,
    dias_de_compra: diasCompra.length,
    datas: diasCompra,
    hora_mais_comum: hora && { hora: hora.valor, pct: hora.pct },
    turno_mais_comum: tur && { turno: tur.valor, pct: tur.pct },
    dia_semana_mais_comum: dow && { dia: DIAS_SEMANA[dow.valor], pct: dow.pct },
    periodo_mes_mais_comum: per && { periodo: per.valor, pct: per.pct },
    por_turno: porTurno, por_dia_semana: porDiaSemana,
    intervalos_dias: intervalos,
    intervalo_mediano: med, intervalo_min: intervalos.length ? Math.min(...intervalos) : null, intervalo_max: intervalos.length ? Math.max(...intervalos) : null,
    regularidade,
    dias_entre_primeira_e_ultima: span,
    compras_por_mes: span >= 30 ? Math.round((diasCompra.length / (span / 30)) * 10) / 10 : null,
    dias_sem_comprar: semComprar,
    proxima_compra_esperada: proxima,
    atraso_dias: atraso,                       // > 0 = passou do ritmo dele; ≤ 0 = ainda dentro
    situacao: atraso == null ? (semComprar > 60 ? 'sumido' : 'só uma volta') : atraso > Math.max(15, med * 0.5) ? 'atrasado' : atraso > 0 ? 'quase na hora' : 'no ritmo',
  };
}

function resumirCliente(pedidos = [], devolucoes = [], agora = Date.now()) {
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
    cidade: (contar(validos, (p) => p.buyer_city_name)[0] || {}).nome || null,
    perfil: perfilCompras(validos, agora),
    produtos: [...porItem.values()].map((r) => ({ ...r, valor: arred(r.valor) })).sort((a, b) => b.valor - a.valor),
    lojas: [...porLoja.values()].map((r) => ({ ...r, valor: arred(r.valor) })).sort((a, b) => b.valor - a.valor),
    pagamentos: contar(validos, (p) => nomePagamento(p.payment_type, p.payment_method_id)),
    cancelados: { qtd: cancelados.length, valor: arred(cancelados.reduce((s, p) => s + num(p.total_amount), 0)) },
    devolucoes: devolucoes.map((d) => ({ title: d.title, reason: d.reason, status: d.status, amount: d.amount == null ? null : num(d.amount), date: d.date })),
  };
}

module.exports = { resumirCliente, nomePagamento, perfilCompras };
