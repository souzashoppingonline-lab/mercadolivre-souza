// Leitor do "Extrato do Simples Nacional" (PGDAS-D) — Análise Tributária (v166).
// Funções PURAS (testadas em server/test/pgdas.test.js); o PDF é aberto no navegador com pdf.js
// (carregado só quando alguém envia um arquivo) e NÃO sai do computador: ao servidor vão só os números.
// Layout conferido com um extrato real (PGDAS-D 2018, versão 2.2.32). Doc: .claude/analise-tributaria.md.
(function () {
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const DIN = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g;
  const num = (s) => Number(String(s).replace(/\./g, '').replace(',', '.'));
  const dinheiros = (t) => (t.match(DIN) || []).map(num);
  const r2 = (n) => Math.round(n * 100) / 100;

  // Pedaços soltos do pdf.js → linhas de cima para baixo (mesma altura = mesma linha).
  function montarLinhas(itens) {
    const linhas = [];
    for (const it of itens) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5];
      let l = linhas.find((k) => Math.abs(k.y - y) <= 2);
      if (!l) linhas.push(l = { y, p: [] });
      l.p.push({ x, s: it.str.trim() });
    }
    return linhas.sort((a, b) => b.y - a.y).map((l) => l.p.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ')).join('\n');
  }
  // Trecho entre dois marcadores ('' se o primeiro não existe; até o fim se faltar o segundo).
  function trecho(t, ini, fim) {
    const a = t.search(ini); if (a < 0) return '';
    const resto = t.slice(a), pula = resto.match(ini)[0].length;
    const b = fim ? resto.slice(pula).search(fim) : -1;
    return b < 0 ? resto.slice(pula) : resto.slice(pula, pula + b);
  }
  const mesMenos = (mes, n) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7); };

  // Texto do extrato → { cnpj_base, nome, periodo, rbt12, receita, das, pis_cofins, receitas, avisos } ou { erro }.
  function parse(texto) {
    const t = String(texto || '').replace(/[ \t\u00a0]+/g, ' ');
    if (!/PGDAS-D/i.test(t) || !/Extrato do Simples Nacional/i.test(t)) return { erro: 'Este PDF não é o “Extrato do Simples Nacional” (PGDAS-D). Baixe o Extrato no Portal do Simples ou digite os valores à mão.' };
    const cnpj = (t.match(/CNPJ B[áa]sico:\s*(\d{2}\.?\d{3}\.?\d{3})/i) || [])[1];
    const pa = t.match(/\(PA\):\s*(\d{2})\/(\d{4})/);
    if (!cnpj || !pa) return { erro: 'Não achei o CNPJ ou o mês de apuração neste PDF. Digite os valores à mão.' };
    const periodo = `${pa[2]}-${pa[1]}`, avisos = [];
    // Cada linha do quadro 2.1 tem 3 valores: mercado interno, externo e total.
    const receita = dinheiros(trecho(t, /\(RPA\)/i, /doze meses anteriores/i))[2] ?? null;
    const doze = dinheiros(trecho(t, /doze meses anteriores ao PA/i, /ano-calend[áa]rio corrente/i));
    const rbt12 = doze[5] ?? doze[2] ?? null;             // empresa com menos de 12 meses: vale o proporcionalizado (RBT12p)
    const receitas = {};
    for (const m of trecho(t, /2\.2\.1\)/, /\n\s*2\.3\)/).matchAll(/(\d{2})\/(\d{4})\s+(-?\d{1,3}(?:\.\d{3})*,\d{2})/g)) {
      const k = `${m[2]}-${m[1]}`; receitas[k] = r2((receitas[k] || 0) + num(m[3]));     // interno + externo
    }
    // Quadro 4: IRPJ, CSLL, COFINS, PIS, INSS, ICMS, IPI, ISS, Total
    const trib = dinheiros(trecho(trecho(t, /4\)\s*Total Geral da Empresa/i, /\n\s*5\)/), /Total do D[ée]bito Exig[íi]vel/i));
    const das = trib[8] ?? null, pisCofins = trib.length >= 9 ? r2(trib[2] + trib[3]) : null;
    if (trib.length >= 9 && Math.abs(trib.slice(0, 8).reduce((a, b) => a + b, 0) - das) > 0.05) avisos.push('A soma dos tributos não bate com o total do DAS — confira.');
    const ant = Array.from({ length: 12 }, (_, i) => receitas[mesMenos(periodo, i + 1)]);
    if (rbt12 != null && doze.length < 6 && ant.every((v) => v != null) && Math.abs(ant.reduce((a, b) => a + b, 0) - rbt12) > 0.05) avisos.push('A soma dos 12 meses anteriores não bate com o RBT12 — confira.');
    const faltou = [['RBT12', rbt12], ['receita do mês', receita], ['valor do DAS', das]].filter(([, v]) => v == null).map(([n]) => n);
    if (faltou.length) avisos.push(`Não consegui ler: ${faltou.join(', ')} — preencha à mão.`);
    const nome = ((t.match(/Nome Empresarial:\s*([^\n]+)/i) || [])[1] || '').trim();
    return { cnpj_base: cnpj.replace(/\D/g, ''), nome, periodo, rbt12, receita, das, pis_cofins: pisCofins, receitas, avisos };
  }

  let carregando = null;
  function pdfjs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!carregando) carregando = new Promise((ok, falha) => {
      const s = document.createElement('script'); s.src = PDFJS;
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER; ok(window.pdfjsLib); };
      s.onerror = () => { carregando = null; s.remove(); falha(new Error('Não consegui carregar o leitor de PDF. Confira a internet ou digite os valores à mão.')); };
      document.head.appendChild(s);
    });
    return carregando;
  }
  async function lerArquivo(file) {
    if (file.size > 5 * 1024 * 1024) return { erro: 'Arquivo grande demais para um extrato (máximo 5 MB).' };
    const lib = await pdfjs();
    let doc;
    try { doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }   // sem eval: PDF é conteúdo externo
    catch (e) { return { erro: 'Não consegui abrir este PDF (arquivo com senha ou danificado).' }; }
    try {
      const pgs = [];
      for (let i = 1; i <= Math.min(doc.numPages, 20); i++) pgs.push(montarLinhas((await (await doc.getPage(i)).getTextContent()).items));
      return parse(pgs.join('\n'));
    } finally { doc.destroy(); }
  }

  const API = { parse, montarLinhas, lerArquivo };
  if (typeof window !== 'undefined') window.Pgdas = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();
