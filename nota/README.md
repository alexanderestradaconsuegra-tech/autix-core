# Autix Nota

Facturación electrónica y caja para cualquier negocio en Chile. Fase 1: base de datos, lógica y emisión. La interfaz es la Fase 2.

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
| `n8n/generar.py` | Genera los dos JSON. Editar aquí, no en los JSON |
| `test/probar.py` | Pruebas, en una base descartable |

## Instalación

1. En la consola del servicio PostgreSQL de EasyPanel, ejecutar `db/instalar.sh`. Crea la base `nota`, su usuario y el primer negocio, y muestra las claves una sola vez. Se puede repetir para actualizar:
```bash
(command -v curl >/dev/null || (apt-get update && apt-get install -y curl ca-certificates) || apk add curl) && curl -fsSL https://raw.githubusercontent.com/alexanderestradaconsuegra-tech/autix-core/main/nota/db/instalar.sh -o /tmp/i.sh && sh /tmp/i.sh correo@ejemplo.cl "Mi negocio"
```
2. En n8n, crear la credencial Postgres `Autix Nota DB` con los datos que mostró el instalador y el host interno de la base.
3. Importar los dos JSON y elegir esa credencial en los nodos Postgres.
4. Pegar la clave maestra en el nodo **Preparar** de los dos workflows. Cifra las API keys de los clientes: si se pierde o cambia, cada negocio debe volver a conectar la suya. Guardar una copia fuera de n8n.
5. Publicar los dos workflows.

Para agregar otro negocio, en la base `nota`:
```sql
SELECT nota.crear_negocio('Mi negocio', 'correo@ejemplo.cl', 'clave-de-10-o-mas', 'pro');
```

## API

`POST /webhook/autix-nota` con `{ "accion": "...", "token": "...", "datos": { } }`. Responde `{ ok, data | documento | token }` o `{ ok: false, error, mensaje }`; `mensaje` se puede mostrar tal cual.

| Acción | Datos |
|---|---|
| `login` / `logout` / `yo` | `email`, `clave` / — / — |
| `conectar` | `apikey`, `ambiente` (`desarrollo` o `produccion`). Carga los datos del emisor |
| `buscar_rut` | `rut`. Autocompleta un cliente |
| `clientes` / `cliente_guardar` / `cliente_borrar` | `q` / `rut`, `razon_social`, `giro`, `direccion`, `comuna`, `email`, `telefono` / `id` |
| `items` / `item_guardar` / `item_borrar` | `q` / `id?`, `nombre`, `precio`, `incluye_iva`, `afecto` / `id` |
| `emitir` | `clave` (única por intento), `tipo` (`factura` o `boleta`), `cliente_id`, `condicion`, `vence`, `items: [{ item_id o nombre, precio, cantidad }]` |
| `documentos` | `estado`, `por_cobrar`, `limite`, `desde` |
| `pdf` / `pagar` / `anular` | `id`. `anular` emite una nota de crédito por el total |
| `movimientos` / `movimiento_guardar` / `movimiento_borrar` | `mes` (`AAAA-MM`) / `tipo` (`ingreso` o `gasto`), `monto`, `detalle`, `fecha`, `categoria` / `id` |
| `resumen` | `mes`. Entró, salió, quedó, por cobrar, vencido, IVA débito |

## Estados de un documento

- `pendiente`: el proveedor no respondió; se reintenta solo.
- `emitido`: tiene folio y espera al SII. Luego `aceptado`, `aceptado_reparo` o `rechazado`.
- `error`: no pasó la validación y no se emitió. Corregir y emitir de nuevo.
- `revisar`: 23 horas sin respuesta. La protección contra duplicados del proveedor dura 24 horas, así que ya no se reintenta: buscarlo en OpenFactura antes de volver a emitir.

## Límites conocidos

- `iva_debito` es solo el IVA de las ventas. No es el monto a pagar: falta restar el IVA de las compras.
- Las boletas sobre 135 UF exigen identificar al comprador y el medio de pago; el medio de pago aún no se envía.
- Anula documentos completos. No hay notas de crédito parciales, pagos parciales, descuentos ni guías de despacho.
- Con varios productos con IVA incluido, el total de una factura puede variar en $1 o más por redondeo, porque la factura se detalla en neto.
- El webhook no limita peticiones por IP. El login se bloquea 15 minutos tras 5 fallos por usuario.
- Los precios de los planes (`nota.planes`) están en 0 y aún no se cobran.

## Pruebas

```bash
PGHOST=localhost PGUSER=nota_user PGDATABASE=nota_prueba python3 test/probar.py
```
Emite documentos sin validez tributaria en el sandbox público de OpenFactura. Con `--sin-red` no sale a internet.
