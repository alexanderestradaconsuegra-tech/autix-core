# Autix Nota

Facturación electrónica y caja para cualquier negocio en Chile. Base de datos, lógica, emisión y app web.

```
App web -> n8n (1 webhook) -> PostgreSQL (toda la lógica) -> n8n -> OpenFactura -> SII
           n8n (cada 2 min) -> reintentos, folios perdidos y estado en el SII
```

| Archivo | Qué es |
|---|---|
| `db/01-schema.sql` | Tablas |
| `db/02-funciones.sql` | Lógica. Se puede volver a ejecutar para actualizar |
| `db/instalar.sh` | Instalador para la consola de EasyPanel |
| `n8n/nota-1-api.json` | Workflow del webhook `/webhook/autix-nota` |
| `n8n/nota-2-cola.json` | Workflow programado |
| `n8n/nota-3-compras.json` | Plan Pro: suscripción con Mercado Pago |
| `n8n/generar.py` | Genera los tres JSON. Editar aquí, no en los JSON |
| `app/` | App web instalable en el celular, sin dependencias ni compilación |
| `web/` | Página de venta (Vite). `npm run build` genera `dist/` |
| `test/servidor.py` | Servidor de desarrollo: la app con una base local y OpenFactura y Mercado Pago simulados |
| `test/probar.py` | Pruebas, en una base descartable |

## Instalación

1. En la consola del servicio PostgreSQL de EasyPanel, ejecutar `db/instalar.sh`. Crea la base `nota`, su usuario y el primer negocio, y muestra las claves una sola vez. Se puede repetir para actualizar:
```bash
(command -v curl >/dev/null || (apt-get update && apt-get install -y curl ca-certificates) || apk add curl) && curl -fsSL https://raw.githubusercontent.com/alexanderestradaconsuegra-tech/autix-core/main/nota/db/instalar.sh -o /tmp/i.sh && sh /tmp/i.sh correo@ejemplo.cl "Mi negocio"
```
2. En n8n, crear la credencial Postgres `Autix Nota DB` con los datos que mostró el instalador y el host interno de la base.
3. Importar los tres JSON y elegir esa credencial en los nodos Postgres.
4. Pegar la clave maestra en el nodo **Preparar** de los dos workflows. Cifra las API keys de los clientes: si se pierde o cambia, cada negocio debe volver a conectar la suya. Guardar una copia fuera de n8n.
5. Publicar los tres workflows.

Para agregar otro negocio, en la base `nota`:
```sql
SELECT nota.crear_negocio('Mi negocio', 'correo@ejemplo.cl', 'clave-de-10-o-mas', 'pro');
```

## App

En EasyPanel: servicio App, origen este repositorio, ruta de construcción `/nota/app`, tipo Dockerfile, puerto 80. La dirección del webhook está en la primera línea de `app/app.js` y en la política de seguridad de `app/index.html`: si cambia, se cambia en los dos.

- Si se corta la conexión al emitir, la app guarda el envío y lo repite con la misma clave: recupera el documento ya emitido en vez de duplicarlo.
- El total que se ve antes de emitir usa la misma aritmética entera que `nota.emitir`. Si se toca una, se toca la otra.
- La sesión dura 30 días y se guarda en el navegador.

## API

`POST /webhook/autix-nota` con `{ "accion": "...", "token": "...", "datos": { } }`. Responde `{ ok, data | documento | token }` o `{ ok: false, error, mensaje }`; `mensaje` se puede mostrar tal cual.

