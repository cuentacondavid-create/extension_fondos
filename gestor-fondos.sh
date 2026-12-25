#!/usr/bin/env bash
set -Eeuo pipefail

# ============================================================================
# gestor-fondos.sh · Lanzador y gestor de Gestor de Fondos Indexados v4.7.0
# ============================================================================

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
APP_DIR="$(dirname -- "$SCRIPT_PATH")"
cd -- "$APP_DIR"

RUN_DIR="$APP_DIR/run"
LOG_DIR="$APP_DIR/logs"
BACKUP_DIR="$APP_DIR/backups"
DATA_DIR="$APP_DIR/data"
ENV_FILE="$APP_DIR/.env"
PID_FILE="$RUN_DIR/gestor.pid"
LOG_FILE="$LOG_DIR/server.log"
MAX_LOG_BYTES=$((5 * 1024 * 1024)) # 5 MiB

# Cargar .env de forma segura sin ejecutar código shell arbitrario
load_env() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  local line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]]; then
      key="${BASH_REMATCH[2]}"
      val="${BASH_REMATCH[3]}"
      val="${val#"${val%%[![:space:]]*}"}"
      if [[ "$val" =~ ^\"(.*)\"[[:space:]]*$ ]]; then
        val="${BASH_REMATCH[1]}"
      elif [[ "$val" =~ ^\'(.*)\'[[:space:]]*$ ]]; then
        val="${BASH_REMATCH[1]}"
      else
        val="${val%%[[:space:]]#*}"
        val="${val%"${val##*[![:space:]]}"}"
      fi
      # No sobrescribir variables ya definidas explícitamente en el entorno
      if [[ -z "${!key+x}" ]]; then
        export "$key=$val"
      fi
    fi
  done < "$file"
}

load_env "$ENV_FILE"

PORT="${PORT:-3000}"
if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  echo "ERROR: PORT inválido ('$PORT'). Debe estar entre 1 y 65535." >&2
  exit 1
fi
HOST="${HOST:-127.0.0.1}"
export PORT HOST

APP_URL="http://127.0.0.1:${PORT}"
HEALTH_URL="${APP_URL}/api/health"

ensure_dirs() {
  mkdir -p "$DATA_DIR" "$RUN_DIR" "$LOG_DIR" "$BACKUP_DIR"
  chmod 700 "$DATA_DIR" "$RUN_DIR" "$LOG_DIR" "$BACKUP_DIR" 2>/dev/null || true
}

resolve_server_cmd() {
  local tsx_loader="$APP_DIR/node_modules/tsx/dist/loader.mjs"
  local tsx_bin="$APP_DIR/node_modules/.bin/tsx"
  if [[ -f "$tsx_loader" ]]; then
    SERVER_CMD=(node --import tsx "$APP_DIR/server.ts")
  elif [[ -x "$tsx_bin" ]]; then
    SERVER_CMD=("$tsx_bin" "$APP_DIR/server.ts")
  else
    echo "ERROR: No se encontró 'tsx' en node_modules/. Ejecuta primero ./instalar-debian.sh" >&2
    exit 1
  fi
}

read_pid() {
  [[ -f "$PID_FILE" ]] || return 1
  local pid
  pid="$(tr -d '[:space:]' < "$PID_FILE" 2>/dev/null || true)"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  printf '%s' "$pid"
}

is_our_pid() {
  local pid="$1"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  if [[ -r "/proc/$pid/stat" ]]; then
    local state
    state="$(sed -n 's/.*) \([A-Z]\).*/\1/p' "/proc/$pid/stat" 2>/dev/null || true)"
    [[ "$state" == "Z" ]] && return 1
  fi
  if [[ -r "/proc/$pid/cmdline" ]]; then
    local cmdline
    cmdline="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
    [[ "$cmdline" == *"$APP_DIR/server.ts"* || "$cmdline" == *"server.ts"* ]] && return 0
    return 1
  fi
  return 0
}

is_port_in_use() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltnH "sport = :${port}" 2>/dev/null | grep -q .
    return $?
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import socket, sys; s = socket.socket(); s.settimeout(0.3); rc = s.connect_ex(("127.0.0.1", int(sys.argv[1]))); s.close(); sys.exit(0 if rc == 0 else 1)' "$port" 2>/dev/null
    return $?
  fi
  curl -fsS --max-time 1 "$HEALTH_URL" >/dev/null 2>&1
}

needs_build() {
  local index_html="$APP_DIR/dist/index.html"
  [[ ! -f "$index_html" ]] && return 0
  if [[ -d "$APP_DIR/src" ]] && [[ -n "$(find "$APP_DIR/src" -type f -newer "$index_html" -print -quit 2>/dev/null)" ]]; then
    return 0
  fi
  local f
  for f in "$APP_DIR/index.html" "$APP_DIR/package.json" "$APP_DIR/vite.config.ts"; do
    if [[ -f "$f" && "$f" -nt "$index_html" ]]; then
      return 0
    fi
  done
  return 1
}

rotate_log_if_needed() {
  [[ -f "$LOG_FILE" ]] || return 0
  local size
  size="$(stat -c%s "$LOG_FILE" 2>/dev/null || echo 0)"
  if (( size >= MAX_LOG_BYTES )); then
    [[ -f "${LOG_FILE}.2" ]] && mv -f "${LOG_FILE}.2" "${LOG_FILE}.3"
    [[ -f "${LOG_FILE}.1" ]] && mv -f "${LOG_FILE}.1" "${LOG_FILE}.2"
    mv -f "$LOG_FILE" "${LOG_FILE}.1"
    chmod 600 "${LOG_FILE}.1" 2>/dev/null || true
    echo "[$(date -Is)] Log rotado (> 5 MiB)." > "$LOG_FILE"
    chmod 600 "$LOG_FILE"
  fi
}

DESKTOP_APP="$APP_DIR/desktop-app.py"

has_native_window() {
  [[ -f "$DESKTOP_APP" ]] || return 1
  command -v python3 >/dev/null 2>&1 || return 1
  python3 -c "import gi; gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1')" >/dev/null 2>&1 && return 0
  python3 -c "import gi; gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.0')" >/dev/null 2>&1 && return 0
  return 1
}

open_app_if_possible() {
  local no_browser="$1"
  if (( no_browser == 0 )) && [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]]; then
    if has_native_window; then
      nohup python3 "$DESKTOP_APP" </dev/null >/dev/null 2>&1 &
      disown "$!" 2>/dev/null || true
    elif command -v xdg-open >/dev/null 2>&1; then
      nohup xdg-open "$APP_URL" </dev/null >/dev/null 2>&1 &
    fi
  fi
}

cmd_app() {
  if [[ -z "${DISPLAY:-}" && -z "${WAYLAND_DISPLAY:-}" ]]; then
    echo "ERROR: No hay sesión gráfica (\$DISPLAY/\$WAYLAND_DISPLAY) disponible." >&2
    exit 1
  fi
  if ! has_native_window; then
    echo "ERROR: Faltan GTK3/WebKit2GTK para la ventana nativa." >&2
    echo "Instálalos en Debian con: sudo apt update && sudo apt install -y python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1" >&2
    exit 1
  fi
  exec python3 "$DESKTOP_APP" "$@"
}

cmd_build() {
  ensure_dirs
  if [[ ! -d "$APP_DIR/node_modules" ]]; then
    echo "ERROR: Falta node_modules/. Ejecuta primero ./instalar-debian.sh" >&2
    exit 1
  fi
  echo "==> Compilando frontend de producción (npm run build)..."
  npm run build
}

cmd_start() {
  local no_browser=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --no-browser)
        no_browser=1
        ;;
      *)
        echo "ERROR: Opción no reconocida para 'start': $1" >&2
        exit 1
        ;;
    esac
    shift
  done

  ensure_dirs

  # Comprobar si ya está en ejecución
  local existing_pid=""
  if existing_pid="$(read_pid)"; then
    if is_our_pid "$existing_pid"; then
      echo "Gestor de Fondos Indexados ya está en ejecución (PID $existing_pid) · $APP_URL"
      open_app_if_possible "$no_browser"
      return 0
    else
      echo "AVISO: Se encontró un PID obsoleto ($existing_pid). Limpiando $PID_FILE."
      rm -f "$PID_FILE"
    fi
  fi

  # Comprobar si el puerto ya está ocupado por otro proceso
  if is_port_in_use "$PORT"; then
    echo "ERROR: El puerto $PORT ya está ocupado por otro proceso (¿servicio systemd activo?)." >&2
    echo "       Comprueba con: ss -ltnp 'sport = :$PORT'  o  systemctl --user status gestor-fondos.service" >&2
    exit 1
  fi

  resolve_server_cmd

  if needs_build; then
    echo "==> dist/ no existe o src/ es más reciente; ejecutando compilación..."
    cmd_build
  fi

  rotate_log_if_needed
  touch "$LOG_FILE"
  chmod 600 "$LOG_FILE"

  echo "==> Iniciando servidor en segundo plano (HOST=$HOST, PORT=$PORT, NODE_ENV=production)..."
  local pid=""
  (
    umask 077
    nohup env NODE_ENV=production HOST="$HOST" PORT="$PORT" "${SERVER_CMD[@]}" </dev/null >> "$LOG_FILE" 2>&1 &
    printf '%s\n' "$!" > "$PID_FILE"
  )
  pid="$(read_pid || true)"
  if [[ -z "$pid" ]] || ! kill -0 "$pid" 2>/dev/null; then
    echo "ERROR: No se pudo arrancar el servidor. Últimas líneas de $LOG_FILE:" >&2
    tail -n 40 "$LOG_FILE" >&2 || true
    rm -f "$PID_FILE"
    exit 1
  fi

  # Espera activa (polling hasta 15 s) a que /api/health devuelva HTTP 200
  local i code
  for (( i = 0; i < 60; i++ )); do
    if ! is_our_pid "$pid"; then
      echo "ERROR: El proceso $pid terminó prematuramente. Últimas líneas de $LOG_FILE:" >&2
      tail -n 40 "$LOG_FILE" >&2 || true
      rm -f "$PID_FILE"
      exit 1
    fi
    code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 1 "$HEALTH_URL" 2>/dev/null || echo "000")"
    if [[ "$code" == "200" ]]; then
      echo "OK: Servidor iniciado (PID $pid) · $APP_URL"
      open_app_if_possible "$no_browser"
      return 0
    fi
    sleep 0.25
  done

  echo "ERROR: Tiempo de espera agotado (15 s) esperando HTTP 200 en $HEALTH_URL." >&2
  echo "Últimas 40 líneas de $LOG_FILE:" >&2
  tail -n 40 "$LOG_FILE" >&2 || true
  if is_our_pid "$pid"; then
    kill -TERM "$pid" 2>/dev/null || true
    sleep 1
    kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
  exit 1
}

