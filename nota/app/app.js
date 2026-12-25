'use strict';
const API = /^(localhost|127\.)/.test(location.hostname) ? '/webhook/autix-nota' : 'https://n8n-n8n.fa2cjf.easypanel.host/webhook/autix-nota';
const AYUDA = 'https://wa.me/56992103974';
const $ = (s, r = document) => r.querySelector(s);

// ---------- Plantillas: todo valor se escapa, salvo lo que ya salió de html`` ----------
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const val = v => v == null || v === false || v === true ? '' : v instanceof Html ? v.s : Array.isArray(v) ? v.map(val).join('') : String(v).replace(/[&<>"']/g, c => ESC[c]);
const html = (p, ...v) => new Html(p.reduce((a, s, i) => a + s + (i < v.length ? val(v[i]) : ''), ''));
const ico = n => html`<svg class="ico" aria-hidden="true"><use href="#i-${n}"/></svg>`;

// ---------- Formatos ----------
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const miles = n => String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+$)/g, '.');
const pesos = n => (n < 0 ? '-$' : '$') + miles(n);
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago' }).format(new Date());
const sumaDias = (f, d) => { const x = new Date(f + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
const mueveMes = (m, d) => { const [a, b] = m.split('-').map(Number); return new Date(Date.UTC(a, b - 1 + d, 1)).toISOString().slice(0, 7); };
const nombreMes = m => { const [a, b] = m.split('-').map(Number); return MESES[b - 1] + (a === Number(hoy().slice(0, 4)) ? '' : ' ' + a); };
const fechaTxt = f => Number(f.slice(8)) + ' de ' + nombreMes(f.slice(0, 7)).replace(' ', ' de ');
const dia = f => f === hoy() ? 'Hoy' : f === sumaDias(hoy(), -1) ? 'Ayer' : fechaTxt(f);
// Celular chileno para wa.me: 9 dígitos que parten en 9, con o sin 56.
const fono = t => { const m = String(t || '').replace(/\D/g, '').match(/^(?:56)?(9\d{8})$/); return m ? '56' + m[1] : ''; };
const cantidadTxt = c => String(c).replace('.', ',');
// Precio: el punto separa miles ("1.190" = 1190). Cantidad: punto o coma son decimales ("1.5" = 1,5).
const leePrecio = t => { const s = String(t).replace(/[\s$.]/g, '').replace(',', '.'); return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : NaN; };
const leeCantidad = t => { const s = String(t).trim().replace(',', '.'); return /^\d+(\.\d{1,6})?$/.test(s) ? Number(s) : NaN; };
const precioTxt = p => { const [e, d] = Number(p).toFixed(2).split('.'); return miles(e) + (d === '00' ? '' : ',' + d); };
function rut(t) {
  const r = String(t || '').toUpperCase().replace(/[^0-9K]/g, '');
  if (!/^\d{6,8}[\dK]$/.test(r)) return null;
  const n = r.slice(0, -1).replace(/^0+/, ''); let s = 0, f = 2;
  for (let i = n.length - 1; i >= 0; i--) { s += n[i] * f; f = f === 7 ? 2 : f + 1; }
  const d = 11 - s % 11;
  return r.slice(-1) === (d === 11 ? '0' : d === 10 ? 'K' : String(d)) ? n + '-' + r.slice(-1) : null;
}
const rutTxt = r => r ? miles(r.split('-')[0]) + '-' + r.split('-')[1] : '';
const TIPO = { 33: 'Factura', 34: 'Factura exenta', 39: 'Boleta', 41: 'Boleta exenta', 61: 'Nota de crédito' };
const ESTADO = {
  pendiente: ['En cola', 'OpenFactura no respondió. Se vuelve a intentar sola cada pocos minutos.'],
  emitido: ['Enviada', 'Ya tiene folio. Falta la respuesta del SII, que llega sola.'],
  aceptado: ['Aceptada', 'Aceptada por el SII.'],
  aceptado_reparo: ['Con reparo', 'El SII la aceptó con un reparo. Es válida; muéstrasela a tu contador.'],
  rechazado: ['Rechazada', 'El SII la rechazó. No es válida: emítela de nuevo.'],
  error: ['No emitida', 'No pasó la validación y no se emitió.'],
  revisar: ['Revisar', 'Pasaron 23 horas sin respuesta. Búscala en OpenFactura antes de emitirla otra vez, para no duplicarla.']
};
const nombreDoc = d => TIPO[d.tipo_dte] + (d.folio ? ' N° ' + d.folio : '');
const viva = d => ['emitido', 'aceptado', 'aceptado_reparo'].includes(d.estado);
const debe = d => d.tipo_dte !== 61 && viva(d) && !d.pagado && !d.anulado;

// ---------- Totales: misma aritmética exacta que nota.emitir en la base ----------
function totales(tipo, lineas) {
  const div = (a, b) => (2n * a + b) / (2n * b), M = 1000000n;
  let af = 0n, ex = 0n;
  const montos = lineas.map(l => {
    const p = BigInt(Math.round(l.precio * 100)), c = BigInt(Math.round(l.cantidad * 1e6));
    const u = !l.afecto ? p * 10000n
      : tipo === 'boleta' ? (l.incluye_iva ? p * 10000n : div(p * 119n, 10000n) * M)
        : (l.incluye_iva ? div(p * M, 119n) : p * 10000n);
    const m = div(c * u, M * M);
    if (l.afecto) af += m; else ex += m;
    return Number(m);
  });
  const neto = tipo === 'boleta' ? div(af * 100n, 119n) : af;
  const iva = tipo === 'boleta' ? af - neto : div(af * 19n, 100n);
  return { montos, neto: Number(neto), exento: Number(ex), iva: Number(iva), total: Number(neto + iva + ex) };
}

// ---------- Estado ----------
const guarda = (k, v) => { try { v == null ? localStorage.removeItem('nota.' + k) : localStorage.setItem('nota.' + k, JSON.stringify(v)); } catch { /* sin espacio o modo privado */ } };
const lee = k => { try { return JSON.parse(localStorage.getItem('nota.' + k)); } catch { return null; } };
let S;
// Modo rápido: monto + detalle. Con detallado, manda la lista de líneas. Se recuerda el último tipo, detalle e IVA usados.
const vacio = () => ({ tipo: 'boleta', detalle: '', iva: 'con', ...(S && S.yo && lee(mio('rapido'))), monto: 0, detallado: false, cliente: null, condicion: 'contado', vence: sumaDias(hoy(), 30), lineas: [] });
const ivaRapido = b => b.tipo === 'boleta' && b.iva === 'mas' ? 'con' : b.iva;   // una boleta siempre lleva el precio final
const lineasDe = b => b.detallado ? b.lineas : b.monto > 0 ? [{ nombre: b.detalle.trim() || 'Venta', precio: b.monto, cantidad: 1, ...deIva(ivaRapido(b)) }] : [];
const limpia = () => { S = { token: lee('token'), yo: null, mes: hoy().slice(0, 7), filtro: 'todos', q: '', borrador: vacio(), envio: null, hecho: null, recientes: [], pdf: new Map(), ficha: {} }; };
const mio = k => k + '.' + S.yo.email;   // el borrador y el envío a medias son de cada usuario
const guardaBorrador = () => guarda(mio('borrador'), S.borrador);
const admin = () => S.yo.rol === 'admin';

// ---------- Red ----------
// error 'red' = no sabemos si el servidor alcanzó a hacerlo.
async function manda(url, cuerpo) {
  const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), 60000);
  let r;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), signal: corte.signal });
    r = res.ok ? await res.json() : null;
  } catch { r = null; } finally { clearTimeout(reloj); }
  return r && typeof r.ok === 'boolean' ? r : { ok: false, error: 'red', mensaje: 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.' };
}
async function api(accion, datos = {}) {
  const token = S.token, r = await manda(API, { accion, token: token || '', datos });
  if (r.error === 'sesion' && token && token === S.token) { salir(r.mensaje); }
  return r;
}
const compra = (accion, datos) => manda(API + '-compra', { accion, datos });
function salir(mensaje) {
  guarda('token', null); limpia(); S.token = null; cierra(); pinta();
  if (mensaje) avisa(mensaje);
}
let relojAviso;
function avisa(t, mal) {
  const a = $('#aviso'); a.hidePopover(); a.showPopover();   // popover: queda sobre la hoja abierta
  a.textContent = t; a.className = mal ? 'mal' : '';
  clearTimeout(relojAviso); relojAviso = setTimeout(() => a.hidePopover(), mal ? 6500 : 3500);
}
async function ocupa(b, f) {
  if (!b || b.disabled) return;
  b.disabled = true; b.setAttribute('aria-busy', 'true');
  try { return await f(); } finally { b.disabled = false; b.removeAttribute('aria-busy'); }
}

// ---------- Hoja inferior ----------
const hoja = $('#hoja');
function abre(titulo, cuerpo) {
  hoja.innerHTML = html`<div class="hoja"><header><h2 id="hoja-t">${titulo}</h2><button class="redondo" data-a="cerrar" aria-label="Cerrar">${ico('cerrar')}</button></header>${cuerpo}</div>`;
  if (!hoja.open) hoja.showModal();
  hoja.scrollTop = 0;
}
function cierra() { if (hoja.open) hoja.close(); hoja.innerHTML = ''; }
hoja.addEventListener('click', e => { if (e.target === hoja) cierra(); });

