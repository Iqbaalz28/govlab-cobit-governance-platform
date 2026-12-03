#!/usr/bin/env bash
set -euo pipefail

# TC-014: Automated PostgreSQL Backup & Restore Integrity Drill
# Dumps SOURCE_DB via pg_dump (local or Docker container govlab-postgres-dev),
# restores into an isolated temporary DB, verifies schema, row counts, and
# unbroken cryptographic audit_logs hash chain, then drops the temporary DB cleanly.

PG_HOST="${PG_HOST:-localhost}"
PG_PORT="${PG_PORT:-5432}"
PG_USER="${PG_USER:-govlab_dev}"
PGPASSWORD="${PGPASSWORD:-govlab_local_dev_only}"
PG_CONTAINER="${PG_CONTAINER:-govlab-postgres-dev}"
export PGPASSWORD

SOURCE_DB="${SOURCE_DB:-govlab_test}"
VERIFY_DB="govlab_restore_verify_$$"
DUMP_FILE="$(mktemp -t govlab-tc014-XXXXXX.sql)"

USE_DOCKER=0
if ! command -v pg_dump >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  if command -v docker >/dev/null 2>&1; then
    USE_DOCKER=1
  else
    echo "[TC-014] FAIL: Neither local pg_dump/psql nor docker CLI found." >&2
    exit 1
  fi
fi

run_psql() {
  local db="$1"
  shift
  if [[ "${USE_DOCKER}" -eq 1 ]]; then
    docker exec -i -e PGPASSWORD="${PGPASSWORD}" "${PG_CONTAINER}" psql -U "${PG_USER}" -d "${db}" "$@"
  else
    psql -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_USER}" -d "${db}" "$@"
  fi
}

run_pg_dump() {
  local db="$1"
  if [[ "${USE_DOCKER}" -eq 1 ]]; then
    docker exec -i -e PGPASSWORD="${PGPASSWORD}" "${PG_CONTAINER}" pg_dump -U "${PG_USER}" --no-owner --no-privileges "${db}"
  else
    pg_dump -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_USER}" --no-owner --no-privileges "${db}"
  fi
}

cleanup() {
  rm -f "${DUMP_FILE}"
  run_psql postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS ${VERIFY_DB} WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[TC-014] 1. Creating logical backup via pg_dump from ${SOURCE_DB} (docker=${USE_DOCKER})..."
run_pg_dump "${SOURCE_DB}" > "${DUMP_FILE}"
DUMP_BYTES="$(wc -c < "${DUMP_FILE}" | tr -d ' ')"
echo "[TC-014]    Backup written (${DUMP_BYTES} bytes)."

echo "[TC-014] 2. Creating isolated verification database ${VERIFY_DB}..."
run_psql postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${VERIFY_DB};" >/dev/null

echo "[TC-014] 3. Restoring backup into ${VERIFY_DB}..."
run_psql "${VERIFY_DB}" -v ON_ERROR_STOP=1 < "${DUMP_FILE}" >/dev/null

echo "[TC-014] 4. Comparing core table counts between ${SOURCE_DB} and ${VERIFY_DB}..."
COUNT_SQL="SELECT (SELECT count(*) FROM roles) || ',' || (SELECT count(*) FROM permissions) || ',' || (SELECT count(*) FROM audit_logs) || ',' || (SELECT count(*) FROM audit_sessions) || ',' || (SELECT count(*) FROM incidents);"
SRC_COUNTS="$(run_psql "${SOURCE_DB}" -tA -c "${COUNT_SQL}")"
DST_COUNTS="$(run_psql "${VERIFY_DB}" -tA -c "${COUNT_SQL}")"

echo "[TC-014]    Source counts (roles,perms,audit_logs,audit_sessions,incidents): ${SRC_COUNTS}"
echo "[TC-014]    Restored counts (roles,perms,audit_logs,audit_sessions,incidents): ${DST_COUNTS}"
if [[ "${SRC_COUNTS}" != "${DST_COUNTS}" ]]; then
  echo "[TC-014] FAIL: Row count mismatch!" >&2
  exit 1
fi

echo "[TC-014] 5. Verifying cryptographic audit_logs hash chain on restored DB..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
VERIFY_URL="postgresql://${PG_USER}:${PGPASSWORD}@${PG_HOST}:${PG_PORT}/${VERIFY_DB}?schema=public"

(
  cd "${APP_DIR}"
  DATABASE_URL="${VERIFY_URL}" bun -e '
    import { PrismaClient } from "@prisma/client";
    import { verifyPersistedAuditChain } from "./src/server/infrastructure/audit/audit-service";
    const prisma = new PrismaClient();
    const result = await verifyPersistedAuditChain(prisma);
    await prisma.$disconnect();
    console.log("[TC-014]    Restored audit chain:", JSON.stringify(result));
    if (!result.valid) process.exit(1);
  '
)

echo "[TC-014] PASS: Backup, restore, row count match, and cryptographic audit hash chain verified!"
