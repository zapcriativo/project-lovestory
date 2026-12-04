#!/usr/bin/env bash
# Cria (ou recria) o banco `entrelinhas`: roles (superusuário) + db/compat.sql + db/auth.sql (como app_owner).
# Roda no primeiro boot do volume (initdb.d) e também no reset (db/pg.sh reset).
set -euo pipefail

DB="${APP_DB_NAME:-entrelinhas}"
AUTH_PW="${APP_AUTHENTICATOR_PASSWORD:-dev-authenticator-local}"
SVC_PW="${APP_SERVICE_PASSWORD:-dev-service-local}"
LOGIN_PW="${APP_AUTH_PASSWORD:-dev-auth-local}"

psql -v ON_ERROR_STOP=1 -U postgres -d postgres \
  -v authpw="$AUTH_PW" -v svcpw="$SVC_PW" -v loginpw="$LOGIN_PW" -f /db/roles.sql

psql -v ON_ERROR_STOP=1 -U postgres -d postgres <<SQL
drop database if exists ${DB} with (force);
create database ${DB} owner app_owner;
alter database ${DB} set search_path = "\$user", public, extensions;
SQL

psql -v ON_ERROR_STOP=1 -U app_owner -d "$DB" -f /db/compat.sql
psql -v ON_ERROR_STOP=1 -U app_owner -d "$DB" -f /db/auth.sql