// ---------- Marco ----------
const VISTAS = ['inicio', 'documentos', 'emitir', 'caja', 'mas', 'clientes', 'productos', 'equipo'];
const TABS = [['inicio', 'Resumen'], ['documentos', 'Documentos'], ['emitir', 'Emitir'], ['caja', 'Caja'], ['mas', 'Más']];
const vista = () => { const v = location.hash.slice(1); return VISTAS.includes(v) ? v : 'emitir'; };
const ir = v => { if (vista() === v) pinta(true); else location.hash = v; };
const LISTAS = ['clientes', 'productos', 'equipo'];

// Android y escritorio avisan cuando se puede instalar. En iPhone se hace desde Compartir.
let instalador = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); instalador = e; if (!S.token && !$('#app input:focus')) pinta(); });
addEventListener('appinstalled', () => { instalador = null; });
const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// Una sola franja: o está probando, o le queda cupo gratis.
function vBanda() {
  const y = S.yo, q = Math.max(0, y.limite - y.usados);
  if (!y.conectado) return '';
  const [a, t, accion] = y.ambiente === 'desarrollo' ? ['conectar', 'Modo prueba, sin validez', 'Conectar mi empresa']
    : y.limite != null ? ['pro', q ? `Te quedan ${q} de ${y.limite} gratis` : `Usaste tus ${y.limite} gratis del mes`, y.suscripcion === 'vencida' ? 'Renovar Pro' : 'Pasar a Pro'] : [];
  return !t ? '' : admin() ? html`<button class="prueba" data-a="${a}">${t} · <u>${accion}</u></button>` : html`<p class="prueba">${t}</p>`;
}
const pintaBanda = () => { const b = $('#banda'); if (b && S.yo) b.innerHTML = vBanda(); };
function pinta(recarga) {
  if (!S.token) { $('#app').innerHTML = location.hash === '#crear' ? vCrear() : vLogin(); return; }
  if (!S.yo) { $('#app').innerHTML = html`<div class="espera"><img src="logo.png" alt="Autix" width="160" height="32"><p>Abriendo tu negocio…</p></div>`; return; }
  const v = vista(), activa = LISTAS.includes(v) ? 'mas' : v;
  $('#app').innerHTML = html`
    <div id="banda">${vBanda()}</div>
    <div class="marco">
      <nav aria-label="Principal"><img src="logo.png" alt="Autix" width="120" height="24">
        ${TABS.map(([k, t]) => html`<a href="#${k}" class="${k === 'emitir' ? 'tab-emitir' : ''}" ${activa === k ? new Html('aria-current="page"') : ''}><span>${ico(k)}</span>${t}</a>`)}
      </nav>
      <main id="vista" class="v-${v}"></main>
    </div>`;
  V[v]();
  if (recarga !== false && C[v]) C[v]();
}
const enVista = (v, h) => { if (S.yo && vista() === v) $('#vista').innerHTML = h; };
const cargando = html`<div class="filas" aria-label="Cargando"><i class="hueso"></i><i class="hueso"></i><i class="hueso"></i></div>`;
const nada = (t, x) => html`<div class="nada"><p>${t}</p>${x}</div>`;
const mesBar = () => html`<div class="mes"><button class="redondo" data-a="mes" data-d="-1" aria-label="Mes anterior">${ico('izq')}</button><b>${nombreMes(S.mes)}</b><button class="redondo" data-a="mes" data-d="1" aria-label="Mes siguiente" ${S.mes >= hoy().slice(0, 7) ? new Html('disabled') : ''}>${ico('der')}</button></div>`;

function marcaDoc(d) {
  if (d.anulado) return html`<em class="m gris">Anulada</em>`;
  if (['error', 'rechazado', 'revisar'].includes(d.estado)) return html`<em class="m rojo">${ESTADO[d.estado][0]}</em>`;
  if (d.estado === 'pendiente') return html`<em class="m ambar">En cola</em>`;
  if (debe(d)) return d.vence && d.vence < hoy() ? html`<em class="m rojo">Vencida</em>` : html`<em class="m ambar">Por cobrar</em>`;
  if (d.estado === 'aceptado_reparo') return html`<em class="m ambar">Con reparo</em>`;
  return html`<em class="m">${ESTADO[d.estado][0]}</em>`;
}
const filaDoc = d => html`<button class="fila" data-a="doc" data-id="${d.id}"><span><b>${d.cliente || 'Consumidor final'}</b><small>${nombreDoc(d)} · ${dia(d.fecha)}</small></span><span class="der"><b class="${d.anulado ? 'tachado' : ''}">${d.tipo_dte === 61 && '-'}${pesos(d.total)}</b>${marcaDoc(d)}</span></button>`;

// ---------- Vistas ----------
const vLogin = () => html`<main class="login">
  <img src="logo.png" alt="Autix" width="180" height="36">
  <h1>Boletas, facturas y caja en un solo lugar.</h1>
  <form data-f="login" class="papel">
    <label>Correo<input name="email" type="email" autocomplete="username" required></label>
    <label>Clave<input name="clave" type="password" autocomplete="current-password" required></label>
    <p class="falla" role="alert"></p>
    <button class="btn">Entrar</button>
  </form>
  <a class="btn claro" href="#crear">Crear cuenta gratis</a>
  ${instalador && html`<button class="enlace" data-a="instalar">Instalar la app</button>`}
  <a class="enlace" href="${AYUDA}" target="_blank" rel="noopener">¿No puedes entrar? Escríbenos por WhatsApp</a>
</main>`;

const vCrear = () => html`<main class="login">
  <img src="logo.png" alt="Autix" width="180" height="36">
  <h1>Crea tu cuenta gratis.</h1>
  <form data-f="crear" class="papel">
    <label>Nombre del negocio<input name="negocio" autocomplete="organization" maxlength="80" required></label>
    <label>Correo<input name="email" type="email" autocomplete="username" maxlength="120" required></label>
    <label>Crea una clave de 10 caracteres o más<input name="clave" type="password" autocomplete="new-password" minlength="10" maxlength="72" required></label>
    <label class="marca"><input type="checkbox" data-ver>Mostrar clave</label>
    <p class="falla" role="alert"></p>
    <button class="btn">Crear cuenta gratis</button>
    <p class="nota">5 boletas o facturas gratis cada mes. No pedimos tarjeta.</p>
  </form>
  <a class="enlace" href="#entrar">Ya tengo cuenta</a>
</main>`;
// Cuenta nueva: puede emitir algo ya, sin esperar los trámites de OpenFactura.
const vBienvenida = () => html`<h1>Haz tu primera boleta ahora</h1>
  <p>Sale a nombre de una empresa de ejemplo y no tiene validez. Así ves cómo funciona antes de conectar la tuya.</p>
  <button class="btn" data-a="probar">Probar ahora</button>
  <div class="llamado"><p><b>¿Listo para emitir de verdad?</b> Conecta la cuenta de OpenFactura de tu empresa.</p><button class="btn claro" data-a="conectar">Conectar mi empresa</button></div>
  <a class="enlace" href="${AYUDA}?text=${encodeURIComponent('Hola, necesito ayuda para abrir mi cuenta de OpenFactura')}" target="_blank" rel="noopener">No tengo OpenFactura: ayúdenme</a>`;

