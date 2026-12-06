// Motion — animação do front (regra do projeto desde 06/12/2026, ver .claude/frontend.md → "Animação"):
// squash and stretch + anticipation, sempre POSE TO POSE: a animação é planejada pelas poses-chave
// (repouso → antecipação → ação → exagero/squash → assentamento) e o navegador faz os intermediários
// (Web Animations / @keyframes). Nada de animar quadro a quadro em requestAnimationFrame ("straight ahead").
//
//   Motion.aplicar(el, 'ss-salto')        → (re)aplica uma classe .ss-* (repete mesmo se já tinha) · Promise no fim
//   Motion.sair(el)                         → .ss-sai (recua e sai) e remove o elemento do DOM no fim
//   Motion.poses(el, POSES, { ms, easing }) → anima por poses nomeadas: [{ pose:'antecipação', em:.2, x, y, sx, sy, r, o }]
//   Motion.POSES.salto / .pop / .sai        → poses prontas (as mesmas das classes .ss-* de css/style.css)
// Respeita prefers-reduced-motion: com ele ligado tudo resolve na hora, sem animar.
(function (root) {
  const reduzido = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function aplicar(el, classe) {
    if (!el) return Promise.resolve();
    if (reduzido()) return Promise.resolve();
    el.classList.remove(classe); void el.offsetWidth;   // reflow: permite repetir a mesma animação
    el.classList.add(classe);
    return new Promise((ok) => {
      const fim = () => { el.classList.remove(classe); ok(); };
      el.addEventListener('animationend', fim, { once: true });
      setTimeout(fim, 1200);   // garantia (elemento escondido não dispara animationend)
    });
  }

  function sair(el) {
    if (!el) return Promise.resolve();
    if (reduzido()) { el.remove(); return Promise.resolve(); }
    return aplicar(el, 'ss-sai').then(() => el.remove());
  }

  // Pose → frame do Web Animations. x/y em % do próprio elemento, sx/sy escala, r graus, o opacidade.
  const frame = (p) => ({
    offset: p.em, opacity: p.o == null ? 1 : p.o, easing: p.easing,
    transform: `translate(${p.x || 0}%, ${p.y || 0}%) scale(${p.sx == null ? 1 : p.sx}, ${p.sy == null ? 1 : p.sy}) rotate(${p.r || 0}deg)`,
  });
  function poses(el, lista, { ms = 450, easing = 'ease-out', origem = 'center bottom' } = {}) {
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

  root.Motion = { aplicar, sair, poses, POSES, reduzido };
})(typeof window !== 'undefined' ? window : globalThis);
