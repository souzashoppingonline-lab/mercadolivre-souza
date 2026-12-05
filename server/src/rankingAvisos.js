// Mensagens do Telegram pras mudanças FEITAS NO CARD do Rankeamento (entrou,
// mudou de estágio, pausou/retomou, marco, campanha/ADS, novo ciclo, anotação/
// intervenção, vínculo, preço da campanha, saiu). PURO (testado em
// test/rankingAvisos.test.js). Quem envia é routes/ranking.js via
// ranking.emit() — mesma linha do tempo do card + Telegram (tg_rankeamento).
// Pedido do usuário: "sempre que houver alguma mudança de rankeamento enviar
// pro Telegram".
const { faseLabel } = require('./rankingFases');

const BRL = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0);
const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const curto = (t, n) => { t = String(t || '').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const linkOf = mlId => `https://www.mercadolivre.com.br/anuncios/${String(mlId).replace('MLB', 'MLB-')}`;
const cab = (ico, titulo, ad) => [`${ico} <b>${titulo}</b>`, `📦 ${esc(curto(ad.title || ad.ml_id, 80))}`, `🏷️ <code>${esc(ad.ml_id)}</code>`];
const rodape = ad => `🔗 ${linkOf(ad.ml_id)}`;

const CAMPOS_ADS = {
  campanha_nome: ['📣 Campanha', v => esc(v || '—')],
  ads_investido: ['💸 Investido em ADS', v => (v == null ? '—' : BRL(v))],
  roas: ['📈 ROAS', v => (v == null ? '—' : String(Number(v)))],
  orcamento_diario: ['🗓️ Orçamento diário', v => (v == null ? '—' : BRL(v))],
  preco_anterior: ['🏷️ Preço anterior', v => (v == null ? '—' : BRL(v))],
  preco_atual: ['💲 Preço atual', v => (v == null ? '—' : BRL(v))],
};
const TIPOS_NOTA = { titulo: '🏷️ Título', keywords: '🔑 Palavras-chave', fotos: '📸 Fotos', descricao: '📝 Descrição', preco: '💲 Preço', ads: '📣 ADS', atributos: '🧩 Atributos', frete: '🚚 Frete', outro: '🔧 Outro' };

const igual = (a, b) => (a == null || a === '' ? null : String(a)) === (b == null || b === '' ? null : String(b))
  || (a != null && b != null && a !== '' && b !== '' && !isNaN(a) && !isNaN(b) && Number(a) === Number(b));

// v197.34 (pedido do usuário: "informa qual ciclo o anúncio está"): ciclo de campanha nas mensagens.
// Só Em rankeamento e Catálogo trabalham por ciclo (business-rules/rankeamento.md); nos outros estágios fica vazio.
// virou = esta venda bateu o marco → o ciclo vira sozinho (milestone → avancarCiclo).
function textoCiclo(fase, ciclo, virou = false) {
  if (fase !== 'rankeando' && fase !== 'catalogo') return '';
  const c = Number(ciclo) || 1;
  return virou ? ` · 🔄 Ciclo ${c} encerrado → agora <b>Ciclo ${c + 1}</b>` : ` · 🔄 <b>Ciclo ${c}</b>`;
}

// v197.36 (pedido do usuário: "campanha de ADS"): dados de ADS que o usuário preenche no card do ciclo
// (campanha_nome, orcamento_diario, roas — ranking_ads). Gasto REAL dos 7 dias depende da API de Product Ads
// (ainda em diagnóstico — scripts/diagPublicidade.js); por enquanto mostra o orçamento × 7 como teto.
function linhaAds(ad) {
  if (!ad || (ad.fase !== 'rankeando' && ad.fase !== 'catalogo')) return '';
  const nome = String(ad.campanha_nome || '').trim(), orc = Number(ad.orcamento_diario), roas = Number(ad.roas);
  if (!nome && !(orc > 0) && !(roas > 0)) return '\n📣 ADS: <i>nenhuma campanha cadastrada no card</i>';
  const p = [nome ? `campanha <b>${esc(nome)}</b>` : 'campanha sem nome'];
  if (orc > 0) p.push(`orçamento <b>${BRL(orc)}/dia</b> (até ${BRL(orc * 7)} em 7 dias)`);
  if (roas > 0) p.push(`ROAS ${String(roas).replace('.', ',')}`);
  return '\n📣 ADS: ' + p.join(' · ');
}

module.exports = { textoCiclo, linhaAds,
  // v177 (pedido do usuário: "tem muitos repetidos") — as mudanças de visitas de
  // UMA rodada do snapshot viram UMA mensagem (antes: 1 mensagem por anúncio).
  // lista: [{ ml_id, title, de, para, despencou }]; maior variação primeiro.
  // Devolve um array de mensagens (quebra em ~3800 caracteres, limite do Telegram).
  visitasResumo(lista, fase) {
    if (!lista || !lista.length) return [];
    const subiram = lista.filter(x => x.para > x.de).length, caíram = lista.length - subiram;
    const ord = [...lista].sort((a, b) => Math.abs(b.para - b.de) - Math.abs(a.para - a.de) || b.para - a.para);
    const cabeca = n => `👁️ <b>Visitas — ${lista.length} anúncio(s) em ${faseLabel(fase)}</b>${n ? ' <i>(continuação)</i>' : ''}\n`
      + `⬆️ ${subiram} subiram · ⬇️ ${caíram} caíram <i>(últ. dia)</i>\n`;
    const msgs = []; let atual = cabeca(0);
    for (const x of ord) {
      const d = x.para - x.de;
      const ico = d > 0 ? '⬆️' : x.despencou ? '⚠️' : '⬇️';
      const linha = `\n${ico} ${x.de} → <b>${x.para}</b> (${d > 0 ? '+' : ''}${d})${x.despencou ? ' <b>despencaram</b>' : ''} · ${esc(curto(x.title || x.ml_id, 80))}`;
      if ((atual + linha).length > 3800) { msgs.push(atual); atual = cabeca(1); }
      atual += linha;
    }
    msgs.push(atual);
    return msgs;
  },
  entrou(ad, { reativado = false } = {}) {
    return [...cab('➕', reativado ? 'Voltou pro Rankeamento' : 'Entrou no Rankeamento', ad),
      `📍 Estágio: <b>${faseLabel(ad.fase)}</b>`,
      ...(Number(ad.sales_count) ? [`🔢 ${ad.sales_count} venda(s) acumulada(s) — a contagem continua`] : []),
      `🎯 Marco a cada ${ad.milestone_every || 5} vendas`, rodape(ad)].join('\n');
  },
  fase(ad, de, para) {
    return [...cab('🔀', 'Mudou de estágio', ad), `${faseLabel(de)}  ➜  <b>${faseLabel(para)}</b>`,
      `🔢 ${Number(ad.sales_count) || 0} venda(s) acumulada(s) — o nº continua`, rodape(ad)].join('\n');
  },
  pausa(ad, ativo) {
    return [...cab(ativo ? '▶️' : '⏸️', ativo ? 'Acompanhamento retomado' : 'Acompanhamento pausado', ad),
      `📍 ${faseLabel(ad.fase)}`].join('\n');
  },
  marco(ad, de, para) {
    return [...cab('🎯', 'Marco alterado', ad), `a cada ${de} vendas  ➜  <b>a cada ${para} vendas</b>`].join('\n');
  },
  // ad: linha de ranking_ads já atualizada; antes: linha antes do PATCH;
  // novos: { campo: valor } só dos campos enviados. null se nada mudou de fato.
  ads(ad, antes, novos) {
    const L = Object.keys(CAMPOS_ADS).filter(k => Object.prototype.hasOwnProperty.call(novos, k) && !igual(antes[k], novos[k]))
      .map(k => `${CAMPOS_ADS[k][0]}: ${CAMPOS_ADS[k][1](antes[k])}  ➜  <b>${CAMPOS_ADS[k][1](novos[k])}</b>`);
    if (!L.length) return null;
    return [...cab('📣', 'Campanha / ADS atualizada', ad), `📍 ${faseLabel(ad.fase)} · 🔄 Ciclo ${ad.ciclo || 1}`, '', ...L].join('\n');
  },
  ciclo(ad, de, para) {
    return [...cab('🔄', `Novo ciclo (manual): Ciclo ${de} ➜ Ciclo ${para}`, ad),
      `🔢 ${Number(ad.sales_count) || 0} venda(s) acumulada(s)`, `📍 ${faseLabel(ad.fase)}`].join('\n');
  },
  nota(ad, texto, tipo) {
    return [...cab(tipo ? '🔧' : '📝', tipo ? `Intervenção: ${TIPOS_NOTA[tipo] || tipo}` : 'Anotação no card', ad),
      `📍 ${faseLabel(ad.fase)}`, '', `💬 <i>${esc(curto(texto, 400))}</i>`].join('\n');
  },
  link(ad, mlId, tipo, vinculou) {
    return [...cab('🔗', vinculou ? 'Anúncio vinculado ao card' : 'Anúncio desvinculado do card', ad),
      `${vinculou ? '➕' : '➖'} <code>${esc(mlId)}</code>${tipo ? ` (${esc(tipo)})` : ''}`,
      vinculou ? 'As vendas dele passam a contar neste card.' : 'As vendas dele deixam de contar neste card.'].join('\n');
  },
  precoManual(ad, de, para) {
    return [...cab('💲', 'Preço da campanha registrado', ad), `${de != null ? BRL(de) : '—'}  ➜  <b>${BRL(para)}</b>`].join('\n');
  },
  saiu(ad) {
    return [...cab('🗑️', 'Saiu do Rankeamento', ad), `📍 Estava em: ${faseLabel(ad.fase)}`,
      `🔢 Terminou com <b>${Number(ad.sales_count) || 0}</b> venda(s)`].join('\n');
  },
};