const V = {
  inicio() {
    const r = S.resumen && S.resumen.mes === S.mes ? S.resumen : null, n = x => r ? pesos(r[x]) : '…';
    enVista('inicio', html`
      <section class="portada"><p class="negocio">${S.yo.negocio}</p>${mesBar()}
        <div class="papel ticket"><p>Quedó en caja</p><strong class="grande ${r && r.quedo < 0 ? 'neg' : ''}">${n('quedo')}</strong>
          <dl><div><dt>Entró</dt><dd>${n('entro')}</dd></div><div><dt>Salió</dt><dd>${n('salio')}</dd></div><div><dt>Facturado</dt><dd>${n('facturado')}</dd></div><div><dt>IVA de tus ventas</dt><dd>${n('iva_debito')}</dd></div><div><dt>IVA de tus compras</dt><dd>${n('iva_credito')}</dd></div><div><dt>${r && r.iva_debito < r.iva_credito ? 'IVA a tu favor' : 'IVA por pagar'}, estimado</dt><dd>${r ? pesos(Math.abs(r.iva_debito - r.iva_credito)) : '…'}</dd></div></dl></div>
      </section>
      ${!S.yo.conectado && html`<div class="llamado"><p><b>Falta un paso para emitir.</b> Conecta tu cuenta de OpenFactura.</p>${admin() ? html`<button class="btn" data-a="conectar">Conectar</button><button class="btn claro" data-a="probar">Probar con una empresa de ejemplo</button>` : html`<p>Pídeselo a un administrador.</p>`}</div>`}
      ${r && r.por_cobrar > 0 && html`<button class="fila sola" data-a="cobrar"><span><b>Te deben ${pesos(r.por_cobrar)}</b><small>${r.vencido > 0 ? pesos(r.vencido) + ' ya venció' : 'Nada vencido'}</small></span>${ico('der')}</button>`}
      <h2>Últimos documentos</h2>
      ${!S.ultimos ? cargando : S.ultimos.length ? html`<div class="filas">${S.ultimos.map(filaDoc)}</div>` : nada('Aún no emites ningún documento.', html`<a class="btn" href="#emitir">Emitir el primero</a>`)}`);
  },
  documentos() {
    const f = [['todos', 'Todos'], ['cobrar', 'Por cobrar'], ['problemas', 'Con problemas']];
    enVista('documentos', html`<h1>Documentos</h1>
      <div class="filtros">${f.map(([k, t]) => html`<button data-a="filtro" data-k="${k}" aria-pressed="${String(S.filtro === k)}">${t}</button>`)}</div>
      <form data-f="buscarDoc" class="buscar"><input type="search" name="q" value="${S.q}" placeholder="Cliente, RUT o folio" aria-label="Buscar documentos" enterkeyhint="search"><button class="btn claro">Buscar</button></form>
      ${!S.docs ? cargando : S.docs.length ? html`<div class="filas">${S.docs.map(filaDoc)}</div>${S.hayMas && html`<button class="btn claro" data-a="masDocs">Ver más</button>`}`
         : nada(S.q ? 'Ningún documento coincide con «' + S.q + '».' : { todos: 'Aún no emites ningún documento.', cobrar: 'Nadie te debe. Aquí verás las facturas a crédito.', problemas: 'Ningún documento con problemas.' }[S.filtro])}
      ${admin() && html`<button class="enlace" data-a="libro">Descargar ventas del mes para el contador</button>`}`);
  },
  emitir() {
    if (S.envio || S.hecho) return enVista('emitir', vEnvio());
    if (!S.yo.conectado) return enVista('emitir', admin() ? vBienvenida() : html`<h1>Emitir</h1>${nada('Para emitir, un administrador debe conectar la cuenta de OpenFactura del negocio.')}`);
    if (!S.borrador.detallado) return vRapido();
    const b = S.borrador, fac = b.tipo === 'factura', t = totales(b.tipo, b.lineas), c = b.cliente;
    enVista('emitir', html`<button class="enlace volver" data-a="teclado">${ico('izq')}${b.lineas.length ? 'Vaciar y volver al teclado' : 'Volver al teclado'}</button><h1>Nueva ${b.tipo}</h1><div class="dos"><div>
      <div class="segmento" role="group" aria-label="Tipo de documento">${['boleta', 'factura'].map(x => html`<button data-a="tipo" data-k="${x}" aria-pressed="${String(b.tipo === x)}">${x === 'boleta' ? 'Boleta' : 'Factura'}</button>`)}</div>
      <button class="fila sola" data-a="elegirCliente"><span><small>Cliente</small><b>${c ? c.razon_social : fac ? 'Elegir cliente' : 'Consumidor final'}</b>${c && html`<small>${rutTxt(c.rut)}</small>`}</span>${ico('der')}</button>
      ${c && html`<button class="enlace" data-a="sinCliente">Quitar cliente</button>`}
      <h2>Qué vendiste</h2>
      ${b.lineas.length > 0 && html`<div class="filas">${b.lineas.map((l, i) => html`<button class="fila" data-a="linea" data-i="${i}"><span><b>${l.nombre}</b><small>${cantidadTxt(l.cantidad)} × $${precioTxt(l.precio)}${!l.afecto ? ' exento' : l.incluye_iva ? '' : ' + IVA'}</small></span><span class="der"><b>${pesos(t.montos[i])}</b></span></button>`)}</div>`}
      <button class="btn claro" data-a="agregar">${b.lineas.length ? 'Agregar otro' : 'Agregar producto o servicio'}</button>
    </div><div class="cierre">
      <div class="papel ticket"><dl>${t.neto > 0 && html`<div><dt>Neto</dt><dd>${pesos(t.neto)}</dd></div>`}${t.exento > 0 && html`<div><dt>Exento</dt><dd>${pesos(t.exento)}</dd></div>`}<div><dt>IVA 19%</dt><dd>${pesos(t.iva)}</dd></div><div class="total"><dt>Total</dt><dd>${pesos(t.total)}</dd></div></dl></div>
      <button class="btn" data-a="emitir" ${t.total > 0 ? '' : new Html('disabled')}>Emitir ${b.tipo}${t.total > 0 && ' por ' + pesos(t.total)}</button>
    </div></div>`);
  },
  caja() {
    const r = S.resumen && S.resumen.mes === S.mes ? S.resumen : null, n = x => r ? pesos(r[x]) : '…', m = S.movs && S.movs.mes === S.mes ? S.movs.lista : null;
    enVista('caja', html`<h1>Caja</h1>${mesBar()}
      <dl class="tres"><div><dt>Entró</dt><dd>${n('entro')}</dd></div><div><dt>Salió</dt><dd>${n('salio')}</dd></div><div><dt>Quedó</dt><dd class="${r && r.quedo < 0 ? 'neg' : ''}">${n('quedo')}</dd></div></dl>
      <div class="par"><button class="btn" data-a="mov" data-k="gasto">Anotar gasto</button><button class="btn claro" data-a="mov" data-k="ingreso">Anotar ingreso</button></div>
      ${!m ? cargando : m.length ? html`<div class="filas">${m.map(x => html`<button class="fila" data-a="verMov" data-id="${x.id}"><span><b>${x.detalle}</b><small>${dia(x.fecha)}${x.categoria && ' · ' + x.categoria}</small></span><span class="der"><b class="${x.tipo === 'gasto' ? 'neg' : 'pos'}">${x.tipo === 'gasto' ? '-' : '+'}${pesos(x.monto)}</b></span></button>`)}</div>${m.length === 200 && html`<p class="nota">Se muestran los últimos 200 movimientos.</p>`}`
        : nada('Sin movimientos este mes. Las ventas pagadas entran solas; los gastos los anotas tú.')}`);
  },
  mas() {
    const y = S.yo, f = (a, t, s) => html`<button class="fila" data-a="${a}"><span><b>${t}</b><small>${s}</small></span>${ico('der')}</button>`;
    enVista('mas', html`<h1>${y.negocio}</h1><p class="nota">${y.conectado ? html`${y.razon_social} · ${rutTxt(y.rut)}` : 'Sin cuenta de OpenFactura conectada'}</p>
      <div class="filas"><a class="fila" href="#clientes"><span><b>Clientes</b><small>Sus datos para facturar</small></span>${ico('der')}</a><a class="fila" href="#productos"><span><b>Productos y servicios</b><small>Tus precios guardados</small></span>${ico('der')}</a></div>
      ${admin() && html`<div class="filas"><a class="fila" href="#equipo"><span><b>Equipo</b><small>Quién puede entrar y vender</small></span>${ico('der')}</a>${f('negocio', 'Nombre del negocio', y.negocio)}</div>`}
      ${admin() && html`<div class="filas">${y.plan === 'gratis' ? f('pro', y.suscripcion === 'vencida' ? 'Renovar Pro' : 'Pasar a Pro', y.ambiente === 'produccion' ? `Plan gratis: usaste ${y.usados} de ${y.gratis} este mes` : `Plan gratis: ${y.gratis} documentos al mes`) : html`<div class="fila"><span><b>Plan Pro</b><small>${y.suscripcion ? 'Documentos sin límite. El cobro se administra en Mercado Pago' : 'Documentos sin límite'}</small></span></div>`}</div>`}
      <div class="filas">${admin() && f('conectar', 'Cuenta de OpenFactura', !y.conectado ? 'Conéctala para emitir' : y.ambiente === 'produccion' ? 'Conectada, documentos válidos' : 'Conectada en modo prueba')}${f('clave', 'Cambiar mi clave', y.email)}</div>
      <div class="filas"><a class="fila" href="${AYUDA}" target="_blank" rel="noopener"><span><b>Ayuda</b><small>Escríbenos por WhatsApp</small></span>${ico('der')}</a>${!instalada && f('instalar', 'Instalar la app', 'En este equipo')}${f('salir', 'Cerrar sesión', 'En este equipo')}</div>`);
  },
  clientes() { vLista('clientes', 'Clientes', 'Nuevo cliente', 'Aún no guardas clientes.'); },
  productos() { vLista('productos', 'Productos y servicios', 'Nuevo producto', 'Guarda lo que más vendes para emitir más rápido.'); },
  equipo() {
    enVista('equipo', html`<a class="enlace volver" href="#mas">${ico('izq')}Más</a><h1>Equipo</h1><p class="nota">Un vendedor emite, cobra y anota en la caja. No puede anular ni cambiar la configuración.</p>
      <button class="btn" data-a="persona">Agregar persona</button>
      ${!S.equipo ? cargando : html`<div class="filas">${S.equipo.map(x => html`<button class="fila" ${x.yo ? new Html('disabled') : ''} data-a="persona" data-id="${x.id}"><span><b>${x.email}</b><small>${x.rol === 'admin' ? 'Administrador' : 'Vendedor'}${x.yo && ' · tú'}</small></span>${!x.activo && html`<em class="m rojo">Sin acceso</em>`}</button>`)}</div>`}`);
  }
};
// ---------- Emisión rápida ----------
const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '000', '0'];
function vRapido() {
  const b = S.borrador;
  enVista('emitir', html`<div class="rapido"><h1 class="oculto">Nueva ${b.tipo}</h1>
    <div class="segmento" role="group" aria-label="Tipo de documento">${['boleta', 'factura'].map(x => html`<button data-a="tipo" data-k="${x}" aria-pressed="${String(b.tipo === x)}">${x === 'boleta' ? 'Boleta' : 'Factura'}</button>`)}</div>
    <div id="quien">${vQuien()}</div>
    <div class="monto"><label><span aria-hidden="true">$</span><input id="monto" inputmode="none" autocomplete="off" placeholder="0" aria-label="Monto"></label><p id="desglose"></p></div>
    <div class="que"><input id="detalle" maxlength="80" autocomplete="off" enterkeyhint="done" aria-label="Detalle" placeholder="${b.tipo === 'boleta' ? 'Detalle: Venta' : 'Qué vendiste'}" value="${b.detalle}"><select id="iva" aria-label="IVA">${IVA.filter(([k]) => b.tipo === 'factura' || k !== 'mas').map(([k, t]) => html`<option value="${k}" ${k === ivaRapido(b) ? new Html('selected') : ''}>${{ con: 'IVA incluido', mas: '+ IVA', ex: 'Exento' }[k]}</option>`)}</select></div>
    <div class="teclado" role="group" aria-label="Teclado">${TECLAS.map(k => html`<button data-a="tecla" data-k="${k}">${k}</button>`)}<button data-a="tecla" data-k="b" aria-label="Borrar">${ico('borrar')}</button></div>
    <button class="btn" id="emite" data-a="emitir"></button>
    <button class="enlace centro" data-a="detallar">Varios productos o cantidades</button></div>`);
  if (!$('#monto')) return;
  pintaMonto();
  if (matchMedia('(pointer: fine)').matches) $('#monto').focus();
}
// Quién compra: solo hace falta en la factura.
function vQuien() {
  const b = S.borrador, c = b.cliente, r = c && S.recientes.find(x => x.id === c.id), u = b.tipo === 'factura' && !b.monto && r && r.ultima;
  if (c) return html`<button class="fila sola" data-a="elegirCliente"><span><b>${c.razon_social}</b><small>${rutTxt(c.rut)}</small></span><em class="m">Cambiar</em></button>
    ${b.tipo === 'boleta' && html`<button class="enlace" data-a="sinCliente">Quitar cliente</button>`}
    ${u && html`<button class="fila sola repite" data-a="repetir" data-id="${u.id}" data-revisa="1"><span><b>Repetir la última</b><small>${u.detalle}</small></span><span class="der"><b>${pesos(u.total)}</b></span></button>`}`;
  if (b.tipo === 'boleta') return '';
  return S.recientes.length ? html`<div class="filtros">${S.recientes.map(x => html`<button data-a="elegir" data-k="clientes" data-id="${x.id}">${x.razon_social}</button>`)}<button data-a="elegirCliente">Otro cliente</button></div>`
    : html`<button class="fila sola" data-a="elegirCliente"><span><b>Elegir cliente</b><small>Con el RUT completamos sus datos</small></span>${ico('der')}</button>`;
}
function pintaMonto() {   // no se repinta la vista: el detalle conserva el foco
  const b = S.borrador, i = $('#monto'), t = totales(b.tipo, lineasDe(b));
  i.value = b.monto ? miles(b.monto) : ''; i.classList.toggle('largo', i.value.length > 9);
  $('#desglose').textContent = !b.monto ? 'Escribe el monto' : b.iva === 'ex' ? 'Exento de IVA' : `Neto ${pesos(t.neto)} · IVA ${pesos(t.iva)}`;
  const e = $('#emite'); e.disabled = !b.monto; e.textContent = b.monto ? `Emitir ${b.tipo} por ${pesos(t.total)}` : 'Emitir ' + b.tipo;
}
function ponMonto(n) {
  const b = S.borrador, cambia = !b.monto !== !n;
  b.monto = n; guardaBorrador(); pintaMonto();
  if (cambia) $('#quien').innerHTML = val(vQuien());
}
const MAX_MONTO = 9999999999;

