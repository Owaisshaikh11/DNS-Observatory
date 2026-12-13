#!/usr/bin/env bash
# Docker smoke step of `npm run verify` (Phase 0 skeleton, spec #14 #19):
# build the production image from the repo Dockerfile, boot it, and probe
# the contract endpoints that need no live DNS (cache list, validation
# errors, /api/* 404 — the Phase -1 baseline shapes).
# Podman-only machines: point DOCKER_HOST at the Podman socket
# (unix:///run/user/<uid>/podman/podman.sock) — the --load build below
# handles buildx-on-Podman; or build/run natively with podman commands.
# Production deployment stays Docker (Render builds the Dockerfile).
set -euo pipefail

IMAGE="dns-observatory:verify"
CONTAINER="dns-observatory-verify"
HOST_PORT="${VERIFY_SMOKE_PORT:-44000}"
BASE="http://127.0.0.1:${HOST_PORT}"

cleanup() {
  docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

cleanup
echo "==> docker build (${IMAGE})"
docker build --load -t "${IMAGE}" .

echo "==> docker run (${CONTAINER}, host port ${HOST_PORT} -> 4000)"
docker run -d --name "${CONTAINER}" -p "127.0.0.1:${HOST_PORT}:4000" "${IMAGE}" >/dev/null

echo "==> waiting for GET /api/dns/cache"
for _ in $(seq 1 30); do
  if curl -fsS "${BASE}/api/dns/cache" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
curl -fsS "${BASE}/api/dns/cache" >/dev/null

assert_contains() {
  local desc="$1" expected="$2"; shift 2
  local body
  body=$("$@" 2>/dev/null || true)
  if [[ "${body}" != *"${expected}"* ]]; then
    echo "SMOKE FAIL (${desc}): expected body to contain: ${expected}"
    echo "  actual: ${body}"
    exit 1
  fi
  echo "  ok: ${desc}"
}

echo "==> contract probes (no live DNS)"
assert_contains "cache list is []" '[]' \
  curl -fsS "${BASE}/api/dns/cache"

assert_contains "benchmark missing domain -> contract 400" \
  '"error":"domain is required and must be a non-empty string"' \
  curl -sS -X POST "${BASE}/api/dns/benchmark" -H 'content-type: application/json' -d '{"domain":""}'

assert_contains "trace invalid domain -> contract 400" \
  '"error":"\"google!.com\" is not a valid domain name"' \
  curl -sS -X POST "${BASE}/api/dns/trace" -H 'content-type: application/json' -d '{"domain":"google!.com"}'

assert_contains "unknown /api route -> contract 404" \
  '"error":"API route not found"' \
  curl -sS "${BASE}/api/does-not-exist"

assert_contains "POST cache clear -> success" \
  '"success":true' \
  curl -sS -X POST "${BASE}/api/dns/cache/clear" -H 'content-type: application/json' -d '{}'

echo "==> production static serving probes (Phase 4 #23: compiled artifact)"
assert_contains "GET / serves the frontend index" \
  'id="root"' \
  curl -fsS "${BASE}/"

assert_contains "GET /favicon.svg serves a static asset from dist" \
  '<svg' \
  curl -fsS "${BASE}/favicon.svg"

assert_contains "unknown non-api route -> SPA fallback index" \
  'id="root"' \
  curl -fsS "${BASE}/trace"

echo "==> GeoIP path probe (compiled download script + service resolve identically)"
if ! docker exec "${CONTAINER}" \
  sh -c 'test -s /app/app/server-dist/server/data/geoip/GeoLite2-City.mmdb && test -s /app/app/server-dist/server/data/geoip/GeoLite2-ASN.mmdb'; then
  echo "SMOKE FAIL (GeoIP databases): expected non-empty GeoLite2-City.mmdb + GeoLite2-ASN.mmdb under app/server-dist/server/data/geoip/ in the container"
  exit 1
fi
echo "  ok: GeoLite2 City+ASN databases present at the compiled artifact path"

# Service-side proof: geoip-service logs "not found at <path>" warnings
# per database it cannot resolve/open, and the initialized line only
# after its open() calls settle. Assert the success line is present
# and no missing/failed-open warnings for the MMDBs appear.
CONTAINER_LOGS="$(docker logs "${CONTAINER}" 2>&1)"
assert_contains "boot log: GeoIP readers initialized from the artifact path" \
  'Local City GeoIP / ASN database readers initialized' \
  echo "${CONTAINER_LOGS}"
case "${CONTAINER_LOGS}" in
  *"GeoLite2-City.mmdb not found"*|*"GeoLite2-ASN.mmdb not found"*|*"Failed to open City database"*|*"Failed to open ASN database"*)
    echo "SMOKE FAIL (GeoIP service paths): boot log shows the service could not open the MMDBs at its resolved paths"
    echo "${CONTAINER_LOGS}" | grep -E "GeoLite2|Failed to open" || true
    exit 1
    ;;
esac
echo "  ok: boot log shows MMDB readers initialized, no missing/failed-open warnings"

echo "==> Docker smoke PASSED"
