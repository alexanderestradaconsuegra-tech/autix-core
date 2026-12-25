import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { criarCena } from './papeis/cena.js';

export async function montarPalco({ mobile, reducido }) {
  const s = document.querySelector('.palco'), canvas = s.querySelector('canvas');
  const hero = s.querySelector('.hero'), orden = s.querySelector('.orden');
  await Promise.race([document.fonts.load('800 112px "Host Grotesk Variable"'), new Promise(r => setTimeout(r, 1500))]);   // la pantalla del celular se dibuja con esta fuente
  let cena = null;
  try { cena = criarCena(canvas, { mobile, reduzido: reducido, fibraUrl: '/texturas/papel-fibra.webp' }); }
  catch { canvas.remove(); }   // sin WebGL queda el texto, que cuenta lo mismo

  let visible = true;
  if (cena) {
    addEventListener('resize', () => { cena.redimensionar(); if (reducido) cena.desenharUmaVez(); });
    if (!mobile && !reducido) addEventListener('pointermove', e => cena.apontar(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), { passive: true });
    if (!reducido) new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? cena.iniciar() : cena.parar(); }).observe(s);
  }

  if (reducido) {   // dos estados con un fundido corto, sin vuelo
    const pinta = p => gsap.to(canvas, { opacity: 0, duration: .15, onComplete() { cena?.definirProgresso(p); cena?.desenharUmaVez(); gsap.to(canvas, { opacity: 1, duration: .2 }); } });
    cena?.desenharUmaVez();
    let fin = false;
    ScrollTrigger.create({ trigger: s, pin: true, end: '+=100%', onUpdate({ progress }) {
      if (progress > .5 === fin) return;
      fin = !fin; pinta(fin ? 1 : 0); hero.style.visibility = fin ? 'hidden' : 'visible'; orden.style.visibility = fin ? 'visible' : 'hidden';
    } });
    return;
  }

  const tl = gsap.timeline({ defaults: { ease: 'none' }, scrollTrigger: { trigger: s, pin: true, end: '+=260%', scrub: .5, onUpdate: t => cena?.definirProgresso(t.progress) } });
  tl.to(hero.querySelectorAll('.linea > span'), { yPercent: -120, stagger: .02, duration: .12, ease: 'power2.in' }, .06)
    .to(hero.querySelectorAll('p, .pildora'), { autoAlpha: 0, duration: .08 }, .06)
    .to(s.querySelectorAll('.pie-izq, .pie-der'), { autoAlpha: 0, duration: .06 }, .04)
    .set(hero, { visibility: 'hidden' }, .24).set(orden, { visibility: 'visible' }, .46)
    .from(orden.querySelectorAll('.linea > span'), { yPercent: 120, stagger: .03, duration: .12, ease: 'power3.out' }, .46)
    .from(orden.querySelectorAll('li'), { autoAlpha: 0, x: -16, stagger: .05, duration: .07 }, .58)
    .from(orden.querySelectorAll('path'), { strokeDashoffset: 1, stagger: .05, duration: .07 }, .61)
    .to({}, { duration: .1 }, .9);
}
