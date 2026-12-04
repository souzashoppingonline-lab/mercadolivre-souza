// Veículos animados (desenhos próprios em SVG, sem logo de marca) — fonte única
// usada por pages/tela-telegram.html (venda nova por logística, v166) e
// pages/embalagem.html (passa na tela na hora da bipagem, v168).
//   Veiculos.RODA(cx, cy, r)      → roda (gira com a classe .roda)
//   Veiculos.svgMoto(textoBau)    → moto com baú (Flex)
//   Veiculos.SVG_PICAPE           → picape compacta branca, cabine simples, caixa
//                                   "MERCADO ENVIOS" na caçamba (estilo Montana 2017,
//                                   pedido do usuário — sem o símbolo da montadora)
//   Veiculos.SVG_CAMINHAO         → caminhão-baú amarelo "COLETA · MERCADO ENVIOS"
//                                   (coleta no local, v187 — sem logo de marca)
//   Veiculos.coleta(opts)         → cena da coleta (v187): caminhão amarelo entra, PARA
//                                   no meio, uma pessoa põe o pacote no baú e ele sai
//   Veiculos.passar(tipo, opts)   → atravessa a tela da esquerda pra direita
//                                   (tipo 'moto' | 'picape' | 'caminhao'); some sozinho no fim.
// Ver .claude/frontend.md (Tela Telegram) e .claude/embalagem.md.
(function () {
  const RODA = (cx, cy, r) => `<g class="roda"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#1f2937"/><circle cx="${cx}" cy="${cy}" r="${r * .45}" fill="#9ca3af"/><path d="M${cx} ${cy - r * .8} v${r * 1.6} M${cx - r * .8} ${cy} h${r * 1.6}" stroke="#4b5563" stroke-width="2.5"/></g>`;

  const svgMoto = (textoBau = '') => `<svg viewBox="0 0 220 140" aria-hidden="true"><ellipse cx="110" cy="134" rx="98" ry="5" fill="rgba(0,0,0,.35)"/>
  <g class="carro"><rect x="6" y="36" width="58" height="44" rx="6" fill="#f97316" stroke="#9a3412" stroke-width="3"/><path d="M6 50 h58" stroke="#9a3412" stroke-width="2" opacity=".6"/>
  ${textoBau ? `<text x="35" y="70" text-anchor="middle" font-size="13" font-weight="900" fill="#fff" font-family="Arial,sans-serif">${textoBau}</text>` : ''}
  <path d="M44 80 L66 84" stroke="#374151" stroke-width="5"/>
  <path d="M45 112 L90 82 L150 82 L175 112" stroke="#374151" stroke-width="6" fill="none" stroke-linejoin="round"/>
  <path d="M86 72 q22 -14 54 -6 l14 14 h-72z" fill="#dc2626" stroke="#7f1d1d" stroke-width="2"/>
  <rect x="68" y="64" width="42" height="9" rx="4" fill="#111827"/>
  <path d="M160 54 L175 112" stroke="#6b7280" stroke-width="6"/><path d="M150 52 h20" stroke="#111827" stroke-width="5" stroke-linecap="round"/>
  <circle cx="172" cy="64" r="5" fill="#fde68a"/>
  <path d="M104 66 L128 78 L130 100" stroke="#1e3a8a" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M98 64 q4 -26 26 -30 l10 4 q-8 14 -10 28z" fill="#2563eb"/><path d="M128 42 L154 52" stroke="#2563eb" stroke-width="7" stroke-linecap="round"/>
  <circle cx="130" cy="25" r="12" fill="#facc15" stroke="#a16207" stroke-width="2"/><path d="M134 21 h8 v8 h-6z" fill="#1f2937"/></g>
  ${RODA(45, 112, 20)}${RODA(175, 112, 20)}</svg>`;

  // Picape compacta branca de cabine simples (silhueta estilo Montana 2017: capô
  // curto e inclinado, para-brisa bem deitado, caçamba alta) com uma caixa de
  // papelão na caçamba. Virada pra direita (anda pra direita).
  const SVG_PICAPE = `<svg viewBox="0 0 260 128" aria-hidden="true"><ellipse cx="130" cy="120" rx="118" ry="6" fill="rgba(0,0,0,.35)"/>
  <g class="carro">
    <g transform="translate(18 8)"><rect width="104" height="50" rx="3" fill="#c98a3d" stroke="#8a5a20" stroke-width="2.5"/><path d="M0 13 h104 M52 0 v13" stroke="#8a5a20" stroke-width="2"/>
      <text x="52" y="36" text-anchor="middle" font-size="12" font-weight="900" fill="#3b2a12" font-family="Arial,sans-serif" textLength="94" lengthAdjust="spacingAndGlyphs">MERCADO ENVIOS</text></g>
    <path d="M8 56 h138 l14 -24 q5 -8 15 -8 h20 q10 0 16 6 l22 24 q16 2 22 8 q5 5 5 12 v14 q0 7 -7 7 h-238 q-7 0 -7 -7 v-24 q0 -8 8 -8z" fill="#f8fafc" stroke="#94a3b8" stroke-width="3" stroke-linejoin="round"/>
    <path d="M8 58 h138" stroke="#cbd5e1" stroke-width="3"/>
    <path d="M152 54 l11 -20 q4 -6 10 -6 h14 v26z" fill="#9fd3f5" stroke="#475569" stroke-width="2" stroke-linejoin="round"/>
    <path d="M192 28 h4 q7 0 12 5 l19 21 h-35z" fill="#9fd3f5" stroke="#475569" stroke-width="2" stroke-linejoin="round"/>
    <path d="M188 28 v26" stroke="#475569" stroke-width="3"/>
    <path d="M188 58 v30 M150 58 v30" stroke="#cbd5e1" stroke-width="2"/>
    <rect x="176" y="64" width="10" height="3" rx="1.5" fill="#64748b"/>
    <path d="M246 70 h8 v8 h-8z" fill="#fde68a" stroke="#ca8a04" stroke-width="1.5"/>
    <rect x="236" y="88" width="22" height="7" rx="3" fill="#475569"/>
    <rect x="4" y="62" width="6" height="12" rx="1" fill="#ef4444"/>
    <path d="M44 84 a20 20 0 0 1 40 0 M182 84 a20 20 0 0 1 40 0" fill="none" stroke="#94a3b8" stroke-width="3"/>
  </g>
  ${RODA(64, 98, 17)}${RODA(202, 98, 17)}</svg>`;

  // Caminhão-baú amarelo da coleta no local (v187, pedido do usuário). Desenho
  // próprio, sem o logo do Mercado Livre — só o texto. Virado pra direita.
  const SVG_CAMINHAO = `<svg viewBox="0 0 300 140" aria-hidden="true"><ellipse cx="150" cy="130" rx="140" ry="6" fill="rgba(0,0,0,.35)"/>
  <g class="carro">
    <rect x="6" y="8" width="192" height="88" rx="5" fill="#ffe14d" stroke="#a16207" stroke-width="3"/>
    <path d="M6 22 h192" stroke="#ca8a04" stroke-width="2" opacity=".7"/>
    <text x="102" y="60" text-anchor="middle" font-size="30" font-weight="900" fill="#1e3a8a" font-family="Arial,sans-serif" textLength="160" lengthAdjust="spacingAndGlyphs">COLETA</text>
    <text x="102" y="82" text-anchor="middle" font-size="13" font-weight="900" fill="#1e3a8a" font-family="Arial,sans-serif" textLength="150" lengthAdjust="spacingAndGlyphs">MERCADO ENVIOS</text>
    <path d="M204 96 v-52 q0 -8 8 -8 h34 q8 0 13 6 l24 30 q5 6 5 13 v11z" fill="#ffd60a" stroke="#a16207" stroke-width="3" stroke-linejoin="round"/>
    <path d="M232 44 h14 q5 0 8 4 l18 24 h-40z" fill="#9fd3f5" stroke="#475569" stroke-width="2" stroke-linejoin="round"/>
    <rect x="214" y="70" width="10" height="3" rx="1.5" fill="#92400e"/>
    <path d="M280 80 h8 v8 h-8z" fill="#fff7d6" stroke="#ca8a04" stroke-width="1.5"/>
    <rect x="2" y="96" width="290" height="8" rx="3" fill="#374151"/>
    <rect x="2" y="80" width="6" height="12" rx="1" fill="#ef4444"/>
  </g>
  ${RODA(48, 110, 17)}${RODA(150, 110, 17)}${RODA(256, 110, 17)}</svg>`;

  // Pessoa (desenho próprio) segurando os braços à frente, virada pra direita.
  const SVG_PESSOA = `<svg viewBox="0 0 80 150" aria-hidden="true">
    <rect x="26" y="92" width="11" height="52" rx="4" fill="#1f2937"/><rect x="41" y="92" width="11" height="52" rx="4" fill="#1f2937"/>
    <rect x="22" y="140" width="17" height="8" rx="3" fill="#111827"/><rect x="39" y="140" width="17" height="8" rx="3" fill="#111827"/>
    <rect x="22" y="44" width="34" height="54" rx="10" fill="#2563eb"/>
    <path d="M50 54 L72 66 M30 56 L66 72" stroke="#2563eb" stroke-width="9" stroke-linecap="round"/>
    <circle cx="72" cy="66" r="5" fill="#f1c27d"/><circle cx="66" cy="72" r="5" fill="#f1c27d"/>
    <rect x="35" y="36" width="9" height="10" fill="#f1c27d"/>
    <circle cx="40" cy="24" r="14" fill="#f1c27d"/><path d="M26 20 q14 -18 28 0 v-4 h8 v4 z" fill="#facc15"/>
    <circle cx="46" cy="24" r="1.8" fill="#111827"/></svg>`;
  const SVG_CAIXA = `<svg viewBox="0 0 40 32" aria-hidden="true"><rect x="1" y="1" width="38" height="30" rx="2" fill="#c98a3d" stroke="#8a5a20" stroke-width="2"/><path d="M1 10 h38 M20 1 v9" stroke="#8a5a20" stroke-width="2"/><rect x="8" y="16" width="16" height="8" fill="#fff" opacity=".85"/></svg>`;

  let cssPronto = false;
  function css() {
    if (cssPronto) return; cssPronto = true;
    const st = document.createElement('style');
    st.textContent = `
      .veic-passa { position:fixed; left:0; bottom:18px; z-index:99990; pointer-events:none; animation:veicAnda var(--dur,4s) linear forwards; }
      .veic-passa svg { display:block; width:100%; overflow:visible; }
      .veic-passa .roda { transform-box:fill-box; transform-origin:center; animation:veicRoda .45s linear infinite; }
      .veic-passa .carro { animation:veicTreme .3s ease-in-out infinite; }
      @keyframes veicAnda { from { transform:translateX(-100%); } to { transform:translateX(calc(100vw + 40px)); } }
      @keyframes veicRoda { to { transform:rotate(360deg); } }
      @keyframes veicTreme { 0%,100% { transform:translateY(0); } 50% { transform:translateY(-3px); } }
      .veic-coleta { position:fixed; left:0; right:0; bottom:18px; height:0; z-index:99990; pointer-events:none; --w:min(900px,80vw); }
      .veic-coleta > div { position:absolute; bottom:0; }
      .veic-coleta svg { display:block; width:100%; overflow:visible; }
      .veic-coleta .col-truck { left:calc(50vw - var(--w) / 2); width:var(--w); animation:colTruck var(--dur,7s) ease-in-out forwards; }
      .veic-coleta .col-truck .roda { transform-box:fill-box; transform-origin:center; animation:veicRoda .45s linear infinite; }
      .veic-coleta .col-pessoa { left:calc(50vw - var(--w) * .7); bottom:calc(var(--w) * .07); width:calc(var(--w) * .183); opacity:0; animation:colPessoa var(--dur,7s) linear forwards; }
      .veic-coleta .col-caixa { left:calc(50vw - var(--w) * .574); bottom:calc(var(--w) * .178); width:calc(var(--w) * .096); opacity:0; animation:colCaixa var(--dur,7s) ease-in-out forwards; }
      @keyframes colTruck { 0% { transform:translateX(calc(-50vw - var(--w))); } 30%,70% { transform:translateX(0); } 100% { transform:translateX(calc(50vw + var(--w))); } }
      @keyframes colPessoa { 0%,30% { opacity:0; transform:translateX(-60%); } 38% { opacity:1; transform:translateX(0); } 64% { opacity:1; transform:translateX(0); } 70%,100% { opacity:0; transform:translateX(-60%); } }
      @keyframes colCaixa { 0%,30% { opacity:0; transform:translate(-114%,0); } 38%,44% { opacity:1; transform:translate(0,0); } 54% { opacity:1; transform:translate(82%,-34%) scale(.9); } 59%,100% { opacity:0; transform:translate(109%,-40%) scale(.7); } }
      @media (prefers-reduced-motion: reduce) { .veic-passa, .veic-coleta { display:none; } }`;
    document.head.appendChild(st);
  }

  // Passa 1 veículo pela tela (não bloqueia clique nem foco — pointer-events:none).
  // `largura`: px (número) ou qualquer medida CSS (ex.: '70vw').
  function passar(tipo, { duracao = 4000, largura } = {}) {
    css();
    const svg = tipo === 'moto' ? svgMoto('FLEX') : tipo === 'picape' ? SVG_PICAPE : tipo === 'caminhao' ? SVG_CAMINHAO : '';
    if (!svg) return null;
    const el = document.createElement('div');
    el.className = 'veic-passa veic-' + tipo;
    const w = largura || (tipo === 'moto' ? 240 : tipo === 'caminhao' ? 420 : 320);
    el.style.width = typeof w === 'number' ? w + 'px' : w;
    el.style.setProperty('--dur', duracao + 'ms');
    el.innerHTML = svg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), duracao + 100);
    return el;
  }

  // Cena da coleta (v187, pedido do usuário): caminhão entra, para no meio da tela,
  // uma pessoa aparece na traseira e põe o pacote no baú, o caminhão segue.
  function coleta({ duracao = 7000 } = {}) {
    css();
    const el = document.createElement('div');
    el.className = 'veic-coleta';
    el.style.setProperty('--dur', duracao + 'ms');
    el.innerHTML = `<div class="col-truck">${SVG_CAMINHAO}</div><div class="col-pessoa">${SVG_PESSOA}</div><div class="col-caixa">${SVG_CAIXA}</div>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), duracao + 100);
    return el;
  }

  // v197.14 (pedido do usuário): moto "grande e imponente" pro Flex da Tela Telegram — chopper
  // ORIGINAL (desenho próprio, sem personagem nem marca): preta e cromada, garfo longo, guidão alto,
  // motor V2, tanque com chama pintada, rodas e escapamento em chamas, piloto de jaqueta e capacete.
  const RODA_FOGO = (cx, cy, r) => `<g class="fogo"><circle cx="${cx}" cy="${cy}" r="${r + 7}" fill="none" stroke="#f97316" stroke-width="7" stroke-dasharray="11 6" opacity=".9"/>
    <circle cx="${cx}" cy="${cy}" r="${r + 3}" fill="none" stroke="#fde047" stroke-width="3" stroke-dasharray="6 9"/></g>
    <g class="roda"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#0a0a0a" stroke="#1f2937" stroke-width="5"/>
    <circle cx="${cx}" cy="${cy}" r="${r * .62}" fill="none" stroke="#d1d5db" stroke-width="3"/>
    <path d="M${cx} ${cy - r * .6} v${r * 1.2} M${cx - r * .6} ${cy} h${r * 1.2} M${cx - r * .42} ${cy - r * .42} l${r * .84} ${r * .84} M${cx + r * .42} ${cy - r * .42} l${r * -.84} ${r * .84}" stroke="#9ca3af" stroke-width="2"/>
    <circle cx="${cx}" cy="${cy}" r="${r * .18}" fill="#e5e7eb" stroke="#6b7280" stroke-width="2"/></g>`;
  const SVG_CHOPPER = `<svg viewBox="0 0 380 200" aria-hidden="true"><ellipse cx="205" cy="193" rx="172" ry="6" fill="rgba(0,0,0,.45)"/>
  <g class="fogo rastro"><path d="M62 150 C34 140 22 118 2 126 C18 132 14 146 0 150 C20 158 14 172 4 182 C32 176 42 168 64 164Z" fill="#f97316"/>
    <path d="M60 153 C40 147 32 136 18 140 C30 146 26 153 16 157 C32 162 38 162 60 160Z" fill="#fde047"/></g>
  <g class="carro">
    <path d="M182 136 L62 150" stroke="#e5e7eb" stroke-width="8" stroke-linecap="round"/><path d="M184 145 L62 159" stroke="#9ca3af" stroke-width="7" stroke-linecap="round"/>
    <path d="M58 120 Q92 88 136 110" fill="none" stroke="#0b0b0f" stroke-width="11" stroke-linecap="round"/>
    <path d="M95 150 L150 118 L252 90 L262 76" stroke="#1f2937" stroke-width="10" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="M150 118 L196 150 L95 150" stroke="#1f2937" stroke-width="8" fill="none" stroke-linejoin="round"/>
    <rect x="158" y="110" width="48" height="36" rx="7" fill="#9ca3af" stroke="#4b5563" stroke-width="2"/>
    <path d="M166 110 l-9 -24 h19 l5 24z M190 110 l6 -24 h19 l-7 24z" fill="#d1d5db" stroke="#4b5563" stroke-width="2"/>
    <path d="M160 92 h18 M160 99 h20 M196 92 h18 M194 99 h20" stroke="#6b7280" stroke-width="2"/>
    <path d="M186 88 Q214 64 254 72 L260 92 Q222 101 190 99Z" fill="#0b0b0f" stroke="#a1a1aa" stroke-width="2.5"/><path d="M200 80 Q222 70 246 74" stroke="#e5e7eb" stroke-width="2" fill="none" opacity=".55"/>
    <path d="M196 94 q10 -7 15 -2 q4 -9 13 -7 q-2 6 6 4 q4 -6 10 -4 q-6 9 -44 9z" fill="#ef4444"/><path d="M204 93 q8 -4 12 -1 q4 -5 9 -3 q-6 5 -21 4z" fill="#fbbf24"/>
    <path d="M118 100 Q150 84 192 90 L192 100 Q150 104 122 109Z" fill="#111827"/>
    <path d="M260 78 L316 150" stroke="#e5e7eb" stroke-width="8" stroke-linecap="round"/><path d="M268 75 L322 147" stroke="#9ca3af" stroke-width="4" stroke-linecap="round"/>
    <path d="M254 76 L247 38 L264 35" stroke="#e5e7eb" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="274" cy="84" r="10" fill="#fde68a" stroke="#d1d5db" stroke-width="3"/><path d="M284 80 l44 -14 v36 z" fill="#fde68a" opacity=".35"/>
    <path d="M150 96 L196 110 L202 140" stroke="#334155" stroke-width="15" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M150 96 L196 110 L202 140" stroke="#1e293b" stroke-width="11" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M190 137 h25 q3 0 3 4 v6 h-30z" fill="#111" stroke="#64748b" stroke-width="2"/>
    <path d="M136 98 Q138 52 167 39 L190 45 Q178 70 177 98Z" fill="#3f3f46" stroke="#a1a1aa" stroke-width="2.5"/>
    <path d="M149 92 Q151 60 171 48" stroke="#71717a" stroke-width="3" fill="none"/><path d="M160 42 L168 96" stroke="#a1a1aa" stroke-width="2" stroke-dasharray="3 3"/>
    <path d="M178 54 Q214 49 247 42" stroke="#a1a1aa" stroke-width="15" fill="none" stroke-linecap="round"/><path d="M178 54 Q214 49 247 42" stroke="#3f3f46" stroke-width="11" fill="none" stroke-linecap="round"/>
    <circle cx="249" cy="41" r="7" fill="#18181b" stroke="#a1a1aa" stroke-width="2"/>
    <circle cx="175" cy="26" r="19" fill="#18181b" stroke="#d4d4d8" stroke-width="3"/><path d="M164 14 q12 -8 26 0" stroke="#ef4444" stroke-width="4" fill="none" stroke-linecap="round"/>
    <path d="M177 19 h19 q3 9 -2 15 h-17z" fill="#f97316" stroke="#fed7aa" stroke-width="1.5"/>
  </g>
  ${RODA_FOGO(95, 150, 40)}${RODA_FOGO(316, 152, 38)}</svg>`;

  window.Veiculos = { RODA, svgMoto, SVG_PICAPE, SVG_CAMINHAO, SVG_CHOPPER, passar, coleta };
})();