function vLista(k, titulo, nuevo, vacia) {
  enVista(k, html`<a class="enlace volver" href="#mas">${ico('izq')}Más</a><h1>${titulo}</h1>
    <button class="btn" data-a="editar" data-k="${k}">${nuevo}</button>
    <input type="search" data-buscar="${k}" data-destino="lista" placeholder="Buscar" aria-label="Buscar">
    <div id="lista" data-vacia="${vacia}">${S[k] ? filas(k, S[k], 'editar', vacia) : cargando}</div>`);
}
const filas = (k, l, a, vacia) => l.length ? html`<div class="filas">${l.map(x => k === 'clientes'
  ? html`<button class="fila" data-a="${a}" data-k="${k}" data-id="${x.id}"><span><b>${x.razon_social}</b><small>${rutTxt(x.rut)}</small></span></button>`
  : html`<button class="fila" data-a="${a}" data-k="${k}" data-id="${x.id}"><span><b>${x.nombre}</b>${x.descripcion && html`<small>${x.descripcion}</small>`}</span><span class="der"><b>$${precioTxt(x.precio)}</b>${!x.afecto ? html`<small>exento</small>` : !x.incluye_iva && html`<small>+ IVA</small>`}</span></button>`)}</div>` : nada(vacia);

function vEnvio() {
  const e = S.envio, d = S.hecho;
  if (e) return html`<div class="resultado"><div class="ranura"></div>
    ${e.incierto ? html`<h1>No sabemos si alcanzó a salir</h1><p>Se cortó la conexión justo al emitir. Toca reintentar: si ya se había emitido, te mostramos la misma y no se duplica.</p><button class="btn" data-a="reintentar">Reintentar</button>`
      : html`<h1>Emitiendo ${e.datos.tipo}…</h1><p>${pesos(e.total)}</p>`}</div>`;
  const cola = d.estado === 'pendiente';
  return html`<div class="resultado"><div class="ranura"></div><div class="papel ticket sale"><p>${TIPO[d.tipo_dte]}</p><strong class="grande">${d.folio ? 'N° ' + d.folio : 'En cola'}</strong>
      <dl><div><dt>Cliente</dt><dd>${d.cliente || 'Consumidor final'}</dd></div><div><dt>Fecha</dt><dd>${dia(d.fecha)}</dd></div>${d.condicion === 'credito' && html`<div><dt>Vence</dt><dd>${dia(d.vence)}</dd></div>`}<div class="total"><dt>Total</dt><dd>${pesos(d.total)}</dd></div></dl></div>
    ${cola ? html`<p>OpenFactura no respondió. Queda guardada y se emite sola en unos minutos. No la vuelvas a hacer.</p>` : html`<div id="pdf-${d.id}">${vPdf(d)}</div>`}
    <button class="btn ${cola ? '' : 'claro'}" data-a="otra">Emitir otra</button>${!instalada && html`<button class="enlace centro" data-a="instalar">Dejar la app en mi pantalla de inicio</button>`}</div>`;
}
function vPdf(d) {
  const p = S.pdf.get(d.id);
  if (!p) return html`<button class="btn ${debe(d) ? 'claro' : ''}" data-a="pdf" data-id="${d.id}">Preparar PDF</button>`;
  if (p === 'baja') return html`<button class="btn" disabled aria-busy="true">Preparando PDF…</button>`;
  return html`<div class="par">${p.comparte && html`<button class="btn" data-a="compartir" data-id="${d.id}">Enviar al cliente</button>`}<a class="btn ${p.comparte ? 'claro' : ''}" href="${p.url}" download="${p.archivo.name}">Descargar</a></div>`;
}

// ---------- Cargas ----------
const pide = async (accion, datos) => { const r = await api(accion, datos); if (!r.ok && r.error !== 'sesion') avisa(r.mensaje, true); return r.ok ? r.data : null; };
async function cargaResumen() { const mes = S.mes, r = await pide('resumen', { mes }); if (r && S.mes === mes) S.resumen = r; }
const FILTROS = { todos: [{}], cobrar: [{ por_cobrar: true }], problemas: [{ estado: 'error' }, { estado: 'rechazado' }, { estado: 'revisar' }] };
async function cargaDocs(sigue) {
  const f = S.filtro, b = S.q, desde = sigue ? S.docs.length : 0;
  const r = await Promise.all(FILTROS[f].map(q => pide('documentos', { ...q, q: b.replace(/^(\d{1,2})\.(\d{3})\.(\d{3})/, '$1$2$3') || null, desde, limite: 50 })));
  if (S.filtro !== f || S.q !== b || r.includes(null)) return;
  const n = r.flat(); if (r.length > 1) n.sort((a, b) => a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0);
  const ya = new Set(sigue ? S.docs.map(d => d.id) : []);
  S.docs = (sigue ? S.docs : []).concat(n.filter(d => !ya.has(d.id))); S.hayMas = r.length === 1 && r[0].length === 50;
  V.documentos();
}
const cargaLista = async k => { const r = await pide(k === 'clientes' ? 'clientes' : 'items', { limite: 200 }); if (r) S[k] = r; return S[k] || []; };
const C = {
  async emitir() {   // sin aviso si falla: solo son atajos
    if (!S.yo.conectado) return;
    const s = S, r = await api('recientes');
    if (S !== s || !r.ok) return;
    S.recientes = r.data; for (const x of r.data) S.ficha[x.id] = x;
    const q = $('#quien'); if (q) q.innerHTML = val(vQuien());
  },
  inicio() { cargaResumen().then(() => S.yo && V.inicio()); pide('documentos', { limite: 5 }).then(r => { if (r) { S.ultimos = r; V.inicio(); } }); },
  documentos: () => cargaDocs(),
  caja() {
    const mes = S.mes; cargaResumen().then(() => S.yo && V.caja());
    pide('movimientos', { mes, limite: 200 }).then(r => { if (r && S.mes === mes) { S.movs = { mes, lista: r }; V.caja(); } });
  },
  clientes: () => cargaLista('clientes').then(() => refresca('clientes')),
  productos: () => cargaLista('productos').then(() => refresca('productos')),
  equipo: () => pide('usuarios').then(r => { if (r) { S.equipo = r; V.equipo(); } })
};
const refresca = k => { const i = $(`[data-buscar="${k}"]`); if (i) busca(i); };
let relojBusca;
function busca(i) {
  const k = i.dataset.buscar, q = i.value.trim().toLowerCase(), dest = document.getElementById(i.dataset.destino), l = S[k];
  if (!dest || !l) return;
  const pon = r => { dest.innerHTML = filas(k, r, i.dataset.destino === 'lista' ? 'editar' : 'elegir', q ? 'Sin resultados.' : dest.dataset.vacia); for (const x of r) S.ficha[x.id] = x; };
  clearTimeout(relojBusca);
  if (l.length < 200 || !q) return pon(l.filter(x => (k === 'clientes' ? x.razon_social + ' ' + x.rut + ' ' + rutTxt(x.rut) : x.nombre).toLowerCase().includes(q)));
  relojBusca = setTimeout(async () => { const r = await pide(k === 'clientes' ? 'clientes' : 'items', { q, limite: 50 }); if (r && i.value.trim().toLowerCase() === q) pon(r); }, 350);
}

