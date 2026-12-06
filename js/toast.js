// Toast padrão do sistema (v197.24, pedido do usuário: "padronize todos os lançamentos — toast no canto da
// tela com os detalhes do lançamento ou confirmação"). Canto SUPERIOR ESQUERDO, mesmo visual aprovado em
// Vendas & Custos (v197.16) e Despesas (v197.20), agora num arquivo só.
//
//   Toast.show(tipo, titulo, corpoHtml, ms)        tipo: '' (ok/verde) | 'aviso' | 'erro'
//   Toast.lancamento({ acao, oque, empresa, data, valor, descricao, extra, tipo, ms })
//     acao: 'lancado' | 'atualizado' | 'excluido' | 'recebido' | 'pendente' | 'pago' | texto livre
//     → título "✅ <oque> <acao>" + linhas 🏢 empresa · 📅 data / 💰 valor · descrição / extra
//   Toast.erro(titulo, msg)                        atalho p/ falha ao gravar (fica 12 s)
//   Toast.lado('direita')                          a página põe os toasts no canto SUPERIOR DIREITO (padrão: esquerdo).
//     Rankeamento usa 'direita' (pedido do usuário, 06/12/2026). Entrada com squash + slow in/out (regra do front).
(function (root) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BRL = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n) || 0);
  const dataBR = (d) => { if (!d) return ''; const s = String(d).slice(0, 10); const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(d); };
  const ICONE = { lancado: '✅', atualizado: '✏️', excluido: '🗑️', recebido: '💰', pendente: '↩️', pago: '✅' };
  const VERBO = { lancado: 'lançado', atualizado: 'atualizado', excluido: 'excluído', recebido: 'marcado como recebido', pendente: 'voltou para pendente', pago: 'marcado como pago' };

  let LADO = 'esquerda';
  function lado(l) { LADO = l === 'direita' ? 'direita' : 'esquerda'; const b = typeof document !== 'undefined' && document.getElementById('sysToasts'); if (b) b.dataset.lado = LADO; }

  function caixa() {
    let box = document.getElementById('sysToasts');
    if (box) return box;
    box = document.createElement('div'); box.id = 'sysToasts'; box.dataset.lado = LADO; document.body.appendChild(box);
    const st = document.createElement('style'); st.textContent = `
      #sysToasts{position:fixed;left:18px;top:18px;z-index:10050;display:flex;flex-direction:column;gap:10px;pointer-events:none;max-width:calc(100vw - 36px)}
      .sys-toast{pointer-events:auto;min-width:300px;max-width:420px;background:#1a1d24;border:1px solid #2f3744;border-left:5px solid #3fb950;border-radius:10px;
        padding:12px 34px 12px 14px;box-shadow:0 12px 32px rgba(0,0,0,.55);color:#ddd;font-size:13px;line-height:1.45;position:relative;animation:sysToastIn .3s ease}
      .sys-toast b.t{display:block;font-size:14.5px;color:#5fd38d;margin-bottom:4px}
      .sys-toast small{display:block;color:#9aa4b2;margin-top:3px}
      .sys-toast .v{color:#5fd38d;font-weight:800}
      .sys-toast.aviso{border-left-color:#f2c94c}.sys-toast.aviso b.t{color:#f2c94c}
      .sys-toast.erro{border-left-color:#f85149}.sys-toast.erro b.t{color:#ff8a7a}
      .sys-toast.excluido{border-left-color:#8b949e}.sys-toast.excluido b.t{color:#c9d1d9}.sys-toast.excluido .v{color:#c9d1d9}
      .sys-toast .x{position:absolute;top:8px;right:11px;cursor:pointer;color:#777}.sys-toast.sai{animation:sysToastOut .25s ease forwards}
      @keyframes sysToastIn{from{transform:translateX(-110%);opacity:0}to{transform:none;opacity:1}}
      @keyframes sysToastOut{to{transform:translateX(-110%);opacity:0}}
      #sysToasts[data-lado=direita]{left:auto;right:18px;align-items:flex-end}
      #sysToasts[data-lado=direita] .sys-toast{animation:sysToastInD .42s cubic-bezier(.45,0,.55,1) both}
      #sysToasts[data-lado=direita] .sys-toast.sai{animation:sysToastOutD .3s cubic-bezier(.64,0,.78,0) forwards}
      @keyframes sysToastInD{0%{transform:translateX(110%) scale(1.06,.94);opacity:0}60%{transform:translateX(-8px) scale(1.03,.97);opacity:1}82%{transform:translateX(3px) scale(.99,1.01)}100%{transform:none;opacity:1}}
      @keyframes sysToastOutD{0%{transform:none;opacity:1}25%{transform:translateX(-8px) scale(.98,1.02)}100%{transform:translateX(110%) scale(1.04,.96);opacity:0}}
      @media (prefers-reduced-motion:reduce){#sysToasts .sys-toast{animation:none!important}}
      @media (max-width:480px){.sys-toast{min-width:0}}`;
    document.head.appendChild(st);
    return box;
  }

  function show(tipo, titulo, corpo, ms) {
    if (typeof document === 'undefined') return null;
    const t = document.createElement('div'); t.className = 'sys-toast ' + (tipo || '');
    t.setAttribute('role', tipo === 'erro' ? 'alert' : 'status');
    t.innerHTML = `<span class="x" title="Fechar">✕</span><b class="t">${titulo}</b>${corpo || ''}`;
    const fechar = () => { if (t.classList.contains('sai')) return; t.classList.add('sai'); setTimeout(() => t.remove(), 260); };
    t.querySelector('.x').onclick = fechar;
    caixa().appendChild(t);
    setTimeout(fechar, ms || (tipo === 'erro' ? 12000 : 8000));
    return t;
  }

  function lancamento(o = {}) {
    const acao = o.acao || 'lancado';
    const titulo = `${ICONE[acao] || '✅'} ${esc(o.oque || 'Lançamento')} ${VERBO[acao] || esc(acao)}`;
    const l1 = [o.empresa ? `🏢 <b>${esc(o.empresa)}</b>` : '', o.data ? `📅 ${dataBR(o.data)}` : ''].filter(Boolean).join(' · ');
    const l2 = [o.valor != null ? `💰 <span class="v">${BRL(o.valor)}</span>` : '', o.descricao ? esc(o.descricao) : ''].filter(Boolean).join(' · ');
    const corpo = [l1, l2].filter(Boolean).map((x) => `<div>${x}</div>`).join('') + (o.extra ? `<small>${o.extra}</small>` : '');
    return show(o.tipo || (acao === 'excluido' ? 'excluido' : ''), titulo, corpo, o.ms);
  }

  const erro = (titulo, msg) => show('erro', `⚠️ ${titulo}`, msg ? `<small>${esc(msg)}</small>` : '', 12000);

  root.Toast = { show, lancamento, erro, lado };
})(typeof window !== 'undefined' ? window : globalThis);