| Acción | Datos |
|---|---|
| `registrar` | `negocio`, `email`, `clave`. Crea un negocio con plan gratis y devuelve la sesión |
| `login` / `logout` / `yo` | `email`, `clave` / — / —. `yo` incluye `plan`, `usados`, `limite` y `precio` |
| `probar` | —. Conecta la empresa de ejemplo del sandbox público de OpenFactura |
| `clave_cambiar` | `actual`, `nueva` (10 a 72). Cierra la sesión en los otros equipos |
| `conectar` | `apikey`, `ambiente` (`desarrollo` o `produccion`). Carga los datos del emisor |
| `negocio_guardar` | `nombre` |
| `usuarios` / `usuario_guardar` | — / `id?`, `email`, `clave`, `rol` (`admin` o `vendedor`), `activo`. Solo administradores |
| `buscar_rut` | `rut`. Autocompleta un cliente |
| `clientes` / `cliente_guardar` / `cliente_borrar` | `q` / `rut`, `razon_social`, `giro`, `direccion`, `comuna`, `email`, `telefono` / `id` |
| `items` / `item_guardar` / `item_borrar` | `q` / `id?`, `nombre`, `precio`, `incluye_iva`, `afecto` / `id` |
| `emitir` | `clave` (única por intento), `tipo` (`factura` o `boleta`), `cliente_id`, `condicion`, `vence`, `items: [{ item_id o nombre, precio, cantidad }]` |
| `recientes` | —. Últimos 8 clientes facturados y su última factura repetible |
| `repetir` | `id`. Devuelve el borrador de un documento; no emite |
| `libro` | `mes`. Documentos válidos del mes, para el contador |
| `documentos` | `q`, `estado`, `por_cobrar`, `limite`, `desde` |
| `pdf` / `pagar` / `anular` | `id`. `anular` emite una nota de crédito por el total |
| `movimientos` / `movimiento_guardar` / `movimiento_borrar` | `mes` (`AAAA-MM`) / `tipo` (`ingreso` o `gasto`), `monto`, `detalle`, `fecha`, `categoria`, `con_iva` (gasto con factura de compra) / `id` |
| `resumen` | `mes`. Entró, salió, quedó, por cobrar, vencido, IVA débito y crédito |

## Estados de un documento

- `pendiente`: el proveedor no respondió; se reintenta solo.
- `emitido`: tiene folio y espera al SII. Luego `aceptado`, `aceptado_reparo` o `rechazado`.
- `error`: no pasó la validación y no se emitió. Corregir y emitir de nuevo.
- `revisar`: 23 horas sin respuesta. La protección contra duplicados del proveedor dura 24 horas, así que ya no se reintenta: buscarlo en OpenFactura antes de volver a emitir.

## Límites conocidos

- El IVA por pagar es una estimación: ventas menos los gastos anotados con factura de compra. No considera remanentes de meses anteriores ni PPM.
- Las boletas sobre 135 UF exigen identificar al comprador y el medio de pago; el medio de pago aún no se envía.
- Anula documentos completos. No hay notas de crédito parciales, pagos parciales, descuentos ni guías de despacho.
- Con varios productos con IVA incluido, el total de una factura puede variar en $1 o más por redondeo, porque la factura se detalla en neto.
- El webhook no limita peticiones por IP. El login se bloquea 15 minutos tras 5 fallos por usuario.
- El correo no se verifica al registrarse y la clave no se recupera sola: hay que cambiarla a mano en la base.
- La empresa de ejemplo es un sandbox público y compartido: ahí solo van datos inventados.

## Pruebas

```bash
PGHOST=localhost PGUSER=nota_user PGDATABASE=nota_prueba python3 test/probar.py
```
Emite documentos sin validez tributaria en el sandbox público de OpenFactura. Con `--sin-red` no sale a internet.

## Planes y venta

```
web -> app (#crear) -> cuenta gratis -> empresa de ejemplo -> conecta OpenFactura -> 5 documentos al mes -> Pro
app -> n8n (autix-nota-compra) -> nota.compra -> Mercado Pago (suscripción mensual) -> app (?pago=id) -> plan Pro
       n8n (cada 10 min) -> pagos sin confirmar, cancelaciones y pagos caídos
```

- Gratis: 5 boletas o facturas al mes en producción, sumadas por RUT. No cuentan las notas de crédito ni los documentos de prueba, que tienen un tope propio de 30.
- Al llegar al límite la app conserva el borrador y ofrece Pro.
- Pro se activa solo cuando la consulta a Mercado Pago devuelve la suscripción autorizada, por el monto y la moneda guardados. Volver a la app no prueba un pago.
- Si el cliente cancela o deja de pagar, sigue en Pro hasta el fin del mes pagado y después vuelve al plan gratis.
- El token de Mercado Pago sale de la variable `MP_ACCESS_TOKEN` de n8n.
- Con precio 0 no hay pago en línea: la app lleva a WhatsApp. El precio escrito en la web se corrige solo con el de la base. Para cambiarlo a los clientes nuevos:
```sql
UPDATE nota.planes SET precio_clp = 9990 WHERE plan = 'pro';
```

En EasyPanel: servicio App `nota-web`, este repositorio, ruta de construcción `/nota/web`, tipo Dockerfile, puerto 80. La dirección de la app está en los enlaces de `web/src/sections/` y la de la web en `web/index.html` (imagen para compartir); n8n solo acepta compras desde `autix.pro` y `fa2cjf.easypanel.host`.

Desarrollo: `python3 test/servidor.py` y, en `web/`, `npm run dev`.
