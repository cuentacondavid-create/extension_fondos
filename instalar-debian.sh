#!/usr/bin/env bash
set -Eeuo pipefail

# ============================================================================
# instalar-debian.sh · Instalador de Gestor de Fondos Indexados v4.7.0 (Debian)
# ============================================================================

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
APP_DIR="$(dirname -- "$SCRIPT_PATH")"
cd -- "$APP_DIR"

SERVICE_NAME="gestor-fondos.service"
DESKTOP_NAME="gestor-fondos.desktop"
INSTALL_DESKTOP=0
INSTALL_AUTOSTART=0
INSTALL_SYSTEMD=0

usage() {
  cat <<'EOF'
Uso: ./instalar-debian.sh [opciones]

Opciones:
  --desktop    Instala icono y lanzador de app independiente en ~/.local/share/applications/
  --autostart  Abre la ventana nativa automáticamente al iniciar sesión gráfica
  --systemd    Instala y habilita un servicio de usuario systemd en segundo plano
  -h, --help   Muestra esta ayuda
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --desktop)
      INSTALL_DESKTOP=1
      ;;
    --autostart)
      INSTALL_AUTOSTART=1
      ;;
    --systemd)
      INSTALL_SYSTEMD=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Opción desconocida: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

echo "==> Directorio del proyecto: $APP_DIR"

# 1. Comprobar dependencias del sistema en Debian
missing_bins=()
missing_apt=()
for pair in "node:nodejs" "npm:npm" "curl:curl"; do
  bin="${pair%%:*}"
  pkg="${pair##*:}"
  if ! command -v "$bin" >/dev/null 2>&1; then
    missing_bins+=("$bin")
    missing_apt+=("$pkg")
  fi
done

