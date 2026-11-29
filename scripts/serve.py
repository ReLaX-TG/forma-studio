"""Run Forma Studio with the waitress server (no debug, no auto-reload).

  .venv\\Scripts\\python.exe scripts\\serve.py         this computer only: http://127.0.0.1:8000/
                                                     (or double-click start.bat)
  .venv\\Scripts\\python.exe scripts\\serve.py --lan   ALSO phones in the same Wi-Fi (binds 0.0.0.0).
                                                     Only on request; stop it when done.

- Default: bound to 127.0.0.1 only - other devices cannot connect.
- Port: FORMA_SERVE_PORT, default 8000. Stops if the port is busy.
- /dev/... tools stay off; checkout is the test checkout (fictional buyer).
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
    args = sys.argv[1:]
    if any(a not in ("--lan",) for a in args):
        sys.exit(__doc__)
    lan = "--lan" in args
    raw = os.environ.get("FORMA_SERVE_PORT", "8000")
    if not raw.isdigit() or not 1024 <= int(raw) <= 65535:
        sys.exit(f"FORMA_SERVE_PORT must be 1024-65535, got {raw!r}")
    port = int(raw)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(("127.0.0.1", port)) == 0:
            sys.exit(f"Port {port} is already in use. Example: $env:FORMA_SERVE_PORT = \"8001\"")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    from waitress import serve

    from app import create_app

    app = create_app()
    host = "0.0.0.0" if lan else "127.0.0.1"
    print()
    print(f"  Forma Studio:  http://127.0.0.1:{port}/")
    if lan:
        print(f"  LAN mode - phones in the same Wi-Fi:  http://{lan_ipv4()}:{port}/")
        print("  Other devices in this network can connect. Stop it when done.")
    else:
        print("  Only this computer can open it.")
    print("  Stop: Ctrl+C")
    print(flush=True)
    serve(app, host=host, port=port, threads=6, ident="forma")


if __name__ == "__main__":
    main()
