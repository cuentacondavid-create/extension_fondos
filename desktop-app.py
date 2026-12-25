#!/usr/bin/env python3
# ==============================================================================
# desktop-app.py · Ventana nativa Linux Debian (GTK3 + WebKit2GTK 4.1)
# Gestor de Fondos Indexados v4.7.0 — Sin depender del navegador
# ==============================================================================
import html
import json
import os
import re
import signal
import subprocess
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request

# Configuración de renderizado WebKit2GTK antes de cargar gi
os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
if os.environ.get("GF_FORCE_SOFTWARE_RENDER") == "1":
    os.environ.setdefault("WEBKIT_DISABLE_COMPOSITING_MODE", "1")

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
for _wk_ver in ("4.1", "4.0"):
    try:
        gi.require_version("WebKit2", _wk_ver)
        break
    except ValueError:
        continue

from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402

SCRIPT_PATH = os.path.realpath(__file__)
APP_DIR = os.path.dirname(SCRIPT_PATH)
ICON_PATH = os.path.join(APP_DIR, "assets", "gestor-fondos.svg")
MANAGER_SCRIPT = os.path.join(APP_DIR, "gestor-fondos.sh")
LOG_PATH = os.path.join(APP_DIR, "logs", "server.log")
ENV_PATH = os.path.join(APP_DIR, ".env")
EXPECTED_VERSION = "4.7.0"
APP_ID = "es.local.gestorfondos"


def load_env_file(path: str):
    """Carga .env de forma segura sin sobrescribir variables ya exportadas."""
    if not os.path.isfile(path):
        return
    pattern = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$")
    try:
        with open(path, "r", encoding="utf-8") as f:
            for raw_line in f:
                line = raw_line.rstrip("\r\n")
                if not line.strip() or line.lstrip().startswith("#"):
                    continue
                m = pattern.match(line)
                if not m:
                    continue
                key, val = m.group(1), m.group(2).lstrip()
                if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                    val = val[1:-1]
                else:
                    val = re.split(r"\s+#", val, maxsplit=1)[0].rstrip()
                os.environ.setdefault(key, val)
    except OSError:
        pass


load_env_file(ENV_PATH)

RAW_PORT = os.environ.get("PORT", "3000").strip()
PORT = RAW_PORT if RAW_PORT.isdigit() and 1 <= int(RAW_PORT) <= 65535 else "3000"
BIND_HOST = os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1"
CONNECT_HOST = "127.0.0.1" if BIND_HOST in ("0.0.0.0", "::", "") else BIND_HOST
APP_URL = f"http://{CONNECT_HOST}:{PORT}"
HEALTH_URL = f"{APP_URL}/api/health"
PROFILE_DIR = os.path.join(GLib.get_user_cache_dir(), "gestor-fondos-indexados")
KEEP_SERVER = "--keep-server" in sys.argv[1:]


def inspect_server():
    """Devuelve (reachable, valid, info) para el servidor HTTP en APP_URL."""
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=1.2) as resp:
            if resp.status != 200:
                return True, False, {"reason": f"/api/health devolvió HTTP {resp.status}"}
            health = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        return True, False, {"reason": f"/api/health devolvió HTTP {err.code}"}
    except Exception:
        return False, False, {}

    running_dir = health.get("dir")
    same_dir = (
        not running_dir
        or os.path.realpath(str(running_dir)) == os.path.realpath(APP_DIR)
    )
    same_ver = health.get("version") == EXPECTED_VERSION
    valid = bool(health.get("ok")) and same_dir and same_ver
    info = {
        "version": health.get("version") or "desconocida",
        "dir": running_dir or "desconocida",
        "expected_dir": APP_DIR,
        "reason": health.get("reason") or "",
    }
    return True, valid, info