// ---------- Emisión ----------
async function envia() {
  const e = S.envio; e.incierto = false; guarda(mio('envio'), e); V.emitir();
  const r = await api('emitir', e.datos);
  if (S.envio !== e) return;
  const d = r.documento;
  if (!d && r.error === 'red') { e.incierto = true; guarda(mio('envio'), e); return V.emitir(); }
  if (!d && r.error === 'sesion') return;   // el envío queda guardado: se retoma al entrar de nuevo
  S.envio = null; guarda(mio('envio'), null);
  if (d && !['error', 'revisar', 'rechazado'].includes(d.estado)) {
    const b = S.borrador; if (!b.detallado) guarda(mio('rapido'), { tipo: b.tipo, detalle: b.detalle.trim(), iva: b.iva });
    if (!r.repetido) S.yo.usados++; pintaBanda();
    S.hecho = d; S.borrador = vacio(); guardaBorrador(); S.docs = S.ultimos = null; V.emitir(); C.emitir();   // el cliente recién facturado queda a mano
    if (d.folio) bajaPdf(d);
  } else if (r.error === 'limite_plan' && admin() && S.yo.ambiente === 'produccion') { S.yo.usados = S.yo.limite; pintaBanda(); V.emitir(); A.pro(); }   // el borrador queda listo para emitir
  else { V.emitir(); avisa(r.mensaje || motivo(d), true); }
}
const motivo = d => { const x = d.error || {}; return Array.isArray(x.details) && x.details.length ? x.details.map(y => y.field + ': ' + y.issue).join('; ') : x.message || ESTADO[d.estado][1]; };

async function bajaPdf(d) {
  if (S.pdf.has(d.id)) return;
  const s = S, pon = () => { const c = document.getElementById('pdf-' + d.id); if (S === s && c) c.innerHTML = vPdf(d); };
  s.pdf.set(d.id, 'baja'); pon();
  let r;
  for (let i = 0; i < 4; i++) {   // el servicio de PDF del proveedor falla a ratos
    r = await api('pdf', { id: d.id });
    if (S !== s) return;
    if (r.ok || r.error !== 'proveedor') break;
  }
  if (r.ok) {
    const b = Uint8Array.from(atob(r.data.pdf), c => c.charCodeAt(0));
    const archivo = new File([b], nombreDoc(d).replace(/[° ]+/g, '-').toLowerCase() + '.pdf', { type: 'application/pdf' });
    s.pdf.set(d.id, { archivo, url: URL.createObjectURL(archivo), comparte: !!(navigator.canShare && navigator.canShare({ files: [archivo] })) });
  } else { s.pdf.delete(d.id); avisa('El PDF todavía no está listo. Prueba en unos minutos.', true); }
  pon();
}

// ---------- Hojas ----------
const IVA = [['con', 'Con IVA incluido'], ['mas', 'Más IVA'], ['ex', 'Exento de IVA']];
const ivaDe = x => !x ? 'con' : !x.afecto ? 'ex' : x.incluye_iva ? 'con' : 'mas';
const deIva = v => ({ incluye_iva: v !== 'mas', afecto: v !== 'ex' });
const campoIva = v => html`<label>El precio es<select name="iva">${IVA.map(([k, t]) => html`<option value="${k}" ${k === v ? new Html('selected') : ''}>${t}</option>`)}</select></label>`;
const pie = t => html`<p class="falla" role="alert"></p><button class="btn">${t}</button>`;

function hojaLinea(i, base) {
  const l = i != null ? S.borrador.lineas[i] : base;
  abre(i != null ? 'Editar' : l ? l.nombre : 'Escribir producto', html`<form data-f="linea" data-i="${i ?? ''}" data-item="${l && l.item_id || ''}">
    <label>Nombre<input name="nombre" maxlength="80" required value="${l && l.nombre}"></label>
    <div class="par"><label>Precio<input name="precio" inputmode="decimal" required autocomplete="off" value="${l && precioTxt(l.precio)}"></label><label>Cantidad<input name="cantidad" inputmode="decimal" required autocomplete="off" value="${l ? cantidadTxt(l.cantidad || 1) : '1'}"></label></div>
    ${campoIva(ivaDe(l))}
    ${!l && html`<label class="marca"><input type="checkbox" name="guardar">Guardar para la próxima vez</label>`}
    ${pie(i != null ? 'Guardar' : 'Agregar')}</form>
    ${i != null && html`<button class="btn peligro" data-a="quitarLinea" data-i="${i}">Quitar</button>`}`);
}
function hojaCliente(c, elegir) {
  abre(c ? 'Editar cliente' : 'Nuevo cliente', html`<form data-f="cliente" data-id="${c && c.id}" data-elegir="${elegir ? 1 : ''}">
    <label>RUT<input name="rut" required autocomplete="off" placeholder="76.123.456-7" value="${c && rutTxt(c.rut)}" ${c ? new Html('readonly') : ''}></label>
    <p class="nota" id="rut-nota">${!c && S.yo.conectado && 'Con el RUT completamos el resto.'}</p>
    <label>Nombre o razón social<input name="razon_social" required maxlength="200" value="${c && c.razon_social}"></label>
    <label>Giro<input name="giro" maxlength="200" value="${c && c.giro}"></label>
    <div class="par"><label>Dirección<input name="direccion" maxlength="200" value="${c && c.direccion}"></label><label>Comuna<input name="comuna" maxlength="200" value="${c && c.comuna}"></label></div>
    <div class="par"><label>Teléfono<input name="telefono" type="tel" maxlength="30" value="${c && c.telefono}"></label><label>Correo<input name="email" type="email" maxlength="200" value="${c && c.email}"></label></div>
    <p class="nota">Para una factura son obligatorios el giro, la dirección y la comuna.</p>
    ${pie('Guardar cliente')}</form>${c && !elegir && html`<button class="btn peligro" data-a="borrar" data-k="clientes" data-id="${c.id}">Borrar cliente</button>`}`);
}
function hojaProducto(p) {
  abre(p ? 'Editar producto' : 'Nuevo producto', html`<form data-f="producto" data-id="${p && p.id}">
    <label>Nombre<input name="nombre" required maxlength="80" value="${p && p.nombre}"></label>
    <label>Precio<input name="precio" inputmode="decimal" required autocomplete="off" value="${p && precioTxt(p.precio)}"></label>${campoIva(ivaDe(p))}
    <label>Descripción (opcional)<input name="descripcion" maxlength="1000" value="${p && p.descripcion}"></label>
    ${pie('Guardar producto')}</form>${p && html`<button class="btn peligro" data-a="borrar" data-k="productos" data-id="${p.id}">Borrar producto</button>`}`);
}
async function selector(k) {
  const cli = k === 'clientes', vacia = cli ? 'Aún no guardas clientes.' : 'Aún no guardas productos.';
  abre(cli ? 'Elegir cliente' : 'Agregar', html`<button class="btn claro" data-a="${cli ? 'nuevoCliente' : 'lineaLibre'}">${cli ? 'Nuevo cliente' : 'Escribir uno nuevo'}</button>
    <input type="search" data-buscar="${k}" data-destino="opciones" placeholder="Buscar" aria-label="Buscar"><div id="opciones" data-vacia="${vacia}">${cargando}</div>`);
  refresca(k); await cargaLista(k); if (!S[k]) S[k] = []; refresca(k);
}
function hojaDoc(d) {
  abre(nombreDoc(d), html`<p class="nota">${ESTADO[d.estado][1]}${d.anulado && ' Fue anulada con una nota de crédito.'}</p>
    ${d.estado === 'error' && html`<p class="falla">${motivo(d)}</p>`}
    <dl class="datos"><div><dt>Cliente</dt><dd>${d.cliente || 'Consumidor final'}</dd></div>${d.cliente && html`<div><dt>RUT</dt><dd>${rutTxt(d.rut)}</dd></div>`}<div><dt>Fecha</dt><dd>${dia(d.fecha)}</dd></div>
      ${d.vence && html`<div><dt>Vence</dt><dd>${dia(d.vence)}</dd></div>`}${d.neto > 0 && html`<div><dt>Neto</dt><dd>${pesos(d.neto)}</dd></div>`}${d.exento > 0 && html`<div><dt>Exento</dt><dd>${pesos(d.exento)}</dd></div>`}<div><dt>IVA</dt><dd>${pesos(d.iva)}</dd></div><div class="total"><dt>Total</dt><dd>${pesos(d.total)}</dd></div></dl>
    ${debe(d) && html`<button class="btn" data-a="pagar" data-id="${d.id}">Ya me pagaron</button>${S.yo.ambiente === 'produccion' && fono(d.telefono) && html`<a class="btn claro" target="_blank" rel="noopener" href="https://wa.me/${fono(d.telefono)}?text=${encodeURIComponent(`Hola, te escribimos de ${S.yo.negocio}. Tienes pendiente la ${nombreDoc(d).toLowerCase().replace('n°', 'N°')} por ${pesos(d.total)}${d.vence ? (d.vence < hoy() ? ', que venció el ' : ', que vence el ') + fechaTxt(d.vence) : ''}. ¿Nos confirmas el pago?`)}">Cobrar por WhatsApp</a>`}`}
    ${d.folio && html`<div id="pdf-${d.id}">${vPdf(d)}</div>`}
    ${d.repetible && html`<button class="btn claro" data-a="repetir" data-id="${d.id}">Repetir</button>`}
    ${admin() && d.tipo_dte !== 61 && d.folio && viva(d) && !d.anulado && html`<button class="btn peligro" data-a="anular" data-id="${d.id}">Anular</button>`}`);
}
function hojaRevisa() {
  const b = S.borrador, c = b.cliente, l = lineasDe(b), t = totales(b.tipo, l);
  abre('Revisa antes de emitir', html`<dl class="datos"><div><dt>Cliente</dt><dd>${c.razon_social}</dd></div><div><dt>RUT</dt><dd>${rutTxt(c.rut)}</dd></div><div><dt>Detalle</dt><dd>${l[0].nombre}${l.length > 1 && ` y ${l.length - 1} más`}</dd></div><div><dt>IVA</dt><dd>${pesos(t.iva)}</dd></div><div class="total"><dt>Total</dt><dd>${pesos(t.total)}</dd></div></dl>
    <div class="segmento" role="group" aria-label="Condición de pago">${[['contado', 'Ya pagó'], ['credito', 'Paga después']].map(([k, x]) => html`<button data-a="condicion" data-k="${k}" aria-pressed="${String(b.condicion === k)}">${x}</button>`)}</div>
    ${b.condicion === 'credito' && html`<label>Vence el<input type="date" id="vence" value="${b.vence}" min="${hoy()}"></label>`}
    <p class="nota">Una factura emitida no se borra. Si hay un error, se anula con una nota de crédito.</p><button class="btn" data-a="confirmar">Emitir factura</button>`);
}
const documento = id => (S.docs || []).concat(S.ultimos || []).find(d => d.id === id);

