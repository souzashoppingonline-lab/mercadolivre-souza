// Fechamento Anual (v197.23, pedido do usuário) — DRE — Resultado → botões "📘 Fechamento anual PDF"
// e "📊 Fechamento anual Excel". Ano INTEIRO (12 meses + total), diferente dos exports do mês.
//   FechamentoAnual.montar({ ano, mes(m,y)→{rec,fees,frete,cmv,adsMl,adsEx,tax,desp,despPorCat{}} })
//   FechamentoAnual.htmlPdf(dados)  → HTML A4 colorido com gráficos SVG (a página abre e imprime/salva PDF)
//   FechamentoAnual.xlsx(dados, JSZip) → Blob .xlsx com abas Resumo / DRE Mensal / Despesas por Categoria /
//                                        Gráficos (3 gráficos NATIVOS do Excel: colunas+linha, margem, rosca)
// Puro (sem DOM/banco) — testado em node (server/test não; script de prévia) e no navegador.
(function (root) {
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const MESHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const BRL = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0);
  const BRLk = (n) => { n = Number(n) || 0; const a = Math.abs(n); return (n < 0 ? '-' : '') + 'R$ ' + (a >= 1e6 ? (a / 1e6).toFixed(1).replace('.', ',') + 'mi' : a >= 1000 ? Math.round(a / 1000) + 'k' : Math.round(a)); };
  const NUM = (n) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);
  const PCT = (n) => (Number(n) || 0).toFixed(1).replace('.', ',') + '%';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COR = { rec: '#10b981', op: '#f97316', desp: '#ec4899', luc: '#6366f1', mc: '#f59e0b', neg: '#ef4444' };
  const COMP = [['fees', 'Taxas marketplace', '#ef4444'], ['frete', 'Frete subsidiado', '#fb923c'], ['cmv', 'CMV (mercadoria)', '#f59e0b'],
    ['adsMl', 'Ads Mercado Livre', '#a78bfa'], ['adsEx', 'Ads externos', '#3b82f6'], ['tax', 'Impostos', '#22c55e'], ['desp', 'Despesas (fixas e operacionais)', '#ec4899']];

  // ── Dados do ano ────────────────────────────────────────────────────────────
  function montar({ ano, mes, empresa = '' }) {
    const meses = [];
    for (let m = 1; m <= 12; m++) {
      const k = mes(m, ano) || {};
      const v = { m, rec: +k.rec || 0, fees: +k.fees || 0, frete: +k.frete || 0, cmv: +k.cmv || 0, adsMl: +k.adsMl || 0, adsEx: +k.adsEx || 0, tax: +k.tax || 0, desp: +k.desp || 0, despPorCat: k.despPorCat || {} };
      v.custoOp = v.fees + v.frete + v.cmv + v.adsMl + v.adsEx + v.tax;
      v.mc = v.rec - v.custoOp; v.luc = v.mc - v.desp;
      v.margMc = v.rec ? v.mc / v.rec * 100 : 0; v.marg = v.rec ? v.luc / v.rec * 100 : 0;
      v.temDados = v.rec > 0 || v.desp > 0;
      meses.push(v);
    }
    const soma = (k) => meses.reduce((s, v) => s + v[k], 0);
    const t = {}; ['rec', 'fees', 'frete', 'cmv', 'adsMl', 'adsEx', 'tax', 'custoOp', 'mc', 'desp', 'luc'].forEach((k) => { t[k] = soma(k); });
    t.margMc = t.rec ? t.mc / t.rec * 100 : 0; t.marg = t.rec ? t.luc / t.rec * 100 : 0;
    const comDados = meses.filter((v) => v.temDados);
    t.mesesComDados = comDados.length;
    t.mediaRec = comDados.length ? t.rec / comDados.length : 0; t.mediaLuc = comDados.length ? t.luc / comDados.length : 0;
    const porLuc = comDados.slice().sort((a, b) => b.luc - a.luc);
    t.melhor = porLuc[0] || null; t.pior = porLuc[porLuc.length - 1] || null;
    const porRec = comDados.slice().sort((a, b) => b.rec - a.rec); t.maiorRec = porRec[0] || null;
    // despesas por categoria (ano e por mês)
    const cats = {};
    meses.forEach((v) => Object.entries(v.despPorCat).forEach(([c, val]) => { (cats[c] = cats[c] || { nome: c, meses: Array(12).fill(0), total: 0 }); cats[c].meses[v.m - 1] += +val || 0; cats[c].total += +val || 0; }));
    const categorias = Object.values(cats).sort((a, b) => b.total - a.total);
    const composicao = COMP.map(([k, nome, cor]) => ({ k, nome, cor, valor: t[k], pctRec: t.rec ? t[k] / t.rec * 100 : 0 })).filter((x) => x.valor > 0);
    const s1 = meses.slice(0, 6).reduce((s, v) => s + v.rec, 0), s2 = meses.slice(6).reduce((s, v) => s + v.rec, 0);
    return { ano, empresa, meses, total: t, categorias, composicao, semestres: { s1, s2 }, geradoEm: new Date() };
  }

  // Frases automáticas "o que os números dizem".
  function insights(d) {
    const t = d.total, L = [];
    if (!t.mesesComDados) return ['Sem lançamentos neste ano.'];
    L.push(`O ano soma <b>${BRL(t.rec)}</b> de receita em <b>${t.mesesComDados}</b> mês(es) com movimento — média de <b>${BRL(t.mediaRec)}</b> por mês.`);
    L.push(`Depois de todos os custos e despesas sobraram <b style="color:${t.luc >= 0 ? COR.rec : COR.neg}">${BRL(t.luc)}</b> de ${t.luc >= 0 ? 'lucro' : 'prejuízo'} — <b>${PCT(t.marg)}</b> da receita (margem líquida).`);
    L.push(`A margem de contribuição (receita − custos de venda) foi <b>${PCT(t.margMc)}</b>: de cada R$ 100 vendidos, R$ ${t.margMc.toFixed(0)} ficaram para pagar as despesas fixas e gerar lucro.`);
    if (t.melhor) L.push(`Melhor mês: <b>${MESES[t.melhor.m - 1]}</b> (${BRL(t.melhor.luc)} de resultado, ${PCT(t.melhor.marg)}). Pior mês: <b>${MESES[t.pior.m - 1]}</b> (${BRL(t.pior.luc)}, ${PCT(t.pior.marg)}).`);
    const maior = d.composicao.slice().sort((a, b) => b.valor - a.valor)[0];
    if (maior) L.push(`O maior peso nos custos é <b>${maior.nome}</b>: ${BRL(maior.valor)} (${PCT(maior.pctRec)} da receita).`);
    if (d.categorias[0]) L.push(`Entre as despesas, a categoria que mais pesa é <b>${esc(d.categorias[0].nome)}</b> com ${BRL(d.categorias[0].total)} no ano.`);
    const { s1, s2 } = d.semestres;
    if (s1 > 0 && s2 > 0) L.push(`2º semestre ${s2 >= s1 ? 'cresceu' : 'caiu'} <b>${PCT(Math.abs(s2 / s1 - 1) * 100)}</b> em receita frente ao 1º (${BRL(s1)} → ${BRL(s2)}).`);
    return L;
  }

  // ── Gráficos SVG (PDF) ─────────────────────────────────────────────────────
  function eixoY(max, min, h, top, x0, x1) {
    const passos = 4, out = []; const rng = (max - min) || 1;
    for (let i = 0; i <= passos; i++) {
      const v = min + rng * i / passos, y = top + h - (v - min) / rng * h;
      out.push(`<line x1="${x0}" x2="${x1}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e5e7eb" stroke-width="1"/><text x="${x0 - 6}" y="${(y + 3.5).toFixed(1)}" font-size="9.5" text-anchor="end" fill="#6b7280">${BRLk(v)}</text>`);
    }
    return out.join('');
  }
  function graficoColunas(d) {
    const W = 720, H = 225, L = 64, R = 12, T = 14, B = 30, h = H - T - B, w = W - L - R;
    const ms = d.meses, maxV = Math.max(1, ...ms.map((v) => Math.max(v.rec, v.custoOp + v.desp))), minV = Math.min(0, ...ms.map((v) => v.luc));
    const y = (v) => T + h - (v - minV) / ((maxV - minV) || 1) * h, gw = w / 12, bw = gw * 0.3;
    let s = eixoY(maxV, minV, h, T, L, W - R);
    ms.forEach((v, i) => {
      const x = L + i * gw + gw * 0.18;
      s += `<rect x="${x.toFixed(1)}" y="${y(v.rec).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y(0) - y(v.rec)).toFixed(1)}" rx="2" fill="${COR.rec}"/>`;
      const c = v.custoOp + v.desp;
      s += `<rect x="${(x + bw + 2).toFixed(1)}" y="${y(c).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, y(0) - y(c)).toFixed(1)}" rx="2" fill="${COR.op}"/>`;
      s += `<text x="${(L + i * gw + gw / 2).toFixed(1)}" y="${H - 12}" font-size="10" text-anchor="middle" fill="#374151" font-weight="700">${MESHORT[i]}</text>`;
    });
    const pts = ms.map((v, i) => `${(L + i * gw + gw / 2).toFixed(1)},${y(v.luc).toFixed(1)}`).join(' ');
    s += `<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#9ca3af" stroke-width="1"/>`;
    s += `<polyline points="${pts}" fill="none" stroke="${COR.luc}" stroke-width="2.5" stroke-linejoin="round"/>`;
    ms.forEach((v, i) => { s += `<circle cx="${(L + i * gw + gw / 2).toFixed(1)}" cy="${y(v.luc).toFixed(1)}" r="3.5" fill="${v.luc >= 0 ? COR.luc : COR.neg}" stroke="#fff" stroke-width="1.5"/>`; });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%">${s}</svg>`;
  }
  function graficoMargem(d) {
    const W = 720, H = 190, L = 44, R = 12, T = 14, B = 28, h = H - T - B, w = W - L - R, ms = d.meses;
    const vals = ms.flatMap((v) => [v.temDados ? v.margMc : null, v.temDados ? v.marg : null]).filter((x) => x != null);
    const max = Math.max(10, ...vals), min = Math.min(0, ...vals), rng = (max - min) || 1, gw = w / 12;
    const y = (v) => T + h - (v - min) / rng * h; let s = '';
    for (let i = 0; i <= 4; i++) { const v = min + rng * i / 4, yy = y(v); s += `<line x1="${L}" x2="${W - R}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="#e5e7eb"/><text x="${L - 6}" y="${(yy + 3.5).toFixed(1)}" font-size="9.5" text-anchor="end" fill="#6b7280">${Math.round(v)}%</text>`; }
    s += `<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#9ca3af"/>`;
    const linha = (key, cor) => { const p = ms.map((v, i) => v.temDados ? `${(L + i * gw + gw / 2).toFixed(1)},${y(v[key]).toFixed(1)}` : null).filter(Boolean); return p.length ? `<polyline points="${p.join(' ')}" fill="none" stroke="${cor}" stroke-width="2.5" stroke-linejoin="round"/>` + ms.map((v, i) => v.temDados ? `<circle cx="${(L + i * gw + gw / 2).toFixed(1)}" cy="${y(v[key]).toFixed(1)}" r="3" fill="${cor}"/><text x="${(L + i * gw + gw / 2).toFixed(1)}" y="${(y(v[key]) - 7).toFixed(1)}" font-size="8.5" text-anchor="middle" fill="${cor}" font-weight="700">${Math.round(v[key])}%</text>` : '').join('') : ''; };
    s += linha('margMc', COR.mc) + linha('marg', COR.luc);
    ms.forEach((v, i) => { s += `<text x="${(L + i * gw + gw / 2).toFixed(1)}" y="${H - 10}" font-size="10" text-anchor="middle" fill="#374151" font-weight="700">${MESHORT[i]}</text>`; });
    return `<svg viewBox="0 0 ${W} ${H}" width="100%">${s}</svg>`;
  }
  function graficoRosca(itens, total) {
    const R = 78, r = 48, cx = 95, cy = 95; let ang = -Math.PI / 2, s = '';
    const soma = itens.reduce((a, x) => a + x.valor, 0) || 1;
    itens.forEach((x) => {
      const fr = x.valor / soma, a2 = ang + fr * Math.PI * 2, large = fr > 0.5 ? 1 : 0;
      const p = (a, rr) => `${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`;
      if (fr >= 0.9999) s += `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${x.cor}" stroke-width="${R - r}"/>`;
      else s += `<path d="M${p(ang, R)} A${R},${R} 0 ${large} 1 ${p(a2, R)} L${p(a2, r)} A${r},${r} 0 ${large} 0 ${p(ang, r)} Z" fill="${x.cor}"/>`;
      ang = a2;
    });
    s += `<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="10" fill="#6b7280">total</text><text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="12.5" font-weight="800" fill="#111827">${BRLk(total)}</text>`;
    const leg = itens.map((x) => `<div class="lg"><span style="background:${x.cor}"></span>${esc(x.nome)}<b>${BRL(x.valor)}</b><i>${PCT(x.valor / soma * 100)}</i></div>`).join('');
    return `<div class="rosca"><svg viewBox="0 0 190 190" width="190" height="190">${s}</svg><div class="leg">${leg}</div></div>`;
  }
  function graficoCategorias(cats) {
    const top = cats.slice(0, 10), max = Math.max(1, ...top.map((c) => c.total));
    const cores = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#8b5cf6', '#14b8a6', '#f97316', '#84cc16'];
    return top.map((c, i) => `<div class="hb"><span class="n">${esc(c.nome)}</span><span class="b"><i style="width:${(c.total / max * 100).toFixed(1)}%;background:${cores[i % cores.length]}"></i></span><b>${BRL(c.total)}</b></div>`).join('') || '<div class="vazio">Sem despesas cadastradas no ano.</div>';
  }

  // ── PDF (HTML A4) ──────────────────────────────────────────────────────────
  function htmlPdf(d) {
    const t = d.total, ms = d.meses;
    const kpi = (rot, val, sub, cor) => `<div class="kpi" style="--c:${cor}"><div class="k">${rot}</div><div class="v">${val}</div><div class="s">${sub}</div></div>`;
    const cel = (v, opt = {}) => { if (!v && opt.vazio) return '<td class="z">—</td>'; return `<td class="${opt.cls || ''}" style="${opt.cor ? `color:${opt.cor}` : ''}">${opt.pct ? PCT(v) : NUM(v)}</td>`; };
    const linha = (rot, key, opt = {}) => `<tr class="${opt.tr || ''}"><th>${rot}</th>${ms.map((v) => v.temDados ? cel(opt.neg ? -v[key] : v[key], { pct: opt.pct, cor: opt.corFn ? opt.corFn(v[key]) : opt.cor }) : '<td class="z">—</td>').join('')}<td class="tot" style="${opt.corFn ? `color:${opt.corFn(t[key])}` : opt.cor ? `color:${opt.cor}` : ''}">${opt.pct ? PCT(t[key]) : NUM(opt.neg ? -t[key] : t[key])}</td></tr>`;
    const corLuc = (v) => v >= 0 ? '#047857' : '#b91c1c';
    const dreTabela = `<table class="dre"><thead><tr><th></th>${MESHORT.map((x) => `<th>${x}</th>`).join('')}<th>Total</th></tr></thead><tbody>
      ${linha('Receita bruta', 'rec', { tr: 'hl-rec' })}
      ${linha('Taxas marketplace', 'fees', { neg: true, cor: '#b91c1c' })}${linha('Frete subsidiado', 'frete', { neg: true, cor: '#b91c1c' })}
      ${linha('CMV', 'cmv', { neg: true, cor: '#b91c1c' })}${linha('Ads Mercado Livre', 'adsMl', { neg: true, cor: '#b91c1c' })}
      ${linha('Ads externos', 'adsEx', { neg: true, cor: '#b91c1c' })}${linha('Impostos', 'tax', { neg: true, cor: '#b91c1c' })}
      ${linha('= Margem de contribuição', 'mc', { tr: 'hl-mc', corFn: corLuc })}${linha('Margem contrib. %', 'margMc', { pct: true, tr: 'pct' })}
      ${linha('Despesas', 'desp', { neg: true, cor: '#be185d' })}
      ${linha('= Lucro líquido', 'luc', { tr: 'hl-luc', corFn: corLuc })}${linha('Margem líquida %', 'marg', { pct: true, tr: 'pct', corFn: corLuc })}
    </tbody></table>`;
    const catTabela = d.categorias.length ? `<table class="dre cat"><thead><tr><th>Categoria</th>${MESHORT.map((x) => `<th>${x}</th>`).join('')}<th>Total</th></tr></thead><tbody>
      ${d.categorias.map((c) => `<tr><th>${esc(c.nome)}</th>${c.meses.map((v) => v ? `<td>${NUM(v)}</td>` : '<td class="z">—</td>').join('')}<td class="tot">${NUM(c.total)}</td></tr>`).join('')}
      <tr class="hl-luc"><th>Total despesas</th>${ms.map((v) => v.desp ? `<td>${NUM(v.desp)}</td>` : '<td class="z">—</td>').join('')}<td class="tot">${NUM(t.desp)}</td></tr></tbody></table>` : '<div class="vazio">Sem despesas cadastradas no ano.</div>';
    const ger = d.geradoEm.toLocaleString('pt-BR');
    const rodape = (n) => `<div class="rod"><span>Fechamento Anual ${d.ano}${d.empresa ? ' · ' + esc(d.empresa) : ''}</span><span>gerado em ${ger} · página ${n} de 3</span></div>`;
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fechamento Anual ${d.ano}</title><style>
@page{size:A4;margin:0} @page land{size:A4 landscape;margin:0} *{box-sizing:border-box} body{margin:0;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#111827;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#eef1f6}
.pg{width:210mm;height:297mm;background:#fff;margin:0 auto 10px;position:relative;padding:0 0 18mm;overflow:hidden;page-break-after:always}
.pg.land{page:land;width:297mm;height:210mm}
.capa{background:linear-gradient(135deg,#0f172a 0%,#312e81 55%,#6d28d9 100%);color:#fff;padding:13mm 14mm 17mm;position:relative;overflow:hidden}
.capa:before{content:'';position:absolute;right:-25mm;top:-25mm;width:85mm;height:85mm;border-radius:50%;background:radial-gradient(circle,rgba(236,72,153,.55),transparent 70%)}
.capa:after{content:'';position:absolute;left:40%;bottom:-30mm;width:70mm;height:70mm;border-radius:50%;background:radial-gradient(circle,rgba(16,185,129,.35),transparent 70%)}
.capa .tag{display:inline-block;font-size:9pt;letter-spacing:2px;text-transform:uppercase;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);border-radius:20px;padding:1.2mm 4mm;position:relative;z-index:1}
.capa h1{margin:4mm 0 1mm;font-size:26pt;letter-spacing:-.5px;position:relative;z-index:1} .capa h1 b{color:#fbbf24}
.capa .sub{opacity:.85;font-size:10.5pt;position:relative;z-index:1}
.mini{background:linear-gradient(90deg,#0f172a,#312e81);color:#fff;padding:6mm 14mm;font-size:11pt;font-weight:700;display:flex;justify-content:space-between} .mini span{opacity:.75;font-weight:400}
.cx{padding:6mm 14mm 0}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:3.5mm;margin-top:-11mm;position:relative;z-index:2;padding:0 14mm}
.kpi{background:#fff;border-radius:3.5mm;padding:3.6mm 4mm;box-shadow:0 2mm 6mm rgba(15,23,42,.12);border-top:1.4mm solid var(--c)}
.kpi .k{font-size:7.8pt;text-transform:uppercase;letter-spacing:.6px;color:#6b7280;font-weight:700} .kpi .v{font-size:14pt;font-weight:900;margin-top:1mm;color:var(--c);white-space:nowrap} .kpi .s{font-size:8pt;color:#6b7280;margin-top:.6mm}
h2{font-size:12pt;margin:6mm 0 2.5mm;display:flex;align-items:center;gap:2.5mm;color:#1e1b4b} h2:before{content:'';width:1.6mm;height:5mm;border-radius:1mm;background:linear-gradient(#6366f1,#ec4899)}
.box{border:1px solid #e5e7eb;border-radius:3mm;padding:3mm 3.5mm;background:#fff} .leg-h{display:flex;gap:5mm;font-size:8.5pt;color:#374151;margin:0 0 1.5mm 2mm} .leg-h i{display:inline-block;width:3mm;height:3mm;border-radius:1mm;margin-right:1.2mm;vertical-align:-.3mm}
.exp{font-size:8.6pt;color:#4b5563;line-height:1.45;margin-top:1.6mm} .exp b{color:#111827}
.ins{list-style:none;margin:0;padding:0;display:grid;gap:1.4mm} .ins li{font-size:8.9pt;line-height:1.4;background:#f8fafc;border-left:1.2mm solid #6366f1;border-radius:1.5mm;padding:1.5mm 3mm}
.duas{display:grid;grid-template-columns:1.05fr 1fr;gap:4mm}
.rosca{display:flex;gap:3mm;align-items:center} .leg{flex:1;display:grid;gap:1.2mm} .lg{display:grid;grid-template-columns:3mm 1fr auto 11mm;gap:1.6mm;align-items:center;font-size:8pt} .lg span{width:3mm;height:3mm;border-radius:.8mm} .lg b{font-size:8pt} .lg i{font-style:normal;color:#6b7280;text-align:right}
.hb{display:grid;grid-template-columns:38mm 1fr 25mm;gap:2mm;align-items:center;font-size:8.3pt;margin:1.4mm 0} .hb .n{white-space:nowrap;overflow:hidden;text-overflow:ellipsis} .hb .b{height:3.2mm;background:#f1f5f9;border-radius:2mm;overflow:hidden} .hb .b i{display:block;height:100%;border-radius:2mm} .hb b{text-align:right}
table.dre{width:100%;border-collapse:collapse;font-size:7.2pt} table.dre th,table.dre td{padding:1.4mm 1mm;border-bottom:1px solid #eef0f4;text-align:right;white-space:nowrap}
table.dre thead th{background:#1e1b4b;color:#fff;font-weight:700;font-size:7.4pt} table.dre tbody th,table.dre thead th:first-child{text-align:left} table.dre tbody th{font-weight:600;color:#374151}
table.dre td.z{color:#cbd5e1} table.dre td.tot{font-weight:800;background:#f8fafc}
tr.hl-rec td,tr.hl-rec th{background:#ecfdf5;font-weight:800;color:#047857} tr.hl-mc td,tr.hl-mc th{background:#fffbeb;font-weight:800} tr.hl-luc td,tr.hl-luc th{background:#eef2ff;font-weight:900} tr.pct td,tr.pct th{font-style:italic;color:#6b7280}
table.cat tbody th{max-width:34mm;overflow:hidden;text-overflow:ellipsis}
.glos{display:grid;grid-template-columns:1fr 1fr;gap:2.5mm;font-size:8.4pt;line-height:1.4} .glos div{background:#f8fafc;border-radius:2mm;padding:2.2mm 3mm} .glos b{color:#312e81}
.vazio{color:#9ca3af;font-size:9pt;padding:3mm}
.rod{position:absolute;left:0;right:0;bottom:0;height:11mm;background:#0f172a;color:#cbd5e1;font-size:7.8pt;display:flex;align-items:center;justify-content:space-between;padding:0 14mm}
@media print{body{background:#fff}.pg{margin:0}}
</style></head><body>
<div class="pg">
  <div class="capa"><span class="tag">Fechamento anual</span><h1>Resultado de <b>${d.ano}</b></h1>
    <div class="sub">${d.empresa ? esc(d.empresa) + ' · ' : ''}Demonstração de Resultado (DRE) consolidada — janeiro a dezembro · ${t.mesesComDados} mês(es) com movimento</div></div>
  <div class="kpis">
    ${kpi('Receita bruta', BRL(t.rec), `média ${BRL(t.mediaRec)}/mês`, COR.rec)}
    ${kpi('Custos de venda', BRL(t.custoOp), `${PCT(t.rec ? t.custoOp / t.rec * 100 : 0)} da receita`, COR.op)}
    ${kpi('Margem de contribuição', BRL(t.mc), `${PCT(t.margMc)} da receita`, COR.mc)}
    ${kpi('Despesas', BRL(t.desp), `${PCT(t.rec ? t.desp / t.rec * 100 : 0)} da receita`, COR.desp)}
    ${kpi(t.luc >= 0 ? 'Lucro líquido' : 'Prejuízo', BRL(t.luc), `${PCT(t.marg)} de margem líquida`, t.luc >= 0 ? COR.luc : COR.neg)}
    ${kpi('Melhor mês', t.melhor ? MESES[t.melhor.m - 1] : '—', t.melhor ? `${BRL(t.melhor.luc)} · ${PCT(t.melhor.marg)}` : '', '#0ea5e9')}
  </div>
  <div class="cx">
    <h2>Receita, custos e lucro mês a mês</h2>
    <div class="box"><div class="leg-h"><span><i style="background:${COR.rec}"></i>Receita</span><span><i style="background:${COR.op}"></i>Custos + despesas</span><span><i style="background:${COR.luc}"></i>Lucro líquido (linha)</span></div>${graficoColunas(d)}
      <div class="exp">Cada par de barras é um mês: a <b>verde</b> é o que entrou (receita bruta) e a <b>laranja</b> é tudo o que saiu (custos de venda + despesas). A <b>linha roxa</b> é o que sobrou — acima do zero é lucro, abaixo (ponto vermelho) é prejuízo.</div></div>
    <h2>O que os números dizem</h2>
    <ul class="ins">${insights(d).map((x) => `<li>${x}</li>`).join('')}</ul>
  </div>${rodape(1)}
</div>
<div class="pg">
  <div class="mini">Fechamento Anual ${d.ano}<span>Margens, custos e despesas</span></div>
  <div class="cx">
    <h2>Margens mês a mês</h2>
    <div class="box"><div class="leg-h"><span><i style="background:${COR.mc}"></i>Margem de contribuição %</span><span><i style="background:${COR.luc}"></i>Margem líquida %</span></div>${graficoMargem(d)}
      <div class="exp"><b>Margem de contribuição</b> = quanto sobra da venda depois dos custos de vender (taxas, frete, mercadoria, anúncios e impostos). <b>Margem líquida</b> = quanto sobra depois também das despesas fixas e operacionais. A distância entre as duas linhas é o peso das despesas no mês.</div></div>
    <div class="duas">
      <div><h2>Para onde foi o dinheiro</h2><div class="box">${graficoRosca(d.composicao, d.composicao.reduce((s, x) => s + x.valor, 0))}
        <div class="exp">Soma de tudo o que saiu no ano, por tipo. O CMV é o custo das mercadorias vendidas.</div></div></div>
      <div><h2>Despesas por categoria</h2><div class="box">${graficoCategorias(d.categorias)}
        <div class="exp">As 10 categorias de despesa que mais pesaram no ano (lançadas em Despesas &amp; DRE).</div></div></div>
    </div>
    <h2>Como ler este relatório</h2>
    <div class="glos">
      <div><b>Receita bruta</b> — total vendido nos marketplaces (pedidos aprovados, sem cancelados).</div>
      <div><b>Custos de venda</b> — taxas do marketplace, frete pago pelo vendedor, CMV, anúncios e impostos.</div>
      <div><b>Margem de contribuição</b> — receita menos custos de venda: o que cada venda deixa pra pagar a empresa.</div>
      <div><b>Despesas</b> — gastos fixos e operacionais da empresa (salários, aluguel, sistemas, etc.).</div>
      <div><b>Lucro líquido</b> — margem de contribuição menos despesas. Negativo = prejuízo.</div>
      <div><b>Margem líquida %</b> — lucro ÷ receita. Mostra quanto de cada R$ 100 vendidos virou lucro.</div>
    </div>
  </div>${rodape(2)}
</div>
<div class="pg land" style="page-break-after:auto">
  <div class="mini">Fechamento Anual ${d.ano}<span>DRE completa mês a mês</span></div>
  <div class="cx">
    <h2>DRE — janeiro a dezembro de ${d.ano}</h2>${dreTabela}
    <div class="exp">Valores em R$ (reais). "—" = mês sem lançamento. Custos e despesas aparecem com sinal negativo.</div>
    <h2>Despesas por categoria — mês a mês</h2>${catTabela}
  </div>${rodape(3)}
</div>
<script>window.onload=function(){setTimeout(function(){window.print();},400);}<\/script>
</body></html>`;
  }

  // ── Excel (.xlsx com gráficos nativos) ─────────────────────────────────────
  const xe = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const col = (n) => { let s = ''; n++; while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
  // célula: v número | string; s = estilo; f = fórmula
  function celula(ref, c) {
    if (c == null) return '';
    if (typeof c !== 'object') c = { v: c };
    const s = c.s != null ? ` s="${c.s}"` : '';
    if (c.f) return `<c r="${ref}"${s}><f>${xe(c.f)}</f><v>${Number(c.v) || 0}</v></c>`;
    if (c.v === '' && !c.f) return `<c r="${ref}"${s}/>`; // vazia de verdade (gráfico mostra lacuna, não zero)
    if (typeof c.v === 'number') return `<c r="${ref}"${s}><v>${Number.isFinite(c.v) ? c.v : 0}</v></c>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xe(c.v)}</t></is></c>`;
  }
  function planilha(linhas, { larguras = [], drawing = false, congelar = null, paisagem = false, umaPagina = false } = {}) {
    const rows = linhas.map((cels, i) => cels ? `<row r="${i + 1}"${cels.h ? ` ht="${cels.h}" customHeight="1"` : ''}>${cels.map((c, j) => celula(col(j) + (i + 1), c)).join('')}</row>` : '').join('');
    const cols = larguras.length ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const view = congelar ? `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane xSplit="${congelar[0]}" ySplit="${congelar[1]}" topLeftCell="${col(congelar[0])}${congelar[1] + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>';
    const pr = paisagem ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '';
    const setup = paisagem ? `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="${umaPagina ? 1 : 0}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pr}${view}<sheetFormatPr defaultRowHeight="16"/>${cols}<sheetData>${rows}</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>${setup}${drawing ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  }
  // Estilos: 0 normal · 1 título · 2 cabeçalho · 3 moeda · 4 moeda total · 5 % · 6 rótulo negrito · 7 linha destaque (moeda) · 8 % negrito · 9 subtítulo cinza · 10 moeda vermelha · 11 linha destaque lucro (moeda) · 12 rótulo destaque · 13 rótulo lucro
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00;[Red]-&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts>
<fonts count="7"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF312E81"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF312E81"/><name val="Calibri"/></font></fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E1B4B"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2FF"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="6" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="6" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  const titulo = (txt) => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"/></a:pPr><a:r><a:rPr lang="pt-BR" sz="1300" b="1"><a:solidFill><a:srgbClr val="312E81"/></a:solidFill></a:rPr><a:t>${xe(txt)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  const NS_C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const eixos = (idCat, idVal, fmt) => `<c:catAx><c:axId val="${idCat}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:crossAx val="${idVal}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>
<c:valAx><c:axId val="${idVal}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E5E7EB"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${xe(fmt)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${idCat}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const fim = '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>';
  const DRE = "'DRE Mensal'";
  function chartColunas() {
    const ser = (i, row, cor) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${DRE}!$A$${row}</c:f></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/><c:cat><c:strRef><c:f>${DRE}!$B$4:$M$4</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${DRE}!$B$${row}:$M$${row}</c:f></c:numRef></c:val></c:ser>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace ${NS_C}><c:roundedCorners val="0"/><c:chart>${titulo('Receita, custos totais e lucro líquido por mês')}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>
<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser(0, 5, '10B981')}${ser(1, 17, 'F97316')}${ser(2, 15, '6366F1')}<c:gapWidth val="60"/><c:overlap val="-10"/><c:axId val="5001"/><c:axId val="5002"/></c:barChart>
${eixos(5001, 5002, '"R$" #,##0')}</c:plotArea>${fim}</c:chartSpace>`;
  }
  function chartMargens() {
    const ser = (i, row, cor) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${DRE}!$A$${row}</c:f></c:strRef></c:tx><c:spPr><a:ln w="31750" cap="rnd"><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr><a:solidFill><a:srgbClr val="${cor}"/></a:solidFill></c:spPr></c:marker><c:cat><c:strRef><c:f>${DRE}!$B$4:$M$4</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${DRE}!$B$${row}:$M$${row}</c:f></c:numRef></c:val><c:smooth val="0"/></c:ser>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace ${NS_C}><c:roundedCorners val="0"/><c:chart>${titulo('Margem de contribuição e margem líquida (%)')}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>
<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser(0, 13, 'F59E0B')}${ser(1, 16, '6366F1')}<c:marker val="1"/><c:axId val="6001"/><c:axId val="6002"/></c:lineChart>
${eixos(6001, 6002, '0%')}</c:plotArea>${fim}</c:chartSpace>`;
  }
  function chartRosca(comp, linhaIni) {
    const fimL = linhaIni + comp.length - 1;
    const dpts = comp.map((x, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${x.cor.replace('#', '').toUpperCase()}"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace ${NS_C}><c:roundedCorners val="0"/><c:chart>${titulo('Para onde foi o dinheiro no ano')}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>
<c:doughnutChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>Custos do ano</c:v></c:tx>${dpts}<c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="0"/></c:dLbls><c:cat><c:strRef><c:f>'Resumo'!$A$${linhaIni}:$A$${fimL}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>'Resumo'!$B$${linhaIni}:$B$${fimL}</c:f></c:numRef></c:val></c:ser><c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>
</c:plotArea><c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
  }
  const ancora = (id, c1, r1, c2, r2) => `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${c1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c2}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r2}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id + 1}" name="Gráfico ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${id}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;

  async function xlsx(d, JSZip) {
    const t = d.total, ms = d.meses, zip = new JSZip();
    const ger = d.geradoEm.toLocaleString('pt-BR');
    // ── Resumo
    const comp = d.composicao;
    const resumo = [
      [{ v: `Fechamento Anual ${d.ano}`, s: 1 }], [{ v: `${d.empresa ? d.empresa + ' · ' : ''}gerado em ${ger} · valores em R$`, s: 9 }], null,
      [{ v: 'Indicador', s: 2 }, { v: 'Valor', s: 2 }, { v: '% da receita', s: 2 }],
      [{ v: 'Receita bruta', s: 12 }, { v: t.rec, s: 7 }, { v: 1, s: 8 }],
      [{ v: 'Custos de venda', s: 6 }, { v: -t.custoOp, s: 10 }, { v: t.rec ? -t.custoOp / t.rec : 0, s: 5 }],
      [{ v: 'Margem de contribuição', s: 6 }, { v: t.mc, s: 4 }, { v: t.rec ? t.mc / t.rec : 0, s: 8 }],
      [{ v: 'Despesas', s: 6 }, { v: -t.desp, s: 10 }, { v: t.rec ? -t.desp / t.rec : 0, s: 5 }],
      [{ v: t.luc >= 0 ? 'Lucro líquido' : 'Prejuízo', s: 13 }, { v: t.luc, s: 11 }, { v: t.rec ? t.luc / t.rec : 0, s: 8 }],
      [{ v: 'Média de receita por mês', s: 6 }, { v: t.mediaRec, s: 3 }, null],
      [{ v: 'Média de lucro por mês', s: 6 }, { v: t.mediaLuc, s: 3 }, null],
      [{ v: 'Melhor mês (lucro)', s: 6 }, { v: t.melhor ? `${MESES[t.melhor.m - 1]} — ${BRL(t.melhor.luc)}` : '—' }, null],
      [{ v: 'Pior mês (lucro)', s: 6 }, { v: t.pior ? `${MESES[t.pior.m - 1]} — ${BRL(t.pior.luc)}` : '—' }, null],
      null,
      [{ v: 'Para onde foi o dinheiro', s: 2 }, { v: 'Valor', s: 2 }, { v: '% da receita', s: 2 }],
    ];
    const linhaComp = resumo.length + 1;
    comp.forEach((x) => resumo.push([{ v: x.nome, s: 6 }, { v: x.valor, s: 3 }, { v: x.pctRec / 100, s: 5 }]));
    resumo.push(null, [{ v: 'O que os números dizem', s: 2 }, { v: '', s: 2 }, { v: '', s: 2 }]);
    insights(d).forEach((s) => resumo.push([{ v: s.replace(/<[^>]+>/g, '') }]));
    // ── DRE Mensal (linha 4 = meses; 5.. dados)
    const L = (rot, key, sRot, sVal, opt = {}) => [{ v: rot, s: sRot }, ...ms.map((v) => (v.temDados ? { v: opt.pct ? (v.rec ? v[key] / 100 : 0) : (opt.neg ? -v[key] : v[key]), s: sVal } : { v: '', s: sVal })), opt.pct ? { v: t.rec ? t[key] / 100 : 0, s: 8 } : { f: `SUM(B${opt.row}:M${opt.row})`, v: opt.neg ? -t[key] : t[key], s: sVal === 7 || sVal === 11 ? sVal : 4 }];
    const dre = [
      [{ v: `DRE mensal — ${d.ano}`, s: 1 }], [{ v: 'Receita, custos, despesas e resultado de janeiro a dezembro · custos com sinal negativo', s: 9 }], null,
      [{ v: 'Linha', s: 2 }, ...MESHORT.map((m) => ({ v: m, s: 2 })), { v: 'Total', s: 2 }],
      L('Receita bruta', 'rec', 12, 7, { row: 5 }),
      L('Taxas marketplace', 'fees', 0, 10, { neg: true, row: 6 }), L('Frete subsidiado', 'frete', 0, 10, { neg: true, row: 7 }),
      L('CMV', 'cmv', 0, 10, { neg: true, row: 8 }), L('Ads Mercado Livre', 'adsMl', 0, 10, { neg: true, row: 9 }),
      L('Ads externos', 'adsEx', 0, 10, { neg: true, row: 10 }), L('Impostos', 'tax', 0, 10, { neg: true, row: 11 }),
      L('Margem de contribuição', 'mc', 6, 4, { row: 12 }), L('Margem de contribuição %', 'margMc', 6, 5, { pct: true }),
      L('Despesas', 'desp', 0, 10, { neg: true, row: 14 }),
      L('Lucro líquido', 'luc', 13, 11, { row: 15 }), L('Margem líquida %', 'marg', 6, 5, { pct: true }),
      [{ v: 'Custos totais (venda + despesas)', s: 6 }, ...ms.map((v) => (v.temDados ? { v: v.custoOp + v.desp, s: 3 } : { v: '', s: 3 })), { f: 'SUM(B17:M17)', v: t.custoOp + t.desp, s: 4 }],
    ];
    // ── Despesas por categoria
    const cat = [[{ v: `Despesas por categoria — ${d.ano}`, s: 1 }], [{ v: 'Lançamentos de Despesas & DRE somados por categoria e mês', s: 9 }], null,
      [{ v: 'Categoria', s: 2 }, ...MESHORT.map((m) => ({ v: m, s: 2 })), { v: 'Total', s: 2 }]];
    d.categorias.forEach((c, i) => { const r = 5 + i; cat.push([{ v: c.nome, s: 6 }, ...c.meses.map((v) => ({ v, s: 3 })), { f: `SUM(B${r}:M${r})`, v: c.total, s: 4 }]); });
    const rT = 5 + d.categorias.length;
    cat.push([{ v: 'Total despesas', s: 13 }, ...ms.map((v, i) => ({ f: d.categorias.length ? `SUM(${col(i + 1)}5:${col(i + 1)}${rT - 1})` : null, v: v.desp, s: 11 })).map((c) => c.f ? c : { v: c.v, s: 11 }), { f: d.categorias.length ? `SUM(N5:N${rT - 1})` : null, v: t.desp, s: 11 }].map((c) => (c && c.f === null ? { v: c.v, s: c.s } : c)));
    // ── Gráficos
    const graf = [[{ v: `Gráficos — Fechamento ${d.ano}`, s: 1 }], [{ v: 'Gráficos nativos do Excel, ligados às abas DRE Mensal e Resumo (mudou o valor lá, muda aqui).', s: 9 }]];
    const W = (n) => Array(n).fill(13);
    zip.file('xl/worksheets/sheet1.xml', planilha(resumo, { larguras: [36, 20, 14] }));
    zip.file('xl/worksheets/sheet2.xml', planilha(dre, { larguras: [32, ...W(12), 16], congelar: [1, 4], paisagem: true }));
    zip.file('xl/worksheets/sheet3.xml', planilha(cat, { larguras: [32, ...W(12), 16], congelar: [1, 4], paisagem: true }));
    zip.file('xl/worksheets/sheet4.xml', planilha(graf, { larguras: W(20), drawing: true, paisagem: true, umaPagina: true }));
    zip.file('xl/worksheets/_rels/sheet4.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`);
    zip.file('xl/drawings/drawing1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${ancora(1, 0, 3, 12, 25)}${ancora(2, 0, 26, 12, 46)}${ancora(3, 12, 3, 20, 25)}</xdr:wsDr>`);
    zip.file('xl/drawings/_rels/drawing1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1, 2, 3].map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${i}.xml"/>`).join('')}</Relationships>`);
    zip.file('xl/charts/chart1.xml', chartColunas());
    zip.file('xl/charts/chart2.xml', chartMargens());
    zip.file('xl/charts/chart3.xml', chartRosca(comp.length ? comp : [{ nome: '—', valor: 0, cor: '#cbd5e1' }], linhaComp));
    zip.file('xl/styles.xml', STYLES);
    const abas = ['Resumo', 'DRE Mensal', 'Despesas por Categoria', 'Gráficos'];
    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${abas.map((n, i) => `<sheet name="${xe(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((n, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${[1, 2, 3, 4].map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>${[1, 2, 3].map((i) => `<Override PartName="/xl/charts/chart${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')}</Types>`);
    return zip.generateAsync({ type: typeof Blob !== 'undefined' && typeof window !== 'undefined' ? 'blob' : 'nodebuffer', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
  }

  const API = { montar, insights, htmlPdf, xlsx, MESES };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.FechamentoAnual = API;
})(typeof window !== 'undefined' ? window : globalThis);
