export const API = import.meta.env.DEV || /^(localhost|127\.)/.test(location.hostname) ? '/webhook/autix-nota-compra' : 'https://n8n-n8n.fa2cjf.easypanel.host/webhook/autix-nota-compra';
export const APP = 'https://market-saas-nota-app.fa2cjf.easypanel.host';   // dirección de la app instalable
export const pesos = n => '$' + new Intl.NumberFormat('es-CL').format(n);
export async function pide(accion, datos = {}) {
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion, datos }), signal: AbortSignal.timeout(60000) });
    return await r.json();
  } catch { return { ok: false, error: 'red', mensaje: 'No hay conexión. Revisa tu internet e intenta de nuevo.' }; }
}