cmd_stop() {
  local pid=""
  if ! pid="$(read_pid)"; then
    rm -f "$PID_FILE"
    echo "Gestor de Fondos Indexados no está en ejecución (sin archivo PID)."
    return 0
  fi

  if ! is_our_pid "$pid"; then
    echo "Gestor de Fondos Indexados no está en ejecución (PID $pid obsoleto). Limpiando $PID_FILE."
    rm -f "$PID_FILE"
    return 0
  fi

  echo "==> Deteniendo servidor (PID $pid) con SIGTERM..."
  kill -TERM "$pid" 2>/dev/null || true

  local i
  for (( i = 0; i < 32; i++ )); do
    if ! is_our_pid "$pid"; then
      rm -f "$PID_FILE"
      echo "OK: Servidor detenido correctamente."
      return 0
    fi
    sleep 0.25
  done

  echo "AVISO: El proceso $pid no respondió tras 8 s; enviando SIGKILL..." >&2
  kill -KILL "$pid" 2>/dev/null || true
  for (( i = 0; i < 8; i++ )); do
    is_our_pid "$pid" || break
    sleep 0.25
  done
  rm -f "$PID_FILE"
  echo "OK: Proceso finalizado y $PID_FILE eliminado."
}

cmd_restart() {
  cmd_stop
  cmd_start "$@"
}

