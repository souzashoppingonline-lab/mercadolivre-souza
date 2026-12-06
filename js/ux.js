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

  root.UX = { numero, data, aguardar, DOHERTY_MS };
})(typeof window !== 'undefined' ? window : globalThis);
