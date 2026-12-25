#!/bin/sh
# Instala o actualiza Autix Nota en el PostgreSQL de EasyPanel. Ejecutar en la consola del servicio de base de datos:
#   sh instalar.sh correo@ejemplo.cl "Nombre del negocio"
# Se puede repetir: no cambia claves ni borra datos, solo actualiza tablas y funciones.
set -eu
CORREO="${1:?Falta el correo del primer usuario}"; NEGOCIO="${2:-Mi negocio}"
BASE="${NOTA_BASE:-https://raw.githubusercontent.com/alexanderestradaconsuegra-tech/autix-core/main/nota/db}"
ADMIN="${POSTGRES_USER:-postgres}"; ADMIN_DB="${POSTGRES_DB:-$ADMIN}"
q() { psql -XqAt -v ON_ERROR_STOP=1 "$@"; }
azar() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
for f in 01-schema.sql 02-funciones.sql; do curl -fsSL "$BASE/$f" -o "$T/$f"; done

CLAVE_DB=""
if [ -z "$(q -U "$ADMIN" -d "$ADMIN_DB" -c "SELECT 1 FROM pg_roles WHERE rolname = 'nota_user'")" ]; then
  CLAVE_DB=$(azar 24)
  q -U "$ADMIN" -d "$ADMIN_DB" -c "CREATE ROLE nota_user LOGIN PASSWORD '$CLAVE_DB'"
fi
if [ -z "$(q -U "$ADMIN" -d "$ADMIN_DB" -c "SELECT 1 FROM pg_database WHERE datname = 'nota'")" ]; then
  q -U "$ADMIN" -d "$ADMIN_DB" -c "CREATE DATABASE nota OWNER nota_user" -c "REVOKE ALL ON DATABASE nota FROM PUBLIC"
fi
q -U "$ADMIN" -d nota -c "CREATE EXTENSION IF NOT EXISTS pgcrypto" 2>/dev/null
for f in 01-schema.sql 02-funciones.sql; do
  { echo "SET client_min_messages = warning; SET ROLE nota_user;"; cat "$T/$f"; } | q -U "$ADMIN" -d nota -1 -f -
done

CLAVE_APP=""
if [ "$(q -U "$ADMIN" -d nota -c 'SELECT count(*) FROM nota.negocios')" = 0 ]; then
  CLAVE_APP=$(azar 8)
  printf '%s\n' "SET ROLE nota_user; SELECT nota.crear_negocio(:'n', :'c', :'k', 'pro');" |
    q -U "$ADMIN" -d nota -v n="$NEGOCIO" -v c="$CORREO" -v k="$CLAVE_APP" -f - >/dev/null
fi

echo; echo "=== Autix Nota instalado ==="
if [ -n "$CLAVE_DB" ]; then
  echo "Credencial Postgres para n8n (nombre: Autix Nota DB)"
  echo "  Database: nota"; echo "  User:     nota_user"; echo "  Password: $CLAVE_DB"; echo "  SSL:      Disable"
  echo "Clave maestra (nodo Preparar de los dos workflows):"; echo "  $(azar 32)"
fi
[ -z "$CLAVE_APP" ] || { echo "Tu acceso a la app:"; echo "  Correo: $CORREO"; echo "  Clave:  $CLAVE_APP"; }
echo "Guarda estos datos ahora: no se vuelven a mostrar."