def tail_server_log(lines: int = 30) -> str:
    if not os.path.isfile(LOG_PATH):
        return "(sin registro en logs/server.log)"
    try:
        with open(LOG_PATH, "r", encoding="utf-8", errors="replace") as f:
            data = f.read().splitlines()
        return "\n".join(data[-lines:])
    except OSError as err:
        return f"(no se pudo leer logs/server.log: {err})"


def start_backend():
    """Asegura el backend local usando gestor-fondos.sh. Devuelve (status, info)."""
    reachable, valid, info = inspect_server()
    if reachable:
        return ("attached", info) if valid else ("conflict", info)

    try:
        proc = subprocess.run(
            ["bash", MANAGER_SCRIPT, "start", "--no-browser"],
            cwd=APP_DIR,
            capture_output=True,
            text=True,
            timeout=35,
        )
    except Exception as err:
        return ("error", {"message": str(err), "log": tail_server_log()})

    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        return (
            "error",
            {"message": detail or f"Código de salida {proc.returncode}", "log": tail_server_log()},
        )

    reachable, valid, info = inspect_server()
    if reachable and valid:
        return ("started", info)
    if reachable:
        return ("conflict", info)
    return ("error", {"message": "El servidor no respondió en /api/health.", "log": tail_server_log()})


def stop_backend():
    """Detiene el backend iniciado por esta ventana."""
    try:
        subprocess.run(
            ["bash", MANAGER_SCRIPT, "stop"],
            cwd=APP_DIR,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=12,
        )
    except Exception:
        pass


def open_external(uri: str):
    if uri and uri.startswith(("http://", "https://")):
        subprocess.Popen(
            ["xdg-open", uri],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )


def _page_shell(title: str, body_html: str, border_color: str = "#1e3a5f") -> str:
    return f"""<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>{html.escape(title)}</title>
<style>
  html, body {{ margin: 0; height: 100%; background: #080d14; color: #e2e8f0;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }}
  .wrap {{ display: flex; align-items: center; justify-content: center; min-height: 100%; padding: 28px; box-sizing: border-box; }}
  .card {{ background: #0f1722; border: 1px solid {border_color}; border-radius: 14px;
    padding: 28px 32px; max-width: 720px; width: 100%; box-shadow: 0 20px 60px rgba(0,0,0,.45); line-height: 1.55; }}
  h2 {{ margin: 0 0 10px; font-size: 20px; }}
  p {{ color: #cbd5e1; margin: 10px 0; }}
  code, pre {{ background: #080d14; border: 1px solid #1e293b; border-radius: 6px; color: #7dd3fc; font-family: monospace; }}
  code {{ padding: 2px 6px; }}
  pre {{ padding: 12px; overflow-x: auto; font-size: 12px; white-space: pre-wrap; max-height: 260px; }}
  a.btn {{ display: inline-block; margin-top: 14px; background: #0284c7; color: #fff;
    padding: 9px 18px; border-radius: 8px; text-decoration: none; font-weight: 600; }}
  .spinner {{ width: 32px; height: 32px; border: 3px solid #1e293b; border-top-color: #10b981;
    border-radius: 50%; animation: spin 0.8s linear infinite; margin-bottom: 14px; }}
  @keyframes spin {{ to {{ transform: rotate(360deg); }} }}
</style>
</head>
<body><div class="wrap"><div class="card">{body_html}</div></div></body>
</html>"""