// ---------- Acciones ----------
const A = {
  cerrar: cierra,
  mes(x) { S.mes = mueveMes(S.mes, Number(x.d)); pinta(); },
  cobrar() { S.filtro = 'cobrar'; S.q = ''; S.docs = null; ir('documentos'); },
  filtro(x) { S.filtro = x.k; S.docs = null; V.documentos(); cargaDocs(); },
  masDocs: (x, b) => ocupa(b, () => cargaDocs(true)),
  doc(x) { const d = documento(x.id); if (d) hojaDoc(d); },
  tipo(x) {
    const b = S.borrador; b.tipo = x.k;
    if (x.k === 'boleta') { b.condicion = 'contado'; b.iva = ivaRapido(b); }
    const u = lee(mio('rapido')); if (u && u.tipo !== x.k && u.detalle === b.detalle) b.detalle = '';   // el detalle recordado era del otro tipo
    guardaBorrador(); V.emitir();
  },
  tecla(x) {
    const m = String(S.borrador.monto || ''), n = Number(x.k === 'b' ? m.slice(0, -1) : m + x.k);
    if (n <= MAX_MONTO) ponMonto(n);
  },
  detallar() {
    const b = S.borrador; b.lineas = lineasDe(b); b.detallado = true; b.monto = 0;
    guardaBorrador(); V.emitir(); window.scrollTo(0, 0); if (!b.lineas.length) selector('productos');
  },
  teclado() { const b = S.borrador; b.lineas = []; b.detallado = false; guardaBorrador(); V.emitir(); },
  repetir: (x, b) => ocupa(b, async () => {
    const r = await pide('repetir', { id: x.id }); if (!r) return;
    const l = r.lineas, una = l.length === 1 && l[0].cantidad === 1 && Number.isInteger(l[0].precio) && !(r.tipo === 'boleta' && ivaDe(l[0]) === 'mas');
    S.borrador = { ...vacio(), detalle: '', iva: 'con', tipo: r.tipo, cliente: r.cliente, condicion: r.condicion, ...(una ? { monto: l[0].precio, detalle: l[0].nombre, iva: ivaDe(l[0]) } : { detallado: true, lineas: l }) };
    S.hecho = null; guardaBorrador(); cierra();
    if (x.revisa) { V.emitir(); A.emitir(); } else ir('emitir');
  }),
  condicion(x) { S.borrador.condicion = x.k; if (S.borrador.vence < hoy()) S.borrador.vence = sumaDias(hoy(), 30); guardaBorrador(); hojaRevisa(); },
  elegirCliente: () => selector('clientes'),
  sinCliente() { S.borrador.cliente = null; guardaBorrador(); V.emitir(); },
  nuevoCliente: () => hojaCliente(null, true),
  agregar: () => selector('productos'),
  lineaLibre: () => hojaLinea(null),
  linea: x => hojaLinea(Number(x.i)),
  quitarLinea(x) { S.borrador.lineas.splice(Number(x.i), 1); guardaBorrador(); cierra(); V.emitir(); },
  elegir(x) {
    const f = S.ficha[x.id]; if (!f) return;
    if (x.k === 'productos') return hojaLinea(null, { item_id: f.id, nombre: f.nombre, precio: Number(f.precio), cantidad: 1, incluye_iva: f.incluye_iva, afecto: f.afecto });
    if (S.borrador.tipo === 'factura' && !(f.giro && f.direccion && f.comuna)) { hojaCliente(f, true); return avisa('Para la factura faltan datos de este cliente.', true); }
    const { ultima, ...c } = f; S.borrador.cliente = c; guardaBorrador(); cierra(); V.emitir();
  },
  emitir() {
    const b = S.borrador, c = b.cliente;
    if (b.tipo === 'factura' && !c) return selector('clientes');
    if (b.tipo === 'factura' && !(c.giro && c.direccion && c.comuna)) { hojaCliente(c, true); return avisa('Para la factura faltan datos de este cliente.', true); }
    if (b.tipo === 'boleta') return A.confirmar();
    if (!b.detallado && !b.detalle.trim()) { $('#detalle').focus(); return avisa('Escribe qué vendiste: va impreso en la factura.', true); }
    if (b.vence < hoy()) b.vence = sumaDias(hoy(), 30);
    hojaRevisa();
  },
  confirmar() {
    if (S.envio) return;
    const b = S.borrador, l = lineasDe(b); if (!l.length) return; cierra();
    S.envio = { total: totales(b.tipo, l).total, datos: { clave: crypto.randomUUID(), tipo: b.tipo, cliente_id: b.cliente && b.cliente.id, condicion: b.condicion, vence: b.condicion === 'credito' ? b.vence : null,
      items: l.map(l => ({ item_id: l.item_id || null, nombre: l.nombre, precio: l.precio, cantidad: l.cantidad, incluye_iva: l.incluye_iva, afecto: l.afecto })) } };
    envia();
  },
  reintentar: () => envia(),
  otra() { S.hecho = null; V.emitir(); },
  pdf(x) { const d = S.hecho && S.hecho.id === x.id ? S.hecho : documento(x.id); if (d) bajaPdf(d); },
  compartir(x) { const p = S.pdf.get(x.id); navigator.share({ files: [p.archivo], title: p.archivo.name }).catch(e => { if (e.name !== 'AbortError') avisa('No se pudo compartir. Usa Descargar.', true); }); },
  pagar: (x, b) => ocupa(b, async () => { const r = await pide('pagar', { id: x.id }); if (r) { cierra(); avisa('Pago anotado en la caja.'); pinta(); } }),
  anular(x) {
    const d = documento(x.id);
    abre('Anular ' + nombreDoc(d), html`<form data-f="anular" data-id="${d.id}"><p>Se emite una nota de crédito por ${pesos(d.total)}${d.pagado && ', que se descuenta de tu caja'}. No se puede deshacer.</p><label>Motivo<input name="motivo" maxlength="90" required value="Error en el documento"></label>${pie('Anular y emitir nota de crédito')}</form>`);
  },
  mov(x) {
    abre(x.k === 'gasto' ? 'Anotar gasto' : 'Anotar ingreso', html`<form data-f="mov" data-k="${x.k}"><label>Monto<input name="monto" inputmode="numeric" required autocomplete="off"></label><label>${x.k === 'gasto' ? 'En qué gastaste' : 'De qué es'}<input name="detalle" required maxlength="200"></label><label>Fecha<input name="fecha" type="date" required value="${hoy()}" max="${hoy()}"></label>${x.k === 'gasto' && html`<label class="marca"><input type="checkbox" name="con_iva">Tengo factura de compra (incluye IVA)</label>`}${pie('Guardar')}</form>`);
  },
  verMov(x) {
    const m = S.movs.lista.find(y => y.id === x.id);
    abre(m.detalle, html`<dl class="datos"><div><dt>Fecha</dt><dd>${dia(m.fecha)}</dd></div><div class="total"><dt>${m.tipo === 'gasto' ? 'Gasto' : 'Ingreso'}</dt><dd>${pesos(m.monto)}</dd></div>${m.iva > 0 && html`<div><dt>IVA que descuentas</dt><dd>${pesos(m.iva)}</dd></div>`}</dl>${m.documento_id ? html`<p class="nota">Viene de un documento. Para quitarlo, anula el documento.</p>` : html`<button class="btn peligro" data-a="borrarMov" data-id="${m.id}">Borrar</button>`}`);
  },
  borrarMov: (x, b) => ocupa(b, async () => { if (await pide('movimiento_borrar', { id: x.id })) { cierra(); C.caja(); } }),
  async editar(x) { const f = x.id && (S.ficha[x.id] || S[x.k].find(y => y.id === x.id)); x.k === 'clientes' ? hojaCliente(f) : hojaProducto(f); },
  borrar: (x, b) => {
    if (!b.dataset.seguro) { b.dataset.seguro = 1; b.textContent = 'Toca otra vez para borrar'; return; }
    return ocupa(b, async () => { if (await pide(x.k === 'clientes' ? 'cliente_borrar' : 'item_borrar', { id: x.id })) { cierra(); C[x.k](); } });
  },
  conectar() {
    abre('Cuenta de OpenFactura', html`<form data-f="conectar"><p>Autix Nota emite con la cuenta de OpenFactura del negocio. La API key se guarda cifrada.</p>
      <details><summary>¿Dónde encuentro la API key?</summary><ol><li>Entra a OpenFactura con la cuenta del titular.</li><li>Abre <b>Configuración</b> y baja hasta <b>API</b>.</li><li>Toca <b>Generar API key</b> y cópiala.</li></ol><p class="nota">Esa clave es para el ambiente <b>Real</b>. La empresa debe haber terminado su certificación ante el SII con OpenFactura.</p></details>
      <label>API key<input name="apikey" required autocomplete="off" spellcheck="false"></label>
      <label>Ambiente<select name="ambiente"><option value="produccion">Real, documentos válidos ante el SII</option><option value="desarrollo">Prueba, sin validez</option></select></label>${pie('Conectar')}</form>`);
  },
  negocio() { abre('Nombre del negocio', html`<form data-f="negocio"><label>Nombre<input name="nombre" required maxlength="80" value="${S.yo.negocio}"></label><p class="nota">Es el que ves en la app. En los documentos sale la razón social registrada en el SII.</p>${pie('Guardar')}</form>`); },
  persona(x) {
    const p = x.id && S.equipo.find(y => y.id === x.id);
    abre(p ? p.email : 'Agregar persona', html`<form data-f="persona" data-id="${p && p.id}">${!p && html`<label>Correo<input name="email" type="email" required autocomplete="off"></label>`}
      <label>Puede<select name="rol"><option value="vendedor">Vender (vendedor)</option><option value="admin" ${p && p.rol === 'admin' ? new Html('selected') : ''}>Todo (administrador)</option></select></label>
      <label>${p ? 'Clave nueva (vacía para no cambiarla)' : 'Clave para entrar'}<input name="clave" type="text" autocomplete="off" spellcheck="false" minlength="10" maxlength="72" ${p ? '' : new Html('required')}></label>
      ${p && html`<label class="marca"><input type="checkbox" name="activo" ${p.activo ? new Html('checked') : ''}>Puede entrar</label>`}
      <p class="nota">${p ? 'Al guardar se cierra su sesión y vuelve a entrar.' : 'Mínimo 10 caracteres. Entrégasela tú; la puede cambiar en Más.'}</p>${pie('Guardar')}</form>`);
  },
  libro: () => abre('Ventas del mes', html`<form data-f="libro"><label>Mes<input type="month" name="mes" required value="${S.mes}" max="${hoy().slice(0, 7)}"></label><p class="nota">Archivo para Excel con folio, cliente, neto e IVA de cada documento. Las notas de crédito van en negativo.</p>${pie('Descargar')}</form>`),
  clave() {
    abre('Cambiar mi clave', html`<form data-f="clave"><input type="email" autocomplete="username" value="${S.yo.email}" hidden><label>Clave actual<input name="actual" type="password" autocomplete="current-password" required></label><label>Clave nueva<input name="nueva" type="password" autocomplete="new-password" minlength="10" maxlength="72" required></label><p class="nota">Mínimo 10 caracteres. Se cierra la sesión en tus otros equipos.</p>${pie('Cambiar clave')}</form>`);
  },
  async instalar() {
    if (instalador) { const i = instalador; instalador = null; await i.prompt(); return pinta(); }
    abre('Instalar la app', html`<h3>En iPhone</h3><p>Ábrela en Safari, toca <b>Compartir</b> y elige <b>Agregar a inicio</b>.</p><h3>En Android</h3><p>Ábrela en Chrome, toca los tres puntos y elige <b>Instalar aplicación</b> o <b>Agregar a la pantalla principal</b>.</p>`);
  },
  probar: (x, b) => ocupa(b, async () => { const r = await api('probar'); if (!r.ok) return avisa(r.mensaje, true); await conectada(); if (vista() !== 'emitir') location.hash = 'emitir'; }),
  pro() {
    const y = S.yo, lleno = y.ambiente === 'produccion' && y.usados >= y.limite;
    abre(lleno ? `Usaste tus ${y.gratis} gratis de este mes` : 'Pasa a Pro', y.precio > 0 ? html`<form data-f="pro">
      ${lleno && html`<p>Lo que ibas a emitir quedó guardado. Con Pro lo emites ahora; con el plan gratis, el próximo mes.</p>`}
      <div class="papel ticket"><p>Plan Pro</p><strong class="grande">${pesos(y.precio)}</strong><dl><div><dt>Se cobra</dt><dd>cada mes</dd></div><div><dt>Boletas y facturas</dt><dd>sin límite</dd></div><div><dt>Cancelas</dt><dd>cuando quieras</dd></div></dl></div>
      <label>Correo de tu cuenta de Mercado Pago<input name="email" type="email" required maxlength="120" autocomplete="email" value="${y.email}"></label>
      ${pie('Pagar con Mercado Pago')}<p class="nota">Se cancela en Mercado Pago. Usas Pro hasta el fin del mes pagado y después vuelves al plan gratis, con todos tus datos.</p></form>`
      : html`<p>Escríbenos y activamos el plan Pro en tu cuenta.</p><a class="btn" href="${AYUDA}?text=${encodeURIComponent('Hola, quiero el plan Pro de Autix Nota')}" target="_blank" rel="noopener">Escribir por WhatsApp</a>`);
  },
  salir: (x, b) => ocupa(b, async () => { guarda(mio('borrador'), null); await api('logout'); salir(); })
};

