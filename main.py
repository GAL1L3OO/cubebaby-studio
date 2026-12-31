"""Ponto de entrada desktop local do CubeBaby Studio.

Executa o servidor local offline em 127.0.0.1 e abre a interface em janela desktop nativa
(via pywebview, se instalado) ou em modo aplicativo limpo (Edge/Chrome --app / navegador padrão).
"""

from __future__ import annotations

import argparse
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

from cubebaby_studio.server import create_server


def _open_desktop_surface(url: str, no_browser: bool = False) -> bool:
    """Tenta abrir via pywebview (janela nativa) ou modo --app do Edge/Chrome."""
    if no_browser:
        return False

    try:
        import webview  # type: ignore

        webview.create_window(
            "CubeBaby Studio — Engenheiro de Timbres",
            url,
            width=1380,
            height=880,
            min_size=(1024, 700),
            background_color="#0b0d12",
        )
        webview.start()
        return True
    except ImportError:
        pass

    # Fallback desktop sem barra de abas usando Edge ou Chrome no Windows/Linux
    candidates = [
        shutil.which("msedge"),
        shutil.which("chrome"),
        shutil.which("google-chrome"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ]
    for binary in candidates:
        if binary and Path(binary).exists():
            try:
                subprocess.Popen([binary, f"--app={url}", "--window-size=1380,880"])
                return False
            except OSError:
                continue

    webbrowser.open(url)
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="CubeBaby Studio — Simulador e Engenheiro de Timbres")
    parser.add_argument("--host", default=None, help="Endereço de escuta (padrão: 127.0.0.1; use --lan para liberar o celular)")
    parser.add_argument("--lan", action="store_true", help="Libera acesso pela rede Wi-Fi (0.0.0.0) com proteção por PIN")
    parser.add_argument("--lan-pin", default=None, help="Define manualmente o PIN de acesso Wi-Fi (padrão: 6 dígitos aleatórios)")
    parser.add_argument("--local-only", action="store_true", help="(Compatibilidade) Força 127.0.0.1")
    parser.add_argument("--port", type=int, default=8765, help="Porta HTTP local (padrão: 8765)")
    parser.add_argument("--no-browser", action="store_true", help="Apenas inicia o servidor local sem abrir janela")
    args = parser.parse_args()

    if args.local_only:
        listen_host = "127.0.0.1"
    elif args.host:
        listen_host = args.host
    else:
        listen_host = "0.0.0.0" if args.lan else "127.0.0.1"

    lan_pin = None
    if listen_host not in ("127.0.0.1", "localhost", "::1"):
        lan_pin = (args.lan_pin or "").strip() or f"{secrets.randbelow(1_000_000):06d}"

    server = create_server(host=listen_host, port=args.port, lan_pin=lan_pin)
    actual_port = server.server_address[1]
    url = f"http://127.0.0.1:{actual_port}"

    lan_ip = None
    if listen_host == "0.0.0.0":
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.connect(("8.8.8.8", 80))
            lan_ip = sock.getsockname()[0]
            sock.close()
        except Exception:
            pass

    print("=" * 64)
    print("  CUBEBABY STUDIO — Simulador e Engenheiro de Timbres")
    print(f"  PC (Local):      {url}")
    if lan_ip:
        print(f"  Celular (Wi-Fi): http://{lan_ip}:{actual_port}")
        if lan_pin:
            print(f"  PIN de Acesso:   {lan_pin}  (necessário apenas em dispositivos da rede Wi-Fi)")
    else:
        print("  Celular: inicie com --lan para liberar o acesso pela rede Wi-Fi")
    print("  Hardware alvo:   Cuvave / M-VAVE Cube Baby (Guitarra)")
    print("  Pressione Ctrl+C para encerrar.")
    print("=" * 64)

    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()

    try:
        blocking_ui = _open_desktop_surface(url, no_browser=args.no_browser)
        if not blocking_ui:
            server_thread.join()
    except KeyboardInterrupt:
        print("\nEncerrando CubeBaby Studio...")
    finally:
        server.shutdown()
        server.server_close()

    return 0


if __name__ == "__main__":
    sys.exit(main())
