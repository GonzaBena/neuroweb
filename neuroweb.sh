#!/usr/bin/env bash
set -euo pipefail

# Directorio raíz del proyecto Neuroweb
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${ROOT_DIR}/data"
PID_FILE="${DATA_DIR}/neuroweb.pid"
LOG_FILE="${DATA_DIR}/neuroweb.log"
PORT="${PORT:-3434}"

mkdir -p "${DATA_DIR}"

is_running() {
  if [[ -f "${PID_FILE}" ]]; then
    local pid
    pid="$(cat "${PID_FILE}")"
    if [[ -n "${pid}" ]] && kill -0 "${pid}" 2>/dev/null; then
      return 0
    fi
  fi
  local found_pid
  found_pid="$(pgrep -f "node ${ROOT_DIR}/server/index.mjs" | head -n1 || true)"
  if [[ -n "${found_pid}" ]]; then
    echo "${found_pid}" > "${PID_FILE}"
    return 0
  fi
  return 1
}

get_lan_ip() {
  ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1 || echo "127.0.0.1"
}

start_server() {
  if is_running; then
    local pid
    pid="$(cat "${PID_FILE}")"
    echo "✅ Neuroweb ya está corriendo (PID: ${pid})"
    show_urls
    return 0
  fi

  echo "🚀 Iniciando Neuroweb en segundo plano..."
  cd "${ROOT_DIR}"
  if command -v setsid >/dev/null 2>&1; then
    setsid env PORT="${PORT}" node "${ROOT_DIR}/server/index.mjs" >> "${LOG_FILE}" 2>&1 < /dev/null &
  else
    nohup env PORT="${PORT}" node "${ROOT_DIR}/server/index.mjs" >> "${LOG_FILE}" 2>&1 < /dev/null &
  fi
  local pid=$!
  disown "${pid}" 2>/dev/null || true
  echo "${pid}" > "${PID_FILE}"

  # Esperar brevemente para verificar que no falló al arrancar
  sleep 0.6
  if is_running; then
    echo "✅ Neuroweb quedó corriendo en segundo plano (PID: ${pid})"
    show_urls
    echo "📄 Logs: ${LOG_FILE}"
  else
    echo "❌ Error al iniciar Neuroweb. Revisa los logs:"
    tail -n 20 "${LOG_FILE}" || true
    rm -f "${PID_FILE}"
    exit 1
  fi
}

stop_server() {
  if ! is_running; then
    echo "ℹ️  Neuroweb no está corriendo."
    rm -f "${PID_FILE}"
    return 0
  fi

  local pid
  pid="$(cat "${PID_FILE}")"
  echo "🛑 Deteniendo Neuroweb (PID: ${pid})..."
  kill "${pid}" 2>/dev/null || true

  for _ in {1..15}; do
    if ! kill -0 "${pid}" 2>/dev/null; then
      break
    fi
    sleep 0.2
  done

  if kill -0 "${pid}" 2>/dev/null; then
    kill -9 "${pid}" 2>/dev/null || true
  fi

  rm -f "${PID_FILE}"
  echo "✅ Neuroweb detenido."
}

show_urls() {
  local lan_ip
  lan_ip="$(get_lan_ip)"
  echo "   🌐 Local:        http://localhost:${PORT}"
  echo "   📱 Red Wi-Fi:    http://${lan_ip}:${PORT}"
}

status_server() {
  if is_running; then
    local pid
    pid="$(cat "${PID_FILE}")"
    echo "🟢 Neuroweb está ACTIVO (PID: ${pid})"
    show_urls
    echo "📄 Logs: ${LOG_FILE}"
  else
    echo "🔴 Neuroweb está DETENIDO"
    return 1
  fi
}

logs_server() {
  touch "${LOG_FILE}"
  tail -n 50 -f "${LOG_FILE}"
}

run_foreground() {
  cd "${ROOT_DIR}"
  exec env PORT="${PORT}" node "${ROOT_DIR}/server/index.mjs"
}

case "${1:-start}" in
  start)
    start_server
    ;;
  stop)
    stop_server
    ;;
  restart)
    stop_server
    start_server
    ;;
  status)
    status_server
    ;;
  logs)
    logs_server
    ;;
  fg|foreground)
    run_foreground
    ;;
  *)
    echo "Uso: $0 {start|stop|restart|status|logs|fg}"
    exit 1
    ;;
esac
