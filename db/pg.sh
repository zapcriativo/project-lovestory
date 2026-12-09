#!/usr/bin/env bash
# Banco local sem Supabase (Postgres + S3 local): up | reset | test | psql
# Uso: bash db/pg.sh <comando>   (via pnpm db:pg:up | db:pg:reset | db:pg:test)
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.db.yml)
DB=entrelinhas

wait_ready() {
  for _ in $(seq 1 60); do
    if "${COMPOSE[@]}" exec -T db psql -U postgres -d "$DB" -Atc 'select 1' >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "Postgres não ficou pronto" >&2; exit 1
}

# Aplica arquivos .sql como app_owner (mesmo papel dono dos objetos).
apply_as_owner() { "${COMPOSE[@]}" exec -T db psql -v ON_ERROR_STOP=1 -q -U app_owner -d "$DB" -f "$1" >/dev/null; }

# S3 local (bucket de arquivos). Se a imagem não puder ser baixada, avisa e segue só com o Postgres
# (troque a imagem com S3_LOCAL_IMAGE=...; os testes de arquivos precisam dele).
s3_up() {
  if "${COMPOSE[@]}" up -d --wait s3 && node scripts/s3-init.mjs; then return 0; fi
  echo "AVISO: S3 local indisponível (imagem não baixada?). Veja S3_LOCAL_IMAGE em docker-compose.db.yml." >&2
}

case "${1:-}" in
  up)
    "${COMPOSE[@]}" up -d --build --wait db
    wait_ready
    s3_up
    echo "Postgres local em 127.0.0.1:56432 (banco $DB); S3 local em http://127.0.0.1:56900, bucket entrelinhas-media"
    ;;
  reset)
    "${COMPOSE[@]}" up -d --build --wait db
    s3_up
    "${COMPOSE[@]}" exec -T db bash /docker-entrypoint-initdb.d/01-bootstrap.sh >/dev/null
    wait_ready
    for f in supabase/migrations/*.sql; do
      echo "migration: $(basename "$f")"
      apply_as_owner "/$f"
    done
    apply_as_owner /supabase/seed.sql
    apply_as_owner /supabase/seed.dev.sql
    echo "Banco recriado: compat + $(ls supabase/migrations/*.sql | wc -l | tr -d ' ') migrations + seed (+ exemplos de dev)."
    ;;
  test)
    "${COMPOSE[@]}" exec -T db bash -c \
      "pg_prove -U postgres -d $DB /supabase/tests/*.test.sql /db/tests/*.test.sql"
    ;;
  psql)
    shift
    "${COMPOSE[@]}" exec db psql -U "${PG_USER:-postgres}" -d "$DB" "$@"
    ;;
  *) echo "uso: db/pg.sh up|reset|test|psql" >&2; exit 2 ;;
esac
