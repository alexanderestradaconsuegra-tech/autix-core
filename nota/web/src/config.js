export const pesos = n => '$' + new Intl.NumberFormat('es-CL', { useGrouping: 'always' }).format(n);
const API = /^(localhost|127\.)/.test(location.hostname) ? '/webhook/autix-nota-compra' : 'https://n8n-n8n.fa2cjf.easypanel.host/webhook/autix-nota-compra';
// El precio escrito en la página se corrige con el de la base, por si cambia.
export async function montarPrecio() {
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"accion":"precio","datos":{}}', signal: AbortSignal.timeout(15000) }), { precio } = await r.json();
    if (precio > 0) document.querySelectorAll('[data-monto]').forEach(e => { e.textContent = pesos(precio); });
  } catch { /* queda el precio escrito */ }
}
