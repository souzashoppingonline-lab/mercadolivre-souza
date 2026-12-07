// Bloco padrão de estoque (v197.30, pedido do usuário): "toda alteração de estoque tem que vir com vendas
// dos últimos 30, 15 e 7 dias, quanto tempo o estoque vai durar e uma projeção de vendas para os próximos
// 30 dias". Usado em TODA mensagem de estoque do Telegram: 🛒 Nova venda (estoque restante), ⚠️ Estoque
// crítico, 🏷️ Alteração de Anúncio (quando o estoque mudou), 📦 Estoque alterado (rankeamento) e Full.
//   calcular()  → PURO (testado em test/estoqueVendas.test.js)
//   bloco()     → consulta as vendas do anúncio (1 query, só Postgres) + texto. Erro → '' (nunca derruba o aviso).
const INT = (v) => Math.round(Number(v) || 0).toLocaleString('pt-BR');

// Ritmo = média ponderada das 3 janelas (7d pesa 50%, 15d 30%, 30d 20%): reage à tendência recente
// sem ficar refém de um dia bom/ruim. Anúncio com 1ª venda há menos de N dias divide pelos dias reais
// (diasAtivo), senão a média de um anúncio novo sairia diluída.
function calcular({ un7 = 0, un15 = 0, un30 = 0, diasAtivo = 30, estoque = null }) {
  const da = Math.min(30, Math.max(1, Number(diasAtivo) || 30));
  const taxa = (un, w) => (Number(un) || 0) / Math.min(w, da);
  const ritmo = 0.5 * taxa(un7, 7) + 0.3 * taxa(un15, 15) + 0.2 * taxa(un30, 30);
  const est = estoque == null || Number.isNaN(Number(estoque)) ? null : Math.max(0, Number(estoque));
  const proj30 = Math.round(ritmo * 30);
  const dura = est == null || ritmo <= 0 ? null : est / ritmo;
  return { un7: Number(un7) || 0, un15: Number(un15) || 0, un30: Number(un30) || 0, ritmo, proj30, estoque: est, dura,
    falta: est == null ? null : Math.max(0, proj30 - est) };
}

// v197.32 (ajuste do usuário: "coloque uma separação entre as vendas"): linha divisória antes do bloco e
// cada janela de vendas na sua própria linha.
const SEP = '━━━━━━━━━━━━━━';
function texto(c) {
  // v197.50 (pedido do usuário): linha "📅 Vendas 30 dias" retirada da mensagem (o ritmo continua usando as 30 d).
  const L = [SEP, `📅 Vendas 15 dias: <b>${INT(c.un15)} un</b>`, `📅 Vendas 7 dias: <b>${INT(c.un7)} un</b>`];
  if (c.ritmo <= 0) {
    if (c.estoque) L.push(`⏳ Sem venda em 30 dias — estoque de ${INT(c.estoque)} un parado`);
    L.push('🔮 Próx. 30 dias: ~0 un');
    return '\n' + L.join('\n');
  }
  const ritmoTxt = (Math.round(c.ritmo * 10) / 10).toLocaleString('pt-BR');
  const dura = c.estoque == null ? '' : c.estoque <= 0 ? '⏳ <b>Sem estoque</b>'
    : c.dura < 1 ? '⏳ Estoque <b>acaba hoje</b>'
      : c.dura > 180 ? '⏳ Estoque dura mais de 180 dias'
        : `⏳ Estoque dura <b>~${Math.round(c.dura)} dia${Math.round(c.dura) === 1 ? '' : 's'}</b>`;
  const falta = c.estoque == null ? '' : c.falta > 0 ? ` · faltam <b>~${INT(c.falta)}</b>` : ' · estoque cobre';
  if (dura) L.push(dura);
  L.push(`🔮 Próx. 30 dias: <b>~${INT(c.proj30)} un</b> (~${ritmoTxt}/dia)${falta}`);
  return '\n' + L.join('\n');
}

const SQL = `SELECT COALESCE(SUM(quantity) FILTER (WHERE date_created >= now() - interval '7 days'), 0)::int  AS un7,
                    COALESCE(SUM(quantity) FILTER (WHERE date_created >= now() - interval '15 days'), 0)::int AS un15,
                    COALESCE(SUM(quantity), 0)::int AS un30,
                    CEIL(EXTRACT(EPOCH FROM (now() - MIN(date_created))) / 86400)::int AS dias_ativo
               FROM orders WHERE item_id = $1 AND status <> 'cancelled' AND date_created >= now() - interval '30 days'
                AND ($2::text IS NULL OR raw_data->'order_items'->0->'item'->>'variation_id' = $2)`;

// variacaoId: venda de variação → conta só as vendas daquela variação (o estoque também é dela).
// ads (v197.37): acrescenta a linha "📣 ADS" do anúncio (campanha, gasto 7d, média/dia) — false quando a
// mensagem já mostra o ADS por outro caminho (rankeamento).
async function bloco(pool, itemId, estoque, variacaoId = null, { ads = true } = {}) {
  if (!itemId) return '';
  let txt = '';
  try {
    const { rows: [r] } = await pool.query(SQL, [itemId, variacaoId ? String(variacaoId) : null]);
    txt = texto(calcular({ un7: r.un7, un15: r.un15, un30: r.un30, diasAtivo: r.dias_ativo || 30, estoque }));
  } catch (e) { console.warn('[estoque] bloco de vendas:', e.message); }
  if (ads) txt += await require('./adsItem').linhaDoItem(pool, itemId);
  return txt;
}

module.exports = { calcular, texto, bloco, SQL, SEP };