// ---------- Formularios: devuelven un texto si hay algo que corregir ----------
const F = {
  async login(d) {
    const r = await api('login', { email: d.email, clave: d.clave });
    if (!r.ok) return r.mensaje;
    S.token = r.token; guarda('token', r.token); pinta(); await entra();
  },
  async crear(d) {
    const r = await api('registrar', { negocio: d.negocio, email: d.email, clave: d.clave });
    if (!r.ok) return r.mensaje;
    history.replaceState(null, '', '#emitir');
    S.token = r.token; guarda('token', r.token); pinta(); await entra();
  },
  async pro(d) {
    const r = await compra('comprar', { token: S.token, email: d.email });
    if (r.ok && /^https:\/\/www\.mercadopago\.[a-z.]+\//.test(r.url)) { location.assign(r.url); return; }
    return r.mensaje || 'No pudimos abrir el pago. Intenta de nuevo.';
  },
  async linea(d, f) {
    const l = { nombre: d.nombre.trim(), precio: leePrecio(d.precio), cantidad: leeCantidad(d.cantidad), ...deIva(d.iva) };
    if (!l.nombre) return 'Falta el nombre.';
    if (!(l.precio > 0 && l.precio < 1e10)) return 'Revisa el precio.';
    if (!(l.cantidad > 0 && l.cantidad < 1e6)) return 'Revisa la cantidad.';
    if (f.dataset.item) l.item_id = f.dataset.item;
    if (totales(S.borrador.tipo, [l]).montos[0] < 1) return 'El monto queda en cero.';
    const i = f.dataset.i;
    if (i === '' && S.borrador.lineas.length >= 60) return 'Un documento admite hasta 60 líneas.';
    if (d.guardar) { const r = await api('item_guardar', { nombre: l.nombre, precio: l.precio, ...deIva(d.iva) }); if (r.ok) l.item_id = r.data.id; else avisa('No se guardó el producto, pero sí quedó en este documento.', true); }
    if (!S.yo) return;
    if (i === '') S.borrador.lineas.push(l); else S.borrador.lineas[i] = l;
    guardaBorrador(); cierra(); V.emitir();
  },
  async cliente(d, f) {
    const c = { ...d, rut: rut(d.rut) };
    if (!c.rut) return 'El RUT no es válido. Revisa el número y el dígito final.';
    if (f.dataset.elegir && S.borrador.tipo === 'factura' && !(c.giro.trim() && c.direccion.trim() && c.comuna.trim())) return 'Para la factura faltan el giro, la dirección o la comuna.';
    const r = await api('cliente_guardar', c);
    if (!r.ok) return r.mensaje;
    c.id = r.data.id; cierra();
    if (S.borrador.cliente && S.borrador.cliente.id === c.id || f.dataset.elegir) { S.borrador.cliente = c; guardaBorrador(); }
    if (f.dataset.elegir) V.emitir(); else C.clientes();
  },
  async producto(d, f) {
    const precio = leePrecio(d.precio);
    if (!(precio > 0 && precio < 1e10)) return 'Revisa el precio.';
    const r = await api('item_guardar', { id: f.dataset.id || null, nombre: d.nombre, descripcion: d.descripcion, precio, ...deIva(d.iva) });
    if (!r.ok) return r.mensaje;
    cierra(); C.productos();
  },
  async anular(d, f) {
    const r = await api('anular', { id: f.dataset.id, motivo: d.motivo });
    if (!r.ok) return r.mensaje || motivo(r.documento);
    cierra(); avisa(r.documento.folio ? 'Anulada con la nota de crédito N° ' + r.documento.folio + '.' : 'La nota de crédito quedó en cola y se emite sola.'); pinta();
  },
  async mov(d, f) {
    const monto = leePrecio(d.monto);
    if (!(Number.isInteger(monto) && monto > 0 && monto < 1e12)) return 'Escribe el monto en pesos, sin decimales.';
    const r = await api('movimiento_guardar', { tipo: f.dataset.k, monto, detalle: d.detalle, fecha: d.fecha, con_iva: !!d.con_iva });
    if (r.error === 'red') { C.caja(); return 'Se cortó la conexión. Mira si ya aparece en la lista antes de guardarlo otra vez.'; }
    if (!r.ok) return r.mensaje;
    S.mes = d.fecha.slice(0, 7); cierra(); pinta();
  },
  async conectar(d) {
    const r = await api('conectar', { apikey: d.apikey.trim(), ambiente: d.ambiente });
    if (!r.ok) return r.mensaje;
    await conectada(); avisa('Conectada: ' + r.data.razon_social);
  },
  async buscarDoc(d) { S.q = d.q.trim(); S.docs = null; V.documentos(); await cargaDocs(); },
  async negocio(d) {
    const r = await api('negocio_guardar', { nombre: d.nombre });
    if (!r.ok) return r.mensaje;
    S.yo.negocio = d.nombre.trim(); cierra(); pinta();
  },
  async persona(d, f) {
    const id = f.dataset.id || null;
    const r = await api('usuario_guardar', { id, email: d.email, rol: d.rol, clave: d.clave || null, ...(id && { activo: !!d.activo }) });
    if (!r.ok) return r.mensaje;
    cierra(); avisa('Guardado.'); C.equipo();
  },
  async libro(d) {
    const r = await api('libro', { mes: d.mes });
    if (!r.ok) return r.mensaje;
    if (!r.data.length) return 'No hay documentos en ese mes.';
    // Punto y coma y BOM: así lo abre directo Excel en español. El apóstrofo evita que un nombre se lea como fórmula.
    const c = v => '"' + String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"', s = x => x.tipo_dte === 61 ? -1 : 1;
    const l = [['Fecha', 'Tipo', 'Código SII', 'Folio', 'RUT', 'Cliente', 'Neto', 'Exento', 'IVA', 'Total', 'Pagado', 'Anulado'].map(c).join(';')]
      .concat(r.data.map(x => [c(x.fecha), c(TIPO[x.tipo_dte]), x.tipo_dte, x.folio ?? '', c(x.rut), c(x.cliente || 'Consumidor final'), x.neto * s(x), x.exento * s(x), x.iva * s(x), x.total * s(x), c(x.pagado ? 'Sí' : 'No'), c(x.anulado ? 'Sí' : 'No')].join(';')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + l.join('\r\n')], { type: 'text/csv' })); a.download = `ventas-${S.yo.ambiente === 'desarrollo' ? 'prueba-' : ''}${d.mes}.csv`; a.click();
    cierra();
  },
  async clave(d) {
    const r = await api('clave_cambiar', { actual: d.actual, nueva: d.nueva });
    if (!r.ok) return r.mensaje;
    cierra(); avisa('Clave cambiada.');
  }
};