if (( ${#missing_bins[@]} > 0 )); then
  echo "ERROR: Faltan dependencias del sistema: ${missing_bins[*]}" >&2
  echo "Instálalas en Debian con:" >&2
  echo "  sudo apt update && sudo apt install -y ${missing_apt[*]}" >&2
  exit 1
fi

if ! command -v tar >/dev/null 2>&1; then
  echo "AVISO: 'tar' no está instalado (necesario para './gestor-fondos.sh backup')." >&2
  echo "       Instálalo con: sudo apt update && sudo apt install -y tar" >&2
fi

NODE_VERSION="$(node -v)"
if ! node -e '
  const [maj, min] = process.versions.node.split(".").map(Number);
  const ok = (maj === 20 && min >= 19) || (maj === 22 && min >= 12) || maj > 22;
  process.exit(ok ? 0 : 1);
'; then
  echo "ERROR: Se requiere Node.js >= 20.19.0 (rama 20.x) o >= 22.12.0. Detectado: $NODE_VERSION" >&2
  echo "En Debian puedes actualizar Node.js desde repositorios oficiales de NodeSource o Debian testing/backports." >&2
  exit 1
fi
echo "==> Node.js $NODE_VERSION | npm $(npm -v) | curl OK"

# 2. Instalar dependencias Node.js
echo "==> Instalando dependencias Node.js..."
if [[ -f "$APP_DIR/package-lock.json" ]]; then
  npm ci
else
  npm install
fi

# 3. Compilar frontend de producción
echo "==> Compilando frontend de producción (dist/)..."
npm run build

# 4. Crear .env desde .env.example solo si no existe (jamás sobrescribir)
if [[ ! -f "$APP_DIR/.env" ]]; then
  if [[ -f "$APP_DIR/.env.example" ]]; then
    install -m 600 "$APP_DIR/.env.example" "$APP_DIR/.env"
    echo "==> Creado .env a partir de .env.example (permiso 600)."
  else
    echo "AVISO: No se encontró .env.example; no se creó .env." >&2
  fi
else
  chmod 600 "$APP_DIR/.env"
  echo "==> Se conserva el archivo .env existente (permiso 600 verificado)."
fi

# 5. Crear directorios persistentes y de ejecución con permisos seguros
mkdir -p "$APP_DIR/data" "$APP_DIR/logs" "$APP_DIR/run" "$APP_DIR/backups"
chmod 700 "$APP_DIR/data" "$APP_DIR/logs" "$APP_DIR/run" "$APP_DIR/backups"

# 6. Asegurar permisos de ejecución en scripts del proyecto
find "$APP_DIR" -maxdepth 1 -type f -name '*.sh' -exec chmod +x {} +
[[ -f "$APP_DIR/desktop-app.py" ]] && chmod +x "$APP_DIR/desktop-app.py"
echo "==> Permisos de ejecución y directorios seguros configurados."

# Helper de escape para Exec= en archivos .desktop (comillas dobles freedesktop)
escape_desktop_arg() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//\`/\\\`}"
  s="${s//\$/\\\$}"
  s="${s//%/%%}"
  printf '%s' "$s"
}

# Helper de escape para argumentos entre comillas dobles en systemd ExecStart=
escape_systemd_arg() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//%/%%}"
  s="${s//\$/\$\$}"
  printf '%s' "$s"
}

# Helper de escape para directivas systemd que aceptan ruta literal (sin comillas)
escape_systemd_path() {
  local s="$1"
  s="${s//%/%%}"
  printf '%s' "$s"
}

# Comprobar GTK3 + WebKit2GTK si se solicita interfaz gráfica independiente
if (( INSTALL_DESKTOP == 1 || INSTALL_AUTOSTART == 1 )); then
  if ! command -v python3 >/dev/null 2>&1 || ! python3 -c "import gi; gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1')" >/dev/null 2>&1; then
    echo "AVISO: Faltan dependencias para la ventana nativa independiente (GTK3 + WebKit2GTK 4.1)." >&2
    echo "       Instálalas en Debian con:" >&2
    echo "       sudo apt update && sudo apt install -y python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1" >&2
  fi
fi

# 7. Opción --desktop: icono SVG + lanzador nativo en ~/.local/share/applications/
if (( INSTALL_DESKTOP == 1 || INSTALL_AUTOSTART == 1 )); then
  ICON_SRC="$APP_DIR/assets/gestor-fondos.svg"
  ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
  ICON_DEST="$ICON_DIR/gestor-fondos.svg"
  if [[ -f "$ICON_SRC" ]]; then
    mkdir -p "$ICON_DIR"
    install -m 644 "$ICON_SRC" "$ICON_DEST"
    if command -v gtk-update-icon-cache >/dev/null 2>&1; then
      gtk-update-icon-cache -f -t "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" >/dev/null 2>&1 || true
    fi
    echo "==> Icono instalado en: $ICON_DEST"
  fi
fi

if (( INSTALL_DESKTOP == 1 )); then
  DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  DESKTOP_FILE="$DESKTOP_DIR/$DESKTOP_NAME"
  mkdir -p "$DESKTOP_DIR"
  EXEC_ESCAPED="$(escape_desktop_arg "$APP_DIR/gestor-fondos.sh")"
  PATH_ESCAPED="${APP_DIR//%/%%}"

  cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Gestor de Fondos Indexados
GenericName=Gestor de Carteras Indexadas
Comment=Aplicación independiente v4.7.0 (Swedroe 5/25, FIFO, Núcleo-Satélite)
Exec="${EXEC_ESCAPED}" app
Path=${PATH_ESCAPED}
Icon=gestor-fondos
Terminal=false
Categories=Office;Finance;
StartupNotify=true
StartupWMClass=es.local.gestorfondos
EOF
  chmod 644 "$DESKTOP_FILE"

  if command -v desktop-file-validate >/dev/null 2>&1; then
    desktop-file-validate "$DESKTOP_FILE" || true
  fi
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true
  fi
  echo "==> Lanzador de aplicación instalado en: $DESKTOP_FILE"
fi

# 7b. Opción --autostart: arranque automático al iniciar sesión gráfica
if (( INSTALL_AUTOSTART == 1 )); then
  AUTOSTART_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
  AUTOSTART_FILE="$AUTOSTART_DIR/$DESKTOP_NAME"
  mkdir -p "$AUTOSTART_DIR"
  EXEC_ESCAPED="$(escape_desktop_arg "$APP_DIR/gestor-fondos.sh")"
  PATH_ESCAPED="${APP_DIR//%/%%}"

  cat > "$AUTOSTART_FILE" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Gestor de Fondos Indexados
Comment=Inicia la ventana independiente al arrancar sesión en Debian
Exec="${EXEC_ESCAPED}" app
Path=${PATH_ESCAPED}
Icon=gestor-fondos
Terminal=false
Categories=Office;Finance;
StartupNotify=false
StartupWMClass=es.local.gestorfondos
X-GNOME-Autostart-enabled=true
X-GNOME-Autostart-Delay=3
EOF
  chmod 644 "$AUTOSTART_FILE"

  if command -v desktop-file-validate >/dev/null 2>&1; then
    desktop-file-validate "$AUTOSTART_FILE" || true
  fi
  echo "==> Arranque automático instalado en: $AUTOSTART_FILE"
fi

# 8. Opción --systemd: servicio de usuario en segundo plano
if (( INSTALL_SYSTEMD == 1 )); then
  SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  SERVICE_FILE="$SYSTEMD_DIR/$SERVICE_NAME"
  mkdir -p "$SYSTEMD_DIR"

  NODE_BIN="$(command -v node)"
  TSX_LOADER="$APP_DIR/node_modules/tsx/dist/loader.mjs"
  TSX_BIN="$APP_DIR/node_modules/.bin/tsx"

  NODE_ESC="$(escape_systemd_arg "$NODE_BIN")"
  SERVER_ESC="$(escape_systemd_arg "$APP_DIR/server.ts")"
  APP_DIR_PATH_ESC="$(escape_systemd_path "$APP_DIR")"

  if [[ -f "$TSX_LOADER" ]]; then
    EXEC_START="\"${NODE_ESC}\" --import tsx \"${SERVER_ESC}\""
  elif [[ -x "$TSX_BIN" ]]; then
    TSX_BIN_ESC="$(escape_systemd_arg "$TSX_BIN")"
    EXEC_START="\"${TSX_BIN_ESC}\" \"${SERVER_ESC}\""
  else
    echo "ERROR: No se encontró tsx local en node_modules/. No se puede crear el servicio systemd." >&2
    exit 1
  fi

  NODE_DIR_ESC="$(escape_systemd_path "$(dirname -- "$NODE_BIN")")"
  cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=Gestor de Fondos Indexados v4.7.0
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR_PATH_ESC}
Environment=NODE_ENV=production
Environment=PATH=${NODE_DIR_ESC}:/usr/local/bin:/usr/bin:/bin
EnvironmentFile=-${APP_DIR_PATH_ESC}/.env
ExecStart=${EXEC_START}
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=10
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
EOF
  chmod 644 "$SERVICE_FILE"

  if command -v systemctl >/dev/null 2>&1; then
    if systemctl --user daemon-reload && systemctl --user enable --now "$SERVICE_NAME"; then
      echo "==> Servicio systemd de usuario instalado, habilitado e iniciado: $SERVICE_NAME"
      echo "    Estado: systemctl --user status $SERVICE_NAME"
      echo "    Logs:   journalctl --user -u $SERVICE_NAME -f"
    else
      echo "AVISO: Archivo de unidad creado en $SERVICE_FILE, pero no se pudo activar la sesión de usuario systemd." >&2
      echo "       Ejecuta manualmente en tu sesión gráfica: systemctl --user daemon-reload && systemctl --user enable --now $SERVICE_NAME" >&2
    fi
  else
    echo "AVISO: 'systemctl' no está disponible; unidad escrita en $SERVICE_FILE." >&2
  fi
fi

echo "==> Instalación completada correctamente."
echo "    Inicio manual: ./gestor-fondos.sh start"
echo "    Ayuda:         ./gestor-fondos.sh help"
