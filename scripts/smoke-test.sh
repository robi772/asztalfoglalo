#!/usr/bin/env bash
# Smoke test: verifies that the expected build is running and that the
# business function (create and cancel a reservation) works end to end.
#
# Usage: smoke-test.sh <base-url> <expected-commit> [timeout-seconds]
set -euo pipefail

BASE_URL="${1:?base URL is required}"
EXPECTED_COMMIT="${2:?expected commit is required}"
TIMEOUT="${3:-60}"
BASE_URL="${BASE_URL%/}"

echo "Waiting for ${BASE_URL}/health to report commit ${EXPECTED_COMMIT} (max ${TIMEOUT}s)"
deadline=$((SECONDS + TIMEOUT))
health=""
until health="$(curl -fsS --max-time 10 "${BASE_URL}/health" 2>/dev/null)" \
  && grep -q "\"commit\":\"${EXPECTED_COMMIT}\"" <<<"${health}"; do
  if ((SECONDS >= deadline)); then
    echo "FAIL: expected commit not live after ${TIMEOUT}s. Last response: ${health:-<none>}" >&2
    exit 1
  fi
  sleep 5
done
echo "OK health: ${health}"

# A date far ahead keeps the test booking away from real reservations.
date="$(date -u -d '+300 days' +%F)"
body="{\"name\":\"Smoke test\",\"date\":\"${date}\",\"time\":\"11:00\",\"partySize\":1}"
response="$(curl -sS --max-time 10 -w '\n%{http_code}' -X POST \
  -H 'Content-Type: application/json' -d "${body}" "${BASE_URL}/api/reservations")"
status="${response##*$'\n'}"
payload="${response%$'\n'*}"
if [[ "${status}" != "201" ]]; then
  echo "FAIL: creating a reservation returned ${status}: ${payload}" >&2
  exit 1
fi
id="$(sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p' <<<"${payload}")"
echo "OK reservation created: ${payload}"

status="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X DELETE \
  "${BASE_URL}/api/reservations/${id}")"
if [[ "${status}" != "204" ]]; then
  echo "FAIL: cancelling reservation ${id} returned ${status}" >&2
  exit 1
fi
echo "OK reservation ${id} cancelled"
echo "Smoke test passed."
