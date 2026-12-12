// Central do Assistente — fase 4: "funcionou?". Mede vendas, faturamento, visitas e conversão de um anúncio
// 7 dias antes × 7 dias depois de uma ação marcada como feita. Não prova causa (estação, concorrente e ADS também
// mexem nos números) — a tela diz isso. Usado pela rota (grava o "antes") e pelo worker (mede o "depois").
const pool = require('./db/pool');

const TIPOS_MEDIDOS = new Set(['qualidade', 'conversao', 'promocao', 'catalogo', 'movimento', 'titulo']);
const n = (v) => Number(v) || 0;

// Uma consulta por janela: vendas (vw_ml_orders) + visitas diárias (item_visits, quando o anúncio tem coleta).
async function metricas(itemId, de, ate) {
  const { rows: [r] } = await pool.query(`
    SELECT o.un, o.fat, v.visitas
      FROM (SELECT COALESCE(SUM(quantity), 0)::int AS un, COALESCE(SUM(total_amount), 0)::float8 AS fat
              FROM vw_ml_orders WHERE item_id = $1 AND status <> 'cancelled' AND date_created >= $2 AND date_created < $3) o,
           (SELECT SUM(visits)::int AS visitas FROM item_visits WHERE item_id = $1 AND date >= $2::date AND date < $3::date) v`, [itemId, de, ate]);
  const visitas = r.visitas == null ? null : n(r.visitas);
  return { un: n(r.un), fat: Math.round(n(r.fat) * 100) / 100, visitas, conversao: visitas ? Math.round((n(r.un) / visitas) * 10000) / 100 : null,
    preco_medio: n(r.un) ? Math.round((n(r.fat) / n(r.un)) * 100) / 100 : null };
}

// Grava um acompanhamento por anúncio (máx. 15 por aviso) com o "antes" já medido.
async function registrar({ cardId, tipo, acao, itens, usuario }) {
  if (!TIPOS_MEDIDOS.has(tipo)) return 0;
  const lista = (itens || []).filter((it) => it && it.item_id).slice(0, 15);
  const agora = new Date(), antesDe = new Date(agora.getTime() - 7 * 864e5);
  for (const it of lista) {
    const antes = await metricas(it.item_id, antesDe, agora);
    await pool.query(`INSERT INTO assistente_acompanhamentos (card_id, tipo, acao, item_id, item_titulo, usuario, feito_em, medir_em, antes)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $7::timestamptz + interval '7 days', $8)`,
      [cardId, tipo, acao ? String(acao).slice(0, 200) : null, it.item_id, it.nome || it.titulo || null, usuario, agora, JSON.stringify(antes)]);
  }
  return lista.length;
}

// Worker (07:45): mede os que já passaram 7 dias. Máx. 300 por rodada (cada um = 1 consulta indexada).
async function medirPendentes() {
  const { rows } = await pool.query(`SELECT id, item_id, feito_em FROM assistente_acompanhamentos WHERE medido_em IS NULL AND medir_em <= now() ORDER BY medir_em LIMIT 300`);
  for (const r of rows) {
    const de = new Date(r.feito_em), ate = new Date(de.getTime() + 7 * 864e5);
    const depois = await metricas(r.item_id, de, ate);
    await pool.query(`UPDATE assistente_acompanhamentos SET depois = $2, medido_em = now() WHERE id = $1`, [r.id, JSON.stringify(depois)]);
  }
  return rows.length;
}

// Veredito de um acompanhamento: vendas é o principal; conversão quando houver visitas nas duas janelas.
function veredito(a) {
  const b = a.antes || {}, d = a.depois || {};
  const delta = (x, y) => (y ? ((x - y) * 100) / y : x > 0 ? 100 : 0);
  const dv = delta(n(d.un), n(b.un));
  const dc = b.conversao != null && d.conversao != null ? Math.round((d.conversao - b.conversao) * 100) / 100 : null;
  const resultado = n(d.un) > n(b.un) && dv >= 10 ? 'melhorou' : n(d.un) < n(b.un) && dv <= -10 ? 'piorou' : 'igual';
  return { resultado, delta_vendas_pct: Math.round(dv), delta_conversao_pp: dc };
}

module.exports = { metricas, registrar, medirPendentes, veredito, TIPOS_MEDIDOS };
