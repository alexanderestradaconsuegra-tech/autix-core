import './styles/tokens.css'; import './styles/base.css';
import '@fontsource/ibm-plex-mono/latin-500.css'; import '@fontsource/ibm-plex-mono/latin-700.css';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { montarPalco } from './motion/palco.js';
import { montarEmitir, montarIva, montarCaja, montarTicket, montarPasos, montarPrecios, montarNav } from './motion/secciones.js';
import { montarPrecio } from './config.js';
import { montarProbar, montarFija } from './probar.js';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });
const op = { mobile: innerWidth < 900, reducido: matchMedia('(prefers-reduced-motion: reduce)').matches };

// grano fino de las secciones oscuras
const g = Object.assign(document.createElement('canvas'), { width: 180, height: 180 }), x = g.getContext('2d'), d = x.createImageData(180, 180);
for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255; d.data[i + 3] = 255; }
x.putImageData(d, 0, 0); document.documentElement.style.setProperty('--grano', `url(${g.toDataURL()})`);

montarPrecio(); montarProbar(op); montarFija();
await montarPalco(op);
if (!op.reducido) { montarEmitir(); montarIva(); }
montarCaja(op);
if (!op.reducido) { montarTicket(op); montarPasos(); montarPrecios(); }
montarNav();
ScrollTrigger.refresh();

if (!op.reducido) {   // siempre después de crear los tramos fijos: Lenis guarda el largo de la página
  const lenis = new Lenis({ anchors: true });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add(t => lenis.raf(t * 1000)); gsap.ticker.lagSmoothing(0);
}