// ---------- Eventos ----------
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a](b.dataset, b); });
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, falla = $('.falla', f) || {};   // el buscador no lleva mensaje de error
  ocupa($('.btn', f), async () => { falla.textContent = ''; const m = await F[f.dataset.f](Object.fromEntries(new FormData(f)), f); if (m) falla.textContent = m; });
});
document.addEventListener('input', e => {
  const i = e.target;
  if (i.dataset.buscar) busca(i);
  if (i.name === 'precio' || i.name === 'monto') {   // miles mientras escribe, solo con el cursor al final
    if (i.selectionStart === i.value.length && /^[\d.]+$/.test(i.value)) i.value = miles(i.value.replace(/\./g, '') || 0);
  }
  if (i.id === 'monto') { const n = Number(i.value.replace(/\D/g, '')); ponMonto(n <= MAX_MONTO ? n : S.borrador.monto); }
  if (i.id === 'detalle') { S.borrador.detalle = i.value; guardaBorrador(); }
  if (i.id === 'iva') { S.borrador.iva = i.value; guardaBorrador(); pintaMonto(); }
  if (i.id === 'vence' && i.value) { S.borrador.vence = i.value; guardaBorrador(); }
});
document.addEventListener('change', async e => {
  const i = e.target, f = i.form;
  if (i.name !== 'rut' || i.readOnly || !f) return;
  const r = rut(i.value), nota = $('#rut-nota');
  if (!r) { nota.textContent = i.value ? 'Ese RUT no es válido.' : ''; return; }
  i.value = rutTxt(r);
  if (!S.yo.conectado) return;
  nota.textContent = 'Buscando sus datos…';
  const x = await api('buscar_rut', { rut: r });
  if (!f.isConnected || rut(i.value) !== r) return;
  nota.textContent = x.ok ? 'Datos completados. Revísalos.' : x.error === 'red' ? 'Sin conexión para buscar sus datos. Complétalos a mano.' : x.mensaje;
  if (x.ok) for (const k of ['razon_social', 'giro', 'direccion', 'comuna']) if (!f.elements[k].value && x.data[k]) f.elements[k].value = x.data[k];
});
window.addEventListener('hashchange', () => { cierra(); if (vista() !== 'emitir') S.hecho = null; pinta(); window.scrollTo(0, 0); });
window.addEventListener('online', () => { if (S.token && !S.yo) entra(); else if (S.envio && S.envio.incierto) envia(); });

async function conectada() { const y = await pide('yo'); if (y) S.yo = y; S.docs = S.ultimos = S.resumen = null; cierra(); pinta(); }
// Al volver a la app puede haber cambiado el mes o el plan.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !S.yo || S.yo.limite == null) return;
  const s = S, r = await api('yo'); if (S === s && r.ok) { S.yo = r.data; pintaBanda(); }
});
// Vuelta desde Mercado Pago. Volver no prueba el pago: lo confirma la base consultándole a Mercado Pago.
async function confirmaPago(id) {
  const ayuda = html`<a class="btn claro" href="${AYUDA}?text=${encodeURIComponent('Hola, pagué Autix Nota Pro y necesito ayuda')}" target="_blank" rel="noopener">Escribir por WhatsApp</a>`;
  abre('Confirmando tu pago…', html`<p>Mercado Pago tarda unos segundos en avisarnos.</p>`);
  for (let i = 0; i < 12; i++) {
    const r = await compra('estado', { id });
    if (r.estado === 'pagada') {
      if (S.yo) { const y = await pide('yo'); if (y) S.yo = y; pintaBanda(); }
      return abre('Ya tienes Pro', html`<p>Emite todas las boletas y facturas que necesites.</p><button class="btn" data-a="cerrar">${S.token ? 'Seguir' : 'Entrar a mi cuenta'}</button>`);
    }
    if (r.estado === 'cancelada') return abre('El pago no se completó', html`<p>No se hizo ningún cobro. Puedes intentarlo de nuevo desde Más.</p><button class="btn" data-a="cerrar">Entendido</button>`);
    if (r.estado === 'duplicada') return abre('Pagaste dos veces', html`<p>Tu negocio ya tenía Pro. Escríbenos y anulamos una de las dos suscripciones.</p>${ayuda}`);
    if (!r.ok && r.error !== 'red') return abre('No encontramos ese pago', html`<p>Si te cobraron, escríbenos y lo revisamos.</p>${ayuda}`);
    await new Promise(s => setTimeout(s, 2000 + i * 700));
  }
  abre('Aún no vemos tu pago', html`<p>Si ya pagaste, Pro se activa solo en unos minutos. No pagues de nuevo.</p>${ayuda}`);
}
async function entra() {
  const s = S, r = await api('yo');
  if (S !== s) return;
  if (!r.ok) {
    if (r.error !== 'sesion') $('#app').innerHTML = html`<div class="espera"><img src="logo.png" alt="Autix" width="160" height="32"><p>${r.mensaje}</p><button class="btn" data-a="abrir">Reintentar</button></div>`;
    return;
  }
  S.yo = r.data; const b = lee(mio('borrador')); S.borrador = { ...vacio(), ...b, ...(b && b.lineas.length && { detallado: true }) }; S.envio = lee(mio('envio'));
  if (S.envio) { S.envio.incierto = true; if (vista() !== 'emitir') location.hash = 'emitir'; }
  pinta();
  if (S.envio) envia();
}
A.abrir = () => { pinta(); entra(); };
document.addEventListener('change', e => { if ('ver' in e.target.dataset) e.target.form.elements.clave.type = e.target.checked ? 'text' : 'password'; });
limpia(); pinta();
const pago = new URLSearchParams(location.search).get('pago');
if (pago) history.replaceState(null, '', location.pathname + location.hash);
(S.token ? entra() : Promise.resolve()).then(() => pago && confirmaPago(pago));
