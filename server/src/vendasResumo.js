// Habilidade "vendas" da Central do Assistente: quanto vendi, comparado à semana passada, qual loja caiu.
// Uma consulta agregada (orders × stores × marketplaces, 15 dias, fuso de São Paulo, sem cancelados) — índice orders(date_created).
// "hoje" compara com o mesmo dia da semana passada ATÉ A MESMA HORA (o dia ainda não acabou).
const pool = require('./db/pool');
const TZ = 'America/Sao_Paulo';
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const somaDia = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : null);

async function analisar({ hoje = false } = {}) {
  const h = hojeSP(), dia = hoje ? h : somaDia(h, -1), antes = somaDia(dia, -7);
  const horaLimite = hoje ? new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour12: false }) : '24:00:00';
  const { rows } = await pool.query(`
    SELECT to_char(o.date_created AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS dia, COALESCE(s.nickname, '—') AS loja, COALESCE(mk.code, 'ML') AS mk,
           ((o.date_created AT TIME ZONE '${TZ}')::time <= $3::time) AS ate_hora,
           COUNT(*)::int AS pedidos, COALESCE(SUM(o.total_amount), 0)::float8 AS fat, COALESCE(SUM(o.quantity), 0)::int AS un
      FROM orders o LEFT JOIN stores s ON s.id = o.store_id LEFT JOIN marketplaces mk ON mk.id = s.marketplace_id
     WHERE o.status <> 'cancelled' AND o.date_created >= ($1::date)::timestamp AT TIME ZONE '${TZ}' AND o.date_created < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}'
     GROUP BY 1, 2, 3, 4`, [somaDia(dia, -14), dia, horaLimite]);
  const soma = (filtro) => rows.filter(filtro).reduce((a, r) => ({ pedidos: a.pedidos + r.pedidos, fat: a.fat + r.fat, un: a.un + r.un }), { pedidos: 0, fat: 0, un: 0 });
  const fmt = (x) => ({ pedidos: x.pedidos, faturamento: r2(x.fat), unidades: x.un, ticket_medio: x.pedidos ? r2(x.fat / x.pedidos) : null });
  const noDia = (d) => (r) => r.dia === d && (!hoje || r.ate_hora);
  const janela = (fim) => { const ds = new Set(Array.from({ length: 7 }, (_, k) => somaDia(fim, -k))); return (r) => ds.has(r.dia); };
  const a = soma(noDia(dia)), b = soma(noDia(antes));
  // 7 dias fechados (até ontem) × 7 anteriores — "hoje" não entra, está incompleto
  const fim7 = hoje ? somaDia(h, -1) : dia;
  const s7 = soma(janela(fim7)), s7a = soma(janela(somaDia(fim7, -7)));
  const lojas = [...new Set(rows.map((r) => r.loja))].map((l) => {
    const x = soma((r) => r.loja === l && noDia(dia)(r)), y = soma((r) => r.loja === l && noDia(antes)(r));
    const x7 = soma((r) => r.loja === l && janela(fim7)(r)), y7 = soma((r) => r.loja === l && janela(somaDia(fim7, -7))(r));
    return { loja: l, marketplace: (rows.find((r) => r.loja === l) || {}).mk, dia: fmt(x), semana_passada: fmt(y), variacao_dia_pct: pct(x.fat, y.fat), diferenca_dia: r2(x.fat - y.fat),
      ultimos_7: fmt(x7), anteriores_7: fmt(y7), variacao_7d_pct: pct(x7.fat, y7.fat), diferenca_7d: r2(x7.fat - y7.fat) };
  }).filter((l) => l.dia.pedidos || l.semana_passada.pedidos || l.ultimos_7.pedidos || l.anteriores_7.pedidos)
    .sort((p, q) => q.dia.faturamento - p.dia.faturamento);
  const caiu = lojas.filter((l) => l.diferenca_dia < 0).sort((p, q) => p.diferenca_dia - q.diferenca_dia);
  const caiu7 = lojas.filter((l) => l.diferenca_7d < 0).sort((p, q) => p.diferenca_7d - q.diferenca_7d);
  const serie = Array.from({ length: 15 }, (_, k) => somaDia(dia, k - 14)).map((d) => ({ dia: d, ...fmt(soma((r) => r.dia === d && (!hoje || d !== h || r.ate_hora))) }));
  return {
    dia, comparado_com: antes, parcial_ate: hoje ? horaLimite.slice(0, 5) : null,
    total: fmt(a), semana_passada: fmt(b), variacao_pct: pct(a.fat, b.fat), diferenca: r2(a.fat - b.fat),
    ultimos_7: { de: somaDia(fim7, -6), ate: fim7, ...fmt(s7) }, anteriores_7: { de: somaDia(fim7, -13), ate: somaDia(fim7, -7), ...fmt(s7a) }, variacao_7d_pct: pct(s7.fat, s7a.fat),
    lojas, lojas_que_cairam_no_dia: caiu.map((l) => l.loja), lojas_que_cairam_7d: caiu7.map((l) => l.loja), serie,
    metodo: `Faturamento = soma do valor dos pedidos não cancelados (todas as lojas e marketplaces), pela data da venda em São Paulo. Comparação com o mesmo dia da semana anterior${hoje ? ' até a mesma hora' : ''} e 7 dias fechados × 7 anteriores.`,
  };
}

module.exports = { analisar };