cmd_status() {
  local pid="" running=0
  if pid="$(read_pid)" && is_our_pid "$pid"; then
    running=1
  fi

  local health_code health_body
  health_body="$(curl -sS --max-time 2 -w $'\n%{http_code}' "$HEALTH_URL" 2>/dev/null || printf '\n000')"
  health_code="${health_body##*$'\n'}"
  health_body="${health_body%$'\n'*}"

  if (( running == 1 )); then
    local rss_kb ram_mb uptime
    rss_kb="$(ps -o rss= -p "$pid" 2>/dev/null | tr -d '[:space:]' || echo 0)"
    ram_mb="$(awk -v kb="${rss_kb:-0}" 'BEGIN { printf "%.1f", kb / 1024 }')"
    uptime="$(ps -o etime= -p "$pid" 2>/dev/null | xargs || echo "N/D")"
    echo "Estado:  ACTIVO"
    echo "PID:     $pid"
    echo "RAM:     ${ram_mb} MiB"
    echo "Uptime:  $uptime"
    echo "URL:     $APP_URL"
    echo "Health:  HTTP $health_code ${health_body:-}"
    return 0
  fi

  echo "Estado:  DETENIDO (sin proceso gestionado por PID file)"
  if [[ -f "$PID_FILE" ]]; then
    echo "Aviso:   Archivo PID obsoleto presente ($PID_FILE)."
  fi
  if [[ "$health_code" == "200" ]]; then
    echo "Nota:    Otro proceso responde en $HEALTH_URL (HTTP 200 ${health_body:-})."
  else
    echo "Health:  HTTP $health_code"
  fi
  return 3
}

