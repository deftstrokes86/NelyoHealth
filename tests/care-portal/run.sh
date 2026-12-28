#!/usr/bin/env bash
# Run only after building the actual API/portals; PostgreSQL remains externally owned.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

export NELYO_DEPLOYMENT_ENV=local
if [[ "${NELYO_LOCAL_POSTGRES_HOST:-127.0.0.1}" != 127.0.0.1 ||
      ! "${NELYO_LOCAL_POSTGRES_DB:-}" =~ ^nelyohealth_synthetic_[a-z0-9_]+$ ||
      "${NELYO_LOCAL_POSTGRES_SSL:-false}" == true ]]; then
  echo "Start a disposable local synthetic PostgreSQL/PostGIS database first." >&2
  exit 2
fi

fixture_dir="$(mktemp -d)"
api_pid= patient_pid= clinician_pid=
cleanup() {
  for pid in "$clinician_pid" "$patient_pid" "$api_pid"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  done
  rm -rf -- "$fixture_dir"
}
trap cleanup EXIT
export NELYO_LOCAL_CARE_FIXTURE_FILE="$fixture_dir/fixture.json"

# Disable real mail, including on machines with inherited env configuration.
unset NELYO_AUTH_MAIL_ENDPOINT NELYO_AUTH_MAIL_BEARER NELYO_PATIENT_EMAIL_ORIGIN
pnpm db:migrate
if [[ "${NELYO_LOCAL_PHARMACY:-0}" == 1 ]]; then
  export NELYO_LOCAL_PHARMACY_MFA_KEY="$(openssl rand -hex 32)"
fi
NELYO_LOCAL_CARE_JOURNEY_TENANT="$(node tests/care-portal/seed.mjs)"
if [[ "${NELYO_LOCAL_PHARMACY:-0}" == 1 ]]; then
  export NELYO_LOCAL_PHARMACY_TENANT="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE,"utf8")).pharmacyFixture.tenantId)')"
fi
export NELYO_LOCAL_CARE_JOURNEY_TENANT
if [[ "${NELYO_CLINICIAN_MFA_ENABLED:-}" == 1 ]]; then
  export NELYO_CLINICIAN_MFA_TENANT_ID="$NELYO_LOCAL_CARE_JOURNEY_TENANT"
fi
api_port="${NELYO_TEST_API_PORT:-4400}"
patient_port="${NELYO_TEST_PATIENT_PORT:-4273}"
provider_port="${NELYO_TEST_PROVIDER_PORT:-4274}"
export NELYO_TEST_PATIENT_ORIGIN="http://127.0.0.1:$patient_port"
export NELYO_TEST_PROVIDER_ORIGIN="http://127.0.0.1:$provider_port"
export NELYO_API_BASE_URL="http://127.0.0.1:$api_port"

if [[ "${NELYO_LOCAL_SYNTHETIC_ID_REVIEW:-0}" == 1 || "${NELYO_LOCAL_SYNTHETIC_VIDEO:-0}" == 1 ]]; then
  if [[ "${NELYO_CLINICIAN_MFA_ENABLED:-0}" != 1 ]]; then
    echo "Local review and video require synthetic clinician MFA." >&2
    exit 2
  fi
fi
if [[ "${NELYO_LOCAL_SYNTHETIC_ID_REVIEW:-0}" == 1 ]]; then
  export NELYO_LOCAL_SYNTHETIC_ID_REVIEWER
  NELYO_LOCAL_SYNTHETIC_ID_REVIEWER="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE, "utf8")).reviewerAccountId)')"
  export NELYO_SYNTHETIC_AUTH_MAIL_FILE="$fixture_dir/auth-mail.jsonl"
  export NELYO_PATIENT_EMAIL_ORIGIN="$NELYO_TEST_PATIENT_ORIGIN"
fi

PORT="$api_port" HOST=127.0.0.1 node apps/api/lib/nest/main.js >"$fixture_dir/api.log" 2>&1 &
api_pid=$!
(cd apps/patient-web && exec node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$patient_port") >"$fixture_dir/patient.log" 2>&1 &
patient_pid=$!
(cd apps/provider-web && exec node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$provider_port") >"$fixture_dir/provider.log" 2>&1 &
clinician_pid=$!

wait_http() {
  local url="$1" pid="$2" name="$3"
  for ((attempt = 0; attempt < 60; attempt++)); do
    kill -0 "$pid" 2>/dev/null || break
    if curl --noproxy '*' -fsS --max-time 2 "$url" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "$name did not become ready." >&2
  tail -15 "$fixture_dir/$name.log" >&2
  return 1
}
wait_http "$NELYO_API_BASE_URL/api/health" "$api_pid" api
wait_http "$NELYO_TEST_PATIENT_ORIGIN/sign-in" "$patient_pid" patient
wait_http "$NELYO_TEST_PROVIDER_ORIGIN/sign-in" "$clinician_pid" provider

if [[ "${NELYO_CLINICIAN_MFA_ENABLED:-}" == 1 ]]; then
  node tests/care-portal/mfa-http.mjs
fi

# Do not run CLI checks from a separate shell: terminals may isolate loopback processes.
pnpm exec playwright test -c tests/care-portal/playwright.config.ts "$@"

if [[ "${NELYO_TEST_NATIVE_REHEARSAL:-0}" == 1 ]]; then
  node tests/care-portal/native-care.mjs
fi
