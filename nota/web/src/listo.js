import './styles/tokens.css'; import './styles/base.css';
import { pide, APP } from './config.js';
const caja = document.querySelector('#estado'), id = new URLSearchParams(location.search).get('c') || '';
const AYUDA = '<a class="pildora tinta" href="https://wa.me/56992103974?text=Hola%2C%20pagu%C3%A9%20Autix%20Nota%20y%20necesito%20ayuda">Escribir por WhatsApp</a>';
const VISTAS = {
  pagada: `<h1>Pago listo. Descarga tu app.</h1><p>Entra con el correo y la clave que acabas de crear.</p><a class="pildora tinta" href="${APP}">Abrir Autix Nota</a>
    <h2>En Android</h2><p>Abre la app en Chrome, toca los tres puntos y elige <b>Instalar aplicación</b>.</p><h2>En iPhone</h2><p>Ábrela en Safari, toca <b>Compartir</b> y elige <b>Agregar a inicio</b>.</p>`,
  cancelada: '<h1>El pago no se completó</h1><p>No se hizo ningún cobro. Puedes intentarlo otra vez.</p><a class="pildora tinta" href="/#comprar">Volver a intentar</a>',
  duplicada: `<h1>Tu cuenta ya existía</h1><p>Hay dos suscripciones con el mismo correo. Escríbenos y anulamos una.</p>${AYUDA}`,
  espera: `<h1>Aún no vemos tu pago</h1><p>Si ya pagaste, tu cuenta se crea sola en unos minutos y puedes entrar en <a href="${APP}">la app</a>. No pagues de nuevo.</p>${AYUDA}`,
  nada: '<h1>No encontramos esta compra</h1><p>Abre el enlace con el que volviste de Mercado Pago.</p><a class="pildora tinta" href="/">Ir al inicio</a>',
};
(async () => {
  for (let i = 0; i < 12; i++) {
    const r = await pide('estado', { id });
    if (VISTAS[r.estado]) { caja.innerHTML = VISTAS[r.estado]; return; }
    if (r.ok === false && r.error !== 'red') { caja.innerHTML = VISTAS.nada; return; }
    await new Promise(s => setTimeout(s, 2000 + i * 700));
  }
  caja.innerHTML = VISTAS.espera;
})();
