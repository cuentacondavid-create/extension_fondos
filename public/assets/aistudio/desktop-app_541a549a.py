#!/usr/bin/env python3
# ==============================================================================
# DESKTOP-APP.PY · VENTANA NATIVA LINUX (GTK3 + WEBKIT2GTK, SIN NAVEGADOR)
# ==============================================================================
import os
import json
import html
import time
import signal
import subprocess
import urllib.request
import urllib.parse
import urllib.error

# Configuración de renderizado WebKit2GTK antes de cargar gi
os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
if os.environ.get("GF_FORCE_SOFTWARE_RENDER") == "1":
    os.environ.setdefault("WEBKIT_DISABLE_COMPOSITING_MODE", "1")

import gi

gi.require_version("Gtk", "3.0")
for _wk_ver in ("4.1", "4.0"):
    try:
        gi.require_version("WebKit2", _wk_ver)
        break
    except ValueError:
        continue

from gi.repository import Gtk, GLib, Gdk, WebKit2  # noqa: E402

APP_DIR = os.path.dirname(os.path.abspath(__file__))
EXPECTED_VERSION = "4.7.0"
HOST = os.environ.get("GF_HOST", "127.0.0.1")
PORT = os.environ.get("GF_PORT", "4500")
APP_URL = f"http://{HOST}:{PORT}"
HEALTH_URL = f"{APP_URL}/api/health"
LOG_PATH = os.path.join(APP_DIR, "server.log")
PROFILE_DIR = os.path.join(GLib.get_user_cache_dir(), "gestor-fondos-indexados")


def inspect_server():
    """Comprueba si hay un servidor activo y si corresponde a esta versión y carpeta."""
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=1) as resp:
            if resp.status != 200:
                return True, False, {"reason": f"/api/health devolvió HTTP {resp.status}"}
            health = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        return True, False, {"reason": f"/api/health devolvió HTTP {err.code}"}
    except Exception:
        return False, False, {}

    root_status = None
    try:
        with urllib.request.urlopen(APP_URL + "/", timeout=1) as root_resp:
            root_status = root_resp.status
    except urllib.error.HTTPError as err:
        root_status = err.code
    except Exception as err:
        return True, False, {"reason": str(err)}

    running_dir = health.get("dir")
    same_dir = bool(running_dir) and os.path.realpath(str(running_dir)) == os.path.realpath(APP_DIR)
    same_ver = health.get("version") == EXPECTED_VERSION
    valid = bool(health.get("ok")) and root_status == 200 and same_dir and same_ver
    info = {
        "version": health.get("version") or "desconocida",
        "dir": running_dir or "carpeta anterior o desconocida",
        "root_status": root_status,
    }
    return True, valid, info


def is_server_up() -> bool:
    _, valid, _ = inspect_server()
    return valid


