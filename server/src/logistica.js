// Logística do pedido ML → grupo do painel "🚚 Últimas vendas" da Tela Telegram (v197.11).
// shipping_type (orders) vem do ML: fulfillment (Full), self_service (Flex), xd_drop_off /
// cross_docking / drop_off / me2 (Mercado Envios — o usuário chama de "Coleta").
const GRUPOS = [
  { key: 'full', label: 'Full', icone: '🏭' },
  { key: 'coleta', label: 'Coleta', icone: '🚚' },
  { key: 'flex', label: 'Flex', icone: '🏍️' },
];
function grupoLogistica(shippingType) {
  const l = String(shippingType || '').toLowerCase();
  if (!l) return null;
  if (l.includes('fulfillment')) return 'full';
  if (l.includes('self_service') || l.includes('flex')) return 'flex';
  return 'coleta';
}
// SQL equivalente (o banco agrupa e pega a última por loja × grupo).
const SQL_GRUPO = `CASE WHEN lower(COALESCE(o.shipping_type,'')) LIKE '%fulfillment%' THEN 'full'
  WHEN lower(COALESCE(o.shipping_type,'')) LIKE '%self_service%' OR lower(COALESCE(o.shipping_type,'')) LIKE '%flex%' THEN 'flex'
  ELSE 'coleta' END`;
// linhas (uma por loja × grupo) → [{store_id, loja, ultima_em, full, coleta, flex}], loja com venda mais recente primeiro.
function montarUltimas(linhas = []) {
  const m = new Map();
  for (const r of linhas) {
    const k = String(r.store_id);
    if (!m.has(k)) m.set(k, { store_id: k, loja: r.loja, ultima_em: null, full: null, coleta: null, flex: null });
    const l = m.get(k);
    l[r.grupo] = { titulo: r.title, item_id: r.item_id, valor: Number(r.total_amount) || 0, qtd: Number(r.quantity) || 1, em: r.date_created,
      thumb: r.thumbnail || null, estoque: r.available_quantity == null ? null : Number(r.available_quantity) };
    if (!l.ultima_em || new Date(r.date_created) > new Date(l.ultima_em)) l.ultima_em = r.date_created;
  }
  return [...m.values()].sort((a, b) => new Date(b.ultima_em) - new Date(a.ultima_em));
}
module.exports = { GRUPOS, grupoLogistica, SQL_GRUPO, montarUltimas };
