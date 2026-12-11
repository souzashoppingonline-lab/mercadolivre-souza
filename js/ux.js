// UX — leis de usabilidade do front (regra do projeto desde 06/12/2026, ver .claude/frontend.md → "Leis de UX"):
//
// LEI DE POSTEL — "seja liberal no que aceita e rigoroso no que entrega": campo de valor/data aceita o jeito que a pessoa
// digita (1.234,56 · 1234.56 · R$ 10 · 10,5% · 05/12/2026 · 5/12/26 · 2026-12-05) e devolve SEMPRE o formato canônico.
//   UX.numero('R$ 1.234,56') → 1234.56   ·  UX.numero('abc') → null
//   UX.data('5/12/26')       → '2026-12-05' ·  UX.data('31/02/2026') → null
//
// LIMIAR DE DOHERTY — resposta < 400 ms mantém o usuário no fluxo. UX.aguardar(botao, promessa) dá retorno NA HORA
// (desabilita + afunda) e só mostra o "girando" (.ux-esperando) se passar de 400 ms — sem pisca-pisca em ação rápida.
//   await UX.aguardar(btn, DB.salvarAlgo(dados))   → devolve o resultado da promessa (ou lança o erro dela)
(function (root) {
  const DOHERTY_MS = 400;

  function numero(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    let s = String(v == null ? '' : v).trim().replace(/^r\$\s*/i, '').replace(/%$/, '').replace(/\s/g, '');
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }   // (123,45) = negativo (extrato/contábil)
    if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
    if (!/^[\d.,]+$/.test(s)) return null;
    const ultVirg = s.lastIndexOf(','), ultPonto = s.lastIndexOf('.');
    if (ultVirg >= 0 && ultPonto >= 0) {   // os dois: o último é o decimal
      s = ultVirg > ultPonto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (ultVirg >= 0) {
      s = (s.match(/,/g).length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (ultPonto >= 0 && (s.match(/\./g).length > 1 || /^\d{1,3}\.\d{3}$/.test(s))) {
      s = s.replace(/\./g, '');   // 1.234.567 ou 1.234 (milhar no padrão BR)
    }
    const n = Number(s);
    return Number.isFinite(n) ? (neg ? -n : n) : null;
  }

  function data(v) {
    const s = String(v == null ? '' : v).trim();
    let d, m, a, x;
    if ((x = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [, a, m, d] = x;
    else if ((x = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) [, d, m, a] = x;
    else return null;
    a = Number(a); m = Number(m); d = Number(d);
    if (a < 100) a += 2000;
    const dt = new Date(Date.UTC(a, m - 1, d));
    if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  async function aguardar(el, promessa, { ms = DOHERTY_MS } = {}) {
    if (!el) return promessa;
    el.disabled = true; el.setAttribute('aria-busy', 'true');
    const t = setTimeout(() => el.classList.add('ux-esperando'), ms);
    try { return await promessa; }
    finally { clearTimeout(t); el.classList.remove('ux-esperando'); el.disabled = false; el.removeAttribute('aria-busy'); }
  }

  // Padrão UX/UI 9.2 (docs/UX_UI_STANDARDS.md): número que sobe até o valor (~600 ms, ease-out) já formatado.
  // formato(v) devolve o texto; sem animação com prefers-reduced-motion (mostra direto).
  function contar(el, valor, { formato = (v) => String(Math.round(v)), de = 0, ms = 600 } = {}) {
    if (!el) return;
    const fim = Number(valor);
    const reduzir = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!Number.isFinite(fim) || reduzir || typeof requestAnimationFrame !== 'function') { el.textContent = Number.isFinite(fim) ? formato(fim) : formato(valor); return; }
    const t0 = performance.now(), ini = Number(de) || 0;
    const passo = (t) => {
      const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);   // ease-out cúbico
      el.textContent = formato(ini + (fim - ini) * e);
      if (p < 1) requestAnimationFrame(passo); else el.textContent = formato(fim);
    };
    requestAnimationFrame(passo);
  }

  // Padrão UX/UI 9.2: minigráfico SVG inline (sem biblioteca). valores = números (null = sem dado). → string SVG.
  function sparkline(valores, { cor = 'currentColor', w = 120, h = 32, titulo = '' } = {}) {
    const v = (valores || []).map((x) => (x == null ? null : Number(x)));
    const ok = v.filter((x) => Number.isFinite(x));
    if (ok.length < 2) return '';
    const min = Math.min(...ok), max = Math.max(...ok), amp = max - min || 1, pad = 3;
    const pts = v.map((x, i) => (Number.isFinite(x) ? [pad + (i * (w - 2 * pad)) / (v.length - 1), h - pad - ((x - min) / amp) * (h - 2 * pad)] : null)).filter(Boolean);
    const linha = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const area = `${linha} L${pts[pts.length - 1][0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z`;
    const id = 'sp' + Math.random().toString(36).slice(2, 8), u = pts[pts.length - 1];
    return `<svg class="ux-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${titulo || 'tendência'}">${titulo ? `<title>${titulo}</title>` : ''}`
      + `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cor}" stop-opacity=".28"/><stop offset="1" stop-color="${cor}" stop-opacity="0"/></linearGradient></defs>`
      + `<path d="${area}" fill="url(#${id})"/><path d="${linha}" fill="none" stroke="${cor}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`
      + `<circle cx="${u[0].toFixed(1)}" cy="${u[1].toFixed(1)}" r="2.4" fill="${cor}"/></svg>`;
  }

  root.UX = { numero, data, aguardar, contar, sparkline, DOHERTY_MS };
})(typeof window !== 'undefined' ? window : globalThis);