cmd_logs() {
  ensure_dirs
  touch "$LOG_FILE"
  chmod 600 "$LOG_FILE"
  exec tail -n 80 -f "$LOG_FILE"
}

cmd_dev() {
  ensure_dirs
  resolve_server_cmd
  echo "==> Arrancando en modo desarrollo (primer plano) en http://${HOST}:${PORT} ..."
  export NODE_ENV=development
  exec "${SERVER_CMD[@]}"
}

cmd_backup() {
  if [[ ! -d "$DATA_DIR" ]]; then
    echo "ERROR: No existe el directorio $DATA_DIR." >&2
    exit 1
  fi
  if ! command -v tar >/dev/null 2>&1; then
    echo "ERROR: 'tar' no está instalado. Instálalo con: sudo apt install -y tar" >&2
    exit 1
  fi
  ensure_dirs
  local ts target tmp size
  ts="$(date +%Y%m%d-%H%M%S)"
  target="$BACKUP_DIR/data-${ts}.tar.gz"
  tmp="${target}.tmp.$$"
  (
    umask 077
    tar -C "$APP_DIR" -czf "$tmp" data
    chmod 600 "$tmp"
  )
  mv -f "$tmp" "$target"
  size="$(du -h "$target" | awk '{print $1}')"
  echo "OK: Copia de seguridad creada: $target ($size, permiso 600)"
}

cmd_help() {
  cat <<EOF
Gestor de Fondos Indexados v4.7.0 · Control en Linux Debian

Uso: ./gestor-fondos.sh <comando> [opciones]

Comandos:
  start [--no-browser]   Arranca en 2º plano y abre la ventana nativa (sin navegador)
  app [--keep-server]    Abre directamente la ventana nativa GTK3 + WebKit2GTK
  stop                   Detiene el servidor con SIGTERM (timeout 8 s antes de SIGKILL)
  restart [--no-browser] Reinicia el servidor
  status                 Muestra estado del PID, RAM, uptime y respuesta de /api/health
  logs                   Muestra y sigue logs/server.log (tail -n 80 -f)
  build                  Fuerza la compilación del frontend (npm run build)
  dev                    Arranca en primer plano en modo desarrollo con Vite
  backup                 Crea backup comprimido data-YYYYMMDD-HHMMSS.tar.gz (permiso 600)
  help                   Muestra esta ayuda

Sin argumentos equivale a: start
EOF
}

ACTION="${1:-start}"
if [[ $# -gt 0 ]]; then
  if [[ "$ACTION" == "--no-browser" ]]; then
    ACTION="start"
  else
    shift
  fi
fi

case "$ACTION" in
  start)   cmd_start "$@" ;;
  app)     cmd_app "$@" ;;
  stop)    cmd_stop ;;
  restart) cmd_restart "$@" ;;
  status)  cmd_status ;;
  logs)    cmd_logs ;;
  build)   cmd_build ;;
  dev)     cmd_dev ;;
  backup)  cmd_backup ;;
  help|-h|--help) cmd_help ;;
  *)
    echo "ERROR: Comando desconocido: $ACTION" >&2
    cmd_help >&2
    exit 1
    ;;
esac
