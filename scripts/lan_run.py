"""Run Forma Studio for phones on the same home network (Wi-Fi / LAN).

  .venv\\Scripts\\python.exe scripts\\lan_run.py        (or double-click start_lan.bat)

- waitress production server on 0.0.0.0 (all local interfaces); no debug, no auto-reload.
- Port: FORMA_LAN_PORT, default 8000. Stops if the port is busy.
- /dev/... tools stay off; checkout is the test checkout (fictional buyer).
- Only reachable inside the local network: nothing is opened on the router.
Stop with Ctrl+C (or close the window).
"""
import logging
import os
import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)
os.environ.pop("FORMA_DEV_TOOLS", None)


def lan_ipv4() -> str:
    """IPv4 of the interface that carries the default route. A UDP 'connect'
    only selects the route; no packet is sent."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.0.2.1", 9))  # TEST-NET-1 address, never contacted
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def main() -> None:
    raw = os.environ.get("FORMA_LAN_PORT", "8000")
    if not raw.isdigit() or not 1024 <= int(raw) <= 65535:
        sys.exit(f"FORMA_LAN_PORT must be 1024-65535, got {raw!r}")
    port = int(raw)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", port)) == 0:
            sys.exit(f"Port {port} is already in use. Example: set FORMA_LAN_PORT=8001")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    from waitress import serve

    from app import create_app

    app = create_app()
    ip = lan_ipv4()
    print()
    print(f"  Forma Studio in the local network:  http://{ip}:{port}/")
    print(f"  On this computer:                    http://127.0.0.1:{port}/")
    print("  The phone must be on the same Wi-Fi. Stop: Ctrl+C")
    print(flush=True)
    serve(app, host="0.0.0.0", port=port, threads=6, ident="forma")


if __name__ == "__main__":
    main()
