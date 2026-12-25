#!/usr/bin/env python3
"""Pruebas contra PostgreSQL real y el sandbox de OpenFactura. Usa una base descartable.
   PGHOST=... PGPORT=... PGUSER=... PGDATABASE=... python3 test/probar.py            (simulado + sandbox)
   ... python3 test/probar.py --sin-red | --solo-red   (se pueden correr en paralelo)"""
import json, os, subprocess, sys, urllib.request, urllib.error, uuid, base64
from concurrent.futures import ThreadPoolExecutor
MAESTRA = 'm' * 40
KEY = '928e15a2d14d4a6292345f04960f4bd3'   # key pública del sandbox, publicada en docsapi-openfactura.haulmer.com
RED = '--sin-red' not in sys.argv
LOCAL = '--solo-red' not in sys.argv
n_ok = n_mal = 0

def sql(q, **v):
    a = ['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1'] + [x for k, w in v.items() for x in ('-v', f'{k}={w}')]
    r = subprocess.run(a, input=q, capture_output=True, text=True)
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()

def http(h):
    q = urllib.request.Request(h['url'], method=h['method'], headers={'apikey': h['apikey'], 'Content-Type': 'application/json'},
        data=json.dumps(h['body']).encode() if h.get('body') else None)
    if h.get('idem'): q.add_header('Idempotency-Key', h['idem'])
    try:
        with urllib.request.urlopen(q, timeout=60) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        b = e.read()
        try: return e.code, json.loads(b)
        except ValueError: return e.code, None

def resultado(ctx, status, body):
    return json.loads(sql("select nota.http_resultado(:'c'::jsonb, :s, $cuerpo$" + json.dumps(body) + "$cuerpo$::jsonb)", c=json.dumps(ctx), s=status))

def api(accion, token='', simular=None, **d):
    r = json.loads(sql("select nota.api(:'a', :'t', :'d'::jsonb, :'m')", a=accion, t=token, d=json.dumps(d), m=MAESTRA))
    if 'respuesta' in r: return r['respuesta']
    st, b = simular(r) if simular else http(r['http'])
    return resultado(r['ctx'], st, b)

def ver(nombre, cond, extra=''):
    global n_ok, n_mal
    if cond: n_ok += 1
    else: n_mal += 1
    print('ok   ' if cond else 'FALLA', nombre, '' if cond else extra)

ORG = {'rut': '76795561-8', 'razonSocial': 'HAULMER CHILE SPA', 'direccion': 'A PRAT 545 DP 2', 'cdgSIISucur': '81303347',
       'glosaDescriptiva': 'PRODUCTOS Y SERVICIOS', 'comuna': 'Curicó', 'actividades': [{'giro': 'X', 'codigoActividadEconomica': '479100', 'actividadPrincipal': True}]}
folio = iter(range(1000, 9999))
emite = lambda r: (200, {'TOKEN': uuid.uuid4().hex, 'FOLIO': next(folio)})
cae = lambda r: (0, None)
def negocio(plan='pro', real=False):
    mail = f'{uuid.uuid4().hex[:8]}@ejemplo.cl'
    sql("select nota.crear_negocio('Prueba', :'e', 'clave-larga-123', :'p')", e=mail, p=plan)
    t = api('login', email=mail, clave='clave-larga-123')['token']
    r = api('conectar', t, None if real else (lambda r: (200, ORG)), apikey=KEY, ambiente='desarrollo')
    assert r['ok'], r
    return mail, t
def cliente(t, **k):
    return api('cliente_guardar', t, **{**dict(rut='76.430.498-5', razon_social='HOSTY SPA', giro='SERVICIOS DE INFORMATICA',
        direccion='ARTURO PRAT 527', comuna='Curicó'), **k})['data']['id']
def emitir(t, sim=emite, **k): return api('emitir', t, sim, **{'clave': uuid.uuid4().hex, **k})

