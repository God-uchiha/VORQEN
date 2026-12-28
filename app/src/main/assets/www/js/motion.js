'use strict';
// Scroll-driven motion for app screens only. The reader is deliberately left still.
const Motion = (() => {
  const still = () => document.documentElement.classList.contains('still') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target); }
  }), { rootMargin: '0px 0px -6% 0px' });
  let queued = false;
  function frame() {
    queued = false;
    const off = still();
    const spot = document.querySelector('.spotlight');
    if (spot) spot.style.setProperty('--p', off ? 0 : Math.min(1, Math.max(0, scrollY / 380)).toFixed(3));
    const sheet = document.querySelector('#sheet');
    if (!sheet.hidden) sheet.style.setProperty('--p', off ? 0 : Math.min(1, sheet.scrollTop / 380).toFixed(3));
    // Carousels: the covers near the middle stand forward, the edges turn away.
    document.querySelectorAll('.row-scroll').forEach(row => {
      const box = row.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight) return;
      for (const card of row.children) {
        const q = card.getBoundingClientRect();
        const d = off ? 0 : Math.max(-1, Math.min(1, (q.left + q.width / 2 - box.left - box.width * .4) / box.width));
        const far = Math.max(0, Math.abs(d) - .25);
        card.style.setProperty('--turn', (-far * Math.sign(d) * 22).toFixed(2) + 'deg');
        card.style.setProperty('--zoom', (1 - far * .14).toFixed(3));
      }
    });
  }
  const tick = () => { if (!queued) { queued = true; requestAnimationFrame(frame); } };
  addEventListener('scroll', tick, { capture: true, passive: true });
  addEventListener('resize', tick);
  function scan(root) {
    if (!root) return;
    if (!still()) root.querySelectorAll('section:not(.reveal), .grid > .card:not(.reveal)').forEach((el, n) => {
      el.classList.add('reveal'); el.style.transitionDelay = (el.matches('.card') ? n % 3 * 60 : 0) + 'ms'; seen.observe(el);
    });
    tick();
  }
  return { scan };
})();
