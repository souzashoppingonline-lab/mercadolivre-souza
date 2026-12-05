// Competência × Caixa (v197.25, pedido do usuário: "crie uma aba a mais dentro DRE — Resultado para
// competência de caixa"). Puro (sem DOM/banco): a página entrega os dados do mês e recebe o resumo.
//   Competência = lucro da DRE (vendas do mês − custos − despesas do mês).
//   Caixa       = entradas − saídas do Fluxo de Caixa com data no mês (dinheiro que entrou/saiu da conta).
// As saídas de caixa são agrupadas pela categoria do Fluxo de Caixa (texto livre) para explicar a diferença.
(function (root) {
  // Ordem importa: a 1ª regra que casar vence. Testa categoria + motivo (reason).
  const GRUPOS = [
    { id: 'marketplace', icone: '🛒', nome: 'Marketplace (fatura ML/Full/Ads, Flex)', re: /MERCADO\s*LIVRE|FULL|\bADS\b|FLEX|SHOPEE|TIKTOK|AMAZON/i,
      explica: 'Na DRE esses custos já entram como taxas, frete e anúncios no mês da venda; a fatura é paga depois.' },
    { id: 'estoque', icone: '📦', nome: 'Fornecedor / compra de estoque', re: /FORNECEDOR|COMPRA|MERCADORIA|ESTOQUE|ATACADO/i,
      explica: 'Sai inteiro do caixa na compra; na DRE só vira custo (CMV) quando o produto vende.' },
    { id: 'cartao', icone: '💳', nome: 'Fatura de cartão de crédito', re: /CART[AÃ]O|FATURA/i,
      explica: 'Paga compras feitas em meses anteriores (parceladas) — na DRE elas contaram no mês da compra.' },
    { id: 'imposto', icone: '🏛️', nome: 'Impostos (DAS)', re: /IMPOSTO|\bDAS\b|SIMPLES|DARF|ICMS/i,
      explica: 'O DAS pago agora é o do mês anterior; na DRE o imposto conta no mês da venda.' },
    { id: 'pessoal', icone: '👤', nome: 'Pessoal / retirada', re: /PESSOAL|PR[OÓ].?LABORE|RETIRADA|PENS[AÃ]O/i,
      explica: 'Retirada dos sócios — tira dinheiro do caixa, mas não é despesa da empresa na DRE.' },
    { id: 'investimento', icone: '🏗️', nome: 'Bens / investimento', re: /BENS|EQUIPAMENTO|VE[IÍ]CULO|CARRO|M[AÁ]QUINA|INVESTIMENTO|EMPR[EÉ]STIMO|FINANCIAMENTO/i,
      explica: 'Compra de bem ou parcela de empréstimo — sai do caixa, não é despesa do mês na DRE.' },
    { id: 'despesa', icone: '🏢', nome: 'Despesas da operação', re: /.*/,
      explica: 'Folha, aluguel, contador, contas… — normalmente batem com Despesas & DRE (mudando só o mês do pagamento).' },
  ];

  // A CATEGORIA manda; o motivo (reason) só decide quando a categoria é genérica ("Geral", vazia, folha…).
  function classificar(categoria, motivo) {
    const porCat = GRUPOS.find((g) => g.re.test(String(categoria || '')));
    if (porCat && porCat.id !== 'despesa') return porCat;
    return GRUPOS.find((g) => g.re.test(String(motivo || '')));
  }

  const n = (v) => Number(v) || 0;
  const noMes = (d, m, y) => { const s = String(d || '').slice(0, 7); return s === `${y}-${String(m).padStart(2, '0')}`; };

  // dre: { rec, custoVar, cmv, desp }  (mesma fórmula da tela, vinda de salesAgg/expMonth)
  // caixa: linhas do cash_flow_entries · recebiveis: receivables · compras: compras_cmv
  function resumoMes({ m, y, dre, caixa = [], recebiveis = [], compras = [] }) {
    const lucro = n(dre.rec) - n(dre.custoVar) - n(dre.desp);
    const doMes = caixa.filter((e) => noMes(e.date, m, y));
    const entradas = doMes.filter((e) => e.type !== 'expense').reduce((s, e) => s + n(e.value), 0);
    const saidasLinhas = doMes.filter((e) => e.type === 'expense');
    const saidas = saidasLinhas.reduce((s, e) => s + n(e.value), 0);
    const saldo = entradas - saidas;
    const porGrupo = {};
    saidasLinhas.forEach((e) => {
      const g = classificar(e.category, e.reason);
      const x = porGrupo[g.id] || (porGrupo[g.id] = { ...g, re: undefined, total: 0, n: 0, cats: {} });
      x.total += n(e.value); x.n++;
      const c = (e.category || 'Sem categoria').trim(); x.cats[c] = (x.cats[c] || 0) + n(e.value);
    });
    const grupos = GRUPOS.map((g) => porGrupo[g.id]).filter(Boolean).sort((a, b) => b.total - a.total);
    const recMes = recebiveis.filter((r) => noMes(r.date, m, y));
    const aLiberar = recMes.filter((r) => !r.recebido).reduce((s, r) => s + n(r.value), 0);
    const liberado = recMes.filter((r) => r.recebido).reduce((s, r) => s + n(r.value), 0);
    const comprasMes = compras.filter((c) => noMes(c.data_compra, m, y)).reduce((s, c) => s + n(c.valor_total), 0);
    return {
      m, y, lucro, rec: n(dre.rec), custos: n(dre.custoVar) + n(dre.desp), cmv: n(dre.cmv),
      entradas, saidas, saldo, diferenca: lucro - saldo,
      nCaixa: doMes.length, grupos, aLiberar, liberado, comprasMes,
      estoqueFormado: comprasMes - n(dre.cmv),   // >0: comprou mais do que vendeu de custo (virou estoque)
      vendasNaoCaidas: n(dre.rec) - entradas,    // >0: vendeu mais do que entrou na conta
    };
  }

  // Frases "por que a diferença" — só as que têm valor relevante (≥ R$ 100).
  function explicacoes(r, BRL) {
    const L = [];
    if (Math.abs(r.vendasNaoCaidas) >= 100) L.push(r.vendasNaoCaidas > 0
      ? { cor: 'y', t: `📥 Vendeu ${BRL(r.rec)}, mas entraram ${BRL(r.entradas)} na conta`, s: `${BRL(r.vendasNaoCaidas)} de vendas ainda não caíram (liberação do marketplace leva dias)${r.aLiberar > 0 ? ` · ${BRL(r.aLiberar)} em recebíveis pendentes com data neste mês` : ''}.` }
      : { cor: 'g', t: `📥 Entrou mais na conta (${BRL(r.entradas)}) do que foi vendido no mês (${BRL(r.rec)})`, s: `${BRL(-r.vendasNaoCaidas)} vieram de vendas de meses anteriores liberadas agora.` });
    if (r.comprasMes > 0 && Math.abs(r.estoqueFormado) >= 100) L.push(r.estoqueFormado > 0
      ? { cor: 'y', t: `📦 Comprou ${BRL(r.comprasMes)} de mercadoria e vendeu ${BRL(r.cmv)} de custo (CMV)`, s: `${BRL(r.estoqueFormado)} viraram estoque — saem do caixa agora, entram na DRE quando venderem.` }
      : { cor: 'g', t: `📦 Vendeu ${BRL(r.cmv)} de custo e comprou só ${BRL(r.comprasMes)}`, s: `${BRL(-r.estoqueFormado)} de estoque antigo foram transformados em venda.` });
    const p = r.grupos.find((g) => g.id === 'pessoal'); if (p && p.total >= 100) L.push({ cor: 'r', t: `👤 ${BRL(p.total)} de saídas pessoais/retiradas`, s: 'Tiram dinheiro do caixa, mas não aparecem na DRE da empresa.' });
    const i = r.grupos.find((g) => g.id === 'investimento'); if (i && i.total >= 100) L.push({ cor: 'y', t: `🏗️ ${BRL(i.total)} em bens/investimentos/empréstimos`, s: 'Saem do caixa sem ser despesa do mês.' });
    const c = r.grupos.find((g) => g.id === 'cartao'); if (c && c.total >= 100) L.push({ cor: 'y', t: `💳 ${BRL(c.total)} de faturas de cartão`, s: 'Pagam compras de meses anteriores.' });
    return L;
  }

  // ── v197.28: caixa pelo EXTRATO BANCÁRIO (OFX) — o extrato é importado no último dia do mês (fechamento).
  // Usa o resumo mensal salvo (`GET /extrato-ofx/mensal`, conta 0 = todas): entradas/saídas já SEM
  // "entre contas" e "aplicação/resgate" (categorias `fora`), por categoria do OFX.
  const OFX_GRUPO = { fornecedores: 'estoque', cartao: 'cartao', impostos: 'imposto', pessoal: 'pessoal', emprestimo: 'investimento', frete: 'marketplace' };
  const OFX_FORA = new Set(['entre_contas', 'investimento']);
  const mesStr = (m, y) => `${y}-${String(m).padStart(2, '0')}`;

  // ofxMeses: linhas de /mensal · nomes: { id: {nome, ico} } (de /contas → categorias)
  function resumoExtrato({ m, y, dre, ofxMeses = [], nomes = {}, recebiveis = [], compras = [], fluxoSaldo = null }) {
    const lucro = n(dre.rec) - n(dre.custoVar) - n(dre.desp);
    const row = ofxMeses.find((x) => x.mes === mesStr(m, y));
    const base = resumoMes({ m, y, dre, recebiveis, compras });   // recebíveis/compras/CMV iguais à outra aba
    if (!row) return { ...base, fonte: 'extrato', temExtrato: false, lucro, fluxoSaldo };
    const cats = row.categorias || {}, nome = (id) => (nomes[id] && nomes[id].nome) || id, ico = (id) => (nomes[id] && nomes[id].ico) || '❔';
    const ent = (cats.entradas || []).filter((c) => !OFX_FORA.has(c.categoria)).map((c) => ({ id: c.categoria, nome: nome(c.categoria), ico: ico(c.categoria), total: n(c.total) })).sort((a, b) => b.total - a.total);
    const sai = (cats.saidas || []).filter((c) => !OFX_FORA.has(c.categoria));
    const fora = [...(cats.entradas || []), ...(cats.saidas || [])].filter((c) => OFX_FORA.has(c.categoria)).reduce((s, c) => s + n(c.total), 0);
    const porGrupo = {};
    sai.forEach((c) => {
      const g = GRUPOS.find((x) => x.id === (OFX_GRUPO[c.categoria] || 'despesa'));
      const x = porGrupo[g.id] || (porGrupo[g.id] = { ...g, re: undefined, total: 0, n: 0, cats: {} });
      x.total += n(c.total); x.n++; x.cats[`${ico(c.categoria)} ${nome(c.categoria)}`] = n(c.total);
    });
    const entradas = n(row.entradas), saidas = n(row.saidas), saldo = entradas - saidas;
    return {
      ...base, fonte: 'extrato', temExtrato: true, lucro, entradas, saidas, saldo, diferenca: lucro - saldo,
      nCaixa: n(row.lancamentos), grupos: GRUPOS.map((g) => porGrupo[g.id]).filter(Boolean).sort((a, b) => b.total - a.total),
      vendasNaoCaidas: n(dre.rec) - entradas, entradasCat: ent, foraTotal: fora,
      saldoInicial: row.saldo_inicial == null ? null : n(row.saldo_inicial), saldoFinal: row.saldo_final == null ? null : n(row.saldo_final),
      semCategoria: n(row.sem_categoria), fluxoSaldo, atualizadoEm: row.atualizado_em || null,
    };
  }

  const API = { classificar, resumoMes, explicacoes, resumoExtrato, GRUPOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CompetenciaCaixa = API;
})(typeof window !== 'undefined' ? window : globalThis);
