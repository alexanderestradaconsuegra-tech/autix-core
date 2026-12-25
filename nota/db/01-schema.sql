-- Autix Nota: facturación y caja multi-negocio. PostgreSQL 14+.
-- Ejecutar en una base propia (ej. `nota`), con el usuario dueño de esa base.
-- Montos en pesos chilenos enteros. Todas las tablas de negocio llevan org_id.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS nota;

CREATE TABLE IF NOT EXISTS nota.planes (
  plan        text PRIMARY KEY,
  docs_mes    int,                       -- NULL = sin límite
  precio_clp  int NOT NULL DEFAULT 0
);
INSERT INTO nota.planes VALUES ('gratis', 5, 0), ('pro', NULL, 0) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS nota.negocios (
  org_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre        text NOT NULL,
  plan          text NOT NULL DEFAULT 'gratis' REFERENCES nota.planes(plan),
  activo        boolean NOT NULL DEFAULT true,
  -- Emisor: se completa solo al conectar la API key de OpenFactura
  ambiente      text NOT NULL DEFAULT 'desarrollo' CHECK (ambiente IN ('desarrollo','produccion')),
  apikey_cif    bytea,                   -- cifrada con la clave maestra que vive en n8n
  rut           text,
  razon_social  text,
  giro          text,
  acteco        int,
  direccion     text,
  comuna        text,
  sucursal_sii  text,
  creado_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nota.usuarios (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES nota.negocios ON DELETE CASCADE,
  email           text NOT NULL UNIQUE CHECK (email = lower(email)),
  clave_hash      text NOT NULL,         -- bcrypt
  rol             text NOT NULL DEFAULT 'admin' CHECK (rol IN ('admin','vendedor')),
  activo          boolean NOT NULL DEFAULT true,
  fallos          int NOT NULL DEFAULT 0,
  bloqueado_hasta timestamptz
);

CREATE TABLE IF NOT EXISTS nota.sesiones (
  token_hash  bytea PRIMARY KEY,         -- sha256: el token real solo lo tiene el navegador
  usuario_id  uuid NOT NULL REFERENCES nota.usuarios ON DELETE CASCADE,
  expira_at   timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS nota.clientes (
  id            uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES nota.negocios ON DELETE CASCADE,
  rut           text NOT NULL,
  razon_social  text NOT NULL,
  giro          text,
  direccion     text,
  comuna        text,
  email         text,
  telefono      text,
  activo        boolean NOT NULL DEFAULT true,
  creado_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, rut),
  UNIQUE (org_id, id)
);

CREATE TABLE IF NOT EXISTS nota.items (
  id           uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  org_id       uuid NOT NULL REFERENCES nota.negocios ON DELETE CASCADE,
  nombre       text NOT NULL,
  descripcion  text,
  precio       numeric(14,2) NOT NULL CHECK (precio > 0),
  incluye_iva  boolean NOT NULL DEFAULT true,
  afecto       boolean NOT NULL DEFAULT true,   -- false = exento de IVA
  activo       boolean NOT NULL DEFAULT true,
  creado_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS items_org ON nota.items (org_id, nombre);

CREATE TABLE IF NOT EXISTS nota.documentos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),  -- también es la Idempotency-Key
  org_id            uuid NOT NULL REFERENCES nota.negocios ON DELETE CASCADE,
  clave             text NOT NULL,       -- la genera el navegador: doble clic no duplica
  tipo_dte          int  NOT NULL CHECK (tipo_dte IN (33,34,39,41,61)),
  ambiente          text NOT NULL,
  cliente_id        uuid,
  receptor_rut      text NOT NULL,
  receptor_nombre   text,
  fecha             date NOT NULL,
  vence             date,
  condicion         text NOT NULL CHECK (condicion IN ('contado','credito')),
  neto              bigint NOT NULL,
  exento            bigint NOT NULL,
  iva               bigint NOT NULL,
  total             bigint NOT NULL CHECK (total > 0),
  dte               json NOT NULL,       -- json y no jsonb: el proveedor exige el orden de las secciones
  -- pendiente: en cola · emitido: tiene folio, espera al SII · error: rechazado por validación, no se emitió
  -- revisar: sin respuesta por 23 h, reintentar podría duplicar
  estado            text NOT NULL DEFAULT 'pendiente' CHECK (estado IN
                    ('pendiente','emitido','aceptado','aceptado_reparo','rechazado','error','revisar')),
  folio             bigint,
  token_dte         text,
  error             jsonb,
  intentos          int NOT NULL DEFAULT 0,
  primer_intento_at timestamptz,
  proximo_at        timestamptz NOT NULL DEFAULT now(),
  referencia_id     uuid REFERENCES nota.documentos,  -- nota de crédito: documento que anula
  anulado_por       uuid REFERENCES nota.documentos,
  pagado_at         timestamptz,
  creado_por        uuid REFERENCES nota.usuarios ON DELETE SET NULL,
  creado_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, clave),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, cliente_id) REFERENCES nota.clientes (org_id, id)
);
CREATE INDEX IF NOT EXISTS documentos_org_fecha ON nota.documentos (org_id, creado_at DESC);
CREATE INDEX IF NOT EXISTS documentos_cola ON nota.documentos (proximo_at) WHERE estado IN ('pendiente','emitido');
CREATE UNIQUE INDEX IF NOT EXISTS documentos_una_anulacion ON nota.documentos (referencia_id)
  WHERE estado NOT IN ('error','rechazado');

CREATE TABLE IF NOT EXISTS nota.movimientos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES nota.negocios ON DELETE CASCADE,
  tipo          text NOT NULL CHECK (tipo IN ('ingreso','gasto')),
  monto         bigint NOT NULL CHECK (monto > 0),
  fecha         date NOT NULL,
  detalle       text NOT NULL,
  categoria     text,
  documento_id  uuid UNIQUE,             -- un documento mueve la caja una sola vez
  creado_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, documento_id) REFERENCES nota.documentos (org_id, id)
);
CREATE INDEX IF NOT EXISTS movimientos_org_fecha ON nota.movimientos (org_id, fecha);

-- Actualizaciones de bases ya instaladas
ALTER TABLE nota.movimientos ADD COLUMN IF NOT EXISTS iva bigint NOT NULL DEFAULT 0 CHECK (iva >= 0 AND iva < monto);  -- IVA de una factura de compra
ALTER TABLE nota.documentos ADD COLUMN IF NOT EXISTS lineas jsonb;  -- lo que se escribió al emitir, para repetir el documento sin perder decimales

-- Venta de la app: suscripción mensual con Mercado Pago. suscripcion NULL = negocio sin cobro (los que crea Autix a mano).
ALTER TABLE nota.negocios ADD COLUMN IF NOT EXISTS suscripcion text CHECK (suscripcion IN ('activa','vencida'));
ALTER TABLE nota.negocios ADD COLUMN IF NOT EXISTS mp_id text;
CREATE TABLE IF NOT EXISTS nota.compras (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- external_reference en Mercado Pago
  negocio      text NOT NULL,
  email        text NOT NULL,
  clave_hash   text,                     -- se borra al crear la cuenta
  monto        int NOT NULL CHECK (monto > 0),
  estado       text NOT NULL DEFAULT 'creada' CHECK (estado IN ('creada','pagada','cancelada','duplicada')),
  mp_id        text UNIQUE,
  org_id       uuid REFERENCES nota.negocios ON DELETE SET NULL,   -- ya puesto al comprar = renovación
  creado_at    timestamptz NOT NULL DEFAULT now(),
  revisado_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS compras_revisar ON nota.compras (revisado_at) WHERE estado IN ('creada','pagada');