class GestorFondosWindow(Gtk.ApplicationWindow):
    def __init__(self, app: Gtk.Application):
        super().__init__(application=app, title="Gestor de Fondos Indexados")
        self.owns_server = False
        self._connecting = False

        self.set_default_size(1360, 860)
        self.set_position(Gtk.WindowPosition.CENTER)
        self.set_wmclass("es.local.gestorfondos", "es.local.gestorfondos")
        if os.path.isfile(ICON_PATH):
            try:
                self.set_icon_from_file(ICON_PATH)
            except GLib.Error:
                pass

        os.makedirs(PROFILE_DIR, exist_ok=True)
        data_manager = WebKit2.WebsiteDataManager(
            base_data_directory=os.path.join(PROFILE_DIR, "data"),
            base_cache_directory=os.path.join(PROFILE_DIR, "cache"),
        )
        context = WebKit2.WebContext.new_with_website_data_manager(data_manager)
        context.connect("download-started", self._on_download_started)

        settings = WebKit2.Settings()
        settings.set_enable_javascript(True)
        settings.set_enable_developer_extras(True)

        self.webview = WebKit2.WebView.new_with_context(context)
        self.webview.set_settings(settings)
        self.webview.set_background_color(Gdk.RGBA(0.031, 0.051, 0.078, 1.0))

        self.webview.connect("decide-policy", self._on_decide_policy)
        self.webview.connect("create", self._on_create_window)
        self.webview.connect("load-failed", self._on_load_failed)

        self.add(self.webview)
        self.connect("key-press-event", self._on_key_press)
        self.connect("destroy", self._on_destroy)

        self._boot_async()

    def _show_loading(self):
        body = (
            '<div class="spinner"></div>'
            '<h2>Iniciando Gestor de Fondos Indexados...</h2>'
            f'<p>Arrancando el motor local en <code>{html.escape(APP_URL)}</code>. '
            'Un momento, por favor.</p>'
        )
        self.webview.load_html(_page_shell("Iniciando...", body), APP_URL)

    def _show_conflict(self, info: dict):
        ver = html.escape(str(info.get("version", "desconocida")))
        rdir = html.escape(str(info.get("dir", "desconocida")))
        edir = html.escape(APP_DIR)
        reason = html.escape(str(info.get("reason", "")))
        extra = f"<p><strong>Detalle:</strong> {reason}</p>" if reason else ""
        body = (
            f'<h2 style="color:#fbbf24">El puerto {html.escape(PORT)} está ocupado por otra instancia</h2>'
            f'<p>Se detectó un servicio en <code>{html.escape(APP_URL)}</code> que no coincide con esta aplicación.</p>'
            f'<ul><li><strong>Carpeta esperada:</strong> <code>{edir}</code> (v{EXPECTED_VERSION})</li>'
            f'<li><strong>Instancia detectada:</strong> <code>{rdir}</code> (v{ver})</li></ul>'
            f'{extra}'
            '<p>Detén la instancia anterior o revisa el servicio systemd:</p>'
            f'<pre>systemctl --user status gestor-fondos.service\n"{edir}/gestor-fondos.sh" stop</pre>'
            '<a class="btn" href="gf://retry">Reintentar conexión</a>'
        )
        self.webview.load_html(_page_shell("Conflicto de puerto", body, "#f59e0b"), APP_URL)

    def _show_error(self, info: dict):
        msg = html.escape(str(info.get("message", "Error desconocido")))
        log = html.escape(str(info.get("log", "")))
        body = (
            '<h2 style="color:#f87171">No se pudo iniciar el motor local</h2>'
            f'<p>{msg}</p>'
            f'<pre>{log}</pre>'
            '<a class="btn" href="gf://retry">Reintentar</a>'
        )
        self.webview.load_html(_page_shell("Error al iniciar", body, "#ef4444"), APP_URL)

    def _boot_async(self):
        if self._connecting:
            return
        self._connecting = True
        self._show_loading()

        def worker():
            status, info = start_backend()
            GLib.idle_add(self._on_boot_done, status, info)

        threading.Thread(target=worker, daemon=True).start()

    def _on_boot_done(self, status: str, info: dict):
        self._connecting = False
        if status == "started":
            self.owns_server = not KEEP_SERVER
            self.webview.load_uri(APP_URL)
        elif status == "attached":
            self.owns_server = False
            self.webview.load_uri(APP_URL)
        elif status == "conflict":
            self._show_conflict(info)
        else:
            self._show_error(info)
        return GLib.SOURCE_REMOVE

    def _on_load_failed(self, _webview, _load_event, failing_uri, error):
        if error is not None:
            msg = str(error.message if hasattr(error, "message") else error).lower()
            if "cancel" in msg:
                return True
        if failing_uri and failing_uri.startswith(APP_URL):
            self._show_error({"message": str(error), "log": tail_server_log()})
            return True
        return False

    def _on_key_press(self, _widget, event):
        ctrl = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
        if event.keyval == Gdk.KEY_F5 or (ctrl and event.keyval in (Gdk.KEY_r, Gdk.KEY_R)):
            self.webview.reload()
            return True
        if ctrl and event.keyval in (Gdk.KEY_q, Gdk.KEY_Q):
            self.destroy()
            return True
        return False

    def _on_decide_policy(self, _webview, decision, decision_type):
        if decision_type == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            nav_action = decision.get_navigation_action()
            uri = nav_action.get_request().get_uri()
            if uri == "gf://retry":
                decision.ignore()
                self._boot_async()
                return True
            if uri and uri.startswith(("http://", "https://")):
                parsed = urllib.parse.urlparse(uri)
                if parsed.hostname not in (CONNECT_HOST, BIND_HOST, "127.0.0.1", "localhost"):
                    decision.ignore()
                    open_external(uri)
                    return True
        return False

    def _on_create_window(self, _webview, nav_action):
        uri = nav_action.get_request().get_uri()
        if uri:
            open_external(uri)
        return None

    def _on_download_started(self, _context, download):
        download.connect("decide-destination", self._on_decide_destination)

    def _on_decide_destination(self, download, suggested_filename):
        dialog = Gtk.FileChooserDialog(
            title="Guardar archivo",
            parent=self,
            action=Gtk.FileChooserAction.SAVE,
        )
        dialog.add_buttons(
            "Cancelar", Gtk.ResponseType.CANCEL,
            "Guardar", Gtk.ResponseType.OK,
        )
        dialog.set_do_overwrite_confirmation(True)
        dialog.set_current_name(suggested_filename or "IPS_Bogleheads.md")

        for folder in ("Descargas", "Downloads"):
            candidate = os.path.join(os.path.expanduser("~"), folder)
            if os.path.isdir(candidate):
                dialog.set_current_folder(candidate)
                break

        response = dialog.run()
        filepath = dialog.get_filename()
        dialog.destroy()

        if response == Gtk.ResponseType.OK and filepath:
            download.set_destination(GLib.filename_to_uri(filepath, None))
            return True

        download.cancel()
        return True

    def _on_destroy(self, *_args):
        if self.owns_server:
            stop_backend()