def try_restart_systemd():
    try:
        active = subprocess.run(
            ["systemctl", "--user", "is-active", "--quiet", "gestor-fondos.service"],
            timeout=2,
        )
        if active.returncode == 0:
            subprocess.run(
                ["systemctl", "--user", "restart", "gestor-fondos.service"],
                timeout=5,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return True
    except Exception:
        pass
    return False


def ensure_server():
    """Arranca server.mjs solo si no está ya activo y alineado con esta carpeta."""
    reachable, valid, info = inspect_server()
    if reachable:
        if valid:
            return None, None
        if try_restart_systemd():
            for _ in range(25):
                time.sleep(0.2)
                reachable, valid, info = inspect_server()
                if valid or not reachable:
                    break
        if reachable and valid:
            return None, None
        if reachable:
            return None, info

    env = os.environ.copy()
    env["GF_HOST"] = HOST
    env["GF_PORT"] = str(PORT)

    if os.path.exists(LOG_PATH) and os.path.getsize(LOG_PATH) > 5 * 1024 * 1024:
        open(LOG_PATH, "wb").close()

    with open(LOG_PATH, "ab") as log_file:
        proc = subprocess.Popen(
            ["node", os.path.join(APP_DIR, "server.mjs")],
            cwd=APP_DIR,
            env=env,
            stdout=log_file,
            stderr=subprocess.STDOUT,
        )

    for _ in range(40):
        if is_server_up():
            return proc, None
        if proc.poll() is not None:
            break
        time.sleep(0.2)

    return proc, None


def open_external(uri: str):
    if uri and uri.startswith(("http://", "https://")):
        subprocess.Popen(["xdg-open", uri], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class GestorFondosWindow(Gtk.Window):
    def __init__(self, server_proc, conflict_info=None):
        super().__init__(title=f"Gestor Cuantitativo de Fondos Indexados · Linux v{EXPECTED_VERSION}")
        self.server_proc = server_proc

        self.set_default_size(1360, 860)
        self.set_position(Gtk.WindowPosition.CENTER)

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
        self.webview.set_background_color(Gdk.RGBA(0.043, 0.071, 0.106, 1.0))

        self.webview.connect("decide-policy", self._on_decide_policy)
        self.webview.connect("create", self._on_create_window)

        self.add(self.webview)
        self.connect("key-press-event", self._on_key_press)
        self.connect("destroy", self._on_destroy)

        if conflict_info:
            self.webview.load_html(self._conflict_html(conflict_info), APP_URL)
        else:
            self.webview.load_uri(APP_URL)

    def _conflict_html(self, info):
        ver = html.escape(str(info.get("version", "desconocida")))
        running_dir = html.escape(str(info.get("dir", "desconocida")))
        root_status = html.escape(str(info.get("root_status", "desconocido")))
        expected_dir = html.escape(APP_DIR)
        return f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
        <style>body{{background:#0b121b;color:#e2e8f0;font-family:system-ui,sans-serif;padding:40px;max-width:780px;margin:auto;line-height:1.6}}
        .card{{background:#0f1722;border:1px solid #f87171;border-radius:10px;padding:24px}}
        h2{{color:#f87171;margin-top:0}} code,pre{{background:#131e2c;padding:2px 6px;border-radius:4px;color:#bae6fd}}
        pre{{padding:12px;overflow-x:auto}} a.btn{{display:inline-block;margin-top:12px;background:#0284c7;color:#fff;padding:8px 16px;border-radius:6px;text-decoration:none;font-weight:700}}</style>
        </head><body><div class="card">
        <h2>El puerto {html.escape(PORT)} está ocupado por otro servidor anterior</h2>
        <p>La ventana detectó un proceso previo escuchando en <code>{html.escape(APP_URL)}</code> (por ejemplo, tras renombrar la carpeta del programa o actualizar sin reiniciar el servidor en segundo plano).</p>
        <ul>
          <li><strong>Carpeta esperada:</strong> <code>{expected_dir}</code> (v{EXPECTED_VERSION})</li>
          <li><strong>Servidor detectado:</strong> <code>{running_dir}</code> (v{ver} · GET / → HTTP {root_status})</li>
        </ul>
        <p>Ejecuta en terminal para reiniciar el servicio o detener el proceso antiguo:</p>
        <pre>systemctl --user restart gestor-fondos.service || pkill -f "server.mjs"</pre>
        <a class="btn" href="gf://retry">Reintentar conexión</a>
        </div></body></html>"""

    def _on_key_press(self, _widget, event):
        ctrl = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
        if event.keyval == Gdk.KEY_F5 or (ctrl and event.keyval in (Gdk.KEY_r, Gdk.KEY_R)):
            self.webview.reload()
            return True
        return False

    def _on_decide_policy(self, _webview, decision, decision_type):
        if decision_type == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            nav_action = decision.get_navigation_action()
            uri = nav_action.get_request().get_uri()
            if uri == "gf://retry":
                decision.ignore()
                server_proc, conflict_info = ensure_server()
                if server_proc:
                    self.server_proc = server_proc
                if conflict_info:
                    self.webview.load_html(self._conflict_html(conflict_info), APP_URL)
                else:
                    self.webview.load_uri(APP_URL)
                return True
            if uri and uri.startswith(("http://", "https://")):
                parsed = urllib.parse.urlparse(uri)
                if parsed.hostname not in (HOST, "127.0.0.1", "localhost"):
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
        if self.server_proc and self.server_proc.poll() is None:
            self.server_proc.terminate()
            try:
                self.server_proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.server_proc.kill()
        Gtk.main_quit()


def main():
    GLib.set_prgname("gestor-fondos-indexados")
    GLib.set_application_name("Gestor de Fondos Indexados")

    gtk_settings = Gtk.Settings.get_default()
    if gtk_settings:
        gtk_settings.set_property("gtk-application-prefer-dark-theme", True)

    server_proc, conflict_info = ensure_server()
    win = GestorFondosWindow(server_proc, conflict_info)

    def _handle_sig():
        win.destroy()
        return GLib.SOURCE_REMOVE

    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, _handle_sig)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, _handle_sig)

    win.show_all()
    Gtk.main()


if __name__ == "__main__":
    main()