if LOCAL:
    print('--- Acceso')
    mail, t = negocio()
    ver('sin sesión rechaza', api('resumen', 'x')['error'] == 'sesion')
    ver('clave incorrecta', api('login', email=mail, clave='no')['error'] == 'credenciales')
    for _ in range(4): api('login', email=mail, clave='no')
    ver('bloquea tras 5 fallos', api('login', email=mail, clave='clave-larga-123')['error'] == 'bloqueado')
    ver('correo inexistente responde igual', api('login', email='nadie@x.cl', clave='no')['error'] == 'credenciales')
    ver('la API key queda cifrada', KEY not in sql("select encode(apikey_cif,'escape') from nota.negocios where apikey_cif is not null"))
    ver('inyección SQL inofensiva', api('clientes', t, q="' or 1=1; drop table nota.clientes; --")['data'] == [])
    ver('dato mal formado no rompe', api('pagar', t, id='zzz')['error'] == 'formato')

    mail, t = negocio()
    otra = api('login', email=mail, clave='clave-larga-123')['token']
    ver('cambiar clave exige la actual', api('clave_cambiar', t, actual='no', nueva='otra-clave-456')['error'] == 'credenciales')
    ver('cambiar clave rechaza una corta', api('clave_cambiar', t, actual='clave-larga-123', nueva='corta')['error'] == 'clave')
    ver('cambiar clave', api('clave_cambiar', t, actual='clave-larga-123', nueva='otra-clave-456')['ok'])
    ver('cierra los otros equipos y no este', api('yo', otra).get('error') == 'sesion' and api('yo', t)['ok'])
    ver('la clave anterior deja de servir', api('login', email=mail, clave='clave-larga-123')['error'] == 'credenciales' and api('login', email=mail, clave='otra-clave-456')['ok'])

    print('--- Equipo, IVA de compras y paso a producción')
    mail, t = negocio(); vm = 'v' + mail
    ver('crea vendedor', api('usuario_guardar', t, email=vm, clave='vendedor-123', rol='vendedor')['ok'])
    ver('correo repetido', api('usuario_guardar', t, email=vm, clave='vendedor-123', rol='vendedor')['error'] == 'usuario')
    tv = api('login', email=vm, clave='vendedor-123')['token']; gente = api('usuarios', t)['data']
    idv = next(x['id'] for x in gente if x['email'] == vm); yo = next(x['id'] for x in gente if x['yo'])
    ver('vendedor sin permisos de admin', all(api(a, tv)['error'] == 'permiso' for a in ('usuarios', 'usuario_guardar', 'libro', 'negocio_guardar', 'conectar')))
    ver('no puede editarse a sí mismo', api('usuario_guardar', t, id=yo, rol='vendedor')['error'] == 'usuario')
    ver('otro negocio no lo edita', api('usuario_guardar', negocio()[1], id=idv, rol='admin')['error'] == 'usuario')
    ver('vendedor emite', emitir(tv, tipo='boleta', items=[{'nombre': 'X', 'precio': 1190}])['ok'])
    ver('desactivar corta la sesión', api('usuario_guardar', t, id=idv, rol='vendedor', activo=False)['ok'] and api('yo', tv)['error'] == 'sesion')
    api('movimiento_guardar', t, tipo='gasto', monto=11900, detalle='Compra', con_iva=True); api('movimiento_guardar', t, tipo='gasto', monto=5000, detalle='Taxi')
    x = api('resumen', t)['data']; ver('IVA de compras', (x['iva_credito'], x['salio'], x['entro']) == (1900, 16900, 1190), x)
    ver('busca por folio y por RUT', len(api('documentos', t, q=str(api('documentos', t)['data'][0]['folio']))['data']) == 1 and api('documentos', t, q='nadie')['data'] == [])
    ver('libro del mes', len(api('libro', t)['data']) == 1)
    api('conectar', t, lambda r: (200, ORG), apikey=KEY, ambiente='produccion')
    x = api('resumen', t)['data']; ver('la prueba no ensucia la caja real', (x['entro'], x['salio'], x['facturado']) == (0, 16900, 0) and len(api('movimientos', t)['data']) == 2 and api('documentos', t)['data'] == [], x)

    print('--- Recientes y repetir')
    t = negocio()[1]; idc = api('cliente_guardar', t, rut='76430498-5', razon_social='Roble', giro='Ferretería', direccion='Uno 1', comuna='Maipú')['data']['id']
    ver('sin facturas no hay recientes', api('recientes', t)['data'] == [])
    a = emitir(t, tipo='factura', cliente_id=idc, condicion='credito', items=[{'nombre': 'Visita', 'precio': 9999, 'cantidad': 3}, {'nombre': 'Flete', 'precio': 1000, 'incluye_iva': False}])['documento']
    x = api('recientes', t)['data']; ver('cliente reciente', len(x) == 1 and x[0]['id'] == idc and x[0]['ultima'] == {'id': a['id'], 'total': a['total'], 'detalle': 'Visita'}, x)
    x = api('repetir', t, id=a['id'])['data']; ver('borrador completo', (x['tipo'], x['condicion'], x['cliente']['id'], len(x['lineas'])) == ('factura', 'credito', idc, 2), x)
    b = emitir(t, tipo=x['tipo'], cliente_id=idc, condicion=x['condicion'], items=x['lineas'])['documento']
    ver('repetida da el mismo total', b['total'] == a['total'] and b['folio'] != a['folio'], b)
    ver('otro negocio no la repite', api('repetir', negocio()[1], id=a['id'])['error'] == 'documento')

    print('--- Venta con Mercado Pago')
    J = json.dumps
    leer = lambda q, **v: json.loads(sql(q, **v))
    def compra(a, o='https://nota.autix.pro', **d): return leer("select nota.compra(:'a', :'d'::jsonb, nullif(:'o',''))", a=a, d=J(d), o=o)
    def result(r, s, b): return leer("select nota.compra_resultado(:'c'::jsonb, :s, :'b'::jsonb)", c=J(r['ctx']), s=s, b=J(b))
    pone = lambda n: leer("with x as (update nota.planes set precio_clp = :n where plan = 'pro' returning 1) select to_json(count(*)) from x", n=n)
    mail = f'mp{uuid.uuid4().hex[:8]}@ejemplo.cl'; tk = api('registrar', negocio='Taller Uno', email=mail, clave='clave-larga-1')['token']; dato = dict(token=tk)
    plan = lambda: (lambda y: (y['plan'], y['suscripcion'], y['limite']))(api('yo', tk)['data'])
    pone(0); ver('sin precio no vende', compra('comprar', **dato)['respuesta']['error'] == 'precio')
    pone(9990); ver('informa el precio', compra('precio')['respuesta']['precio'] == 9990)
    ver('sin sesión no compra', compra('comprar')['respuesta']['error'] == 'sesion' and compra('comprar', token='x')['respuesta']['error'] == 'sesion')
    ver('origen ajeno', compra('comprar', o='', **dato)['respuesta']['error'] == 'origen'); ver('correo malo', compra('comprar', email='x', **dato)['respuesta']['error'] == 'email')
    api('usuario_guardar', tk, email='v' + mail, clave='clave-larga-2', rol='vendedor'); ver('un vendedor no compra', compra('comprar', token=api('login', email='v' + mail, clave='clave-larga-2')['token'])['respuesta']['error'] == 'permiso')
    r = compra('comprar', email='pago@ejemplo.cl', **dato); cid = r['ctx']['id']; q = r['http']['body']
    ver('solicitud a Mercado Pago', q['external_reference'] == cid and q['payer_email'] == 'pago@ejemplo.cl' and q['auto_recurring']['transaction_amount'] == 9990 and q['back_url'].endswith('/?pago=' + cid) and tk not in J(r), q)
    mid = 'pre' + uuid.uuid4().hex; ver('entrega el enlace', result(r, 201, {'id': mid, 'init_point': 'https://www.mercadopago.cl/x'})['url'] == 'https://www.mercadopago.cl/x')
    pago = {'id': mid, 'external_reference': cid, 'status': 'authorized', 'auto_recurring': {'transaction_amount': 9990, 'currency_id': 'CLP'}}
    e = compra('estado', id=cid); ver('consulta a Mercado Pago', e['http']['url'].endswith(mid))
    for caso, dif in {'pendiente': {'status': 'pending'}, 'monto menor': {'auto_recurring': {'transaction_amount': 100, 'currency_id': 'CLP'}}, 'otra moneda': {'auto_recurring': {'transaction_amount': 9990, 'currency_id': 'ARS'}}, 'otra compra': {'external_reference': 'x'}}.items():
        ver('no activa: ' + caso, result(e, 200, {**pago, **dif})['estado'] == 'creada')
    ver('no activa: error de MP', result(e, 500, pago)['estado'] == 'creada' and plan() == ('gratis', None, 30))
    def otra():
        r = compra('comprar', **dato); m = 'pre' + uuid.uuid4().hex; result(r, 201, {'id': m, 'init_point': 'https://www.mercadopago.cl/x'})
        return compra('estado', id=r['ctx']['id']), {**pago, 'id': m, 'external_reference': r['ctx']['id']}
    e2, p2 = otra()
    ver('pago activa Pro', result(e, 200, pago)['estado'] == 'pagada' and plan() == ('pro', 'activa', None)); ver('repetir el aviso no duplica', result(e, 200, pago)['estado'] == 'pagada')
    ver('segundo pago queda como duplicado', result(e2, 200, p2)['estado'] == 'duplicada'); ver('con Pro no vuelve a pagar', compra('comprar', **dato)['respuesta']['error'] == 'plan')
    result(e, 200, {**pago, 'status': 'cancelled', 'next_payment_date': '2099-01-01T00:00:00.000-04:00'}); ver('cancela: usa el mes pagado', plan()[0] == 'pro')
    result(e, 200, {**pago, 'status': 'cancelled', 'next_payment_date': '2020-01-01T00:00:00.000-04:00'}); ver('al vencer vuelve al plan gratis', plan() == ('gratis', 'vencida', 30))
    e3, p3 = otra(); result(e3, 200, p3); ver('renueva la misma cuenta', plan() == ('pro', 'activa', None))
    result(e, 200, {**pago, 'status': 'cancelled'}); ver('la suscripción vieja ya no la vence', plan()[0] == 'pro')
    leer("with x as (update nota.compras set revisado_at = now() - interval '13 hours' where id = :'i' returning 1) select to_json(count(*)) from x", i=e3['ctx']['id'])
    cola = lambda: leer("select coalesce(json_agg(x), '[]') from nota.compras_cola() x"); ver('revisa las vigentes', any(x['ctx']['id'] == e3['ctx']['id'] for x in cola()) and not any(x['ctx']['id'] == e3['ctx']['id'] for x in cola()))
    result(e3, 200, {**p3, 'status': 'paused'}); [compra('comprar', **dato) for _ in range(3)]
    ver('límite de intentos', compra('comprar', **dato)['respuesta']['error'] == 'limite'); pone(0)

    print('--- RUT')
    for x, e in [('76.430.498-5', '76430498-5'), ('66666666-6', '66666666-6'), ('76430498-4', ''), ('abc', '')]:
        ver(f'rut {x}', sql("select coalesce(nota.rut(:'r'),'')", r=x) == e)

    print('--- Montos')
    c = cliente(t)
    r = emitir(t, tipo='factura', cliente_id=c, items=[{'nombre': 'A', 'precio': 11900}])['documento']
    ver('factura con precio IVA incluido', (r['neto'], r['iva'], r['total'], r['tipo_dte']) == (10000, 1900, 11900, 33), r)
    r = emitir(t, tipo='factura', cliente_id=c, items=[{'nombre': 'A', 'precio': 1000, 'incluye_iva': False, 'cantidad': 3}, {'nombre': 'B', 'precio': 500, 'afecto': False}])['documento']
    ver('factura mixta afecto y exento', (r['neto'], r['exento'], r['iva'], r['total']) == (3000, 500, 570, 4070), r)
    r = emitir(t, tipo='factura', cliente_id=c, items=[{'nombre': 'B', 'precio': 500, 'afecto': False}])['documento']
    ver('solo exento pasa a factura exenta', r['tipo_dte'] == 34)
    r = emitir(t, tipo='boleta', items=[{'nombre': 'A', 'precio': 1000}])['documento']
    ver('boleta', (r['neto'], r['iva'], r['total'], r['tipo_dte'], r['pagado']) == (840, 160, 1000, 39, True), r)
    ver('factura sin cliente rechaza', emitir(t, tipo='factura', items=[{'nombre': 'A', 'precio': 1}])['error'] == 'cliente')
    ver('precio negativo rechaza', emitir(t, tipo='boleta', items=[{'nombre': 'A', 'precio': -5}])['error'] == 'items')

    print('--- Aislamiento entre negocios')
    _, t2 = negocio()
    ver('no usa clientes ajenos', emitir(t2, tipo='factura', cliente_id=c, items=[{'nombre': 'A', 'precio': 1}])['error'] == 'cliente')
    ver('no ve documentos ajenos', api('documentos', t2)['data'] == [])
    ver('no paga documentos ajenos', api('pagar', t2, id=r['id'])['error'] == 'documento')
    ver('no anula documentos ajenos', api('anular', t2, id=r['id'])['error'] == 'documento')

    print('--- Duplicados, caídas y cola')
    _, t = negocio(); c = cliente(t); IT = [{'nombre': 'A', 'precio': 11900}]
    r1 = emitir(t, clave='k1', tipo='factura', cliente_id=c, items=IT); r2 = emitir(t, clave='k1', tipo='factura', cliente_id=c, items=IT)
    ver('doble clic no duplica', r2.get('repetido') and r1['documento']['id'] == r2['documento']['id'])
    with ThreadPoolExecutor(8) as p: rs = list(p.map(lambda _: emitir(t, clave='k2', tipo='boleta', items=IT), range(8)))
    ver('8 envíos simultáneos, 1 documento', len({x['documento']['id'] for x in rs}) == 1, rs)
    r = emitir(t, cae, tipo='factura', cliente_id=c, condicion='credito', items=IT)
    i = r['documento']['id']
    ver('proveedor caído: queda pendiente', r['ok'] and r['documento']['estado'] == 'pendiente')
    def cola(): return [json.loads(x) for x in sql("select nota.cola(:'m')", m=MAESTRA).splitlines() if x]
    ver('respeta la espera', not [x for x in cola() if x['ctx']['id'] == i])
    sql("update nota.documentos set proximo_at = now() where id = :'i'", i=i)
    x = [x for x in cola() if x['ctx']['id'] == i][0]
    ver('reintenta con la misma Idempotency-Key', x['http']['idem'] == i)
    resultado(x['ctx'], 400, {'error': {'code': 'OF-06', 'message': 'ya emitido', 'details': [{'field': 'token', 'issue': 'tok9'}]}})
    x = [x for x in cola() if x['ctx']['id'] == i][0]
    ver('respuesta perdida: pide el folio', x['ctx']['que'] == 'folio' and x['http']['url'].endswith('/tok9/json'))
    resultado(x['ctx'], 200, {'json': {'Encabezado': {'IdDoc': {'Folio': '77'}}}})
    resultado({'que': 'estado', 'id': i}, 200, {'estado': 'Aceptado'})
    d = [d for d in api('documentos', t, por_cobrar=True)['data'] if d['id'] == i][0]
    ver('folio recuperado y aceptado', (d['folio'], d['estado']) == (77, 'aceptado'), d)
    r = emitir(t, cae, tipo='boleta', items=IT)['documento']['id']
    sql("update nota.documentos set primer_intento_at = now() - interval '23 hours 5 minutes' where id = :'i'", i=r)
    resultado({'que': 'emision', 'id': r}, 503, None)
    ver('tras 23 h pasa a revisar', sql("select estado from nota.documentos where id = :'i'", i=r) == 'revisar')
    r = emitir(t, lambda _: (400, {'error': {'code': 'OF-10', 'message': 'V', 'details': [{'field': 'IVA', 'issue': 'Monto erróneo'}]}}), tipo='boleta', items=IT)
    ver('error de validación explicado', not r['ok'] and 'IVA: Monto erróneo' in r['mensaje'], r)

    print('--- Caja')
    _, t = negocio(); c = cliente(t)
    f = emitir(t, tipo='factura', cliente_id=c, condicion='credito', items=IT)['documento']
    s = api('resumen', t)['data']; ver('crédito no entra a caja', (s['entro'], s['por_cobrar']) == (0, 11900), s)
    api('pagar', t, id=f['id']); ver('no se paga dos veces', api('pagar', t, id=f['id'])['error'] == 'documento')
    api('movimiento_guardar', t, tipo='gasto', monto=2000, detalle='Luz')
    s = api('resumen', t)['data']; ver('entró, salió, quedó', (s['entro'], s['salio'], s['quedo'], s['por_cobrar'], s['iva_debito']) == (11900, 2000, 9900, 0, 1900), s)
    a = api('anular', t, emite, id=f['id'])
    ver('anula con nota de crédito', a['documento']['tipo_dte'] == 61 and api('anular', t, emite, id=f['id']).get('repetido'))
    s = api('resumen', t)['data']; ver('la anulación descuadra todo a cero', (s['quedo'], s['facturado'], s['iva_debito']) == (-2000, 0, 0), s)
    _, t = negocio('gratis')
    with ThreadPoolExecutor(8) as p: rs = list(p.map(lambda _: emitir(t, tipo='boleta', items=IT), range(8)))
    ver('probando no gasta el cupo', all(x['ok'] for x in rs), rs)
    aprod = lambda t: sql("update nota.negocios set ambiente = 'produccion' where org_id = (select org_id from nota.usuarios u join nota.sesiones s on s.usuario_id = u.id where s.token_hash = digest(:'t','sha256'))", t=t)
    rut = lambda t, r: sql("update nota.negocios set rut = :'r' where org_id = (select org_id from nota.usuarios u join nota.sesiones s on s.usuario_id = u.id where s.token_hash = digest(:'t','sha256'))", t=t, r=r)
    R = uuid.uuid4().hex[:9]; aprod(t); rut(t, R)
    with ThreadPoolExecutor(8) as p: rs = list(p.map(lambda _: emitir(t, tipo='boleta', items=IT), range(8)))
    ver('plan gratis: 5 de 8 simultáneos', sum(x['ok'] for x in rs) == 5 and {x['error'] for x in rs if not x['ok']} == {'limite_plan'}, rs)
    y = api('yo', t)['data']; ver('informa el cupo', (y['usados'], y['limite'], y['gratis']) == (5, 5, 5), y)
    ver('anular no gasta cupo', api('anular', t, emite, id=next(x for x in rs if x['ok'])['documento']['id'])['ok'])
    _, t2 = negocio('gratis'); aprod(t2); rut(t2, R); ver('otra cuenta con el mismo RUT comparte cupo', emitir(t2, tipo='boleta', items=IT)['error'] == 'limite_plan')
    _, t2 = negocio('gratis'); aprod(t2); rut(t2, 'otro' + R); ver('otro RUT tiene el suyo', emitir(t2, tipo='boleta', items=IT)['ok'])

    print('--- Registro gratis')
    m = f'r{uuid.uuid4().hex[:8]}@ejemplo.cl'; reg = dict(negocio='Taller Uno', email=m.upper(), clave='clave-larga-1')
    for k, w in {'negocio': ' ', 'email': 'x', 'clave': 'corta'}.items(): ver('registro valida ' + k, api('registrar', **{**reg, k: w})['error'] == k)
    r = api('registrar', **reg); y = api('yo', r['token'])['data']; ver('crea la cuenta y entra', (y['plan'], y['rol'], y['email'], y['conectado'], y['limite']) == ('gratis', 'admin', m, False, 30), y)
    ver('repetir con la misma clave entra', api('registrar', **reg)['ok']); ver('correo ocupado', api('registrar', **{**reg, 'clave': 'otra-clave-1'})['error'] == 'existe')
    ver('no emite sin conectar ni probar', emitir(r['token'], tipo='boleta', items=IT)['error'] == 'sin_conexion')
    ver('empresa de ejemplo', api('probar', r['token'], lambda q: (200, ORG))['ok'] and emitir(r['token'], tipo='boleta', items=IT)['ok'] and api('yo', r['token'])['data']['ambiente'] == 'desarrollo')
    ver('probar no pisa una cuenta conectada', api('probar', r['token'])['error'] == 'conectado')

