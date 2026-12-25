-- Autix Nota: lógica. n8n solo llama a nota.api, nota.http_resultado y nota.cola.
-- Una acción devuelve {respuesta} o {http, ctx}: en el segundo caso n8n hace la llamada
-- HTTP al proveedor y entrega el resultado a nota.http_resultado(ctx, status, body).

CREATE OR REPLACE FUNCTION nota.falla(p_codigo text, p_mensaje text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
  RAISE EXCEPTION '%', p_mensaje USING ERRCODE = 'NT001', DETAIL = p_codigo;
END $$;

CREATE OR REPLACE FUNCTION nota.hoy() RETURNS date LANGUAGE sql STABLE AS
$$ SELECT (now() AT TIME ZONE 'America/Santiago')::date $$;

CREATE OR REPLACE FUNCTION nota.txt(p jsonb, k text, largo int DEFAULT 200) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT nullif(btrim(left(btrim(p->>k), largo)), '') $$;

-- '76.430.498-5' -> '76430498-5'. NULL si el dígito verificador no calza.
CREATE OR REPLACE FUNCTION nota.rut(p text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE r text := upper(regexp_replace(coalesce(p,''), '[^0-9kK]', '', 'g')); n text; s int := 0; f int := 2; d int;
BEGIN
  IF r !~ '^[0-9]{6,8}[0-9K]$' THEN RETURN NULL; END IF;
  n := ltrim(left(r, -1), '0');
  FOR i IN REVERSE length(n)..1 LOOP
    s := s + substr(n, i, 1)::int * f;
    f := CASE f WHEN 7 THEN 2 ELSE f + 1 END;
  END LOOP;
  d := 11 - s % 11;
  IF right(r, 1) <> (CASE d WHEN 11 THEN '0' WHEN 10 THEN 'K' ELSE d::text END) THEN RETURN NULL; END IF;
  RETURN n || '-' || right(r, 1);
END $$;

-- Alta de un negocio con su primer usuario (la ejecuta Autix, no está expuesta por la API).
CREATE OR REPLACE FUNCTION nota.crear_negocio(p_nombre text, p_email text, p_clave text, p_plan text DEFAULT 'gratis')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE o uuid;
BEGIN
  IF length(p_clave) < 10 THEN RAISE EXCEPTION 'La clave debe tener al menos 10 caracteres'; END IF;
  INSERT INTO nota.negocios (nombre, plan) VALUES (p_nombre, p_plan) RETURNING org_id INTO o;
  INSERT INTO nota.usuarios (org_id, email, clave_hash) VALUES (o, lower(btrim(p_email)), crypt(p_clave, gen_salt('bf', 10)));
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION nota.login(p jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE u nota.usuarios; n nota.negocios; t text; ok boolean;
BEGIN
  SELECT * INTO u FROM nota.usuarios WHERE email = lower(btrim(p->>'email')) FOR UPDATE;
  -- Se calcula el hash aunque el correo no exista, para no revelar qué correos hay.
  ok := crypt(coalesce(left(p->>'clave', 72), ''), coalesce(u.clave_hash, gen_salt('bf', 10))) = u.clave_hash;
  IF u.bloqueado_hasta > now() THEN
    RETURN json_build_object('ok', false, 'error', 'bloqueado', 'mensaje', 'Demasiados intentos. Prueba de nuevo en 15 minutos.');
  END IF;
  IF ok IS NOT TRUE THEN
    UPDATE nota.usuarios SET fallos = CASE WHEN fallos >= 4 THEN 0 ELSE fallos + 1 END,
      bloqueado_hasta = CASE WHEN fallos >= 4 THEN now() + interval '15 minutes' END WHERE id = u.id;
    RETURN json_build_object('ok', false, 'error', 'credenciales', 'mensaje', 'Correo o clave incorrectos.');
  END IF;
  SELECT * INTO n FROM nota.negocios WHERE org_id = u.org_id;
  IF NOT (u.activo AND n.activo) THEN
    RETURN json_build_object('ok', false, 'error', 'inactivo', 'mensaje', 'La cuenta está desactivada.');
  END IF;
  t := encode(gen_random_bytes(32), 'hex');
  DELETE FROM nota.sesiones WHERE expira_at < now();
  INSERT INTO nota.sesiones VALUES (digest(t, 'sha256'), u.id, now() + interval '30 days');
  UPDATE nota.usuarios SET fallos = 0, bloqueado_hasta = NULL WHERE id = u.id;
  RETURN json_build_object('ok', true, 'token', t);
END $$;

-- Cuenta gratis desde la app: crea el negocio y deja la sesión abierta.
CREATE OR REPLACE FUNCTION nota.registrar(p jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE v text := lower(nota.txt(p, 'email', 120)); r json;
BEGIN
  IF nota.txt(p, 'negocio', 80) IS NULL THEN PERFORM nota.falla('negocio', 'Escribe el nombre del negocio.'); END IF;
  IF v IS NULL OR v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN PERFORM nota.falla('email', 'Revisa el correo.'); END IF;
  IF length(coalesce(p->>'clave', '')) NOT BETWEEN 10 AND 72 THEN PERFORM nota.falla('clave', 'La clave debe tener entre 10 y 72 caracteres.'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext('nota.registrar'));
  IF EXISTS (SELECT 1 FROM nota.usuarios WHERE email = v) THEN   -- ya la había creado: si la clave es la suya, entra
    r := nota.login(p);
    IF (r->>'ok')::boolean OR r->>'error' <> 'credenciales' THEN RETURN r; END IF;
    RETURN json_build_object('ok', false, 'error', 'existe', 'mensaje', 'Ese correo ya tiene una cuenta. Entra con tu clave.');
  END IF;
  IF (SELECT count(*) FROM nota.negocios WHERE creado_at > now() - interval '1 hour') >= 100 THEN
    PERFORM nota.falla('limite', 'Hay demasiados registros en este momento. Intenta en una hora.'); END IF;
  PERFORM nota.crear_negocio(nota.txt(p, 'negocio', 80), v, p->>'clave');
  RETURN nota.login(p);
END $$;

CREATE OR REPLACE FUNCTION nota.url_dte(p_ambiente text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE p_ambiente WHEN 'produccion' THEN 'https://api.haulmer.com' ELSE 'https://dev-api.haulmer.com' END || '/v2/dte' $$;

CREATE OR REPLACE FUNCTION nota.apikey(n nota.negocios, p_maestra text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF n.apikey_cif IS NULL THEN PERFORM nota.falla('sin_conexion', 'Primero conecta tu cuenta de OpenFactura.'); END IF;
  RETURN pgp_sym_decrypt(n.apikey_cif, p_maestra);
END $$;

CREATE OR REPLACE FUNCTION nota.http_get(n nota.negocios, p_maestra text, p_ruta text, p_ctx jsonb) RETURNS json LANGUAGE sql AS $$
  SELECT json_build_object('http', json_build_object('method', 'GET', 'url', nota.url_dte(n.ambiente) || p_ruta,
    'apikey', nota.apikey(n, p_maestra), 'idem', ''), 'ctx', p_ctx) $$;

-- Toma un documento pendiente, cuenta el intento y arma la llamada de emisión.
CREATE OR REPLACE FUNCTION nota.enviar(p_id uuid, p_maestra text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE d nota.documentos; n nota.negocios;
BEGIN
  UPDATE nota.documentos SET intentos = intentos + 1, primer_intento_at = coalesce(primer_intento_at, now()),
    proximo_at = now() + make_interval(mins => least(2 * 2 ^ intentos, 60)::int)
  WHERE id = p_id AND estado = 'pendiente' RETURNING * INTO d;
  SELECT * INTO n FROM nota.negocios WHERE org_id = d.org_id;
  RETURN json_build_object(
    'http', json_build_object('method', 'POST', 'url', nota.url_dte(d.ambiente) || '/document',
      'apikey', nota.apikey(n, p_maestra), 'idem', d.id,
      'body', json_build_object('response', json_build_array('FOLIO'), 'dte', d.dte)),
    'ctx', json_build_object('que', 'emision', 'id', d.id));
END $$;

CREATE OR REPLACE FUNCTION nota.doc_json(d nota.documentos) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT json_build_object('id', d.id, 'tipo_dte', d.tipo_dte, 'folio', d.folio, 'estado', d.estado, 'fecha', d.fecha,
    'vence', d.vence, 'condicion', d.condicion, 'rut', d.receptor_rut, 'cliente', d.receptor_nombre,
    'neto', d.neto, 'exento', d.exento, 'iva', d.iva, 'total', d.total, 'pagado', d.pagado_at IS NOT NULL,
    'anulado', d.anulado_por IS NOT NULL, 'telefono', (SELECT c.telefono FROM nota.clientes c WHERE c.id = d.cliente_id), 'repetible', d.lineas IS NOT NULL, 'referencia_id', d.referencia_id, 'ambiente', d.ambiente, 'error', d.error) $$;

CREATE OR REPLACE FUNCTION nota.emisor_json(n nota.negocios, p_boleta boolean) RETURNS json LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_boleta THEN
    json_build_object('RUTEmisor', n.rut, 'RznSocEmisor', left(n.razon_social, 100), 'GiroEmisor', left(n.giro, 80),
      'CdgSIISucur', n.sucursal_sii, 'DirOrigen', left(n.direccion, 60), 'CmnaOrigen', left(n.comuna, 20))
  ELSE
    json_build_object('RUTEmisor', n.rut, 'RznSoc', left(n.razon_social, 100), 'GiroEmis', left(n.giro, 80),
      'Acteco', n.acteco, 'CdgSIISucur', n.sucursal_sii, 'DirOrigen', left(n.direccion, 60), 'CmnaOrigen', left(n.comuna, 20))
  END $$;

-- Boletas y facturas del mes. En producción se suma por RUT: abrir otra cuenta no da otro cupo gratis.
CREATE OR REPLACE FUNCTION nota.usados(n nota.negocios) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT count(*)::int FROM nota.documentos d WHERE d.estado <> 'error' AND d.tipo_dte <> 61 AND d.ambiente = n.ambiente
    AND d.fecha >= date_trunc('month', nota.hoy()) AND (d.org_id = n.org_id
      OR n.ambiente = 'produccion' AND d.org_id IN (SELECT org_id FROM nota.negocios WHERE rut = n.rut AND ambiente = 'produccion')) $$;

-- NULL = sin límite. Los documentos de prueba no gastan el cupo del plan: tienen un tope propio.
CREATE OR REPLACE FUNCTION nota.limite(n nota.negocios) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN docs_mes IS NOT NULL AND n.ambiente = 'desarrollo' THEN 30 ELSE docs_mes END FROM nota.planes WHERE plan = n.plan $$;

CREATE OR REPLACE FUNCTION nota.validar_cupo(n nota.negocios) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lim int := nota.limite(n);
BEGIN
  IF nota.usados(n) >= lim THEN PERFORM nota.falla('limite_plan', CASE WHEN n.ambiente = 'desarrollo'
    THEN format('Llegaste a los %s documentos de prueba de este mes. Conecta tu cuenta de OpenFactura para emitir de verdad.', lim)
    ELSE format('Ya usaste tus %s documentos gratis de este mes.', lim) END); END IF;
END $$;

-- datos: {clave, tipo:'factura'|'boleta', cliente_id?, condicion?, vence?, items:[{item_id | nombre, precio, cantidad, incluye_iva, afecto}]}
CREATE OR REPLACE FUNCTION nota.emitir(n nota.negocios, p_usuario uuid, p jsonb, p_maestra text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE
  bol boolean; c nota.clientes; i nota.items; it jsonb; k int := 0; cant numeric; pre numeric; prc numeric; monto bigint;
  con_iva boolean; af boolean; nom text; des text; det json[] := '{}'; lin jsonb := '[]'; s_af bigint := 0; s_ex bigint := 0;
  v_neto bigint; v_iva bigint; v_total bigint; tipo int; cond text; f_vence date; idoc json; rec json; tot json;
  d nota.documentos; v_clave text := nota.txt(p, 'clave', 80);
BEGIN
  IF v_clave IS NULL THEN PERFORM nota.falla('clave', 'Falta la clave de la operación.'); END IF;
  -- Bloquea el negocio: serializa cupo y claves repetidas.
  SELECT * INTO n FROM nota.negocios WHERE org_id = n.org_id FOR UPDATE;
  SELECT * INTO d FROM nota.documentos WHERE org_id = n.org_id AND clave = v_clave;
  IF FOUND THEN RETURN json_build_object('respuesta', json_build_object('ok', true, 'repetido', true, 'documento', nota.doc_json(d))); END IF;
  IF n.apikey_cif IS NULL THEN PERFORM nota.falla('sin_conexion', 'Primero conecta tu cuenta de OpenFactura.'); END IF;
  PERFORM nota.validar_cupo(n);

  IF p->>'tipo' IS NULL OR p->>'tipo' NOT IN ('factura','boleta') THEN PERFORM nota.falla('tipo', 'Elige factura o boleta.'); END IF;
  bol := p->>'tipo' = 'boleta';
  cond := CASE WHEN bol THEN 'contado' ELSE coalesce(p->>'condicion', 'contado') END;
  IF cond NOT IN ('contado','credito') THEN PERFORM nota.falla('condicion', 'La condición debe ser contado o crédito.'); END IF;
  IF cond = 'credito' THEN
    f_vence := coalesce((p->>'vence')::date, nota.hoy() + 30);
    IF f_vence < nota.hoy() THEN PERFORM nota.falla('vence', 'El vencimiento no puede ser anterior a hoy.'); END IF;
  END IF;

  IF p->>'cliente_id' IS NOT NULL THEN
    SELECT * INTO c FROM nota.clientes WHERE org_id = n.org_id AND id = (p->>'cliente_id')::uuid AND activo;
    IF NOT FOUND THEN PERFORM nota.falla('cliente', 'No encontramos ese cliente.'); END IF;
  END IF;
  IF NOT bol AND (c.id IS NULL OR c.giro IS NULL OR c.direccion IS NULL OR c.comuna IS NULL) THEN
    PERFORM nota.falla('cliente', 'La factura necesita un cliente con giro, dirección y comuna.');
  END IF;

  IF jsonb_typeof(p->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'items') NOT BETWEEN 1 AND 60 THEN
    PERFORM nota.falla('items', 'Agrega entre 1 y 60 productos o servicios.');
  END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(p->'items') LOOP
    k := k + 1; i := NULL;
    IF it->>'item_id' IS NOT NULL THEN
      SELECT * INTO i FROM nota.items WHERE org_id = n.org_id AND id = (it->>'item_id')::uuid AND activo;
      IF NOT FOUND THEN PERFORM nota.falla('items', format('El producto de la línea %s no existe.', k)); END IF;
    END IF;
    nom := coalesce(nota.txt(it, 'nombre', 80), left(i.nombre, 80));
    des := coalesce(nota.txt(it, 'descripcion', 1000), i.descripcion);
    cant := round(coalesce((it->>'cantidad')::numeric, 1), 6);
    pre := coalesce((it->>'precio')::numeric, i.precio);
    con_iva := coalesce((it->>'incluye_iva')::boolean, i.incluye_iva, true);
    af := coalesce((it->>'afecto')::boolean, i.afecto, true);
    IF nom IS NULL OR pre IS NULL OR NOT (pre > 0 AND pre < 1e10) OR NOT (cant > 0 AND cant < 1e6) THEN
      PERFORM nota.falla('items', format('Revisa nombre, precio y cantidad de la línea %s.', k));
    END IF;
    -- La factura detalla precios netos; la boleta, precios con IVA.
    prc := CASE WHEN NOT af THEN round(pre, 6)
                WHEN bol THEN CASE WHEN con_iva THEN round(pre, 6) ELSE round(pre * 1.19) END
                ELSE CASE WHEN con_iva THEN round(pre / 1.19, 6) ELSE round(pre, 6) END END;
    monto := round(cant * prc);
    IF monto < 1 THEN PERFORM nota.falla('items', format('El monto de la línea %s es cero.', k)); END IF;
    lin := lin || jsonb_build_object('nombre', nom, 'precio', pre, 'cantidad', cant, 'incluye_iva', con_iva, 'afecto', af);
    IF af THEN s_af := s_af + monto; ELSE s_ex := s_ex + monto; END IF;
    det := det || json_strip_nulls(json_build_object('NroLinDet', k, 'IndExe', CASE WHEN NOT af THEN 1 END, 'NmbItem', nom,
      'DscItem', des, 'QtyItem', trim_scale(cant), 'PrcItem', trim_scale(prc), 'MontoItem', monto));
  END LOOP;

  IF bol THEN
    v_total := s_af + s_ex; v_neto := round(s_af / 1.19); v_iva := s_af - v_neto; tipo := CASE WHEN s_af > 0 THEN 39 ELSE 41 END;
  ELSE
    v_neto := s_af; v_iva := round(s_af * 0.19); v_total := v_neto + v_iva + s_ex; tipo := CASE WHEN s_af > 0 THEN 33 ELSE 34 END;
  END IF;

  idoc := CASE WHEN bol THEN json_build_object('TipoDTE', tipo, 'Folio', 0, 'FchEmis', nota.hoy(), 'IndServicio', 3)
    ELSE json_strip_nulls(json_build_object('TipoDTE', tipo, 'Folio', 0, 'FchEmis', nota.hoy(), 'TpoTranVenta', 1,
      'FmaPago', CASE cond WHEN 'contado' THEN 1 ELSE 2 END, 'FchVenc', f_vence)) END;
  rec := CASE WHEN bol THEN json_strip_nulls(json_build_object('RUTRecep', coalesce(c.rut, '66666666-6'), 'RznSocRecep', left(c.razon_social, 100)))
    ELSE json_strip_nulls(json_build_object('RUTRecep', c.rut, 'RznSocRecep', left(c.razon_social, 100), 'GiroRecep', left(c.giro, 40),
      'Contacto', left(c.telefono, 80), 'DirRecep', left(c.direccion, 70), 'CmnaRecep', left(c.comuna, 20))) END;
  tot := json_strip_nulls(json_build_object('MntNeto', CASE WHEN s_af > 0 THEN v_neto END, 'MntExe', CASE WHEN s_ex > 0 THEN s_ex END,
    'TasaIVA', CASE WHEN s_af > 0 AND NOT bol THEN '19' END, 'IVA', CASE WHEN s_af > 0 THEN v_iva END, 'MntTotal', v_total));

  INSERT INTO nota.documentos (org_id, clave, tipo_dte, ambiente, cliente_id, receptor_rut, receptor_nombre, fecha, vence, condicion,
    neto, exento, iva, total, creado_por, lineas, dte)
  VALUES (n.org_id, v_clave, tipo, n.ambiente, c.id, coalesce(c.rut, '66666666-6'), c.razon_social, nota.hoy(), f_vence, cond,
    v_neto, s_ex, v_iva, v_total, p_usuario, lin,
    json_build_object('Encabezado', json_build_object('IdDoc', idoc, 'Emisor', nota.emisor_json(n, bol), 'Receptor', rec, 'Totales', tot),
      'Detalle', array_to_json(det)))
  RETURNING * INTO d;
  RETURN nota.enviar(d.id, p_maestra);
END $$;

-- Un documento tributario no se borra: se anula con una nota de crédito por el total.
CREATE OR REPLACE FUNCTION nota.anular(n nota.negocios, p_usuario uuid, p jsonb, p_maestra text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE o nota.documentos; c nota.clientes; d nota.documentos; det json[] := '{}'; txt text; rec json;
BEGIN
  SELECT * INTO o FROM nota.documentos WHERE org_id = n.org_id AND id = (p->>'id')::uuid FOR UPDATE;
  IF NOT FOUND OR o.tipo_dte = 61 OR o.folio IS NULL OR o.estado NOT IN ('emitido','aceptado','aceptado_reparo') THEN
    PERFORM nota.falla('documento', 'Ese documento no se puede anular.');
  END IF;
  SELECT * INTO d FROM nota.documentos WHERE referencia_id = o.id AND estado NOT IN ('error','rechazado');
  IF FOUND THEN RETURN json_build_object('respuesta', json_build_object('ok', true, 'repetido', true, 'documento', nota.doc_json(d))); END IF;
  SELECT * INTO c FROM nota.clientes WHERE id = o.cliente_id;
  txt := format('Anula %s N° %s', CASE WHEN o.tipo_dte IN (39,41) THEN 'boleta' ELSE 'factura' END, o.folio);
  IF o.neto > 0 THEN det := det || json_build_object('NroLinDet', 1, 'NmbItem', txt, 'QtyItem', 1, 'PrcItem', o.neto, 'MontoItem', o.neto); END IF;
  IF o.exento > 0 THEN det := det || json_build_object('NroLinDet', cardinality(det) + 1, 'IndExe', 1, 'NmbItem', txt || ' (exento)',
    'QtyItem', 1, 'PrcItem', o.exento, 'MontoItem', o.exento); END IF;
  rec := json_strip_nulls(json_build_object('RUTRecep', o.receptor_rut, 'RznSocRecep', left(coalesce(o.receptor_nombre, 'Consumidor final'), 100),
    'GiroRecep', left(coalesce(c.giro, 'Particular'), 40), 'DirRecep', left(coalesce(c.direccion, n.direccion), 70),
    'CmnaRecep', left(coalesce(c.comuna, n.comuna), 20)));
  INSERT INTO nota.documentos (org_id, clave, tipo_dte, ambiente, cliente_id, receptor_rut, receptor_nombre, fecha, condicion,
    neto, exento, iva, total, creado_por, referencia_id, dte)
  VALUES (n.org_id, 'anula-' || o.id || '-' || gen_random_uuid(), 61, o.ambiente, o.cliente_id, o.receptor_rut, o.receptor_nombre, nota.hoy(),
    'contado', o.neto, o.exento, o.iva, o.total, p_usuario, o.id,
    json_build_object('Encabezado', json_build_object(
        'IdDoc', json_build_object('TipoDTE', 61, 'Folio', 0, 'FchEmis', nota.hoy(), 'TpoTranVenta', 1, 'FmaPago', 1),
        'Emisor', nota.emisor_json(n, false), 'Receptor', rec,
        'Totales', json_strip_nulls(json_build_object('MntNeto', CASE WHEN o.neto > 0 THEN o.neto END, 'MntExe', CASE WHEN o.exento > 0 THEN o.exento END,
          'TasaIVA', CASE WHEN o.neto > 0 THEN '19' END, 'IVA', CASE WHEN o.neto > 0 THEN o.iva END, 'MntTotal', o.total))),
      'Detalle', array_to_json(det),
      'Referencia', json_build_array(json_build_object('NroLinRef', 1, 'TpoDocRef', o.tipo_dte::text, 'FolioRef', o.folio::text,
        'FchRef', o.fecha, 'CodRef', 1, 'RazonRef', left(coalesce(nota.txt(p, 'motivo'), 'Anula documento'), 90)))))
  RETURNING * INTO d;
  RETURN nota.enviar(d.id, p_maestra);
END $$;

CREATE OR REPLACE FUNCTION nota.resumen(p_org uuid, p_ambiente text, p_mes date) RETURNS json LANGUAGE sql STABLE AS $$
  WITH m AS (SELECT date_trunc('month', p_mes)::date a, (date_trunc('month', p_mes) + interval '1 month')::date b),
  d AS (SELECT *, CASE WHEN tipo_dte = 61 THEN -1 ELSE 1 END s FROM nota.documentos
        WHERE org_id = p_org AND ambiente = p_ambiente AND estado IN ('emitido','aceptado','aceptado_reparo')),
  -- Los movimientos de documentos de prueba no se mezclan con la caja real, ni al revés.
  v AS (SELECT x.* FROM nota.movimientos x LEFT JOIN nota.documentos y ON y.id = x.documento_id, m
        WHERE x.org_id = p_org AND x.fecha >= a AND x.fecha < b AND (y.id IS NULL OR y.ambiente = p_ambiente))
  SELECT json_build_object('mes', to_char((SELECT a FROM m), 'YYYY-MM'),
    'entro', (SELECT coalesce(sum(monto), 0) FROM v WHERE tipo = 'ingreso'),
    'salio', (SELECT coalesce(sum(monto), 0) FROM v WHERE tipo = 'gasto'),
    'quedo', (SELECT coalesce(sum(CASE tipo WHEN 'ingreso' THEN monto ELSE -monto END), 0) FROM v),
    'facturado', (SELECT coalesce(sum(total * s), 0) FROM d, m WHERE fecha >= a AND fecha < b),
    'iva_debito', (SELECT coalesce(sum(iva * s), 0) FROM d, m WHERE fecha >= a AND fecha < b),
    'iva_credito', (SELECT coalesce(sum(iva), 0) FROM v WHERE tipo = 'gasto'),
    'por_cobrar', (SELECT coalesce(sum(total), 0) FROM d WHERE tipo_dte <> 61 AND pagado_at IS NULL AND anulado_por IS NULL),
    'vencido', (SELECT coalesce(sum(total), 0) FROM d WHERE tipo_dte <> 61 AND pagado_at IS NULL AND anulado_por IS NULL AND vence < nota.hoy())) $$;

CREATE OR REPLACE FUNCTION nota.accion(p_accion text, p_token text, p jsonb, p_maestra text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE u nota.usuarios; n nota.negocios; c nota.clientes; i nota.items; d nota.documentos; r json; v text; lim int;
BEGIN
  IF p_accion = 'login' THEN RETURN json_build_object('respuesta', nota.login(p)); END IF;
  IF p_accion = 'registrar' THEN RETURN json_build_object('respuesta', nota.registrar(p)); END IF;

  -- El negocio sale de la sesión, nunca de lo que manda el navegador.
  SELECT us.* INTO u FROM nota.sesiones s JOIN nota.usuarios us ON us.id = s.usuario_id
    WHERE s.token_hash = digest(coalesce(p_token, ''), 'sha256') AND s.expira_at > now() AND us.activo;
  IF FOUND THEN SELECT * INTO n FROM nota.negocios WHERE org_id = u.org_id AND activo; END IF;
  IF n.org_id IS NULL THEN PERFORM nota.falla('sesion', 'Tu sesión expiró. Ingresa de nuevo.'); END IF;
  IF p_accion IN ('conectar','probar','anular','negocio_guardar','usuarios','usuario_guardar','libro') AND u.rol <> 'admin' THEN PERFORM nota.falla('permiso', 'Solo un administrador puede hacer esto.'); END IF;
  lim := least(greatest(coalesce((p->>'limite')::int, 50), 1), 200);

  CASE p_accion
  WHEN 'logout' THEN
    DELETE FROM nota.sesiones WHERE token_hash = digest(p_token, 'sha256');
    r := '{}';
  WHEN 'yo' THEN
    r := json_build_object('email', u.email, 'rol', u.rol, 'negocio', n.nombre, 'plan', n.plan, 'ambiente', n.ambiente,
      'conectado', n.apikey_cif IS NOT NULL, 'rut', n.rut, 'razon_social', n.razon_social, 'suscripcion', n.suscripcion,
      'usados', nota.usados(n), 'limite', nota.limite(n), 'gratis', (SELECT docs_mes FROM nota.planes WHERE plan = 'gratis'),
      'precio', (SELECT precio_clp FROM nota.planes WHERE plan = 'pro'));
  WHEN 'clave_cambiar' THEN
    IF crypt(left(coalesce(p->>'actual', ''), 72), u.clave_hash) <> u.clave_hash THEN PERFORM nota.falla('credenciales', 'La clave actual no es correcta.'); END IF;
    IF length(coalesce(p->>'nueva', '')) NOT BETWEEN 10 AND 72 THEN PERFORM nota.falla('clave', 'La clave nueva debe tener entre 10 y 72 caracteres.'); END IF;
    UPDATE nota.usuarios SET clave_hash = crypt(p->>'nueva', gen_salt('bf', 10)) WHERE id = u.id;
    DELETE FROM nota.sesiones WHERE usuario_id = u.id AND token_hash <> digest(p_token, 'sha256');  -- cierra los otros equipos
    r := '{}';
  WHEN 'conectar', 'probar' THEN
    IF p_accion = 'probar' THEN   -- empresa de ejemplo: la key pública del sandbox que Haulmer publica en su documentación
      IF n.apikey_cif IS NOT NULL THEN PERFORM nota.falla('conectado', 'El negocio ya tiene una cuenta conectada.'); END IF;
      p := '{"apikey":"928e15a2d14d4a6292345f04960f4bd3","ambiente":"desarrollo"}';
    END IF;
    v := nota.txt(p, 'apikey');
    IF v !~ '^[A-Za-z0-9_-]{20,128}$' OR v IS NULL THEN PERFORM nota.falla('apikey', 'La API key no tiene un formato válido.'); END IF;
    IF coalesce(p->>'ambiente', '') NOT IN ('desarrollo','produccion') THEN PERFORM nota.falla('ambiente', 'Ambiente inválido.'); END IF;
    RETURN json_build_object('http', json_build_object('method', 'GET', 'url', nota.url_dte(p->>'ambiente') || '/organization', 'apikey', v, 'idem', ''),
      'ctx', json_build_object('que', 'conectar', 'org', n.org_id, 'ambiente', p->>'ambiente',
        'cif', encode(pgp_sym_encrypt(v, p_maestra), 'base64')));
  WHEN 'buscar_rut' THEN
    v := nota.rut(p->>'rut');
    IF v IS NULL THEN PERFORM nota.falla('rut', 'El RUT no es válido.'); END IF;
    RETURN nota.http_get(n, p_maestra, '/taxpayer/' || v, jsonb_build_object('que', 'rut'));

  WHEN 'clientes' THEN
    SELECT coalesce(json_agg(x), '[]') INTO r FROM (SELECT id, rut, razon_social, giro, direccion, comuna, email, telefono FROM nota.clientes
      WHERE org_id = n.org_id AND activo AND (p->>'q' IS NULL OR strpos(lower(razon_social || ' ' || rut), lower(p->>'q')) > 0)
      ORDER BY razon_social LIMIT lim) x;
  WHEN 'cliente_guardar' THEN
    v := nota.rut(p->>'rut');
    IF v IS NULL THEN PERFORM nota.falla('rut', 'El RUT no es válido.'); END IF;
    IF nota.txt(p, 'razon_social') IS NULL THEN PERFORM nota.falla('razon_social', 'Falta el nombre o razón social.'); END IF;
    INSERT INTO nota.clientes (org_id, rut, razon_social, giro, direccion, comuna, email, telefono)
    VALUES (n.org_id, v, nota.txt(p,'razon_social'), nota.txt(p,'giro'), nota.txt(p,'direccion'), nota.txt(p,'comuna'), nota.txt(p,'email'), nota.txt(p,'telefono',30))
    ON CONFLICT (org_id, rut) DO UPDATE SET razon_social = EXCLUDED.razon_social, giro = EXCLUDED.giro, direccion = EXCLUDED.direccion,
      comuna = EXCLUDED.comuna, email = EXCLUDED.email, telefono = EXCLUDED.telefono, activo = true
    RETURNING * INTO c;
    r := json_build_object('id', c.id, 'rut', c.rut);
  WHEN 'cliente_borrar' THEN
    UPDATE nota.clientes SET activo = false WHERE org_id = n.org_id AND id = (p->>'id')::uuid; r := '{}';

  WHEN 'items' THEN
    SELECT coalesce(json_agg(x), '[]') INTO r FROM (SELECT id, nombre, descripcion, precio, incluye_iva, afecto FROM nota.items
      WHERE org_id = n.org_id AND activo AND (p->>'q' IS NULL OR strpos(lower(nombre), lower(p->>'q')) > 0) ORDER BY nombre LIMIT lim) x;
  WHEN 'item_guardar' THEN
    IF nota.txt(p, 'nombre', 80) IS NULL OR coalesce((p->>'precio')::numeric, 0) <= 0 THEN PERFORM nota.falla('item', 'Falta el nombre o el precio.'); END IF;
    IF p->>'id' IS NULL THEN
      INSERT INTO nota.items (org_id, nombre, descripcion, precio, incluye_iva, afecto) VALUES (n.org_id, nota.txt(p,'nombre',80), nota.txt(p,'descripcion',1000),
        (p->>'precio')::numeric, coalesce((p->>'incluye_iva')::boolean, true), coalesce((p->>'afecto')::boolean, true)) RETURNING * INTO i;
    ELSE
      UPDATE nota.items SET nombre = nota.txt(p,'nombre',80), descripcion = nota.txt(p,'descripcion',1000), precio = (p->>'precio')::numeric,
        incluye_iva = coalesce((p->>'incluye_iva')::boolean, incluye_iva), afecto = coalesce((p->>'afecto')::boolean, afecto)
      WHERE org_id = n.org_id AND id = (p->>'id')::uuid RETURNING * INTO i;
      IF NOT FOUND THEN PERFORM nota.falla('item', 'No encontramos ese producto.'); END IF;
    END IF;
    r := json_build_object('id', i.id);
  WHEN 'item_borrar' THEN
    UPDATE nota.items SET activo = false WHERE org_id = n.org_id AND id = (p->>'id')::uuid; r := '{}';

  WHEN 'emitir' THEN RETURN nota.emitir(n, u.id, p, p_maestra);
  WHEN 'anular' THEN RETURN nota.anular(n, u.id, p, p_maestra);
  WHEN 'documentos' THEN
    SELECT coalesce(json_agg(nota.doc_json(x.doc)), '[]') INTO r FROM (SELECT doc FROM nota.documentos doc WHERE org_id = n.org_id AND ambiente = n.ambiente
      AND (p->>'estado' IS NULL OR estado = p->>'estado')
      AND (nota.txt(p, 'q') IS NULL OR folio::text = nota.txt(p, 'q') OR strpos(lower(coalesce(receptor_nombre, '') || ' ' || receptor_rut), lower(nota.txt(p, 'q'))) > 0)
      AND (coalesce((p->>'por_cobrar')::boolean, false) = false OR (tipo_dte <> 61 AND pagado_at IS NULL AND anulado_por IS NULL AND estado IN ('emitido','aceptado','aceptado_reparo')))
      ORDER BY creado_at DESC LIMIT lim OFFSET greatest(coalesce((p->>'desde')::int, 0), 0)) x;
  WHEN 'recientes' THEN   -- últimos clientes facturados, con la factura que se puede repetir
    SELECT coalesce(json_agg(x), '[]') INTO r FROM (SELECT c1.id, c1.rut, c1.razon_social, c1.giro, c1.direccion, c1.comuna, c1.email, c1.telefono,
        CASE WHEN f.lineas IS NOT NULL THEN json_build_object('id', f.id, 'total', f.total, 'detalle', f.lineas->0->>'nombre') END AS ultima
      FROM (SELECT DISTINCT ON (cliente_id) * FROM nota.documentos WHERE org_id = n.org_id AND ambiente = n.ambiente AND tipo_dte IN (33,34)
        AND anulado_por IS NULL AND estado IN ('emitido','aceptado','aceptado_reparo') ORDER BY cliente_id, creado_at DESC) f
      JOIN nota.clientes c1 ON c1.id = f.cliente_id AND c1.activo ORDER BY f.creado_at DESC LIMIT 8) x;
  WHEN 'repetir' THEN   -- devuelve un borrador: no emite nada
    SELECT * INTO d FROM nota.documentos WHERE org_id = n.org_id AND id = (p->>'id')::uuid AND lineas IS NOT NULL;
    IF NOT FOUND THEN PERFORM nota.falla('documento', 'Ese documento no se puede repetir.'); END IF;
    SELECT json_build_object('tipo', CASE WHEN d.tipo_dte IN (39,41) THEN 'boleta' ELSE 'factura' END, 'condicion', d.condicion, 'lineas', d.lineas,
      'cliente', (SELECT row_to_json(x) FROM (SELECT id, rut, razon_social, giro, direccion, comuna, email, telefono FROM nota.clientes
        WHERE org_id = n.org_id AND id = d.cliente_id AND activo) x)) INTO r;
  WHEN 'pdf' THEN
    SELECT * INTO d FROM nota.documentos WHERE org_id = n.org_id AND id = (p->>'id')::uuid AND ambiente = n.ambiente AND token_dte IS NOT NULL;
    IF NOT FOUND THEN PERFORM nota.falla('documento', 'Ese documento todavía no tiene PDF.'); END IF;
    RETURN nota.http_get(n, p_maestra, '/document/' || d.token_dte || '/pdf', jsonb_build_object('que', 'pdf'));
  WHEN 'pagar' THEN
    UPDATE nota.documentos SET pagado_at = now() WHERE org_id = n.org_id AND id = (p->>'id')::uuid AND tipo_dte <> 61 AND pagado_at IS NULL
      AND anulado_por IS NULL AND estado IN ('emitido','aceptado','aceptado_reparo') RETURNING * INTO d;
    IF NOT FOUND THEN PERFORM nota.falla('documento', 'Ese documento no está por cobrar.'); END IF;
    PERFORM nota.mover_caja(d);
    r := nota.doc_json(d);

  WHEN 'movimiento_guardar' THEN
    IF coalesce(p->>'tipo','') NOT IN ('ingreso','gasto') OR nota.txt(p,'detalle') IS NULL OR coalesce((p->>'monto')::bigint, 0) <= 0 THEN
      PERFORM nota.falla('movimiento', 'Revisa el tipo, el detalle y el monto.');
    END IF;
    INSERT INTO nota.movimientos (org_id, tipo, iva, monto, fecha, detalle, categoria) VALUES (n.org_id, p->>'tipo',
      -- Con factura de compra, el monto incluye el IVA que se descuenta del IVA de las ventas.
      CASE WHEN p->>'tipo' = 'gasto' AND coalesce((p->>'con_iva')::boolean, false) THEN (p->>'monto')::bigint - round((p->>'monto')::bigint / 1.19) ELSE 0 END, (p->>'monto')::bigint,
      coalesce((p->>'fecha')::date, nota.hoy()), nota.txt(p,'detalle'), nota.txt(p,'categoria',60)) RETURNING json_build_object('id', id) INTO r;
  WHEN 'movimiento_borrar' THEN   -- los que nacen de un documento no se borran a mano
    DELETE FROM nota.movimientos WHERE org_id = n.org_id AND id = (p->>'id')::uuid AND documento_id IS NULL; r := '{}';
  WHEN 'movimientos' THEN
    SELECT coalesce(json_agg(x), '[]') INTO r FROM (SELECT id, tipo, monto, iva, fecha, detalle, categoria, documento_id FROM nota.movimientos v
      WHERE org_id = n.org_id AND (documento_id IS NULL OR EXISTS (SELECT 1 FROM nota.documentos y WHERE y.id = v.documento_id AND y.ambiente = n.ambiente)) AND date_trunc('month', fecha) = date_trunc('month', coalesce((p->>'mes' || '-01')::date, nota.hoy()))
      ORDER BY fecha DESC, creado_at DESC LIMIT lim) x;
  WHEN 'resumen' THEN
    r := nota.resumen(n.org_id, n.ambiente, coalesce((p->>'mes' || '-01')::date, nota.hoy()));
  WHEN 'libro' THEN   -- ventas del mes para el contador
    SELECT coalesce(json_agg(nota.doc_json(x.doc)), '[]') INTO r FROM (SELECT doc FROM nota.documentos doc WHERE org_id = n.org_id AND ambiente = n.ambiente
      AND estado IN ('emitido','aceptado','aceptado_reparo') AND date_trunc('month', fecha) = date_trunc('month', coalesce((p->>'mes' || '-01')::date, nota.hoy()))
      ORDER BY fecha, tipo_dte, folio) x;

  WHEN 'negocio_guardar' THEN
    IF nota.txt(p, 'nombre', 80) IS NULL THEN PERFORM nota.falla('negocio', 'Falta el nombre del negocio.'); END IF;
    UPDATE nota.negocios SET nombre = nota.txt(p, 'nombre', 80) WHERE org_id = n.org_id; r := '{}';
  WHEN 'usuarios' THEN
    SELECT json_agg(x) INTO r FROM (SELECT id, email, rol, activo, id = u.id AS yo FROM nota.usuarios WHERE org_id = n.org_id ORDER BY email) x;
  WHEN 'usuario_guardar' THEN
    IF coalesce(p->>'rol', '') NOT IN ('admin','vendedor') THEN PERFORM nota.falla('usuario', 'Elige administrador o vendedor.'); END IF;
    IF (p->>'id' IS NULL OR p->>'clave' IS NOT NULL) AND length(coalesce(p->>'clave', '')) NOT BETWEEN 10 AND 72 THEN
      PERFORM nota.falla('usuario', 'La clave debe tener entre 10 y 72 caracteres.');
    END IF;
    IF p->>'id' IS NULL THEN
      v := lower(nota.txt(p, 'email'));
      IF v IS NULL OR v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN PERFORM nota.falla('usuario', 'Revisa el correo.'); END IF;
      INSERT INTO nota.usuarios (org_id, email, clave_hash, rol) VALUES (n.org_id, v, crypt(p->>'clave', gen_salt('bf', 10)), p->>'rol')
        ON CONFLICT (email) DO NOTHING RETURNING json_build_object('id', id) INTO r;
      IF r IS NULL THEN PERFORM nota.falla('usuario', 'Ese correo ya tiene una cuenta.'); END IF;
    ELSE
      -- Nadie se quita el acceso a sí mismo: el negocio siempre conserva un administrador.
      IF (p->>'id')::uuid = u.id THEN PERFORM nota.falla('usuario', 'Tu propia cuenta no se edita aquí.'); END IF;
      UPDATE nota.usuarios SET rol = p->>'rol', activo = coalesce((p->>'activo')::boolean, activo), fallos = 0, bloqueado_hasta = NULL,
        clave_hash = CASE WHEN p->>'clave' IS NULL THEN clave_hash ELSE crypt(p->>'clave', gen_salt('bf', 10)) END
        WHERE org_id = n.org_id AND id = (p->>'id')::uuid RETURNING json_build_object('id', id) INTO r;
      IF r IS NULL THEN PERFORM nota.falla('usuario', 'No encontramos a esa persona.'); END IF;
      DELETE FROM nota.sesiones WHERE usuario_id = (p->>'id')::uuid;
    END IF;
  ELSE PERFORM nota.falla('accion', 'Acción desconocida.');
  END CASE;
  RETURN json_build_object('respuesta', json_build_object('ok', true, 'data', r));
END $$;

CREATE OR REPLACE FUNCTION nota.mover_caja(d nota.documentos) RETURNS void LANGUAGE sql AS $$
  INSERT INTO nota.movimientos (org_id, tipo, monto, fecha, detalle, categoria, documento_id)
  VALUES (d.org_id, CASE WHEN d.tipo_dte = 61 THEN 'gasto' ELSE 'ingreso' END, d.total, nota.hoy(),
    CASE d.tipo_dte WHEN 61 THEN 'Devolución, nota de crédito' WHEN 39 THEN 'Boleta' WHEN 41 THEN 'Boleta exenta' WHEN 34 THEN 'Factura exenta' ELSE 'Factura' END
      || coalesce(' N° ' || d.folio, '') || coalesce(' · ' || d.receptor_nombre, ''), 'Ventas', d.id)
  ON CONFLICT (documento_id) DO NOTHING $$;

-- Entrada única. Nunca lanza errores hacia n8n.
CREATE OR REPLACE FUNCTION nota.api(p_accion text, p_token text, p_datos jsonb, p_maestra text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE cod text;
BEGIN
  IF length(coalesce(p_maestra, '')) < 32 THEN
    RETURN '{"respuesta":{"ok":false,"error":"config","mensaje":"Falta configurar la clave maestra en n8n (32+ caracteres)."}}';
  END IF;
  RETURN nota.accion(p_accion, p_token, coalesce(p_datos, '{}'), p_maestra);
EXCEPTION
  WHEN SQLSTATE 'NT001' THEN
    GET STACKED DIAGNOSTICS cod = PG_EXCEPTION_DETAIL;
    RETURN json_build_object('respuesta', json_build_object('ok', false, 'error', cod, 'mensaje', SQLERRM));
  WHEN data_exception THEN
    RETURN '{"respuesta":{"ok":false,"error":"formato","mensaje":"Hay un dato con formato inválido."}}';
  WHEN OTHERS THEN
    RAISE WARNING 'nota.api %: % %', p_accion, SQLSTATE, SQLERRM;
    RETURN '{"respuesta":{"ok":false,"error":"interno","mensaje":"Ocurrió un error. Intenta de nuevo."}}';
END $$;

-- Procesa la respuesta del proveedor. p_status 0 = no hubo respuesta (caída o timeout).
CREATE OR REPLACE FUNCTION nota.http_resultado(p_ctx jsonb, p_status int, p_body jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE d nota.documentos; e jsonb; t text; est text; a jsonb;
BEGIN
  p_status := coalesce(p_status, 0);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN p_body := '{}'; END IF;
  e := CASE WHEN jsonb_typeof(p_body->'error') = 'object' THEN p_body->'error' END;

  IF p_ctx->>'que' = 'emision' THEN
    SELECT * INTO d FROM nota.documentos WHERE id = (p_ctx->>'id')::uuid FOR UPDATE;
    IF d.estado = 'pendiente' THEN
      -- OF-06: un intento anterior sí emitió y se perdió la respuesta. El folio lo recupera la cola.
      t := CASE WHEN p_status = 200 THEN p_body->>'TOKEN' WHEN e->>'code' = 'OF-06' THEN
        -- la documentación lo muestra en error.token; la API real lo entrega en error.details
        coalesce(e->>'token', (SELECT x->>'issue' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e->'details') = 'array'
          THEN e->'details' ELSE '[]' END) x WHERE x->>'field' = 'token' LIMIT 1)) END;
      IF t IS NOT NULL THEN
        UPDATE nota.documentos SET estado = 'emitido', token_dte = t, folio = (p_body->>'FOLIO')::bigint, error = NULL, intentos = 0,
          proximo_at = now() + CASE WHEN p_body->>'FOLIO' IS NULL THEN interval '0' ELSE interval '3 minutes' END,
          pagado_at = CASE WHEN condicion = 'contado' AND tipo_dte <> 61 THEN now() END
        WHERE id = d.id RETURNING * INTO d;
        IF d.pagado_at IS NOT NULL THEN PERFORM nota.mover_caja(d); END IF;
        IF d.tipo_dte = 61 THEN
          UPDATE nota.documentos SET anulado_por = d.id WHERE id = d.referencia_id;
          IF (SELECT pagado_at FROM nota.documentos WHERE id = d.referencia_id) IS NOT NULL THEN PERFORM nota.mover_caja(d); END IF;
        END IF;
      ELSIF p_status BETWEEN 400 AND 499 AND p_status NOT IN (408, 429) THEN
        UPDATE nota.documentos SET estado = 'error', error = coalesce(e, p_body) WHERE id = d.id RETURNING * INTO d;
      ELSIF d.primer_intento_at < now() - interval '23 hours' THEN
        -- La Idempotency-Key dura 24 h: seguir reintentando podría emitir dos veces.
        UPDATE nota.documentos SET estado = 'revisar', error = jsonb_build_object('message', 'Sin respuesta del proveedor por 23 horas', 'status', p_status)
        WHERE id = d.id RETURNING * INTO d;
      ELSE
        UPDATE nota.documentos SET error = jsonb_build_object('message', 'Proveedor no disponible, se reintenta solo', 'status', p_status)
        WHERE id = d.id RETURNING * INTO d;
      END IF;
    END IF;
    RETURN json_build_object('ok', d.estado NOT IN ('error','revisar'), 'documento', nota.doc_json(d))::jsonb
      || CASE WHEN d.estado = 'error' THEN jsonb_build_object('error', 'dte', 'mensaje',
           'El documento no se emitió: ' || coalesce((SELECT string_agg((x->>'field') || ': ' || (x->>'issue'), '; ') FROM
             jsonb_array_elements(CASE WHEN jsonb_typeof(d.error->'details') = 'array' THEN d.error->'details' ELSE '[]' END) x), d.error->>'message', 'error del proveedor'))
         ELSE '{}' END;

  ELSIF p_ctx->>'que' = 'folio' THEN
    UPDATE nota.documentos SET folio = (p_body#>>'{json,Encabezado,IdDoc,Folio}')::bigint
    WHERE id = (p_ctx->>'id')::uuid AND folio IS NULL AND p_status = 200 RETURNING * INTO d;
    UPDATE nota.movimientos m SET detalle = m.detalle || ' N° ' || d.folio WHERE m.documento_id = d.id AND d.folio IS NOT NULL;
    RETURN '{"ok":true}';

  ELSIF p_ctx->>'que' = 'estado' THEN
    est := CASE WHEN p_status = 200 THEN CASE lower(p_body->>'estado') WHEN 'aceptado' THEN 'aceptado' WHEN 'rechazado' THEN 'rechazado'
      WHEN 'aceptado con reparo' THEN 'aceptado_reparo' WHEN 'aceptado con reparos' THEN 'aceptado_reparo' END END;
    UPDATE nota.documentos SET estado = est WHERE id = (p_ctx->>'id')::uuid AND estado = 'emitido' AND est IS NOT NULL RETURNING * INTO d;
    IF d.estado = 'rechazado' AND d.tipo_dte = 61 THEN  -- la anulación no vale: el original sigue vigente
      UPDATE nota.documentos SET anulado_por = NULL WHERE id = d.referencia_id;
      DELETE FROM nota.movimientos WHERE documento_id = d.id;
    END IF;
    RETURN '{"ok":true}';

  ELSIF p_ctx->>'que' = 'conectar' THEN
    IF p_status IN (401, 403) THEN RETURN '{"ok":false,"error":"apikey","mensaje":"OpenFactura no reconoce esa API key en este ambiente."}'; END IF;
    IF p_status = 200 AND p_body->>'rut' IS NOT NULL THEN
      a := coalesce((SELECT x FROM jsonb_array_elements(p_body->'actividades') x ORDER BY (x->>'actividadPrincipal')::boolean DESC NULLS LAST LIMIT 1), '{}');
      UPDATE nota.negocios SET apikey_cif = decode(p_ctx->>'cif', 'base64'), ambiente = p_ctx->>'ambiente', rut = p_body->>'rut',
        razon_social = p_body->>'razonSocial', giro = coalesce(nullif(p_body->>'glosaDescriptiva', ''), a->>'giro'),
        acteco = (a->>'codigoActividadEconomica')::int, direccion = p_body->>'direccion', comuna = p_body->>'comuna', sucursal_sii = p_body->>'cdgSIISucur'
      WHERE org_id = (p_ctx->>'org')::uuid;
      RETURN json_build_object('ok', true, 'data', json_build_object('rut', p_body->>'rut', 'razon_social', p_body->>'razonSocial', 'ambiente', p_ctx->>'ambiente'));
    END IF;
  ELSIF p_ctx->>'que' = 'rut' THEN
    IF p_status = 200 AND p_body->>'rut' IS NOT NULL THEN
      RETURN json_build_object('ok', true, 'data', json_build_object('rut', p_body->>'rut', 'razon_social', p_body->>'razonSocial',
        'giro', p_body#>>'{actividades,0,giro}', 'direccion', p_body->>'direccion', 'comuna', p_body->>'comuna'));
    ELSIF p_status BETWEEN 400 AND 499 AND p_status <> 429 THEN
      RETURN '{"ok":false,"error":"rut","mensaje":"No encontramos ese RUT. Completa los datos a mano."}';
    END IF;
  ELSIF p_ctx->>'que' = 'pdf' THEN
    IF p_status = 200 AND p_body->>'pdf' IS NOT NULL THEN
      RETURN json_build_object('ok', true, 'data', json_build_object('folio', p_body->'folio', 'pdf', p_body->>'pdf'));
    END IF;
  END IF;
  RETURN '{"ok":false,"error":"proveedor","mensaje":"OpenFactura no responde. Intenta en unos minutos."}';
END $$;

-- Trabajo pendiente para el workflow programado: reenvíos, folios perdidos y estado en el SII.
CREATE OR REPLACE FUNCTION nota.cola(p_maestra text, p_max int DEFAULT 40) RETURNS SETOF json LANGUAGE plpgsql AS $$
DECLARE d nota.documentos; n nota.negocios;
BEGIN
  FOR d IN SELECT x.* FROM nota.documentos x JOIN nota.negocios g ON g.org_id = x.org_id AND g.ambiente = x.ambiente AND g.activo
           WHERE x.estado IN ('pendiente','emitido') AND x.proximo_at <= now() AND x.creado_at > now() - interval '30 days'
           ORDER BY x.proximo_at LIMIT p_max FOR UPDATE OF x SKIP LOCKED LOOP
    BEGIN
      IF d.estado = 'pendiente' THEN
        RETURN NEXT nota.enviar(d.id, p_maestra);
      ELSE
        SELECT * INTO n FROM nota.negocios WHERE org_id = d.org_id;
        n.ambiente := d.ambiente;
        UPDATE nota.documentos SET intentos = intentos + 1,
          proximo_at = now() + CASE WHEN folio IS NULL AND intentos = 0 THEN interval '1 minute' ELSE make_interval(mins => least(3 * 2 ^ least(intentos, 8), 360)::int) END
        WHERE id = d.id;
        RETURN NEXT nota.http_get(n, p_maestra, '/document/' || d.token_dte || CASE WHEN d.folio IS NULL THEN '/json' ELSE '/status' END,
          jsonb_build_object('que', CASE WHEN d.folio IS NULL THEN 'folio' ELSE 'estado' END, 'id', d.id));
      END IF;
    EXCEPTION WHEN OTHERS THEN   -- un negocio mal configurado no detiene la cola
      UPDATE nota.documentos SET proximo_at = now() + interval '1 hour' WHERE id = d.id;
      RAISE WARNING 'nota.cola %: %', d.id, SQLERRM;
    END;
  END LOOP;
END $$;

-- ---------- Venta de la app ----------
-- 'precio' y 'estado' son públicos. 'comprar' exige la sesión de un administrador. p_origen: dirección de la app, ya validada en n8n.
CREATE OR REPLACE FUNCTION nota.compra(p_accion text, p jsonb, p_origen text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE precio int; c nota.compras; u nota.usuarios; n nota.negocios; v text; cod text;
BEGIN
  SELECT precio_clp INTO precio FROM nota.planes WHERE plan = 'pro';
  IF p_accion = 'precio' THEN RETURN json_build_object('respuesta', json_build_object('ok', true, 'precio', precio)); END IF;

  IF p_accion = 'estado' THEN
    SELECT * INTO c FROM nota.compras WHERE id = (p->>'id')::uuid;
    IF NOT FOUND THEN PERFORM nota.falla('compra', 'No encontramos ese pago.'); END IF;
    IF c.estado = 'creada' AND c.mp_id IS NOT NULL THEN RETURN nota.compra_http(c); END IF;
    RETURN json_build_object('respuesta', json_build_object('ok', true, 'estado', c.estado));
  END IF;

  IF p_accion <> 'comprar' THEN PERFORM nota.falla('accion', 'Acción desconocida.'); END IF;
  SELECT us.* INTO u FROM nota.sesiones s JOIN nota.usuarios us ON us.id = s.usuario_id
    WHERE s.token_hash = digest(coalesce(p->>'token', ''), 'sha256') AND s.expira_at > now() AND us.activo;
  IF FOUND THEN SELECT * INTO n FROM nota.negocios WHERE org_id = u.org_id AND activo FOR UPDATE; END IF;
  IF n.org_id IS NULL THEN PERFORM nota.falla('sesion', 'Tu sesión expiró. Ingresa de nuevo.'); END IF;
  IF u.rol <> 'admin' THEN PERFORM nota.falla('permiso', 'Solo un administrador puede hacer esto.'); END IF;
  IF n.plan = 'pro' THEN PERFORM nota.falla('plan', 'El negocio ya tiene el plan Pro.'); END IF;
  IF precio <= 0 THEN PERFORM nota.falla('precio', 'El pago en línea todavía no está abierto. Escríbenos por WhatsApp.'); END IF;
  IF p_origen IS NULL THEN PERFORM nota.falla('origen', 'Abre la app desde su dirección de siempre.'); END IF;
  v := lower(coalesce(nota.txt(p, 'email', 120), u.email));   -- el de su cuenta de Mercado Pago, que puede ser otro
  IF v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN PERFORM nota.falla('email', 'Revisa el correo.'); END IF;
  IF (SELECT count(*) FROM nota.compras WHERE org_id = n.org_id AND creado_at > now() - interval '1 day') >= 6 THEN
    PERFORM nota.falla('limite', 'Demasiados intentos. Prueba mañana o escríbenos por WhatsApp.'); END IF;
  INSERT INTO nota.compras (negocio, email, monto, org_id) VALUES (n.nombre, v, precio, n.org_id) RETURNING * INTO c;
  RETURN json_build_object('http', json_build_object('method', 'POST', 'url', 'https://api.mercadopago.com/preapproval', 'idem', c.id,
      'body', json_build_object('reason', 'Autix Nota, plan mensual', 'external_reference', c.id, 'payer_email', v, 'status', 'pending',
        'back_url', p_origen || '/?pago=' || c.id,
        'auto_recurring', json_build_object('frequency', 1, 'frequency_type', 'months', 'transaction_amount', precio, 'currency_id', 'CLP'))),
    'ctx', json_build_object('que', 'crear', 'id', c.id));
EXCEPTION
  WHEN SQLSTATE 'NT001' THEN
    GET STACKED DIAGNOSTICS cod = PG_EXCEPTION_DETAIL;
    RETURN json_build_object('respuesta', json_build_object('ok', false, 'error', cod, 'mensaje', SQLERRM));
  WHEN data_exception THEN
    RETURN '{"respuesta":{"ok":false,"error":"formato","mensaje":"Hay un dato con formato inválido."}}';
END $$;

CREATE OR REPLACE FUNCTION nota.compra_http(c nota.compras) RETURNS json LANGUAGE sql IMMUTABLE AS $$
  SELECT json_build_object('http', json_build_object('method', 'GET', 'url', 'https://api.mercadopago.com/preapproval/' || c.mp_id, 'idem', ''),
    'ctx', json_build_object('que', 'revisar', 'id', c.id)) $$;

-- La única fuente de verdad es la respuesta de Mercado Pago a nuestra consulta.
CREATE OR REPLACE FUNCTION nota.compra_resultado(p_ctx jsonb, p_status int, b jsonb) RETURNS json LANGUAGE plpgsql AS $$
DECLARE c nota.compras; n nota.negocios; st text;
BEGIN
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' THEN b := '{}'; END IF;
  SELECT * INTO c FROM nota.compras WHERE id = (p_ctx->>'id')::uuid FOR UPDATE;
  IF p_ctx->>'que' = 'crear' THEN
    IF p_status IN (200, 201) AND b->>'id' IS NOT NULL AND b->>'init_point' LIKE 'https://www.mercadopago.%' THEN
      UPDATE nota.compras SET mp_id = b->>'id' WHERE id = c.id;
      RETURN json_build_object('ok', true, 'url', b->>'init_point');
    END IF;
    RAISE WARNING 'nota.compra: Mercado Pago % %', p_status, left(coalesce(b->>'message', ''), 200);
    RETURN '{"ok":false,"error":"pago","mensaje":"Mercado Pago no aceptó la solicitud. Revisa el correo o intenta en unos minutos."}';
  END IF;

  IF p_status <> 200 OR b->>'id' IS DISTINCT FROM c.mp_id OR b->>'external_reference' IS DISTINCT FROM c.id::text THEN
    RETURN json_build_object('ok', true, 'estado', c.estado);
  END IF;
  st := b->>'status';
  IF c.estado = 'creada' AND st = 'authorized' AND (b#>>'{auto_recurring,transaction_amount}')::numeric = c.monto AND b#>>'{auto_recurring,currency_id}' = 'CLP' THEN
    SELECT * INTO n FROM nota.negocios WHERE org_id = c.org_id FOR UPDATE;
    IF n.org_id IS NULL OR n.suscripcion = 'activa' THEN
      c.estado := 'duplicada';   -- pagó dos veces: hay que anular una suscripción a mano
      RAISE WARNING 'nota.compra: suscripción duplicada %', c.id;
    ELSE
      c.estado := 'pagada';
      UPDATE nota.negocios SET plan = 'pro', suscripcion = 'activa', mp_id = c.mp_id WHERE org_id = c.org_id;
    END IF;
  ELSIF c.estado = 'creada' AND st = 'cancelled' THEN c.estado := 'cancelada';
  ELSIF c.estado = 'pagada' THEN   -- si cancela o deja de pagar, sigue en Pro hasta el fin del mes pagado y después vuelve al plan gratis
    UPDATE nota.negocios SET (plan, suscripcion) = (SELECT CASE WHEN st = 'authorized' THEN 'pro' ELSE 'gratis' END, CASE WHEN st = 'authorized' THEN 'activa' ELSE 'vencida' END)
      WHERE org_id = c.org_id AND mp_id = c.mp_id AND (st = 'authorized' OR st IN ('paused','cancelled') AND coalesce((b->>'next_payment_date')::timestamptz, now()) <= now());
  END IF;
  UPDATE nota.compras SET estado = c.estado WHERE id = c.id;
  RETURN json_build_object('ok', true, 'estado', c.estado);
END $$;

-- Compras que cerraron la página antes de volver, y suscripciones vigentes dos veces al día.
CREATE OR REPLACE FUNCTION nota.compras_cola() RETURNS SETOF json LANGUAGE plpgsql AS $$
DECLARE c nota.compras;
BEGIN
  DELETE FROM nota.compras WHERE estado IN ('creada','cancelada') AND creado_at < now() - interval '30 days';
  FOR c IN UPDATE nota.compras SET revisado_at = now() WHERE id IN (SELECT x.id FROM nota.compras x LEFT JOIN nota.negocios g ON g.org_id = x.org_id
      WHERE x.mp_id IS NOT NULL AND (x.estado = 'creada' AND x.creado_at > now() - interval '3 days' AND x.revisado_at < now() - interval '9 minutes'
        OR x.estado = 'pagada' AND g.mp_id = x.mp_id AND x.revisado_at < now() - interval '12 hours') ORDER BY x.revisado_at LIMIT 50) RETURNING * LOOP
    RETURN NEXT nota.compra_http(c);
  END LOOP;
END $$;
