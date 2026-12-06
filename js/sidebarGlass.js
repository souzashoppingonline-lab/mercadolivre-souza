// Sidebar "vidro" (v197.42) — extras da sidebar de TODOS os layouts (ML, Amazon, Shopee, TikTok, Financeiro,
// Inteligência). O visual está em css/sidebar.css; aqui só o que precisa de JS:
//   • cartão do usuário logado (iniciais, nome, papel) — usa window.STAFF_USER (layout.js) ou /auth/staff/me
//   • busca no menu (filtra os itens enquanto digita; Ctrl+K ou "/" foca; Esc limpa; Enter abre o 1º achado)
//   • título (tooltip) em cada item — aparece com a sidebar recolhida
//   • lembra se a sidebar estava recolhida (localStorage sb_recolhida, só desktop)
// Carregado sozinho pelos layout*.js (não precisa de <script> na página). Não muda NAV_ITEMS nem permissões.
(function () {
  if (window.SidebarGlass) return;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const PAPEL = { admin: 'Administrador', embalagem: 'Embalagem', 'shopee-demo': 'Demonstração Shopee', 'tiktok-demo': 'Demonstração TikTok' };
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* sem storage: só não lembra */ } };

  async function usuario() {
    if (window.STAFF_USER !== undefined) return window.STAFF_USER;
    try { const r = await fetch('/auth/staff/me', { credentials: 'same-origin' }); return r.ok ? await r.json() : null; } catch (_) { return null; }
  }
  const iniciais = (n) => String(n || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';

  function filtrar(sb, q) {
    const t = norm(q.trim());
    let achou = 0;
    sb.querySelectorAll('.nav-section').forEach((sec) => {
      let n = 0;
      sec.querySelectorAll('.nav-item').forEach((a) => { const ok = !t || norm(a.textContent).includes(t); a.style.display = ok ? '' : 'none'; if (ok) n++; });
      sec.style.display = n ? '' : 'none'; achou += n;
    });
    const vazio = sb.querySelector('.sb-vazio'); if (vazio) vazio.style.display = achou ? 'none' : 'block';
  }

  async function enhance() {
    const sb = document.getElementById('sidebar');
    if (!sb || sb.dataset.glass) return;
    sb.dataset.glass = '1';
    const head = sb.querySelector('.sidebar-header');
    const tg = sb.querySelector('#sidebarToggle');
    if (tg) { tg.innerHTML = '<i class="fas fa-angles-left"></i>'; tg.title = 'Recolher / abrir menu'; tg.setAttribute('aria-label', 'Recolher ou abrir o menu'); }
    sb.querySelectorAll('.nav-item').forEach((a) => { if (!a.title) a.title = (a.querySelector('span') || a).textContent.trim(); });

    const extra = document.createElement('div');
    extra.className = 'sb-extra';
    extra.innerHTML = `<div class="sb-sep"></div>
      <label class="sb-busca" title="Buscar no menu (Ctrl+K)"><i class="fas fa-magnifying-glass"></i><input type="search" placeholder="Buscar…" aria-label="Buscar no menu" autocomplete="off"><kbd>Ctrl K</kbd></label>`;
    if (head) head.after(extra); else sb.prepend(extra);
    const nav = sb.querySelector('.sidebar-nav');
    if (nav) nav.insertAdjacentHTML('beforeend', '<div class="sb-vazio">Nada no menu com esse nome.</div>');

    const inp = extra.querySelector('input');
    inp.addEventListener('input', () => filtrar(sb, inp.value));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { inp.value = ''; filtrar(sb, ''); inp.blur(); }
      if (e.key === 'Enter') { const a = [...sb.querySelectorAll('.nav-item')].find((x) => x.style.display !== 'none'); if (a) a.click(); }
    });
    document.addEventListener('keydown', (e) => {
      const digitando = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') || (document.activeElement || {}).isContentEditable;
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !digitando)) {
        e.preventDefault();
        if (sb.classList.contains('collapsed')) { sb.classList.remove('collapsed'); lsSet('sb_recolhida', '0'); }
        inp.focus();
      }
    });

    // Lembra recolhida/aberta (desktop). O clique continua sendo tratado pelo layout; aqui só observa a classe.
    const desktop = () => !window.matchMedia('(max-width: 768px)').matches;
    if (desktop() && lsGet('sb_recolhida') === '1') sb.classList.add('collapsed');
    new MutationObserver(() => { if (desktop()) lsSet('sb_recolhida', sb.classList.contains('collapsed') ? '1' : '0'); })
      .observe(sb, { attributes: true, attributeFilter: ['class'] });

    const u = await usuario();
    if (u && u.username) {
      extra.insertAdjacentHTML('afterbegin', `<div class="sb-user" title="Logado como ${esc(u.username)}">
        <div class="sb-avatar">${esc(iniciais(u.username))}</div>
        <div style="min-width:0"><div class="nm">${esc(u.username)}</div><div class="rl"><i class="fas fa-circle"></i>${esc(PAPEL[u.role] || u.role || 'conectado')}</div></div>
      </div>`);
    }
  }

  // A sidebar é injetada pelos layouts depois do DOMContentLoaded (await de /auth/staff/me) → espera aparecer.
  function aguardar() {
    if (document.getElementById('sidebar')) return enhance();
    const obs = new MutationObserver(() => { if (document.getElementById('sidebar')) { obs.disconnect(); enhance(); } });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 15000);
  }
  window.SidebarGlass = { enhance };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', aguardar); else aguardar();
})();