if RED:
    print('--- Sandbox OpenFactura (real)')
    _, t = negocio(real=True)
    b = api('buscar_rut', t, rut='76.430.498-5'); ver('autocompleta por RUT', b['ok'] and b['data']['razon_social'] == 'HOSTY SPA', b)
    c = api('cliente_guardar', t, **b['data'])['data']['id']
    M = [{'nombre': 'Servicio técnico', 'precio': 45990, 'cantidad': 2, 'descripcion': 'Mantención mensual'}, {'nombre': 'Capacitación', 'precio': 20000, 'afecto': False}]
    hechos = []
    for nom, k in {'factura contado': dict(tipo='factura', cliente_id=c, items=M), 'factura crédito': dict(tipo='factura', cliente_id=c, condicion='credito', items=M[:1]),
                   'factura exenta': dict(tipo='factura', cliente_id=c, items=M[1:]), 'boleta': dict(tipo='boleta', items=M),
                   'boleta con decimales': dict(tipo='boleta', items=[{'nombre': 'Queso kg', 'precio': 8990, 'cantidad': 0.355}]),
                   'boleta con cliente': dict(tipo='boleta', cliente_id=c, items=M[:1]), 'boleta exenta': dict(tipo='boleta', items=M[1:])}.items():
        r = emitir(t, None, **k); ver(f'{nom}: folio {r["documento"]["folio"]}', r['ok'] and r['documento']['folio'], r); hechos.append((nom, r))
    for nom, r in hechos:
        a = api('anular', t, id=r['documento']['id']); ver(f'nota de crédito de {nom}', a['ok'] and a['documento'].get('folio'), a)
    d = hechos[0][1]['documento']['id']
    for _ in range(4):   # el sandbox a veces responde 500 al generar el PDF
        p = api('pdf', t, id=d)
        if p['ok']: break
    pdf = base64.b64decode(p['data']['pdf']) if p['ok'] else b''
    ver('PDF', pdf[:4] == b'%PDF', p)
    if os.environ.get('PDF'): open(os.environ['PDF'], 'wb').write(pdf)
    h = json.loads(sql("select json_build_object('method','POST','url',nota.url_dte('desarrollo')||'/document','apikey',:'k','idem',id,'body',json_build_object('response',json_build_array('FOLIO'),'dte',dte)) from nota.documentos where id=:'i'", k=KEY, i=d))
    st, b = http(h); ver('Idempotency-Key repetida devuelve OF-06 con token', st == 400 and b['error']['code'] == 'OF-06' and b['error']['details'][0]['field'] == 'token', (st, b))
print(f'\n{n_ok} ok, {n_mal} fallas'); sys.exit(bool(n_mal))
