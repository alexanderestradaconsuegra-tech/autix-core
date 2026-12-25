import { pide, pesos } from './config.js';
const $$ = s => document.querySelectorAll(s);

// Con precio en la base el botón abre el pago; sin precio lleva a WhatsApp, que es su enlace de fábrica.
export async function montarCompra() {
  const d = document.querySelector('#compra'), f = d.querySelector('form'), falla = d.querySelector('.falla'), b = f.querySelector('.pildora');
  const { precio = 0 } = await pide('precio');
  if (!(precio > 0)) return;
  $$('[data-precio]').forEach(e => { e.innerHTML = `${pesos(precio)}<small> al mes</small>`; });
  document.querySelector('[data-precio-linea]').textContent = `${pesos(precio)} al mes · cancelas cuando quieras`;
  $$('[data-comprar]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); falla.textContent = ''; d.showModal(); }));
  d.querySelector('.cierra').addEventListener('click', () => d.close());
  addEventListener('pageshow', () => { b.disabled = false; b.textContent = 'Pagar con Mercado Pago'; });   // al volver atrás desde el pago
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const malo = [...f.elements].find(x => x.willValidate && !x.checkValidity());
    if (malo) { falla.textContent = { negocio: 'Escribe el nombre del negocio.', email: 'Revisa el correo.', clave: 'La clave debe tener 10 caracteres o más.' }[malo.name]; return malo.focus(); }
    falla.textContent = ''; b.disabled = true; b.textContent = 'Abriendo Mercado Pago…';
    const r = await pide('comprar', Object.fromEntries(new FormData(f)));
    if (r.ok && /^https:\/\/www\.mercadopago\.[a-z.]+\//.test(r.url)) return location.assign(r.url);
    falla.textContent = r.mensaje || 'No pudimos abrir el pago. Intenta de nuevo.'; b.disabled = false; b.textContent = 'Pagar con Mercado Pago';
  });
  if (location.hash === '#comprar') d.showModal();
}
