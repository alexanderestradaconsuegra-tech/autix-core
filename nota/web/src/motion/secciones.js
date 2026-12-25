import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { pesos } from '../config.js';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];

export function montarEmitir() {
  const reloj = $('.reloj span'), campos = $$('[data-digita]'), c = { t: 0 };
  reloj.textContent = '00'; campos.forEach(e => { e.textContent = ''; });
  const tl = gsap.timeline({ defaults: { ease: 'none' }, scrollTrigger: { trigger: '.emitir', pin: true, end: '+=160%', scrub: .4 } });
  tl.to(c, { t: 30, duration: .82, onUpdate() { reloj.textContent = String(Math.round(c.t)).padStart(2, '0'); } }, 0);
  campos.forEach((e, i) => {
    const t = e.dataset.digita, k = { n: 0 };
    tl.to(k, { n: t.length, duration: .2, onUpdate() { e.textContent = t.slice(0, Math.round(k.n)); e.parentNode.classList.toggle('escribe', k.n > 0 && k.n < t.length); } }, .05 + i * .24);
  });
  tl.from('.neto', { autoAlpha: 0, duration: .04 }, .5).to('.boton', { scale: .94, duration: .03, yoyo: true, repeat: 1 }, .56)
    .from('.enviada', { autoAlpha: 0, duration: .04 }, .64).from('.factura', { yPercent: 100, duration: .24 }, .62).to({}, { duration: .1 }, .9);
}

export function montarIva() {
  const tira = $('.tira'), tl = gsap.timeline({ defaults: { ease: 'none' }, scrollTrigger: { trigger: '.iva', pin: true, end: '+=170%', scrub: .5, invalidateOnRefresh: true } });
  tl.to(tira, { x: () => Math.min(0, innerWidth - tira.scrollWidth), duration: 1 }, 0);
  $$('.sello').forEach((e, i) => {
    const en = .03 + i * .085;
    tl.from(e, { scale: 1.7, autoAlpha: 0, duration: .035, ease: 'power3.in' }, en).to(e.parentNode, { y: 4, duration: .012, yoyo: true, repeat: 1 }, en + .035);
  });
}

export function montarCaja({ reducido }) {
  const pilas = $$('.pila');
  if (reducido) return pilas.forEach(p => p.style.setProperty('--h', p.dataset.alto + 'px'));
  const tl = gsap.timeline({ scrollTrigger: { trigger: '.grafica', start: 'top 82%', end: 'center 52%', scrub: .5 } });
  pilas.forEach((p, i) => tl.to(p, { '--h': p.dataset.alto + 'px', duration: .6, ease: 'steps(' + Math.round(p.dataset.alto / 4) + ')' }, i * .09));
  tl.from('.pila em', { autoAlpha: 0, duration: .1 }, 1);
  $$('[data-cuenta]').forEach(e => {
    const k = { n: 0 }; gsap.to(k, { n: +e.dataset.cuenta, duration: 1.4, ease: 'power2.out', scrollTrigger: { trigger: e, start: 'top 88%' }, onUpdate() { e.textContent = pesos(Math.round(k.n)); } });
  });
}

export function montarTicket({ mobile }) {
  gsap.from('.tira-termica', { yPercent: mobile ? -35 : -62, ease: 'none', scrollTrigger: { trigger: '.ranura', start: mobile ? 'top 90%' : 'top 70%', end: mobile ? 'center 60%' : 'bottom bottom', scrub: .5 } });
}

export function montarPasos() {
  gsap.from('.talon', { yPercent: -60, rotation: i => i % 2 ? 4 : -4, autoAlpha: 0, stagger: .16, duration: .7, ease: 'back.out(1.4)', scrollTrigger: { trigger: '.talonario', start: 'top 80%' } });
}

export function montarPrecios() {
  $$('.hoja').forEach((h, i) => gsap.timeline({ delay: i * .14, scrollTrigger: { trigger: '.hojas', start: 'top 78%' } })
    .from(h, { y: -260, autoAlpha: 0, duration: .5, ease: 'power2.in' }).fromTo(h, { rotation: i ? -5 : 5 }, { rotation: 0, duration: 1.3, ease: 'elastic.out(1, .38)' }));
  gsap.from('.gigante .linea > span', { yPercent: 125, stagger: .07, duration: .8, ease: 'power3.out', scrollTrigger: { trigger: '.gigante', start: 'top 84%' } });
}

export function montarNav() {
  const nav = $('#nav'), palco = $('.palco');
  $$('[data-tema]').forEach(s => ScrollTrigger.create({ trigger: s, start: 'top 40px', end: 'bottom 40px', onToggle: t => { if (t.isActive) nav.classList.toggle('tinta', s.dataset.tema === 'claro'); } }));
  let antes = 0;
  addEventListener('scroll', () => {
    const y = scrollY;
    if (Math.abs(y - antes) < 6) return;
    const dentro = palco.getBoundingClientRect().top > -20;   // el escenario fijo conserva la barra
    nav.classList.toggle('fuera', y > antes && !dentro); antes = y;
  }, { passive: true });
}