class GestorFondosApp(Gtk.Application):
    def __init__(self):
        super().__init__(
            application_id=APP_ID,
            flags=Gio.ApplicationFlags.FLAGS_NONE,
        )
        self.window = None

    def do_startup(self):
        Gtk.Application.do_startup(self)
        GLib.set_prgname("gestor-fondos")
        GLib.set_application_name("Gestor de Fondos Indexados")
        gtk_settings = Gtk.Settings.get_default()
        if gtk_settings:
            gtk_settings.set_property("gtk-application-prefer-dark-theme", True)
        if os.path.isfile(ICON_PATH):
            try:
                Gtk.Window.set_default_icon_from_file(ICON_PATH)
            except GLib.Error:
                pass

    def do_activate(self):
        if self.window is None:
            self.window = GestorFondosWindow(self)
            self.window.connect("destroy", lambda *_a: setattr(self, "window", None))
            self.window.show_all()
        else:
            self.window.present()


def main():
    app = GestorFondosApp()

    def _handle_sig():
        if app.window is not None:
            app.window.destroy()
        app.quit()
        return GLib.SOURCE_REMOVE

    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, _handle_sig)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, _handle_sig)

    # Pasar solo argv[0] a Gio para aceptar flags propios como --keep-server
    sys.exit(app.run([sys.argv[0]]))


if __name__ == "__main__":
    main()
