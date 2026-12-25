import { pesos } from './config.js';
const $ = s => document.querySelector(s);

// Teclado de verdad: misma cuenta de IVA que la app y el tiempo real que tardó la visita.
export function montarProbar({ reducido }) {
  const visor = $('#visor'), emite = $('#emite'), boleta = $('#boleta'), reto = $('#reto');
  let m = 0, desde = 0, lista = false;
  const pon = n => { m = n; visor.textContent = pesos(n); emite.disabled = !n; };
  const marca = k => {
    if (lista) { lista = false; boleta.hidden = true; emite.textContent = 'Emitir boleta'; pon(0); desde = 0; }
    const n = Number(k === 'b' ? String(m).slice(0, -1) : String(m) + k);
    if (n > 99999999) return;
    if (!desde && n) desde = performance.now();
    if (!n) desde = 0;
    pon(n);
  };
  $('.teclas').addEventListener('click', e => { const b = e.target.closest('button'); if (b) marca('borra' in b.dataset ? 'b' : b.textContent); });
  $('.maquina').addEventListener('keydown', e => { if (/^\d$/.test(e.key)) marca(e.key); else if (e.key === 'Backspace') marca('b'); });
  emite.addEventListener('click', () => {
    if (lista) { lista = false; boleta.hidden = true; emite.textContent = 'Emitir boleta'; pon(0); desde = 0; return; }
    const s = Math.max(1, Math.round((performance.now() - desde) / 1000)), neto = Math.round(m / 1.19);
    $('#b-neto').textContent = pesos(neto); $('#b-iva').textContent = pesos(m - neto); $('#b-total').textContent = pesos(m);
    lista = true; boleta.hidden = false; emite.textContent = 'Hacer otra';
    if (boleta.getBoundingClientRect().top < 0) boleta.scrollIntoView({ behavior: reducido ? 'auto' : 'smooth' });
    if (!reducido) boleta.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 900, easing: 'steps(16)' });
    $('#hecha').textContent = s <= 60 ? `Hecha en ${s} ${s === 1 ? 'segundo' : 'segundos'}` : '';
    reto.textContent = `${s <= 60 ? `La hiciste en ${s} ${s === 1 ? 'segundo' : 'segundos'}` : 'Lista'}. En la app, además, sale con folio y la mandas por WhatsApp.`;
  });
}

// En celular, el botón de registro acompaña salvo cuando ya hay otro a la vista.
export function montarFija() {
  const fija = $('#fija'), vistos = new Set();
  const o = new IntersectionObserver(l => { l.forEach(e => vistos[e.isIntersecting ? 'add' : 'delete'](e.target)); fija.classList.toggle('va', !vistos.size); });
  document.querySelectorAll('main .pildora, .palco, .emitir, .maquina').forEach(e => o.observe(e));
}
