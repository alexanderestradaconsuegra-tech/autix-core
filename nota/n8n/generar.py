#!/usr/bin/env python3
"""Genera los tres workflows importables. Uso: python3 n8n/generar.py"""
import json, os, uuid
AQUI = os.path.dirname(os.path.abspath(__file__))
uid = lambda s: str(uuid.uuid5(uuid.NAMESPACE_URL, 'autix-nota/' + s))
CRED = {'postgres': {'id': 'REEMPLAZAR', 'name': 'Autix Nota DB'}}
CONFIG = "const CLAVE_MAESTRA = 'CAMBIAR'; // 32+ caracteres. La misma en los dos workflows. No cambiarla después.\n"

def nodo(wf, nombre, tipo, version, x, y, params, **extra):
    return {'id': uid(wf + nombre), 'name': nombre, 'type': 'n8n-nodes-base.' + tipo, 'typeVersion': version, 'position': [x, y], 'parameters': params, **extra}
def pg(wf, nombre, x, y, query, valores):
    return nodo(wf, nombre, 'postgres', 2.5, x, y, {'operation': 'executeQuery', 'query': query, 'options': {'queryReplacement': valores}}, credentials=CRED)
def si(wf, nombre, x, y, izq):
    return nodo(wf, nombre, 'if', 2.2, x, y, {'conditions': {'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'strict', 'version': 2},
        'conditions': [{'id': uid(wf + nombre + 'c'), 'leftValue': izq, 'rightValue': True, 'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}],
        'combinator': 'and'}, 'options': {}})
def llamada(wf, nombre, x, y, post, lote=False):
    cab = [{'name': 'apikey', 'value': '={{ $json.r.http.apikey }}'}]
    if post: cab.append({'name': 'Idempotency-Key', 'value': '={{ $json.r.http.idem }}'})
    p = {'method': 'POST' if post else 'GET', 'url': '={{ $json.r.http.url }}', 'sendHeaders': True, 'headerParameters': {'parameters': cab},
         'options': {'timeout': 45000, 'response': {'response': {'fullResponse': True, 'neverError': True, 'responseFormat': 'json'}}}}
    if post: p.update(sendBody=True, specifyBody='json', jsonBody='={{ JSON.stringify($json.r.http.body) }}')
    if lote: p['options']['batching'] = {'batch': {'batchSize': 2, 'batchInterval': 1000}}   # límite del proveedor: 3 por segundo
    return nodo(wf, nombre, 'httpRequest', 4.2, x, y, p, onError='continueRegularOutput')
def guardar(archivo, nombre, nodos, con):
    c = {}
    for a, salidas in con.items(): c[a] = {'main': [[{'node': b, 'type': 'main', 'index': 0} for b in s] for s in salidas]}
    # Por aquí pasan claves y API keys: no se guardan las ejecuciones correctas.
    d = {'name': nombre, 'nodes': nodos, 'connections': c, 'active': False, 'settings': {'executionOrder': 'v1', 'timezone': 'America/Santiago',
         'saveDataSuccessExecution': 'none', 'saveManualExecutions': False, 'saveExecutionProgress': False}}
    json.dump(d, open(os.path.join(AQUI, archivo), 'w'), ensure_ascii=False, indent=2)

RES = "SELECT nota.http_resultado($1::jsonb, $2::int, $3::jsonb) AS r"
val = lambda origen: "={{ [JSON.stringify($('" + origen + "').item.json.r.ctx), String($json.statusCode || 0), JSON.stringify($json.body || {})] }}"

w = 'api'
guardar('nota-1-api.json', 'Autix Nota - API', [
    nodo(w, 'Webhook', 'webhook', 2, 0, 0, {'httpMethod': 'POST', 'path': 'autix-nota', 'responseMode': 'responseNode', 'options': {'allowedOrigins': '*'}}, webhookId=uid('webhook')),
    nodo(w, 'Preparar', 'code', 2, 220, 0, {'jsCode': CONFIG + """const b = $input.first().json.body || {};
const texto = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const datos = b.datos && typeof b.datos === 'object' && !Array.isArray(b.datos) ? b.datos : {};
return [{ json: {
  accion: texto(b.accion, 40),
  token: texto(b.token, 128),
  datos: JSON.stringify(datos).replace(/\\\\u0000/g, ''),
  maestra: CLAVE_MAESTRA === 'CAMBIAR' ? '-' : CLAVE_MAESTRA,
} }];"""}),
    pg(w, 'Lógica', 440, 0, 'SELECT nota.api($1, $2, $3::jsonb, $4) AS r', '={{ [$json.accion, $json.token, $json.datos, $json.maestra] }}'),
    si(w, '¿Llama al proveedor?', 660, 0, '={{ !!$json.r.http }}'),
    si(w, '¿Es emisión?', 880, -120, "={{ $json.r.http.method === 'POST' }}"),
    llamada(w, 'Emitir en OpenFactura', 1100, -220, True), llamada(w, 'Consultar OpenFactura', 1100, -20, False),
    pg(w, 'Registrar resultado', 1320, -120, RES, val('Lógica')),
    nodo(w, 'Responder resultado', 'respondToWebhook', 1.1, 1540, -120, {'respondWith': 'json', 'responseBody': '={{ JSON.stringify($json.r) }}', 'options': {}}),
    nodo(w, 'Responder', 'respondToWebhook', 1.1, 880, 140, {'respondWith': 'json', 'responseBody': '={{ JSON.stringify($json.r.respuesta) }}', 'options': {}}),
], {'Webhook': [['Preparar']], 'Preparar': [['Lógica']], 'Lógica': [['¿Llama al proveedor?']], '¿Llama al proveedor?': [['¿Es emisión?'], ['Responder']],
    '¿Es emisión?': [['Emitir en OpenFactura'], ['Consultar OpenFactura']], 'Emitir en OpenFactura': [['Registrar resultado']],
    'Consultar OpenFactura': [['Registrar resultado']], 'Registrar resultado': [['Responder resultado']]})

w = 'cola'
guardar('nota-2-cola.json', 'Autix Nota - Cola (reintentos y estado SII)', [
    nodo(w, 'Cada 2 minutos', 'scheduleTrigger', 1.2, 0, 0, {'rule': {'interval': [{'field': 'minutes', 'minutesInterval': 2}]}}),
    nodo(w, 'Preparar', 'code', 2, 220, 0, {'jsCode': CONFIG + "if (CLAVE_MAESTRA === 'CAMBIAR') throw new Error('Falta configurar CLAVE_MAESTRA');\nreturn [{ json: { maestra: CLAVE_MAESTRA } }];"}),
    pg(w, 'Pendientes', 440, 0, 'SELECT r FROM nota.cola($1) AS r', '={{ [$json.maestra] }}'),
    si(w, '¿Hay trabajo?', 660, 0, '={{ !!($json.r && $json.r.http) }}'),
    si(w, '¿Es emisión?', 880, 0, "={{ $json.r.http.method === 'POST' }}"),
    llamada(w, 'Emitir en OpenFactura', 1100, -100, True, True), llamada(w, 'Consultar OpenFactura', 1100, 100, False, True),
    pg(w, 'Registrar resultado', 1320, 0, RES, val('Pendientes')),
], {'Cada 2 minutos': [['Preparar']], 'Preparar': [['Pendientes']], 'Pendientes': [['¿Hay trabajo?']], '¿Hay trabajo?': [['¿Es emisión?'], []],
    '¿Es emisión?': [['Emitir en OpenFactura'], ['Consultar OpenFactura']], 'Emitir en OpenFactura': [['Registrar resultado']], 'Consultar OpenFactura': [['Registrar resultado']]})

# Venta de la app. El token de Mercado Pago sale de la variable MP_ACCESS_TOKEN de n8n.
RESC = RES.replace('http_resultado', 'compra_resultado')
def mp(nombre, x, y, post):
    n = llamada(w, nombre, x, y, post)
    n['parameters']['headerParameters']['parameters'] = [{'name': 'Authorization', 'value': '=Bearer {{ $env.MP_ACCESS_TOKEN }}'}] + (
        [{'name': 'X-Idempotency-Key', 'value': '={{ $json.r.http.idem }}'}] if post else [])
    return n
w = 'compras'
guardar('nota-3-compras.json', 'Autix Nota - Compras', [
    nodo(w, 'Webhook', 'webhook', 2, 0, 0, {'httpMethod': 'POST', 'path': 'autix-nota-compra', 'responseMode': 'responseNode', 'options': {'allowedOrigins': '*'}}, webhookId=uid('webhook-compra')),
    nodo(w, 'Preparar', 'code', 2, 220, 0, {'jsCode': r"""const e = $input.first().json, b = e.body || {};
const o = String((e.headers || {}).origin || '');
const datos = b.datos && typeof b.datos === 'object' && !Array.isArray(b.datos) ? b.datos : {};
return [{ json: {
  accion: typeof b.accion === 'string' ? b.accion.slice(0, 40) : '',
  datos: JSON.stringify(datos).slice(0, 4000).replace(/\\u0000/g, ''),
  // Mercado Pago devuelve al comprador a esta dirección: solo sitios de Autix.
  origen: /^https:\/\/([a-z0-9-]+\.)*(autix\.pro|fa2cjf\.easypanel\.host)$/.test(o) ? o : '',
} }];"""}),
    pg(w, 'Lógica', 440, 0, "SELECT nota.compra($1, $2::jsonb, nullif($3, '')) AS r", '={{ [$json.accion, $json.datos, $json.origen] }}'),
    si(w, '¿Consulta a Mercado Pago?', 660, 0, '={{ !!$json.r.http }}'),
    si(w, '¿Es nueva?', 880, -120, "={{ $json.r.http.method === 'POST' }}"),
    mp('Crear suscripción', 1100, -220, True), mp('Ver suscripción', 1100, -20, False),
    pg(w, 'Registrar resultado', 1320, -120, RESC, val('Lógica')),
    nodo(w, 'Responder resultado', 'respondToWebhook', 1.1, 1540, -120, {'respondWith': 'json', 'responseBody': '={{ JSON.stringify($json.r) }}', 'options': {}}),
    nodo(w, 'Responder', 'respondToWebhook', 1.1, 880, 140, {'respondWith': 'json', 'responseBody': '={{ JSON.stringify($json.r.respuesta) }}', 'options': {}}),
    nodo(w, 'Cada 10 minutos', 'scheduleTrigger', 1.2, 0, 360, {'rule': {'interval': [{'field': 'minutes', 'minutesInterval': 10}]}}),
    pg(w, 'Por revisar', 220, 360, 'SELECT r FROM nota.compras_cola() AS r', ''),
    si(w, '¿Hay alguna?', 440, 360, '={{ !!($json.r && $json.r.http) }}'),
    mp('Revisar suscripción', 660, 340, False),
    pg(w, 'Registrar revisión', 880, 340, RESC, val('Por revisar')),
], {'Webhook': [['Preparar']], 'Preparar': [['Lógica']], 'Lógica': [['¿Consulta a Mercado Pago?']], '¿Consulta a Mercado Pago?': [['¿Es nueva?'], ['Responder']],
    '¿Es nueva?': [['Crear suscripción'], ['Ver suscripción']], 'Crear suscripción': [['Registrar resultado']], 'Ver suscripción': [['Registrar resultado']],
    'Registrar resultado': [['Responder resultado']], 'Cada 10 minutos': [['Por revisar']], 'Por revisar': [['¿Hay alguna?']], '¿Hay alguna?': [['Revisar suscripción'], []],
    'Revisar suscripción': [['Registrar revisión']]})
