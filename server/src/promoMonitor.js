// Monitor de Promoções (v193) — regras puras (testadas em test/promoMonitor.test.js).
// O worker (checkPromocoes, a cada 30 min) busca no ML o preço de venda atual de cada anúncio
// que vendeu nos últimos 30 dias e usa estas funções pra decidir se está em promoção e se
// ENTROU/SAIU desde a última conferência. Página: pages/promocoes.html (aba Monitor).

// Classifica a resposta de GET /items/:id/sale_price (fonte principal):
//   { amount, regular_amount, metadata: { promotion_type, promotion_id } }
// regular_amount > amount = em promoção (regular_amount é o preço "de").
function classificarSalePrice(sp) {
  if (!sp || sp.amount == null) return null;
  const atual = Number(sp.amount), cheio = sp.regular_amount != null ? Number(sp.regular_amount) : null;
  const emPromo = cheio != null && cheio > atual + 0.009;
  return { emPromo, precoAtual: atual, precoCheio: emPromo ? cheio : atual,
    descontoPct: emPromo ? Math.round((1 - atual / cheio) * 1000) / 10 : null,
    tipo: emPromo ? (sp.metadata?.promotion_type || sp.type || null) : null, fonte: 'sale_price' };
}

// Plano B quando /sale_price falha: o próprio anúncio (GET /items/:id) — mesmos sinais que
// GET /api/items/:id/promotion já usa: sale_price.type='promotion' ou original_price > price.
function classificarItem(item) {
  if (!item || item.price == null) return null;
  const sp = item.sale_price;
  if (sp && sp.type === 'promotion' && sp.amount != null) {
    const r = classificarSalePrice({ amount: sp.amount, regular_amount: sp.regular_amount || item.original_price, metadata: { promotion_type: sp.metadata?.promotion_type || 'promotion' } });
    if (r) return { ...r, fonte: 'item' };
  }
  const atual = Number(item.price), orig = item.original_price != null ? Number(item.original_price) : null;
  const emPromo = orig != null && orig > atual + 0.009;
  return { emPromo, precoAtual: atual, precoCheio: emPromo ? orig : atual,
    descontoPct: emPromo ? Math.round((1 - atual / orig) * 1000) / 10 : null, tipo: emPromo ? 'desconto' : null, fonte: 'item' };
}

// Transição entre o estado gravado e o novo. Sem estado anterior (1ª conferência) = só registra.
function transicao(anterior, novo) {
  if (!anterior || !novo) return null;
  if (anterior.em_promo && !novo.emPromo) return 'saiu';
  if (!anterior.em_promo && novo.emPromo) return 'entrou';
  return null;
}

const TIPOS = { LIGHTNING: 'Oferta relâmpago', DOD: 'Oferta do dia', PRICE_MATCHING: 'Preços competitivos', SMART: 'Campanha smart',
  SMART_CAMPAIGN: 'Campanha smart', SELLER_CAMPAIGN: 'Campanha do vendedor', MARKETPLACE_CAMPAIGN: 'Campanha do ML', DEAL: 'Oferta',
  PRE_NEGOTIATED: 'Pré-negociado', PIX_CAMPAIGN: 'Campanha Pix', BANK: 'Campanha Pix', VOLUME: 'Desconto por volume' };
const nomeTipo = (t) => (t ? TIPOS[String(t).toUpperCase()] || String(t) : null);
const BRL = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function textoSaiuPromo({ loja, titulo, itemId, permalink, precoAgora, precoPromo, descontoPct, unidades30 }) {
  const ritmo = Number(unidades30) > 0 ? `\n📈 vendia ~${(Number(unidades30) / 30).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}/dia` : '';
  return `🔴 <b>SAIU DA PROMOÇÃO</b> — ${esc(loja)}\n📦 ${esc(String(titulo || '').slice(0, 90))}\n`
    + `💲 Agora <b>${BRL(precoAgora)}</b> (preço cheio)${precoPromo != null ? ` · estava ${BRL(precoPromo)}${descontoPct ? ` (−${String(descontoPct).replace('.', ',')}%)` : ''}` : ''}`
    + `${ritmo}\n➡️ Recolocar em promoção ou ajustar o preço\n🆔 ${esc(itemId)}${permalink ? `\n🔗 ${permalink}` : ''}`;
}

// v193.4: aviso de ENTRADA (log na Tela Telegram), comparando com o preço desejado do dono.
function textoEntrouPromo({ loja, titulo, itemId, permalink, precoAgora, precoCheio, descontoPct, tipo, precoDesejado, semPromocao, unidades30 }) {
  let alvo = '';
  if (semPromocao) alvo = '\n⚠️ Este anúncio está marcado <b>SEM promoção</b> — conferir se era pra entrar';
  else if (precoDesejado != null) {
    const d = Math.round((precoAgora - precoDesejado) * 100) / 100;
    alvo = `\n🎯 Preço desejado ${BRL(precoDesejado)} → ${Math.abs(d) < 0.01 ? '✅ igual' : `⚠️ anúncio ${BRL(Math.abs(d))} ${d > 0 ? 'acima' : 'abaixo'}`}`;
  }
  const ritmo = Number(unidades30) > 0 ? ` · vendia ~${(Number(unidades30) / 30).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}/dia` : '';
  return `🟢 <b>ENTROU NA PROMOÇÃO</b> — ${esc(loja)}\n📦 ${esc(String(titulo || '').slice(0, 90))}\n`
    + `💲 Agora <b>${BRL(precoAgora)}</b>${descontoPct ? ` (−${String(descontoPct).replace('.', ',')}%)` : ''} · cheio ${BRL(precoCheio)}${nomeTipo(tipo) ? ` · ${esc(nomeTipo(tipo))}` : ''}${ritmo}`
    + `${alvo}\n🆔 ${esc(itemId)}${permalink ? `\n🔗 ${permalink}` : ''}`;
}

module.exports = { classificarSalePrice, classificarItem, transicao, textoSaiuPromo, textoEntrouPromo, nomeTipo };
