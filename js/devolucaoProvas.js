// Devoluções → aba "Provas / Recuperação" (v197.57, pedido do usuário 07/12/2026: "estamos perdendo muito dinheiro em devolução").
// Centro de controle de perdas em sub-abas: Visão geral · Provas · Prejuízos · Pendências e prazos (+ Relatórios, Análise IA e
// Configurações nas próximas fases). Cada ocorrência: contraprova, o que houve, motivo padronizado, evidências com legenda,
// checklist antes de finalizar, prazo, status/R$, histórico (auditoria + chamados) e PDF. Dados só via DB.* (js/db.js).
// Front: 20 princípios (.claude/frontend.md) — painel lateral com entrada/saída slow in-out, .ss-pop/.ss-press/.ss-linhas,
// alvos .alvo-fitts, UX.numero/UX.data (Postel), UX.aguardar (Doherty), formulário em 4 blocos (Miller).
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BRL = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  const dataBR = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : '—'; };
  const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const ehSexta = () => new Date().toLocaleDateString('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }) === 'Fri';
  const toast = (tipo, t, m) => (window.Toast ? Toast.show(tipo, t, m) : alert(`${t}\n${m || ''}`));

  // Status (ordem = fluxo). Cor: andamento âmbar/azul, encerrado verde, perda vermelho.
  const ST = {
    em_analise:          { label: 'Em análise',          sig: 'Ocorrência sendo documentada',     cor: '#f59e0b', ico: 'fa-pen-to-square' },
    prova_finalizada:    { label: 'Prova finalizada',    sig: 'Documentação pronta',              cor: '#3b82f6', ico: 'fa-file-circle-check' },
    contestacao_aberta:  { label: 'Contestação aberta',  sig: 'Chamado enviado ao Mercado Livre', cor: '#a855f7', ico: 'fa-paper-plane' },
    aguardando_devolucao: { label: 'Aguardando devolução', sig: 'Decidido: o produto está voltando', cor: '#0ea5e9', ico: 'fa-truck-ramp-box' },
    devolucao_concluida: { label: 'Devolução concluída', sig: 'Processo encerrado',               cor: '#64748b', ico: 'fa-flag-checkered' },
    recuperado:          { label: 'Recuperado',          sig: 'Valor recuperado',                 cor: '#22c55e', ico: 'fa-hand-holding-dollar' },
    prejuizo_confirmado: { label: 'Prejuízo confirmado', sig: 'Perda financeira consolidada',     cor: '#ef4444', ico: 'fa-circle-exclamation' },
  };
  const FECHADOS = ['devolucao_concluida', 'recuperado', 'prejuizo_confirmado'];
  const AG_DEV = 'aguardando_devolucao', SEM_PEND = [...FECHADOS, AG_DEV];
  // Aba "Prova / abrir chamado" = atendimento humano: só provas prontas. "Em análise" fica em Pendências e prazos (08/12/2026).
  const ATEND = ['prova_finalizada', 'contestacao_aberta'];
  const filtrandoProvas = (p) => !!(p.status || p.situacao || p.pendencia);   // v153: aguardando devolução sai das Provas e das pendências
  const EXIGE_CHECKLIST = ['prova_finalizada', 'contestacao_aberta'];
  // Motivos padronizados (mesma lista de provasRegras.MOTIVOS — a API devolve e sobrescreve em S.motivos)
  let MOTIVOS = { avaria_transporte: 'Avaria no transporte', embalagem_violada: 'Embalagem danificada / violada', produto_diferente: 'Produto diferente do anunciado',
    defeito: 'Defeito / não funciona', faltando_peca: 'Faltando peça ou item', arrependimento: 'Desistência / arrependimento', nao_recebido: 'Comprador diz que não recebeu',
    devolvido_errado: 'Devolveram outro produto / usado', uso_indevido: 'Mau uso pelo comprador', outro: 'Outro' };
  // Prazo: cor por urgência (vencido/urgente vermelho pulsando, atenção âmbar, ok neutro)
  const NIVEL = { vencido: { cor: '#ef4444', t: 'Vencido' }, urgente: { cor: '#ef4444', t: 'Urgente' }, atencao: { cor: '#f59e0b', t: 'Atenção' }, ok: { cor: '#64748b', t: 'No prazo' } };
  const diasTxt = (d) => (d < 0 ? `venceu há ${Math.abs(d) < 1 ? Math.round(Math.abs(d) * 24) + ' h' : Math.floor(Math.abs(d)) + ' d'}` : d < 1 ? `${Math.max(0, Math.round(d * 24))} h restantes` : `${Math.floor(d)} d restantes`);
  const prazoBadge = (pz) => (!pz ? '<span class="pv-ajuda">—</span>' : `<span class="pv-prazo ${pz.nivel === 'vencido' || pz.nivel === 'urgente' ? 'urg' : ''}" style="--c:${NIVEL[pz.nivel].cor}" title="Prazo ${new Date(pz.prazo).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}"><i class="fas fa-hourglass-half"></i>${diasTxt(pz.dias)}</span>`);
  // Opções do select de status: situações agrupadas pelo status base + atalho para criar uma nova (v152)
  const opcoesSituacao = (atual) => Object.entries(ST).map(([base, v]) => {
    const itens = Object.entries(SITUACOES).filter(([, x]) => x.status_base === base);
    return `<optgroup label="${v.label} — ${v.sig}">${itens.map(([k, x]) => `<option value="${esc(k)}" ${atual === k ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup>`;
  }).join('') + '<option value="__novo__">+ Adicionar status…</option>';
  // Status base da situação escolhida no painel (é ele que guia as regras)
  const statusBase = () => { const v = (document.getElementById('pvStatus') || {}).value; return (SITUACOES[v] && SITUACOES[v].status_base) || v; };
  // Opções do select de motivo (lista do banco) + atalho para cadastrar um novo
  const opcoesMotivo = (atual) => `<option value="">— escolha —</option>${Object.entries(MOTIVOS).map(([k, v]) => `<option value="${esc(k)}" ${atual === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
    <option value="__novo__">+ Adicionar outro motivo…</option>`;
  // Botão de copiar o nº do pedido (pedido do usuário, 08/12/2026) — não abre a linha; feedback com squash + toast.
  // Anotações internas no hover da linha (pedido do usuário 08/12/2026): data-nota na <tr> + cadeado ao lado do pedido.
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Rótulo verde FULL (v155): venda Full — automático pela logística do pedido ou marcado à mão.
  const fullTag = (o) => (o && o.is_full ? '<span class="pv-full" title="Venda Full (estoque no Mercado Livre)">FULL</span>' : '');
  const notaAttr = (o) => (o.anotacoes_internas && o.anotacoes_internas.trim() ? ` data-nota="${esc(o.anotacoes_internas.trim())}"` : '');
  const notaIco = (o) => (o.anotacoes_internas && o.anotacoes_internas.trim() ? ' <i class="fas fa-lock pv-nota-ico" aria-label="Tem anotação interna"></i>' : '');
  // Datas para o analista (11/12/2026): reclamação aberta pelo comprador e chamado aberto por nós no ML.
  // Chamado = 1º registro "chamado" no histórico; sem ele, o dia em que foi para "Contestação aberta".
  const dataHora = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  const diaMes = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: '2-digit' });
  function datasChamado(o, longo) {
    const rec = o.data_reclamacao, ch = o.chamado_em || (o.contestacao_em ? `${String(o.contestacao_em).slice(0, 10)}T12:00:00-03:00` : null);
    const soDia = !o.chamado_em;   // veio só do dia da contestação (sem hora registrada)
    const fmt = (d, dia) => (longo && !dia ? dataHora(d) : longo ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : diaMes(d));
    const item = (ic, cor, rot, curto, d, dia) => `<span class="pv-data-l" title="${rot}: ${d ? fmt(d, dia) : 'não registrado'}"><i class="fas ${ic}" style="color:${cor}"></i>${longo ? rot : curto} <b>${d ? fmt(d, dia) : '—'}</b></span>`;
    return item('fa-triangle-exclamation', '#f59e0b', 'Reclamação aberta em', 'Recl.', rec, false) + item('fa-headset', '#a855f7', 'Chamado aberto em', 'Chamado', ch, soDia);
  }
  const btnCopiar = (id) => `<button type="button" class="pv-copy alvo-amplo ss-press" title="Copiar nº do pedido" aria-label="Copiar pedido ${esc(id)}" onclick="event.stopPropagation();ProvasDev.copiarPedido('${esc(id)}', this)"><i class="far fa-copy"></i></button>`;
  // Loja em destaque nas listas de pedido (pedido do usuário: "tem que aparecer qual é a loja")
  const lojaTag = (l) => `<span class="pv-loja"><i class="fas fa-store"></i>${esc(l || 'loja ?')}</span>`;
  const ckBadge = (ck) => (!ck ? '' : `<span class="pv-ckb ${ck.completa ? 'ok' : ''}" title="${ck.completa ? 'Checklist completo' : 'Falta: ' + esc(ck.faltando.join(', '))}"><i class="fas ${ck.completa ? 'fa-circle-check' : 'fa-list-check'}"></i>${ck.ok}/${ck.total}</span>`);
  // `label` = nome da situação (status personalizado); a cor/ícone vêm do status base.
  // Selo menor com "…"; o hover mostra o nome todo (+ como funciona, se for status próprio) — pedido do usuário 08/12.
  const chip = (s, label) => { const x = ST[s] || { label: s, cor: '#64748b', ico: 'fa-circle' }; const nome = label || x.label;
    const dica = nome !== x.label ? `${nome} — funciona como: ${x.label}` : `${nome} — ${x.sig || ''}`;
    return `<span class="pv-chip pv-st" style="--c:${x.cor}" aria-label="${esc(dica)}" data-dica="${esc(dica)}"><i class="fas ${x.ico}"></i><span class="tx">${esc(nome)}</span></span>`; };

  // Modelos de contraprova (frequência: o texto que mais se repete fica a 1 clique) — só preenchem, a pessoa ajusta.
  const MODELOS = {
    transporte: 'O produto saiu íntegro e bem embalado: [descreva a proteção — plástico bolha, caixa rígida, preenchimento], com etiqueta "FRÁGIL", conforme as orientações do Mercado Livre. O envio foi feito pela logística do Mercado Livre a partir da coleta em [data]; desde então o transporte, o manuseio e a entrega ficaram sob responsabilidade do Mercado Livre e de seus parceiros. O dano relatado indica avaria no transporte, e não falha do produto ou da embalagem. Solicitamos a análise da responsabilidade logística, as fotos do comprador e que o custo e a reputação não sejam atribuídos ao vendedor.',
    desistencia: 'O próprio comprador informou que o produto chegou em boas condições. Trata-se de desistência da compra, sem defeito, avaria ou divergência. Solicitamos que o produto retorne nas mesmas condições em que foi enviado (lacrado, completo e sem uso) e que, se voltar danificado, incompleto ou usado, o valor não seja descontado do vendedor. Anexamos fotos e vídeo da embalagem no envio.',
    divergencia: 'O produto enviado corresponde exatamente ao anúncio [código], conforme fotos e vídeo da embalagem anexados (modelo, cor, quantidade e acessórios conferidos antes do envio). Não houve divergência. Solicitamos a análise das evidências e, havendo devolução, a conferência do item devolvido antes de qualquer reembolso.',
  };

  // Situações = status personalizados (v152): { chave: { label, status_base } }. Começa com os 6 base; a API completa.
  let SITUACOES = Object.fromEntries(Object.entries({ em_analise: 'Em análise', prova_finalizada: 'Prova finalizada', contestacao_aberta: 'Contestação aberta', aguardando_devolucao: 'Aguardando devolução',
    devolucao_concluida: 'Devolução concluída', recuperado: 'Recuperado', prejuizo_confirmado: 'Prejuízo confirmado' }).map(([k, l]) => [k, { label: l, status_base: k }]));
  const S = { filtros: { periodo: 'mes', de: '', ate: '', store_id: '', status: '', q: '' }, itens: [], sel: new Set(), lojas: [], atual: null, fila: [],
    aba: 'geral', pendencia: '', ind: null, pend: null };

  // ── Períodos rápidos (semana = segunda a domingo) ─────────────────────────────────────────────────
  function periodo(chave) {
    const h = new Date(hojeSP() + 'T12:00:00');
    const iso = (d) => d.toISOString().slice(0, 10);
    const seg = new Date(h); seg.setDate(h.getDate() - ((h.getDay() + 6) % 7));
    if (chave === 'semana') { const dom = new Date(seg); dom.setDate(seg.getDate() + 6); return [iso(seg), iso(dom)]; }
    if (chave === 'semana_passada') { const s = new Date(seg); s.setDate(seg.getDate() - 7); const d = new Date(s); d.setDate(s.getDate() + 6); return [iso(s), iso(d)]; }
    if (chave === 'mes') return [iso(new Date(h.getFullYear(), h.getMonth(), 1, 12)), iso(h)];
    if (chave === '90') { const d = new Date(h); d.setDate(h.getDate() - 89); return [iso(d), iso(h)]; }
    return ['', ''];
  }

  function estilos() {
    if (document.getElementById('pvEstilos')) return;
    const st = document.createElement('style'); st.id = 'pvEstilos';
    st.textContent = `
      .pv-tabs{display:flex;gap:6px;margin-bottom:16px;border-bottom:1px solid var(--border)}
      .pv-tab{background:none;border:0;border-bottom:3px solid transparent;color:var(--text-muted);padding:10px 16px;font-weight:700;font-size:.9rem;cursor:pointer;min-height:44px;display:flex;align-items:center;gap:8px}
      .pv-tab.on{color:var(--text-main);border-bottom-color:var(--primary)}
      .pv-tab .n{background:var(--primary);color:#000;border-radius:999px;font-size:.7rem;padding:1px 7px}
      .pv-barra{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
      .pv-barra select,.pv-barra input{background:var(--bg-card);border:1px solid var(--border);color:var(--text-main);border-radius:8px;padding:8px 10px;font-size:.82rem;min-height:38px}
      .pv-per{background:var(--bg-card);border:1px solid var(--border);color:var(--text-main);border-radius:8px;padding:8px 12px;font-size:.8rem;cursor:pointer;min-height:38px}
      .pv-per.on{background:var(--primary);color:#000;border-color:var(--primary);font-weight:700}
      .pv-btn{display:inline-flex;align-items:center;gap:8px;border-radius:9px;padding:9px 16px;font-weight:700;font-size:.85rem;cursor:pointer;border:1px solid var(--border);background:var(--bg-card);color:var(--text-main);min-height:40px}
      .pv-btn.pri{background:var(--primary);color:#000;border-color:var(--primary)}
      .pv-btn.perigo{color:var(--red);border-color:rgba(239,68,68,.4)}
      .pv-btn:disabled{opacity:.45;cursor:not-allowed}
      .pv-sexta{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 16px;border-radius:12px;margin-bottom:14px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.45);color:#fbbf24;font-size:.9rem}
      .pv-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px}
      .pv-kpi{background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;border-left:4px solid var(--c,var(--border))}
      .pv-kpi .l{font-size:.7rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--text-muted)}
      .pv-kpi .v{font-size:1.45rem;font-weight:800;margin-top:4px;color:var(--c,var(--text-main))}
      .pv-kpi .s{font-size:.72rem;color:var(--text-muted);margin-top:2px}
      .pv-graf{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.2fr);gap:12px;margin-bottom:14px}
      @media(max-width:1100px){.pv-graf{grid-template-columns:minmax(0,1fr)}}
      .pv-graf .card{padding:14px 16px}
      .pv-graf h4{margin:0 0 10px;font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted)}
      .pv-bar{display:grid;grid-template-columns:minmax(0,1fr) 120px 86px;gap:8px;align-items:center;font-size:.78rem;margin:6px 0}
      .pv-bar .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .pv-bar .tr{height:8px;border-radius:4px;background:rgba(255,255,255,.06);overflow:hidden}
      .pv-bar .tr i{display:block;height:100%;background:var(--red);border-radius:4px;transform-origin:left;animation:pvCresce .7s var(--ss-chega,cubic-bezier(.2,.8,.2,1)) both}
      .pv-bar .vl{text-align:right;font-weight:700}
      @keyframes pvCresce{from{transform:scaleX(0)}to{transform:scaleX(1)}}
      .pv-mes{display:flex;align-items:flex-end;gap:6px;height:150px;padding-top:8px}
      .pv-mes .col{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0}
      .pv-mes .barras{display:flex;align-items:flex-end;gap:2px;height:120px;width:100%;justify-content:center}
      .pv-mes .barras i{width:42%;max-width:14px;border-radius:3px 3px 0 0;transform-origin:bottom;animation:pvSobe .7s var(--ss-chega,cubic-bezier(.2,.8,.2,1)) both}
      @keyframes pvSobe{from{transform:scaleY(0)}to{transform:scaleY(1)}}
      .pv-mes .m{font-size:.66rem;color:var(--text-muted)}
      .pv-leg{display:flex;gap:12px;font-size:.72rem;color:var(--text-muted);margin-top:6px}
      .pv-leg b{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
      .pv-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:.72rem;font-weight:700;white-space:nowrap;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent)}
      #pvTabela td{vertical-align:middle}
      #pvTabela tr.sel td{background:rgba(59,130,246,.08)}
      #pvTabela input[type=checkbox]{width:18px;height:18px;cursor:pointer}
      .pv-evid{display:inline-flex;gap:8px;color:var(--text-muted);font-size:.78rem;white-space:nowrap}
      .pv-capa{width:38px;height:38px;border-radius:6px;object-fit:cover;background:#222;flex-shrink:0}
      .pv-anun{display:flex;align-items:center;gap:8px;max-width:250px}
      #pvBarraFiltros.so-nova>:not(:first-child):not(.pv-loc){display:none}
      .pv-loc{display:flex;gap:6px;flex:1 1 260px;min-width:240px;margin-left:auto}
      .pv-loc input{flex:1;min-height:44px;background:#0d1117;border:1.5px solid var(--border);color:var(--text);border-radius:12px;padding:0 12px;font:inherit}
      .pv-loc input:focus{border-color:var(--primary);outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--primary) 25%,transparent)}
      .pv-tit{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      /* Painel lateral (mesmo padrão do "Detalhe do dia" do ADS) */
      .pv-fundo{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:1000;opacity:0;transition:opacity .3s var(--ss-suave,ease)}
      .pv-fundo.on{opacity:1}
      .pv-drawer{position:fixed;top:0;right:0;bottom:0;width:min(760px,100vw);background:#14181f;border-left:1px solid var(--border);z-index:1001;display:flex;flex-direction:column;
        transform:translateX(104%);transition:transform .42s var(--ss-chega,cubic-bezier(.2,.8,.2,1));box-shadow:-20px 0 60px rgba(0,0,0,.5)}
      .pv-drawer.on{transform:translateX(0)}
      .pv-dh{display:flex;align-items:center;gap:10px;padding:16px 20px;border-bottom:1px solid var(--border)}
      .pv-dh h3{margin:0;font-size:1.05rem;flex:1}
      .pv-x{background:none;border:0;color:var(--text-muted);font-size:1.2rem;cursor:pointer;width:44px;height:44px;border-radius:10px}
      .pv-x:hover{background:rgba(255,255,255,.06);color:var(--text-main)}
      .pv-db{flex:1;overflow:auto;padding:16px 20px 30px}
      .pv-df{display:flex;gap:8px;flex-wrap:wrap;padding:14px 20px;border-top:1px solid var(--border);background:#11151b}
      .pv-bloco{border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:14px;background:var(--bg-card)}
      .pv-bloco>h4{margin:0 0 12px;font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted);display:flex;align-items:center;gap:8px}
      .pv-g2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      @media(max-width:640px){.pv-g2{grid-template-columns:1fr}}
      .pv-campo{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}
      .pv-campo label{font-size:.74rem;font-weight:700;color:var(--text-muted)}
      .pv-campo input,.pv-campo select,.pv-campo textarea{background:#0f1319;border:1px solid var(--border);color:var(--text-main);border-radius:8px;padding:9px 11px;font-size:.88rem;font-family:inherit;min-height:40px}
      .pv-campo textarea{min-height:110px;resize:vertical;line-height:1.45}
      .pv-campo input:focus,.pv-campo select:focus,.pv-campo textarea:focus{outline:none;border-color:var(--primary)}
      .pv-ajuda{font-size:.72rem;color:var(--text-muted)}
      .pv-auto{font-size:.76rem;color:#60a5fa;margin-top:-4px;margin-bottom:8px}
      .pv-drop{display:block;border:2px dashed var(--border);border-radius:12px;padding:18px;text-align:center;color:var(--text-muted);cursor:pointer;transition:border-color .2s,background .2s}
      .pv-drop.on,.pv-drop:hover{border-color:var(--primary);background:rgba(230,194,0,.05)}
      .pv-evs{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin-top:12px}
      .pv-ev{border:1px solid var(--border);border-radius:10px;overflow:hidden;background:#0f1319;display:flex;flex-direction:column}
      .pv-ev .th{height:104px;background:#0b0e13 center/cover no-repeat;display:flex;align-items:center;justify-content:center;font-size:1.8rem;color:var(--text-muted);position:relative}
      .pv-ev .tp{position:absolute;left:6px;top:6px;font-size:.62rem;font-weight:800;text-transform:uppercase;background:rgba(0,0,0,.65);color:#fff;border-radius:5px;padding:2px 6px}
      .pv-ev .nv{position:absolute;right:6px;top:6px;font-size:.62rem;font-weight:800;background:var(--primary);color:#000;border-radius:5px;padding:2px 6px}
      .pv-ev input{border:0;border-top:1px solid var(--border);background:transparent;color:var(--text-main);padding:8px;font-size:.78rem;min-height:36px}
      .pv-ev input:focus{outline:none;background:rgba(255,255,255,.03)}
      .pv-ev .ac{display:flex;border-top:1px solid var(--border)}
      .pv-ev .ac button,.pv-ev .ac a{flex:1;background:none;border:0;color:var(--text-muted);padding:7px;font-size:.75rem;cursor:pointer;text-align:center;text-decoration:none;min-height:34px}
      .pv-ev .ac button:hover,.pv-ev .ac a:hover{color:var(--text-main);background:rgba(255,255,255,.04)}
      .pv-ev .ac .doc{color:#60a5fa}
      .pv-ev .ac a,.pv-ev .ac button{display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap}
      .pv-ev .ac .baixar{flex:2;color:var(--primary);font-weight:700}
      .pv-ev .ac .baixar:hover{background:rgba(230,194,0,.1);color:var(--primary)}
      .pv-vazio{padding:40px;text-align:center;color:var(--text-muted)}
      /* Sub-abas do centro de controle */
      .pv-sub{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:16px;background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:5px}
      .pv-sub button{background:none;border:0;color:var(--text-muted);border-radius:9px;padding:9px 14px;font-weight:700;font-size:.83rem;cursor:pointer;min-height:40px;display:flex;align-items:center;gap:7px;transition:background .25s var(--ss-suave,ease),color .2s}
      .pv-sub button:hover{color:var(--text-main);background:rgba(255,255,255,.04)}
      .pv-sub button.on{background:var(--primary);color:#000}
      .pv-sub button .fase{font-size:.62rem;font-weight:800;border:1px solid currentColor;border-radius:5px;padding:0 4px;opacity:.7}
      .pv-sub button .n{background:var(--red);color:#fff;border-radius:999px;font-size:.66rem;padding:0 6px}
      .pv-sec[hidden]{display:none!important}
      .pv-h4{margin:0 0 10px;font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);display:flex;align-items:center;gap:8px}
      /* Central de pendências: 4 cartões clicáveis */
      .pv-pends{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:14px}
      .pv-pend{text-align:left;background:var(--bg-card);border:1px solid var(--border);border-radius:14px;padding:16px;cursor:pointer;color:var(--text-main);border-top:4px solid var(--c);min-height:110px;display:flex;flex-direction:column;gap:4px}
      .pv-pend .ic{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--c) 18%,transparent);color:var(--c)}
      .pv-pend .t{font-size:.78rem;font-weight:700;color:var(--text-muted);margin-top:6px}
      .pv-pend .v{font-size:1.7rem;font-weight:800;line-height:1.1}
      .pv-pend .v small{font-size:.78rem;font-weight:600;color:var(--text-muted)}
      .pv-pend.zero{opacity:.6}
      .pv-pend.quente .ic{animation:pvPulso 1.6s var(--ss-suave,ease) infinite}
      @keyframes pvPulso{0%,100%{transform:scale(1)}45%{transform:scale(1.14,.9)}60%{transform:scale(.95,1.06)}}
      .pv-prazo{display:inline-flex;align-items:center;gap:5px;font-size:.74rem;font-weight:700;color:var(--c);white-space:nowrap}
      .pv-prazo.urg{background:color-mix(in srgb,var(--c) 15%,transparent);border-radius:999px;padding:3px 9px}
      .pv-novo-motivo{display:flex;gap:6px;margin-top:6px}
      .pv-novo-motivo[hidden]{display:none}
      .pv-novo-motivo.pv-novo-sit{flex-wrap:wrap}.pv-novo-motivo.pv-novo-sit input{flex:1 1 calc(100% - 60px)}.pv-novo-motivo.pv-novo-sit select{flex:1 1 100%;min-width:0}
      .pv-novo-motivo input{flex:1;min-width:0}
      .pv-st{max-width:150px;font-size:.68rem;padding:2px 8px;position:relative;vertical-align:middle}
      #pvPorSit .pv-st{max-width:none}
      .pv-rec{display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:flex-end;white-space:normal}
      .pv-rec-valor{display:flex;gap:6px;align-items:center}.pv-rec-valor input{width:120px;min-height:44px;background:#0d1117;border:1px solid var(--border);color:var(--text);border-radius:10px;padding:0 10px;font:inherit}
      .pv-msgml{border-color:#a855f755}
      .pv-edit-modelo{border:1.5px dashed #a855f777;border-radius:12px;padding:12px;margin:0 0 10px;display:flex;flex-direction:column;gap:8px}
      .pv-edit-modelo input:not([type=checkbox]),.pv-edit-modelo textarea{width:100%;background:#0d1117;border:1.5px solid var(--border);color:var(--text);border-radius:10px;padding:10px 12px;font:inherit;font-size:.86rem;line-height:1.45;box-sizing:border-box}
      .pv-edit-modelo input:not([type=checkbox]){min-height:44px}
      .pv-edit-modelo input:focus,.pv-edit-modelo textarea:focus{border-color:#a855f7;outline:none}
      .pv-edit-modelo label{white-space:nowrap}
      .pv-msg-barra{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}
      .pv-msg-barra select{flex:1 1 220px;min-height:44px}
      .pv-data-l{display:flex;align-items:center;gap:6px;font-size:.76rem;color:var(--text-muted);white-space:nowrap;line-height:1.6}
      .pv-data-l b{color:var(--text);font-weight:600}
      .pv-datas-ped{display:flex;gap:16px;flex-wrap:wrap;margin-top:4px}
      .pv-cfg-linha{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
      .pv-cfg-linha input[type=date]{min-height:44px;background:#0d1117;border:1.5px solid var(--border);color:var(--text);border-radius:10px;padding:0 10px;font:inherit}
      .pv-inicio-aviso{font-size:.78rem;color:var(--text-muted);margin:-4px 0 10px}
      .pv-inicio-aviso a{color:var(--primary)}
      .pv-full{display:inline-block;background:#16a34a;color:#fff;font-weight:800;font-size:.62rem;letter-spacing:.06em;line-height:1;padding:3px 7px;border-radius:6px;margin-left:6px;vertical-align:middle;box-shadow:0 0 0 1px #22c55e55}
      .pv-dh .pv-full{font-size:.72rem;padding:4px 9px}
      .pv-nota-ico{color:#f59e0b;font-size:.72rem;margin-left:4px;vertical-align:middle}
      .pv-nota-tip{position:fixed;z-index:1100;max-width:360px;padding:10px 12px;border-radius:12px;background:#1b2130;border:1px solid #f59e0b66;
        box-shadow:0 12px 30px rgba(0,0,0,.45);color:var(--text);font-size:.8rem;line-height:1.4;white-space:pre-wrap;pointer-events:none}
      .pv-nota-tip b{display:block;color:#f59e0b;font-size:.68rem;letter-spacing:.04em;text-transform:uppercase;margin-bottom:4px}display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
      .pv-seg button{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:8px 14px;border-radius:12px;border:1.5px solid var(--border);background:#161b23;color:var(--text-muted);font-weight:600;cursor:pointer}
      .pv-seg button i{color:var(--c)}
      .pv-seg button .n{background:color-mix(in srgb,var(--c) 22%,transparent);color:var(--text);border-radius:99px;padding:0 8px;font-size:.75rem}
      .pv-seg button.on{border-color:var(--c);color:var(--text);background:color-mix(in srgb,var(--c) 14%,#161b23)}
      .pv-btn.fin{background:#22c55e;border-color:#22c55e;color:#06210f;font-weight:700}
      .pv-sub .n.az{background:#0ea5e9}
      .pv-fin{position:absolute;left:0;right:0;bottom:0;background:#11151b;border-top:2px solid #22c55e;padding:16px 20px 18px;z-index:5;box-shadow:0 -18px 40px rgba(0,0,0,.45)}
      .pv-fin h4{margin:0 0 4px;font-size:1rem}
      .pv-fin-ops{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:12px 0}
      .pv-fin-op{display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;min-height:88px;padding:12px;border-radius:12px;border:1.5px solid var(--border);background:#161b23;color:var(--text);cursor:pointer}
      .pv-fin-op i{color:var(--c);font-size:1.2rem}.pv-fin-op b{font-size:.9rem}.pv-fin-op small{color:var(--text-muted);font-size:.72rem;line-height:1.3}
      .pv-fin-op.on{border-color:var(--c);background:color-mix(in srgb,var(--c) 14%,#161b23)}
      .pv-fin-det{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}
      .pv-fin-det .pv-campo{flex:1 1 200px}
      @media (max-width:560px){.pv-fin-ops{grid-template-columns:1fr}.pv-fin-op{min-height:56px}}
      .pv-destaque td{background:color-mix(in srgb,var(--primary) 16%,transparent);transition:background .8s var(--ss-chega)}
      .pv-st .tx{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .pv-st:hover{z-index:5}
      .pv-st:hover::after{content:attr(data-dica);position:absolute;left:0;bottom:calc(100% + 6px);background:#0b0f14;color:#e6edf3;border:1px solid color-mix(in srgb,var(--c) 60%,transparent);
        border-radius:8px;padding:6px 10px;font-size:.74rem;font-weight:600;white-space:normal;width:max-content;max-width:260px;box-shadow:0 8px 24px rgba(0,0,0,.45);
        animation:pvDica .18s var(--ss-chega,cubic-bezier(.2,.8,.2,1)) both;pointer-events:none}
      @keyframes pvDica{from{opacity:0;transform:translateY(4px) scale(.96)}to{opacity:1;transform:none}}
      .pv-ckb{display:inline-flex;align-items:center;gap:4px;font-size:.74rem;font-weight:700;color:#f59e0b;white-space:nowrap}
      .pv-ckb.ok{color:#22c55e}
      .pv-mot{font-size:.7rem;color:var(--text-muted);display:block;margin-top:2px}
      .pv-copy{background:none;border:0;color:var(--text-muted);cursor:pointer;padding:2px 5px;margin-left:4px;border-radius:6px;font-size:.82rem;vertical-align:1px;transition:color .15s,background .15s}
      .pv-copy:hover{color:var(--primary);background:rgba(230,194,0,.1)}
      .pv-copy.ok{color:#22c55e}
      .pv-loja{display:inline-flex;align-items:center;gap:4px;margin-left:8px;font-size:.66rem;font-weight:800;letter-spacing:.02em;color:#60a5fa;background:rgba(96,165,250,.12);border-radius:5px;padding:1px 6px;vertical-align:1px;white-space:nowrap}
      tr.urgente td:first-child{box-shadow:inset 3px 0 0 #ef4444}
      /* Rotina de sexta */
      .pv-rotina{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:10px}
      .pv-rotina button{display:flex;align-items:center;gap:8px;text-align:left;background:rgba(0,0,0,.18);border:1px solid rgba(245,158,11,.35);color:var(--text-main);border-radius:10px;padding:10px 12px;cursor:pointer;min-height:48px;font-size:.8rem;font-weight:600}
      .pv-rotina button b{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:#f59e0b;color:#000;font-size:.72rem;flex-shrink:0}
      .pv-rotina button:hover{background:rgba(245,158,11,.12)}
      .pv-sexta.off{background:var(--bg-card);border-color:var(--border);color:var(--text-main)}
      .pv-sexta.off .pv-rotina button{border-color:var(--border)}
      .pv-sexta.off .pv-rotina button b{background:var(--border);color:var(--text-main)}
      .pv-duas{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;margin-bottom:14px}
      .pv-duas>.card,.pv-sec>.card{overflow-x:auto;min-width:0}
      #abaProvas{min-width:0;max-width:100%}
      @media(max-width:1000px){.pv-duas{grid-template-columns:minmax(0,1fr)}}
      .pv-mini{width:100%;border-collapse:collapse;font-size:.8rem}
      .pv-mini th{text-align:left;font-size:.66rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);padding:6px 8px;border-bottom:1px solid var(--border)}
      .pv-mini td{padding:8px;border-bottom:1px solid var(--border);vertical-align:middle}
      .pv-mini tr:last-child td{border-bottom:0}
      .pv-mini .num{text-align:right;font-variant-numeric:tabular-nums}
      .pv-mini .trunc{max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .pv-indice{display:inline-flex;align-items:center;gap:6px;font-weight:700}
      .pv-indice i{display:inline-block;width:46px;height:6px;border-radius:3px;background:rgba(255,255,255,.08);overflow:hidden;position:relative}
      .pv-indice i::after{content:'';position:absolute;inset:0;width:var(--p);background:#22c55e;border-radius:3px}
      .pv-fase{border:1px dashed var(--border);border-radius:14px;padding:26px;text-align:center;color:var(--text-muted)}
      .pv-fase h3{color:var(--text-main);margin:8px 0 6px}
      .pv-fase ul{text-align:left;display:inline-block;margin:10px 0 0;line-height:1.8}
      /* Drawer: checklist, histórico, reincidência */
      .pv-ck{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px}
      @media(max-width:640px){.pv-ck{grid-template-columns:1fr}}
      .pv-ck div{display:flex;align-items:center;gap:8px;font-size:.82rem}
      .pv-ck .fa-circle-check{color:#22c55e}.pv-ck .fa-circle-xmark{color:#ef4444}.pv-ck .fa-circle-minus{color:var(--text-muted)}
      .pv-alerta{border-radius:10px;padding:9px 12px;font-size:.8rem;margin-bottom:10px;display:flex;gap:8px;align-items:flex-start}
      .pv-alerta.am{background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.4);color:#fbbf24}
      .pv-alerta.vm{background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.4);color:#fca5a5}
      .pv-ml{border-color:color-mix(in srgb,var(--c) 55%,transparent);background:linear-gradient(180deg,color-mix(in srgb,var(--c) 9%,transparent),transparent 70%),var(--bg-card)}
      .pv-fb-st{background:color-mix(in srgb,var(--c) 14%,#0f1319);border:1px solid color-mix(in srgb,var(--c) 50%,transparent);color:var(--text-main);border-radius:8px;padding:6px 8px;font-size:.78rem;min-height:34px}
      .pv-interno{border-style:dashed;border-color:rgba(148,163,184,.45);background:repeating-linear-gradient(135deg,rgba(148,163,184,.04) 0 10px,transparent 10px 20px),var(--bg-card)}
      .pv-ia{border-color:rgba(168,85,247,.45);background:linear-gradient(180deg,rgba(168,85,247,.07),transparent 60%),var(--bg-card)}
      .pv-ia-topo{display:flex;gap:14px;align-items:center;margin-bottom:12px}
      .pv-ia-gauge{width:84px;height:84px;border-radius:50%;flex-shrink:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:radial-gradient(closest-side,#14181f 78%,transparent 80% 100%),conic-gradient(var(--c) calc(var(--p)*1%),rgba(255,255,255,.08) 0)}
      .pv-ia-gauge b{font-size:1.25rem;color:var(--c)}.pv-ia-gauge span{font-size:.6rem;color:var(--text-muted)}
      .pv-ia-sec{margin-top:12px}.pv-ia-sec>b{font-size:.8rem;display:flex;gap:7px;align-items:center;margin-bottom:6px}
      .pv-ia-txt{white-space:pre-wrap;font-size:.84rem;line-height:1.5;background:#0f1319;border:1px solid var(--border);border-radius:8px;padding:10px 12px}
      .pv-ia-lista{margin:0;padding-left:20px;font-size:.84rem;line-height:1.55}
      .pv-ia-area{width:100%;min-height:150px;background:#0f1319;border:1px solid var(--border);color:var(--text-main);border-radius:8px;padding:10px 12px;font:inherit;font-size:.84rem;line-height:1.5;resize:vertical}
      .pv-hist{list-style:none;margin:0;padding:0 0 0 18px;border-left:2px solid var(--border)}
      .pv-hist li{position:relative;padding:0 0 12px 8px;font-size:.8rem}
      .pv-hist li::before{content:'';position:absolute;left:-25px;top:3px;width:10px;height:10px;border-radius:50%;background:var(--c,var(--border));border:2px solid #14181f}
      .pv-hist .q{font-size:.7rem;color:var(--text-muted)}
      .pv-hist .dif{font-size:.72rem;color:var(--text-muted);margin-top:2px;word-break:break-word}
    `;
    document.head.appendChild(st);
  }

  // ── Estrutura da aba ─────────────────────────────────────────────────────────────────────────────
  // Sub-abas (pedido do usuário): Visão geral · Provas · Análise IA · Prejuízos · Relatórios · Pendências e prazos · Configurações.
  // As de fases futuras aparecem marcadas ("fase 4/5/7") e explicam o que vem — implementação em fases, pedido do usuário.
  const SUBABAS = [
    ['geral', 'fa-gauge-high', 'Visão geral'], ['provas', 'fa-folder-open', 'Prova / abrir chamado'], ['ia', 'fa-wand-magic-sparkles', 'Análise IA'],
    ['aguardando', 'fa-truck-ramp-box', 'Aguardando devolução'], ['finalizados', 'fa-flag-checkered', 'Finalizados'], ['prejuizos', 'fa-sack-dollar', 'Prejuízos'], ['anuncios', 'fa-rectangle-list', 'Anúncios'], ['relatorios', 'fa-chart-column', 'Relatórios'], ['pendencias', 'fa-hourglass-half', 'Pendências e prazos'],
    ['config', 'fa-gear', 'Configurações', 7],
  ];
  // Tooltip das anotações internas: um só elemento, segue o mouse; aparece com ss-pop (sem atraso — Doherty)
  function instalarNotaHover(raiz) {
    let tip = null, linha = null;
    const pos = (e) => { if (!tip) return; const w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.min(e.clientX + 16, innerWidth - w - 8) + 'px'; tip.style.top = (e.clientY + 18 + h > innerHeight ? e.clientY - h - 12 : e.clientY + 18) + 'px'; };
    const some = () => { if (tip) tip.remove(); tip = null; linha = null; };
    raiz.addEventListener('mouseover', (e) => {
      const tr = e.target.closest('tr[data-nota]');
      if (tr === linha) return; some(); if (!tr) return;
      linha = tr; tip = document.createElement('div'); tip.className = 'pv-nota-tip ss-pop';
      tip.innerHTML = '<b><i class="fas fa-lock"></i> Anotações internas</b>'; tip.appendChild(document.createTextNode(tr.dataset.nota));
      document.body.appendChild(tip); pos(e);
    });
    raiz.addEventListener('mousemove', pos);
    raiz.addEventListener('mouseleave', some);
    window.addEventListener('scroll', some, { passive: true });
  }

  function montar() {
    const raiz = document.getElementById('abaProvas');
    const periodos = [['semana', 'Esta semana'], ['semana_passada', 'Semana passada'], ['mes', 'Este mês'], ['90', '90 dias'], ['tudo', 'Tudo']]
      .map(([k, t]) => `<button class="pv-per ss-press" data-per="${k}" onclick="ProvasDev.periodo('${k}')">${t}</button>`).join('');
    raiz.innerHTML = `
      <nav class="pv-sub" role="tablist">${SUBABAS.map(([k, ic, t, fase]) => `<button class="ss-press" data-sub="${k}" role="tab" onclick="ProvasDev.subaba('${k}')"><i class="fas ${ic}"></i>${t}${fase ? `<span class="fase">fase ${fase}</span>` : ''}${k === 'pendencias' ? '<span class="n" id="pvSubPend" hidden></span>' : ''}${k === 'aguardando' ? '<span class="n az" id="pvSubAg" hidden></span>' : ''}</button>`).join('')}</nav>
      <div class="pv-barra" id="pvBarraFiltros">
        <button class="pv-btn pri alvo-fitts ss-press" onclick="ProvasDev.nova()"><i class="fas fa-plus ss-sec"></i> Nova ocorrência</button>
        ${periodos}
        <input type="date" id="pvDe" title="De" onchange="ProvasDev.datas()"> <input type="date" id="pvAte" title="Até" onchange="ProvasDev.datas()">
        <select id="pvLojaF" onchange="ProvasDev.filtrar()"><option value="">Todas as lojas</option></select>
        <form class="pv-loc" onsubmit="event.preventDefault();ProvasDev.localizar(this)" role="search">
          <input id="pvLocNum" inputmode="numeric" autocomplete="off" placeholder="Buscar venda pelo nº do pedido" aria-label="Buscar venda pelo número do pedido, pacote ou reclamação" title="Nº do pedido, do pacote, do envio ou da reclamação — Enter">
          <button class="pv-btn pri alvo-fitts ss-press" title="Buscar"><i class="fas fa-magnifying-glass ss-sec"></i></button>
        </form>
      </div>

      <section class="pv-sec" data-sec="geral">
        <div id="pvSexta"></div>
        <div class="pv-pends" id="pvPends"></div>
        <div class="pv-inicio-aviso" id="pvInicioAviso"></div><div class="pv-kpis" id="pvKpis"></div>
        <div class="pv-graf">
          <div class="card ss-pop"><h4>Prejuízo por loja</h4><div id="pvPorLoja"></div></div>
          <div class="card ss-pop"><h4>Prejuízo por produto</h4><div id="pvPorProduto"></div></div>
          <div class="card ss-pop"><h4>Evolução mensal (12 meses)</h4><div id="pvMensal"></div>
            <div class="pv-leg"><span><b style="background:var(--red)"></b>Prejuízo confirmado</span><span><b style="background:#22c55e"></b>Recuperado</span></div></div>
        </div>
        <div class="pv-duas">
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-triangle-exclamation" style="color:var(--red)"></i> Anúncios que mais geram devolução</h4><div id="pvAnuncios"></div></div>
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-folder-minus" style="color:#f59e0b"></i> Reclamações abertas sem prova <small id="pvSemProvaN" class="pv-ajuda"></small></h4><div id="pvSemProva"></div></div>
        </div>
      </section>

      <section class="pv-sec" data-sec="provas" hidden>
        <div class="pv-barra">
          <select id="pvStatusF" onchange="ProvasDev.filtrar()" title="Filtra por status — inclui os personalizados"><option value="">Todos os status</option></select>
          <select id="pvMotivoF" onchange="ProvasDev.filtrar()"><option value="">Todos os motivos</option></select>
          <select id="pvPendF" onchange="ProvasDev.filtrar()"><option value="">Todas</option><option value="incompletas">Provas incompletas</option>
            <option value="urgentes">Prazo próximo / vencido</option><option value="aguardando">Aguardando resultado</option><option value="prejuizo_sem_contestacao">Prejuízo sem contestação</option><option value="encerradas_ml">Encerradas no ML (confirmar)</option><option value="aguardando_voce">Criadas pelo sistema — sem prova</option></select>
          <input type="search" id="pvBusca" placeholder="Pedido, SKU, anúncio, comprador…" style="min-width:180px;flex:1" oninput="ProvasDev.buscar()">
          <button class="pv-btn alvo-fitts ss-press" id="pvBtnLote" disabled onclick="ProvasDev.pdfSelecionadas()"><i class="fas fa-file-pdf"></i> <span>PDF das marcadas</span></button>
          <button class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.pdfPeriodo()" title="Todas as ocorrências do filtro, cada uma em página nova"><i class="fas fa-file-arrow-down"></i> PDF do filtro</button>
          <button class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.excel()" title="Planilha com as ocorrências do filtro + resumos"><i class="fas fa-file-excel"></i> Excel</button>
        </div>
        <div class="card">
          <div class="card-header"><h3><i class="fas fa-folder-open"></i> Ocorrências <small id="pvSub" style="font-weight:400;color:var(--text-muted);font-size:.78rem"></small></h3></div>
          <div class="table-responsive">
            <table class="data-table ss-linhas" id="pvTabela">
              <thead><tr><th style="width:34px"><input type="checkbox" id="pvTodas" title="Marcar todas" onchange="ProvasDev.marcarTodas(this.checked)"></th>
                <th>Pedido</th><th>Anúncio / motivo</th><th>Status</th><th>Reclamação / chamado</th><th>Prazo</th><th>Checklist</th><th class="tbl-num">Prejuízo / recup.</th><th>Evid.</th><th style="width:50px"></th></tr></thead>
              <tbody id="pvCorpo"><tr><td colspan="10" class="pv-vazio">Carregando…</td></tr></tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="pv-sec" data-sec="aguardando" hidden>
        <div class="card">
          <div class="card-header"><h3><i class="fas fa-truck-ramp-box" style="color:#0ea5e9"></i> Aguardando devolução <small class="pv-ajuda" id="pvAgSub"></small></h3></div>
          <div class="pv-ajuda" style="padding:0 16px 8px">Chamados decididos como devolução do produto. Confira se chegou: <b>Recebi o produto</b> pergunta se teve prejuízo (sem prejuízo → Devolução recebida; com prejuízo → lança o valor e vai para Prejuízo); <b>Não chegou</b> abre o Finalizar para registrar o prejuízo. Mostra todos, de qualquer período.</div>
          <div class="table-responsive"><table class="data-table ss-linhas">
            <thead><tr><th>Pedido</th><th>Anúncio / motivo</th><th>Reclamação / chamado</th><th>Aguardando há</th><th>Desde</th><th style="width:300px"></th></tr></thead>
            <tbody id="pvAgCorpo"><tr><td colspan="6" class="pv-vazio">Carregando…</td></tr></tbody></table></div>
        </div>
      </section>

      <section class="pv-sec" data-sec="finalizados" hidden>
        <nav class="pv-seg" id="pvFinSeg" role="tablist"></nav>
        <div class="pv-barra">
          <select id="pvFinStatusF" onchange="ProvasDev.filtrar()" title="Status final"><option value="">Todos os status finais</option></select>
          <input type="search" id="pvFinBusca" placeholder="Pedido, SKU, anúncio, comprador…" style="min-width:220px;flex:1" oninput="ProvasDev.buscar()">
          <button class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.pdfFinalizados()"><i class="fas fa-file-arrow-down"></i> PDF dos finalizados</button>
        </div>
        <div class="card">
          <div class="card-header"><h3><i class="fas fa-flag-checkered"></i> Ocorrências finalizadas <small class="pv-ajuda" id="pvFinSub"></small></h3></div>
          <div class="table-responsive"><table class="data-table ss-linhas">
            <thead><tr><th>Pedido</th><th>Anúncio / motivo</th><th>Status final</th><th>Reclamação / chamado</th><th>Conclusão</th><th class="tbl-num">Prejuízo</th><th class="tbl-num">Recuperado</th><th>Evid.</th><th style="width:50px"></th></tr></thead>
            <tbody id="pvFinCorpo"><tr><td colspan="9" class="pv-vazio">Carregando…</td></tr></tbody></table></div>
        </div>
      </section>

      <section class="pv-sec" data-sec="prejuizos" hidden>
        <div class="pv-kpis" id="pvKpisDinheiro"></div>
        <div class="pv-duas">
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-store"></i> Índice de recuperação por loja</h4><div id="pvIndLoja"></div></div>
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-box"></i> Índice de recuperação por produto</h4><div id="pvIndProduto"></div></div>
        </div>
        <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-tags"></i> Prejuízo por motivo</h4><div id="pvPorMotivo"></div></div>
      </section>

      <section class="pv-sec" data-sec="anuncios" hidden>
        <div class="pv-barra">
          <input type="search" id="pvAnBusca" placeholder="Anúncio (MLB), SKU ou título…" style="min-width:220px;flex:1" oninput="ProvasDev.buscarAnuncios()">
          <label class="pv-ajuda" style="display:flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="pvAnTodos" onchange="ProvasDev.carregarAnuncios()"> mostrar anúncios sem problema</label>
          <button class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.excelAnuncios()"><i class="fas fa-file-excel"></i> Excel</button>
          <button class="pv-btn pri alvo-fitts ss-press" onclick="ProvasDev.anotarErro()"><i class="fas fa-plus ss-sec"></i> Anotar erro de anúncio</button>
        </div>
        <div class="pv-alerta am" style="margin-bottom:12px"><i class="fas fa-robot"></i><div>Esta tabela e as anotações de erro também ficam disponíveis para o <b>Claude Code</b> (MCP): ele lê os anúncios com problema e os erros anotados, e pode sugerir e registrar correções com a sua aprovação.</div></div>
        <div class="pv-kpis" id="pvAnKpis"></div>
        <div class="card" style="margin-bottom:14px">
          <div class="card-header"><h3><i class="fas fa-rectangle-list"></i> Anúncios — vendas, cancelamentos, devoluções e prejuízo <small class="pv-ajuda" id="pvAnSub"></small></h3></div>
          <div class="table-responsive"><table class="data-table ss-linhas" id="pvAnTab">
            <thead><tr><th>Anúncio</th><th class="tbl-num">Vendas</th><th class="tbl-num">Cancelados</th><th class="tbl-num">Devoluções</th><th>Motivo mais comum</th><th class="tbl-num">Prejuízo</th><th>Diagnóstico</th><th>Erros</th><th style="width:70px"></th></tr></thead>
            <tbody id="pvAnCorpo"><tr><td colspan="9" class="pv-vazio">Carregando…</td></tr></tbody></table></div>
        </div>
        <div class="card">
          <div class="card-header"><h3><i class="fas fa-bug"></i> Erros anotados nos anúncios <small class="pv-ajuda" id="pvFbSub"></small></h3></div>
          <div class="table-responsive"><table class="data-table ss-linhas"><thead><tr><th>Anúncio</th><th>Categoria</th><th>Erro encontrado</th><th>Origem</th><th>Status</th><th>Correção</th></tr></thead>
            <tbody id="pvFbCorpo"></tbody></table></div>
        </div>
      </section>

      <section class="pv-sec" data-sec="pendencias" hidden>
        <div class="pv-pends" id="pvPends2"></div>
        <div class="pv-barra">
          <input type="search" id="pvPendBusca" class="alvo-fitts" placeholder="Procurar pedido, reclamação, anúncio, loja…" style="min-width:260px;flex:1" oninput="ProvasDev.buscarPend()" aria-label="Procurar pedidos nas pendências">
          <small class="pv-ajuda" id="pvPendBuscaSub"></small>
        </div>
        <div class="pv-duas">
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-hourglass-half"></i> Em análise — fazer as provas <small class="pv-ajuda">— faça as provas aqui; prova pronta vai para "Prova / abrir chamado"</small></h4><div id="pvPrazos"></div></div>
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-fire" style="color:var(--red)"></i> Reclamações com prazo e <u>sem prova</u></h4><div id="pvSemProvaPrazo"></div></div>
        </div>
      </section>

      <section class="pv-sec" data-sec="ia" hidden>
        <div class="pv-alerta am" style="margin-bottom:14px"><i class="fas fa-shield-halved"></i><div><b>Como a IA trabalha:</b> usa só o que está registrado na ocorrência (textos, reclamação do ML, legendas e até 4 fotos). Não inventa fatos e não garante vitória — a decisão é do Mercado Livre. A % é de a <b>documentação</b> estar completa, nunca chance de ganhar, e fica limitada pelo checklist. Revise sempre antes de enviar.</div></div>
        <div class="card">
          <div class="card-header"><h3><i class="fas fa-wand-magic-sparkles"></i> Ocorrências abertas <small class="pv-ajuda" id="pvIaSub"></small></h3></div>
          <div class="table-responsive"><table class="data-table ss-linhas" id="pvIaTab">
            <thead><tr><th>Pedido</th><th>Anúncio / motivo</th><th>Status</th><th>Reclamação / chamado</th><th>Prazo</th><th>Checklist</th><th>Última análise</th><th style="width:150px"></th></tr></thead>
            <tbody id="pvIaCorpo"></tbody></table></div>
        </div>
      </section>
      <section class="pv-sec" data-sec="relatorios" hidden>
        <div class="pv-barra">
          <button class="pv-btn pri alvo-fitts ss-press" onclick="ProvasDev.excel()"><i class="fas fa-file-excel ss-sec"></i> Baixar Excel do período</button>
          <span class="pv-ajuda">7 abas: ocorrências (todos os campos), por loja, por produto, por motivo, mês a mês, compradores e anúncios reincidentes — respeita período e loja acima.</span>
        </div>
        <h4 class="pv-h4" id="pvCompTit"><i class="fas fa-scale-balanced"></i> Comparativo mensal</h4>
        <div class="pv-kpis" id="pvComp"></div>
        <div class="card ss-pop" style="padding:14px 16px;margin-bottom:14px"><h4 class="pv-h4"><i class="fas fa-warehouse" style="color:#16a34a"></i> Full × não Full <small class="pv-ajuda">no período escolhido</small></h4><div id="pvPorFull"></div></div>
        <div class="card ss-pop" style="padding:14px 16px;margin-bottom:14px"><h4 class="pv-h4"><i class="fas fa-tags"></i> Por status <small class="pv-ajuda" id="pvPorSitSub">no período escolhido — levantamento do mês</small></h4><div id="pvPorSit"></div></div>
        <div class="card ss-pop" style="padding:14px 16px;margin-bottom:14px"><h4 class="pv-h4"><i class="fas fa-calendar-days"></i> Mês a mês (12 meses)</h4><div id="pvMesAMes"></div></div>
        <div class="pv-duas">
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-user-clock" style="color:#f59e0b"></i> Compradores reincidentes <small class="pv-ajuda">2+ devoluções no período</small></h4><div id="pvReincCompr"></div></div>
          <div class="card ss-pop" style="padding:14px 16px"><h4 class="pv-h4"><i class="fas fa-repeat" style="color:var(--red)"></i> Anúncios com devolução repetida</h4><div id="pvReincAnun"></div></div>
        </div>
      </section>
      <section class="pv-sec" data-sec="config" hidden>
        <div class="card ss-pop pv-cfg" style="padding:16px 18px;margin-bottom:14px;max-width:760px">
          <h4 class="pv-h4"><i class="fas fa-flag" style="color:var(--primary)"></i> Início do controle</h4>
          <div class="pv-ajuda" style="margin-bottom:10px">A partir desta data contam: indicadores da Visão geral e de Prejuízos, "Reclamações abertas sem prova", Pendências e a criação automática de ocorrências. Reclamações anteriores ficam guardadas no histórico (Relatórios, Finalizados e Excel), mas não são mais cobradas.</div>
          <form class="pv-cfg-linha" onsubmit="event.preventDefault();ProvasDev.salvarInicio(this)">
            <input type="date" id="pvCfgInicio" aria-label="Data de início do controle">
            <button class="pv-btn pri alvo-fitts ss-press"><i class="fas fa-floppy-disk ss-sec"></i> Salvar</button>
            <button type="button" class="pv-btn alvo-fitts ss-press" onclick="document.getElementById('pvCfgInicio').value='';ProvasDev.salvarInicio(this.form)" title="Contar todo o histórico">Sem data (tudo)</button>
            <span class="pv-ajuda" id="pvCfgInicioTxt"></span>
          </form>
        </div>
        <div class="pv-fase ss-pop"><i class="fas fa-gear" style="font-size:2rem;color:var(--primary)"></i><h3>Próximas automações — fase 7</h3>
          <ul><li>Dias de validade do link de evidência</li><li>Backup das evidências fora do servidor</li></ul></div>
      </section>

      <div class="pv-fundo" id="pvFundo" hidden onclick="ProvasDev.fechar()"></div>
      <aside class="pv-drawer" id="pvDrawer" hidden aria-label="Ocorrência"></aside>`;
    instalarNotaHover(raiz);
  }
  function fase(k, n, titulo, ic, itens) {
    return `<section class="pv-sec" data-sec="${k}" hidden><div class="pv-fase ss-pop"><i class="fas ${ic}" style="font-size:2rem;color:var(--primary)"></i>
      <h3>${titulo} — fase ${n}</h3><div>Entra depois que as fases 1–3 (cadastro, PDF, status e prejuízos) forem aprovadas.</div>
      <ul>${itens.map((t) => `<li>${t}</li>`).join('')}</ul></div></section>`;
  }

  async function carregarLojas() {
    try {
      const l = await DB.getLojas();
      S.lojas = (Array.isArray(l) ? l : (l && (l.lojas || l.stores)) || []).map((x) => ({ id: String(x.id ?? x.store_id), nome: x.nickname || x.nome || x.name || String(x.id) }));
    } catch (_) { S.lojas = []; }
    const sel = document.getElementById('pvLojaF');
    sel.innerHTML = '<option value="">Todas as lojas</option>' + S.lojas.map((l) => `<option value="${esc(l.id)}">${esc(l.nome)}</option>`).join('');
  }

  function aplicarPeriodo(chave) {
    S.filtros.periodo = chave;
    const [de, ate] = periodo(chave);
    S.filtros.de = de; S.filtros.ate = ate;
    document.getElementById('pvDe').value = de; document.getElementById('pvAte').value = ate;
    document.querySelectorAll('.pv-per').forEach((b) => b.classList.toggle('on', b.dataset.per === chave));
  }
  const val = (id) => (document.getElementById(id) || {}).value || '';
  // Filtro de status: valor "k" = status base (todos os nomes que funcionam como ele); "sit:chave" = um status personalizado.
  const filtroStatus = (v) => (v.startsWith('sit:') ? { situacao: v.slice(4), status: (SITUACOES[v.slice(4)] || {}).status_base || '' } : { status: v, situacao: '' });
  const params = () => ({ de: S.filtros.de, ate: S.filtros.ate, store_id: val('pvLojaF'), ...filtroStatus(val('pvStatusF')), motivo: val('pvMotivoF'),
    pendencia: val('pvPendF'), q: val('pvBusca').trim() });

  // Preenche os selects de status: um grupo por status base ("todos") + cada status personalizado dele.
  function atualizarFiltroStatus() {
    const monta = (id, bases, todos) => {
      const f = document.getElementById(id); if (!f) return;
      const v = f.value;
      f.innerHTML = `<option value="">${todos}</option>` + bases.map((k) => {
        const extras = Object.entries(SITUACOES).filter(([c, x]) => x.status_base === k && c !== k);
        if (!extras.length) return `<option value="${k}">${esc(ST[k].label)}</option>`;
        return `<optgroup label="${esc(ST[k].label)}"><option value="${k}">${esc(ST[k].label)} — todos</option>
          ${extras.map(([c, x]) => `<option value="sit:${esc(c)}">${esc(x.label)}</option>`).join('')}</optgroup>`;
      }).join('');
      f.value = [...f.options].some((o) => o.value === v) ? v : '';
    };
    monta('pvStatusF', Object.keys(ST), 'Todos os status');
    monta('pvFinStatusF', FECHADOS, 'Todos os status finais');
  }

  function atualizarFiltroMotivo() {
    const f = document.getElementById('pvMotivoF'); if (!f) return;
    const v = f.value;
    f.innerHTML = '<option value="">Todos os motivos</option>' + Object.entries(MOTIVOS).map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('');
    f.value = v;
  }
  function situacaoMudou(sel) {
    const box = document.getElementById('pvNovaSit');
    if (sel.value !== '__novo__') { box.hidden = true; S.sitAnterior = sel.value; statusMudou(); return; }
    box.hidden = false; box.classList.remove('ss-pop'); void box.offsetWidth; box.classList.add('ss-pop');
    document.getElementById('pvNovaSitBase').value = (SITUACOES[S.sitAnterior] && SITUACOES[S.sitAnterior].status_base) || 'em_analise';
    document.getElementById('pvNovaSitTxt').focus();
  }
  function cancelarSituacao() {
    document.getElementById('pvNovaSit').hidden = true;
    document.getElementById('pvStatus').value = S.sitAnterior || (S.atual && (S.atual.situacao || S.atual.status)) || 'em_analise';
  }
  async function salvarSituacao() {
    const input = document.getElementById('pvNovaSitTxt'), nome = input.value.trim();
    if (nome.length < 3) { input.focus(); return toast('aviso', 'Nome curto demais', 'Escreva o status com 3 a 30 letras.'); }
    try {
      const r = await UX.aguardar(document.querySelector('#pvNovaSit .pri'), DB.criarSituacaoProva(nome, document.getElementById('pvNovaSitBase').value));
      if (r && r.error) throw new Error(r.error);
      SITUACOES = r.situacoes; atualizarFiltroStatus();
      const sel = document.getElementById('pvStatus');
      sel.innerHTML = opcoesSituacao(r.chave); sel.value = r.chave; S.sitAnterior = r.chave;
      document.getElementById('pvNovaSit').hidden = true; input.value = '';
      sel.classList.add('ss-pop'); statusMudou();
      toast('', r.existente ? 'Status já existia' : 'Status adicionado', `${esc(r.label)} — selecionado. Clique em Salvar.`);
    } catch (e) { toast('erro', 'Não adicionou', esc(e.message)); }
  }
  function motivoMudou(sel) {
    const box = document.getElementById('pvNovoMotivo');
    if (sel.value !== '__novo__') { box.hidden = true; carregarModelosRec(); return; }
    box.hidden = false; box.classList.remove('ss-pop'); void box.offsetWidth; box.classList.add('ss-pop');
    document.getElementById('pvNovoMotivoTxt').focus();
  }
  function cancelarMotivo() {
    document.getElementById('pvNovoMotivo').hidden = true;
    document.getElementById('pvMotivo').value = (S.atual && S.atual.motivo) || '';
  }
  async function salvarMotivo() {
    const input = document.getElementById('pvNovoMotivoTxt');
    const nome = input.value.trim();
    if (nome.length < 3) { input.focus(); return toast('aviso', 'Nome curto demais', 'Escreva o motivo com pelo menos 3 letras.'); }
    try {
      const r = await UX.aguardar(document.querySelector('#pvNovoMotivo .pri'), DB.criarMotivoProva(nome));
      if (r && r.error) throw new Error(r.error);
      MOTIVOS = r.motivos; atualizarFiltroMotivo();
      const sel = document.getElementById('pvMotivo');
      sel.innerHTML = opcoesMotivo(r.chave); sel.value = r.chave;
      document.getElementById('pvNovoMotivo').hidden = true; input.value = '';
      sel.classList.add('ss-pop'); carregarModelosRec();
      toast('', r.existente ? 'Motivo já existia' : 'Motivo adicionado', `${esc(r.label)} — selecionado. Clique em Salvar.`);
    } catch (e) { toast('erro', 'Não adicionou', esc(e.message)); }
  }

  function mostrarInicio(d) {
    const i = document.getElementById('pvCfgInicio'); if (i) i.value = d || '';
    const t = document.getElementById('pvCfgInicioTxt'); if (t) t.textContent = d ? `Hoje valendo: ${dataBR(d)}` : 'Hoje valendo: todo o histórico';
  }
  function subaba(k) {
    S.aba = k;
    document.querySelectorAll('.pv-sub button').forEach((b) => b.classList.toggle('on', b.dataset.sub === k));
    document.querySelectorAll('.pv-sec').forEach((sec) => { sec.hidden = sec.dataset.sec !== k; });
    // filtros de período/loja só fazem sentido onde há dados filtráveis
    const barra = document.getElementById('pvBarraFiltros');
    barra.style.display = ['ia', 'config'].includes(k) ? 'none' : '';
    barra.classList.toggle('so-nova', k === 'pendencias');   // pendências não dependem do período
    if (k === 'anuncios' && document.getElementById('pvAnCorpo')) carregarAnuncios();
    if (k === 'config') DB.getProvasConfig().then((r) => r && !r.error && mostrarInicio(r.inicio_controle)).catch(() => null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    history.replaceState(null, '', `#provas${k === 'geral' ? '' : '/' + k}`);
  }

  async function recarregar() {
    const p = params();
    try {
      const per = { de: p.de, ate: p.ate, store_id: p.store_id };
      // Aba Provas = só abertas (a não ser que o filtro de status escolha um status de encerramento); Finalizados à parte.
      const fase = SEM_PEND.includes(p.status) ? '' : 'abertas';
      const pFin = { de: p.de, ate: p.ate, store_id: p.store_id, q: val('pvFinBusca').trim(), ...filtroStatus(val('pvFinStatusF')), fase: 'finalizadas' };
      const [lista, ind, pend, rel, fin, ag] = await Promise.all([DB.getProvas({ ...p, fase }), DB.getProvasIndicadores(per), DB.getProvasPendencias(), DB.getProvasRelatorios(per), DB.getProvas(pFin),
        DB.getProvas({ store_id: p.store_id, fase: AG_DEV })]);
      S.finalizados = fin.itens || []; S.aguardando = ag.itens || [];
      S.abertas = lista.itens || [];
      S.itens = filtrandoProvas(p) ? S.abertas : S.abertas.filter((o) => ATEND.includes(o.status));
      S.ind = ind; S.pend = pend;
      if (lista.motivos) { MOTIVOS = lista.motivos; atualizarFiltroMotivo(); }
      if (lista.situacoes) { SITUACOES = lista.situacoes; atualizarFiltroStatus(); }
      const ids = new Set(S.itens.map((i) => String(i.id)));
      [...S.sel].forEach((id) => { if (!ids.has(id)) S.sel.delete(id); });
      renderKpis(ind); renderGraficos(ind); renderTabela(); renderSexta(pend); renderPendencias(pend); renderControle(ind); renderPrejuizos(ind); renderRelatorios(rel); renderFinalizados(); renderAguardando();
      if (S.aba === 'anuncios') carregarAnuncios();
      atualizarBadge(pend);
    } catch (e) {
      document.getElementById('pvCorpo').innerHTML = `<tr><td colspan="10" class="pv-vazio">Erro ao carregar: ${esc(e.message)}</td></tr>`;
    }
  }

  function renderKpis(i) {
    const k = (l, v, s, c) => `<div class="pv-kpi ss-pop"${c ? ` style="--c:${c}"` : ''}><div class="l">${l}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
    const pct = i.total_devolucoes ? Math.round(i.ocorrencias / i.total_devolucoes * 100) : 0;
    S.inicioControle = i.inicio_controle || null;
    const aviso = document.getElementById('pvInicioAviso');
    if (aviso) aviso.innerHTML = S.inicioControle ? `<i class="fas fa-flag"></i> Contando a partir de <b>${dataBR(S.inicioControle)}</b> (início do controle) · <a href="#" onclick="ProvasDev.subaba('config');return false">mudar</a>` : '';
    const suc = i.sucesso_contestacao || {};
    document.getElementById('pvKpis').innerHTML = [
      k('Total de devoluções', (i.total_devolucoes || 0).toLocaleString('pt-BR'), 'reclamações/devoluções do ML no período'),
      k('Ocorrências documentadas', i.ocorrencias, `${pct}% das devoluções com prova`, '#3b82f6'),
      k('Contestações', i.contestacoes, suc.taxa_pct != null ? `${String(suc.taxa_pct).replace('.', ',')}% ganhas (${suc.recuperadas} de ${suc.recuperadas + suc.perdidas})` : 'chamados abertos no ML', '#a855f7'),
      k('Afetaram a reputação', i.afetaram_reputacao || 0, 'reclamações que contaram contra a loja', i.afetaram_reputacao ? 'var(--red)' : null),
      k('Prejuízo confirmado', BRL(i.prejuizo_confirmado), 'perda consolidada', 'var(--red)'),
      k('Valor recuperado', BRL(i.valor_recuperado), 'voltou para o caixa', '#22c55e'),
      k('Saldo de prejuízo', BRL(i.saldo_prejuizo), 'prejuízo − recuperado', i.saldo_prejuizo > 0 ? 'var(--red)' : '#22c55e'),
    ].join('');
    document.getElementById('pvKpisDinheiro').innerHTML = [
      k('Prejuízo confirmado', BRL(i.prejuizo_confirmado), 'perda consolidada no período', 'var(--red)'),
      k('Valor recuperado', BRL(i.valor_recuperado), 'voltou para o caixa', '#22c55e'),
      k('Saldo de prejuízo', BRL(i.saldo_prejuizo), 'prejuízo − recuperado', i.saldo_prejuizo > 0 ? 'var(--red)' : '#22c55e'),
      k('Índice de recuperação', i.indice_recuperacao == null ? '—' : `${String(i.indice_recuperacao).replace('.', ',')}%`, 'recuperado ÷ (recuperado + prejuízo)', '#22c55e'),
    ].join('');
  }

  function barras(lista, campoNome) {
    const max = Math.max(...lista.map((x) => Number(x.prejuizo) || 0), 1);
    if (!lista.length || !lista.some((x) => Number(x.prejuizo) > 0)) return '<div class="pv-ajuda">Nenhum prejuízo confirmado no período.</div>';
    return lista.filter((x) => Number(x.prejuizo) > 0).slice(0, 8).map((x) => `<div class="pv-bar" title="${esc(x[campoNome])} — ${x.ocorrencias} ocorrência(s)">
      <span class="nm">${esc(x[campoNome])}</span><span class="tr"><i style="width:${Math.max(3, Number(x.prejuizo) / max * 100)}%"></i></span><span class="vl">${BRL(x.prejuizo)}</span></div>`).join('');
  }
  function renderGraficos(i) {
    document.getElementById('pvPorLoja').innerHTML = barras(i.por_loja || [], 'loja');
    document.getElementById('pvPorProduto').innerHTML = barras(i.por_produto || [], 'produto');
    // 12 meses fixos (mês sem ocorrência = zero), terminando no mês do "até" (ou o atual)
    const fim = new Date((S.filtros.ate || hojeSP()) + 'T12:00:00');
    const meses = [];
    for (let k = 11; k >= 0; k--) { const d = new Date(fim.getFullYear(), fim.getMonth() - k, 1); meses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
    const por = Object.fromEntries((i.mensal || []).map((m) => [m.mes, m]));
    const max = Math.max(...meses.map((m) => Math.max(Number(por[m]?.prejuizo) || 0, Number(por[m]?.recuperado) || 0)), 1);
    const nomes = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    document.getElementById('pvMensal').innerHTML = `<div class="pv-mes">${meses.map((m, idx) => {
      const p = Number(por[m]?.prejuizo) || 0, r = Number(por[m]?.recuperado) || 0;
      return `<div class="col" title="${nomes[Number(m.slice(5)) - 1]}/${m.slice(2, 4)} — prejuízo ${BRL(p)} · recuperado ${BRL(r)}">
        <div class="barras"><i style="height:${p ? Math.max(3, p / max * 100) : 0}%;background:var(--red);animation-delay:${idx * 30}ms"></i><i style="height:${r ? Math.max(3, r / max * 100) : 0}%;background:#22c55e;animation-delay:${idx * 30 + 15}ms"></i></div>
        <span class="m">${nomes[Number(m.slice(5)) - 1]}</span></div>`; }).join('')}</div>`;
  }

  // Controle de perdas (Visão geral): anúncios que mais geram devolução + devoluções ainda sem prova
  function renderControle(i) {
    const an = i.anuncios_devolucao || [];
    document.getElementById('pvAnuncios').innerHTML = !an.length ? '<div class="pv-ajuda">Sem devoluções no período.</div>' : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Anúncio</th><th class="num">Devol.</th><th class="num">Taxa</th><th>Motivo mais comum</th><th class="num">Provas</th></tr></thead><tbody>
      ${an.map((a) => `<tr><td class="trunc" title="${esc(a.titulo || '')}">${esc(a.titulo || a.item_id)}<span class="pv-mot">${esc(a.item_id)} · ${esc(a.loja || '')}</span></td>
        <td class="num"><b>${a.devolucoes}</b></td><td class="num" style="color:${Number(a.taxa_pct) >= 10 ? 'var(--red)' : 'inherit'};font-weight:700">${a.taxa_pct != null ? String(a.taxa_pct).replace('.', ',') + '%' : '—'}</td>
        <td class="trunc" style="max-width:170px" title="${esc(a.motivo_comum || '')}">${esc(a.motivo_comum || '—')}</td><td class="num">${a.provas}</td></tr>`).join('')}</tbody></table>`;
    const sp = i.sem_prova || [];
    document.getElementById('pvSemProvaN').textContent = sp.length ? `· ${sp.length}${sp.length >= 30 ? '+' : ''}` : '';
    document.getElementById('pvSemProva').innerHTML = !sp.length ? '<div class="pv-ajuda">Nenhuma reclamação aberta sem prova no período. ✅</div>' : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Pedido</th><th>Anúncio / motivo</th><th>Reclamação / chamado</th><th class="num">Valor</th><th></th></tr></thead><tbody>
      ${sp.slice(0, 12).map((r) => `<tr><td><code>${esc(r.order_id)}</code>${btnCopiar(r.order_id)}${fullTag(r)}${lojaTag(r.loja)}<span class="pv-mot">${dataBR(r.data)} · ${r.status === 'opened' ? '<b style="color:#f59e0b">aberta</b>' : r.status === 'closed' ? 'encerrada' : esc(r.status || '')}</span></td>
        <td class="trunc" title="${esc(r.titulo || '')}">${esc(r.titulo || '—')}<span class="pv-mot">${esc(r.motivo || '')}</span></td><td>${datasChamado({ data_reclamacao: r.data })}</td><td class="num">${BRL(r.amount)}</td>
        <td><button class="pv-btn ss-press" style="padding:5px 10px;min-height:34px;font-size:.76rem" onclick="${r.prova_id ? `ProvasDev.abrir(${r.prova_id})` : `ProvasDev.documentar('${esc(r.order_id)}')`}"><i class="fas fa-plus"></i> Documentar</button></td></tr>`).join('')}</tbody></table>`;
  }

  // Prejuízos: índice de recuperação por loja/produto + prejuízo por motivo
  function tabelaIndice(lista, nome) {
    if (!lista.length) return '<div class="pv-ajuda">Sem ocorrências no período.</div>';
    return `<table class="pv-mini ss-linhas"><thead><tr><th>${nome === 'loja' ? 'Loja' : 'Produto'}</th><th class="num">Ocorr.</th><th class="num">Prejuízo</th><th class="num">Recuperado</th><th>Índice</th></tr></thead><tbody>
      ${lista.map((x) => `<tr><td class="trunc" title="${esc(x[nome])}">${esc(x[nome])}${x.sku ? `<span class="pv-mot">SKU ${esc(x.sku)}</span>` : ''}</td><td class="num">${x.ocorrencias}</td>
        <td class="num" style="color:var(--red)">${BRL(x.prejuizo)}</td><td class="num" style="color:#22c55e">${BRL(x.recuperado)}</td>
        <td>${x.indice == null ? '<span class="pv-ajuda">—</span>' : `<span class="pv-indice" style="--p:${x.indice}%"><i></i>${String(x.indice).replace('.', ',')}%</span>`}</td></tr>`).join('')}</tbody></table>`;
  }
  function renderPrejuizos(i) {
    document.getElementById('pvIndLoja').innerHTML = tabelaIndice(i.por_loja || [], 'loja');
    document.getElementById('pvIndProduto').innerHTML = tabelaIndice(i.por_produto || [], 'produto');
    const pm = i.por_motivo || [];
    const max = Math.max(...pm.map((m) => m.ocorrencias), 1);
    document.getElementById('pvPorMotivo').innerHTML = !pm.length ? '<div class="pv-ajuda">Sem ocorrências no período.</div>' : pm.map((m) => `<div class="pv-bar" style="grid-template-columns:minmax(0,1fr) minmax(60px,160px) auto">
      <span class="nm">${esc(m.label)}</span><span class="tr"><i style="width:${Math.max(3, m.ocorrencias / max * 100)}%;background:#f59e0b"></i></span><span class="vl">${m.ocorrencias} · ${BRL(m.prejuizo)}</span></div>`).join('');
  }

  // ── Anúncios (v149): vendas × cancelamentos × devoluções × prejuízo por anúncio + erros anotados ─────
  const FB_COR = { pendente: '#f59e0b', em_correcao: '#3b82f6', corrigido: '#22c55e', descartado: '#64748b' };
  const ORIGEM_TXT = { equipe: 'Equipe', devolucao: 'Devolução', claude: '🤖 Claude', sistema: 'Sistema' };
  async function carregarAnuncios() {
    const corpo = document.getElementById('pvAnCorpo'); if (!corpo) return;
    const p = params();
    try {
      const [r, f] = await Promise.all([
        DB.getAnunciosProblemas({ de: p.de, ate: p.ate, store_id: p.store_id, q: val('pvAnBusca').trim(), todos: document.getElementById('pvAnTodos').checked ? '1' : '' }),
        DB.getAnuncioFeedbacks({}),
      ]);
      S.anCats = r.categorias || {}; S.fbStatus = r.status_feedback || {};
      renderAnuncios(r); renderFeedbacks(f.itens || []);
    } catch (e) { corpo.innerHTML = `<tr><td colspan="9" class="pv-vazio">Erro: ${esc(e.message)}</td></tr>`; }
  }
  function renderAnuncios(r) {
    const z = r.resumo || {};
    const k = (l, v, sub, c) => `<div class="pv-kpi ss-pop"${c ? ` style="--c:${c}"` : ''}><div class="l">${l}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
    document.getElementById('pvAnKpis').innerHTML = [
      k('Anúncios com problema', z.com_diagnostico || 0, `${z.anuncios || 0} com algum sinal no período`, '#f59e0b'),
      k('Cancelamentos', (z.cancelados || 0).toLocaleString('pt-BR'), `comprador ${z.cancel_comprador || 0} · mediação ${z.cancel_mediacao || 0} · envio ${z.cancel_envio || 0}`, '#a855f7'),
      k('Valor cancelado', BRL(z.valor_cancelado), 'venda que não aconteceu'),
      k('Devoluções', (z.devolucoes || 0).toLocaleString('pt-BR'), 'reclamações/devoluções do ML', 'var(--red)'),
      k('Prejuízo', BRL(z.prejuizo), `recuperado ${BRL(z.recuperado)}`, 'var(--red)'),
      k('Erros pendentes', z.feedbacks_pendentes || 0, `${z.feedbacks_corrigidos || 0} já corrigidos`, z.feedbacks_pendentes ? '#f59e0b' : '#22c55e'),
    ].join('');
    const it = r.itens || [];
    document.getElementById('pvAnSub').textContent = `· ${it.length} anúncio(s) · ${dataBR(r.periodo.de)} a ${dataBR(r.periodo.ate)}`;
    const pct = (v) => (v == null ? '' : `<span class="pv-mot">${String(v).replace('.', ',')}%</span>`);
    document.getElementById('pvAnCorpo').innerHTML = !it.length ? '<tr><td colspan="9" class="pv-vazio">Nenhum anúncio com problema no período. ✅</td></tr>' : it.map((a) => `
      <tr style="--ss-linha-cor:${a.diagnostico ? 'var(--red)' : 'var(--primary)'}">
        <td><div class="pv-tit" style="max-width:280px" title="${esc(a.titulo || '')}">${esc(a.titulo || a.item_id)}</div><span class="pv-mot"><code>${esc(a.item_id)}</code>${a.sku ? ` · SKU ${esc(a.sku)}` : ''}</span>${lojaTag(a.loja)}</td>
        <td class="tbl-num">${a.vendas}<span class="pv-mot">${BRL(a.faturamento)}</span></td>
        <td class="tbl-num"><b style="color:${a.cancelados ? '#a855f7' : 'inherit'}">${a.cancelados}</b>${pct(a.cancel_pct)}${a.cancelados ? `<span class="pv-mot" title="comprador · mediação · envio · outros">${a.cancel_comprador}·${a.cancel_mediacao}·${a.cancel_envio}·${a.cancel_outros}</span>` : ''}</td>
        <td class="tbl-num"><b style="color:${a.devolucoes ? 'var(--red)' : 'inherit'}">${a.devolucoes}</b>${pct(a.devolucao_pct)}${a.devolucoes_abertas ? `<span class="pv-mot" style="color:#f59e0b">${a.devolucoes_abertas} aberta(s)</span>` : ''}</td>
        <td style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(a.motivo_devolucao || '')}">${esc(a.motivo_devolucao || '—')}</td>
        <td class="tbl-num" style="color:${Number(a.prejuizo) ? 'var(--red)' : 'inherit'}">${BRL(a.prejuizo)}${Number(a.recuperado) ? `<span class="pv-mot" style="color:#22c55e">+${BRL(a.recuperado)}</span>` : ''}</td>
        <td style="max-width:260px;font-size:.78rem">${a.diagnostico ? esc(a.diagnostico) : '<span class="pv-ajuda">—</span>'}</td>
        <td>${a.feedbacks_pendentes ? `<span class="pv-chip" style="--c:#f59e0b">${a.feedbacks_pendentes} pendente(s)</span>` : a.feedbacks ? `<span class="pv-ajuda">${a.feedbacks} resolvido(s)</span>` : ''}</td>
        <td><button class="pv-btn ss-press alvo-fitts" style="font-size:.76rem;padding:5px 10px" onclick="ProvasDev.anotarErro('${esc(a.item_id)}')" title="Anotar erro neste anúncio / ver anotações"><i class="fas fa-bug ss-sec"></i></button></td></tr>`).join('');
  }
  function renderFeedbacks(lista) {
    const ab = lista.filter((f) => ['pendente', 'em_correcao'].includes(f.status)).length;
    document.getElementById('pvFbSub').textContent = `· ${ab} aberto(s) de ${lista.length}`;
    document.getElementById('pvFbCorpo').innerHTML = !lista.length ? '<tr><td colspan="6" class="pv-vazio">Nenhum erro anotado ainda. Use "Anotar erro de anúncio".</td></tr>' : lista.map((f) => `
      <tr style="--ss-linha-cor:${FB_COR[f.status]}">
        <td><div class="pv-tit" style="max-width:220px" title="${esc(f.titulo || '')}">${esc(f.titulo || f.item_id)}</div><span class="pv-mot"><code>${esc(f.item_id)}</code>${f.order_id ? ` · pedido ${esc(f.order_id)}` : ''}</span></td>
        <td>${esc((S.anCats || {})[f.categoria] || f.categoria)}</td>
        <td style="max-width:320px;font-size:.82rem;white-space:pre-wrap">${esc(f.descricao)}<span class="pv-mot">${new Date(f.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${f.criado_por ? ` · ${esc(f.criado_por)}` : ''}</span></td>
        <td>${ORIGEM_TXT[f.origem] || esc(f.origem)}</td>
        <td><select class="pv-fb-st" style="--c:${FB_COR[f.status]}" onchange="ProvasDev.statusFeedback(${f.id}, this)">${Object.entries(S.fbStatus || {}).map(([k2, v]) => `<option value="${k2}" ${f.status === k2 ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td style="max-width:240px;font-size:.8rem">${f.correcao ? esc(f.correcao) : '<span class="pv-ajuda">—</span>'}${f.resolvido_por ? `<span class="pv-mot">${esc(f.resolvido_por)}</span>` : ''}</td></tr>`).join('');
  }
  // Painel lateral de anotação (mesmo drawer das ocorrências): formulário + anotações anteriores do anúncio
  async function anotarErro(itemId = '', extra = {}) {
    const d = document.getElementById('pvDrawer'), f = document.getElementById('pvFundo');
    if (!S.anCats || !Object.keys(S.anCats).length) { try { const r = await DB.getAnuncioFeedbacks({ item_id: '___' }); S.anCats = r.categorias; S.fbStatus = r.status; } catch (_) {} }
    S.atual = { anexos: [] }; S.fila = [];
    d.innerHTML = `<div class="pv-dh"><i class="fas fa-bug" style="color:var(--primary)"></i><h3>Anotar erro de anúncio</h3><button class="pv-x" onclick="ProvasDev.fechar()" title="Fechar (Esc)"><i class="fas fa-xmark"></i></button></div>
      <div class="pv-db"><div class="pv-bloco ss-pop">
        ${campo('pvFbItem', 'Código do anúncio', `<input id="pvFbItem" value="${esc(itemId)}" placeholder="MLB1234567890" onchange="ProvasDev.feedbacksDoItem(this.value)">`)}
        ${campo('pvFbCat', 'O que está errado', `<select id="pvFbCat">${Object.entries(S.anCats || {}).map(([k2, v]) => `<option value="${k2}">${esc(v)}</option>`).join('')}</select>`)}
        ${campo('pvFbDesc', 'Descreva o erro', `<textarea id="pvFbDesc" placeholder="Ex.: a foto principal mostra 2 xícaras, mas o kit tem 1; compradores devolvem achando que veio faltando."></textarea>`, 'Fica disponível para o Claude Code sugerir a correção.')}
        ${campo('pvFbPedido', 'Pedido que revelou o erro (opcional)', `<input id="pvFbPedido" value="${esc(extra.order_id || '')}" placeholder="2000…">`)}
      </div>
      <div class="pv-bloco ss-pop" style="animation-delay:60ms"><h4><i class="fas fa-clock-rotate-left"></i> Anotações deste anúncio</h4><div id="pvFbDoItem" class="pv-ajuda">Informe o anúncio.</div></div></div>
      <div class="pv-df"><button class="pv-btn pri alvo-fitts ss-press" id="pvFbSalvar" onclick="ProvasDev.salvarFeedback()"><i class="fas fa-floppy-disk ss-sec"></i> Salvar anotação</button></div>`;
    S.fbExtra = extra;
    f.hidden = false; d.hidden = false;
    requestAnimationFrame(() => { f.classList.add('on'); d.classList.add('on'); });
    if (itemId) feedbacksDoItem(itemId);
    setTimeout(() => document.getElementById(itemId ? 'pvFbDesc' : 'pvFbItem').focus({ preventScroll: true }), 380);
  }
  async function feedbacksDoItem(itemId) {
    const box = document.getElementById('pvFbDoItem'); if (!box || !itemId.trim()) return;
    try {
      const r = await DB.getAnuncioFeedbacks({ item_id: itemId.trim() });
      box.innerHTML = !(r.itens || []).length ? 'Nenhuma anotação ainda para este anúncio.' : `<ul class="pv-hist">${r.itens.map((x) => `<li style="--c:${FB_COR[x.status]}">
        <div><b>${esc((S.anCats || {})[x.categoria] || x.categoria)}</b> — ${esc(x.descricao)}</div>
        ${x.correcao ? `<div class="dif">Correção: ${esc(x.correcao)}</div>` : ''}
        <div class="q">${esc((S.fbStatus || {})[x.status] || x.status)} · ${ORIGEM_TXT[x.origem] || x.origem} · ${new Date(x.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</div></li>`).join('')}</ul>`;
    } catch (e) { box.textContent = 'Erro: ' + e.message; }
  }
  async function salvarFeedback() {
    const body = { item_id: val('pvFbItem').trim(), categoria: val('pvFbCat'), descricao: val('pvFbDesc').trim(), order_id: val('pvFbPedido').trim(),
      origem: (S.fbExtra && S.fbExtra.prova_id) ? 'devolucao' : 'equipe', prova_id: S.fbExtra && S.fbExtra.prova_id };
    try {
      const r = await UX.aguardar(document.getElementById('pvFbSalvar'), DB.criarAnuncioFeedback(body));
      if (r && r.error) throw new Error(r.error);
      toast('', 'Erro anotado', `${esc(r.item_id)} — ${esc((S.anCats || {})[r.categoria] || r.categoria)}`);
      document.getElementById('pvFbDesc').value = ''; feedbacksDoItem(r.item_id);
      if (S.aba === 'anuncios') carregarAnuncios();
    } catch (e) { toast('erro', 'Não anotou', esc(e.message)); }
  }
  async function statusFeedback(id, sel) {
    const status = sel.value;
    let correcao;
    if (status === 'corrigido') {
      correcao = prompt('O que foi corrigido no anúncio?');
      if (!correcao || !correcao.trim()) { carregarAnuncios(); return toast('aviso', 'Faltou a correção', 'Para marcar como corrigido, conte o que foi feito.'); }
    }
    try {
      const r = await DB.atualizarAnuncioFeedback(id, { status, ...(correcao ? { correcao } : {}) });
      if (r && r.error) throw new Error(r.error);
      toast('', 'Anotação atualizada', esc((S.fbStatus || {})[status] || status));
      carregarAnuncios();
    } catch (e) { toast('erro', 'Não atualizou', esc(e.message)); carregarAnuncios(); }
  }

  // Relatórios (fase 4): comparativo mês atual × anterior, mês a mês e reincidência
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const mesTxt = (m) => `${MESES[Number(m.slice(5)) - 1]}/${m.slice(2, 4)}`;
  function renderRelatorios(r) {
    if (!r || !r.comparativo) return;
    const c = r.comparativo;
    document.getElementById('pvCompTit').innerHTML = `<i class="fas fa-scale-balanced"></i> Comparativo — ${mesTxt(c.mes_atual)} × ${mesTxt(c.mes_anterior)}`;
    // menor é melhor: devoluções, prejuízo, saldo · maior é melhor: ocorrências, contestações, recuperado
    const CARD = [['devolucoes', 'Devoluções do ML', false, false], ['ocorrencias', 'Ocorrências documentadas', true, false], ['contestacoes', 'Contestações abertas', true, false],
      ['prejuizo', 'Prejuízo confirmado', false, true], ['recuperado', 'Valor recuperado', true, true], ['saldo', 'Saldo de prejuízo', false, true]];
    document.getElementById('pvComp').innerHTML = CARD.map(([k, l, maiorMelhor, din]) => {
      const it = c.itens[k], fmt = (v) => (din ? BRL(v) : Number(v).toLocaleString('pt-BR'));
      const v = it.variacao_pct, sobe = Number(it.atual) > Number(it.anterior), igual = Number(it.atual) === Number(it.anterior);
      const bom = igual ? null : (sobe === maiorMelhor);
      const cor = bom == null ? 'var(--text-muted)' : bom ? '#22c55e' : 'var(--red)';
      return `<div class="pv-kpi ss-pop"><div class="l">${l}</div><div class="v">${fmt(it.atual)}</div>
        <div class="s">antes ${fmt(it.anterior)} · <b style="color:${cor}">${igual ? '= igual' : `${sobe ? '▲' : '▼'} ${v == null ? 'novo' : String(Math.abs(v)).replace('.', ',') + '%'}`}</b></div></div>`;
    }).join('');
    const pf = r.por_full || [], tf = pf.reduce((t, x) => t + x.ocorrencias, 0);
    const elF = document.getElementById('pvPorFull');
    if (elF) elF.innerHTML = !pf.length ? '<div class="pv-ajuda">Nenhuma ocorrência no período.</div>' : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Venda</th><th class="num">Ocorrências</th><th class="num">% do total</th><th class="num">Prejuízo</th><th class="num">Recuperado</th></tr></thead><tbody>
      ${pf.map((x) => `<tr style="--ss-linha-cor:${x.full ? '#16a34a' : 'var(--primary)'}"><td>${x.full ? '<span class="pv-full" style="margin-left:0">FULL</span>' : '<span class="pv-ajuda">Não Full</span>'}</td>
        <td class="num"><b>${x.ocorrencias}</b></td><td class="num">${tf ? Math.round(x.ocorrencias / tf * 100) + '%' : '—'}</td>
        <td class="num" style="color:${x.prejuizo ? 'var(--red)' : 'inherit'}">${BRL(x.prejuizo)}</td><td class="num" style="color:${x.recuperado ? '#22c55e' : 'inherit'}">${BRL(x.recuperado)}</td></tr>`).join('')}</tbody></table>`;
    const ps = r.por_situacao || [];
    const tot = ps.reduce((t, x) => ({ n: t.n + x.ocorrencias, p: t.p + x.prejuizo, r: t.r + x.recuperado }), { n: 0, p: 0, r: 0 });
    document.getElementById('pvPorSit').innerHTML = !ps.length ? '<div class="pv-ajuda">Nenhuma ocorrência no período.</div>' : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Status</th><th>Funciona como</th><th class="num">Ocorrências</th><th class="num">% do total</th><th class="num">Prejuízo</th><th class="num">Recuperado</th></tr></thead><tbody>
      ${ps.map((x) => `<tr style="--ss-linha-cor:${(ST[x.status] || {}).cor || 'var(--primary)'};cursor:pointer" title="Ver estas ocorrências" onclick="ProvasDev.irSituacao('${esc(x.situacao)}', '${x.status}')">
        <td>${chip(x.status, x.label)}</td><td class="pv-ajuda">${esc(x.base_label)}</td><td class="num"><b>${x.ocorrencias}</b></td>
        <td class="num">${tot.n ? Math.round(x.ocorrencias / tot.n * 100) + '%' : '—'}</td>
        <td class="num" style="color:${x.prejuizo ? 'var(--red)' : 'inherit'}">${BRL(x.prejuizo)}</td><td class="num" style="color:${x.recuperado ? '#22c55e' : 'inherit'}">${BRL(x.recuperado)}</td></tr>`).join('')}
      <tr style="font-weight:700"><td>Total</td><td></td><td class="num">${tot.n}</td><td class="num">100%</td><td class="num">${BRL(tot.p)}</td><td class="num">${BRL(tot.r)}</td></tr></tbody></table>`;
    const m = r.mensal || [];
    document.getElementById('pvMesAMes').innerHTML = `<table class="pv-mini ss-linhas"><thead><tr><th>Mês</th><th class="num">Devoluções ML</th><th class="num">Ocorrências</th><th class="num">% documentado</th>
      <th class="num">Contestações</th><th class="num">Prejuízo</th><th class="num">Recuperado</th><th class="num">Saldo</th><th>Índice</th></tr></thead><tbody>
      ${m.slice().reverse().map((x) => `<tr><td><b>${mesTxt(x.mes)}</b></td><td class="num">${x.devolucoes}</td><td class="num">${x.ocorrencias}</td>
        <td class="num">${x.devolucoes ? Math.round(x.ocorrencias / x.devolucoes * 100) + '%' : '—'}</td><td class="num">${x.contestacoes}</td>
        <td class="num" style="color:${x.prejuizo ? 'var(--red)' : 'inherit'}">${BRL(x.prejuizo)}</td><td class="num" style="color:${x.recuperado ? '#22c55e' : 'inherit'}">${BRL(x.recuperado)}</td>
        <td class="num"><b>${BRL(x.saldo)}</b></td><td>${x.indice == null ? '<span class="pv-ajuda">—</span>' : `<span class="pv-indice" style="--p:${x.indice}%"><i></i>${String(x.indice).replace('.', ',')}%</span>`}</td></tr>`).join('')}</tbody></table>`;
    const rc = (r.reincidencia || {}).compradores || [], ra = (r.reincidencia || {}).anuncios || [];
    document.getElementById('pvReincCompr').innerHTML = !rc.length ? '<div class="pv-ajuda">Nenhum comprador com 2+ devoluções no período. ✅</div>' : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Comprador</th><th class="num">Devol.</th><th class="num">Valor</th><th>Pedidos</th></tr></thead><tbody>
      ${rc.map((x) => `<tr><td><b>${esc(x.comprador)}</b><span class="pv-mot">${esc(x.loja || '')} · última ${dataBR(x.ultima)}</span></td><td class="num"><b style="color:#f59e0b">${x.devolucoes}</b></td>
        <td class="num">${BRL(x.valor)}</td><td class="trunc" style="max-width:200px" title="${esc(x.pedidos.join(', '))}">${x.pedidos.map((o) => `<code>${esc(o)}</code>`).join(' ')}</td></tr>`).join('')}</tbody></table>`;
    document.getElementById('pvReincAnun').innerHTML = !ra.length ? '<div class="pv-ajuda">Nenhum anúncio com devolução repetida no período. ✅</div>' : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Anúncio</th><th class="num">Devol.</th><th class="num">Compr.</th><th class="num">Prejuízo</th><th>Motivo mais comum</th></tr></thead><tbody>
      ${ra.map((a) => `<tr><td class="trunc" style="max-width:200px" title="${esc(a.titulo || '')}">${esc(a.titulo || a.item_id)}<span class="pv-mot">${esc(a.item_id)}${a.sku ? ` · SKU ${esc(a.sku)}` : ''} · ${esc(a.loja || '')}</span></td>
        <td class="num"><b style="color:var(--red)">${a.devolucoes}</b></td><td class="num">${a.compradores}</td><td class="num">${BRL(a.prejuizo)}</td>
        <td class="trunc" style="max-width:120px" title="${esc(a.motivo_comum || '')}">${esc(a.motivo_comum || '—')}</td></tr>`).join('')}</tbody></table>`;
  }

  // Central de pendências (Visão geral e Pendências e prazos) — cada cartão leva à lista filtrada
  function renderPendencias(p) {
    if (!p) return;
    const c = (chave, ic, cor, titulo, n, sub) => `<button class="pv-pend ss-press ${n ? (chave === 'urgentes' ? 'quente' : '') : 'zero'}" style="--c:${cor}" onclick="ProvasDev.irPendencia('${chave}')">
      <span class="ic"><i class="fas ${ic}"></i></span><span class="t">${titulo}</span><span class="v">${n} <small>${sub}</small></span></button>`;
    const html = [
      c('incompletas', 'fa-list-check', '#f59e0b', 'Provas incompletas', p.incompletas, 'pendentes'),
      c('urgentes', 'fa-hourglass-end', '#ef4444', 'Contestação próxima do prazo', p.urgentes + p.sem_prova_urgentes, 'urgentes'),
      c('aguardando', 'fa-paper-plane', '#a855f7', 'Aguardando resultado', p.aguardando, 'casos'),
      c('prejuizo_sem_contestacao', 'fa-circle-exclamation', '#ef4444', 'Prejuízo sem contestação', p.prejuizo_sem_contestacao, BRL(p.valor_sem_contestacao)),
      c('encerradas_ml', 'fa-flag-checkered', '#22c55e', 'Encerradas no ML — confirmar', p.encerradas_ml || 0, 'resultado'),
    ].join('');
    document.getElementById('pvPends').innerHTML = html;
    document.getElementById('pvPends2').innerHTML = html;
    // Busca da aba Pendências (08/12/2026): filtra as duas listas na hora, sem acento/maiúscula, pelo pedido, reclamação, anúncio, loja, status, motivo
    const q = semAcento(val('pvPendBusca').trim());
    const bate = (o) => !q || semAcento([o.order_id, o.claim_id, o.titulo, o.loja, o.situacao_label, o.motivo].filter(Boolean).join(' ')).includes(q);
    const pz = (p.prazos || []).filter(bate);
    document.getElementById('pvPrazos').innerHTML = !pz.length ? `<div class="pv-ajuda">${q ? 'Nenhum pedido encontrado nesta lista.' : 'Nenhuma ocorrência em análise. ✅'}</div>` : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Pedido</th><th>Status</th><th>Reclamação / chamado</th><th>Prazo</th><th>Checklist</th></tr></thead><tbody>
      ${pz.map((o) => `<tr${notaAttr(o)} class="${o.prazo && ['vencido', 'urgente'].includes(o.prazo.nivel) ? 'urgente' : ''}" style="cursor:pointer" onclick="ProvasDev.abrir(${o.id})">
        <td><code>${esc(o.order_id)}</code>${btnCopiar(o.order_id)}${notaIco(o)}${fullTag(o)}${lojaTag(o.loja)}<span class="pv-mot trunc" style="max-width:200px">${esc(o.titulo || '')}</span></td><td>${chip(o.status, o.situacao_label)}</td><td>${datasChamado(o)}</td>
        <td>${prazoBadge(o.prazo)}${o.prazo ? `<span class="pv-mot">${new Date(o.prazo.prazo).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>` : '<span class="pv-mot">sem prazo</span>'}</td>
        <td>${ckBadge(o.checklist)}</td></tr>`).join('')}</tbody></table>`;
    const sp = (p.sem_prova_com_prazo || []).filter(bate);
    const sub = document.getElementById('pvPendBuscaSub');
    if (sub) sub.textContent = q ? `${pz.length + sp.length} encontrado(s)` : '';
    document.getElementById('pvSemProvaPrazo').innerHTML = !sp.length ? `<div class="pv-ajuda">${q ? 'Nenhum pedido encontrado nesta lista.' : 'Nenhuma reclamação aberta com prazo sem prova. ✅'}</div>` : `<table class="pv-mini ss-linhas">
      <thead><tr><th>Pedido</th><th>Reclamação / chamado</th><th>Prazo</th><th></th></tr></thead><tbody>
      ${sp.map((r) => `<tr class="${r.prazo && ['vencido', 'urgente'].includes(r.prazo.nivel) ? 'urgente' : ''}"><td><code>${esc(r.order_id)}</code>${btnCopiar(r.order_id)}${fullTag(r)}${lojaTag(r.loja)}<span class="pv-mot trunc" style="max-width:220px" title="${esc(r.titulo || '')}">${esc(r.titulo || '')} · ${esc(r.motivo || '')}</span></td>
        <td>${datasChamado(r)}</td><td>${prazoBadge(r.prazo)}</td><td><button class="pv-btn pri ss-press" style="padding:5px 10px;min-height:34px;font-size:.76rem" onclick="${r.prova_id ? `ProvasDev.abrir(${r.prova_id})` : `ProvasDev.documentar('${esc(r.order_id)}')`}" title="${r.prova_id ? 'Ocorrência já aberta pelo sistema — completar a prova' : 'Abrir ocorrência'}"><i class="fas fa-plus"></i> Documentar</button></td></tr>`).join('')}</tbody></table>`;
  }

  // Rotina de sexta-feira (pedido do usuário): 5 passos clicáveis. Na sexta fica destacada em âmbar.
  function renderSexta(p) {
    const box = document.getElementById('pvSexta');
    const sexta = ehSexta();
    const prontas = (S.ind && (S.ind.por_status || {}).prova_finalizada) || 0;
    const passo = (n, t, acao) => `<button class="ss-press" onclick="${acao}"><b>${n}</b>${t}</button>`;
    box.innerHTML = `<div class="pv-sexta ${sexta ? '' : 'off'} ss-pop" style="display:block">
      <div style="display:flex;align-items:center;gap:10px"><i class="fas ${sexta ? 'fa-bell' : 'fa-calendar-week'}" style="font-size:1.1rem"></i>
        <div style="flex:1"><b>${sexta ? 'Hoje é sexta — rotina de contestação.' : 'Rotina de sexta-feira'}</b>
        <span class="pv-ajuda" style="margin-left:6px">${prontas} prova(s) pronta(s) para abrir chamado</span></div></div>
      <div class="pv-rotina">
        ${passo(1, 'Revisar casos pendentes', "ProvasDev.irPendencia('incompletas')")}
        ${passo(2, 'Gerar PDFs das prontas', "ProvasDev.pdfProntas()")}
        ${passo(3, 'Identificar prazos', "ProvasDev.subaba('pendencias')")}
        ${passo(4, 'Preparar contestações', "ProvasDev.irStatus('prova_finalizada')")}
        ${passo(5, 'Casos sem evidência suficiente', "ProvasDev.irPendencia('incompletas')")}
      </div></div>`;
  }

  function atualizarBadge(p) {
    const n = p ? p.incompletas + p.urgentes + p.sem_prova_urgentes : 0;
    for (const id of ['pvBadge', 'pvSubPend']) { const b = document.getElementById(id); if (b) { b.textContent = n; b.hidden = !n; } }
  }

  function renderTabela() {
    const corpo = document.getElementById('pvCorpo');
    const soAtend = !filtrandoProvas(params());
    document.getElementById('pvSub').textContent = `· ${S.itens.length} ${soAtend ? 'com prova pronta (atendimento humano)' : 'no filtro'}${S.sel.size ? ` · ${S.sel.size} marcada(s)` : ''}`;
    if (!S.itens.length) {
      corpo.innerHTML = soAtend ? '<tr><td colspan="10" class="pv-vazio">Nenhuma prova pronta para o atendimento humano. As ocorrências em análise ficam em <b>Pendências e prazos</b> — quando a prova estiver pronta (status "Prova finalizada"), ela aparece aqui.</td></tr>'
        : '<tr><td colspan="10" class="pv-vazio">Nenhuma ocorrência no filtro. Clique em <b>Nova ocorrência</b> para documentar uma devolução.</td></tr>';
    } else {
      corpo.innerHTML = S.itens.map((o) => {
        const sel = S.sel.has(String(o.id));
        const urg = o.prazo && ['vencido', 'urgente'].includes(o.prazo.nivel);
        return `<tr${notaAttr(o)} class="${sel ? 'sel' : ''} ${urg ? 'urgente' : ''}" style="--ss-linha-cor:${(ST[o.status] || {}).cor || 'var(--primary)'};cursor:pointer" onclick="ProvasDev.abrir(${o.id}, event)">
          <td onclick="event.stopPropagation()"><input type="checkbox" ${sel ? 'checked' : ''} onchange="ProvasDev.marcar('${o.id}', this.checked)" aria-label="Marcar pedido ${esc(o.order_id)}"></td>
          <td><code>${esc(o.order_id)}</code>${btnCopiar(o.order_id)}${notaIco(o)}${fullTag(o)}<span class="pv-mot">${esc(o.loja || '—')} · ${dataBR(o.data_ocorrencia)}</span>${o.reincidencia_comprador ? `<span class="pv-mot" style="color:#f59e0b" title="Este comprador tem outras devoluções"><i class="fas fa-repeat"></i> reincidente (${o.reincidencia_comprador})</span>` : ''}</td>
          <td><div class="pv-anun">${o.capa ? `<img class="pv-capa" loading="lazy" src="${DB.anexoProvaUrl(o.capa)}" alt="">` : ''}<div style="min-width:0"><div class="pv-tit" title="${esc(o.titulo || '')}">${esc(o.titulo || '—')}</div><span class="pv-mot">${esc(o.motivo_label || 'sem motivo')}${o.sku ? ` · SKU ${esc(o.sku)}` : ''}</span></div></div></td>
          <td>${chip(o.status, o.situacao_label)}${o.aguardando_intervencao ? ' <span class="pv-chip" style="--c:#94a3b8" title="Criada pelo sistema a partir da reclamação — ninguém mexeu ainda"><i class="fas fa-robot"></i>aguardando você</span>' : ''}${o.ml_resultado && !FECHADOS.includes(o.status) ? ` <span class="pv-chip" style="--c:#22c55e" title="${esc(o.ml_resultado.explicacao)}"><i class="fas fa-flag-checkered"></i>ML encerrou</span>` : ''}${o.afetou_reputacao === 'sim' ? ' <span class="pv-chip" style="--c:#ef4444" title="Afetou a reputação"><i class="fas fa-star-half-stroke"></i>reputação</span>' : ''}</td>
          <td>${datasChamado(o)}</td>
          <td>${prazoBadge(o.prazo)}</td><td>${ckBadge(o.checklist)}</td>
          <td class="tbl-num"><span style="color:${o.status === 'prejuizo_confirmado' ? 'var(--red)' : 'inherit'}">${o.prejuizo != null ? BRL(o.prejuizo) : '—'}</span>${o.valor_recuperado ? `<span class="pv-mot" style="color:#22c55e;font-weight:700">+${BRL(o.valor_recuperado)}</span>` : ''}</td>
          <td><span class="pv-evid"><span title="Fotos"><i class="fas fa-image"></i> ${o.fotos}</span><span title="Vídeos"><i class="fas fa-video"></i> ${o.videos}</span><span title="Documentos"><i class="fas fa-file-lines"></i> ${o.documentos}</span></span></td>
          <td onclick="event.stopPropagation()"><a class="pv-btn ss-press alvo-fitts" style="padding:6px 10px;min-height:36px;text-decoration:none" href="${DB.provaPdfUrl(o.id)}" title="Baixar o PDF deste pedido"><i class="fas fa-file-pdf"></i></a></td></tr>`;
      }).join('');
    }
    document.getElementById('pvTodas').checked = S.itens.length > 0 && S.itens.every((o) => S.sel.has(String(o.id)));
    const btn = document.getElementById('pvBtnLote');
    btn.disabled = !S.sel.size;
    btn.querySelector('span').textContent = S.sel.size ? `PDF das marcadas (${S.sel.size})` : 'PDF das marcadas';
    renderIaLista();
  }

  // Sub-aba Finalizados (08/12): encerradas com o status final (nome personalizado), conclusão e o dinheiro
  // Sub-aba Aguardando devolução (v153): decididos como devolução; confere se o produto chegou
  const diasDesde = (d) => (d ? Math.max(0, Math.round((new Date(hojeSP() + 'T12:00:00') - new Date(String(d).slice(0, 10) + 'T12:00:00')) / 864e5)) : null);
  function renderAguardando() {
    const corpo = document.getElementById('pvAgCorpo'); if (!corpo) return;
    const it = (S.aguardando || []).slice().sort((a, b) => String(a.aguardando_desde || '').localeCompare(String(b.aguardando_desde || '')));
    const b = document.getElementById('pvSubAg'); if (b) { b.textContent = it.length; b.hidden = !it.length; }
    document.getElementById('pvAgSub').textContent = `· ${it.length} esperando o produto voltar`;
    corpo.innerHTML = !it.length ? '<tr><td colspan="6" class="pv-vazio">Nenhum produto aguardando devolução. ✅</td></tr>' : it.map((o) => {
      const d = diasDesde(o.aguardando_desde), cor = d == null ? '#64748b' : d >= 15 ? '#ef4444' : d >= 7 ? '#f59e0b' : '#0ea5e9';
      return `<tr${notaAttr(o)} style="--ss-linha-cor:#0ea5e9;cursor:pointer" data-ag="${o.id}" onclick="ProvasDev.abrir(${o.id}, event)">
        <td><code>${esc(o.order_id)}</code>${btnCopiar(o.order_id)}${notaIco(o)}${fullTag(o)}<span class="pv-mot">${esc(o.loja || '—')} · ${dataBR(o.data_ocorrencia)}</span></td>
        <td><div class="pv-anun">${o.capa ? `<img class="pv-capa" loading="lazy" src="${DB.anexoProvaUrl(o.capa)}" alt="">` : ''}<div style="min-width:0"><div class="pv-tit" title="${esc(o.titulo || '')}">${esc(o.titulo || '—')}</div><span class="pv-mot">${esc(o.motivo_label || 'sem motivo')}</span></div></div></td>
        <td>${datasChamado(o)}</td>
        <td><span class="pv-prazo" style="--c:${cor}" title="Desde ${dataBR(o.aguardando_desde)}"><i class="fas fa-truck-fast"></i>${d == null ? '—' : d === 0 ? 'hoje' : d + ' dia' + (d > 1 ? 's' : '')}</span></td>
        <td>${dataBR(o.aguardando_desde)}</td>
        <td onclick="event.stopPropagation()" style="white-space:nowrap">
          <button class="pv-btn pri ss-press alvo-fitts" onclick="ProvasDev.recebi(${o.id}, this)"><i class="fas fa-box-open ss-sec"></i> Recebi o produto</button>
          <button class="pv-btn ss-press alvo-fitts" onclick="ProvasDev.naoChegou(${o.id})" title="Abre o Finalizar com prejuízo"><i class="fas fa-triangle-exclamation"></i> Não chegou</button></td></tr>`;
    }).join('');
  }

  // Finalizados separados pelo desfecho (pedido do usuário 08/12/2026): cada finalização cai na sua aba.
  const SEG_FIN = [['', 'fa-layer-group', 'Todos', 'var(--primary)'], ['prejuizo_confirmado', 'fa-circle-exclamation', 'Prejuízo', '#ef4444'],
    ['recuperado', 'fa-hand-holding-dollar', 'Revertido — valor retomado', '#22c55e'], ['devolucao_concluida', 'fa-box-open', 'Devolução recebida', '#64748b']];
  function renderFinalizados() {
    const corpo = document.getElementById('pvFinCorpo'); if (!corpo) return;
    const todos = S.finalizados || [], seg = S.finSeg || '';
    document.getElementById('pvFinSeg').innerHTML = SEG_FIN.map(([k, ic, t, cor]) => {
      const n = k ? todos.filter((o) => o.status === k).length : todos.length;
      return `<button class="ss-press alvo-fitts ${k === seg ? 'on' : ''}" style="--c:${cor}" role="tab" onclick="ProvasDev.segFin('${k}')"><i class="fas ${ic} ss-sec"></i>${t}<span class="n">${n}</span></button>`;
    }).join('');
    const it = seg ? todos.filter((o) => o.status === seg) : todos;
    const prej = it.reduce((t, o) => t + (o.status === 'prejuizo_confirmado' ? Number(o.prejuizo || 0) : 0), 0);
    const rec = it.reduce((t, o) => t + Number(o.valor_recuperado || 0), 0);
    document.getElementById('pvFinSub').textContent = `· ${it.length} no período · prejuízo ${BRL(prej)} · recuperado ${BRL(rec)}`;
    corpo.innerHTML = !it.length ? '<tr><td colspan="9" class="pv-vazio">Nenhuma ocorrência finalizada no período.</td></tr>' : it.map((o) => `
      <tr${notaAttr(o)} style="--ss-linha-cor:${(ST[o.status] || {}).cor || 'var(--primary)'};cursor:pointer" onclick="ProvasDev.abrir(${o.id}, event)">
        <td><code>${esc(o.order_id)}</code>${btnCopiar(o.order_id)}${notaIco(o)}${fullTag(o)}<span class="pv-mot">${esc(o.loja || '—')} · ${dataBR(o.data_ocorrencia)}</span></td>
        <td><div class="pv-anun">${o.capa ? `<img class="pv-capa" loading="lazy" src="${DB.anexoProvaUrl(o.capa)}" alt="">` : ''}<div style="min-width:0"><div class="pv-tit" title="${esc(o.titulo || '')}">${esc(o.titulo || '—')}</div><span class="pv-mot">${esc(o.motivo_label || 'sem motivo')}</span></div></div></td>
        <td>${chip(o.status, o.situacao_label)}${o.afetou_reputacao === 'sim' ? ' <span class="pv-chip" style="--c:#ef4444"><i class="fas fa-star-half-stroke"></i>reputação</span>' : ''}</td>
        <td>${datasChamado(o)}</td>
        <td>${dataBR(o.data_conclusao)}</td>
        <td class="tbl-num" style="color:${o.status === 'prejuizo_confirmado' ? 'var(--red)' : 'inherit'}">${o.prejuizo != null ? BRL(o.prejuizo) : '—'}</td>
        <td class="tbl-num" style="color:${o.valor_recuperado ? '#22c55e' : 'inherit'}">${o.valor_recuperado ? BRL(o.valor_recuperado) : '—'}</td>
        <td><span class="pv-evid"><span title="Fotos"><i class="fas fa-image"></i> ${o.fotos}</span><span title="Vídeos"><i class="fas fa-video"></i> ${o.videos}</span><span title="Documentos"><i class="fas fa-file-lines"></i> ${o.documentos}</span></span></td>
        <td onclick="event.stopPropagation()"><a class="pv-btn ss-press alvo-fitts" style="padding:6px 10px;min-height:36px;text-decoration:none" href="${DB.provaPdfUrl(o.id)}" title="Baixar o PDF deste pedido"><i class="fas fa-file-pdf"></i></a></td></tr>`).join('');
  }

  // Sub-aba Análise IA: ocorrências abertas do filtro, a mais urgente primeiro; abre o painel direto no bloco da IA
  const probCor = (v) => (v >= 80 ? '#22c55e' : v >= 50 ? '#f59e0b' : '#ef4444');
  function renderIaLista() {
    const corpo = document.getElementById('pvIaCorpo'); if (!corpo) return;
    const abertas = (S.abertas || S.itens).filter((o) => !FECHADOS.includes(o.status))
      .sort((a, b) => (a.prazo ? a.prazo.dias : 1e9) - (b.prazo ? b.prazo.dias : 1e9));
    document.getElementById('pvIaSub').textContent = `· ${abertas.length} no período`;
    corpo.innerHTML = !abertas.length ? '<tr><td colspan="8" class="pv-vazio">Nenhuma ocorrência aberta no período.</td></tr>' : abertas.map((o) => `
      <tr${notaAttr(o)} style="--ss-linha-cor:#a855f7;cursor:pointer" onclick="ProvasDev.abrirIa(${o.id})">
        <td><code>${esc(o.order_id)}</code>${btnCopiar(o.order_id)}${notaIco(o)}${fullTag(o)}${lojaTag(o.loja)}</td>
        <td><div class="pv-tit" style="max-width:260px" title="${esc(o.titulo || '')}">${esc(o.titulo || '—')}</div><span class="pv-mot">${esc(o.motivo_label || 'sem motivo')}</span></td>
        <td>${chip(o.status, o.situacao_label)}</td><td>${datasChamado(o)}</td><td>${prazoBadge(o.prazo)}</td><td>${ckBadge(o.checklist)}</td>
        <td>${o.ia_prob != null ? `<b style="color:${probCor(o.ia_prob)}">${o.ia_prob}%</b><span class="pv-mot">${new Date(o.ia_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>` : '<span class="pv-ajuda">nunca analisada</span>'}</td>
        <td><button class="pv-btn ss-press alvo-fitts" style="font-size:.78rem" onclick="event.stopPropagation();ProvasDev.abrirIa(${o.id})"><i class="fas fa-wand-magic-sparkles ss-sec"></i> ${o.ia_prob != null ? 'Ver análise' : 'Analisar'}</button></td></tr>`).join('');
  }

  // ── Painel lateral (cadastro/edição) ────────────────────────────────────────────────────────────
  function campo(id, rotulo, html, ajuda) { return `<div class="pv-campo"><label for="${id}">${rotulo}</label>${html}${ajuda ? `<span class="pv-ajuda">${ajuda}</span>` : ''}</div>`; }
  function formHtml(o) {
    const lojas = S.lojas.map((l) => `<option value="${esc(l.id)}" ${String(o.store_id || '') === l.id ? 'selected' : ''}>${esc(l.nome)}</option>`).join('');
    return `
      <div class="pv-bloco ss-pop"><h4><i class="fas fa-receipt"></i> Pedido</h4>
        <div class="pv-g2">
          ${campo('pvPedido', 'Número do pedido (ou do pacote)', `<div style="display:flex;gap:6px"><input id="pvPedido" value="${esc(o.order_id || '')}" placeholder="2000019905878288" style="flex:1" onkeydown="if(event.key==='Enter'){event.preventDefault();ProvasDev.buscarPedido()}"><button type="button" class="pv-btn ss-press" onclick="ProvasDev.buscarPedido()" title="Preencher loja e título pelo pedido"><i class="fas fa-magnifying-glass"></i></button></div>`)}
          ${campo('pvLoja', 'Loja', `<select id="pvLoja"><option value="">—</option>${lojas}</select>`)}
          ${campo('pvFull', 'Venda Full?', `<select id="pvFull">
            <option value="" ${!o.full_manual ? 'selected' : ''}>Automático — ${o.id ? (o.full_auto ? 'pedido é FULL' : 'pedido não é Full') : 'pela logística do pedido'}</option>
            <option value="sim" ${o.full_manual === 'sim' ? 'selected' : ''}>Sim — é FULL</option>
            <option value="nao" ${o.full_manual === 'nao' ? 'selected' : ''}>Não é Full</option></select>`, 'Vem sozinho do pedido; mude só se estiver errado.')}
        </div>
        <div id="pvAuto" class="pv-auto">${o.claim_id ? `Reclamação ${esc(o.claim_id)}` : ''}${o.sku ? ` · SKU ${esc(o.sku)}` : ''}${o.comprador ? ` · comprador ${esc(o.comprador)}` : ''}</div>
        ${o.id ? `<div class="pv-datas-ped">${datasChamado(o, true)}</div>` : ''}
        ${o.reincidencia_comprador ? `<div class="pv-alerta am"><i class="fas fa-repeat"></i><div><b>Comprador reincidente:</b> ${o.reincidencia_comprador} outra(s) devolução(ões) deste comprador. Vale citar na contestação.</div></div>` : ''}
        ${campo('pvTitulo', 'Título do anúncio', `<input id="pvTitulo" value="${esc(o.titulo || '')}">`)}
        <div class="pv-g2">
          ${campo('pvData', 'Data da ocorrência', `<input id="pvData" type="date" value="${esc(o.data_ocorrencia || hojeSP())}">`)}
          ${campo('pvPrazo', 'Prazo para contestar', `<input id="pvPrazo" type="date" value="${esc(o.prazo_contestacao ? new Date(o.prazo_contestacao).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) : '')}">`,
            o.prazo ? `${prazoBadge(o.prazo)}${o.prazo_contestacao ? ' (informado)' : ' (prazo do ML)'}` : 'Vazio = usa o prazo da reclamação no ML, quando houver.')}
        </div>
      </div>
      <div class="pv-bloco ss-pop" style="animation-delay:40ms"><h4><i class="fas fa-file-pen"></i> Descrição da ocorrência</h4>
        ${campo('pvMotivo', 'Motivo (padronizado)', `<select id="pvMotivo" onchange="ProvasDev.motivoMudou(this)">${opcoesMotivo(o.motivo)}</select>
          <div class="pv-novo-motivo" id="pvNovoMotivo" hidden><input id="pvNovoMotivoTxt" maxlength="60" placeholder="Nome do novo motivo (ex.: Cor diferente da foto)"
            onkeydown="if(event.key==='Enter'){event.preventDefault();ProvasDev.salvarMotivo()}else if(event.key==='Escape'){event.stopPropagation();ProvasDev.cancelarMotivo()}">
            <button type="button" class="pv-btn pri ss-press" onclick="ProvasDev.salvarMotivo()"><i class="fas fa-check ss-sec"></i> Adicionar</button>
            <button type="button" class="pv-btn ss-press alvo-amplo" onclick="ProvasDev.cancelarMotivo()" title="Cancelar"><i class="fas fa-xmark"></i></button></div>`,
          'Usado nos relatórios de prejuízo por motivo. Não achou? Escolha "+ Adicionar outro motivo".')}
        ${campo('pvOque', 'O que aconteceu e por que ocorreu a devolução?', `<textarea id="pvOque" placeholder="Ex.: comprador abriu reclamação dizendo que a embalagem chegou danificada (motivo do ML: …)">${esc(o.o_que_houve || '')}</textarea>`)}
        <div class="pv-campo"><label for="pvContra" style="display:flex;align-items:center;gap:8px">Texto da contraprova (argumentação para contestação)
          <select id="pvModelo" style="margin-left:auto;min-height:32px;padding:4px 8px;font-size:.75rem" onchange="ProvasDev.modelo(this)"><option value="">Usar modelo…</option>
            <optgroup label="Modelos base"><option value="transporte">Avaria no transporte (frágil)</option><option value="desistencia">Desistência (chegou bem)</option><option value="divergencia">Produto conforme o anúncio</option></optgroup>
            <optgroup label="⭐ Meus modelos" id="pvModelosMeus"></optgroup>
            <optgroup label="✅ Já recuperaram dinheiro" id="pvModelosRec"><option disabled>carregando…</option></optgroup>
            <option value="__salvar__">＋ Salvar este texto como modelo…</option><option value="__gerenciar__">✎ Editar / excluir modelos…</option></select></label>
          <textarea id="pvContra" style="min-height:170px">${esc(o.contra_prova || '')}</textarea>
          <span class="pv-ajuda">Vai completo no PDF. Troque os trechos entre [colchetes].</span></div>
        ${campo('pvLink', 'Link do vídeo (Google Drive)', `<input id="pvLink" value="${esc(o.video_link || '')}" placeholder="https://drive.google.com/…" oninput="ProvasDev.checar()">`, 'Vira link + QR Code no PDF. Deixe o vídeo no Drive como "qualquer pessoa com o link".')}
      </div>
      <div class="pv-bloco pv-msgml ss-pop" style="animation-delay:50ms"><h4><i class="fas fa-headset" style="color:#a855f7"></i> Mensagem para o atendimento / IA do ML <span style="font-weight:400;text-transform:none;letter-spacing:0">— para colar no chat da reclamação; não vai para o PDF</span></h4>
        <div class="pv-msg-barra">
          <select id="pvMsgModelo" onchange="ProvasDev.usarModeloTexto(this, 'pvMsgMl')" aria-label="Modelos de mensagem"><option value="">Usar modelo de frase…</option></select>
          <button type="button" class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.copiarMsgMl(this)" title="Copiar para colar no chat do Mercado Livre"><i class="far fa-copy ss-sec"></i> Copiar</button>
          <button type="button" class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.novoModeloTexto('pvMsgMl', 'mensagem_ml')" title="Guardar este texto como modelo para os próximos casos"><i class="fas fa-bookmark ss-sec"></i> Salvar como modelo</button>
        </div>
        <div class="pv-novo-motivo" id="pvNovoModelo" hidden>
          <input id="pvNovoModeloTit" maxlength="80" placeholder="Nome do modelo (ex.: Pedir analista humano — vídeo)">
          <label style="display:flex;align-items:center;gap:6px;font-size:.78rem;white-space:nowrap"><input type="checkbox" id="pvNovoModeloOk"> já funcionou</label>
          <button type="button" class="pv-btn pri alvo-fitts ss-press" onclick="ProvasDev.salvarModeloTexto()">Salvar</button>
          <button type="button" class="pv-btn alvo-fitts ss-press" onclick="document.getElementById('pvNovoModelo').hidden=true">×</button>
        </div>
        <div class="pv-edit-modelo" id="pvEditModelo" hidden>
          <div class="pv-msg-barra"><select id="pvEditSel" onchange="ProvasDev.editarModelo(this.value)" aria-label="Modelo a editar"></select></div>
          <input id="pvEditTit" maxlength="80" placeholder="Nome do modelo">
          <textarea id="pvEditTxt" style="min-height:160px" placeholder="Texto do modelo. Marcadores: {pedido} {video} {embalagem} {produto}"></textarea>
          <div class="pv-msg-barra" style="margin:8px 0 0;align-items:center">
            <label style="display:flex;align-items:center;gap:6px;font-size:.8rem"><input type="checkbox" id="pvEditOk"> ⭐ já funcionou</label>
            <span style="flex:1"></span>
            <button type="button" class="pv-btn perigo alvo-fitts ss-press" onclick="ProvasDev.excluirModelo()"><i class="fas fa-trash"></i> Excluir</button>
            <button type="button" class="pv-btn alvo-fitts ss-press" onclick="document.getElementById('pvEditModelo').hidden=true">Fechar</button>
            <button type="button" class="pv-btn pri alvo-fitts ss-press" onclick="ProvasDev.salvarEdicaoModelo(this)"><i class="fas fa-floppy-disk ss-sec"></i> Salvar modelo</button>
          </div>
          <span class="pv-ajuda">Os marcadores {pedido} {video} {embalagem} {produto} são trocados sozinhos ao usar o modelo; trechos entre [colchetes] ficam para você completar.</span>
        </div>
        <div class="pv-campo"><textarea id="pvMsgMl" style="min-height:150px" placeholder="Escolha um modelo acima ou escreva a mensagem. Marcadores trocados sozinhos: {pedido} {video} {embalagem} {produto}">${esc(o.mensagem_ml || '')}</textarea>
        <span class="pv-ajuda">${o.embalagem ? `Embalagem deste pedido: <b>${esc(embalagemTxt(o.embalagem))}</b> (da bipagem).` : 'Sem vídeo de embalagem deste pedido no sistema (ficam 30 dias) — o horário fica entre [colchetes].'} Troque os trechos entre [colchetes]. ⭐ = modelo que já funcionou.</span></div>
      </div>
      <div class="pv-bloco pv-interno ss-pop" style="animation-delay:60ms"><h4><i class="fas fa-lock"></i> Anotações internas <span style="font-weight:400;text-transform:none;letter-spacing:0">— só para a equipe, não vai para o PDF nem para a IA</span></h4>
        ${campo('pvInterno', 'Anotações internas', `<textarea id="pvInterno" placeholder="Ex.: liguei para o comprador; aguardando foto do produto; conferir com o embalador do dia…">${esc(o.anotacoes_internas || '')}</textarea>`, 'Fica no histórico (auditoria) e no Excel interno.')}
      </div>
      <div class="pv-bloco ss-pop" style="animation-delay:80ms"><h4><i class="fas fa-images"></i> Evidências <span style="font-weight:400;text-transform:none;letter-spacing:0">— fotos, vídeos, comprovantes e documentos, cada um com legenda</span></h4>
        <label class="pv-drop alvo-amplo" id="pvDrop"><input type="file" id="pvArquivos" multiple accept="image/*,video/*,application/pdf" hidden onchange="ProvasDev.adicionar(this.files); this.value=''">
          <i class="fas fa-cloud-arrow-up" style="font-size:1.6rem"></i><div style="margin-top:6px"><b>Clique ou arraste</b> fotos, vídeos e documentos (PDF)</div>
          <div class="pv-ajuda">Fotos vão DENTRO do PDF · documentos viram link + QR Code · com link do Drive, o PDF usa só ele como vídeo · cada arquivo tem botão baixar · até 300 MB · vídeos enviados são apagados após 3 meses</div></label>
        <div class="pv-evs" id="pvEvs"></div>
      </div>
      <div class="pv-bloco ss-pop" style="animation-delay:120ms"><h4><i class="fas fa-sack-dollar"></i> Controle financeiro e situação</h4>
        <div class="pv-g2">
          ${campo('pvStatus', 'Status da ocorrência', `<select id="pvStatus" onchange="ProvasDev.situacaoMudou(this)">${opcoesSituacao(o.situacao || o.status)}</select>
            <div class="pv-novo-motivo pv-novo-sit" id="pvNovaSit" hidden><input id="pvNovaSitTxt" maxlength="30" placeholder="Nome do status (até 30 letras)"
              oninput="document.getElementById('pvNovaSitN').textContent = this.value.length + '/30'"
              onkeydown="if(event.key==='Enter'){event.preventDefault();ProvasDev.salvarSituacao()}else if(event.key==='Escape'){event.stopPropagation();ProvasDev.cancelarSituacao()}">
              <span class="pv-ajuda" id="pvNovaSitN" style="align-self:center">0/30</span>
              <select id="pvNovaSitBase" title="Com qual status ele funciona (regras de prejuízo, checklist e relatórios)">${Object.entries(ST).map(([k, v]) => `<option value="${k}">funciona como: ${v.label}</option>`).join('')}</select>
              <button type="button" class="pv-btn pri ss-press" onclick="ProvasDev.salvarSituacao()"><i class="fas fa-check ss-sec"></i> Adicionar</button>
              <button type="button" class="pv-btn ss-press alvo-amplo" onclick="ProvasDev.cancelarSituacao()" title="Cancelar"><i class="fas fa-xmark"></i></button></div>`,
            'Status próprios funcionam como um dos 6 status base. Não achou? "+ Adicionar status…"')}
          ${campo('pvConclusao', 'Data de conclusão', `<input id="pvConclusao" type="date" value="${esc(o.data_conclusao || '')}">`, 'Preenchida sozinha ao concluir.')}
        </div>
        ${campo('pvReputacao', 'Afetou a reputação?', `<select id="pvReputacao" style="max-width:260px"><option value="" ${!o.afetou_reputacao ? 'selected' : ''}>Ainda não sei</option><option value="sim" ${o.afetou_reputacao === 'sim' ? 'selected' : ''}>Sim — afetou a reputação</option><option value="nao" ${o.afetou_reputacao === 'nao' ? 'selected' : ''}>Não afetou</option></select>`, 'Veja na reclamação do Mercado Livre se ela conta para a reputação.')}
        <div class="pv-g2">
          <div id="pvPrejWrap">${campo('pvPrejuizo', 'Valor do prejuízo (R$)', `<input id="pvPrejuizo" inputmode="decimal" value="${o.prejuizo != null ? String(o.prejuizo).replace('.', ',') : ''}" placeholder="0,00">`, 'Obrigatório para finalizar a prova (use 0 se não houve perda) e em "Prejuízo confirmado" — aí também vai para o prejuízo da devolução.')}</div>
          <div id="pvRecWrap">${campo('pvRecuperado', 'Valor recuperado (R$)', `<input id="pvRecuperado" inputmode="decimal" value="${o.valor_recuperado != null ? String(o.valor_recuperado).replace('.', ',') : ''}" placeholder="0,00">`)}</div>
        </div>
        ${o.analisado_por ? `<div class="pv-ajuda"><i class="fas fa-user-check"></i> Analisado por <b>${esc(o.analisado_por)}</b>${o.atualizado_por ? ` · última alteração por ${esc(o.atualizado_por)}` : ''}</div>` : ''}
      </div>
      ${o.id ? `<div class="pv-bloco ss-pop" style="animation-delay:200ms"><h4><i class="fas fa-clock-rotate-left"></i> Histórico e chamados</h4>
        <div class="pv-g2" style="align-items:end">
          ${campo('pvChamado', 'Nº do chamado no ML', `<input id="pvChamado" placeholder="Ex.: 123456789">`)}
          ${campo('pvNota', 'Anotação', `<input id="pvNota" placeholder="O que foi pedido / respondido" onkeydown="if(event.key==='Enter'){event.preventDefault();ProvasDev.registrar()}">`)}
        </div>
        <button class="pv-btn ss-press" style="margin-bottom:12px" onclick="ProvasDev.registrar()"><i class="fas fa-plus ss-sec"></i> Registrar</button>
        <ul class="pv-hist" id="pvHist"><li class="pv-ajuda">Carregando…</li></ul></div>` : ''}`;
  }

  function abrirDrawer(o) {
    S.atual = o; S.fila = []; S.chamadoFinal = null; S.desfecho = null; S.sitAnterior = o.situacao || o.status;
    const d = document.getElementById('pvDrawer'), f = document.getElementById('pvFundo');
    d.innerHTML = `
      <div class="pv-dh"><i class="fas fa-folder-open" style="color:var(--primary)"></i><h3>${o.id ? `Pedido ${esc(o.order_id)} ${btnCopiar(o.order_id)}` : 'Nova ocorrência'}</h3>
        ${fullTag(o)}${o.id ? chip(o.status, o.situacao_label) : ''}<button class="pv-x" onclick="ProvasDev.fechar()" title="Fechar (Esc)"><i class="fas fa-xmark"></i></button></div>
      <div class="pv-db">${bannerResultadoMl(o)}<div class="pv-bloco" id="pvCkBox"></div>${o.id ? '<div class="pv-bloco pv-ia" id="pvIaBox"></div>' : ''}${formHtml(o)}</div>
      <div class="pv-df">
        <button class="pv-btn pri alvo-fitts ss-press" id="pvSalvar" onclick="ProvasDev.salvar()"><i class="fas fa-floppy-disk ss-sec"></i> Salvar</button>
        ${!FECHADOS.includes(o.status) ? `<button class="pv-btn fin alvo-fitts ss-press" id="pvBtnFin" onclick="ProvasDev.finalizar()" title="Definir o resultado final do chamado"><i class="fas fa-flag-checkered ss-sec"></i> Finalizar</button>` : ''}
        ${o.id ? `<a class="pv-btn alvo-fitts ss-press" href="${DB.provaPdfUrl(o.id)}"><i class="fas fa-file-pdf"></i> Baixar PDF</a>` : ''}
        ${o.id && o.item_id ? `<button class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.anotarErro('${esc(o.item_id)}', { prova_id: '${o.id}', order_id: '${esc(o.order_id)}' })" title="Registrar um erro do anúncio revelado por esta devolução"><i class="fas fa-bug"></i> Erro no anúncio</button>` : ''}
        <span style="flex:1"></span>
        ${o.id ? `<button class="pv-btn perigo ss-press" onclick="ProvasDev.excluir()"><i class="fas fa-trash"></i> Excluir</button>` : ''}
      </div>
      <div class="pv-fin" id="pvFin" hidden></div>`;
    f.hidden = false; d.hidden = false;
    requestAnimationFrame(() => { f.classList.add('on'); d.classList.add('on'); });
    renderEvidencias(); statusMudou(); checar();
    if (o.id) { carregarHistorico(o.id); carregarIa(o.id); }
    carregarModelosRec(); carregarModelosTexto();
    d.querySelectorAll('input,textarea,select').forEach((el) => el.addEventListener('input', () => { clearTimeout(S.tCk); S.tCk = setTimeout(checar, 150); }));
    const drop = document.getElementById('pvDrop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('on'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('on'); }));
    drop.addEventListener('drop', (e) => adicionar(e.dataTransfer.files));
    if (!o.id) setTimeout(() => document.getElementById('pvPedido').focus({ preventScroll: true }), 380);
  }
  function fechar() {
    const d = document.getElementById('pvDrawer'), f = document.getElementById('pvFundo');
    if (S.fila.length && !confirm(`${S.fila.length} evidência(s) ainda não salva(s). Fechar mesmo assim?`)) return;
    S.fila.forEach((x) => x.url && URL.revokeObjectURL(x.url)); S.fila = [];
    d.classList.remove('on'); f.classList.remove('on');
    setTimeout(() => { d.hidden = true; f.hidden = true; d.innerHTML = ''; }, 420);
  }

  function statusMudou() {
    const st = statusBase();
    document.getElementById('pvPrejWrap').style.opacity = st === 'prejuizo_confirmado' || EXIGE_CHECKLIST.includes(st) ? 1 : .55;
    document.getElementById('pvRecWrap').style.opacity = st === 'recuperado' ? 1 : .55;
    const c = document.getElementById('pvConclusao');
    if (FECHADOS.includes(st) && !c.value) c.value = hojeSP();
    if (st === 'prejuizo_confirmado') document.getElementById('pvPrejuizo').focus();
    if (st === 'recuperado') document.getElementById('pvRecuperado').focus();
    checar();
  }

  // Checklist ao vivo (espelho de provasRegras.checklistProva — o servidor é quem bloqueia de verdade).
  // Conta as evidências já salvas + as da fila (ainda não enviadas, sobem junto no Salvar).
  function checklistForm() {
    const v = (id) => (document.getElementById(id) || {}).value || '';
    const an = (S.atual && S.atual.anexos) || [];
    const arquivos = an.length + S.fila.length;   // qualquer evidência conta e é opcional (08/12/2026)
    const videos = an.filter((a) => a.tipo === 'video').length + S.fila.filter((x) => x.tipo === 'video').length;
    const itens = [
      ['Número do pedido', !!v('pvPedido').trim(), true], ['Identificação do produto', !!v('pvTitulo').trim(), true],
      ['Descrição da ocorrência', !!v('pvOque').trim(), true], ['Evidências anexadas (qualquer arquivo)', arquivos > 0, false],
      ['Vídeo (quando disponível)', !!v('pvLink').trim() || videos > 0, false], ['Contraprova preenchida', !!v('pvContra').trim(), true],
      ['Valor financeiro registrado', v('pvPrejuizo').trim() !== '' && UX.numero(v('pvPrejuizo')) != null, true],
    ];
    return { itens, faltando: itens.filter(([, ok, ob]) => ob && !ok).map(([t]) => t) };
  }
  function checar() {
    const box = document.getElementById('pvCkBox'); if (!box) return;
    const ck = checklistForm();
    const ok = ck.itens.filter(([, o]) => o).length;
    const st = statusBase();
    const vaiFinalizar = EXIGE_CHECKLIST.includes(st) && !(S.atual.id && EXIGE_CHECKLIST.includes(S.atual.status));
    box.innerHTML = `<h4><i class="fas fa-list-check"></i> Checklist de evidências <span style="margin-left:auto;text-transform:none;letter-spacing:0;color:${ck.faltando.length ? '#f59e0b' : '#22c55e'}">${ok}/${ck.itens.length}</span></h4>
      ${vaiFinalizar && ck.faltando.length ? `<div class="pv-alerta vm"><i class="fas fa-lock"></i><div>Para finalizar falta: <b>${ck.faltando.join(', ')}</b>.</div></div>` : ''}
      <div class="pv-ck">${ck.itens.map(([t, o, ob]) => `<div><i class="fas ${o ? 'fa-circle-check' : ob ? 'fa-circle-xmark' : 'fa-circle-minus'}"></i>${t}</div>`).join('')}</div>`;
  }

  // ── Resultado vindo do ML (08/12/2026): sugestão quando a reclamação fecha — o usuário confirma ─────
  function bannerResultadoMl(o) {
    const r = o.ml_resultado;
    if (!r || FECHADOS.includes(o.status)) return '';
    const rec = r.status_sugerido === 'recuperado';
    return `<div class="pv-bloco pv-ml ss-pop" id="pvMlBox" style="--c:${rec ? '#22c55e' : '#ef4444'}">
      <h4><i class="fas fa-flag-checkered" style="color:var(--c)"></i> Reclamação encerrada no Mercado Livre</h4>
      <div style="font-size:.88rem;line-height:1.5">${esc(r.explicacao)}</div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:10px">
        <span>Sugestão: ${chip(r.status_sugerido)}${r.valor ? ` <span class="pv-ajuda">valor da reclamação ${BRL(r.valor)}</span>` : ''}</span>
        <button class="pv-btn pri ss-press alvo-fitts" style="margin-left:auto" onclick="ProvasDev.aplicarResultadoMl()"><i class="fas fa-check ss-sec"></i> Aplicar sugestão</button>
      </div>
      <div class="pv-ajuda" style="margin-top:6px">Confira na reclamação do ML antes de salvar — a decisão final é sua.</div></div>`;
  }
  function aplicarResultadoMl() {
    const r = S.atual && S.atual.ml_resultado; if (!r) return;
    const st = document.getElementById('pvStatus');
    st.value = r.status_sugerido;
    const campoValor = document.getElementById(r.status_sugerido === 'recuperado' ? 'pvRecuperado' : 'pvPrejuizo');
    if (!campoValor.value.trim() && r.valor) campoValor.value = String(r.valor).replace('.', ',');
    statusMudou();
    campoValor.scrollIntoView({ behavior: 'smooth', block: 'center' }); campoValor.classList.add('ss-pop');
    toast('', 'Sugestão aplicada', `${ST[r.status_sugerido].label} — confira o valor e clique em Salvar.`);
  }

  // ── Análise IA (fase 5) no painel ─────────────────────────────────────────────────────────────────
  function iaHtml(a, configurada) {
    const cab = `<h4><i class="fas fa-wand-magic-sparkles" style="color:#a855f7"></i> Análise da IA
      <button class="pv-btn ${a ? '' : 'pri'} ss-press alvo-fitts" id="pvIaBtn" style="margin-left:auto;text-transform:none;letter-spacing:0" onclick="ProvasDev.analisarIa()" ${configurada === false ? 'disabled' : ''}>
        <i class="fas fa-wand-magic-sparkles ss-sec"></i> ${a ? 'Analisar de novo' : 'Analisar com IA'}</button></h4>`;
    if (configurada === false) return cab + '<div class="pv-alerta am"><i class="fas fa-plug-circle-xmark"></i><div>IA não configurada no servidor (falta <code>ANTHROPIC_API_KEY</code> no .env).</div></div>';
    if (!a) return cab + '<div class="pv-ajuda">Gera argumentação, evidências que faltam, inconsistências no relato do comprador, texto para o Mercado Livre e a % de documentação completa. Salve as alterações antes de analisar — a IA lê o que está gravado.</div>';
    const r = a.resultado, p = r.probabilidade_documentacao_completa;
    const lista = (arr, vazio) => (arr && arr.length ? `<ul class="pv-ia-lista">${arr.join('')}</ul>` : `<div class="pv-ajuda">${vazio}</div>`);
    return cab + `
      <div class="pv-ia-topo">
        <div class="pv-ia-gauge ss-pop" style="--p:${p};--c:${probCor(p)}"><b>${p}%</b><span>completa</span></div>
        <div style="flex:1;min-width:0"><div style="font-weight:700">Documentação ${p}% completa</div>
          <div class="pv-ajuda">${esc(r.justificativa_probabilidade || '')}${r.teto_checklist < 100 ? ` · limitada a ${r.teto_checklist}% pelo checklist` : ''}</div>
          <div class="pv-ajuda" style="margin-top:4px">Não é chance de ganhar — a decisão é do Mercado Livre.</div></div>
      </div>
      ${(r.alertas || []).map((t) => `<div class="pv-alerta ${/prometer/.test(t) ? 'vm' : 'am'}"><i class="fas fa-triangle-exclamation"></i><div>${esc(t)}</div></div>`).join('')}
      ${r.dados_insuficientes ? '<div class="pv-alerta am"><i class="fas fa-circle-info"></i><div>A IA indicou que faltam dados para uma análise útil — complete a ocorrência e analise de novo.</div></div>' : ''}
      <div class="pv-ia-sec"><b><i class="fas fa-gavel"></i> Argumentação para contestação</b><div class="pv-ia-txt">${esc(r.argumentacao || '—')}</div></div>
      <div class="pv-ia-sec"><b><i class="fas fa-folder-plus"></i> Evidências que faltam</b>${lista((r.evidencias_faltando || []).map((e) => `<li>${esc(e)}</li>`), 'Nada a acrescentar.')}</div>
      <div class="pv-ia-sec"><b><i class="fas fa-code-compare"></i> Inconsistências no relato do comprador</b>${lista((r.inconsistencias || []).map((i) => `<li>${esc(i.ponto)}${i.base ? `<span class="pv-mot">Base: ${esc(i.base)}</span>` : ''}</li>`), 'Nenhuma inconsistência visível nos dados registrados.')}</div>
      <div class="pv-ia-sec"><b><i class="fas fa-envelope-open-text"></i> Texto para o Mercado Livre</b>
        <textarea id="pvIaTexto" class="pv-ia-area" readonly>${esc(r.texto_ml || '')}</textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
          <button class="pv-btn ss-press" onclick="ProvasDev.copiarLink(document.getElementById('pvIaTexto').value)"><i class="fas fa-copy"></i> Copiar texto</button>
          <button class="pv-btn ss-press" onclick="ProvasDev.usarTextoIa()"><i class="fas fa-arrow-down ss-sec"></i> Usar como contraprova</button>
        </div></div>
      <div class="pv-ajuda" style="margin-top:8px">Gerada em ${new Date(a.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${a.usuario ? ` por ${esc(a.usuario)}` : ''} · ${a.fotos_enviadas} foto(s) analisada(s) · revise antes de enviar.</div>`;
  }
  async function carregarIa(id) {
    const box = document.getElementById('pvIaBox'); if (!box) return;
    box.innerHTML = '<div class="pv-ajuda">Carregando análise…</div>';
    try { const r = await DB.getProvaIa(id); S.ia = r; box.innerHTML = iaHtml((r.itens || [])[0], r.configurada); }
    catch (e) { box.innerHTML = `<div class="pv-ajuda">Erro: ${esc(e.message)}</div>`; }
  }
  async function analisarIa() {
    const btn = document.getElementById('pvIaBtn');
    if (S.fila.length) return toast('aviso', 'Salve antes', 'Há evidências ainda não enviadas — clique em Salvar e depois analise.');
    try {
      const a = await UX.aguardar(btn, DB.analisarProvaIa(S.atual.id));
      if (a && a.error) throw new Error(a.error);
      const box = document.getElementById('pvIaBox');
      box.innerHTML = iaHtml(a, true);
      box.querySelector('.pv-ia-gauge').classList.add('ss-bounce');
      toast('', 'Análise pronta', `Documentação ${a.resultado.probabilidade_documentacao_completa}% completa`);
      carregarHistorico(S.atual.id); recarregar();
    } catch (e) { toast('erro', 'A IA não respondeu', esc(e.message)); }
  }

  const HIST_COR = { ia: '#a855f7', criada: '#22c55e', status: '#3b82f6', alteracao: '#64748b', anexo: '#a855f7', chamado: '#f59e0b', nota: '#94a3b8', excluida: '#ef4444' };
  const NOME_CAMPO = { titulo: 'título', motivo: 'motivo', contra_prova: 'contraprova', o_que_houve: 'descrição', video_link: 'link do vídeo', prejuizo: 'prejuízo',
    valor_recuperado: 'recuperado', anotacoes_internas: 'anotações internas', data_ocorrencia: 'data', data_conclusao: 'conclusão', prazo_contestacao: 'prazo', afetou_reputacao: 'reputação', store_id: 'loja', order_id: 'pedido', legenda: 'legenda' };
  async function carregarHistorico(id) {
    const ul = document.getElementById('pvHist'); if (!ul) return;
    try {
      const r = await DB.getProvaHistorico(id);
      ul.innerHTML = (r.itens || []).map((h) => {
        const dif = h.tipo === 'alteracao' && h.dados ? Object.entries(h.dados).map(([k, [a, d]]) => `${NOME_CAMPO[k] || k}: ${esc(a ?? '—')} → ${esc(d ?? '—')}`).join(' · ') : '';
        return `<li style="--c:${HIST_COR[h.tipo] || 'var(--border)'}"><div>${h.tipo === 'chamado' ? `<b>Chamado ${esc(h.chamado_numero)}</b> ` : ''}${esc(h.descricao || '')}</div>
          ${dif ? `<div class="dif">${dif}</div>` : ''}<div class="q">${new Date(h.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${h.usuario ? ` · ${esc(h.usuario)}` : ''}</div></li>`;
      }).join('') || '<li class="pv-ajuda">Sem histórico.</li>';
    } catch (e) { ul.innerHTML = `<li class="pv-ajuda">Erro: ${esc(e.message)}</li>`; }
  }
  async function registrar() {
    const ch = document.getElementById('pvChamado').value.trim(), nota = document.getElementById('pvNota').value.trim();
    if (!ch && !nota) return toast('aviso', 'Nada para registrar', 'Informe o nº do chamado ou uma anotação.');
    try {
      const r = await DB.registrarProvaHistorico(S.atual.id, { tipo: ch ? 'chamado' : 'nota', chamado_numero: ch, descricao: nota });
      if (r && r.error) throw new Error(r.error);
      document.getElementById('pvChamado').value = ''; document.getElementById('pvNota').value = '';
      toast('', ch ? 'Chamado registrado' : 'Anotação registrada', esc(ch || nota));
      carregarHistorico(S.atual.id);
    } catch (e) { toast('erro', 'Não registrou', esc(e.message)); }
  }

  async function buscarPedido() {
    const num = document.getElementById('pvPedido').value.trim();
    const auto = document.getElementById('pvAuto');
    if (!num) return;
    auto.textContent = 'Buscando…';
    try {
      const r = await DB.buscarPedidoProva(num);
      const p = r.pedidos[0];
      document.getElementById('pvPedido').value = p.order_id;
      if (p.store_id) document.getElementById('pvLoja').value = String(p.store_id);
      if (!document.getElementById('pvTitulo').value) document.getElementById('pvTitulo').value = p.titulo || '';
      if (p.data_reclamacao && !S.atual.id) document.getElementById('pvData').value = p.data_reclamacao;
      const oq = document.getElementById('pvOque');
      if (!oq.value && p.motivo_ml) oq.value = `Motivo informado pelo comprador no Mercado Livre: "${p.motivo_ml}".`;
      if (p.prazo && !document.getElementById('pvPrazo').value) S.prazoMl = p.prazo;
      auto.innerHTML = `✔ ${esc(p.loja || '')} · venda de ${dataBR(p.data_venda)} · ${BRL(p.total_amount)}${p.claim_id ? ` · reclamação ${esc(p.claim_id)} (${esc(p.status_reclamacao || '')})` : ' · sem reclamação registrada'}`
        + (p.sku ? ` · SKU ${esc(p.sku)}` : '') + (p.prazo ? ` · prazo ML ${prazoBadge(p.prazo)}` : '')
        + (p.reincidencia_comprador ? `<div class="pv-alerta am" style="margin-top:8px"><i class="fas fa-repeat"></i><div>Comprador <b>${esc(p.comprador)}</b> já tem ${p.reincidencia_comprador} outra(s) devolução(ões).</div></div>` : '')
        + (p.devolucoes_anuncio_90d > 2 ? `<div class="pv-alerta am" style="margin-top:8px"><i class="fas fa-triangle-exclamation"></i><div>Este anúncio teve ${p.devolucoes_anuncio_90d} devoluções em 90 dias.</div></div>` : '')
        + (p.prova_existente && String(p.prova_existente) !== String(S.atual.id || '') ? `<div class="pv-alerta vm" style="margin-top:8px"><i class="fas fa-copy"></i><div>Já existe uma ocorrência deste pedido. <a href="#" onclick="ProvasDev.abrir(${p.prova_existente});return false" style="color:#fca5a5;font-weight:700">Abrir a existente</a></div></div>` : '');
      checar();
    } catch (e) { auto.textContent = e.message || 'Pedido não encontrado — preencha loja e título à mão.'; }
  }

  // Contraprovas de casos "Recuperado" (mesmo motivo primeiro) — viram modelo a 1 clique (08/12/2026)
  async function carregarModelosRec() {
    const g = document.getElementById('pvModelosRec'); if (!g) return;
    const motivo = (document.getElementById('pvMotivo') || {}).value;
    try {
      const r = await DB.getProvaModelos({ motivo: motivo && motivo !== '__novo__' ? motivo : '', exceto: S.atual.id || '' });
      S.modelosRec = Object.fromEntries((r.itens || []).map((m) => [`rec:${m.id}`, m]));
      g.innerHTML = (r.itens || []).length ? r.itens.map((m) => `<option value="rec:${m.id}">${m.mesmo_motivo ? '★ ' : ''}${esc(m.motivo_label || 'sem motivo')} · ${BRL(m.valor_recuperado)} · pedido ${esc(m.order_id)}</option>`).join('')
        : '<option disabled>nenhum caso recuperado ainda</option>';
    } catch (_) { g.innerHTML = '<option disabled>não carregou</option>'; }
  }
  // ── Modelos de frases (v157): biblioteca no banco; marcadores {pedido} {video} {embalagem} {produto} trocados ao usar ──
  const hm = (d) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  function embalagemTxt(e) { return e ? `${new Date(e.fim).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}, ${hm(e.inicio)} a ${hm(e.fim)}` : ''; }
  function preencherMarcadores(t) {
    const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
    return t.replace(/\{pedido\}/g, v('pvPedido') || '[nº do pedido]').replace(/\{video\}/g, v('pvLink') || '[link do vídeo]')
      .replace(/\{embalagem\}/g, (S.atual && S.atual.embalagem) ? embalagemTxt(S.atual.embalagem) : '[data e horário da embalagem]')
      .replace(/\{produto\}/g, v('pvTitulo') || '[produto]');
  }
  async function carregarModelosTexto() {
    try {
      const r = await DB.getModelosTexto();
      S.modelosTexto = Object.fromEntries((r.itens || []).map((m) => [String(m.id), m]));
      const opc = (tipo) => (r.itens || []).filter((m) => m.tipo === tipo).map((m) => `<option value="txt:${m.id}">${m.funcionou ? '⭐ ' : ''}${esc(m.titulo)}</option>`).join('');
      const sel = document.getElementById('pvMsgModelo');
      if (sel) sel.innerHTML = `<option value="">Usar modelo de frase…</option>${opc('mensagem_ml') || '<option disabled>nenhum modelo ainda</option>'}<option value="__gerenciar__">✎ Editar / excluir modelos…</option>`;
      const g = document.getElementById('pvModelosMeus');
      if (g) g.innerHTML = opc('contraprova') || '<option disabled>nenhum ainda — salve um texto</option>';
    } catch (_) { /* a lista de modelos é ajuda: sem ela, o campo continua funcionando */ }
  }
  function usarModeloTexto(sel, alvo) {
    const v = sel.value; sel.value = '';
    if (v === '__gerenciar__') return gerenciarModelos();
    const m = S.modelosTexto && S.modelosTexto[v.replace('txt:', '')]; if (!m) return;
    const ta = document.getElementById(alvo), t = preencherMarcadores(m.texto);
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${t}` : t;
    ta.focus(); ta.classList.remove('ss-pop'); void ta.offsetWidth; ta.classList.add('ss-pop');
    DB.marcarModeloTexto(m.id, { uso: true }).catch(() => null);
    toast('', `Modelo: ${esc(m.titulo)}`, (/\[/.test(t) ? 'Troque os trechos entre [colchetes].' : 'Pronto para copiar.'));
  }
  function novoModeloTexto(alvo, tipo) {
    if (!document.getElementById(alvo).value.trim()) return toast('aviso', 'Texto vazio', 'Escreva o texto antes de salvar como modelo.');
    S.novoModelo = { alvo, tipo };
    const box = document.getElementById('pvNovoModelo'); box.hidden = false;
    if (tipo === 'contraprova') document.getElementById('pvContra').closest('.pv-campo').after(box);
    else document.querySelector('.pv-msg-barra').after(box);
    document.getElementById('pvNovoModeloTit').focus();
  }
  async function salvarModeloTexto() {
    const tit = document.getElementById('pvNovoModeloTit').value.trim();
    if (tit.length < 3) return toast('aviso', 'Dê um nome', 'O modelo precisa de um nome (3 a 80 letras).');
    // Guarda o texto genérico: o que veio deste pedido volta a ser marcador ({pedido} {video} {embalagem})
    let texto = document.getElementById(S.novoModelo.alvo).value.trim();
    const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
    if (v('pvPedido')) texto = texto.split(v('pvPedido')).join('{pedido}');
    if (v('pvLink')) texto = texto.split(v('pvLink')).join('{video}');
    if (S.atual && S.atual.embalagem) texto = texto.split(embalagemTxt(S.atual.embalagem)).join('{embalagem}');
    const r = await DB.criarModeloTexto({ titulo: tit, texto, tipo: S.novoModelo.tipo, funcionou: document.getElementById('pvNovoModeloOk').checked });
    if (!r || r.error) return toast('erro', 'Não salvou', esc((r && r.error) || 'erro'));
    document.getElementById('pvNovoModelo').hidden = true; document.getElementById('pvNovoModeloTit').value = '';
    await carregarModelosTexto();
    toast('', 'Modelo salvo', `<b>${esc(r.titulo)}</b> — aparece em "Usar modelo" nos próximos casos.`);
  }
  // Editar / excluir modelos (10/12/2026): painel com a lista, nome, texto cru (com os marcadores) e ⭐.
  function gerenciarModelos(id) {
    const lista = Object.values(S.modelosTexto || {});
    if (!lista.length) return toast('aviso', 'Sem modelos', 'Nenhum modelo salvo ainda.');
    const box = document.getElementById('pvEditModelo'); box.hidden = false;
    document.getElementById('pvEditSel').innerHTML = lista.map((m) => `<option value="${m.id}">${m.funcionou ? '⭐ ' : ''}${esc(m.titulo)} — ${m.tipo === 'contraprova' ? 'contraprova' : 'mensagem ao ML'}</option>`).join('');
    editarModelo(id || lista[0].id);
    box.classList.remove('ss-pop'); void box.offsetWidth; box.classList.add('ss-pop');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function editarModelo(id) {
    const m = (S.modelosTexto || {})[String(id)]; if (!m) return;
    S.editModelo = m.id;
    document.getElementById('pvEditSel').value = String(m.id);
    document.getElementById('pvEditTit').value = m.titulo;
    document.getElementById('pvEditTxt').value = m.texto;
    document.getElementById('pvEditOk').checked = !!m.funcionou;
  }
  async function salvarEdicaoModelo(btn) {
    const id = S.editModelo; if (!id) return;
    const body = { titulo: document.getElementById('pvEditTit').value, texto: document.getElementById('pvEditTxt').value, funcionou: document.getElementById('pvEditOk').checked };
    const r = await UX.aguardar(btn, DB.marcarModeloTexto(id, body));
    if (!r || r.error) return toast('erro', 'Não salvou', esc((r && r.error) || 'erro'));
    await carregarModelosTexto(); gerenciarModelos(id);
    toast('', 'Modelo atualizado', esc(body.titulo.trim()));
  }
  async function excluirModelo() {
    const m = (S.modelosTexto || {})[String(S.editModelo)]; if (!m) return;
    if (!confirm(`Excluir o modelo "${m.titulo}"? Ele some da lista (fica guardado no banco).`)) return;
    await DB.marcarModeloTexto(m.id, { excluir: true });
    await carregarModelosTexto();
    document.getElementById('pvEditModelo').hidden = !Object.keys(S.modelosTexto || {}).length;
    if (Object.keys(S.modelosTexto || {}).length) gerenciarModelos();
    toast('', 'Modelo excluído', esc(m.titulo));
  }


  function modelo(sel) {
    if (sel.value === '__salvar__') { sel.value = ''; return novoModeloTexto('pvContra', 'contraprova'); }
    if (sel.value === '__gerenciar__') { sel.value = ''; return gerenciarModelos(); }
    if (sel.value.startsWith('txt:')) return usarModeloTexto(sel, 'pvContra');
    const rec = S.modelosRec && S.modelosRec[sel.value];
    const t = rec ? rec.contra_prova : MODELOS[sel.value]; sel.value = '';
    if (rec) toast('', 'Modelo de caso recuperado', `Pedido ${esc(rec.order_id)} · ${BRL(rec.valor_recuperado)} — troque os dados pelos deste pedido.`);
    if (!t) return;
    const ta = document.getElementById('pvContra');
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${t}` : t;
    ta.focus();
  }

  // ── Evidências ──────────────────────────────────────────────────────────────────────────────────
  // Foto: reduz para JPEG ≤ 1600 px antes de enviar (PDF leve e compatível; o pdfkit só embute JPEG/PNG).
  async function prepararFoto(file) {
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return file;
    try {
      const bmp = await createImageBitmap(file);
      const esc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      if (esc === 1 && file.type === 'image/jpeg' && file.size < 900 * 1024) return file;
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * esc); c.height = Math.round(bmp.height * esc);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch (_) { return file; }
  }
  function tipoDe(f) { return f.type.startsWith('image/') ? 'foto' : f.type.startsWith('video/') ? 'video' : 'documento'; }
  function adicionar(lista) {
    for (const f of [...(lista || [])]) {
      if (!/^(image|video)\//.test(f.type) && f.type !== 'application/pdf') { toast('aviso', 'Arquivo não aceito', `${esc(f.name)} — envie foto, vídeo ou PDF`); continue; }
      if (f.size > 300 * 1024 * 1024) { toast('aviso', 'Arquivo grande demais', `${esc(f.name)} passa de 300 MB`); continue; }
      S.fila.push({ file: f, tipo: tipoDe(f), legenda: '', url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null });
    }
    renderEvidencias();
  }
  function cartao({ tipo, url, legenda, nome, novo, idx, aid, link, interno, imagem }) {
    // Imagem pode alternar foto ↔ documento (na fila e depois de salva): foto entra no PDF e conta no checklist.
    const troca = imagem ? `<button class="alvo-amplo" onclick="ProvasDev.${novo ? `trocarFila(${idx})` : `trocarSalvo(${aid}, this)`}" title="${tipo === 'foto' ? 'Marcar como comprovante/documento (vira link + QR no PDF)' : 'Marcar como FOTO (entra no PDF e conta no checklist)'}">${tipo === 'foto' ? '📄 doc' : '📷 foto'}</button>` : '';
    const ico = tipo === 'video' ? 'fa-film' : tipo === 'documento' ? 'fa-file-pdf' : 'fa-image';
    const th = url ? `style="background-image:url('${url}')"` : '';
    return `<div class="pv-ev ss-pop"><div class="th" ${th}>${url ? '' : `<i class="fas ${ico}"></i>`}<span class="tp">${tipo}</span>${novo ? '<span class="nv">novo</span>' : ''}</div>
      <input placeholder="Legenda desta evidência" value="${esc(legenda || '')}" ${novo ? `oninput="ProvasDev.legendaFila(${idx}, this.value)"` : `onchange="ProvasDev.legendaSalva(${aid}, this.value)"`} title="${esc(nome || '')}">
      <div class="ac">${novo ? troca + `<button onclick="ProvasDev.tirarFila(${idx})"><i class="fas fa-xmark"></i> tirar</button>`
        : `<a class="baixar alvo-amplo" href="${DB.anexoProvaUrl(aid, true)}" download title="Baixar o arquivo original (para enviar ao atendente)"><i class="fas fa-download"></i> baixar</a><a class="alvo-amplo" href="${DB.anexoProvaUrl(aid)}" target="_blank" rel="noopener" title="Abrir em outra aba"><i class="fas fa-up-right-from-square"></i></a>${link ? `<button class="doc alvo-amplo" onclick="ProvasDev.copiarLink('${esc(link)}')" title="Copiar link temporário (o mesmo do QR Code, vale ${(S.atual && S.atual.link_validade_dias) || 60} dias)"><i class="fas fa-link"></i></button>` : ''}<button class="alvo-amplo" onclick="ProvasDev.copiarLink('${esc(interno)}')" title="Copiar link interno (sempre funciona, com login)"><i class="fas fa-lock"></i></button>${troca}<button class="alvo-amplo" onclick="ProvasDev.apagarAnexo(${aid})" title="Remover (fica guardada no histórico)"><i class="fas fa-trash"></i></button>`}</div></div>`;
  }
  function renderEvidencias() {
    const box = document.getElementById('pvEvs'); if (!box) return;
    const salvos = (S.atual.anexos || []).map((a) => cartao({ tipo: a.tipo, url: a.tipo === 'foto' || /^image\//.test(a.mime) ? DB.anexoProvaUrl(a.id) : null, legenda: a.legenda, nome: a.nome_original, aid: a.id, link: a.link_publico || '', interno: a.link_interno, imagem: /^image\//.test(a.mime || '') }));
    const novos = S.fila.map((x, i) => cartao({ tipo: x.tipo, url: x.url, legenda: x.legenda, nome: x.file.name, novo: true, idx: i, imagem: /^image\//.test(x.file.type) }));
    box.innerHTML = salvos.concat(novos).join('') || '<div class="pv-ajuda">Nenhuma evidência ainda.</div>';
    checar();
  }

  // Botão Finalizar (v153): "Como terminou?" — prejuízo assumido / revertido (valor retomado) / devolução do produto.
  // Preenche status + valor no formulário e salva pelo fluxo normal (checklist, regras e ida automática para a aba certa).
  const DESFECHOS = {
    prejuizo:  { base: 'prejuizo_confirmado', pref: 'assumido_prejuizo', ico: 'fa-circle-exclamation', cor: '#ef4444', t: 'Prejuízo assumido', s: 'Não teve volta. Informe quanto foi perdido.', campo: ['pvPrejuizo', 'Valor do prejuízo (R$)'] },
    revertido: { base: 'recuperado', pref: 'revertido_valor_retomado', ico: 'fa-hand-holding-dollar', cor: '#22c55e', t: 'Revertido — valor retomado', s: 'O ML devolveu o dinheiro. Informe o valor recuperado.', campo: ['pvRecuperado', 'Valor recuperado (R$)'] },
    chamado:   { base: 'contestacao_aberta', pref: 'contestacao_aberta', ico: 'fa-headset', cor: '#a855f7', t: 'Abrir chamado — tentar reverter', s: 'Contestar no ML para reverter o prejuízo. Fica em "Aguardando resultado" até a resposta.', chamado: true },
    devolucao: { base: AG_DEV, pref: AG_DEV, ico: 'fa-truck-ramp-box', cor: '#0ea5e9', t: 'Devolução do produto', s: 'O produto vai voltar. Fica em "Aguardando devolução" até você confirmar que chegou.' },
  };
  function finalizar(escolha) {
    const box = document.getElementById('pvFin'); if (!box) return;
    S.desfecho = escolha || S.desfecho || null;
    const d = DESFECHOS[S.desfecho];
    const nomes = d ? Object.entries(SITUACOES).filter(([, x]) => x.status_base === d.base) : [];
    const atualSel = d && nomes.some(([c]) => c === d.pref) ? d.pref : nomes.length ? nomes[0][0] : '';
    box.innerHTML = `<h4><i class="fas fa-flag-checkered" style="color:#22c55e"></i> Como terminou este chamado?</h4>
      <div class="pv-ajuda">O status final fica definido aqui e a ocorrência vai sozinha para a aba certa.</div>
      <div class="pv-fin-ops">${Object.entries(DESFECHOS).map(([k, x]) => `<button type="button" class="pv-fin-op ss-press ${k === S.desfecho ? 'on ss-pop' : ''}" style="--c:${x.cor}" onclick="ProvasDev.finalizar('${k}')">
        <i class="fas ${x.ico} ss-sec"></i><b>${x.t}</b><small>${x.s}</small></button>`).join('')}</div>
      ${d ? `<div class="pv-fin-det">
        ${nomes.length > 1 ? `<div class="pv-campo"><label for="pvFinSit">Status final</label><select id="pvFinSit">${nomes.map(([c, x]) => `<option value="${esc(c)}" ${c === atualSel ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>` : `<input type="hidden" id="pvFinSit" value="${esc(atualSel)}">`}
        ${d.chamado ? `<div class="pv-campo"><label for="pvFinChamado">Nº do chamado no ML <small class="pv-ajuda">(opcional)</small></label><input id="pvFinChamado" placeholder="Ex.: 123456789" maxlength="40"></div>
          <div class="pv-campo"><label for="pvFinNota">Anotação do chamado <small class="pv-ajuda">(opcional)</small></label><input id="pvFinNota" placeholder="O que foi pedido ao ML" maxlength="300"></div>` : ''}
        ${d.campo ? `<div class="pv-campo"><label for="pvFinValor">${d.campo[1]}</label><input id="pvFinValor" inputmode="decimal" placeholder="0,00" value="${esc(document.getElementById(d.campo[0]).value)}"></div>` : ''}
      </div>` : ''}
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="pv-btn fin alvo-fitts ss-press" ${d ? '' : 'disabled'} onclick="ProvasDev.confirmarFinal()"><i class="fas fa-check ss-sec"></i> ${S.desfecho === 'devolucao' ? 'Confirmar — aguardar devolução' : S.desfecho === 'chamado' ? 'Confirmar — chamado aberto' : 'Confirmar e finalizar'}</button>
        <button class="pv-btn alvo-fitts ss-press" onclick="ProvasDev.cancelarFinal()">Cancelar</button></div>`;
    if (box.hidden) { box.hidden = false; box.classList.add('ss-pop'); }
    const v = document.getElementById('pvFinValor'); if (v && escolha) v.focus();
  }
  function confirmarFinal() {
    const d = DESFECHOS[S.desfecho]; if (!d) return;
    if (d.campo) {
      const n = UX.numero(document.getElementById('pvFinValor').value);
      if (!(n > 0)) { document.getElementById('pvFinValor').focus(); return toast('aviso', 'Falta o valor', `Informe o ${d.campo[1].toLowerCase()}.`); }
      document.getElementById(d.campo[0]).value = String(n).replace('.', ',');
    }
    // Chamado (4ª opção): o nº/anotação vão para o histórico depois de salvar; a ocorrência vai para "Aguardando resultado".
    S.chamadoFinal = d.chamado ? { numero: (document.getElementById('pvFinChamado').value || '').trim(), nota: (document.getElementById('pvFinNota').value || '').trim() } : null;
    const sel = document.getElementById('pvStatus');
    sel.value = document.getElementById('pvFinSit').value || d.base;
    sel.dispatchEvent(new Event('change'));
    document.getElementById('pvFin').hidden = true;
    salvar();
  }

  async function salvar() {
    const btn = document.getElementById('pvSalvar');
    const num = (id) => { const v = document.getElementById(id).value.trim(); if (!v) return ''; const n = UX.numero(v); return n == null ? v : n; };
    const body = {
      order_id: document.getElementById('pvPedido').value.trim(), store_id: document.getElementById('pvLoja').value || null,
      titulo: document.getElementById('pvTitulo').value, data_ocorrencia: UX.data(document.getElementById('pvData').value) || hojeSP(),
      motivo: (v => (v && v !== '__novo__' ? v : null))(document.getElementById('pvMotivo').value), prazo_contestacao: UX.data(document.getElementById('pvPrazo').value) || null,
      o_que_houve: document.getElementById('pvOque').value, contra_prova: document.getElementById('pvContra').value,
      anotacoes_internas: document.getElementById('pvInterno').value,
      mensagem_ml: document.getElementById('pvMsgMl').value,
      video_link: document.getElementById('pvLink').value.trim(), status: statusBase(), situacao: document.getElementById('pvStatus').value,
      prejuizo: num('pvPrejuizo'), valor_recuperado: num('pvRecuperado'),
      data_conclusao: UX.data(document.getElementById('pvConclusao').value) || null,
      afetou_reputacao: document.getElementById('pvReputacao').value || '',
      full_manual: document.getElementById('pvFull').value || '',
    };
    // Checklist antes de finalizar: avisa na hora (o servidor confere de novo)
    const ck = checklistForm();
    const finalizando = EXIGE_CHECKLIST.includes(body.status) && !(S.atual.id && EXIGE_CHECKLIST.includes(S.atual.status));
    if (finalizando && ck.faltando.length) { checar(); document.getElementById('pvCkBox').scrollIntoView({ behavior: 'smooth' }); return toast('aviso', 'Checklist incompleto', `Falta: ${ck.faltando.join(', ')}`); }
    const enviados = S.fila.length;
    try {
      const salvo = await UX.aguardar(btn, (async () => {
        // Evidências da fila sobem ANTES de mudar o status: o servidor confere o checklist (fotos) contando só o que já foi enviado
        // (bug 08/12/2026: "Antes de finalizar, falta: Fotos anexadas" com as fotos ainda na fila). Nova ocorrência já finalizada:
        // grava "em análise", sobe as evidências e só então finaliza.
        const enviarFila = async (id, jaSalva) => {
          if (!S.fila.length) return;
          const fd = new FormData();
          fd.append('legendas', JSON.stringify(S.fila.map((x) => x.legenda)));
          fd.append('tipos', JSON.stringify(S.fila.map((x) => x.tipo)));
          for (const x of S.fila) fd.append('arquivos', x.tipo === 'foto' ? await prepararFoto(x.file) : x.file);
          const up = await DB.enviarAnexosProva(id, fd);
          if (!up || up.error) throw new Error(`${jaSalva ? 'Ocorrência salva, mas as' : 'As'} evidências falharam: ${(up && up.error) || DB.lastError || 'erro no envio'}`);
          S.fila.forEach((x) => x.url && URL.revokeObjectURL(x.url)); S.fila = [];
        };
        let r;
        if (S.atual.id) {
          await enviarFila(S.atual.id, false);
          r = await DB.atualizarProva(S.atual.id, body);
          if (r && r.error) { const e = new Error(r.error); e.existente = r.prova_existente; throw e; }
        } else {
          const doisPassos = finalizando;
          r = await DB.criarProva(doisPassos ? { ...body, status: 'em_analise' } : body);
          if (r && r.error) { const e = new Error(r.error); e.existente = r.prova_existente; throw e; }
          await enviarFila(r.id, true);
          if (doisPassos) { r = await DB.atualizarProva(r.id, { status: body.status }); if (r && r.error) throw new Error(r.error); }
        }
        return r;
      })());
      const nomeSit = (SITUACOES[salvo.situacao] && SITUACOES[salvo.situacao].label) || ST[salvo.status].label;
      if (!(S.chamadoFinal && salvo.status === 'contestacao_aberta')) toast('', S.atual.id ? 'Ocorrência atualizada' : 'Ocorrência criada', `Pedido <b>${esc(salvo.order_id)}</b> · ${esc(nomeSit)}${enviados ? ` · ${enviados} evidência(s) enviada(s)` : ''}${FECHADOS.includes(salvo.status) ? ' · foi para a aba <b>Finalizados</b>' : salvo.status === AG_DEV ? ' · foi para <b>Aguardando devolução</b>' : ''}`);
      // Finalizou agora → fecha o painel, a linha sai da lista (ss-sai) e a tela vai sozinha para a aba Finalizados,
      // com a ocorrência destacada (pedido do usuário 08/12/2026). Ela já entra no relatório "Por status".
      // Idem para "Aguardando devolução" (v153): vai para a aba dela.
      // Chamado aberto pelo Finalizar: registra o nº/anotação no histórico e mostra a lista "Aguardando resultado".
      if (S.chamadoFinal && salvo.status === 'contestacao_aberta') {
        const ch = S.chamadoFinal; S.chamadoFinal = null;
        if (ch.numero || ch.nota) await DB.registrarProvaHistorico(salvo.id, { tipo: ch.numero ? 'chamado' : 'nota', chamado_numero: ch.numero, descricao: ch.nota || 'Chamado aberto para tentar reverter o prejuízo' }).catch(() => null);
        fechar(); ProvasDev.irPendencia('aguardando');
        toast('', 'Chamado aberto', `Pedido <b>${esc(salvo.order_id)}</b> · aguardando o resultado do ML${ch.numero ? ` · chamado ${esc(ch.numero)}` : ''}`);
        return;
      }
      S.chamadoFinal = null;
      const destino = FECHADOS.includes(salvo.status) && !FECHADOS.includes(S.atual.status) ? ['finalizados', 'pvFinCorpo']
        : salvo.status === AG_DEV && S.atual.status !== AG_DEV ? ['aguardando', 'pvAgCorpo']
        : ATEND.includes(salvo.status) && !ATEND.includes(S.atual.status) ? ['provas', 'pvCorpo'] : null;   // prova pronta → atendimento humano
      if (destino) {
        fechar();
        const linha = document.querySelector(`#pvCorpo tr[onclick*="abrir(${salvo.id},"], #pvAgCorpo tr[onclick*="abrir(${salvo.id},"], #pvPrazos tr[onclick*="abrir(${salvo.id})"]`);
        if (linha) { linha.classList.add('ss-sai'); await new Promise((ok) => setTimeout(ok, 400)); }
        if (destino[0] === 'finalizados') S.finSeg = salvo.status;
        if (destino[0] === 'provas') ['pvStatusF', 'pvPendF'].forEach((id) => { const f = document.getElementById(id); if (f) f.value = ''; });   // cai direto na aba do desfecho (Prejuízo / Revertido / Devolução recebida)
        subaba(destino[0]);
        await recarregar();
        const nova = document.querySelector(`#${destino[1]} tr[onclick*="abrir(${salvo.id},"]`);
        if (nova) { nova.classList.add('ss-pop', 'pv-destaque'); nova.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => nova.classList.remove('pv-destaque'), 2500); }
        return;
      }
      abrirDrawer(await DB.getProva(salvo.id));
      recarregar();
    } catch (e) {
      if (e.existente) { toast('aviso', 'Pedido já documentado', `${esc(e.message)} — abrindo a ocorrência existente.`); return ProvasDev.abrir(e.existente); }
      toast('erro', 'Não salvou', esc(e.message));
    }
  }

  async function excluir() {
    if (!S.atual.id || !confirm(`Excluir a ocorrência do pedido ${S.atual.order_id}? Ela sai da tela, mas fica guardada no banco com o histórico.`)) return;
    try { await DB.apagarProva(S.atual.id); S.fila = []; fechar(); toast('', 'Ocorrência excluída', `Pedido ${esc(S.atual.order_id)}`); recarregar(); }
    catch (e) { toast('erro', 'Não excluiu', esc(e.message)); }
  }

  // ── API pública do módulo (chamada pelos onclick) ───────────────────────────────────────────────
  let tBusca = null, iniciado = false;
  window.ProvasDev = {
    async iniciar() {
      if (iniciado) return recarregar();
      iniciado = true; estilos(); montar(); aplicarPeriodo('mes');
      const sub = (location.hash.match(/^#provas\/(\w+)/) || [])[1];
      subaba(SUBABAS.some(([k]) => k === sub) ? sub : 'geral');
      await carregarLojas(); await recarregar();
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('pvDrawer').hidden) fechar(); });
    },
    periodo(k) { aplicarPeriodo(k); recarregar(); },
    subaba,
    // Contador da aba (pendências) mesmo antes de abrir a aba
    async contarPendencias() { try { atualizarBadge(await DB.getProvasPendencias()); } catch (_) {} },
    irPendencia(k) { subaba('provas'); document.getElementById('pvPendF').value = k; document.getElementById('pvStatusF').value = ''; aplicarPeriodo('tudo'); recarregar(); },
    finalizar, confirmarFinal, usarModeloTexto, novoModeloTexto, salvarModeloTexto,
    editarModelo, salvarEdicaoModelo, excluirModelo,
    async copiarMsgMl(btn) {
      const t = document.getElementById('pvMsgMl').value.trim(); if (!t) return toast('aviso', 'Mensagem vazia', 'Escolha um modelo ou escreva a mensagem.');
      try { await navigator.clipboard.writeText(t); } catch (_) { const ta = document.getElementById('pvMsgMl'); ta.select(); document.execCommand('copy'); }
      btn.classList.remove('ss-pop'); void btn.offsetWidth; btn.classList.add('ss-pop');
      toast('', 'Mensagem copiada', /\[/.test(t) ? '⚠ Ainda tem trecho entre [colchetes] para trocar.' : 'Cole no chat da reclamação no Mercado Livre.');
    },
    buscarPend() { clearTimeout(S.tPend); S.tPend = setTimeout(() => renderPendencias(S.pend), 120); },
    segFin(k) { S.finSeg = k; renderFinalizados(); const c = document.getElementById('pvFinCorpo'); if (c) c.classList.remove('ss-pop'), void c.offsetWidth, c.classList.add('ss-pop'); },
    cancelarFinal() { const b = document.getElementById('pvFin'); if (b) b.hidden = true; S.desfecho = null; },
    // "Recebi o produto" (v154): pergunta na própria linha se teve prejuízo — sem prejuízo / teve prejuízo + valor.
    recebi(id, btn) {
      const td = btn.closest('td');
      td.innerHTML = `<div class="pv-rec ss-pop"><span class="pv-ajuda">Chegou. Teve prejuízo?</span>
        <button class="pv-btn pri ss-press alvo-fitts" onclick="ProvasDev.recebido(${id}, this, false)"><i class="fas fa-circle-check ss-sec"></i> Não teve prejuízo</button>
        <button class="pv-btn perigo ss-press alvo-fitts" onclick="ProvasDev.recebiPrejuizo(this)"><i class="fas fa-circle-exclamation"></i> Teve prejuízo</button>
        <button class="pv-btn ss-press alvo-fitts" title="Voltar" onclick="ProvasDev.recarregarAg()"><i class="fas fa-xmark"></i></button>
        <span class="pv-rec-valor" hidden><input inputmode="decimal" placeholder="R$ 0,00" aria-label="Valor do prejuízo" onkeydown="if(event.key==='Enter')ProvasDev.recebido(${id}, this, true)">
          <button class="pv-btn perigo ss-press alvo-fitts" onclick="ProvasDev.recebido(${id}, this, true)"><i class="fas fa-check"></i> Lançar prejuízo</button></span></div>`;
    },
    recebiPrejuizo(btn) { const w = btn.closest('.pv-rec').querySelector('.pv-rec-valor'); w.hidden = false; w.classList.add('ss-pop'); w.querySelector('input').focus(); },
    recarregarAg: () => renderAguardando(),
    async recebido(id, btn, comPrejuizo) {
      let corpo = { status: 'devolucao_concluida', situacao: SITUACOES.produto_recebido ? 'produto_recebido' : 'devolucao_concluida', prejuizo: 0 };
      if (comPrejuizo) {
        const inp = btn.closest('.pv-rec').querySelector('.pv-rec-valor input'), v = UX.numero(inp.value);
        if (!(v > 0)) { inp.focus(); return toast('aviso', 'Falta o valor', 'Informe o valor do prejuízo (R$).'); }
        corpo = { status: 'prejuizo_confirmado', situacao: SITUACOES.recebido_com_prejuizo ? 'recebido_com_prejuizo' : 'prejuizo_confirmado', prejuizo: v };
      }
      try {
        const r = await UX.aguardar(btn, DB.atualizarProva(id, corpo));
        if (r && r.error) throw new Error(r.error);
        const tr = document.querySelector(`#pvAgCorpo tr[data-ag="${id}"]`);
        if (tr) { tr.classList.add('ss-sai'); await new Promise((ok) => setTimeout(ok, 400)); }
        toast('', comPrejuizo ? 'Recebido com prejuízo' : 'Produto recebido', `Pedido <b>${esc(r.order_id)}</b> finalizado${comPrejuizo ? ` · prejuízo ${BRL(corpo.prejuizo)}` : ' sem prejuízo'} · foi para <b>Finalizados → ${comPrejuizo ? 'Prejuízo' : 'Devolução recebida'}</b>`);
        recarregar();
      } catch (e) { toast('erro', 'Não salvou', esc(e.message)); }
    },
    async naoChegou(id) { await ProvasDev.abrir(id); setTimeout(() => finalizar('prejuizo'), 420); },
    irSituacao(sit, st) {
      const fin = FECHADOS.includes(st), v = sit === st ? st : `sit:${sit}`;
      subaba(fin ? 'finalizados' : 'provas');
      document.getElementById(fin ? 'pvFinStatusF' : 'pvStatusF').value = v;
      if (!fin) document.getElementById('pvPendF').value = '';
      recarregar();
    },
    irStatus(st) { subaba('provas'); document.getElementById('pvStatusF').value = st; document.getElementById('pvPendF').value = ''; aplicarPeriodo('tudo'); recarregar(); },
    pdfProntas() { location.href = DB.provasPdfUrl({ status: 'prova_finalizada' }); },
    documentar(orderId) { abrirDrawer({ status: 'em_analise', data_ocorrencia: hojeSP(), anexos: [], order_id: orderId }); buscarPedido(); },
    async copiarPedido(id, btn) {
      try { await navigator.clipboard.writeText(String(id)); }
      catch (_) { const t = document.createElement('textarea'); t.value = String(id); document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); }
      if (btn) { btn.classList.remove('ok', 'ss-pop'); void btn.offsetWidth; btn.classList.add('ok', 'ss-pop'); btn.innerHTML = '<i class="fas fa-check"></i>';
        setTimeout(() => { btn.classList.remove('ok'); btn.innerHTML = '<i class="far fa-copy"></i>'; }, 1400); }
      toast('', 'Pedido copiado', esc(id));
    },
    situacaoMudou, salvarSituacao, cancelarSituacao,
    checar, registrar, analisarIa, aplicarResultadoMl, carregarAnuncios, anotarErro, feedbacksDoItem, salvarFeedback, statusFeedback,
    buscarAnuncios() { clearTimeout(tBusca); tBusca = setTimeout(carregarAnuncios, 350); },
    excelAnuncios() { const p = params(); location.href = DB.anunciosExcelUrl({ de: p.de, ate: p.ate, store_id: p.store_id, q: val('pvAnBusca').trim(), todos: document.getElementById('pvAnTodos').checked ? '1' : '' }); }, motivoMudou, salvarMotivo, cancelarMotivo,
    async abrirIa(id) { await ProvasDev.abrir(id); setTimeout(() => { const b = document.getElementById('pvIaBox'); if (b) b.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 450); },
    usarTextoIa() {
      const t = document.getElementById('pvIaTexto').value, ta = document.getElementById('pvContra');
      if (ta.value.trim() && !confirm('Substituir o texto da contraprova pelo texto da IA?')) return;
      ta.value = t; ta.classList.add('ss-pop'); ta.scrollIntoView({ behavior: 'smooth', block: 'center' }); checar();
      toast('', 'Texto copiado para a contraprova', 'Revise e clique em Salvar.');
    },
    datas() { S.filtros.de = document.getElementById('pvDe').value; S.filtros.ate = document.getElementById('pvAte').value; S.filtros.periodo = ''; document.querySelectorAll('.pv-per').forEach((b) => b.classList.remove('on')); recarregar(); },
    filtrar() { recarregar(); },
    buscar() { clearTimeout(tBusca); tBusca = setTimeout(recarregar, 300); },
    marcar(id, on) { on ? S.sel.add(String(id)) : S.sel.delete(String(id)); renderTabela(); },
    marcarTodas(on) { S.itens.forEach((o) => (on ? S.sel.add(String(o.id)) : S.sel.delete(String(o.id)))); renderTabela(); },
    marcarFinalizadas() { S.itens.forEach((o) => o.status === 'prova_finalizada' && S.sel.add(String(o.id))); renderTabela(); },
    pdfSelecionadas() { if (S.sel.size) location.href = DB.provasPdfUrl({ ids: [...S.sel].join(',') }); },
    pdfPeriodo() { const p = params(); location.href = DB.provasPdfUrl({ ...p, fase: SEM_PEND.includes(p.status) ? '' : filtrandoProvas(p) ? 'abertas' : 'atendimento' }); },
    pdfFinalizados() { const p = params(); location.href = DB.provasPdfUrl({ de: p.de, ate: p.ate, store_id: p.store_id, q: val('pvFinBusca').trim(), ...filtroStatus(val('pvFinStatusF')), fase: 'finalizadas' }); },
    // Excel: na aba Provas leva os filtros da lista; nas outras, só período e loja
    excel() { const p = params(); location.href = DB.provasExcelUrl(S.aba === 'provas' ? { ...p, fase: SEM_PEND.includes(p.status) ? '' : filtrandoProvas(p) ? 'abertas' : 'atendimento' } : { de: p.de, ate: p.ate, store_id: p.store_id }); },
    async salvarInicio(form) {
      const v = form.querySelector('#pvCfgInicio').value || '';
      const r = await UX.aguardar(form.querySelector('.pri'), DB.salvarProvasConfig({ inicio_controle: v }));
      if (!r || r.error) return toast('erro', 'Não salvou', esc((r && r.error) || 'erro'));
      mostrarInicio(r.inicio_controle);
      toast('', 'Início do controle', r.inicio_controle ? `Contando a partir de <b>${dataBR(r.inicio_controle)}</b>` : 'Contando todo o histórico');
      recarregar();
    },
    nova() { abrirDrawer({ status: 'em_analise', data_ocorrencia: hojeSP(), anexos: [] }); },
    // Busca do topo (10/12/2026): acha a venda pelo nº (pedido/pacote/envio/reclamação) por índice e abre a ocorrência na aba
    // em que ela está; sem ocorrência, abre "Nova ocorrência" já com o pedido preenchido.
    async localizar(form) {
      const inp = form.querySelector('input'), num = (inp.value || '').trim().replace(/[^0-9A-Za-z-]/g, '');
      if (num.length < 4) { inp.focus(); return toast('aviso', 'Número curto', 'Digite o nº do pedido.'); }
      const r = await UX.aguardar(form.querySelector('button'), DB.localizarVendaProva(num));
      if (!r || r.error) return toast('erro', 'Não buscou', esc((r && r.error) || 'erro'));
      const NOME = { pendencias: 'Pendências e prazos', provas: 'Prova / abrir chamado', aguardando: 'Aguardando devolução', finalizados: 'Finalizados' };
      if (r.provas.length) {
        const p = r.provas[0];
        if (FECHADOS.includes(p.status)) S.finSeg = '';
        subaba(p.aba);
        await ProvasDev.abrir(p.id);
        return toast('', `Pedido ${esc(p.order_id)}`, `${esc(p.situacao_label)} · está em <b>${NOME[p.aba]}</b>`);
      }
      if (r.pedidos.length) {
        abrirDrawer({ status: 'em_analise', data_ocorrencia: hojeSP(), anexos: [], order_id: r.pedidos[0] });
        setTimeout(() => ProvasDev.buscarPedido(), 380);
        return toast('aviso', 'Venda sem ocorrência', 'Abri uma nova ocorrência com o pedido preenchido — complete e salve.');
      }
      toast('aviso', 'Venda não encontrada', `Nenhum pedido ${esc(num)} no sistema.`);
    },
    async abrir(id, ev) {
      if (ev && ev.target.closest('a,button,input')) return;
      try { abrirDrawer(await DB.getProva(id)); } catch (e) { toast('erro', 'Não abriu', esc(e.message)); }
    },
    fechar, salvar, excluir, buscarPedido, modelo, statusMudou, adicionar,
    legendaFila(i, v) { if (S.fila[i]) S.fila[i].legenda = v; },
    tirarFila(i) { const x = S.fila.splice(i, 1)[0]; if (x && x.url) URL.revokeObjectURL(x.url); renderEvidencias(); },
    trocarFila(i) { if (S.fila[i]) { S.fila[i].tipo = S.fila[i].tipo === 'foto' ? 'documento' : 'foto'; renderEvidencias(); checar(); } },
    async trocarSalvo(aid, btn) {
      const a = (S.atual.anexos || []).find((x) => String(x.id) === String(aid)); if (!a) return;
      const tipo = a.tipo === 'foto' ? 'documento' : 'foto';
      const r = await UX.aguardar(btn, DB.tipoAnexoProva(aid, tipo));
      if (!r || r.error) return toast('erro', 'Não trocou', esc((r && r.error) || 'erro'));
      a.tipo = tipo; renderEvidencias(); checar();
      toast('', tipo === 'foto' ? 'Agora é FOTO' : 'Agora é documento', tipo === 'foto' ? 'Entra no PDF e conta no checklist.' : 'Vira link + QR Code no PDF.');
    },
    async legendaSalva(aid, v) {
      try { await DB.legendaAnexoProva(aid, v); const a = (S.atual.anexos || []).find((x) => x.id === aid || String(x.id) === String(aid)); if (a) a.legenda = v; toast('', 'Legenda salva', esc(v || '(vazia)')); }
      catch (e) { toast('erro', 'Legenda não salvou', esc(e.message)); }
    },
    async apagarAnexo(aid) {
      if (!confirm('Remover esta evidência? Ela sai do PDF e o link para de abrir (o registro fica no histórico).')) return;
      try { await DB.apagarAnexoProva(aid); S.atual.anexos = (S.atual.anexos || []).filter((a) => String(a.id) !== String(aid)); renderEvidencias(); recarregar(); }
      catch (e) { toast('erro', 'Não apagou', esc(e.message)); }
    },
    async copiarLink(url) { try { await navigator.clipboard.writeText(url); toast('', 'Link copiado', esc(url)); } catch (_) { prompt('Copie o link:', url); } },
  };
})();
