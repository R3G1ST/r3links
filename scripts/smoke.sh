#!/usr/bin/env bash
set -euo pipefail

# Проверка живого деплоя.
#   PUBLIC_BASE=https://s.qmbox.ru ADMIN_BASE=https://r3.qmbox.ru ADMIN_KEY=... ./scripts/smoke.sh
: "${PUBLIC_BASE:?укажите PUBLIC_BASE}"
: "${ADMIN_BASE:?укажите ADMIN_BASE}"
: "${ADMIN_KEY:?укажите ADMIN_KEY}"

PUBLIC="${PUBLIC_BASE%/}"
ADMIN="${ADMIN_BASE%/}"
API="${ADMIN}/api"
AUTH="Authorization: Bearer ${ADMIN_KEY}"

pass() { printf '  ok  %s\n' "$1"; }
fail() { printf '  !!  %s\n' "$1" >&2; exit 1; }

echo "Проверяю ${PUBLIC} и ${ADMIN}"

curl -fsS "${PUBLIC}/health" | grep -q '"ok":true' && pass "health" || fail "health"

created="$(curl -fsS -X POST "${API}/links" \
  -H "${AUTH}" -H 'Content-Type: application/json' \
  -d '{"url":"https://reload23.ru/","slug":"smoke-test","note":"smoke"}')"

id="$(printf '%s' "$created" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')"
short="$(printf '%s' "$created" | python3 -c 'import json,sys; print(json.load(sys.stdin)["shortUrl"])')"
pass "создание ${short}"

code="$(curl -s -o /dev/null -w '%{http_code}' "${short}")"
[ "$code" = "302" ] && pass "редирект 302" || fail "редирект: ${code}"

curl -fsS "${API}/links/${id}/clicks" -H "${AUTH}" | grep -q '"total":1' \
  && pass "статистика" || fail "статистика"

curl -fsS "${API}/links/${id}/qr.svg" -H "${AUTH}" | grep -q '<svg' \
  && pass "QR" || fail "QR"

curl -fsS -X DELETE "${API}/links/${id}" -H "${AUTH}" >/dev/null
pass "удаление"

echo "Всё работает."
