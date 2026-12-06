// Seletor de INTERVALO de datas (v197.45, pedido do usuário: "datas com range") — reaproveitável em qualquer página.
// Um botão mostra "29/11/2026 → 05/12/2026"; ao clicar abre um painel com atalhos (Hoje, 7 dias, Mês atual…) e
// dois meses lado a lado: 1º clique = início, 2º clique = fim (passando o mouse já pinta o intervalo). Datas
// futuras ficam bloqueadas. Esc/clique fora fecha, Enter aplica (Jakob); abre com .ss-pop (regras do front).
//
//   const rd = RangeDatas.criar(botao, { de, ate, atalhos: [{ rotulo, chave }], aoAplicar({ de, ate, chave }) })
//   rd.definir(de, ate, rotulo?)  → atualiza o texto do botão sem abrir
// Datas sempre 'AAAA-MM-DD'. `chave` vem preenchida quando a escolha foi um atalho (a página decide o que fazer).
(function (root) {
  if (root.RangeDatas) return;
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const iso = (d) => d.toISOString().slice(0, 10);
  const hojeISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const br = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');
  const somaMes = (ano, mes, n) => { const d = new Date(Date.UTC(ano, mes + n, 1)); return [d.getUTCFullYear(), d.getUTCMonth()]; };
  const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000) + 1;

  function estilo() {
    if (document.getElementById('rd-estilo')) return;
    const st = document.createElement('style'); st.id = 'rd-estilo';
    st.textContent = `
.rd-btn { display:inline-flex; align-items:center; gap:8px; min-height:34px; padding:6px 14px; border-radius:999px; border:1px solid rgba(255,255,255,.1); background:rgba(255,255,255,.05);
  color:var(--text-main,#e6edf3); font-size:13px; font-weight:700; cursor:pointer; transition:background .15s, border-color .15s, transform .3s cubic-bezier(.34,1.56,.64,1); }
.rd-btn:hover { background:rgba(255,255,255,.1); border-color:rgba(255,255,255,.18); } .rd-btn:active { transform:scale(1.05,.92); transition-duration:.08s; }
.rd-btn .seta { opacity:.6; font-size:10px; } .rd-btn .n { color:var(--text-muted,#8b949e); font-weight:600; font-size:11.5px; }
/* Minimalist SaaS UI (pedido do usuário): superfície lisa, borda fina, muito respiro, 1 cor de destaque (#635bff), sem brilhos. */
.rd-pop { position:fixed; z-index:9500; display:flex; gap:0; border-radius:14px; border:1px solid rgba(255,255,255,.08); overflow:hidden;
  background:rgba(20,23,30,.96); -webkit-backdrop-filter:blur(14px); backdrop-filter:blur(14px);
  box-shadow:0 1px 0 rgba(255,255,255,.04) inset, 0 18px 48px rgba(0,0,0,.5); transform-origin:top left; color:var(--text-main,#e6edf3); font-size:13px; }
.rd-atalhos { display:flex; flex-direction:column; gap:1px; padding:14px 10px; border-right:1px solid rgba(255,255,255,.06); min-width:156px; }
.rd-atalhos button { text-align:left; background:none; border:none; color:rgba(255,255,255,.66); padding:8px 12px; border-radius:8px; cursor:pointer; font-size:13px; font-weight:500; min-height:36px; transition:background .15s, color .15s; }
.rd-atalhos button:hover { background:rgba(255,255,255,.07); color:#fff; } .rd-atalhos button.on { background:rgba(99,91,255,.16); color:#c7c4ff; font-weight:600; }
.rd-corpo { padding:18px 20px 14px; } .rd-meses { display:flex; gap:28px; }
.rd-mes h4 { margin:0 0 10px; text-align:center; font-size:13px; font-weight:600; letter-spacing:.2px; text-transform:capitalize; color:#fff; }
.rd-nav { display:flex; justify-content:space-between; align-items:center; margin-bottom:-26px; position:relative; z-index:1; pointer-events:none; }
.rd-nav button { pointer-events:auto; width:30px; height:30px; border-radius:8px; border:none; background:none; color:rgba(255,255,255,.7); cursor:pointer; font-size:16px; }
.rd-nav button:hover { background:rgba(255,255,255,.07); color:#fff; } .rd-nav button:disabled { opacity:.25; cursor:default; }
.rd-grade { display:grid; grid-template-columns:repeat(7, 36px); row-gap:2px; }
.rd-grade .sem { font-size:10.5px; color:rgba(255,255,255,.4); text-align:center; padding:4px 0 6px; font-weight:500; }
.rd-d { height:34px; display:flex; align-items:center; justify-content:center; font-size:12.5px; font-weight:500; cursor:pointer; position:relative; border-radius:0; color:rgba(255,255,255,.85); background:none; border:none; transition:background .12s; }
.rd-d:hover:not(.off) { background:rgba(255,255,255,.08); border-radius:10px; }
.rd-d.off { color:rgba(255,255,255,.2); cursor:default; } .rd-d.hoje::after { content:''; position:absolute; bottom:4px; left:50%; width:4px; height:4px; margin-left:-2px; border-radius:50%; background:#8b85ff; }
.rd-d.meio { background:rgba(99,91,255,.14); color:#fff; } .rd-d.ini, .rd-d.fim { background:#635bff !important; color:#fff; font-weight:800; border-radius:10px; }
.rd-d.ini::after, .rd-d.fim::after { background:#fff; }
.rd-d.ini.meio-d { border-radius:10px 0 0 10px; } .rd-d.fim.meio-e { border-radius:0 10px 10px 0; }
.rd-rod { display:flex; align-items:center; gap:8px; margin-top:14px; padding-top:12px; border-top:1px solid rgba(255,255,255,.06); }
.rd-rod .txt { flex:1; font-size:12px; color:var(--text-muted,#8b949e); } .rd-rod .txt b { color:#fff; }
.rd-rod button { min-height:34px; padding:6px 16px; border-radius:8px; border:1px solid rgba(255,255,255,.1); background:none; color:rgba(255,255,255,.8); font-weight:600; cursor:pointer; }
.rd-rod button.prim { background:#635bff; border-color:#635bff; color:#fff; } .rd-rod button:disabled { opacity:.4; cursor:default; box-shadow:none; }
@media (max-width:760px) { .rd-pop { flex-direction:column; left:8px !important; right:8px; max-height:86vh; overflow:auto; } .rd-atalhos { flex-direction:row; flex-wrap:wrap; border-right:none; border-bottom:1px solid rgba(255,255,255,.07); } .rd-meses .rd-mes + .rd-mes { display:none; } }`;
    document.head.appendChild(st);
  }

  function criar(botao, op = {}) {
    estilo();
    const atalhos = op.atalhos || [];
    let de = op.de || null, ate = op.ate || null, rotulo = op.rotulo || '';
    let pop = null, selIni = null, selFim = null, hover = null, vista = null, chaveSel = null;
    botao.classList.add('rd-btn'); botao.type = 'button';
    const pintarBotao = () => {
      botao.innerHTML = `<i class="fas fa-calendar-days"></i> ${de ? `${br(de)} → ${br(ate)}` : 'Escolher período'}${de ? ` <span class="n">${rotulo || diasEntre(de, ate) + ' dias'}</span>` : ''} <i class="fas fa-chevron-down seta"></i>`;
    };
    pintarBotao();

    function fechar() { if (!pop) return; const p = pop; pop = null; document.removeEventListener('mousedown', fora, true); document.removeEventListener('keydown', teclas, true);
      if (root.Motion) root.Motion.aplicar(p, 'ss-sai').then(() => p.remove()); else p.remove(); }
    const fora = (e) => { if (pop && !pop.contains(e.target) && !botao.contains(e.target)) fechar(); };
    const teclas = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fechar(); } if (e.key === 'Enter' && selIni) { e.preventDefault(); aplicar(); } };
    function aplicar(chave = null) {
      if (!selIni) return;
      const a = selIni, b = selFim || selIni;
      de = a <= b ? a : b; ate = a <= b ? b : a;
      rotulo = chave ? (atalhos.find((x) => x.chave === chave) || {}).rotulo || '' : '';
      pintarBotao(); fechar();
      op.aoAplicar && op.aoAplicar({ de, ate, chave });
    }
    function mes(ano, m) {
      const hoje = hojeISO(), ini = new Date(Date.UTC(ano, m, 1)), offset = (ini.getUTCDay() + 6) % 7, total = new Date(Date.UTC(ano, m + 1, 0)).getUTCDate();
      const fim = selFim || (selIni && hover ? hover : null), [lo, hi] = selIni && fim ? (selIni <= fim ? [selIni, fim] : [fim, selIni]) : [selIni, selIni];
      let h = `<div class="rd-mes"><h4>${MESES[m]} ${ano}</h4><div class="rd-grade">${['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((x) => `<div class="sem">${x}</div>`).join('')}`;
      for (let i = 0; i < offset; i++) h += '<div></div>';
      for (let d = 1; d <= total; d++) {
        const s = iso(new Date(Date.UTC(ano, m, d))), off = s > hoje, cls = ['rd-d'];
        if (off) cls.push('off'); if (s === hoje) cls.push('hoje');
        if (lo && s === lo) cls.push('ini'); if (hi && s === hi) cls.push('fim');
        if (lo && hi && s > lo && s < hi) cls.push('meio');
        if (lo && hi && lo !== hi) { if (s === lo) cls.push('meio-d'); if (s === hi) cls.push('meio-e'); }
        h += `<button type="button" class="${cls.join(' ')}" data-d="${s}" ${off ? 'disabled' : ''}>${d}</button>`;
      }
      return h + '</div></div>';
    }
    function desenhar() {
      const [a1, m1] = somaMes(vista[0], vista[1], -1), hoje = hojeISO();
      const podeAvancar = `${vista[0]}-${String(vista[1] + 1).padStart(2, '0')}` < hoje.slice(0, 7);
      const fimV = selFim || hover, n = selIni ? diasEntre(...(fimV ? (selIni <= fimV ? [selIni, fimV] : [fimV, selIni]) : [selIni, selIni])) : 0;   // passando o mouse já mostra o intervalo
      pop.innerHTML = `<div class="rd-atalhos">${atalhos.map((x) => `<button type="button" data-k="${x.chave}" class="${chaveSel === x.chave ? 'on' : ''}">${x.rotulo}</button>`).join('')}</div>
        <div class="rd-corpo"><div class="rd-nav"><button type="button" data-nav="-1" aria-label="Mês anterior">‹</button><button type="button" data-nav="1" aria-label="Próximo mês" ${podeAvancar ? '' : 'disabled'}>›</button></div>
          <div class="rd-meses">${mes(a1, m1)}${mes(vista[0], vista[1])}</div>
          <div class="rd-rod"><div class="txt">${selIni ? `<b>${br(fimV && fimV < selIni ? fimV : selIni)}</b> → <b>${fimV ? br(fimV < selIni ? selIni : fimV) : '…'}</b> · ${n} dia(s)` : 'Clique no dia inicial e depois no final'}</div>
            <button type="button" data-a="cancelar">Cancelar</button><button type="button" class="prim" data-a="aplicar" ${selIni ? '' : 'disabled'}>Aplicar</button></div></div>`;
    }
    function abrir() {
      if (pop) return fechar();
      selIni = de; selFim = ate; hover = null; chaveSel = null;
      const base = ate || hojeISO(); vista = [Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1];
      pop = document.createElement('div'); pop.className = 'rd-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Escolher período');
      document.body.appendChild(pop); desenhar();
      const r = botao.getBoundingClientRect(), w = pop.offsetWidth;
      pop.style.top = Math.min(r.bottom + 8, window.innerHeight - pop.offsetHeight - 8) + 'px';
      pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
      if (root.Motion) root.Motion.aplicar(pop, 'ss-pop');
      pop.addEventListener('click', (e) => {
        const d = e.target.closest('.rd-d'), k = e.target.closest('[data-k]'), nv = e.target.closest('[data-nav]'), ac = e.target.closest('[data-a]');
        if (d && !d.disabled) { const s = d.dataset.d; chaveSel = null; if (!selIni || selFim) { selIni = s; selFim = null; } else { selFim = s; } desenhar(); }
        else if (k) { const x = atalhos.find((a) => a.chave === k.dataset.k); if (x) { const p = x.datas ? x.datas() : null; if (p) { selIni = p[0]; selFim = p[1]; } chaveSel = x.chave; aplicar(x.chave); } }
        else if (nv && !nv.disabled) { vista = somaMes(vista[0], vista[1], Number(nv.dataset.nav)); desenhar(); }
        else if (ac) ac.dataset.a === 'aplicar' ? aplicar() : fechar();
      });
      pop.addEventListener('mouseover', (e) => { const d = e.target.closest('.rd-d'); if (d && selIni && !selFim && d.dataset.d !== hover) { hover = d.dataset.d; desenhar(); } });
      setTimeout(() => { document.addEventListener('mousedown', fora, true); document.addEventListener('keydown', teclas, true); }, 0);
    }
    botao.addEventListener('click', abrir);
    return { definir(a, b, rot = '') { de = a; ate = b; rotulo = rot; pintarBotao(); }, fechar };
  }
  root.RangeDatas = { criar };
})(typeof window !== 'undefined' ? window : globalThis);
