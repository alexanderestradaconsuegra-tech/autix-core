#!/usr/bin/env python3
"""Sirve app/ en http://localhost:8099 con la base real y OpenFactura simulado. Reemplaza a n8n solo para desarrollo.
   PGHOST=... PGUSER=... PGDATABASE=... python3 test/servidor.py
   PUERTO cambia el 8099. Simular fallas: crear el archivo indicado en FALLA (por defecto /tmp/nota-falla) con: corte | caida | rechazo"""
import base64, itertools, json, os, subprocess, time, uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
MAESTRA = 'm' * 40
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app')
FALLA = os.environ.get('FALLA', '/tmp/nota-falla')
folio = itertools.count(1000)
ORG = {'rut': '76795561-8', 'razonSocial': 'COMERCIAL DE PRUEBA SPA', 'direccion': 'A PRAT 545', 'cdgSIISucur': '81303347', 'comuna': 'Curicó',
       'glosaDescriptiva': 'PRODUCTOS Y SERVICIOS', 'actividades': [{'giro': 'VENTA AL POR MENOR', 'codigoActividadEconomica': '479100', 'actividadPrincipal': True}]}
PDF = b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 300]>>endobj\ntrailer<</Root 1 0 R>>'

def sql(q, **v):
    r = subprocess.run(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1'] + [x for k, w in v.items() for x in ('-v', f'{k}={w}')], input=q, capture_output=True, text=True)
    if r.returncode: raise RuntimeError(r.stderr)
    return json.loads(r.stdout)

def falla():
    try:
        with open(FALLA) as f: return f.read().strip()
    except OSError: return ''

def proveedor(h, ctx):
    q = ctx['que']
    if q == 'conectar': return 200, ORG
    if q == 'rut': return 200, {**ORG, 'rut': h['url'].rsplit('/', 1)[1], 'razonSocial': 'FERRETERÍA EL ROBLE LTDA'}
    if q == 'pdf': return 200, {'folio': 1, 'pdf': base64.b64encode(PDF).decode()}
    if falla() == 'caida': return 0, None
    if falla() == 'rechazo': return 400, {'error': {'code': 'OF-08', 'message': 'Error de validación', 'details': [{'field': 'Receptor', 'issue': 'dato inválido'}]}}
    return 200, {'TOKEN': uuid.uuid4().hex, 'FOLIO': next(folio)}

# Mercado Pago simulado: la segunda consulta ya aparece pagada.
suscripciones = {}
def compra(b):
    r = sql("select nota.compra(:'a', :'d'::jsonb, 'https://nota.autix.pro')", a=b['accion'], d=json.dumps(b['datos']))
    if 'respuesta' in r: return r['respuesta']
    h = r['http']
    if h['method'] == 'POST':
        i = uuid.uuid4().hex; s = 201; suscripciones[i] = {**h['body'], 'id': i, 'vistas': 0}
        c = {**suscripciones[i], 'init_point': 'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=' + i}
    else:
        c = suscripciones.get(h['url'].rsplit('/', 1)[1]); s = 200 if c else 404
        if c: c['vistas'] += 1; c['status'] = 'authorized' if c['vistas'] > 1 else 'pending'
    return sql("select nota.compra_resultado(:'c'::jsonb, :s, :'b'::jsonb)", c=json.dumps(r['ctx']), s=s, b=json.dumps(c))

class Manejador(SimpleHTTPRequestHandler):
    def __init__(self, *a): super().__init__(*a, directory=APP)
    def log_message(self, *a): pass
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path.endswith('-compra'): return self.responde(compra(b))
        time.sleep(0.15)
        r = sql("select nota.api(:'a', :'t', :'d'::jsonb, :'m')", a=b['accion'], t=b['token'], d=json.dumps(b['datos']), m=MAESTRA)
        if 'respuesta' in r: r = r['respuesta']
        else:
            s, c = proveedor(r['http'], r['ctx'])
            r = sql("select nota.http_resultado(:'c'::jsonb, :s, :'b'::jsonb)", c=json.dumps(r['ctx']), s=s, b=json.dumps(c))
        if falla() == 'corte' and b['accion'] == 'emitir':   # se emitió, pero la respuesta nunca llega al celular
            self.connection.close(); return
        self.responde(r)
    def responde(self, r):
        x = json.dumps(r).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(x)))
        self.end_headers(); self.wfile.write(x)

if __name__ == '__main__': ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PUERTO', 8099))), Manejador).serve_forever()
