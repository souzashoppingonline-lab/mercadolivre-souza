// Motion — animação do front (regra do projeto desde 06/12/2026, ver .claude/frontend.md → "Animação"):
// squash and stretch + anticipation + SLOW IN / SLOW OUT + SECONDARY ACTION + SOLID DRAWING, sempre POSE TO POSE: a animação é planejada pelas poses-chave
// (repouso → antecipação → ação → exagero/squash → assentamento) e o navegador faz os intermediários
// (Web Animations / @keyframes). Nada de animar quadro a quadro em requestAnimationFrame ("straight ahead").
//
//   Motion.aplicar(el, 'ss-salto')        → (re)aplica uma classe .ss-* (repete mesmo se já tinha) · Promise no fim
//   Motion.sair(el)                         → .ss-sai (recua e sai) e remove o elemento do DOM no fim
//   Motion.poses(el, POSES, { ms, easing }) → anima por poses nomeadas: [{ pose:'antecipação', em:.2, x, y, sx, sy, r, o }]
//   Motion.POSES.salto / .pop / .sai        → poses prontas (as mesmas das classes .ss-* de css/style.css)
//   Motion.arco(el, dx, dy, { altura })    → leva o elemento até (dx,dy) px por uma CURVA (arcos), não em linha reta
//   Motion.volume(POSES)                    → poses que NÃO conservam volume (solid drawing: sx×sy ≈ 1 ao deformar) — [] = ok
// Secondary action: marque um filho com .ss-sec (ícone, número, seta) — ele faz o gesto de apoio logo depois da ação principal.
// Respeita prefers-reduced-motion: com ele ligado tudo resolve na hora, sem animar.
(function (root) {
  const reduzido = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function aplicar(el, classe) {
    if (!el) return Promise.resolve();
    if (reduzido()) return Promise.resolve();
    el.classList.remove(classe); void el.offsetWidth;   // reflow: permite repetir a mesma animação
    el.classList.add(classe);
    return new Promise((ok) => {
      let feito = false;
      const fim = () => { if (feito) return; feito = true; el.removeEventListener('animationend', meu); el.classList.remove(classe); ok(); };
      // Secondary action: filhos .ss-sec animam junto/depois — só tira a classe quando o subtree inteiro terminou.
      const meu = (e) => {
        if (e.target !== el) return;   // animationend de filho (.ss-sec) borbulha: ignora
        const resto = el.getAnimations ? el.getAnimations({ subtree: true }) : [];
        Promise.all(resto.map((a) => a.finished.catch(() => {}))).then(fim);
      };
      el.addEventListener('animationend', meu);
      setTimeout(fim, 1400);   // garantia (elemento escondido não dispara animationend)
    });
  }

  function sair(el) {
    if (!el) return Promise.resolve();
    if (reduzido()) { el.remove(); return Promise.resolve(); }
    return aplicar(el, 'ss-sai').then(() => el.remove());
  }

  // Pose → frame do Web Animations. x/y em % do próprio elemento, sx/sy escala, r graus, o opacidade.
  // Slow in / slow out: cada SEGMENTO entre duas poses usa ease-in-out (sai devagar de uma pose, chega devagar na outra).
  const SUAVE = 'cubic-bezier(.45, 0, .55, 1)';
  const frame = (p) => ({
    offset: p.em, opacity: p.o == null ? 1 : p.o, easing: p.easing || SUAVE,
    transform: `translate(${p.x || 0}%, ${p.y || 0}%) scale(${p.sx == null ? 1 : p.sx}, ${p.sy == null ? 1 : p.sy}) rotate(${p.r || 0}deg)`,
  });
  function poses(el, lista, { ms = 450, easing = 'linear', origem = 'center bottom' } = {}) {   // linear no TOTAL: quem suaviza é cada segmento
    if (!el || !el.animate || reduzido()) return Promise.resolve();
    el.style.transformOrigin = origem;
    const a = el.animate(lista.map(frame), { duration: ms, easing, fill: 'none' });
    return a.finished.catch(() => {});
  }

  // Poses-chave nomeadas (iguais às classes .ss-* — mudar lá e aqui juntos).
  const POSES = {
    salto: [{ pose: 'repouso', em: 0 }, { pose: 'antecipação', em: .2, y: 6, sx: 1.14, sy: .84 }, { pose: 'ação', em: .45, y: -28, sx: .9, sy: 1.14 },
      { pose: 'squash na queda', em: .7, sx: 1.08, sy: .92 }, { pose: 'assentamento', em: 1 }],
    pop: [{ pose: 'repouso', em: 0, sx: .55, sy: .55, o: 0 }, { pose: 'stretch', em: .45, sx: 1.08, sy: .92 }, { pose: 'squash', em: .7, sx: .96, sy: 1.05 }, { pose: 'assentamento', em: 1 }],
    sai: [{ pose: 'repouso', em: 0 }, { pose: 'antecipação', em: .22, y: 5, sx: 1.06, sy: .92 }, { pose: 'saída', em: 1, y: -120, sx: .85, sy: 1.2, o: 0 }],
  };

  // Solid drawing: ao deformar (sx ≠ sy) a "massa" se conserva — sx×sy fica entre 0,9 e 1,1. Escala uniforme (pop de entrada) não conta.
  const TOL_VOLUME = 0.1;
  function volume(lista) {
    return lista.filter((p) => {
      const sx = p.sx == null ? 1 : p.sx, sy = p.sy == null ? 1 : p.sy;
      return sx !== sy && Math.abs(sx * sy - 1) > TOL_VOLUME;
    }).map((p) => p.pose);
  }

  // Arcos (regra 06/12/2026): nada viaja em linha reta — deslocamento de A até B passa por uma curva (parábola), com squash
  // na partida, stretch no ar e squash na chegada (follow through). dx/dy em px; altura = quanto a curva sobe acima da reta.
  function arcoPoses(dx, dy, altura = 40) {
    const ponto = (t) => ({ x: dx * t, y: dy * t - 4 * altura * t * (1 - t) });
    const p = (t, extra) => { const q = ponto(t); return { em: t, tx: q.x, ty: q.y, ...extra }; };
    return [p(0, { pose: 'repouso' }), p(.15, { pose: 'antecipação', sx: 1.1, sy: .9 }), p(.5, { pose: 'no ar', sx: .92, sy: 1.08 }),
      p(.85, { pose: 'chegada', sx: 1.08, sy: .93 }), p(1, { pose: 'assentamento' })];
  }
  function arco(el, dx, dy, { ms = 450, altura = 40 } = {}) {
    if (!el || !el.animate || reduzido()) return Promise.resolve();
    el.style.transformOrigin = 'center bottom';
    const lista = arcoPoses(dx, dy, altura).map((q) => ({ offset: q.em, easing: SUAVE,
      transform: `translate(${q.tx}px, ${q.ty}px) scale(${q.sx || 1}, ${q.sy || 1})` }));
    return el.animate(lista, { duration: ms, easing: 'linear', fill: 'none' }).finished.catch(() => {});
  }

  root.Motion = { aplicar, sair, poses, POSES, reduzido, volume, arco, arcoPoses };
})(typeof window !== 'undefined' ? window : globalThis);
