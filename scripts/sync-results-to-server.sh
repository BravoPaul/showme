#!/usr/bin/env bash
set -euo pipefail

# 临时本机 -> 线上服务器增量同步脚本（Fuxi & Hermes 结果目录）
# 可通过环境变量覆盖：
#   REMOTE_HOST=volc-server
#   REMOTE_BASE_DIR=/root/apps/external-results
#   FUXI_OUTBOX_DIR=/Users/kun/antigravity/fuxi/outbox
#   HERMES_OUTBOX_DIR=/Users/kun/antigravity/hermes/outbox
#   SHOWME_BASE_URL=https://showme.datapartage.com
#   SHOWME_SESSION_FILE=/Users/kun/antigravity/showme/.showme-cli-session.json

REMOTE_HOST="${REMOTE_HOST:-volc-server}"
REMOTE_BASE_DIR="${REMOTE_BASE_DIR:-/root/apps/external-results}"
FUXI_OUTBOX_DIR="${FUXI_OUTBOX_DIR:-/Users/kun/antigravity/fuxi/outbox}"
HERMES_OUTBOX_DIR="${HERMES_OUTBOX_DIR:-/Users/kun/antigravity/hermes/outbox}"
SHOWME_BASE_URL="${SHOWME_BASE_URL:-https://showme.datapartage.com}"
SHOWME_SESSION_FILE="${SHOWME_SESSION_FILE:-/Users/kun/antigravity/showme/.showme-cli-session.json}"
TRIGGER_SYNC=0

for arg in "$@"; do
  case "$arg" in
    --trigger) TRIGGER_SYNC=1 ;;
    *) echo "Unknown argument: $arg" >&2; exit 1 ;;
  esac
done

echo "[sync] Ensuring remote directories on ${REMOTE_HOST}:${REMOTE_BASE_DIR}"
ssh "${REMOTE_HOST}" "mkdir -p '${REMOTE_BASE_DIR}/fuxi/outbox' '${REMOTE_BASE_DIR}/hermes/outbox'"

if [[ -d "${FUXI_OUTBOX_DIR}" ]]; then
  echo "[sync] Syncing Fuxi outbox: ${FUXI_OUTBOX_DIR}/ -> ${REMOTE_HOST}:${REMOTE_BASE_DIR}/fuxi/outbox/"
  rsync -az --exclude='.DS_Store' "${FUXI_OUTBOX_DIR}/" "${REMOTE_HOST}:${REMOTE_BASE_DIR}/fuxi/outbox/"
else
  echo "[sync] SKIP Fuxi (dir not found): ${FUXI_OUTBOX_DIR}"
fi

if [[ -d "${HERMES_OUTBOX_DIR}" ]]; then
  echo "[sync] Syncing Hermes outbox: ${HERMES_OUTBOX_DIR}/ -> ${REMOTE_HOST}:${REMOTE_BASE_DIR}/hermes/outbox/"
  rsync -az \
    --exclude='.DS_Store' \
    --exclude='human/zips/*.zip' \
    --exclude='.staging-*' \
    "${HERMES_OUTBOX_DIR}/" "${REMOTE_HOST}:${REMOTE_BASE_DIR}/hermes/outbox/"
else
  echo "[sync] SKIP Hermes (dir not found): ${HERMES_OUTBOX_DIR}"
fi

if [[ "${TRIGGER_SYNC}" -eq 1 ]]; then
  TOKEN="${SHOWME_TOKEN:-}"
  if [[ -z "${TOKEN}" && -f "${SHOWME_SESSION_FILE}" ]]; then
    TOKEN="$(node -e '
      const fs = require("fs");
      const raw = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const base = process.argv[2].replace(/\/+$/, "");
      const entry = raw[base] || raw[base + "/"] || {};
      process.stdout.write(entry.token || "");
    ' "${SHOWME_SESSION_FILE}" "${SHOWME_BASE_URL}")"
  fi
  if [[ -n "${TOKEN}" ]]; then
    echo "[sync] Triggering ShowMe external sync at ${SHOWME_BASE_URL}/api/admin/external-sync/run"
    curl -fsS -X POST \
      -H "Authorization: Bearer ${TOKEN}" \
      -H "Content-Type: application/json" \
      "${SHOWME_BASE_URL%/}/api/admin/external-sync/run"
    echo ""
  else
    echo "[sync] WARN: --trigger specified but no SHOWME_TOKEN or cached session token found."
  fi
fi

echo "[sync] Done."
